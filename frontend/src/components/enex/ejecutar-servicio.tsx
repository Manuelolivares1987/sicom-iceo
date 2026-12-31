'use client'

// Ejecución de pauta en terreno (MIG208 · MIG265): el mantenedor marca cada
// ítem, mide (con tolerancia automática), saca fotos del ANTES y del DESPUÉS
// —varias si quiere—, firma él y el mandante. La app cronometra el trabajo,
// cada ítem se puede comprimir y todo lo marcado se guarda solo en el teléfono.
//
// En terreno la pauta CASI NUNCA se hace completa: se ataca un punto en
// particular. Por eso la evidencia se exige en toda actividad que se haya
// trabajado, y las que no se tocaron no bloquean el cierre.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  FileUp,
  ArrowLeft, Camera, Check, X, Minus, CheckCircle2, Loader2, Ruler, AlertTriangle, Repeat,
  ChevronDown, ChevronRight, Send, Timer, Plus, Trash2, WifiOff, Save, ClipboardList,
} from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { Button } from '@/components/ui/button'
import { SignaturePad } from '@/components/ui/signature-pad'
import { useAuth } from '@/contexts/auth-context'
import { useToast } from '@/contexts/toast-context'
import { type EnexPautaItem, type EnexPendiente, labelServicio } from '@/lib/services/enex'
import { despacharCorreosEnex } from '@/lib/offline/enex-correo'
import { supabase } from '@/lib/supabase'
import { withTimeout } from '@/lib/upload/with-timeout'
import type { EnexRepuesto } from '@/lib/offline/enex-db'
import { ObservacionesYRepuestos } from '@/components/enex/observaciones-repuestos'
import { CertificadoFirmadoModal, type DatosCertificado } from '@/components/enex/certificado-firmado'
import { puedeSubirCertificado } from '@/lib/enex-certificado'
import { faltantesCierre, faltantesParaFirma, type FaltanteCierre } from '@/lib/enex-cierre'
import { anotarCierreFrenado, enviarCierresFrenados } from '@/lib/offline/enex-cierre-frenado'
import { FaltaParaCerrar } from '@/components/enex/falta-para-cerrar'
import { ServicioListo, type TipoListo } from '@/components/enex/servicio-listo'
import { compressImage } from '@/lib/image/compress'
import {
  getPendienteOffline, getPautaItemsOffline, getEjecucionItemsOffline, queueEjecucion,
  guardarFotoLocal, getFotoLocalInfo, guardarDraft, getDraft, borrarDraft,
  asignarPatenteTerreno, getPuntosOffline,
  queueCertificado, registrarInicioOmitido,
} from '@/lib/offline/enex-offline'
import { useNetworkStatus } from '@/hooks/use-calama-offline'
import { useExigirSesion } from '@/hooks/use-exigir-sesion'
import { SinSesionOffline } from '@/components/enex/sin-sesion-offline'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  InicioSeguroPanel, BarraDetener, RetiroBloqueos, retiroCapturado, useInicioSeguro, inicioSeguroOpcional, useOmitirInicio,
} from '@/components/enex/inicio-seguro'
import { SaltarConMotivo } from '@/components/enex/saltar-con-motivo'
import { vieneDeCambioTarea } from '@/lib/inicio-seguro/cambio-tarea'
import { esEstadoEquipo, soloHora } from '@/components/enex/informe/datos'
import { EstadoEquipo } from '@/components/enex/estado-equipo'
import { datosOtVacios } from '@/lib/enex-ot'

function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, b64] = dataUrl.split(',')
  const mime = meta.match(/:(.*?);/)?.[1] ?? 'image/png'
  const bin = atob(b64); const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}

/** Una foto: ya subida (url) o capturada en terreno (blob guardado local). */
type Foto = { id: string; url?: string; blobId?: string; preview: string }
type Estado = { resultado?: string; valor?: string; obs?: string; antes: Foto[]; despues: Foto[] }
const vacio = (): Estado => ({ antes: [], despues: [] })

function toleranciaTexto(it: EnexPautaItem): string {
  const ref = it.valor_referencia ?? 0
  const lo = it.tolerancia_min != null ? ref + it.tolerancia_min : null
  const hi = it.tolerancia_max != null ? ref + it.tolerancia_max : null
  if (lo != null && hi != null) return `${lo} a ${hi} ${it.unidad ?? ''}`
  if (hi != null) return `≤ ${hi} ${it.unidad ?? ''}`
  if (lo != null) return `≥ ${lo} ${it.unidad ?? ''}`
  return it.unidad ?? ''
}
function dentroTol(it: EnexPautaItem, v: string | undefined): boolean | null {
  if (it.tipo_campo !== 'medicion' || v == null || v === '') return null
  if (it.tolerancia_min == null && it.tolerancia_max == null) return null
  const val = Number(v), ref = it.valor_referencia ?? 0
  const okMin = it.tolerancia_min == null || val >= ref + it.tolerancia_min
  const okMax = it.tolerancia_max == null || val <= ref + it.tolerancia_max
  return okMin && okMax
}

/**
 * ¿Se intervino esta actividad en esta visita? Lo que no se tocó no exige
 * evidencia ni bloquea el cierre: la pauta se ataca por partes.
 * N/A es una decisión explícita de "no aplica", tampoco pide fotos.
 */
const trabajado = (st: Estado): boolean =>
  st.resultado === 'na'
    ? false
    : (!!st.resultado || !!st.valor || !!st.obs?.trim() ||
       // Sacar fotos ES intervenir: antes quedaban como «no intervenida» y su
       // evidencia no contaba para nadie.
       st.antes.length > 0 || st.despues.length > 0)
const conEvidencia = (st: Estado): boolean => st.antes.length > 0 && st.despues.length > 0

/**
 * El bloque 0 de toda pauta son los datos de encabezado del formulario
 * (motivo del llamado, horas, RUT del técnico, identificación del surtidor):
 * se escriben, no se intervienen. No piden foto ni se pliegan.
 */
const esDatoServicio = (it: EnexPautaItem): boolean => it.bloque_orden === 0
/** Las horas se eligen en el reloj: a mano quedaban corridas de campo en el informe. */
const esHora = (it: EnexPautaItem): boolean => /^DS\.HORA_(INI|FIN)$/.test(it.codigo ?? '')

/**
 * [MIG776] El mandante exige la calibración en PAPEL. Si la pauta trae el paso
 * REG.PAPEL, la app no muestra la pauta digital: pide la foto de cada hoja del
 * formato en papel, y esa foto es el registro (va al certificado PDF).
 */
export const CODIGO_PAPEL = 'REG.PAPEL'
const esRegistroPapel = (it: EnexPautaItem): boolean => it.codigo === CODIGO_PAPEL

/** ¿Le falta evidencia? Los datos del servicio nunca piden fotos; la hoja en papel, una sola galería. */
const itemListo = (it: EnexPautaItem, st: Estado): boolean =>
  esDatoServicio(it) || !trabajado(st) || (esRegistroPapel(it) ? st.despues.length > 0 : conEvidencia(st))

/** Lo trabajado necesita su dato: el resultado, la medición o la anotación. */
function faltaDato(it: EnexPautaItem, st: Estado): boolean {
  if (!trabajado(st) || esRegistroPapel(it)) return false
  if (it.tipo_campo === 'medicion') return !st.valor
  if (it.tipo_campo === 'texto') return !st.obs?.trim()
  if (!st.resultado) return true
  // [03-12-2026] Un NO OK sin decir qué se encontró deja el hallazgo en blanco
  // en el informe («Sin detalle registrado»): se exige la descripción.
  return esHallazgo(st) && !st.obs?.trim()
}

const esHallazgo = (st: Estado): boolean => st.resultado === 'no_ok' || st.resultado === 'no'

/** Huella de lo que va en el informe: dice si hay algo sin guardar en el sistema. */
function huella(estado: Record<string, Estado>, obs: string, ot: string, repuestos: EnexRepuesto[]): string {
  const items = Object.entries(estado).filter(([, st]) => trabajado(st)).sort(([a], [b]) => a.localeCompare(b))
    .map(([id, st]) => [id, st.resultado ?? '', st.valor ?? '', st.obs ?? '',
      st.antes.map((f) => f.url ?? f.id), st.despues.map((f) => f.url ?? f.id)])
  return JSON.stringify([items, obs, ot, repuestos.map((r) => [r.id, r.descripcion, r.cantidad, r.unidad, r.urgente, r.nota ?? ''])])
}

