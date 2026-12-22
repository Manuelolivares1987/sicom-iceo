'use client'

// Informe ENEX en PDF (MIG231): arma el documento con lo registrado en terreno,
// lo sube al bucket documentos/enex-informes y deja su URL en
// enex_ejecuciones.informe_pdf_url. El diseño vive en ./informe/:
//   datos.ts (qué se dice) · piezas.tsx (marca Pillado) · mantencion / calibracion.

import { pdf } from '@react-pdf/renderer'
import { esCertificadoPdf } from '@/lib/enex-certificado'
import { supabase } from '@/lib/supabase'
import { getEjecucionReporte } from '@/lib/services/enex'
import { CertificadoCalibracion } from './informe/calibracion'
import { OtMantenimiento } from './informe/mantencion'

export { CertificadoCalibracion } from './informe/calibracion'
export { OtMantenimiento } from './informe/mantencion'
export { sinMandante } from './informe/datos'

// ── Generación + almacenamiento del PDF ─────────────────────────────────────

// react-pdf se cuelga (promesa que nunca resuelve) si su fetch interno de una
// imagen remota falla: convertimos TODO a data URL nosotros, con timeout.
export async function aDataUrl(url: string | null | undefined, timeoutMs = 8000): Promise<string | null> {
  if (!url) return null
  try {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), timeoutMs)
    const res = await fetch(url, { signal: ctl.signal })
    clearTimeout(t)
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise((resolve) => {
      const fr = new FileReader()
      fr.onload = () => resolve(fr.result as string)
      fr.onerror = () => resolve(null)
      fr.readAsDataURL(blob)
    })
  } catch { return null }
}

/** Bytes reales de un data URL (base64 infla ~4/3). */
const pesoDataUrl = (s: string) => Math.round((s.length - (s.indexOf(',') + 1)) * 0.75)

/**
 * Las fotos de cámara llegan sin comprimir (~2,3 MB cada una) y una visita trae
 * decenas: embebidas tal cual el PDF se va sobre los 100 MB. Se reescalan.
 *
 * Pero comprimir cuesta caro: `toDataURL` es SÍNCRONO y con 35 fotos dejaba la
 * pestaña congelada varios minutos — el técnico creía que la app se colgó, y el
 * timeout de seguridad ni siquiera saltaba porque el hilo estaba tomado. Así
 * que: lo que ya viene liviano (WhatsApp deja ~200 KB) pasa directo sin tocar
 * canvas, y lo que hay que comprimir se hace con OffscreenCanvas, que sí es
 * asíncrono. react-pdf, medido, arma el documento en ~1 s: nunca fue el cuello.
 */
const LIVIANA_BYTES = 500_000

async function aDataUrlComprimida(
  url: string | null | undefined, maxPx = 1400, calidad = 0.72,
): Promise<string | null> {
  const original = await aDataUrl(url, 20_000)
  if (!original) return null
  if (pesoDataUrl(original) <= LIVIANA_BYTES) return original

  let bitmap: ImageBitmap | null = null
  try {
    const blob = await (await fetch(original)).blob()
    bitmap = await createImageBitmap(blob)
    const escala = Math.min(1, maxPx / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * escala))
    const h = Math.max(1, Math.round(bitmap.height * escala))

    if (typeof OffscreenCanvas !== 'undefined') {
      const cv = new OffscreenCanvas(w, h)
      const ctx = cv.getContext('2d')
      if (!ctx) return original
      ctx.drawImage(bitmap, 0, 0, w, h)
      const out = await cv.convertToBlob({ type: 'image/jpeg', quality: calidad })
      return await new Promise<string>((resolve) => {
        const fr = new FileReader()
        fr.onload = () => resolve(fr.result as string)
        fr.onerror = () => resolve(original)
        fr.readAsDataURL(out)
      })
    }

    // Sin OffscreenCanvas (Safari antiguo): canvas normal, asumiendo el bloqueo.
    const cv = document.createElement('canvas')
    cv.width = w; cv.height = h
    const ctx = cv.getContext('2d')
    if (!ctx) return original
    ctx.drawImage(bitmap, 0, 0, w, h)
    return cv.toDataURL('image/jpeg', calidad)
  } catch {
    return original   // si el canvas falla, mejor pesada que ausente
  } finally {
    bitmap?.close()
  }
}

/**
 * Descarga en paralelo con tope: 40 fotos de una vez tumban el teléfono. Entre
 * foto y foto se cede el hilo, para que la pantalla siga respondiendo mientras
 * se arma el informe.
 */
async function enLotes<T, R>(
  xs: T[], n: number, fn: (x: T) => Promise<R>, avance?: (hechas: number, total: number) => void,
): Promise<R[]> {
  const out: R[] = new Array(xs.length)
  let i = 0, hechas = 0
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => {
    while (i < xs.length) {
      const k = i++
      out[k] = await fn(xs[k])
      avance?.(++hechas, xs.length)
      await new Promise((r) => setTimeout(r, 0))
    }
  }))
  return out
}

