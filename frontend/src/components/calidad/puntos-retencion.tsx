'use client'

// [MIG745] Puntos de retención de Calidad.
// - En la OT (teléfono del mecánico): ver los puntos, «Pedir inspección».
// - Para Calidad (o el jefe de taller como suplente): aceptar con valor medido
//   y foto, o rechazar con nota (crea NC de retrabajo).
// La OT no se finaliza mientras un punto esté pendiente, pedido o rechazado.

import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Camera, CheckCircle2, Clock, Hand, WifiOff, XCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePermissions } from '@/hooks/use-permissions'
import { subirEvidencia } from '@/lib/image/evidencia'
import { CHECKLIST_BUCKET_FOTOS } from '@/lib/services/checklist-v2'
import { cn, errorMessage } from '@/lib/utils'
import { getPuntosRetencionOT } from '@/lib/offline/taller-mecanico-sync'
import { useNetworkStatus } from '@/hooks/use-calama-offline'

export interface PuntoRetencion {
  id: string
  ot_id: string
  ot_folio: string
  ot_estado: string
  activo_id: string | null
  patente: string | null
  plantilla_codigo: string
  nombre: string
  criterio: string
  requiere_valor: boolean
  unidad: string | null
  requiere_foto: boolean
  origen: 'auto' | 'manual'
  estado: 'pendiente' | 'solicitado' | 'aceptado' | 'rechazado'
  n_nc: number
  solicitado_at: string | null
  solicitado_por: string | null
  valor: number | null
  foto_url: string | null
  nota: string | null
  firmado_at: string | null
  firmado_por: string | null
  firmado_suplente: boolean
  rechazos: number
  created_at: string
  /** NC que originan el punto (MIG746). */
  motivo_nc?: string | null
}

const ROLES_FIRMA = ['auditor_calidad', 'administrador', 'jefe_mantenimiento', 'supervisor']
const ROLES_ANULAR = ['auditor_calidad', 'administrador']
export const PR_ABIERTOS = ['pendiente', 'solicitado', 'rechazado']

