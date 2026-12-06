'use client'

// ============================================================================
// Facturas de proveedores con el SII (MIG766)
// ----------------------------------------------------------------------------
// La ley da 8 días CORRIDOS desde que la factura llega al SII para aceptarla o
// reclamarla; después queda aceptada sola (tácita). Esta pantalla se lee de
// arriba hacia abajo:
//   1. ¿Qué vence ya?              → «Vencen pronto» (hoy/mañana en rojo)
//   2. ¿Cómo vamos?                → KPI
//   3. ¿Calza con la OC y la recepción? → bandeja con el cruce en palabras
// Aceptar / Reclamar es una acción LEGAL: la decide una persona (confirmación,
// requiere señal, queda quién y cuándo) y queda en una cola que el agente del
// PC de la oficina envía al SII. Nada se envía solo.
// ============================================================================

import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, CheckCircle2, Clock, CloudOff, FileWarning, FileX2, Hourglass, Info, PlugZap, Search, Send, ShieldAlert, Undo2, XCircle,
} from 'lucide-react'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { useRequiereSenal } from '@/hooks/use-senal'
import { useConfirm } from '@/contexts/confirm-context'
import { useToast } from '@/contexts/toast-context'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { StatCard } from '@/components/ui/stat-card'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { EmptyState } from '@/components/ui/empty-state'
import { fmtClp, fmtMM } from '@/lib/costos-operacion'
import {
  ACCIONES_ACEPTAR, ACCIONES_RECLAMO, MOTIVO_MINIMO, avisosOrigen, NOMBRE_ACCION, NOMBRE_TIPO_DTE, estadoPlazo, evaluarCruce, tipoConPlazo,
  type AccionAceptar, type AccionReclamo, type AccionSii, type EstadoPlazo,
} from '@/lib/finanzas-proveedores'
import {
  cancelarSii, confirmarEnvioSii, decidirSii, getBandejaSii, SinPermisoProveedores, type BandejaSii, type DteRecibido,
} from '@/lib/services/proveedores-sii'

const ABIERTOS = new Set(['por_revisar', 'calza', 'diferencia'])
const fechaHora = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' }) : '—'
const fecha = (s: string | null | undefined) =>
  s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'

const TONO_PLAZO: Record<EstadoPlazo['tono'], string> = {
  rojo: 'bg-red-50 text-red-800 ring-red-600/30',
  ambar: 'bg-amber-50 text-amber-900 ring-amber-600/30',
  verde: 'bg-green-50 text-green-800 ring-green-600/30',
  gris: 'bg-gray-100 text-gray-700 ring-gray-400/30',
}