function hhmmss(seg: number): string {
  const h = Math.floor(seg / 3600), m = Math.floor((seg % 3600) / 60), s = seg % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
}

/**
 * La pantalla vive en /m/enex/servicio/?id=… (una sola página para todos los
 * servicios, así el teléfono la guarda una vez y abre cualquiera sin señal) y
 * en /m/enex/[id] para los links viejos.
 */
export function EjecutarServicio({ progId }: { progId: string }) {
  const search = useSearchParams()
  const toast = useToast()
  const qc = useQueryClient()
  const online = useNetworkStatus()
  const { perfil } = useAuth()
  const [certAbierto, setCertAbierto] = useState(false)
  const { verificando, sinSesionOffline } = useExigirSesion()

  // El servicio se busca por su id, no dentro del mes en curso: un trabajo de
  // julio abierto el 2 de agosto se quedaba en «Cargando servicio…» para
  // siempre.
  const { data: prog, isLoading: buscandoProg } = useQuery<EnexPendiente | null>({
    queryKey: ['enex-servicio', progId], queryFn: () => getPendienteOffline(progId),
    networkMode: 'always', staleTime: 10_000, enabled: !!progId,
  })
  // [MIG735] Inicio seguro: sin visto bueno de prevención no se toca la pauta.
  const { data: inicio, isLoading: buscandoInicio, refetch: refetchInicio } = useInicioSeguro(prog?.programacion_id)
  const requiereInicio = !!prog && !prog.cumplida
  // En Lomas Bayas y Spence el operador puede saltarlo con un clic (Manuel 02-12-2026).
  const inicioOpcional = !!prog && inicioSeguroOpcional(prog.faena)
  // Tras un cambio de tarea el salto pide motivo y lo registra (Manuel 31-12-2026).
  const cambioTarea = !!prog && vieneDeCambioTarea(prog)
  const [inicioOmitido, setInicioOmitido] = useOmitirInicio(prog?.programacion_id)
  const saltoInicio = inicioOpcional && inicioOmitido && inicio?.estado !== 'aprobado'
  const puedeTrabajar = !requiereInicio || inicio?.estado === 'aprobado' || inicio?.estado === 'cerrado' || (inicioOpcional && inicioOmitido)
  const refrescarInicio = useCallback(() => { void refetchInicio() }, [refetchInicio])
  const { data: items = [], isLoading } = useQuery({
    queryKey: ['enex-pauta-items', prog?.pauta_id], queryFn: () => getPautaItemsOffline(prog!.pauta_id!),
    enabled: !!prog?.pauta_id, networkMode: 'always',
  })

  const [estado, setEstado] = useState<Record<string, Estado>>({})
  // [MIG651] Camión «por asignar»: la patente la pone el supervisor acá, con
  // el camión que la operación entregó en el momento.
  const faltaPatente = !!prog && prog.instalacion_tipo === 'camion' && (!!prog.es_comodin || !prog.patente)
  const [patente, setPatente] = useState('')
  const [anotandoPatente, setAnotandoPatente] = useState(false)
  const { data: patentesFaena = [] } = useQuery({
    queryKey: ['enex-patentes-faena', prog?.faena_id],
    queryFn: async () => (await getPuntosOffline())
      .filter((i) => i.faena_id === prog!.faena_id && i.instalacion_tipo === 'camion' && !i.es_comodin && i.patente)
      .map((i) => i.patente as string).sort(),
    enabled: !!prog && prog.instalacion_tipo === 'camion', networkMode: 'always', staleTime: 5 * 60_000,
  })
  async function anotarPatente() {
    if (!prog) return
    setAnotandoPatente(true)
    try {
      const pat = await asignarPatenteTerreno(prog, patente)
      setPatente('')
      toast.success(patentesFaena.includes(pat)
        ? `Patente ${pat} anotada`
        : `Patente ${pat} anotada — es nueva: se agrega a los camiones de ${prog.faena}`)
      qc.invalidateQueries({ queryKey: ['enex-servicio', progId] })
      qc.invalidateQueries({ queryKey: ['enex-terreno'] })
      qc.invalidateQueries({ queryKey: ['enex-pending-count'] })
    } catch (e) { toast.error((e as Error).message) } finally { setAnotandoPatente(false) }
  }
  const [otNumero, setOtNumero] = useState('')
  const [obs, setObs] = useState('')
  // [MIG649] Pedido de repuestos. `repuestosListos` = la lista viene del
  // borrador o del servidor (o el supervisor la tocó): solo entonces viaja.
  // Si se abrió sin señal y sin borrador, mandar una lista vacía borraría lo
  // que el servidor sí tiene.
  const [repuestos, setRepuestos] = useState<EnexRepuesto[]>([])
  const [repuestosListos, setRepuestosListos] = useState(false)
  const [firmaTec, setFirmaTec] = useState('')
  const [firmaMand, setFirmaMand] = useState('')
  const [firmante, setFirmante] = useState('')
  // La cuenta de terreno es compartida: el informe debe decir QUIÉN responde.
  const [tecnico, setTecnico] = useState('')
  const tecnicoServidor = useRef('')
  const [guardando, setGuardando] = useState(false)
  // Las actividades de un bloque parten DESPLEGADAS: al abrir el bloque se ven
  // todas listas para marcar, sin tener que apretar «Abrir todas». El que
  // quiera compactar una actividad (o el bloque entero) igual puede.
  const [abiertos, setAbiertos] = useState<Record<string, boolean>>({})
  const itemAbierto = useCallback((id: string) => abiertos[id] ?? true, [abiertos])
  // Bloques de la pauta: parten todos cerrados. El mantenedor abre el punto
  // que va a atacar y no tiene que pasar por encima del resto de la pauta.
  const [bloques, setBloques] = useState<Record<string, boolean>>({})
  const [cargado, setCargado] = useState(false)
  const [borradorAt, setBorradorAt] = useState<string | null>(null)
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({})
  // [MIG267] Actividades que ya están registradas en el servidor.
  const enServidor = useRef<Set<string>>(new Set())
  // Lo que el servidor ya tiene, para saber si falta guardar antes de mandar a firma.
  const huellaServidor = useRef<string | null>(null)

  // ── Cronómetro ───────────────────────────────────────────────────────────
  // Mide el TRABAJO, no el rato que la pantalla estuvo abierta: arranca con la
  // primera marca real. Antes partía al abrir, así que mirar un servicio y
  // dejarlo abierto inflaba la duración (y un inicio de ayer contaba horas).
  const claveTimer = `enex-inicio:${progId}`
  const [inicioAt, setInicioAt] = useState<string | null>(null)
  const [ahora, setAhora] = useState<number>(() => Date.now())
  useEffect(() => {
    if (!progId) return
    const ini = typeof localStorage !== 'undefined' ? localStorage.getItem(claveTimer) : null
    if (!ini) return
    // Un inicio de otro día es basura: el trabajo no siguió toda la noche.
    if (new Date(ini).toDateString() !== new Date().toDateString()) {
      try { localStorage.removeItem(claveTimer) } catch { /* no-op */ }
      return
    }
    setInicioAt(ini)
  }, [progId, claveTimer])
  const arrancarCrono = useCallback(() => {
    setInicioAt((prev) => {
      if (prev) return prev
      const ini = new Date().toISOString()
      try { localStorage.setItem(claveTimer, ini) } catch { /* modo privado */ }
      return ini
    })
  }, [claveTimer])
  useEffect(() => {
    if (!inicioAt) return
    const t = setInterval(() => setAhora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [inicioAt])
  const segundos = inicioAt ? Math.max(0, Math.floor((ahora - new Date(inicioAt).getTime()) / 1000)) : 0

  // ── Cargar: primero lo del servidor, encima el borrador local ────────────
  // Espera a tener el servicio: si corría antes, `ejecucion_id` todavía no
  // existía y lo ya registrado en el servidor nunca se leía.
  useEffect(() => {
    if (!prog || cargado) return
    let cancel = false
    ;(async () => {
      const base: Record<string, Estado> = {}
      let obsServ = '', otServ = '', repServ: EnexRepuesto[] = []
      if (prog?.ejecucion_id) {
        try {
          const rows = await getEjecucionItemsOffline(prog.ejecucion_id)
          for (const r of rows) {
            const urls = (arr: string[] | null, uno: string | null) =>
              (arr?.length ? arr : uno ? [uno] : []).map((u, i) => ({ id: `s${i}-${u}`, url: u, preview: u }))
            base[r.pauta_item_id] = {
              resultado: r.resultado ?? undefined,
              valor: r.valor_medicion?.toString(),
              obs: r.observacion ?? undefined,
              antes: urls(r.fotos_antes, r.foto_antes_url),
              despues: urls(r.fotos_despues, r.foto_despues_url),
            }
            // [MIG267] Se anota qué actividades ya existen en el servidor: son
            // las únicas que pueden viajar vacías para borrarse. Una que nunca
            // se cargó (sin señal ni cache) no se manda, para no borrar a
            // ciegas lo que el servidor sí tiene.
            enServidor.current.add(r.pauta_item_id)
          }
        } catch { /* sin señal y sin cache: se parte de cero */ }
        // [MIG586] La observación general y el N° OT también vienen del
        // servidor. Antes solo se leían del borrador local: al reabrir el
        // servicio en otro teléfono (o con el borrador ya borrado) partían en
        // blanco, y como el guardado reemplaza (MIG267), se borraban.
        try {
          // Con techo: con antena sin datos esta lectura colgaba la carga entera
          // de la pantalla, teniendo todo lo demás en el teléfono.
          const { data: cab } = await withTimeout(
            Promise.resolve(supabase.from('enex_ejecuciones')
              .select('observacion, ot_numero, tecnico_nombre').eq('id', prog.ejecucion_id).maybeSingle()),
            6000, 'encabezado')
          if (!cancel && cab) {
            obsServ = cab.observacion ?? ''; otServ = cab.ot_numero ?? ''
            if (cab.observacion) setObs(cab.observacion)
            if (cab.ot_numero) setOtNumero(cab.ot_numero)
            if (cab.tecnico_nombre) {
              tecnicoServidor.current = cab.tecnico_nombre
              setTecnico(cab.tecnico_nombre)
            }
          }
        } catch { /* sin señal: queda lo del borrador local */ }
        try {
          const { data: reps, error: errReps } = await withTimeout(
            Promise.resolve(supabase.from('enex_repuestos_pedido')
              .select('id, descripcion, cantidad, unidad, urgente, nota, estado')
              .eq('ejecucion_id', prog.ejecucion_id).neq('estado', 'anulado').order('created_at')),
            6000, 'repuestos')
          if (!cancel && !errReps) {
            repServ = (reps ?? []).map((r) => ({
              id: r.id, descripcion: r.descripcion, cantidad: Number(r.cantidad), unidad: r.unidad,
              urgente: r.urgente, nota: r.nota,
            }))
            setRepuestos(repServ)
            setRepuestosListos(true)
          }
        } catch { /* sin señal: queda lo del borrador local */ }
        huellaServidor.current = huella(base, obsServ, otServ, repServ)
      } else {
        // Sin ejecución todavía no hay nada en el servidor que cuidar.
        setRepuestosListos(true)
      }
      // El borrador local manda: es lo último que hizo el mantenedor.
      const d = await getDraft(progId)
      if (d) {
        for (const [itemId, di] of Object.entries(d.items ?? {})) {
          const rehidratar = async (
            fotos: { id: string; url?: string; blob_id?: string }[], enServidorUrls: Foto[],
          ): Promise<Foto[]> => {
            const yaEstan = new Set(enServidorUrls.map((f) => f.url))
            const out: Foto[] = []
            for (const f of fotos ?? []) {
              if (f.url) { out.push({ id: f.id, url: f.url, preview: f.url }); continue }
              if (f.blob_id) {
                const b = await getFotoLocalInfo(f.blob_id)
                // Ya subida y la trae el servidor: no se muestra dos veces.
                if (b?.url && yaEstan.has(b.url)) continue
                if (b) out.push({ id: f.id, blobId: f.blob_id, preview: URL.createObjectURL(b.blob) })
              }
            }
            return out
          }
          // Las fotos YA SUBIDAS las manda el servidor: el borrador solo aporta
          // lo que todavía no viajó. Si el borrador pisaba la lista completa,
          // una galería que quedó vacía en el teléfono (blobs ya subidos y
          // borrados) escondía evidencia que sí existe y bloqueaba el cierre.
          const sinSubir = (fotos: { id: string; url?: string; blob_id?: string }[] | undefined) =>
            (fotos ?? []).filter((f) => !f.url)
          const previo = base[itemId]
          base[itemId] = {
            resultado: di.resultado ?? undefined,
            valor: di.valor ?? undefined,
            obs: di.obs ?? undefined,
            antes: [...(previo?.antes ?? []), ...await rehidratar(sinSubir(di.antes), previo?.antes ?? [])],
            despues: [...(previo?.despues ?? []), ...await rehidratar(sinSubir(di.despues), previo?.despues ?? [])],
          }
        }
        if (d.ot_numero) setOtNumero(d.ot_numero)
        if (d.observacion) setObs(d.observacion)
        if (d.firmante) setFirmante(d.firmante)
        if (d.tecnico) setTecnico(d.tecnico)
        if (d.repuestos) { setRepuestos(d.repuestos); setRepuestosListos(true) }
        setBorradorAt(d.updated_at)
      }
      if (!cancel) { setEstado(base); setCargado(true) }
    })()
    return () => { cancel = true }
  }, [progId, prog, cargado])

  // Si el perfil carga después que el servicio, la cuenta compartida no se queda
  // como nombre de quien firma.
  const nombreCuenta = perfil?.nombre_completo
  useEffect(() => {
    if (!nombreCuenta) return
    if (tecnicoServidor.current === nombreCuenta) tecnicoServidor.current = ''
    setTecnico((t) => (t === nombreCuenta ? '' : t))
  }, [nombreCuenta, cargado])

  // ── Guardado automático del borrador ─────────────────────────────────────
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!cargado || !progId) return
    if (draftTimer.current) clearTimeout(draftTimer.current)
    draftTimer.current = setTimeout(() => {
      const itemsDraft: Record<string, {
        resultado?: string | null; valor?: string | null; obs?: string | null
        antes: { id: string; url?: string; blob_id?: string }[]
        despues: { id: string; url?: string; blob_id?: string }[]
      }> = {}
      for (const [id, st] of Object.entries(estado)) {
        if (!trabajado(st) && st.antes.length === 0 && st.despues.length === 0) continue
        const map = (f: Foto) => ({ id: f.id, url: f.url, blob_id: f.blobId })
        itemsDraft[id] = {
          resultado: st.resultado ?? null, valor: st.valor ?? null, obs: st.obs ?? null,
          antes: st.antes.map(map), despues: st.despues.map(map),
        }
      }
      guardarDraft({
        programacion_id: progId, ot_numero: otNumero || null, observacion: obs || null,
        firmante: firmante || null, tecnico: tecnico || null, inicio_at: inicioAt, items: itemsDraft,
        ...(repuestosListos ? { repuestos } : {}),
      }).then(() => setBorradorAt(new Date().toISOString())).catch(() => { /* no bloquear el trabajo */ })
    }, 600)
    return () => { if (draftTimer.current) clearTimeout(draftTimer.current) }
  }, [estado, otNumero, obs, firmante, tecnico, inicioAt, cargado, progId, repuestos, repuestosListos])

  // [MIG274] Se entra desde el plan del día con las actividades que tocan
  // (?items=1.1,1.2). Se muestran solo esas, más los datos del servicio, que
  // hay que llenar igual. Un toque y se ve la pauta entera.
  const codigosPlan = useMemo(() => {
    const raw = search?.get('items') ?? ''
    return raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : []
  }, [search])
  const [soloPlan, setSoloPlan] = useState(true)
  const filtroActivo = codigosPlan.length > 0 && soloPlan

  const grupos = useMemo(() => {
    const visibles = filtroActivo
      ? items.filter((it) => esDatoServicio(it) || codigosPlan.includes((it.codigo ?? '').trim()))
      : items
    const g: { bloque: string; items: EnexPautaItem[] }[] = []
    for (const it of visibles) {
      let x = g.find((y) => y.bloque === it.bloque)
      if (!x) { x = { bloque: it.bloque, items: [] }; g.push(x) }
      x.items.push(it)
    }
    return g
  }, [items, filtroActivo, codigosPlan])

  const upd = useCallback((id: string, patch: Partial<Estado>) => {
    if (!puedeTrabajar) return
    arrancarCrono()
    setEstado((p) => ({ ...p, [id]: { ...vacio(), ...p[id], ...patch } }))
  }, [arrancarCrono, puedeTrabajar])

  // Las fotos se guardan en el teléfono apenas se sacan: si la app se cierra,
  // no se pierden.
  const agregarFotos = async (id: string, tipo: 'antes' | 'despues', files: FileList, hoja = false) => {
    if (!puedeTrabajar) return
    arrancarCrono()
    const nuevas: Foto[] = []
    for (const f of Array.from(files)) {
      try {
        // Se comprime al sacarla (~1600 px, 300-500 KB) y no al enviar: la foto
        // cruda de 3-8 MB llenaba el teléfono y con poca señal no subía nunca.
        // La hoja de calibración en papel va más grande: tiene que leerse escrita a mano.
        const liviana = await compressImage(f, hoja ? { maxDim: 2400, quality: 0.82 } : { maxDim: 1600, quality: 0.75 }).catch(() => f)
        const blobId = await guardarFotoLocal(liviana)
        nuevas.push({ id: blobId, blobId, preview: URL.createObjectURL(liviana) })
      } catch {
        toast.error('No se pudo guardar la foto en el teléfono')
      }
    }
    if (nuevas.length === 0) return
    setEstado((p) => {
      const st = p[id] ?? vacio()
      return {
        ...p,
        [id]: tipo === 'antes'
          ? { ...st, antes: [...st.antes, ...nuevas] }
          : { ...st, despues: [...st.despues, ...nuevas], ...(hoja ? { resultado: 'ok' } : {}) },
      }
    })
  }
  const quitarFoto = (id: string, tipo: 'antes' | 'despues', fotoId: string) => {
    setEstado((p) => {
      const st = p[id] ?? vacio()
      // [MIG267] Quitar una foto ya subida ahora sí la saca del informe: el
      // servidor acepta la galería tal cual queda al guardar.
      const f = (tipo === 'antes' ? st.antes : st.despues).find((x) => x.id === fotoId)
      if (f?.url) toast.info('Se sacará del informe al guardar')
      return {
        ...p,
        [id]: tipo === 'antes'
          ? { ...st, antes: st.antes.filter((f) => f.id !== fotoId) }
          : (() => {
              const despues = st.despues.filter((f) => f.id !== fotoId)
              // Sin hojas, el paso en papel vuelve a «sin hacer».
              const hoja = items.find((x) => x.id === id && esRegistroPapel(x))
              return { ...st, despues, ...(hoja && despues.length === 0 ? { resultado: undefined } : {}) }
            })(),
      }
    })
  }

  // [MIG776] Calibración en papel: lo único que se hace en la app es la foto.
  const itemPapel = items.find(esRegistroPapel)
  const hojasPapel = itemPapel ? (estado[itemPapel.id] ?? vacio()).despues : []
  const itemsVista = itemPapel ? [itemPapel] : items
  const trabajadas = itemsVista.filter((it) => trabajado(estado[it.id] ?? vacio()))
  const faltanFotos = trabajadas.filter((it) => !itemListo(it, estado[it.id] ?? vacio()))
  const faltanDato = trabajadas.filter((it) => faltaDato(it, estado[it.id] ?? vacio()))

  /** Lleva al ítem que falta: abre su bloque, lo despliega y baja hasta él. */
  const irAlItem = (it: EnexPautaItem) => {
    // Puede estar fuera de las actividades del plan de hoy: se muestra la pauta entera.
    if (filtroActivo && !esDatoServicio(it) && !codigosPlan.includes((it.codigo ?? '').trim())) setSoloPlan(false)
    setBloques((b) => ({ ...b, [it.bloque]: true }))
    setAbiertos((a) => ({ ...a, [it.id]: true }))
    // El ítem no está en pantalla hasta que el bloque se abre.
    setTimeout(() => document.getElementById(`item-${it.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80)
  }

  // Todo lo que falta para cerrar, junto: el botón nunca queda mudo (17-12-2026).
  const [verFaltantes, setVerFaltantes] = useState<false | 'cerrar' | 'firma'>(false)
  // Operación terminada: se muestra la confirmación en vez de volver sola al inicio.
  const [listo, setListo] = useState<{ tipo: TipoListo; tiempo: string | null } | null>(null)
  // Las fotos del retiro viven en el teléfono: este contador hace que se relean.
  const [, releerRetiro] = useState(0)
  const faltaRetiro = inicio?.estado === 'aprobado' && inicio.bloqueos.length > 0 && !retiroCapturado(inicio)
  const faltantes = faltantesCierre({
    faltaPatente,
    faltaHojaPapel: !!itemPapel && hojasPapel.length === 0,
    actividadesTrabajadas: trabajadas.filter((it) => !esDatoServicio(it)).length,
    actividades: trabajadas.map((it) => {
      const st = estado[it.id] ?? vacio()
      const sinFotos = !itemListo(it, st)
      const sinDato = faltaDato(it, st)
      return {
        id: it.id, descripcion: it.descripcion,
        faltaAntes: sinFotos && !esRegistroPapel(it) && st.antes.length === 0, faltaDespues: sinFotos && st.despues.length === 0,
        faltaDato: sinDato, faltaDetalle: sinDato && esHallazgo(st),
      }
    }),
    faltaRetiro,
    faltaFirma: !firmaMand,
    // [MIG790] En la OT de emergencia el encabezado ES el informe: quién pidió, qué, qué se encontró y cómo quedó.
    datosFaltantes: prog?.tipo_servicio === 'ot_emergencia'
      ? datosOtVacios(items, (id) => estado[id]?.obs).map((it) => ({ id: it.id, descripcion: it.descripcion })) : [],
  })
  const faltanParaFirma = faltantesParaFirma(faltantes)

  const irAlFaltante = (f: FaltanteCierre) => {
    setVerFaltantes(false)
    const item = f.itemId ? items.find((x) => x.id === f.itemId) : undefined
    if (item) { irAlItem(item); return }
    const destino: Partial<Record<FaltanteCierre['codigo'], string>> = {
      patente: 'patente-camion', hoja_papel: 'calibracion-papel', sin_actividad: 'pauta-actividades',
      retiro_bloqueos: 'retiro-bloqueos', firma_mandante: 'firma-mandante',
    }
    const id = destino[f.codigo]
    if (id) document.querySelector(`[data-testid="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: f.codigo === 'sin_actividad' ? 'start' : 'center' })
  }

  // El certificado se sube cuando ESM devuelve la hoja firmada, a veces días
  // después: no pasa por el inicio seguro, que es para salir a trabajar.
  const ofrecerCertificado = prog?.tipo_servicio === 'calibracion' && !prog.cumplida && puedeSubirCertificado(perfil?.rol)

  function abrirCertificado() {
    if (faltaPatente) {
      toast.error('Primero anota la patente del camión calibrado')
      return
    }
    if (faltaRetiro) {
      toast.error('Falta la foto del retiro de bloqueos antes de cerrar')
      document.querySelector('[data-testid="retiro-bloqueos"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    setCertAbierto(true)
  }

  async function guardarCertificado(d: DatosCertificado) {
    if (!prog) return
    const r = await queueCertificado({ prog, archivos: d.archivos, fecha: d.fecha, firmante: d.firmante, ejecutor: d.ejecutor })
    // El borrador se conserva hasta que el certificado llega de verdad.
    if (r.synced) {
      await borrarDraft(prog.programacion_id).catch(() => undefined)
      try { localStorage.removeItem(claveTimer) } catch { /* no-op */ }
    }
    for (const k of [['enex-terreno'], ['enex-servicio', progId], ['enex-pending-count'], ['enex-bandeja']]) qc.invalidateQueries({ queryKey: k })
    if (r.synced) void despacharCorreosEnex().catch(() => 0)
    setCertAbierto(false)
    setListo({ tipo: 'certificado', tiempo: null })
  }

  /** Manda a firmar a distancia: guarda solo si hay algo que el sistema no tiene. */
  function enviarAFirma() {
    if (faltanParaFirma.length > 0) { setVerFaltantes('firma'); return }
    const alDia = prog?.estado === 'ejecutada' && !firmaTec && tecnico === tecnicoServidor.current && huellaServidor.current === huella(estado, obs, otNumero, repuestos)
    if (alDia) setListo({ tipo: 'firma', tiempo: null })
    else void guardar('firma')
  }

  async function guardar(modo: 'avance' | 'cierre' | 'firma') {
    if (!prog) return
    const conFirmaMandante = modo === 'cierre'
    // La evidencia se exige en lo que SE TRABAJÓ. Lo no intervenido no bloquea:
    // en terreno la pauta se ataca por partes. Llenar el encabezado no es haber
    // trabajado: para cerrar tiene que haber al menos una actividad hecha.
    if (conFirmaMandante && faltantes.length > 0) {
      setVerFaltantes('cerrar')
      anotarCierreFrenado(prog, faltantes)
      void enviarCierresFrenados()
      return
    }
    const repMal = repuestos.find((r) => r.descripcion.trim() && !(r.cantidad > 0))
    if (repMal) { toast.error(`Falta la cantidad del repuesto «${repMal.descripcion.slice(0, 30)}»`); return }
    setGuardando(true)
    try {
      const finAt = new Date().toISOString()
      const itemsPayload = items.map((it) => {
        const st = estado[it.id] ?? vacio()
        return {
          pauta_item_id: it.id, resultado: st.resultado ?? null, valor_medicion: st.valor ?? null,
          observacion: st.obs ?? null,
          antesBlobIds: st.antes.filter((f) => f.blobId).map((f) => f.blobId!),
          despuesBlobIds: st.despues.filter((f) => f.blobId).map((f) => f.blobId!),
          fotosAntesUrls: st.antes.filter((f) => f.url).map((f) => f.url!),
          fotosDespuesUrls: st.despues.filter((f) => f.url).map((f) => f.url!),
        }
      // [MIG267] Viaja lo que tiene algo Y también lo que quedó vacío pero ya
      // existe en el servidor: así desmarcar una actividad o quitar una foto
      // mal sacada se guarda de verdad. Lo que nunca se cargó no se manda.
      }).filter((p) => p.resultado || p.valor_medicion || p.observacion ||
                       p.antesBlobIds.length || p.despuesBlobIds.length ||
                       p.fotosAntesUrls.length || p.fotosDespuesUrls.length ||
                       enServidor.current.has(p.pauta_item_id))

      const r = await queueEjecucion({
        programacionId: prog.programacion_id, conMandante: conFirmaMandante,
        otNumero: otNumero || null, ejecutor: perfil?.nombre_completo ?? null,
        tecnicoNombre: tecnico.trim() || (perfil?.nombre_completo ?? null), observacion: obs || null,
        firmanteMandante: firmante || null, items: itemsPayload,
        firmaTecFile: firmaTec ? dataUrlToBlob(firmaTec) : null,
        firmaMandFile: conFirmaMandante && firmaMand ? dataUrlToBlob(firmaMand) : null,
        inicioAt, finAt, duracionSegundos: segundos,
        // Lo que va arriba es el estado completo de la pantalla, así que el
        // servidor puede vaciar lo que llegue vacío.
        reemplazar: true,
        repuestos: repuestosListos
          ? repuestos.filter((r) => r.descripcion.trim()).map((r) => ({ ...r, descripcion: r.descripcion.trim() }))
          : undefined,
      })
      qc.invalidateQueries({ queryKey: ['enex-terreno'] })
      qc.invalidateQueries({ queryKey: ['enex-servicio', progId] })
      qc.invalidateQueries({ queryKey: ['enex-pending-count'] })
      // Lo guardado ya está seguro en el teléfono: un envío que no alcanzó a
      // salir no es un error del mantenedor, queda en «Por enviar».
      if (modo !== 'avance') {
        // La pantalla de confirmación lo dice completo y no se va sola.
      } else if (r.synced) {
        toast.success('Avance guardado — puedes seguir')
      } else if (r.error) {
        toast.warning(`Guardado en el teléfono. No se pudo enviar (${r.error}); se reintenta solo — revisa «Por enviar»`)
      } else {
        toast.success('Guardado en el teléfono — se envía solo cuando haya señal')
      }
      if (modo !== 'avance') {
        // Cerrado el servicio: el borrador y el cronómetro ya no hacen falta. Si
        // espera firma y no alcanzó a subir, el borrador queda por si lo reabren.
        // El autoguardado pendiente no puede revivir el borrador que se borra.
        if (draftTimer.current) clearTimeout(draftTimer.current)
        if (conFirmaMandante || r.synced) await borrarDraft(prog.programacion_id).catch(() => undefined)
        try { localStorage.removeItem(claveTimer) } catch { /* no-op */ }
      }
      // [MIG649] Informe PDF + correo a la jefatura: los despacha el agente de
      // envío apenas la ejecución está en el servidor, también si se cerró
      // sin señal. Con señal, se parte ya.
      if (r.synced) void despacharCorreosEnex().catch(() => 0)
      // Guardar avance NO saca de la pantalla: en terreno se sigue trabajando
      // el mismo punto. Cerrar o mandar a firma terminan en la confirmación.
      if (modo !== 'avance') setListo({ tipo: modo, tiempo: segundos > 0 ? hhmmss(segundos) : null })
    } catch (e) { toast.error((e as Error).message) } finally { setGuardando(false) }
  }

  if (sinSesionOffline) return <SinSesionOffline />
  if (verificando) return <div className="p-6 text-center text-sm text-gray-400">Cargando…</div>
  // Antes que el «Cargando»: al refrescarse la lista la confirmación no puede parpadear.
  if (listo && prog) return <ServicioListo tipo={listo.tipo} prog={prog} tiempo={listo.tiempo} />
  if (!prog && buscandoProg) return <div className="p-6 text-center text-sm text-gray-400">Cargando servicio…</div>
  if (!prog) return (
    <div className="p-4 space-y-3">
      <Link href="/m/enex" className="inline-flex items-center gap-1 text-sm text-gray-500"><ArrowLeft className="h-4 w-4" /> Volver</Link>
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
        No se encontró este servicio.{!online && ' Estás sin señal y no está descargado en el teléfono: ábrelo con conexión para bajarlo.'}
      </div>
    </div>
  )
  if (!prog.pauta_id) return (
    <div className="p-4 space-y-3">
      <Link href="/m/enex" className="inline-flex items-center gap-1 text-sm text-gray-500"><ArrowLeft className="h-4 w-4" /> Volver</Link>
      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
        Esta instalación no tiene pauta asignada para este servicio. Avisa al supervisor para vincular la pauta.
      </div>
    </div>
  )

  return (
    <div className="p-3 space-y-3 pb-44">
      <div className="flex items-center justify-between">
        <Link href="/m/enex" className="inline-flex items-center gap-1 text-sm text-gray-500"><ArrowLeft className="h-4 w-4" /> Servicios</Link>
        <div className="flex items-center gap-1 rounded-full bg-gray-900 px-2.5 py-1 text-xs font-bold text-white tabular-nums">
          <Timer className="h-3.5 w-3.5" /> {hhmmss(segundos)}
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-3">
        <div className="text-sm font-bold text-gray-900">{prog.instalacion}{prog.patente ? ` · ${prog.patente}` : ''}</div>
        <div className="text-xs text-gray-500">{prog.faena} · {labelServicio(prog.tipo_servicio)}</div>
        {/* [MIG777] Número único del servicio: lo asigna el servidor cuando el
            servicio sube por primera vez (sin señal todavía no existe). */}
        {prog.numero_servicio && (
          <div className="mt-0.5 inline-block rounded bg-gray-900 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white"
               data-testid="numero-servicio">N° {prog.numero_servicio}</div>
        )}
        <div className="mt-1 text-[11px] text-gray-500">{prog.pauta_nombre}{prog.pauta_borrador ? ' (borrador)' : ''}</div>
        {itemPapel ? (
          <div className="mt-2 flex items-center justify-between text-[11px] text-gray-500">
            <span className={hojasPapel.length ? 'text-green-700' : 'text-amber-700'}>
              Calibración en papel · {hojasPapel.length ? `${hojasPapel.length} hoja(s) fotografiada(s)` : 'falta la foto de la hoja'}
            </span>
            {!online && <span className="flex items-center gap-1 text-amber-700"><WifiOff className="h-3 w-3" /> sin señal</span>}
          </div>
        ) : items.length > 0 && (
          <div className="mt-2">
            <div className="flex items-center justify-between text-[11px] text-gray-500">
              <span>{trabajadas.length} de {items.length} actividades trabajadas
                {faltanFotos.length > 0 && <span className="text-amber-700"> · {faltanFotos.length} sin evidencia</span>}
              </span>
              {!online && <span className="flex items-center gap-1 text-amber-700"><WifiOff className="h-3 w-3" /> sin señal</span>}
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
              <div className="h-full bg-blue-500 transition-all"
                   style={{ width: `${items.length ? Math.round((trabajadas.length / items.length) * 100) : 0}%` }} />
            </div>
            <p className="mt-1 flex items-center gap-1 text-[10px] text-gray-600">
              <Save className="h-3 w-3" />
              {borradorAt
                ? `guardado en el teléfono ${new Date(borradorAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}`
                : 'se guarda solo a medida que marcas'}
            </p>
          </div>
        )}
      </div>

      {prog.instalacion_tipo === 'camion' && !prog.cumplida && (
        <div data-testid="patente-camion" className={`rounded-xl border-2 p-3 ${faltaPatente ? 'border-amber-400 bg-amber-50' : 'border-gray-200 bg-white'}`}>
          <p className="text-xs font-bold text-gray-800">
            {faltaPatente ? '¿Qué camión estás calibrando?' : `Camión ${prog.patente}`}
          </p>
          <p className="text-[11px] text-gray-600">
            {faltaPatente
              ? 'Anota la patente del camión que entregó la operación. Es obligatoria para cerrar.'
              : 'Si te equivocaste de camión, corrige la patente.'}
          </p>
          <div className="mt-2 flex gap-2">
            <input value={patente} onChange={(e) => setPatente(e.target.value.toUpperCase())}
                   list={`patentes-${prog.faena_id}`} placeholder="Ej. SZBD35" autoCapitalize="characters"
                   className="flex-1 rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm uppercase" />
            <datalist id={`patentes-${prog.faena_id}`}>
              {patentesFaena.map((p) => <option key={p} value={p} />)}
            </datalist>
            <button onClick={anotarPatente} disabled={anotandoPatente || patente.replace(/[^A-Za-z0-9]/g, '').length < 4}
                    className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40">
              {faltaPatente ? 'Anotar' : 'Corregir'}
            </button>
          </div>
        </div>
      )}

      {/* Guardado sin la firma de ENEX: se puede mandar a firmar días después,
          sin pasar otra vez por el inicio seguro. */}
      {prog.estado === 'ejecutada' && !prog.cumplida && cargado && !isLoading && (
        <div className="rounded-xl border-2 border-blue-300 bg-blue-50 p-3" data-testid="espera-firma">
          <p className="text-sm font-bold text-blue-950">Falta la firma de ENEX</p>
          {faltanParaFirma.length === 0 ? (
            <>
              <p className="text-xs text-blue-900">¿Su supervisor no está contigo? Envíale el informe y lo firma desde su teléfono.</p>
              <Button className="mt-2 min-h-11 w-full" disabled={guardando} onClick={enviarAFirma}>
                <Send className="h-4 w-4" aria-hidden="true" /> Enviar a ENEX para que firme
              </Button>
            </>
          ) : (
            <>
              <p className="text-xs text-blue-900">Antes de enviarlo a firmar hay que completar:</p>
              <ul className="mt-1 list-disc pl-4 text-xs text-blue-950">
                {faltanParaFirma.slice(0, 4).map((f) => <li key={`${f.codigo}:${f.itemId ?? ''}`}>{f.texto}</li>)}
                {faltanParaFirma.length > 4 && <li>y {faltanParaFirma.length - 4} más</li>}
              </ul>
            </>
          )}
        </div>
      )}

      {ofrecerCertificado && (
        <button type="button" onClick={abrirCertificado}
                className="flex min-h-[52px] w-full items-center gap-2.5 rounded-xl border-2 border-blue-300 bg-blue-50 px-3 py-2 text-left">
          <FileUp className="h-5 w-5 flex-shrink-0 text-blue-700" aria-hidden="true" />
          <span className="text-sm font-bold text-blue-900">Subir certificado firmado
            <span className="block text-xs font-normal text-blue-800">¿Ya está hecha y ESM la firmó? Sube el PDF o la foto y queda cumplida.</span>
          </span>
        </button>
      )}
      {certAbierto && (
        <CertificadoFirmadoModal titulo={`${prog.instalacion}${prog.patente ? ` · ${prog.patente}` : ''}`}
                                 fechaInicial={prog.fecha_programada} onGuardar={guardarCertificado}
                                 onClose={() => setCertAbierto(false)} />
      )}

      {prog.es_recobro && !prog.cumplida && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
          <Repeat className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span><b>Este servicio es un RECOBRO.</b> Ya se atendió/calibró este punto en el trimestre; esta repetición se factura como adicional a ENEX.</span>
        </div>
      )}

      {/* [MIG274] Se entró desde el plan del día: a la vista solo lo que toca. */}
      {codigosPlan.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-2.5 text-xs text-emerald-900">
          <ClipboardList className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span className="flex-1">
            {soloPlan
              ? <>Estás viendo las <b>{codigosPlan.length} actividades del plan de hoy</b> ({codigosPlan.join(', ')}).
                  {' '}¿Revisaste o hiciste algo más (fugas, carretes, bombas…)? Toca «Ver toda la pauta» y márcalo:
                  lo que no se marca no sale en el informe.</>
              : <>Viendo la pauta completa. El plan de hoy son {codigosPlan.length} actividades.</>}
          </span>
          <button onClick={() => setSoloPlan((v) => !v)}
                  className="rounded-lg border border-emerald-400 bg-white px-2 py-1 font-semibold text-emerald-700">
            {soloPlan ? 'Ver toda la pauta' : 'Solo el plan'}
          </button>
        </div>
      )}

      {requiereInicio && inicio?.estado === 'aprobado' && <BarraDetener inicio={inicio} onCambio={refrescarInicio} />}

      {!puedeTrabajar ? (
        buscandoInicio
          ? <div className="flex justify-center py-6"><Spinner /></div>
          : (<>
            {inicioOpcional && cambioTarea && (
              <SaltarConMotivo onSaltar={async (motivo) => { await registrarInicioOmitido(prog, motivo); setInicioOmitido(true) }} />
            )}
            {inicioOpcional && !cambioTarea && (
              <button type="button" onClick={() => setInicioOmitido(true)}
                      className="min-h-[44px] w-full rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
                Saltar el inicio seguro e ir a la pauta
                <span className="block text-xs font-normal text-amber-700">En {prog.faena} es opcional.</span>
              </button>
            )}
            <InicioSeguroPanel prog={prog} inicio={inicio ?? null} onCambio={refrescarInicio} />
          </>)
      ) : (<>
      {requiereInicio && saltoInicio && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <span>Inicio seguro saltado hoy.</span>
          <button type="button" onClick={() => setInicioOmitido(false)} className="min-h-[36px] font-semibold underline">Hacerlo ahora</button>
        </div>
      )}
      <input value={otNumero} onChange={(e) => setOtNumero(e.target.value)} placeholder="N° OT (mandante)"
             className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />

      <div data-testid="pauta-actividades" className="scroll-mt-2" />
      {isLoading ? <div className="flex justify-center py-8"><Spinner /></div> : itemPapel ? (
        <div data-testid="calibracion-papel"
             className={`rounded-xl border-2 bg-white p-3 ${hojasPapel.length ? 'border-green-400' : 'border-amber-400'}`}>
          <p className="text-sm font-bold text-gray-900">Calibración en papel</p>
          <p className="mt-0.5 text-xs text-gray-600">
            Por exigencia del mandante la calibración se llena en el <b>formato en papel</b>. Al terminar, saca una foto de
            <b> cada hoja</b>: completa, derecha, con buena luz y con las firmas. Esa foto queda como registro en el certificado.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => fileRefs.current['papel:camara']?.click()}
                    className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white">
              <Camera className="h-4 w-4" /> {hojasPapel.length ? 'Otra hoja' : 'Sacar foto'}
            </button>
            <button type="button" onClick={() => fileRefs.current['papel:galeria']?.click()}
                    className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 py-2 text-sm font-semibold text-blue-700">
              <Plus className="h-4 w-4" /> De la galería
            </button>
          </div>
          <input ref={(el) => { fileRefs.current['papel:camara'] = el }} type="file" accept="image/*" capture="environment"
                 className="hidden" data-testid="papel-camara"
                 onChange={(e) => { if (e.target.files?.length) void agregarFotos(itemPapel.id, 'despues', e.target.files, true); e.target.value = '' }} />
          <input ref={(el) => { fileRefs.current['papel:galeria'] = el }} type="file" accept="image/*" multiple
                 className="hidden" data-testid="papel-galeria"
                 onChange={(e) => { if (e.target.files?.length) void agregarFotos(itemPapel.id, 'despues', e.target.files, true); e.target.value = '' }} />
          {hojasPapel.length > 0 && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {hojasPapel.map((f, k) => (
                <div key={f.id} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f.preview} alt={`Hoja ${k + 1}`}
                       className={`h-28 w-full rounded-lg border object-cover ${f.blobId ? 'border-blue-300' : 'border-gray-200'}`} />
                  <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px] font-semibold text-white">Hoja {k + 1}</span>
                  <button type="button" onClick={() => quitarFoto(itemPapel.id, 'despues', f.id)} aria-label={`Quitar hoja ${k + 1}`}
                          className="absolute -right-1.5 -top-1.5 rounded-full bg-white p-1 shadow">
                    <Trash2 className="h-3.5 w-3.5 text-red-500" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : grupos.map((g) => {
        const trabG = g.items.filter((it) => trabajado(estado[it.id] ?? vacio())).length
        const faltaG = g.items.filter((it) => !itemListo(it, estado[it.id] ?? vacio())).length
        // El bloque de datos del servicio parte abierto: son los campos que hay
        // que llenar sí o sí, no tareas que se van atacando.
        const bloqueDatos = g.items.every(esDatoServicio)
        const bloqueAbierto = bloques[g.bloque] ?? bloqueDatos
        return (
        <div key={g.bloque}>
          {/* El bloque entero se pliega: en terreno se ataca un punto de la
              pauta, se toca el bloque y recién ahí aparecen sus tareas. */}
          <button onClick={() => setBloques((b) => ({ ...b, [g.bloque]: !bloqueAbierto }))}
                  className={`sticky top-0 z-10 flex w-full items-center gap-2 rounded-lg border px-2.5 py-2.5 text-left ${
                    faltaG > 0 ? 'border-amber-300 bg-amber-50'
                    : trabG > 0 ? 'border-green-300 bg-green-50' : 'border-gray-200 bg-gray-100'}`}>
            {bloqueAbierto ? <ChevronDown className="h-4 w-4 flex-shrink-0 text-gray-500" />
                           : <ChevronRight className="h-4 w-4 flex-shrink-0 text-gray-500" />}
            <span className="flex-1 text-sm font-semibold text-gray-800">{g.bloque}</span>
            {faltaG > 0 && (
              <span className="rounded-full bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                {faltaG} sin foto
              </span>
            )}
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
              trabG > 0 ? 'bg-green-200 text-green-800' : 'bg-white text-gray-500'}`}>
              {trabG}/{g.items.length}
            </span>
          </button>

          {bloqueAbierto && (
          <div className="space-y-2 pt-2">
            {!bloqueDatos && (
              <div className="flex justify-end">
                <button onClick={() => setAbiertos((a) => {
                          const todos = { ...a }
                          const algunoAbierto = g.items.some((it) => todos[it.id] ?? true)
                          for (const it of g.items) todos[it.id] = !algunoAbierto
                          return todos
                        })}
                        className="text-[11px] font-semibold text-blue-600">
                  {g.items.some((it) => itemAbierto(it.id)) ? 'Cerrar todas' : 'Abrir todas'}
                </button>
              </div>
            )}
            {g.items.map((it) => {
              const st = estado[it.id] ?? vacio()
              const dt = dentroTol(it, st.valor)
              // Los datos del servicio se llenan de frente: ni se pliegan ni
              // piden fotos, son el encabezado del formulario.
              const dato = esDatoServicio(it)
              const abierto = itemAbierto(it.id)
              const trab = trabajado(st)
              const falta = !dato && trab && !conEvidencia(st)
              if (dato) return (
                <div key={it.id} id={`item-${it.id}`}
                     className={`rounded-xl border bg-white p-3 ${trab ? 'border-green-300' : 'border-gray-200'}`}>
                  <div className="flex items-start gap-1.5">
                    {it.codigo && <span className="mt-0.5 text-[10px] font-mono text-gray-400">{it.codigo}</span>}
                    <p className="flex-1 text-sm text-gray-800">{it.descripcion}</p>
                  </div>
                  {esEstadoEquipo(it.codigo) ? (
                    <EstadoEquipo nombre={it.descripcion} valor={st.obs ?? ''} onCambio={(obs) => upd(it.id, { obs })} />
                  ) : (
                  <input type={esHora(it) ? 'time' : 'text'} aria-label={it.descripcion}
                         value={esHora(it) ? soloHora(st.obs ?? '') : st.obs ?? ''}
                         onChange={(e) => upd(it.id, { obs: e.target.value })}
                         placeholder="Escribe aquí…"
                         className="mt-2 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
                  )}
                </div>
              )
              return (
                <div key={it.id} id={`item-${it.id}`}
                     className={`rounded-xl border bg-white ${
                       falta ? 'border-amber-400' : trab ? 'border-green-300' : 'border-gray-200'}`}>
                  <button onClick={() => setAbiertos((a) => ({ ...a, [it.id]: !abierto }))}
                          className="flex w-full items-start gap-1.5 p-3 text-left">
                    {abierto ? <ChevronDown className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-400" />
                             : <ChevronRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-400" />}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1.5">
                        {it.codigo && <span className="text-[10px] font-mono text-gray-400">{it.codigo}</span>}
                        <p className={`flex-1 text-sm ${trab ? 'text-gray-800' : 'text-gray-500'} ${abierto ? '' : 'line-clamp-2'}`}>{it.descripcion}</p>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {st.resultado && (
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            st.resultado === 'ok' || st.resultado === 'si' ? 'bg-green-100 text-green-700'
                            : st.resultado === 'na' ? 'bg-gray-100 text-gray-500'
                            : 'bg-red-100 text-red-700'}`}>
                            {st.resultado.toUpperCase().replace('_', ' ')}
                          </span>
                        )}
                        {st.valor && <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-700">{st.valor} {it.unidad ?? ''}</span>}
                        {trab ? (
                          <>
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              st.antes.length > 0 ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>
                              antes {st.antes.length}
                            </span>
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              st.despues.length > 0 ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>
                              después {st.despues.length}
                            </span>
                          </>
                        ) : (
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-400">no intervenida</span>
                        )}
                        {it.critico && <span className="rounded bg-red-600 px-1 py-0.5 text-[9px] font-bold text-white">CRÍTICA</span>}
                      </div>
                    </div>
                  </button>

                  {abierto && (
                    <div className="border-t border-gray-100 p-3 pt-2">
                      {(it.tipo_campo === 'ok_nook' || it.tipo_campo === 'si_no') && (
                        <div className="flex gap-1.5">
                          {(it.tipo_campo === 'ok_nook'
                            ? [['ok', 'OK', 'bg-green-500', Check], ['no_ok', 'NO OK', 'bg-red-500', X], ['na', 'N/A', 'bg-gray-400', Minus]]
                            : [['si', 'Sí', 'bg-green-500', Check], ['no', 'No', 'bg-red-500', X]]
                          ).map(([val, label, color, Icon]) => {
                            const active = st.resultado === val
                            const I = Icon as typeof Check
                            return (
                              <button key={val as string}
                                      onClick={() => upd(it.id, { resultado: active ? undefined : (val as string) })}
                                      className={`flex h-9 flex-1 items-center justify-center gap-1 rounded-lg border text-xs font-semibold ${active ? `${color} border-transparent text-white` : 'border-gray-200 bg-white text-gray-500'}`}>
                                <I className="h-3.5 w-3.5" /> {label as string}
                              </button>
                            )
                          })}
                        </div>
                      )}
                      {it.tipo_campo === 'medicion' && (
                        <div className="flex items-center gap-2">
                          <input type="number" inputMode="decimal" value={st.valor ?? ''} onChange={(e) => upd(it.id, { valor: e.target.value })}
                                 placeholder={`valor ${it.unidad ?? ''}`} className="w-32 rounded-lg border border-gray-200 px-3 py-2 text-sm" />
                          {(it.tolerancia_min != null || it.tolerancia_max != null) && (
                            <span className="flex items-center gap-1 text-[11px] text-gray-500"><Ruler className="h-3 w-3" /> {toleranciaTexto(it)}</span>
                          )}
                          {dt === true && <span className="rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-700">dentro</span>}
                          {dt === false && <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700">fuera de tolerancia</span>}
                        </div>
                      )}
                      {it.tipo_campo === 'texto' && (
                        <input value={st.obs ?? ''} onChange={(e) => upd(it.id, { obs: e.target.value })} placeholder="Anotar…"
                               className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
                      )}
                      {/* [03-12-2026] Observación por actividad: lo que se encontró
                          va junto a su actividad en el informe, no perdido en la
                          observación general. En un NO OK es obligatoria. */}
                      {it.tipo_campo !== 'texto' && (st.resultado || st.valor || st.obs) && st.resultado !== 'na' && (
                        <textarea value={st.obs ?? ''} rows={2}
                                  onChange={(e) => upd(it.id, { obs: e.target.value })}
                                  aria-label={`Observación de ${it.descripcion}`}
                                  placeholder={esHallazgo(st) ? '¿Qué encontraste? Ej.: fuga en ducto de 15W40, unión del carrete 2 (obligatorio)' : 'Observación (opcional): qué se hizo o qué se vio'}
                                  className={`mt-2 w-full rounded-lg border px-3 py-2 text-sm ${esHallazgo(st) && !st.obs?.trim() ? 'border-red-400 bg-red-50' : 'border-gray-200'}`} />
                      )}

                      {/* Antes y después: obligatorio en lo que se trabaja */}
                      <div className={`mt-2 rounded-lg border p-2 ${
                        !trab ? 'border-gray-200 bg-gray-50'
                        : falta ? 'border-amber-300 bg-amber-50' : 'border-green-200 bg-green-50/40'}`}>
                        <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-gray-700">
                          {!trab ? <Minus className="h-3.5 w-3.5 text-gray-400" />
                            : falta ? <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                            : <Check className="h-3.5 w-3.5 text-green-600" />}
                          {!trab
                            ? 'Si intervienes esta actividad, saca antes y después'
                            : 'Foto del antes y del después (puedes sacar varias)'}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {(['antes', 'despues'] as const).map((tipo) => {
                            const fotos = tipo === 'antes' ? st.antes : st.despues
                            const refKey = `${it.id}:${tipo}`
                            return (
                              <div key={tipo}>
                                <button onClick={() => fileRefs.current[refKey]?.click()}
                                        className={`flex w-full items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[11px] font-semibold ${
                                          fotos.length > 0 ? 'border-green-400 bg-green-50 text-green-700'
                                          : trab ? 'border-amber-400 bg-white text-amber-700'
                                          : 'border-gray-300 bg-white text-gray-500'}`}>
                                  {fotos.length > 0 ? <Plus className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
                                  {tipo === 'antes' ? 'Antes' : 'Después'}{fotos.length > 0 ? ` (${fotos.length})` : ''}
                                </button>
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {fotos.map((f) => (
                                    <div key={f.id} className="relative">
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img src={f.preview} alt={tipo}
                                           className={`h-12 w-12 rounded border object-cover ${f.blobId ? 'border-blue-300' : ''}`} />
                                      <button onClick={() => quitarFoto(it.id, tipo, f.id)}
                                              className="absolute -right-1 -top-1 rounded-full bg-white p-0.5 shadow">
                                        <Trash2 className="h-3 w-3 text-red-500" />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                                <input ref={(el) => { fileRefs.current[refKey] = el }} type="file" accept="image/*"
                                       capture="environment" multiple className="hidden"
                                       onChange={(e) => { if (e.target.files?.length) void agregarFotos(it.id, tipo, e.target.files); e.target.value = '' }} />
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          )}
        </div>
        )
      })}

      {/* [MIG649] Observaciones + pedido de repuestos: igual en calibración y
          mantención, combustible y lubricantes. Van en el correo a la jefatura. */}
      <ObservacionesYRepuestos
        obs={obs} setObs={setObs}
        repuestos={repuestos}
        setRepuestos={(r) => { setRepuestos(r); setRepuestosListos(true) }}
      />

      {requiereInicio && inicio?.estado === 'aprobado' && <RetiroBloqueos inicio={inicio} onCambio={refrescarInicio} onFotos={() => releerRetiro((n) => n + 1)} />}

      {/* Firmas */}
      <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-3">
        <div>
          <label htmlFor="tecnico-nombre" className="mb-1 block text-sm font-medium text-gray-700">¿Quién firma por Pillado?</label>
          {(inicio?.cuadrilla?.length ?? 0) > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {inicio!.cuadrilla.map((p) => (
                <button key={p.nombre} type="button" aria-pressed={tecnico === p.nombre} onClick={() => setTecnico(p.nombre)}
                        className={`min-h-11 rounded-lg border px-3 text-sm ${tecnico === p.nombre
                          ? 'border-green-600 bg-green-50 font-semibold text-green-800' : 'border-gray-200 text-gray-700'}`}>
                  {p.nombre}
                </button>
              ))}
            </div>
          )}
          <input id="tecnico-nombre" value={tecnico} onChange={(e) => setTecnico(e.target.value)}
                 placeholder="Nombre y apellido: sale en el informe"
                 className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
        </div>
        <SignaturePad label="Firma del técnico" onCapture={setFirmaTec} />
        <div className="border-t pt-2" data-testid="firma-mandante">
          <input value={firmante} onChange={(e) => setFirmante(e.target.value)} placeholder="Nombre de quien firma (ESM/ENEX)"
                 className="mb-1.5 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
          <SignaturePad label="Firma del mandante (para cumplir el KPI)" onCapture={setFirmaMand} />
          {!firmaMand && !prog.cumplida && (
            <Button variant="outline" className="mt-3 min-h-11 w-full" disabled={guardando || isLoading} onClick={enviarAFirma}>
              <Send className="h-4 w-4" aria-hidden="true" /> ENEX no está: enviar para que firme después
            </Button>
          )}
        </div>
      </div>

      {/* Barra de acción */}
      <div className="fixed inset-x-0 bottom-0 mx-auto max-w-[480px] border-t bg-white p-3">
        <FaltaParaCerrar faltantes={verFaltantes === 'firma' ? faltanParaFirma : faltantes} abierto={verFaltantes !== false}
                         para={verFaltantes === 'firma' ? 'enviarlo a firma' : 'cerrar'}
                         onAbrir={(v) => setVerFaltantes(v ? 'cerrar' : false)} onIr={irAlFaltante} />
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={guardando} onClick={() => guardar('avance')}>
            {guardando ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null} Guardar avance
          </Button>
          <Button className="flex-1" disabled={guardando || isLoading} onClick={() => guardar('cierre')}>
            <CheckCircle2 className="h-4 w-4 mr-1" /> Cerrar (cumplida)
          </Button>
        </div>
      </div>
      </>)}
    </div>
  )
}