/** «1.200» → 1200, «12,5» → 12.5, «650 Nm» → 650. Vacío o ilegible → null. */
export function leerValor(t: string): number | null {
  let s = t.trim().replace(/[^\d.,-]/g, '')
  if (!s) return null
  if (s.includes('.') && s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
  else s = s.replace(',', '.')
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

const ESTADO_UI: Record<PuntoRetencion['estado'], { t: string; c: string }> = {
  pendiente: { t: 'Sin pedir inspección', c: 'bg-gray-100 text-gray-700' },
  solicitado: { t: 'Esperando a Calidad', c: 'bg-amber-100 text-amber-800' },
  aceptado: { t: 'Aceptado', c: 'bg-green-100 text-green-800' },
  rechazado: { t: 'Rechazado: corregir', c: 'bg-red-100 text-red-800' },
}

const fecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

const ORDEN = ['solicitado', 'rechazado', 'pendiente', 'aceptado']
const ordenar = (l: PuntoRetencion[]) => [...l].sort((a, b) => ORDEN.indexOf(a.estado) - ORDEN.indexOf(b.estado))

/** De una OT: con señal trae y guarda en el teléfono; sin señal muestra lo guardado. */
export function usePuntosRetencionOT(otId: string) {
  return useQuery({
    queryKey: ['calidad-puntos-retencion', { otId }],
    // Sin red react-query pausa la consulta; esta lee lo guardado en el teléfono.
    networkMode: 'always',
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    // Mientras espera a Calidad (o le rechazaron) se mira cada 30 s: así ve la firma sin salir.
    refetchInterval: (q) => ((q.state.data?.filas ?? []).some((p) => p.estado === 'solicitado' || p.estado === 'rechazado') ? 30_000 : false),
    queryFn: async () => {
      const r = await getPuntosRetencionOT(otId)
      return { filas: ordenar(r.filas as unknown as PuntoRetencion[]), guardado_at: r.guardado_at }
    },
  })
}

export function usePuntosRetencion(filtro: { abiertos?: boolean }) {
  return useQuery({
    queryKey: ['calidad-puntos-retencion', filtro],
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    queryFn: async () => {
      let q = supabase.from('v_calidad_puntos_retencion').select('*')
      if (filtro.abiertos) q = q.in('estado', PR_ABIERTOS)
      const { data, error } = await q.order('created_at', { ascending: true }).limit(300)
      if (error) throw error
      return ordenar((data ?? []) as PuntoRetencion[])
    },
  })
}

/** Una tarjeta por punto: pedir inspección (mecánico) o firmar (Calidad). */
export function PuntoRetencionCard({ p, compacto = false }: { p: PuntoRetencion; compacto?: boolean }) {
  const { rol } = usePermissions()
  const qc = useQueryClient()
  const puedeFirmar = !!rol && ROLES_FIRMA.includes(rol)
  const puedeAnular = !!rol && ROLES_ANULAR.includes(rol)
  const online = useNetworkStatus()
  const [anular, setAnular] = useState(false)
  const [abrir, setAbrir] = useState(false)
  const [valor, setValor] = useState('')
  const [nota, setNota] = useState('')
  const [foto, setFoto] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const refrescar = () => qc.invalidateQueries({ queryKey: ['calidad-puntos-retencion'] })

  const pedir = async () => {
    setErr(null); setBusy(true)
    const { error } = await supabase.rpc('rpc_pr_solicitar', { p_id: p.id })
    setBusy(false)
    if (error) setErr(errorMessage(error, 'No se pudo pedir la inspección')); else refrescar()
  }

  const subir = async (f: File) => {
    setErr(null); setBusy(true)
    try {
      setFoto(await subirEvidencia(CHECKLIST_BUCKET_FOTOS, `puntos-retencion/${p.ot_id}/${p.id}`, f))
    } catch (e) {
      setErr(errorMessage(e, 'No se pudo subir la foto'))
    } finally { setBusy(false) }
  }

  const resolver = async (aceptado: boolean) => {
    setErr(null)
    if (aceptado && p.requiere_valor && leerValor(valor) === null) { setErr(`Anote el valor medido en ${p.unidad ?? 'números'} (solo el número).`); return }
    if (aceptado && p.requiere_foto && !foto) { setErr('Falta la foto del trabajo.'); return }
    if (!aceptado && nota.trim().length < 5) { setErr('Para rechazar, escriba qué falta corregir.'); return }
    setBusy(true)
    const { error } = await supabase.rpc('rpc_pr_resolver', {
      p_id: p.id,
      p_aceptado: aceptado,
      p_valor: leerValor(valor),
      p_foto_url: foto,
      p_nota: nota.trim() || null,
    })
    setBusy(false)
    if (error) { setErr(errorMessage(error, 'No se pudo firmar')); return }
    setAbrir(false); setValor(''); setNota(''); setFoto(null)
    refrescar()
  }

  const anularPunto = async () => {
    setErr(null)
    if (nota.trim().length < 5) { setErr('Escriba por qué este punto no aplica.'); return }
    setBusy(true)
    const { error } = await supabase.rpc('rpc_pr_anular', { p_id: p.id, p_motivo: nota.trim() })
    setBusy(false)
    if (error) { setErr(errorMessage(error, 'No se pudo anular')); return }
    setAnular(false); setNota('')
    refrescar()
  }

  const ui = ESTADO_UI[p.estado]
  const abierto = p.estado !== 'aceptado'

  return (
    <div className={cn('rounded-lg border bg-white p-3 text-sm', p.estado === 'rechazado' ? 'border-red-400' : p.estado === 'solicitado' ? 'border-amber-400' : 'border-gray-200')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-base font-semibold text-gray-900">
            {!compacto && p.patente && <span className="mr-1">{p.patente} ·</span>}
            {p.nombre}
            {!compacto && <span className="ml-1 text-xs font-normal text-gray-600">OT {p.ot_folio}</span>}
          </div>
          <div className="text-sm text-gray-700">{p.criterio}</div>
          {p.motivo_nc && <div className="mt-0.5 text-xs text-gray-600">Por: {p.motivo_nc}</div>}
        </div>
        <span className={cn('shrink-0 rounded px-2 py-1 text-xs font-semibold', ui.c)}>{ui.t}</span>
      </div>

      {p.estado === 'aceptado' && (
        <div className="mt-1 flex flex-wrap items-center gap-1 text-sm text-green-800">
          <CheckCircle2 className="h-4 w-4" />
          {p.valor != null && <span className="font-semibold">{p.valor} {p.unidad}</span>}
          <span>· {p.firmado_por}{p.firmado_suplente ? ' (suplente)' : ''} · {fecha(p.firmado_at)}</span>
          {p.foto_url && <a href={p.foto_url} target="_blank" rel="noreferrer" className="underline">foto</a>}
        </div>
      )}
      {p.estado === 'rechazado' && p.nota && (
        <div className="mt-2 flex items-start gap-1.5 rounded-md bg-red-50 px-2 py-1.5 text-sm font-medium text-red-800">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> Calidad rechazó: {p.nota} ({p.firmado_por})
        </div>
      )}
      {p.estado === 'solicitado' && (
        <div className="mt-1 flex items-center gap-1 text-sm text-amber-800">
          <Clock className="h-4 w-4 shrink-0" /> Inspección pedida{p.solicitado_por ? ` por ${p.solicitado_por}` : ''}{p.solicitado_at ? ` el ${fecha(p.solicitado_at)}` : ''}. Calidad viene a revisar.
        </div>
      )}

      {abierto && (p.estado === 'pendiente' || p.estado === 'rechazado') && (
        <button type="button" disabled={busy || !online} onClick={pedir}
          className="mt-2 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 text-base font-semibold text-white disabled:opacity-50">
          <Hand className="h-5 w-5" />
          {!online ? 'Sin señal: pídela al volver la señal'
            : p.estado === 'rechazado' ? 'Ya corregí: pedir inspección de nuevo' : 'Terminé: pedir inspección a Calidad'}
        </button>
      )}

      {abierto && puedeFirmar && !abrir && !anular && (
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={() => { setAbrir(true); setErr(null) }}
            className="min-h-[44px] flex-1 rounded-xl border-2 border-emerald-600 px-3 text-sm font-semibold text-emerald-700">
            Firmar como Calidad
          </button>
          {puedeAnular && (
            <button type="button" onClick={() => { setAnular(true); setErr(null) }}
              className="flex min-h-[44px] items-center gap-1 rounded-xl border border-gray-300 px-3 text-sm text-gray-700">
              <Ban className="h-4 w-4" /> No aplica
            </button>
          )}
        </div>
      )}

      {anular && (
        <div className="mt-2 space-y-2 rounded-md bg-gray-50 p-2">
          <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2}
            placeholder="Por qué no aplica (ej. la NC es de la rueda de repuesto, no se desmontó rueda)"
            className="w-full rounded border px-2 py-1.5 text-sm" />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={anularPunto}
              className="min-h-[44px] flex-1 rounded-xl bg-gray-700 px-2 text-sm font-semibold text-white disabled:opacity-50">Anular punto</button>
            <button type="button" onClick={() => { setAnular(false); setErr(null) }}
              className="min-h-[44px] rounded-xl px-3 text-sm text-gray-600">Cancelar</button>
          </div>
        </div>
      )}

      {abrir && (
        <div className="mt-2 space-y-2 rounded-md bg-gray-50 p-2">
          {p.estado === 'pendiente' && (
            <p className="text-xs text-amber-800">El mecánico todavía no pide la inspección: confirme que el trabajo está terminado.</p>
          )}
          {p.requiere_valor && (
            <label className="block text-sm font-medium text-gray-800">
              Valor medido ({p.unidad})
              <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)}
                placeholder={p.unidad === 'Nm' ? 'ej. 650' : p.unidad === 'mm' ? 'ej. 12,5' : 'ej. 30'}
                className="mt-0.5 w-full rounded border px-2 py-2 text-base" />
            </label>
          )}
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept="image/*" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) subir(f); e.target.value = '' }} />
            <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl border bg-white px-3 text-sm">
              <Camera className="h-5 w-5" /> {foto ? 'Cambiar foto' : 'Foto del trabajo'}
            </button>
            {foto && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={foto} alt="" className="h-11 w-11 rounded object-cover" />
            )}
          </div>
          <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2}
            placeholder="Nota (obligatoria si rechaza: qué falta corregir)"
            className="w-full rounded border px-2 py-1.5 text-sm" />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => resolver(true)}
              className="min-h-[44px] flex-1 rounded-xl bg-emerald-600 px-2 text-sm font-semibold text-white disabled:opacity-50">Aceptar</button>
            <button type="button" disabled={busy} onClick={() => resolver(false)}
              className="min-h-[44px] flex-1 rounded-xl bg-red-600 px-2 text-sm font-semibold text-white disabled:opacity-50">Rechazar</button>
            <button type="button" onClick={() => { setAbrir(false); setErr(null) }}
              className="min-h-[44px] rounded-xl px-3 text-sm text-gray-600">Cancelar</button>
          </div>
        </div>
      )}
      {err && <div className="mt-1 text-sm font-medium text-red-700">{err}</div>}
    </div>
  )
}