function PildoraPlazo({ e }: { e: EstadoPlazo }) {
  const Icono = e.tono === 'rojo' ? AlertTriangle : e.tono === 'gris' ? Hourglass : Clock
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${TONO_PLAZO[e.tono]}`}>
      <Icono className="h-3.5 w-3.5" aria-hidden="true" /> {e.etiqueta}
    </span>
  )
}

/** Cruce en palabras (la regla vive en la base y en lib/finanzas-proveedores). */
function razonCruce(d: DteRecibido): { estado: 'calza' | 'diferencia' | 'sin_oc' | null; razon: string } {
  if (d.cruce) return evaluarCruce(d.cruce)
  return { estado: d.cruce_estado, razon: d.cruce_razon ?? 'Sin cruzar todavía' }
}

function TextoCruce({ d }: { d: DteRecibido }) {
  const c = razonCruce(d)
  const Icono = c.estado === 'calza' ? CheckCircle2 : c.estado === 'sin_oc' ? FileWarning : AlertTriangle
  const color = c.estado === 'calza' ? 'text-green-700' : c.estado === 'sin_oc' ? 'text-red-700' : 'text-amber-800'
  const avisos = avisosOrigen(d)
  return (
    <div className="space-y-1">
      <p className={`flex items-start gap-1.5 text-sm font-medium ${color}`}>
        <Icono className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> <span>{c.razon}</span>
      </p>
      {avisos.map((a) => (
        <p key={a.texto} className={`flex items-start gap-1.5 text-xs font-medium ${a.tono === 'rojo' ? 'text-red-700' : 'text-amber-800'}`}>
          {a.tono === 'rojo' ? <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <FileX2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span>{a.texto}</span>
        </p>
      ))}
    </div>
  )
}

function EstadoDecision({ d }: { d: DteRecibido }) {
  const a = d.ultima_accion
  if (d.estado === 'tacita') return <p className="text-sm text-gray-600">Aceptada tácitamente (pasaron los 8 días sin respuesta).</p>
  if (!a) {
    if (d.estado === 'enviado' && d.estado_sii) return <p className="text-sm text-gray-700">{NOMBRE_ACCION[d.estado_sii] ?? d.estado_sii} registrada en el SII.</p>
    return null
  }
  const nombre = NOMBRE_ACCION[a.accion] ?? a.accion
  if (a.estado === 'pendiente' && a.por_confirmar) {
    return (
      <p className="flex items-center gap-1.5 text-sm text-amber-900">
        <Hourglass className="h-4 w-4" aria-hidden="true" /> {nombre} decidida en simulación ({fechaHora(a.solicitado_at)}, {a.solicitado_por ?? '—'}): no se envía al SII hasta que alguien confirme el envío.
      </p>
    )
  }
  if (a.estado === 'pendiente') {
    return (
      <p className="flex items-center gap-1.5 text-sm text-blue-800">
        <Send className="h-4 w-4" aria-hidden="true" /> {nombre} por enviar al SII · pedido por {a.solicitado_por ?? '—'} el {fechaHora(a.solicitado_at)}
      </p>
    )
  }
  if (a.estado === 'enviado') {
    return (
      <p className="flex items-center gap-1.5 text-sm text-green-800">
        <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {nombre} registrada en el SII el {fechaHora(a.enviado_at)} · pedida por {a.solicitado_por ?? '—'}
      </p>
    )
  }
  return (
    <p className="flex items-center gap-1.5 text-sm text-red-700">
      <XCircle className="h-4 w-4" aria-hidden="true" /> El SII rechazó la {nombre.toLowerCase()}: {a.glosa_resp ?? `código ${a.cod_resp}`}
    </p>
  )
}

type Filtro = 'abiertas' | 'diferencia' | 'sin_oc' | 'solo_sii' | 'decididas' | 'tacitas' | 'todas'
const FILTROS: { id: Filtro; etiqueta: string }[] = [
  { id: 'abiertas', etiqueta: 'Por decidir' },
  { id: 'diferencia', etiqueta: 'Con diferencia' },
  { id: 'sin_oc', etiqueta: 'Sin OC' },
  { id: 'solo_sii', etiqueta: 'Solo en el SII' },
  { id: 'decididas', etiqueta: 'Decididas' },
  { id: 'tacitas', etiqueta: 'Tácitas' },
  { id: 'todas', etiqueta: 'Todas' },
]
function pasaFiltro(d: DteRecibido, f: Filtro): boolean {
  const c = razonCruce(d).estado
  switch (f) {
    case 'abiertas': return ABIERTOS.has(d.estado) && tipoConPlazo(d.tipo_dte)
    case 'diferencia': return ABIERTOS.has(d.estado) && c === 'diferencia'
    case 'sin_oc': return c === 'sin_oc'
    case 'solo_sii': return d.en_softland === false
    case 'decididas': return ['aceptar', 'reclamar', 'enviado'].includes(d.estado)
    case 'tacitas': return d.estado === 'tacita'
    default: return true
  }
}

export default function ProveedoresSiiPage() {
  useRequireAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const confirmar = useConfirm()
  const senal = useRequiereSenal()
  const { data, isLoading, error } = useQuery({ queryKey: ['sii-bandeja'], queryFn: () => getBandejaSii(90) })
  const [filtro, setFiltro] = useState<Filtro>('abiertas')
  const [buscar, setBuscar] = useState('')
  const [reclamo, setReclamo] = useState<DteRecibido | null>(null)
  const [aceptacion, setAceptacion] = useState<DteRecibido | null>(null)

  const ahora = useMemo(() => new Date(), [data]) // eslint-disable-line react-hooks/exhaustive-deps

  const decidir = useMutation({
    mutationFn: (v: { d: DteRecibido; accion: AccionSii; motivo: string | null }) => decidirSii(v.d.id, v.accion, v.motivo),
    onSuccess: (_r, v) => {
      toast.success(v.accion === 'ACD' || v.accion === 'ERM'
        ? `Factura ${v.d.folio}: aceptación en la cola para el SII.`
        : `Factura ${v.d.folio}: reclamo en la cola para el SII.`)
      setReclamo(null)
      setAceptacion(null)
      qc.invalidateQueries({ queryKey: ['sii-bandeja'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const confirmarEnvio = useMutation({
    mutationFn: (ids: string[]) => confirmarEnvioSii(ids),
    onSuccess: (r) => {
      toast.success(r.confirmadas === 1 ? 'Envío confirmado: el agente la manda al SII.' : `${r.confirmadas} envíos confirmados: el agente los manda al SII.`)
      qc.invalidateQueries({ queryKey: ['sii-bandeja'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const cancelar = useMutation({
    mutationFn: (colaId: string) => cancelarSii(colaId),
    onSuccess: () => { toast.info('Decisión deshecha: no se enviará al SII.'); qc.invalidateQueries({ queryKey: ['sii-bandeja'] }) },
    onError: (e: Error) => toast.error(e.message),
  })

  const lista = useMemo(() => {
    const q = buscar.trim().toLowerCase()
    return (data?.dtes ?? []).filter((d) => pasaFiltro(d, filtro)).filter((d) => !q
      || (d.razon_social ?? '').toLowerCase().includes(q) || d.rut_emisor.toLowerCase().includes(q)
      || String(d.folio).includes(q) || razonCruce(d).razon.toLowerCase().includes(q))
  }, [data, filtro, buscar])

  const vencenPronto = useMemo(() => (data?.dtes ?? [])
    .filter((d) => ABIERTOS.has(d.estado) && tipoConPlazo(d.tipo_dte))
    .map((d) => ({ d, p: estadoPlazo(d.plazo_vence, ahora) }))
    .filter(({ p }) => p.nivel === 'hoy' || p.nivel === 'manana' || p.nivel === 'pronto')
    .sort((a, b) => (a.d.plazo_vence ?? '').localeCompare(b.d.plazo_vence ?? '')), [data, ahora])

  if (isLoading) return <div className="flex justify-center py-16"><Spinner /></div>
  if (error instanceof SinPermisoProveedores) {
    return <Card><CardContent className="py-10 text-center text-sm text-gray-600">No tiene permiso para ver las facturas de proveedores. Pídalo a administración.</CardContent></Card>
  }
  if (error || !data) {
    return <Card><CardContent className="py-10 text-center text-sm text-red-700">No se pudieron cargar las facturas: {(error as Error)?.message}</CardContent></Card>
  }

  async function aceptar(d: DteRecibido, accion: AccionAceptar) {
    const c = razonCruce(d)
    const ok = await confirmar({
      titulo: `¿Aceptar la factura ${d.folio} de ${d.razon_social ?? d.rut_emisor}?`,
      mensaje: `${c.estado !== 'calza' ? `Ojo: ${c.razon}. ` : ''}${accion === 'ERM' ? 'Acuse de recibo de mercaderías o servicios: ' : ''}Aceptar es una acción legal ante el SII (Ley 19.983) y no se puede revertir una vez enviada. Queda registrado quién y cuándo.`,
      confirmar: 'Aceptar factura',
    })
    if (ok) decidir.mutate({ d, accion, motivo: null })
  }

  async function deshacer(d: DteRecibido) {
    if (!d.ultima_accion) return
    const ok = await confirmar({ titulo: `¿Deshacer la decisión sobre la factura ${d.folio}?`, mensaje: 'Todavía no se ha enviado al SII.', confirmar: 'Deshacer' })
    if (ok) cancelar.mutate(d.ultima_accion.id)
  }

  const k = data.kpi
  const modoReal = data.agente?.modo === 'real'
  const porConfirmar = data.dtes.filter((d) => d.ultima_accion?.estado === 'pendiente' && d.ultima_accion.por_confirmar)

  async function confirmarEnvios(lista: DteRecibido[]) {
    const ids = lista.map((d) => d.ultima_accion!.id)
    const ok = await confirmar({
      titulo: lista.length === 1 ? `¿Enviar al SII la decisión sobre la factura ${lista[0].folio}?` : `¿Enviar al SII ${lista.length} decisiones tomadas en simulación?`,
      mensaje: 'Se tomaron mientras el agente estaba en simulación. Revíselas antes: aceptar o reclamar es una acción legal ante el SII y no se puede revertir una vez enviada.',
      confirmar: 'Confirmar envío',
    })
    if (ok) confirmarEnvio.mutate(ids)
  }
  const pctPlazo = k.cerradas > 0 ? Math.round((k.aceptadas_en_plazo / k.cerradas) * 100) : null

  function acciones(d: DteRecibido, grande?: boolean) {
    if (!data?.puede_decidir) return null
    const abierto = ABIERTOS.has(d.estado) && tipoConPlazo(d.tipo_dte) && estadoPlazo(d.plazo_vence, ahora).nivel !== 'vencido'
      && !!d.plazo_vence
    if (d.ultima_accion?.estado === 'pendiente') {
      return (
        <div className="flex flex-wrap gap-2">
          {d.ultima_accion.por_confirmar && modoReal && (
            <Button size="sm" onClick={() => confirmarEnvios([d])} disabled={!senal.puede || confirmarEnvio.isPending}
              title={senal.motivo ?? undefined} aria-label={`Confirmar envío factura ${d.folio}`}>
              <Send className="h-4 w-4" aria-hidden="true" /> Confirmar envío
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => deshacer(d)} disabled={!senal.puede || cancelar.isPending}
            title={senal.motivo ?? undefined} aria-label={`Deshacer decisión factura ${d.folio}`}>
            <Undo2 className="h-4 w-4" aria-hidden="true" /> Deshacer
          </Button>
        </div>
      )
    }
    if (!abierto) return null
    const size = grande ? 'md' : 'sm'
    return (
      <div className="flex flex-wrap gap-2">
        <Button size={size} onClick={() => setAceptacion(d)} disabled={!senal.puede || decidir.isPending}
          title={senal.motivo ?? undefined} aria-label={`Aceptar factura ${d.folio}`}>
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Aceptar
        </Button>
        <Button size={size} variant="danger" onClick={() => setReclamo(d)} disabled={!senal.puede || decidir.isPending}
          title={senal.motivo ?? undefined} aria-label={`Reclamar factura ${d.folio}`}>
          <ShieldAlert className="h-4 w-4" aria-hidden="true" /> Reclamar
        </Button>
        {!senal.puede && <span className="self-center text-xs font-medium text-gray-600">{senal.motivo}</span>}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900">Facturas de proveedores</h1>
        <p className="text-sm text-gray-600">
          Recibidas en el SII (la lista sale del Registro de Compras y Ventas, aunque no lleguen a Softland). Hay <strong>8 días corridos</strong> desde que llegan al SII para aceptarlas o reclamarlas; después quedan aceptadas solas. Conviene decidir antes del día 7.
        </p>
      </div>

      <AvisoAgente agente={data.agente} ahora={ahora} porEnviar={k.por_enviar} />

      {modoReal && porConfirmar.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <Hourglass className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1"><strong>{porConfirmar.length} {porConfirmar.length === 1 ? 'decisión tomada' : 'decisiones tomadas'} en simulación</strong> no se envían solas al SII. Revíselas y confirme el envío (o deshágalas).</span>
          {data.puede_decidir && (
            <Button size="sm" onClick={() => confirmarEnvios(porConfirmar)} disabled={!senal.puede || confirmarEnvio.isPending}
              title={senal.motivo ?? undefined}>
              <Send className="h-4 w-4" aria-hidden="true" /> Confirmar todas
            </Button>
          )}
        </div>
      )}

      {/* 1. Vencen pronto */}
      <section aria-labelledby="titulo-vencen" className="space-y-2">
        <h2 id="titulo-vencen" className="flex items-center gap-2 text-base font-semibold text-gray-900">
          <AlertTriangle className="h-5 w-5 text-red-600" aria-hidden="true" /> Vencen pronto
          <span className="rounded-full bg-gray-100 px-2 text-sm font-medium text-gray-700">{vencenPronto.length}</span>
        </h2>
        {vencenPronto.length === 0 ? (
          <p className="rounded-lg border border-dashed border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">Nada vence en los próximos 3 días.</p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {vencenPronto.map(({ d, p }) => (
              <li key={d.id} className={`rounded-xl border bg-white p-4 shadow-sm ${p.tono === 'rojo' ? 'border-red-300' : 'border-amber-300'}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-gray-900">{d.razon_social ?? d.rut_emisor}</p>
                    <p className="text-sm text-gray-600">{NOMBRE_TIPO_DTE[d.tipo_dte] ?? `DTE ${d.tipo_dte}`} {d.folio} · <span className="tabular-nums">{fmtClp(d.total)}</span></p>
                  </div>
                  <PildoraPlazo e={p} />
                </div>
                <div className="mt-2"><TextoCruce d={d} /></div>
                <div className="mt-3">{acciones(d, true)}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 2. KPI */}
      <section aria-label="Indicadores" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard title="Aceptadas en plazo" icon={CheckCircle2} color="green"
          value={pctPlazo == null ? '—' : `${pctPlazo} %`}
          subtitle={k.cerradas > 0 ? `${k.aceptadas_en_plazo} de ${k.cerradas} con plazo cumplido · ${k.reclamadas_en_plazo} reclamadas` : 'Aún no hay facturas con el plazo cumplido'} />
        <StatCard title="En riesgo de aceptación tácita" icon={Hourglass} color="red"
          value={fmtMM(k.monto_en_riesgo)}
          subtitle={`${k.abiertas} facturas sin decidir · ${fmtMM(k.monto_en_riesgo_diferencia)} con diferencia`} />
        <StatCard title="Facturas sin OC" icon={FileWarning} color="orange" value={k.sin_oc}
          subtitle="En los últimos 90 días" />
        <StatCard title="Solo en el SII" icon={CloudOff} color="red" value={k.solo_sii ?? '—'}
          subtitle={k.solo_sii == null ? 'Sin datos de Softland todavía' : `${fmtMM(k.solo_sii_monto ?? 0)} no llegaron a Softland · ${k.sin_xml ?? 0} sin XML`} />
        <StatCard title="Por enviar al SII" icon={Send} color="blue" value={k.por_enviar}
          subtitle={`${k.tacitas} tácitas en 90 días`} />
      </section>

      {/* 3. Bandeja */}
      <section aria-labelledby="titulo-bandeja" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="titulo-bandeja" className="text-base font-semibold text-gray-900">Bandeja</h2>
          <label className="relative block w-full sm:w-72">
            <span className="sr-only">Buscar factura</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" aria-hidden="true" />
            <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Proveedor, RUT, folio u OC"
              className="h-10 w-full rounded-lg border border-gray-300 pl-9 pr-3 text-sm focus:border-pillado-green-600 focus:outline-none focus:ring-2 focus:ring-pillado-green-600/30" />
          </label>
        </div>
        <div role="group" aria-label="Filtrar bandeja" className="flex flex-wrap gap-2">
          {FILTROS.map((f) => {
            const n = (data.dtes ?? []).filter((d) => pasaFiltro(d, f.id)).length
            return (
              <button key={f.id} type="button" onClick={() => setFiltro(f.id)} aria-pressed={filtro === f.id}
                className={`min-h-[40px] rounded-full px-3 text-sm font-medium ring-1 ring-inset transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 ${
                  filtro === f.id ? 'bg-pillado-green-600 text-white ring-pillado-green-600' : 'bg-white text-gray-700 ring-gray-300 hover:bg-gray-50'}`}>
                {f.etiqueta} <span className="tabular-nums">({n})</span>
              </button>
            )
          })}
        </div>
        {!data.puede_decidir && (
          <p className="flex items-center gap-1.5 text-sm text-gray-600"><Info className="h-4 w-4" aria-hidden="true" />
            Solo lectura: aceptar o reclamar requiere el permiso «finanzas: aprobar».</p>
        )}

        {lista.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="Nada en esta bandeja" description="Cambie el filtro o la búsqueda." />
        ) : (
          <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
            {lista.map((d) => {
              const p = estadoPlazo(d.plazo_vence, ahora)
              const oc = d.referencias.find((r) => r.tipo === '801')
              return (
                <li key={d.id} className="grid gap-2 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] md:items-center">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-gray-900">{d.razon_social ?? '—'}</p>
                    <p className="text-sm text-gray-600">
                      {d.rut_emisor} · {NOMBRE_TIPO_DTE[d.tipo_dte] ?? `DTE ${d.tipo_dte}`} <strong>{d.folio}</strong> · {fecha(d.fecha_emision)}
                    </p>
                    <p className="text-sm tabular-nums text-gray-900">{fmtClp(d.total)} <span className="text-gray-500">(neto {fmtClp(d.neto + d.exento)})</span>
                      {oc && <span className="text-gray-500"> · cita OC {oc.folio}</span>}</p>
                  </div>
                  <div className="space-y-1">
                    <TextoCruce d={d} />
                    {tipoConPlazo(d.tipo_dte) && ABIERTOS.has(d.estado) && <PildoraPlazo e={p} />}
                    <EstadoDecision d={d} />
                    {d.accion_motivo && <p className="text-xs text-gray-600">Motivo: {d.accion_motivo}</p>}
                  </div>
                  <div className="md:justify-self-end">{acciones(d)}</div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {(data.softland_sin_rcv?.length ?? 0) > 0 && (
        <section aria-labelledby="titulo-inverso" className="space-y-2">
          <h2 id="titulo-inverso" className="flex items-center gap-2 text-base font-semibold text-gray-900">
            <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden="true" /> En Softland pero no en el SII
            <span className="rounded-full bg-gray-100 px-2 text-sm font-medium text-gray-700">{data.kpi.softland_sin_rcv ?? data.softland_sin_rcv!.length}</span>
          </h2>
          <p className="text-sm text-gray-600">Registradas en la contabilidad y no encontradas en el Registro de Compras del SII del mismo período. Revise el folio o el RUT, o si falta cargar el CSV de ese mes: sin el SII no hay crédito fiscal.</p>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100 bg-white text-sm shadow-sm">
            {data.softland_sin_rcv!.map((x) => (
              <li key={`${x.cod_aux}-${x.ttd_cod}-${x.num_doc}`} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                <span>{x.proveedor ?? `RUT ${x.cod_aux}`} · folio <strong>{x.num_doc}</strong> ({x.ttd_cod}) · {fecha(x.fecha)}</span>
                <span className="tabular-nums">{fmtClp(x.monto)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {aceptacion && (
        <ModalAceptar d={aceptacion} enviando={decidir.isPending} puede={senal.puede} motivoSenal={senal.motivo}
          onClose={() => setAceptacion(null)} onAceptar={(accion) => aceptar(aceptacion, accion)} />
      )}

      {reclamo && (
        <ModalReclamo d={reclamo} enviando={decidir.isPending} puede={senal.puede} motivoSenal={senal.motivo}
          onClose={() => setReclamo(null)}
          onReclamar={async (accion, motivo) => {
            const ok = await confirmar({
              titulo: `¿Reclamar la factura ${reclamo.folio} ante el SII?`,
              mensaje: 'Es una acción legal (Ley 19.983): una vez enviada al SII no se puede deshacer. Queda registrado quién y cuándo.',
              confirmar: 'Reclamar', peligro: true,
            })
            if (ok) decidir.mutate({ d: reclamo, accion, motivo })
          }} />
      )}
    </div>
  )
}

function AvisoAgente({ agente, ahora, porEnviar }: { agente: BandejaSii['agente']; ahora: Date; porEnviar: number }) {
  if (!agente?.ultimo_latido) {
    return (
      <div role="status" className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
        <PlugZap className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>El agente del SII todavía no se conecta desde el PC de la oficina. Las decisiones quedan guardadas y se envían cuando se instale.</span>
      </div>
    )
  }
  const horas = (ahora.getTime() - new Date(agente.ultimo_latido).getTime()) / 3_600_000
  return (
    <div className="space-y-2">
      {agente.modo === 'simulacion' && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span><strong>Modo simulación:</strong> el agente lee el SII pero <strong>no envía</strong> aceptaciones ni reclamos. {porEnviar > 0 ? `${porEnviar} decisiones esperan en la cola. ` : ''}Al activar el modo real, lo decidido en simulación <strong>no se envía solo</strong>: habrá que confirmarlo. Se activa en el PC de la oficina.</span>
        </div>
      )}
      <p className={`text-xs ${horas > 26 ? 'font-semibold text-red-700' : 'text-gray-600'}`}>
        Agente SII ({agente.equipo ?? 'PC oficina'}{agente.ambiente ? `, ${agente.ambiente}` : ''}): última conexión {fechaHora(agente.ultimo_latido)}
        {horas > 26 ? ' — hace más de un día: revise el PC de la oficina.' : ''}
        {agente.ultimo_error ? ` · Último error: ${agente.ultimo_error}` : ''}
      </p>
    </div>
  )
}

function ModalAceptar({ d, enviando, puede, motivoSenal, onClose, onAceptar }: {
  d: DteRecibido; enviando: boolean; puede: boolean; motivoSenal: string | null
  onClose: () => void; onAceptar: (accion: AccionAceptar) => void
}) {
  const [accion, setAccion] = useState<AccionAceptar>('ACD')
  return (
    <Modal open onClose={onClose} title={`Aceptar factura ${d.folio}`}
      description={`${d.razon_social ?? d.rut_emisor} · ${fmtClp(d.total)} · ${estadoPlazo(d.plazo_vence).etiqueta}`}>
      <form id="form-aceptar" className="space-y-4" onSubmit={(e) => { e.preventDefault(); onAceptar(accion) }}>
        <TextoCruce d={d} />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-gray-900">¿Cómo la acepta?</legend>
          {ACCIONES_ACEPTAR.map((a) => (
            <label key={a.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${accion === a.id ? 'border-pillado-green-600 bg-pillado-green-50' : 'border-gray-200'}`}>
              <input type="radio" name="accion-aceptar" value={a.id} checked={accion === a.id} onChange={() => setAccion(a.id)} className="mt-1 h-4 w-4" />
              <span><span className="block text-sm font-medium text-gray-900">{a.titulo}</span>
                <span className="block text-xs text-gray-600">{a.ayuda}</span></span>
            </label>
          ))}
        </fieldset>
      </form>
      <ModalFooter className="-mx-6 -mb-6 mt-4">
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button type="submit" form="form-aceptar" disabled={!puede || enviando} loading={enviando} title={motivoSenal ?? undefined}>
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Aceptar ante el SII
        </Button>
      </ModalFooter>
    </Modal>
  )
}

function ModalReclamo({ d, enviando, puede, motivoSenal, onClose, onReclamar }: {
  d: DteRecibido; enviando: boolean; puede: boolean; motivoSenal: string | null
  onClose: () => void; onReclamar: (accion: AccionReclamo, motivo: string) => void
}) {
  const [accion, setAccion] = useState<AccionReclamo>('RCD')
  const sugerido = razonCruce(d)
  const [motivo, setMotivo] = useState(sugerido.estado !== 'calza' ? sugerido.razon : '')
  const valido = motivo.trim().length >= MOTIVO_MINIMO
  return (
    <Modal open onClose={onClose} title={`Reclamar factura ${d.folio}`}
      description={`${d.razon_social ?? d.rut_emisor} · ${fmtClp(d.total)} · ${estadoPlazo(d.plazo_vence).etiqueta}`}>
      <form id="form-reclamo" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valido) onReclamar(accion, motivo.trim()) }}>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-gray-900">¿Qué reclama?</legend>
          {ACCIONES_RECLAMO.map((a) => (
            <label key={a.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${accion === a.id ? 'border-red-400 bg-red-50' : 'border-gray-200'}`}>
              <input type="radio" name="accion" value={a.id} checked={accion === a.id} onChange={() => setAccion(a.id)} className="mt-1 h-4 w-4" />
              <span><span className="block text-sm font-medium text-gray-900">{a.titulo}</span>
                <span className="block text-xs text-gray-600">{a.ayuda}</span></span>
            </label>
          ))}
        </fieldset>
        <div>
          <label htmlFor="motivo-reclamo" className="text-sm font-medium text-gray-900">Motivo (queda registrado)</label>
          <textarea id="motivo-reclamo" value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} required minLength={MOTIVO_MINIMO}
            aria-describedby="ayuda-motivo"
            className="mt-1 w-full rounded-lg border border-gray-300 p-2 text-sm focus:border-pillado-green-600 focus:outline-none focus:ring-2 focus:ring-pillado-green-600/30" />
          <p id="ayuda-motivo" className="text-xs text-gray-600">Al menos {MOTIVO_MINIMO} letras. El SII no recibe el motivo: es para el registro interno y el proveedor.</p>
        </div>
      </form>
      <ModalFooter className="-mx-6 -mb-6 mt-4">
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button type="submit" form="form-reclamo" variant="danger" disabled={!valido || !puede || enviando} loading={enviando}
          title={motivoSenal ?? undefined}>
          <ShieldAlert className="h-4 w-4" aria-hidden="true" /> Reclamar ante el SII
        </Button>
      </ModalFooter>
    </Modal>
  )
}
