'use client'

// [MIG745] Puntos de retención de Calidad.
// - En la OT (teléfono del mecánico): ver los puntos, «Pedir inspección».
// - Para Calidad (o el jefe de taller como suplente): aceptar con valor medido
//   y foto, o rechazar con nota (crea NC de retrabajo).
// La OT no se finaliza mientras un punto esté pendiente, pedido o rechazado.

import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, CheckCircle2, Clock, Hand, XCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePermissions } from '@/hooks/use-permissions'
import { subirEvidencia } from '@/lib/image/evidencia'
import { CHECKLIST_BUCKET_FOTOS } from '@/lib/services/checklist-v2'
import { cn, errorMessage } from '@/lib/utils'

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
}

const ROLES_FIRMA = ['auditor_calidad', 'administrador', 'jefe_mantenimiento', 'supervisor']

const ESTADO_UI: Record<PuntoRetencion['estado'], { t: string; c: string }> = {
  pendiente: { t: 'Sin pedir inspección', c: 'bg-gray-100 text-gray-700' },
  solicitado: { t: 'Esperando a Calidad', c: 'bg-amber-100 text-amber-800' },
  aceptado: { t: 'Aceptado', c: 'bg-green-100 text-green-800' },
  rechazado: { t: 'Rechazado: corregir', c: 'bg-red-100 text-red-800' },
}

const fecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

export function usePuntosRetencion(filtro: { otId?: string; abiertos?: boolean }) {
  return useQuery({
    queryKey: ['calidad-puntos-retencion', filtro],
    staleTime: 15_000,
    queryFn: async () => {
      let q = supabase.from('v_calidad_puntos_retencion').select('*')
      if (filtro.otId) q = q.eq('ot_id', filtro.otId)
      if (filtro.abiertos) q = q.in('estado', ['pendiente', 'solicitado', 'rechazado'])
      const { data, error } = await q.order('created_at', { ascending: true }).limit(300)
      if (error) throw error
      const orden = ['solicitado', 'rechazado', 'pendiente', 'aceptado']
      return ((data ?? []) as PuntoRetencion[]).sort((a, b) => orden.indexOf(a.estado) - orden.indexOf(b.estado))
    },
  })
}