/** Sección para la página de la OT (móvil del taller). Funciona sin señal con lo guardado. */
export function PuntosRetencionOT({ otId }: { otId: string }) {
  const { data } = usePuntosRetencionOT(otId)
  const filas = data?.filas ?? []
  if (!filas.length) return null
  const abiertos = filas.filter((p) => p.estado !== 'aceptado').length
  return (
    <div id="puntos-retencion" className="scroll-mt-4 space-y-2 rounded-xl border-2 border-amber-400 bg-amber-50 p-3">
      <div className="text-base font-bold text-amber-900">
        Firma de Calidad {abiertos > 0 ? `· ${abiertos} por firmar` : '· todo firmado ✓'}
      </div>
      <p className="text-sm text-amber-900">
        Trabajo crítico: cuando lo termines, pide la inspección. La OT no se puede finalizar hasta que Calidad lo acepte.
      </p>
      {data?.guardado_at && (
        <p className="flex items-center gap-1 text-xs text-gray-700">
          <WifiOff className="h-3.5 w-3.5" /> Sin señal: estado guardado el {fecha(data.guardado_at)}.
        </p>
      )}
      {filas.map((p) => <PuntoRetencionCard key={p.id} p={p} compacto />)}
    </div>
  )
}

/** Pestaña de Calidad: lo que espera firma, primero. */
export function PuntosRetencionCalidad() {
  const [verTodos, setVerTodos] = useState(false)
  const { data, isLoading } = usePuntosRetencion({ abiertos: !verTodos })
  const solicitados = (data ?? []).filter((p) => p.estado === 'solicitado').length
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-gray-600">
          {solicitados > 0 ? `${solicitados} inspección(es) pedida(s) esperan su firma. ` : ''}
          Torque de ruedas, frenos, dirección, soldadura estructural y hermeticidad: SICOM los agrega solos cuando una NC de la OT toca ese sistema.
        </p>
        <label className="flex items-center gap-1 text-sm text-gray-600">
          <input type="checkbox" checked={verTodos} onChange={(e) => setVerTodos(e.target.checked)} /> Ver también aceptados
        </label>
      </div>
      {isLoading ? <p className="text-sm text-gray-500">Cargando…</p>
        : !data?.length ? <p className="py-8 text-center text-sm text-gray-500">No hay puntos de retención abiertos.</p>
        : <div className="grid gap-2 md:grid-cols-2">{data.map((p) => <PuntoRetencionCard key={p.id} p={p} />)}</div>}
    </div>
  )
}