// Genera el informe (formato según tipo de servicio), lo sube al bucket
// documentos/enex-informes y guarda la URL en la ejecución. Devuelve la URL.
export async function generarYGuardarInformeEnex(
  ejecucionId: string,
  onAvance?: (hechas: number, total: number) => void,
): Promise<string> {
  const { reporte, items, requerimientos, seguridad } = await getEjecucionReporte(ejecucionId)
  if (!reporte) throw new Error('Ejecución no encontrada')

  // Cerrado con el certificado en papel firmado: ese PDF es el informe oficial.
  // Rehacerlo dejaría un certificado digital vacío en lugar del que firmó ESM.
  if (esCertificadoPdf(reporte.firma_mandante_url)) {
    const firmado = reporte.firma_mandante_url!
    if (reporte.informe_pdf_url !== firmado) {
      const { error } = await supabase.rpc('rpc_enex_guardar_informe_pdf', { p_ejecucion_id: ejecucionId, p_url: firmado })
      if (error) throw error
    }
    return firmado
  }

  // Pre-cargar imágenes como data URLs (logo, firmas, fotos de ítems, evidencias)
  const logoUrl = await aDataUrl(`${window.location.origin}/images/logo_empresa_2.png`)
  reporte.firma_tecnico_url = await aDataUrl(reporte.firma_tecnico_url)
  reporte.firma_mandante_url = await aDataUrl(reporte.firma_mandante_url)

  // [MIG265] Las galerías también: react-pdf necesita data URLs. Se resuelven
  // todas juntas (antes era una tras otra: con 40 fotos se iba al timeout).
  type Slot = { set: (v: string | null) => void; url: string; hoja?: boolean }
  const slots: Slot[] = []
  for (const it of items) {
    if (it.foto_url) slots.push({ url: it.foto_url, set: (v) => { it.foto_url = v } })
    for (const campo of ['fotos_antes', 'fotos_despues'] as const) {
      const arr = it[campo]
      if (!arr?.length) continue
      const resueltas: (string | null)[] = new Array(arr.length)
      // La hoja de calibración en papel va con más resolución: se lee escrita a mano.
      const hoja = it.item?.codigo === 'REG.PAPEL'
      arr.forEach((u, k) => slots.push({ url: u, hoja, set: (v) => { resueltas[k] = v } }))
      // El array final se arma después de resolver todos los slots.
      ;(it as unknown as Record<string, unknown>)[`__${campo}`] = resueltas
    }
  }
  const evidResueltas: (string | null)[] = new Array((reporte.evidencia_urls ?? []).length)
  ;(reporte.evidencia_urls ?? []).forEach((u, k) => slots.push({ url: u, set: (v) => { evidResueltas[k] = v } }))

  // Las fotos del bloqueo (inicio seguro) van en la sección de seguridad.
  const fotosSeg: ({ url: string; titulo: string } | null)[] = (seguridad?.fotos ?? []).map(() => null)
  seguridad?.fotos?.forEach((f, k) => slots.push({ url: f.url, set: (v) => { fotosSeg[k] = v ? { ...f, url: v } : null } }))

  await enLotes(slots, 4, async (s) => s.set(await (s.hoja ? aDataUrlComprimida(s.url, 2200, 0.8) : aDataUrlComprimida(s.url))), onAvance)

  for (const it of items) {
    for (const campo of ['fotos_antes', 'fotos_despues'] as const) {
      const pend = (it as unknown as Record<string, unknown>)[`__${campo}`] as (string | null)[] | undefined
      if (pend) {
        it[campo] = pend.filter(Boolean) as string[]
        delete (it as unknown as Record<string, unknown>)[`__${campo}`]
      }
    }
  }
  reporte.evidencia_urls = evidResueltas.filter(Boolean) as string[]

  const seguridadLista = seguridad && { ...seguridad, fotos: fotosSeg.flatMap((f) => (f ? [f] : [])) }

  const esCalibracion = reporte.programacion?.tipo_servicio === 'calibracion'
  const doc = esCalibracion
    ? <CertificadoCalibracion reporte={reporte} items={items} logoUrl={logoUrl ?? ''} reqs={requerimientos} />
    : <OtMantenimiento reporte={reporte} items={items} logoUrl={logoUrl ?? ''} reqs={requerimientos} seguridad={seguridadLista} />
  // Timeout de seguridad: si react-pdf se cuelga, avisar en vez de esperar eterno.
  // Un anexo de decenas de fotos toma su tiempo, de ahí el margen amplio.
  const blob = await Promise.race([
    pdf(doc).toBlob(),
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('La generación del PDF tardó demasiado — reintenta')), 120_000)),
  ])

  const fecha = (reporte.fecha_ejecucion ?? new Date().toISOString()).slice(0, 10)
  const nombre = esCalibracion ? 'certificado-calibracion'
    : reporte.programacion?.tipo_servicio === 'ot_emergencia' ? 'ot-emergencia' : 'ot-mantenimiento'
  // Nombre único por generación (sin upsert: el x-upsert de Storage exige
  // políticas extra y falla con RLS; además así queda histórico de versiones).
  const num = reporte.numero_servicio ? `${reporte.numero_servicio}_` : ''
  const path = `enex-informes/${fecha.slice(0, 4)}/${num}${nombre}_${fecha}_${ejecucionId}_${Date.now()}.pdf`
  const { error } = await supabase.storage.from('documentos').upload(path, blob, {
    contentType: 'application/pdf', upsert: false,
  })
  if (error) throw error
  const url = supabase.storage.from('documentos').getPublicUrl(path).data.publicUrl

  const { error: e2 } = await supabase.rpc('rpc_enex_guardar_informe_pdf', {
    p_ejecucion_id: ejecucionId, p_url: url,
  })
  if (e2) throw e2
  return url
}
