// Carga de la carpeta de cotizaciones desde el navegador (MIG736).
// Se elige la carpeta completa: cada archivo se identifica por su sha256 (la
// carpeta trae cada uno dos veces), se registra con su clasificación y se sube
// una sola vez al bucket privado. Si viene el Excel «Resumen…», su hoja de
// cotizaciones se importa como tabla de precios. Repetir la carga solo agrega
// lo nuevo.
import { supabase } from '@/lib/supabase'
import { clasificar, EXTENSIONES_ACEPTADAS, MIME, normalizar, type ArchivoClasificado } from './clasificar'
import { leerResumen } from './resumen'

export const BUCKET_COTIZ = 'cotizaciones-equipos'

async function sha256(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  const h = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

const ruta = (f: File) => ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).replace(/\\/g, '/')

export type Progreso = { etapa: string; hechos: number; total: number }
export type ResultadoCarga = {
  archivos: number          // únicos aceptados
  nuevos: number            // subidos en esta carga
  yaEstaban: number
  omitidos: string[]        // extensión no aceptada (.rar, etc.)
  errores: string[]
  resumen?: { filas: number; con_archivo: number }
}

export async function cargarCarpeta(files: File[], onProgreso: (p: Progreso) => void): Promise<ResultadoCarga> {
  const omitidos: string[] = []
  const errores: string[] = []
  const aceptados = files.filter((f) => {
    const ext = (f.name.split('.').pop() ?? '').toLowerCase()
    if (f.name.startsWith('~$') || f.name.startsWith('.')) return false
    if (!EXTENSIONES_ACEPTADAS.includes(ext)) { omitidos.push(ruta(f)); return false }
    return true
  })

  // 1) Huella de cada archivo y agrupación de copias.
  const grupos = new Map<string, { file: File; rutas: string[] }>()
  let i = 0
  for (const f of aceptados) {
    onProgreso({ etapa: 'Revisando archivos', hechos: ++i, total: aceptados.length })
    const h = await sha256(f)
    const g = grupos.get(h)
    if (g) g.rutas.push(ruta(f)); else grupos.set(h, { file: f, rutas: [ruta(f)] })
  }

  // 2) Qué ya está subido.
  const hashes = Array.from(grupos.keys())
  const yaSubidos = new Set<string>()
  const registrados = new Set<string>()
  for (let k = 0; k < hashes.length; k += 100) {
    const { data, error } = await supabase.from('cotiz_archivos').select('sha256, storage_path').in('sha256', hashes.slice(k, k + 100))
    if (error) throw new Error(error.message)
    for (const r of data ?? []) { registrados.add(r.sha256); if (r.storage_path) yaSubidos.add(r.sha256) }
  }

  // 3) Subir lo nuevo y registrar todo (la clasificación se actualiza siempre).
  let nuevos = 0
  i = 0
  for (const [hash, { file, rutas }] of Array.from(grupos.entries())) {
    onProgreso({ etapa: 'Subiendo archivos', hechos: ++i, total: grupos.size })
    const c = clasificar(file.name, rutas)
    const mime = MIME[c.extension] ?? 'application/octet-stream'
    const path = `${hash}.${c.extension}`
    try {
      if (!yaSubidos.has(hash)) {
        const { error } = await supabase.storage.from(BUCKET_COTIZ).upload(path, file, { contentType: mime, upsert: false })
        if (error && !/exists|duplicate/i.test(error.message)) throw new Error(error.message)
        nuevos++
      }
      // Sin las carpetas «POR PROVEEDOR / POR TIPO» (archivos sueltos) no hay de
      // dónde sacar tipo y proveedor: si ya estaba registrado, se conserva lo que tenía.
      const conCarpetas = rutas.some((r) => /(^|\/)por (proveedor|tipo)/i.test(normalizar(r)))
      if (registrados.has(hash) && !conCarpetas) {
        const { error } = await supabase.from('cotiz_archivos')
          .update({ storage_path: path, bytes: file.size, mime, updated_at: new Date().toISOString() }).eq('sha256', hash)
        if (error) throw new Error(error.message)
      } else {
        const fila: ArchivoClasificado & { storage_path: string; updated_at: string } = {
          ...c, sha256: hash, bytes: file.size, mime, storage_path: path, updated_at: new Date().toISOString(),
        }
        const { error } = await supabase.from('cotiz_archivos').upsert(fila, { onConflict: 'sha256' })
        if (error) throw new Error(error.message)
      }
    } catch (e) {
      errores.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // 4) Excel resumen (si viene).
  let resumen: ResultadoCarga['resumen']
  const excel = Array.from(grupos.values()).map((g) => g.file)
    .find((f) => /^resumen.*\.xlsx$/i.test(f.name))
  if (excel) {
    onProgreso({ etapa: 'Leyendo el Excel resumen', hechos: 0, total: 1 })
    try {
      const filas = await leerResumen(excel)
      const { data, error } = await supabase.rpc('rpc_cotiz_importar_resumen', { p_filas: filas })
      if (error) throw new Error(error.message)
      resumen = data as { filas: number; con_archivo: number }
    } catch (e) {
      errores.push(`Excel resumen: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  return { archivos: grupos.size, nuevos, yaEstaban: grupos.size - nuevos, omitidos, errores, resumen }
}

// ── Descarga ─────────────────────────────────────────────────────────────

export async function urlFirmada(path: string, descarga?: string): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET_COTIZ)
    .createSignedUrl(path, 600, descarga ? { download: descarga } : undefined)
  if (error || !data) throw new Error(error?.message ?? 'No se pudo abrir el archivo')
  return data.signedUrl
}

export async function descargarZip(
  archivos: { storage_path: string | null; nombre: string; carpeta: string }[],
  nombreZip: string,
  onProgreso?: (hechos: number, total: number) => void,
) {
  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  const usados = new Set<string>()
  let n = 0
  for (const a of archivos) {
    onProgreso?.(++n, archivos.length)
    if (!a.storage_path) continue
    const { data, error } = await supabase.storage.from(BUCKET_COTIZ).download(a.storage_path)
    if (error || !data) continue
    let destino = `${a.carpeta}/${a.nombre}`
    for (let k = 2; usados.has(destino); k++) destino = `${a.carpeta}/(${k}) ${a.nombre}`
    usados.add(destino)
    zip.file(destino, data)
  }
  const blob = await zip.generateAsync({ type: 'blob' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = nombreZip
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