/** Una tarjeta por punto: pedir inspección (mecánico) o firmar (Calidad). */
export function PuntoRetencionCard({ p, compacto = false }: { p: PuntoRetencion; compacto?: boolean }) {
  const { rol } = usePermissions()
  const qc = useQueryClient()
  const puedeFirmar = !!rol && ROLES_FIRMA.includes(rol)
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
    setErr(null); setBusy(true)
    const { error } = await supabase.rpc('rpc_pr_resolver', {
      p_id: p.id,
      p_aceptado: aceptado,
      p_valor: valor.trim() === '' ? null : Number(valor.replace(',', '.')),
      p_foto_url: foto,
      p_nota: nota.trim() || null,
    })
    setBusy(false)
    if (error) { setErr(errorMessage(error, 'No se pudo firmar')); return }
    setAbrir(false); setValor(''); setNota(''); setFoto(null)
    refrescar()
  }

  const ui = ESTADO_UI[p.estado]
  const abierto = p.estado !== 'aceptado'

  return (
    <div className={cn('rounded-lg border p-2.5 text-sm', p.estado === 'rechazado' ? 'border-red-300' : p.estado === 'solicitado' ? 'border-amber-300' : 'border-gray-200')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-gray-900">
            {!compacto && p.patente && <span className="mr-1">{p.patente} ·</span>}
            {p.nombre}
            {!compacto && <span className="ml-1 text-xs font-normal text-gray-500">OT {p.ot_folio}</span>}
          </div>
          <div className="text-xs text-gray-600">{p.criterio}</div>
        </div>
        <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium', ui.c)}>{ui.t}</span>
      </div>

      {p.estado === 'aceptado' && (
        <div className="mt-1 flex items-center gap-1 text-xs text-green-700">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {p.valor != null && <span className="font-semibold">{p.valor} {p.unidad}</span>}
          <span>· {p.firmado_por}{p.firmado_suplente ? ' (suplente)' : ''} · {fecha(p.firmado_at)}</span>
          {p.foto_url && <a href={p.foto_url} target="_blank" rel="noreferrer" className="underline">foto</a>}
        </div>
      )}
      {p.estado === 'rechazado' && p.nota && (
        <div className="mt-1 flex items-start gap-1 text-xs text-red-700">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {p.nota} · {p.firmado_por}
        </div>
      )}
      {p.estado === 'solicitado' && (
        <div className="mt-1 flex items-center gap-1 text-xs text-amber-700">
          <Clock className="h-3.5 w-3.5" /> Pedido por {p.solicitado_por ?? '—'} · {fecha(p.solicitado_at)}
        </div>
      )}

      {abierto && (p.estado === 'pendiente' || p.estado === 'rechazado') && (
        <button type="button" disabled={busy} onClick={pedir}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          <Hand className="h-4 w-4" /> {p.estado === 'rechazado' ? 'Corregido: pedir inspección de nuevo' : 'Pedir inspección a Calidad'}
        </button>
      )}

      {abierto && puedeFirmar && !abrir && (
        <button type="button" onClick={() => setAbrir(true)}
          className="mt-2 w-full rounded-lg border border-emerald-600 px-3 py-1.5 text-sm font-medium text-emerald-700">
          Firmar como Calidad
        </button>
      )}

      {abrir && (
        <div className="mt-2 space-y-2 rounded-md bg-gray-50 p-2">
          {p.requiere_valor && (
            <label className="block text-xs font-medium text-gray-700">
              Valor medido ({p.unidad})
              <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)}
                className="mt-0.5 w-full rounded border px-2 py-1.5 text-sm" />
            </label>
          )}
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept="image/*" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) subir(f); e.target.value = '' }} />
            <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1 rounded border bg-white px-2 py-1.5 text-xs">
              <Camera className="h-4 w-4" /> {foto ? 'Cambiar foto' : 'Foto del trabajo'}
            </button>
            {foto && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={foto} alt="" className="h-10 w-10 rounded object-cover" />
            )}
          </div>
          <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2}
            placeholder="Nota (obligatoria si rechaza: qué falta corregir)"
            className="w-full rounded border px-2 py-1 text-sm" />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => resolver(true)}
              className="flex-1 rounded-md bg-emerald-600 px-2 py-1.5 text-sm font-semibold text-white disabled:opacity-50">Aceptar</button>
            <button type="button" disabled={busy} onClick={() => resolver(false)}
              className="flex-1 rounded-md bg-red-600 px-2 py-1.5 text-sm font-semibold text-white disabled:opacity-50">Rechazar</button>
            <button type="button" onClick={() => { setAbrir(false); setErr(null) }}
              className="rounded-md px-2 py-1.5 text-sm text-gray-600">Cancelar</button>
          </div>
        </div>
      )}
      {err && <div className="mt-1 text-xs text-red-700">{err}</div>}
    </div>
  )
}

/** Sección para la página de la OT (móvil del taller). No muestra nada si la OT no tiene puntos. */
export function PuntosRetencionOT({ otId }: { otId: string }) {
  const { data } = usePuntosRetencion({ otId })
  if (!data?.length) return null
  const abiertos = data.filter((p) => p.estado !== 'aceptado').length
  return (
    <div className="space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50/50 p-3">
      <div className="text-sm font-bold text-amber-900">
        Puntos de retención de Calidad {abiertos > 0 ? `· ${abiertos} por firmar` : '· todos firmados'}
      </div>
      <p className="text-[11px] text-amber-900">
        Trabajo crítico: al terminarlo pide la inspección. La OT no se puede finalizar hasta que Calidad lo acepte.
      </p>
      {data.map((p) => <PuntoRetencionCard key={p.id} p={p} compacto />)}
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
