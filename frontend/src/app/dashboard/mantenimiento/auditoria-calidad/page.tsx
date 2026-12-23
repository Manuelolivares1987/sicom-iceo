'use client'

import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  ShieldCheck, AlertTriangle, CheckCircle2, XCircle, MinusCircle,
  ClipboardList, Clock, PlusCircle, FileWarning, Gauge,
  Calendar, Truck, Hand, ChevronLeft, ChevronRight, ChevronDown, Play, Trash2, Layers, Save, Camera, FileText,
} from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Badge } from '@/components/ui/badge'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { SignaturePad } from '@/components/ui/signature-pad'
import { useToast } from '@/contexts/toast-context'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { usePermissions } from '@/hooks/use-permissions'
import { SalidasArriendoCalidad } from '@/components/calidad/salidas-arriendo'
import { NcPorEquipoCalidad } from '@/components/calidad/nc-por-equipo'
import { PuntosRetencionCalidad } from '@/components/calidad/puntos-retencion'
import {
  useAuditoriasPendientes, useAuditoriaItems, useEquiposParaAuditar, useCalidadPuedeTerreno,
  useIniciarAuditoria, useResolverAuditoria, useDiferidosActivo,
  useDiferirItem, useGenerarOtPendientes, useKpiCalidadTaller,
  useGuardarAvanceAuditoria,
  type AuditoriaItem,
} from '@/hooks/use-control-calidad'
import {
  getTareasSemanaCalidad, agregarTareaCalidad, actualizarTareaCalidad, eliminarTareaCalidad,
  copiarSemanaCalidad, lunesDeIsoCalidad, CALIDAD_TIPO_LABEL,
  type CalidadPlanTarea, type CalidadTareaTipo,
} from '@/lib/services/calidad-plan'
import { subirFirma } from '@/lib/services/verificacion'
import { subirEvidencia } from '@/lib/image/evidencia'
import { subirFotoItemAuditoria } from '@/lib/services/informe-salida'
import { sincronizarNc } from '@/lib/services/calidad-avance'
import { InformarOperaciones } from '@/components/calidad/informar-operaciones'
import { NcPorVerificar, useNcPorVerificar } from '@/components/calidad/nc-por-verificar'
import { InformesSalidaLista } from '@/components/calidad/informes-salida-lista'
import { supabase } from '@/lib/supabase'
import { cn, errorMessage, todayISO } from '@/lib/utils'
import { reportarError } from '@/lib/reportar-error'
import {
  posicionesNeumatico, medicionesDe, parseMedida, bandaBajoUmbral, fueraDeRango, fmt,
  CAMPOS_NEUMATICO, UMBRAL_BANDA_MM, type MedicionNeumatico, type CampoMedicion,
} from '@/lib/calidad-neumaticos'
import { motivoChecklistNoCierra } from '@/lib/calidad-cierre'
import { avanceDesdePapeles, esPdf, getPapelesSicom, papelDelPunto } from '@/lib/calidad-documentos'
import { etiquetaEstadoActivo } from '@/lib/alertas-labels'
import { useConfirm } from '@/contexts/confirm-context'

type Res = 'ok' | 'no_ok' | 'na' | 'pendiente'

const ESTADO_PAPEL = {
  vigente: 'vigente', por_vencer: 'por vencer', vencido: 'vencido',
  no_aplica: 'cargado, no vence', sin_fecha: 'cargado sin fecha: revísela',
} as const

/** «hoy 15:02» / «ayer 18:40» / «el 31-07». Para retomar sin hacer cuentas. */
function cuandoFue(iso: string): string {
  const d = new Date(iso)
  const hora = d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })
  const dia = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const dias = Math.round((dia(new Date()) - dia(d)) / 86_400_000)
  if (dias <= 0) return `hoy ${hora}`
  if (dias === 1) return `ayer ${hora}`
  // Con día/mes en números, «7/8» puede leerse 7 de agosto u 8 de julio. Con el
  // mes en letras no hay dos lecturas posibles.
  return `el ${d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })} a las ${hora}`
}

// useSearchParams exige Suspense en el prerender (Next 14).
export default function AuditoriaCalidadPage() {
  return (
    <Suspense fallback={null}>
      <AuditoriaCalidadPageInner />
    </Suspense>
  )
}

function AuditoriaCalidadPageInner() {
  const confirmar = useConfirm()
  useRequireAuth()
  const { rol, canApprove } = usePermissions()
  // [MIG260] Tiene que calzar con lo que acepta la base (fn_resolver_auditoria_calidad
  // y rpc_guardar_avance_auditoria): solo auditor_calidad y administrador. Antes la
  // pantalla también habilitaba a quien aprueba mantenimiento, y ese perfil marcaba
  // todos los ítems para recibir el rechazo recién al apretar Aprobar.
  const puedeAuditar = rol === 'auditor_calidad' || rol === 'administrador'
  const { data: porVerificar = [] } = useNcPorVerificar()
  // Planificar la semana de calidad lo permite un grupo más amplio
  // (fn_calidad_plan_autorizado); generar el chequeo masivo, la jefatura.
  const puedeGestionar = puedeAuditar || canApprove('mantenimiento')
  const puedeGenerarMasivo = rol === 'administrador' || canApprove('mantenimiento')
  // [MIG747] Supervisor de la operación con taller externo (Calama): hace el
  // checklist en terreno y lo envía; Calidad firma a distancia.
  const { data: puedeTerreno = false } = useCalidadPuedeTerreno()

  const [backfillRunning, setBackfillRunning] = useState(false)
  const [backfillMsg, setBackfillMsg] = useState<string | null>(null)
  const pasarDisponiblesPorCalidad = async () => {
    if (!(await confirmar({ titulo: '¿Crear las OT de inspección?', mensaje: 'Se creará una OT de inspección (con su checklist de calidad) para cada equipo disponible.', confirmar: 'Sí, crear' }))) return
    setBackfillRunning(true); setBackfillMsg(null)
    try {
      const { data, error } = await supabase.rpc('fn_crear_ot_inspeccion_disponibles')
      if (error) throw error
      const r = data as { ot_creadas: number; omitidos_ya_en_proceso: number; omitidos_sin_contrato_faena: number }
      setBackfillMsg(`OT creadas: ${r.ot_creadas} · ya en proceso: ${r.omitidos_ya_en_proceso} · sin contrato/faena: ${r.omitidos_sin_contrato_faena}`)
    } catch (e) {
      setBackfillMsg(`Error: ${(e as Error).message}`)
    } finally {
      setBackfillRunning(false)
    }
  }

  const { data: kpi } = useKpiCalidadTaller()
  const { data: pendientes = [], isLoading: loadingPend } = useAuditoriasPendientes()
  const { data: equipos = [] } = useEquiposParaAuditar()
  const [buscaEquipo, setBuscaEquipo] = useState('')
  const equiposFiltrados = useMemo(() => {
    const q = buscaEquipo.trim().toLowerCase()
    if (!q) return equipos
    return (equipos as Array<{ patente?: string | null; codigo?: string | null }>).filter((e) =>
      (e.patente ?? '').toLowerCase().includes(q) || (e.codigo ?? '').toLowerCase().includes(q))
  }, [equipos, buscaEquipo])
  const iniciar = useIniciarAuditoria()

  const [sel, setSel] = useState<SelAuditoria | null>(null)
  // ?tab=plan abre directo el plan semanal (entrada propia en el sidebar).
  const searchParams = useSearchParams()
  const [tab, setTab] = useState<'auditorias' | 'verificar' | 'informes' | 'plan' | 'salidas' | 'nc' | 'retencion'>('auditorias')
  useEffect(() => {
    const t = searchParams.get('tab')
    if (t === 'verificar' || t === 'informes' || t === 'plan' || t === 'salidas' || t === 'nc' || t === 'retencion') setTab(t)
  }, [searchParams])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-emerald-600" /> Auditoría de calidad (pre-operativo)
        </h1>
        <p className="text-sm text-muted-foreground">
          Liberación a servicio. El auditor de calidad aprueba la calidad técnica + la
          documentación del equipo. Su firma es el visto bueno de calidad (ready-to-rent).
        </p>
        {puedeGenerarMasivo && tab === 'auditorias' && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button size="sm" variant="outline" disabled={backfillRunning}
              onClick={pasarDisponiblesPorCalidad}>
              <ClipboardList className="h-4 w-4 mr-1" />
              {backfillRunning ? 'Generando…' : 'Pasar disponibles por calidad'}
            </Button>
            {backfillMsg && <span className="text-xs text-muted-foreground">{backfillMsg}</span>}
          </div>
        )}
      </div>

      {/* Tabs: Auditorías | Plan semanal */}
      <div className="-mx-1 flex gap-1 overflow-x-auto border-b px-1">
        {([['auditorias', 'Auditorías', ShieldCheck], ['verificar', 'Por verificar', CheckCircle2], ['informes', 'Informes de salida', FileText], ['plan', 'Plan semanal', Layers], ['retencion', 'Puntos de retención', Hand], ['nc', 'No conformidades', FileWarning], ['salidas', 'Salidas a arriendo', Truck]] as const).map(([id, label, Icon]) => (
          <button key={id} onClick={() => setTab(id)}
                  className={cn('flex shrink-0 items-center gap-1 whitespace-nowrap px-3 py-2 text-sm font-medium border-b-2 transition-colors',
                    tab === id ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-gray-500 hover:text-gray-700')}>
            <Icon className="h-4 w-4" /> {label}
            {id === 'verificar' && porVerificar.length > 0 && (
              <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white">{porVerificar.length}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'verificar' && <NcPorVerificar puedeVerificar={puedeAuditar} />}
      {tab === 'informes' && <InformesSalidaLista puedeEnviar={puedeAuditar} />}
      {tab === 'retencion' && <PuntosRetencionCalidad />}
      {tab === 'nc' && <NcPorEquipoCalidad puedeGestionar={puedeAuditar} />}
      {tab === 'salidas' && <SalidasArriendoCalidad puedeRevisar={puedeAuditar} />}

      {tab === 'plan' && (
        <PlanSemanalCalidad
          puedeAuditar={puedeGestionar}
          equipos={equipos as EquipoCalidad[]}
          onIniciarAuditoria={async (activoId, label) => {
            const r: any = await iniciar.mutateAsync({ activo_id: activoId })
            if (r?.auditoria_id) {
              setSel({ auditoria_id: r.auditoria_id, activo_id: activoId, label })
              setTab('auditorias')
            }
          }}
        />
      )}

      {tab === 'auditorias' && <>
      {/* KPIs */}
      {kpi && (
        <div className="grid gap-3 grid-cols-2 md:grid-cols-4 lg:grid-cols-6">
          {/* Sin auditorías cerradas todavía, un «—%» parece un indicador roto.
              Se dice que aún no hay con qué calcularlo. */}
          <Kpi label="Auditorías aprobadas (30 días)"
               value={kpi.aud_pass_rate_pct == null ? 'Sin cerrar aún' : `${kpi.aud_pass_rate_pct}%`}
               icon={Gauge} />
          <Kpi label="Aprobadas a la primera"
               value={kpi.cc_first_time_ok_pct == null ? 'Sin cerrar aún' : `${kpi.cc_first_time_ok_pct}%`}
               icon={CheckCircle2} />
          <Kpi label="Diferidos pendientes" value={kpi.diferidos_pendientes ?? 0} icon={Clock} />
          <Kpi label="Diferidos vencidos" value={kpi.diferidos_vencidos ?? 0} icon={AlertTriangle} warn={(kpi.diferidos_vencidos ?? 0) > 0} />
          <Kpi label="Pendientes críticos" value={kpi.diferidos_criticos ?? 0} icon={FileWarning} warn={(kpi.diferidos_criticos ?? 0) > 0} />
          <Kpi label="No conformidades abiertas" value={kpi.nc_abiertas ?? 0} icon={ShieldCheck} />
        </div>
      )}

      {!puedeAuditar && puedeTerreno && (
        <Card className="border-sky-300"><CardContent className="py-4 text-sm text-sky-900 flex items-start gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            <strong>Liberación remota (Calama).</strong> Cuando un camión vuelve del taller externo, inícielo,
            marque el checklist con fotos, adjunte el informe del taller y envíelo: Calidad lo revisa y firma
            el informe de salida a distancia.
          </span>
        </CardContent></Card>
      )}
      {!puedeAuditar && !puedeTerreno && (
        <Card className="border-amber-300"><CardContent className="py-4 text-sm text-amber-800 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Tu perfil ({rol ?? 'sin rol'}) tiene <strong>vista de lectura</strong>. Marcar el checklist y
            resolver la auditoría requiere el rol <strong>Auditor de Calidad</strong> — así lo exige la
            base de datos, no solo la pantalla. Pídelo en Admin → Perfiles y roles antes de empezar.
          </span>
        </CardContent></Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <div className="space-y-6">
          {/* Iniciar auditoría */}
          <Card>
            <CardHeader><CardTitle className="text-base">Equipos para auditar</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {/* [26-08] 32 equipos en una lista sin buscador: el auditor tenía
                  que encontrar el suyo bajando con la rueda del mouse. */}
              <Input value={buscaEquipo} onChange={(ev) => setBuscaEquipo(ev.target.value)}
                     placeholder="Buscar patente o código…" className="h-8 text-sm" />
              {equiposFiltrados.length === 0 && (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  {equipos.length === 0
                    ? 'Sin equipos en mantención.'
                    : `Ningún equipo coincide con «${buscaEquipo}».`}
                </p>
              )}
              <div className="space-y-2 max-h-72 overflow-auto">
              {equiposFiltrados.map((e: any) => {
                // [MIG271] Si el equipo ya tiene auditoría abierta, el botón la
                // retoma (la base ya no deja crear una segunda). Se dice
                // «Continuar» para que nadie crea que parte de cero.
                const abierta = pendientes.find((p: any) => p.activo_id === e.id)
                return (
                <div key={e.id} className="flex items-center justify-between rounded border p-2 text-sm">
                  <div>
                    <div className="font-medium">{e.patente ?? e.codigo}</div>
                    <div className="text-xs text-muted-foreground flex items-center gap-1">
                      {/* El estado en palabras. Antes salía 'en_mantenimiento'
                          con guión bajo: el valor de la base, tal cual. */}
                      {etiquetaEstadoActivo(e.estado)}
                      {e.estado_comercial === 'disponible' && <Badge variant="operativo" className="text-[9px]">disponible</Badge>}
                      {e.operacion === 'Calama' && <span className="rounded bg-sky-100 px-1 py-0.5 text-[9px] text-sky-800">Calama · remota</span>}
                      {abierta && (
                        <span className="rounded bg-amber-100 px-1 py-0.5 text-[9px] text-amber-800">
                          {abierta.items_marcados ?? 0}/{abierta.items_total} avanzado
                        </span>
                      )}
                    </div>
                  </div>
                  <Button size="sm" variant="outline"
                    disabled={!(puedeAuditar || (puedeTerreno && e.operacion === 'Calama')) || iniciar.isPending}
                    onClick={async () => {
                      const r: any = await iniciar.mutateAsync({ activo_id: e.id })
                      if (r?.auditoria_id) setSel({ auditoria_id: r.auditoria_id, activo_id: e.id, label: e.patente ?? e.codigo,
                        operacion: e.operacion ?? null, remota: abierta?.enviada_calidad_at ? abierta : null })
                    }}>
                    {abierta
                      ? <><Play className="h-4 w-4 mr-1" /> Continuar</>
                      : <><PlusCircle className="h-4 w-4 mr-1" /> Iniciar</>}
                  </Button>
                </div>
                )
              })}
              </div>
            </CardContent>
          </Card>

          {/* Auditorías en curso */}
          <Card>
            <CardHeader><CardTitle className="text-base">Auditorías pendientes ({pendientes.length})</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {loadingPend && <Spinner className="h-5 w-5" />}
              {pendientes.map((a: any) => (
                <button key={a.id}
                  onClick={() => setSel({ auditoria_id: a.id, activo_id: a.activo_id, label: a.patente ?? a.codigo,
                    operacion: a.operacion ?? null, remota: a.enviada_calidad_at ? a : null })}
                  className={cn('w-full text-left rounded-lg border p-3 text-sm transition-colors',
                    sel?.auditoria_id === a.id ? 'border-emerald-500 bg-emerald-50' : 'hover:bg-muted')}>
                  <div className="flex items-center gap-2 font-semibold">
                    {a.patente ?? a.codigo}
                    {a.enviada_calidad_at && (
                      <span className="rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">Remota · por firmar</span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {/* [MIG260] El avance queda guardado: se puede retomar donde se dejó. */}
                    {a.items_marcados ?? 0}/{a.items_total} marcados · {a.folio ?? 'sin OT'}
                  </div>
                  {/* [MIG271] Cuándo se dejó el trabajo, para el que vuelve al otro día. */}
                  {a.ultima_actividad && (
                    <div className="text-[11px] text-emerald-700">
                      Se trabajó por última vez {cuandoFue(a.ultima_actividad)}
                    </div>
                  )}
                  {(a.items_marcados ?? 0) > 0 && (a.items_marcados ?? 0) < a.items_total && (
                    <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-gray-200">
                      <div className="h-full bg-emerald-500"
                           style={{ width: `${Math.round(((a.items_marcados ?? 0) / a.items_total) * 100)}%` }} />
                    </div>
                  )}
                </button>
              ))}
            </CardContent>
          </Card>
        </div>

        {/* Detalle */}
        {sel
          ? <AuditoriaDetalle key={sel.auditoria_id} sel={sel} puedeAuditar={puedeAuditar}
              terreno={!puedeAuditar && puedeTerreno && sel.operacion === 'Calama'} onDone={() => setSel(null)} />
          : <Card><CardContent className="py-16 text-center text-muted-foreground">
              <ShieldCheck className="h-10 w-10 mx-auto mb-2 opacity-40" />
              Inicia o selecciona una auditoría.
            </CardContent></Card>}
      </div>
      </>}
    </div>
  )
}

// ── Plan semanal de Calidad (MIG225) ─────────────────────────────────────────
// El encargado de calidad programa sus tareas de la semana con un modal tipo
// "Programar tarea" del plan del taller.

const TIPO_COLOR: Record<string, string> = {
  auditoria: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  chequeo_cruzado: 'bg-blue-100 text-blue-800 border-blue-300',
  inspeccion: 'bg-amber-100 text-amber-800 border-amber-300',
  documentacion: 'bg-purple-100 text-purple-800 border-purple-300',
  otro: 'bg-gray-100 text-gray-700 border-gray-300',
}
const ESTADO_CHIP: Record<string, string> = {
  pendiente: 'bg-gray-100 text-gray-600',
  en_curso: 'bg-amber-100 text-amber-800',
  hecha: 'bg-green-100 text-green-800',
  cancelada: 'bg-gray-200 text-gray-500 line-through',
}

function fmtDiaCorto(iso: string): string {
  return new Date(iso + 'T12:00:00').toLocaleDateString('es-CL', { weekday: 'long', day: '2-digit', month: 'short' })
}

type EquipoCalidad = {
  id: string; patente: string | null; codigo: string | null
  estado?: string | null; estado_comercial?: string | null
}

const ESTADO_EQ_BADGE: Record<string, { label: string; cls: string }> = {
  en_mantenimiento: { label: 'Mantención', cls: 'bg-amber-100 text-amber-800' },
  fuera_servicio:   { label: 'Fuera serv.', cls: 'bg-red-100 text-red-700' },
  operativo:        { label: 'Operativo', cls: 'bg-green-100 text-green-700' },
}

function PlanSemanalCalidad({ puedeAuditar, equipos, onIniciarAuditoria }: {
  puedeAuditar: boolean
  equipos: EquipoCalidad[]
  onIniciarAuditoria: (activoId: string, label: string) => Promise<void>
}) {
  const toast = useToast()
  const qc = useQueryClient()
  const [lunes, setLunes] = useState<string>(() => lunesDeIsoCalidad(new Date()))
  const [modalOpen, setModalOpen] = useState(false)
  const [copiando, setCopiando] = useState(false)
  const [auditando, setAuditando] = useState<string | null>(null)
  // Panel lateral de equipos: clic → programar con el equipo precargado.
  const [preEquipo, setPreEquipo] = useState<EquipoCalidad | null>(null)
  const [filtroEq, setFiltroEq] = useState('')
  const { data: tareas = [], isLoading } = useQuery({
    queryKey: ['calidad-plan-semana', lunes],
    queryFn: () => getTareasSemanaCalidad(lunes),
    staleTime: 15_000,
  })

  // Equipo de la tarea (por patente o código en equipo_texto) → para "Auditar".
  // Se comparan sin guiones ni espacios: escribir "JTYK88" o "jtyk 88" tiene que
  // reconocer a JTYK-88, si no el botón AUDITAR simplemente no aparecía.
  const normalizar = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const equipoDeTarea = (t: CalidadPlanTarea): EquipoCalidad | undefined => {
    if (!t.equipo_texto) return undefined
    const txt = normalizar(t.equipo_texto)
    return equipos.find((e) =>
      (e.patente && normalizar(e.patente).length >= 4 && txt.includes(normalizar(e.patente))) ||
      (e.codigo && normalizar(e.codigo).length >= 4 && txt.includes(normalizar(e.codigo))))
  }

  const copiarSemana = async () => {
    setCopiando(true)
    try {
      const n = await copiarSemanaCalidad(lunes)
      toast.success(n > 0 ? `${n} tarea(s) copiadas de la semana anterior` : 'Nada nuevo que copiar de la semana anterior')
      qc.invalidateQueries({ queryKey: ['calidad-plan-semana'] })
    } catch (e) { toast.error((e as Error).message) } finally { setCopiando(false) }
  }

  const dias = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const d = new Date(lunes + 'T12:00:00'); d.setDate(d.getDate() + i)
    return d.toISOString().slice(0, 10)
  }), [lunes])

  const navSemana = (delta: number) => {
    const d = new Date(lunes + 'T12:00:00'); d.setDate(d.getDate() + delta * 7)
    setLunes(lunesDeIsoCalidad(d))
  }
  const refetch = () => qc.invalidateQueries({ queryKey: ['calidad-plan-semana'] })

  const setEstado = async (t: CalidadPlanTarea, estado: CalidadPlanTarea['estado']) => {
    try { await actualizarTareaCalidad(t.id, { estado }); refetch() }
    catch (e) { toast.error((e as Error).message) }
  }
  const eliminar = async (t: CalidadPlanTarea) => {
    try { await eliminarTareaCalidad(t.id); toast.success('Tarea eliminada'); refetch() }
    catch (e) { toast.error((e as Error).message) }
  }

  const resumen = useMemo(() => ({
    total: tareas.length,
    hechas: tareas.filter((t) => t.estado === 'hecha').length,
  }), [tareas])

  // Equipos ordenados para armar el plan: mantención → fuera de servicio →
  // disponibles → resto. "En plan" si ya tienen una tarea esta semana.
  const enPlanSemana = (e: EquipoCalidad) =>
    tareas.some((t) => {
      const txt = normalizar(t.equipo_texto ?? '')
      return (e.patente && normalizar(e.patente).length >= 4 && txt.includes(normalizar(e.patente))) ||
             (e.codigo && normalizar(e.codigo).length >= 4 && txt.includes(normalizar(e.codigo)))
    })
  const ordenEq = (e: EquipoCalidad) =>
    e.estado === 'en_mantenimiento' ? 0 : e.estado === 'fuera_servicio' ? 1
      : e.estado_comercial === 'disponible' ? 2 : 3
  const equiposPanel = useMemo(() => {
    const q = filtroEq.trim().toUpperCase()
    return [...equipos]
      .filter((e) => !q || (e.patente ?? '').toUpperCase().includes(q) || (e.codigo ?? '').toUpperCase().includes(q))
      .sort((a, b) => ordenEq(a) - ordenEq(b) || (a.patente ?? a.codigo ?? '').localeCompare(b.patente ?? b.codigo ?? ''))
  /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [equipos, filtroEq])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navSemana(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <Button variant="outline" size="sm" onClick={() => setLunes(lunesDeIsoCalidad(new Date()))}>
            <Calendar className="h-4 w-4 mr-1" /> Hoy
          </Button>
          <Button variant="outline" size="sm" onClick={() => navSemana(1)}><ChevronRight className="h-4 w-4" /></Button>
          <span className="text-sm text-gray-500">Semana del <b>{fmtDiaCorto(lunes)}</b></span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-gray-500">{resumen.hechas}/{resumen.total} hechas</span>
          {puedeAuditar && (
            <>
              <Button size="sm" variant="outline" disabled={copiando} onClick={copiarSemana}
                      title="Copiar las tareas de la semana anterior (rutinas del auditor)">
                {copiando ? <Spinner className="h-4 w-4 mr-1" /> : null} Copiar semana ant.
              </Button>
              <Button size="sm" onClick={() => setModalOpen(true)}>
                <PlusCircle className="h-4 w-4 mr-1" /> Programar tarea
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[230px_1fr] gap-3">
        {/* Panel de equipos: mantención y disponibles primero — clic para programar */}
        <div className="rounded-lg border bg-white p-2 self-start">
          <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-gray-700">
            <ClipboardList className="h-4 w-4" /> Equipos ({equiposPanel.length})
          </div>
          <Input value={filtroEq} onChange={(e) => setFiltroEq(e.target.value)}
                 placeholder="Buscar patente…" className="h-8 text-xs" />
          <div className="mt-1 text-[10px] text-gray-400">Mantención y disponibles primero. Clic → programar.</div>
          <div className="mt-1.5 max-h-[62vh] space-y-1.5 overflow-y-auto">
            {equiposPanel.length === 0 && <div className="py-4 text-center text-xs text-gray-300">Sin equipos</div>}
            {equiposPanel.map((e) => {
              const badge = ESTADO_EQ_BADGE[e.estado ?? ''] ?? { label: e.estado ?? '—', cls: 'bg-gray-100 text-gray-600' }
              const planificado = enPlanSemana(e)
              return (
                <button key={e.id} type="button" disabled={!puedeAuditar}
                        onClick={() => { setPreEquipo(e); setModalOpen(true) }}
                        title={planificado ? 'Ya tiene una tarea esta semana — clic para agregar otra' : 'Programar tarea para este equipo'}
                        className={cn('w-full rounded border bg-white p-2 text-left shadow-sm hover:border-emerald-400',
                          planificado && 'border-emerald-300 bg-emerald-50/40')}>
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[11px] font-bold">{e.patente ?? e.codigo}</span>
                    <span className={cn('rounded px-1 py-0.5 text-[8px] font-bold', badge.cls)}>{badge.label}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1">
                    {e.estado_comercial === 'disponible' && (
                      <span className="rounded bg-blue-100 px-1 py-0.5 text-[8px] font-bold text-blue-700">disponible</span>
                    )}
                    {planificado && (
                      <span className="rounded bg-emerald-100 px-1 py-0.5 text-[8px] font-bold text-emerald-700">✓ en plan</span>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

      {isLoading ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7 gap-2 self-start">
          {dias.map((fecha) => {
            const delDia = tareas.filter((t) => t.fecha === fecha)
            const esHoy = fecha === todayISO()
            return (
              <div key={fecha} className={cn('rounded-lg border bg-white p-2 min-h-[120px]', esHoy && 'border-emerald-400 bg-emerald-50/40')}>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold capitalize">{fmtDiaCorto(fecha)}</span>
                  {esHoy && <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold text-white">HOY</span>}
                </div>
                <div className="space-y-1.5">
                  {delDia.length === 0 && <div className="py-3 text-center text-[11px] text-gray-300">Sin tareas</div>}
                  {delDia.map((t) => (
                    <div key={t.id} className="rounded border bg-white p-2 shadow-sm">
                      <div className="flex items-center gap-1">
                        <span className={cn('rounded border px-1 py-0.5 text-[8px] font-bold uppercase', TIPO_COLOR[t.tipo])}>
                          {CALIDAD_TIPO_LABEL[t.tipo]}
                        </span>
                        <span className={cn('rounded-full px-1.5 py-0.5 text-[9px] font-medium', ESTADO_CHIP[t.estado])}>{t.estado.replace('_', ' ')}</span>
                      </div>
                      <div className="mt-1 text-xs font-medium text-gray-800">{t.titulo}</div>
                      {t.equipo_texto && <div className="text-[10px] font-mono text-gray-500">{t.equipo_texto}</div>}
                      {t.descripcion && <div className="text-[10px] text-gray-400 line-clamp-2">{t.descripcion}</div>}
                      <div className="mt-0.5 flex items-center gap-1 text-[10px] text-gray-400">
                        {t.responsable && <span>{t.responsable}</span>}
                        {t.horas_estimadas != null && <span>· {t.horas_estimadas}h</span>}
                      </div>
                      {puedeAuditar && t.estado !== 'hecha' && t.estado !== 'cancelada' && (
                        <div className="mt-1.5 flex items-center gap-1">
                          {t.estado === 'pendiente' && (
                            <button type="button" title="Iniciar" onClick={() => setEstado(t, 'en_curso')}
                                    className="rounded border border-amber-300 bg-amber-50 p-1 text-amber-700"><Play className="h-3 w-3" /></button>
                          )}
                          <button type="button" title="Marcar hecha" onClick={() => setEstado(t, 'hecha')}
                                  className="rounded border border-green-300 bg-green-50 p-1 text-green-700"><CheckCircle2 className="h-3 w-3" /></button>
                          {/* Tarea de auditoría con equipo reconocido → inicia la auditoría real */}
                          {t.tipo === 'auditoria' && equipoDeTarea(t) && (
                            <button type="button" title="Iniciar la auditoría de este equipo"
                                    disabled={auditando === t.id}
                                    onClick={async () => {
                                      const eq = equipoDeTarea(t)!
                                      setAuditando(t.id)
                                      try {
                                        await onIniciarAuditoria(eq.id, eq.patente ?? eq.codigo ?? '')
                                        await actualizarTareaCalidad(t.id, { estado: 'en_curso' })
                                        qc.invalidateQueries({ queryKey: ['calidad-plan-semana'] })
                                      } catch (e) { toast.error((e as Error).message) } finally { setAuditando(null) }
                                    }}
                                    className="rounded border border-emerald-400 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700 disabled:opacity-50">
                                    {auditando === t.id ? '…' : 'AUDITAR'}
                          </button>
                          )}
                          <button type="button" title="Eliminar" onClick={() => eliminar(t)}
                                  className="ml-auto rounded border border-red-200 bg-red-50 p-1 text-red-500"><Trash2 className="h-3 w-3" /></button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {modalOpen && (
        <ProgramarTareaCalidadModal
          dias={dias}
          equipos={equipos}
          inicial={preEquipo}
          onClose={() => { setModalOpen(false); setPreEquipo(null) }}
          onDone={() => { setModalOpen(false); setPreEquipo(null); refetch() }}
        />
      )}
      </div>
    </div>
  )
}

function ProgramarTareaCalidadModal({ dias, equipos, inicial, onClose, onDone }: {
  dias: string[]; equipos: EquipoCalidad[]; inicial?: EquipoCalidad | null
  onClose: () => void; onDone: () => void
}) {
  const toast = useToast()
  // Si viene desde el panel de equipos, precargar auditoría de esa patente.
  const patenteIni = inicial ? (inicial.patente ?? inicial.codigo ?? '') : ''
  const [tipo, setTipo] = useState<CalidadTareaTipo>('auditoria')
  const [titulo, setTitulo] = useState(patenteIni ? `Auditoría pre-operativo ${patenteIni}` : '')
  const [equipo, setEquipo] = useState(patenteIni)
  const [descripcion, setDescripcion] = useState('')
  const [fecha, setFecha] = useState(dias[0])
  const [responsable, setResponsable] = useState('')
  const [horas, setHoras] = useState('')
  const [enviando, setEnviando] = useState(false)

  const submit = async () => {
    if (!titulo.trim()) return
    setEnviando(true)
    try {
      await agregarTareaCalidad({
        fecha, titulo: titulo.trim(), tipo,
        descripcion: descripcion.trim() || null,
        equipoTexto: equipo.trim() || null,
        responsable: responsable.trim() || null,
        horas: horas ? Number(horas) : null,
      })
      toast.success('Tarea de calidad programada')
      onDone()
    } catch (e) { toast.error((e as Error).message) } finally { setEnviando(false) }
  }

  return (
    <Modal open onClose={onClose} title="Programar tarea de calidad">
      <div className="space-y-3">
        <div>
          <label className="text-xs font-medium">Tipo de tarea</label>
          <select value={tipo} onChange={(e) => setTipo(e.target.value as CalidadTareaTipo)}
                  className="w-full border rounded px-2 py-1.5 text-sm">
            {(Object.entries(CALIDAD_TIPO_LABEL) as [CalidadTareaTipo, string][]).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium">Título <span className="text-red-500">*</span></label>
          <Input value={titulo} onChange={(e) => setTitulo(e.target.value)} autoFocus
                 placeholder="Ej. Auditoría pre-operativo JTYK-88" />
        </div>
        <div>
          <label className="text-xs font-medium">Equipo / lugar (opcional)</label>
          <Input value={equipo} onChange={(e) => setEquipo(e.target.value)}
                 placeholder="Ej. JTYK-88 — Taller Coquimbo" list="equipos-para-auditar" />
          {/* Sugerencias: equipos en mantención/por auditar. Si el texto contiene la
              patente, la tarjeta de la tarea mostrará el botón AUDITAR directo. */}
          <datalist id="equipos-para-auditar">
            {equipos.map((e) => (
              <option key={e.id} value={e.patente ?? e.codigo ?? ''} />
            ))}
          </datalist>
        </div>
        <div>
          <label className="text-xs font-medium">Descripción</label>
          <textarea value={descripcion} onChange={(e) => setDescripcion(e.target.value)} rows={2}
                    className="w-full border rounded px-2 py-1.5 text-sm" placeholder="Detalle del trabajo" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium">Día</label>
            <select value={fecha} onChange={(e) => setFecha(e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm capitalize">
              {dias.map((d) => <option key={d} value={d}>{fmtDiaCorto(d)}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium">Horas estimadas</label>
            <Input type="number" min="0" step="0.5" value={horas} onChange={(e) => setHoras(e.target.value)} placeholder="opcional" />
          </div>
        </div>
        <div>
          <label className="text-xs font-medium">Responsable</label>
          <Input value={responsable} onChange={(e) => setResponsable(e.target.value)} placeholder="Ej. Felipe López" />
        </div>
      </div>
      <ModalFooter>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button disabled={!titulo.trim() || enviando} onClick={submit}>
          {enviando ? <Spinner className="h-4 w-4 mr-1" /> : <PlusCircle className="h-4 w-4 mr-1" />}
          Programar
        </Button>
      </ModalFooter>
    </Modal>
  )
}

interface RemotaInfo {
  enviada_calidad_at: string | null
  taller_externo: string | null
  informe_externo_urls: string[] | null
  terreno_nombre: string | null
  terreno_observaciones: string | null
}
interface SelAuditoria {
  auditoria_id: string; activo_id: string; label: string
  operacion?: string | null
  remota?: RemotaInfo | null
}

/** [MIG747] El supervisor de Calama envía su inspección para la firma remota de Calidad. */
function EnvioRemoto({ auditoriaId, pendientes, sinFoto, onEnviado }: {
  auditoriaId: string; pendientes: number; sinFoto: number; onEnviado: () => void
}) {
  const [taller, setTaller] = useState('')
  const [informes, setInformes] = useState<string[]>([])
  const [obs, setObs] = useState('')
  const [firma, setFirma] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const subirInforme = async (files: FileList | null) => {
    if (!files?.length) return
    setErr(null); setBusy(true)
    try {
      const urls: string[] = []
      for (const f of Array.from(files)) urls.push(await subirEvidencia('documentos', `auditoria-remota/${auditoriaId}/informe-taller`, f))
      setInformes((l) => [...l, ...urls])
    } catch (e) { setErr(errorMessage(e, 'No se pudo subir el informe')) } finally { setBusy(false) }
  }

  const enviar = async () => {
    setErr(null)
    if (pendientes > 0) { setErr(`Faltan ${pendientes} punto(s) del checklist por marcar.`); return }
    if (sinFoto > 0) { setErr(`Faltan ${sinFoto} foto(s) de evidencia.`); return }
    if (taller.trim().length < 3) { setErr('Anote el taller externo que hizo el trabajo.'); return }
    if (!informes.length) { setErr('Adjunte el informe u OT del taller externo (foto o PDF).'); return }
    if (!firma) { setErr('Falta su firma.'); return }
    setBusy(true)
    try {
      const { data: firmaUrl, error: fe } = await subirFirma(auditoriaId, 'tecnico', firma)
      if (fe) throw fe
      const { error } = await supabase.rpc('rpc_calidad_remota_enviar', {
        p_auditoria_id: auditoriaId, p_taller_externo: taller.trim(), p_informe_urls: informes,
        p_firma_url: firmaUrl, p_observaciones: obs.trim() || null,
      })
      if (error) throw error
      onEnviado()
    } catch (e) { setErr(errorMessage(e, 'No se pudo enviar')) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-3 rounded-lg border-2 border-sky-300 bg-sky-50/60 p-3">
      <h3 className="text-sm font-semibold text-sky-900">Enviar a Calidad para la firma remota</h3>
      <label className="block text-sm">Taller externo que hizo el trabajo
        <input value={taller} onChange={(e) => setTaller(e.target.value)} placeholder="Ej. Kaufmann Calama"
          className="mt-1 w-full rounded border px-2 py-2 text-sm" />
      </label>
      <div className="space-y-1">
        <span className="text-sm">Informe u OT del taller externo</span>
        <div className="flex flex-wrap items-center gap-2">
          <label className={cn('flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border bg-white px-3 text-sm', busy && 'opacity-50')}>
            <Camera className="h-4 w-4" /> {informes.length ? 'Agregar otro' : 'Foto o PDF del informe'}
            <input type="file" accept="image/*,application/pdf" multiple className="hidden" disabled={busy}
              onChange={(e) => { void subirInforme(e.target.files); e.target.value = '' }} />
          </label>
          {informes.map((u, i) => (
            <a key={u} href={u} target="_blank" rel="noreferrer" className="text-xs text-sky-800 underline">documento {i + 1}</a>
          ))}
        </div>
      </div>
      <label className="block text-sm">Observaciones (opcional)
        <input value={obs} onChange={(e) => setObs(e.target.value)} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
      </label>
      <SignaturePad label="Firma del supervisor (inspección en terreno)" onCapture={setFirma} />
      {err && <div className="flex items-start gap-2 text-sm text-red-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span className="whitespace-pre-line">{err}</span></div>}
      <Button disabled={busy} onClick={enviar} className="w-full">
        <ShieldCheck className="h-4 w-4 mr-1" /> Enviar a Calidad
      </Button>
    </div>
  )
}

function AuditoriaDetalle({ sel, puedeAuditar, terreno = false, onDone }: {
  sel: SelAuditoria; puedeAuditar: boolean; terreno?: boolean; onDone: () => void
}) {
  const [enviadaAhora, setEnviadaAhora] = useState(false)
  const enviada = enviadaAhora || !!sel.remota?.enviada_calidad_at
  // Marca el checklist: Calidad, o el supervisor de terreno hasta que lo envía.
  const puedeMarcar = puedeAuditar || (terreno && !enviada)
  const { data: items = [], isLoading } = useAuditoriaItems(sel.auditoria_id)
  const { data: diferidos = [] } = useDiferidosActivo(sel.activo_id)
  const resolver = useResolverAuditoria()
  const diferir = useDiferirItem()
  const generarOt = useGenerarOtPendientes()

  const [estado, setEstado] = useState<Record<string, { resultado: Res; observacion: string }>>({})
  const [obs, setObs] = useState('')
  const [motivo, setMotivo] = useState('')
  const [dias, setDias] = useState(3)
  const [firma, setFirma] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // [MIG260] Autoguardado: el avance ya no vive solo en el navegador.
  const guardarAvance = useGuardarAvanceAuditoria()
  const [guardadoAt, setGuardadoAt] = useState<string | null>(null)
  const [guardarErr, setGuardarErr] = useState<string | null>(null)
  const [abiertos, setAbiertos] = useState<Record<string, boolean>>({})
  const obsTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  // [MIG263] Evidencia fotográfica por ítem: es la que sostiene el informe.
  const [fotos, setFotos] = useState<Record<string, string>>({})
  const [subiendo, setSubiendo] = useState<string | null>(null)
  const [folioEmitido, setFolioEmitido] = useState<string | null>(null)
  const [rechazada, setRechazada] = useState(false)
  const qc = useQueryClient()

  // Las NC ya informadas siguen al punto: OK las cierra, volver a fallar las
  // reabre. No frena al auditor: si falla, se reintenta al informar o al cerrar.
  const alinearNc = async () => {
    if (!puedeAuditar) return
    try {
      if (await sincronizarNc(sel.auditoria_id, sel.activo_id) > 0) {
        qc.invalidateQueries({ queryKey: ['nc-auditoria', sel.activo_id] })
      }
    } catch (e) { reportarError('calidad_sincronizar_nc', e, { auditoria: sel.auditoria_id }) }
  }

  const persistir = (items: Array<{ id: string; resultado?: string; observacion?: string | null; foto_url?: string; mediciones?: MedicionNeumatico[] }>) => {
    if (!puedeMarcar || items.length === 0) return
    guardarAvance.mutate({ auditoria_id: sel.auditoria_id, items }, {
      onSuccess: () => {
        setGuardarErr(null)
        setGuardadoAt(new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }))
        if (items.some((it) => it.resultado)) void alinearNc()
      },
      onError: (e) => setGuardarErr((e as Error).message),
    })
  }

  // form diferir
  const [dDesc, setDDesc] = useState('')
  const [dSist, setDSist] = useState('')
  const [dSev, setDSev] = useState<'baja' | 'media' | 'alta' | 'critica'>('media')
  const [dSeg, setDSeg] = useState(false)
  const [dMot, setDMot] = useState('')

  // El estado local parte vacío en cada visita: lo que no se haya tocado en
  // ESTA sesión se lee del ítem que viene de la BD. Antes la observación caía a
  // '' —no al valor guardado— y el comentario técnico se veía perdido al volver
  // a la auditoría, aunque el autoguardado sí lo había grabado.
  const itemState = (it: AuditoriaItem): { resultado: Res; observacion: string } =>
    estado[it.id] ?? { resultado: it.resultado, observacion: it.observacion ?? '' }
  const setItem = (it: AuditoriaItem, patch: Partial<{ resultado: Res; observacion: string }>) => {
    setEstado((s) => ({ ...s, [it.id]: { ...itemState(it), ...patch } }))
    // El resultado se graba al toque; la observación, cuando el auditor deja de escribir.
    if (patch.resultado !== undefined) persistir([{ id: it.id, resultado: patch.resultado }])
    if (patch.observacion !== undefined) {
      clearTimeout(obsTimers.current[it.id])
      obsTimers.current[it.id] = setTimeout(() => persistir([{ id: it.id, observacion: patch.observacion ?? '' }]), 800)
    }
  }

  // [MIG778] Mediciones de neumáticos: se graban cuando el inspector deja de
  // escribir. Lo que quedó en el aire se graba antes de resolver la auditoría.
  const medsTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const medsPend = useRef<Record<string, MedicionNeumatico[]>>({})
  const setMediciones = (it: AuditoriaItem, meds: MedicionNeumatico[]) => {
    medsPend.current[it.id] = meds
    clearTimeout(medsTimers.current[it.id])
    medsTimers.current[it.id] = setTimeout(() => {
      delete medsPend.current[it.id]
      persistir([{ id: it.id, mediciones: meds }])
    }, 800)
  }
  const grabarMedicionesPendientes = async () => {
    const pend = Object.entries(medsPend.current)
    if (pend.length === 0 || !puedeMarcar) return
    for (const [id] of pend) clearTimeout(medsTimers.current[id])
    medsPend.current = {}
    await guardarAvance.mutateAsync({
      auditoria_id: sel.auditoria_id,
      items: pend.map(([id, mediciones]) => ({ id, mediciones })),
    })
  }

  // Los papeles cargados en SICOM respaldan los puntos documentales. Se aplica
  // una vez por visita: si el auditor cambia un punto después, manda él.
  const { data: papeles, error: papelesErr } = useQuery({
    queryKey: ['papeles-sicom', sel.activo_id],
    queryFn: () => getPapelesSicom(sel.activo_id),
    staleTime: 0,
  })
  const papelesAplicados = useRef(false)
  useEffect(() => {
    if (papelesAplicados.current || !puedeMarcar || !papeles || items.length === 0) return
    papelesAplicados.current = true
    persistir(avanceDesdePapeles(items.filter((it) => !estado[it.id] && !fotos[it.id]), papeles))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [papeles, items, puedeMarcar])

  const tecnica = items.filter((i) => i.categoria === 'tecnica')
  const docs = items.filter((i) => i.categoria === 'documentacion')

  // [MIG390] Agrupados por bloque, en el orden del recorrido alrededor del
  // camión: primero el estándar (24 o 22 puntos según sea de combustible o de
  // agua), después sus no conformidades abiertas, y al final los papeles.
  const bloquesDe = (list: AuditoriaItem[]): Array<[string, AuditoriaItem[]]> => {
    const map: Record<string, AuditoriaItem[]> = {}
    for (const it of list) {
      const k = it.bloque ?? 'Sin bloque'
      ;(map[k] ??= []).push(it)
    }
    return Object.entries(map).sort((a, b) =>
      (a[1][0]?.bloque_orden ?? 99) - (b[1][0]?.bloque_orden ?? 99))
  }

  const marcados = items.filter((it: AuditoriaItem) => itemState(it).resultado !== 'pendiente').length
  const noAplican = items.filter((it: AuditoriaItem) => !it.aplica_tipo).length

  const criticosPendientes = diferidos.filter((d: any) => d.diferible === false && d.estado === 'pendiente').length

  // [MIG263] Puntos que no pueden ir sin foto: el hallazgo y los que el
  // checklist marca. Se cuenta en pantalla para avisar antes, no al final.
  const sinFoto = items.filter((it: AuditoriaItem) => {
    const r = itemState(it).resultado
    const tiene = !!(fotos[it.id] ?? it.foto_url)
    return !tiene && (r === 'no_ok' || (it.requiere_foto && r === 'ok'))
  })

  const enviar = async (resultado: 'aprobado' | 'aprobado_con_observaciones' | 'rechazado') => {
    setErr(null)
    if (sinFoto.length > 0) {
      setErr(`Faltan ${sinFoto.length} foto(s) de evidencia: «${sinFoto[0].descripcion}»` +
             (sinFoto.length > 1 ? ` y ${sinFoto.length - 1} más.` : '.') +
             ' El informe de salida se emite con la foto de cada hallazgo.')
      return
    }
    if (resultado !== 'rechazado') {
      const motivoChecklist = motivoChecklistNoCierra(
        items.map((it) => ({
          resultado: itemState(it).resultado, obligatorio: it.obligatorio, critico: it.critico,
        })), resultado)
      if (motivoChecklist) { setErr(motivoChecklist); return }
      if (criticosPendientes > 0) { setErr(`Hay ${criticosPendientes} pendiente(s) crítico(s) sin resolver. Bloquean la liberación.`); return }
      if (!firma) { setErr('Falta la firma del auditor: es la que respalda el informe de salida.'); return }
    }
    setSaving(true)
    try {
      await grabarMedicionesPendientes()
      let firmaUrl: string | null = null
      if (firma) {
        const { data, error } = await subirFirma(sel.auditoria_id, 'aprobador', firma)
        if (error) throw error
        firmaUrl = data
      }
      const r = await resolver.mutateAsync({
        auditoria_id: sel.auditoria_id,
        resultado,
        items: items.map((it) => ({
          id: it.id,
          resultado: itemState(it).resultado === 'pendiente' ? 'na' : itemState(it).resultado,
          observacion: itemState(it).observacion || null,
          foto_url: fotos[it.id] ?? it.foto_url ?? null,
        })),
        motivo_rechazo: resultado === 'rechazado' ? (motivo || 'Sin detalle') : null,
        observaciones: obs || null,
        firma_url: firmaUrl,
        dias_vigencia: dias,
      })
      // Lo que se informó antes y quedó OK no sigue abierto en el taller. La
      // auditoría ya está cerrada: si esto falla no se presenta como error de cierre.
      await alinearNc()
      // [MIG263] Aprobada = informe de salida emitido. Se muestra el folio con
      // el enlace, en vez de cerrar la ficha y dejar al auditor buscándolo.
      const folio = (r as { folio?: string } | null)?.folio
      if (folio) { setFolioEmitido(folio); return }
      if (items.some((it) => itemState(it).resultado === 'no_ok')) { setRechazada(true); return }
      onDone()
    } catch (e: unknown) {
      const motivoError = errorMessage(e, 'Error al resolver la auditoría')
      setErr(/ya fue resuelta/i.test(motivoError)
        ? 'Esta auditoría ya quedó cerrada; no hace falta aprobarla de nuevo. Vuelva a la lista para ver su informe.'
        : motivoError)
    } finally { setSaving(false) }
  }

  const agregarDiferido = async () => {
    if (!dDesc.trim()) return
    setErr(null)
    try {
      await diferir.mutateAsync({
        activo_id: sel.activo_id, descripcion: dDesc, sistema: dSist || null,
        severidad: dSev, es_seguridad: dSeg, motivo: dMot || null,
        origen_tipo: 'auditoria', origen_auditoria_id: sel.auditoria_id,
      })
      setDDesc(''); setDSist(''); setDMot(''); setDSev('media'); setDSeg(false)
    } catch (e: unknown) {
      setErr(errorMessage(e, 'Error al diferir'))
    }
  }

  /** Marca de una vez todos los ítems de una lista (bloque OK / no aplican N/A). */
  const marcarLote = (list: typeof items, resultado: Res) => {
    if (list.length === 0) return
    setEstado((s) => {
      const next = { ...s }
      for (const it of list) next[it.id] = { ...itemState(it), resultado }
      return next
    })
    persistir(list.map((it) => ({ id: it.id, resultado })))
  }

  const renderItem = (it: (typeof items)[number]) => {
    const st = itemState(it)
    const foto = fotos[it.id] ?? it.foto_url
    const papel = papelDelPunto(it, papeles ?? [])
    // [MIG263] La foto es obligatoria en el hallazgo y donde el checklist la pide.
    const fotoExigida = st.resultado === 'no_ok' || (it.requiere_foto && st.resultado === 'ok')
    return (
      <div key={it.id} className={cn('rounded-lg border p-3 space-y-2', it.critico && 'border-red-200',
                                     !it.aplica_tipo && 'bg-gray-50/70',
                                     fotoExigida && !foto && 'border-amber-400 bg-amber-50/40')}>
        <div className="flex items-start justify-between gap-3">
          <div className="text-sm">
            <span className={cn('font-medium', !it.aplica_tipo && 'text-gray-500')}>{it.descripcion}</span>
            {it.critico && <Badge variant="critica" className="ml-2 text-[10px]">crítico</Badge>}
            {it.referencia_cert_id && <Badge variant="default" className="ml-2 text-[10px]">cert. vinculada</Badge>}
            {!it.aplica_tipo && (
              <span className="ml-2 rounded bg-gray-200 px-1 py-0.5 text-[10px] text-gray-600">
                no corresponde a este tipo de equipo
              </span>
            )}
            {it.requiere_foto && (
              <span className="ml-2 rounded bg-blue-100 px-1 py-0.5 text-[10px] text-blue-700">pide foto</span>
            )}
          </div>
          <div className="flex gap-1 shrink-0">
            <Tg active={st.resultado === 'ok'} c="green" onClick={() => setItem(it, { resultado: 'ok' })} label="OK"><CheckCircle2 className="h-4 w-4" /></Tg>
            <Tg active={st.resultado === 'no_ok'} c="red" onClick={() => setItem(it, { resultado: 'no_ok' })} label="NO OK"><XCircle className="h-4 w-4" /></Tg>
            <Tg active={st.resultado === 'na'} c="gray" onClick={() => setItem(it, { resultado: 'na' })} label="No aplica"><MinusCircle className="h-4 w-4" /></Tg>
          </div>
        </div>
        {papel && (
          <div className="text-[11px] text-gray-600">
            En SICOM: {ESTADO_PAPEL[papel.estado_real]}
            {papel.fecha_vencimiento && !['no_aplica', 'sin_fecha'].includes(papel.estado_real)
              && ` · vence ${papel.fecha_vencimiento.split('-').reverse().join('-')}`}
            {papel.archivo_url
              ? <a href={papel.archivo_url} target="_blank" rel="noreferrer" className="ml-2 font-medium text-blue-700 underline">Ver papel</a>
              : ' · sin archivo cargado'}
          </div>
        )}
        {st.resultado === 'no_ok' && (
          <input className="w-full rounded border px-2 py-1 text-sm" placeholder="Observación del hallazgo"
            value={st.observacion} onChange={(e) => setItem(it, { observacion: e.target.value })} />
        )}

        {/* [MIG778] Neumáticos: el inspector digita presión, banda y torque por posición. */}
        {(() => {
          const pos = posicionesNeumatico(it.descripcion)
          if (!pos || !it.aplica_tipo) return null
          return (
            <MedicionesNeumatico
              key={`med-${it.id}`}
              posiciones={pos}
              guardadas={it.mediciones}
              resultado={st.resultado}
              disabled={!puedeMarcar}
              onChange={(meds) => setMediciones(it, meds)}
            />
          )
        })()}

        {/* [MIG263] Evidencia: la foto es la que sostiene el informe de salida. */}
        {puedeMarcar && (
          <div className="flex items-center gap-2">
            {foto && esPdf(foto) ? (
              <a href={foto} target="_blank" rel="noreferrer"
                className="shrink-0 rounded border border-green-300 bg-green-50 px-2 py-1 text-[11px] font-medium text-green-800">
                Respaldo: PDF
              </a>
            ) : foto ? (
              <a href={foto} target="_blank" rel="noreferrer" className="shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={foto} alt="evidencia" className="h-14 w-14 rounded border object-cover" />
              </a>
            ) : (
              <span className={cn('text-[11px]', fotoExigida ? 'font-medium text-amber-700' : 'text-gray-400')}>
                {fotoExigida ? 'Falta la foto de este punto' : 'Sin foto'}
              </span>
            )}
            <label className={cn('cursor-pointer rounded border px-2 py-1 text-[11px] font-medium',
              subiendo === it.id ? 'bg-gray-100 text-gray-400'
                : foto ? 'border-gray-300 text-gray-600 hover:bg-gray-50'
                       : 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100')}>
              <span className="flex items-center gap-1">
                <Camera className="h-3.5 w-3.5" />
                {subiendo === it.id ? 'subiendo…' : foto ? 'Reemplazar' : 'Tomar foto'}
              </span>
              <input type="file" accept="image/*" capture="environment" className="hidden"
                disabled={subiendo === it.id}
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  setSubiendo(it.id)
                  try {
                    const url = await subirFotoItemAuditoria(sel.auditoria_id, it.id, file)
                    setFotos((f) => ({ ...f, [it.id]: url }))
                    persistir([{ id: it.id, foto_url: url }])
                  } catch (e2) {
                    setGuardarErr(errorMessage(e2, 'No se pudo subir la foto'))
                  } finally { setSubiendo(null) }
                }} />
            </label>
          </div>
        )}
      </div>
    )
  }

  const renderItems = (list: typeof items, titulo: string) => (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-muted-foreground">{titulo} ({list.length})</h3>
      {bloquesDe(list).map(([bloque, its]) => {
        const hechos = its.filter((it: AuditoriaItem) => itemState(it).resultado !== 'pendiente').length
        // Queda abierto mientras falte marcar algo O falte una foto exigida: antes
        // «Todo el bloque OK» lo cerraba y escondía el punto que pide foto.
        const faltaFotoBloque = its.some((it: AuditoriaItem) => sinFoto.some((x) => x.id === it.id))
        const abierto = abiertos[bloque] ?? (hechos < its.length || faltaFotoBloque)
        return (
          <div key={bloque} className="rounded-lg border">
            <div className="flex flex-wrap items-center gap-2 border-b bg-gray-50 px-3 py-2">
              <button type="button" onClick={() => setAbiertos((a) => ({ ...a, [bloque]: !abierto }))}
                      className="flex items-center gap-1 text-sm font-semibold capitalize">
                {abierto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                {bloque.replace(/^b\d*_?/, '').replace(/_/g, ' ')}
              </button>
              <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold',
                hechos === its.length ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600')}>
                {hechos}/{its.length}
              </span>
              {puedeMarcar && hechos < its.length && (
                <button type="button" onClick={() => marcarLote(its.filter((it: AuditoriaItem) => itemState(it).resultado === 'pendiente'), 'ok')}
                        className="ml-auto rounded border border-green-300 bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-700 hover:bg-green-100">
                  Todo el bloque OK
                </button>
              )}
            </div>
            {abierto && <div className="space-y-2 p-3">{its.map(renderItem)}</div>}
          </div>
        )
      })}
    </div>
  )

  // Lo hallado llega al taller mientras la auditoría sigue, no recién al cerrarla.
  const avisoOperaciones = puedeAuditar && items.length > 0 ? (
    <InformarOperaciones
      auditoriaId={sel.auditoria_id}
      activoId={sel.activo_id}
      items={items.map((it) => ({ id: it.id, resultado: itemState(it).resultado }))}
      antesDeEnviar={folioEmitido || rechazada ? undefined : async () => {
        const hallados = items.filter((it) => estado[it.id]?.resultado === 'no_ok')
        if (hallados.length === 0) return
        await guardarAvance.mutateAsync({
          auditoria_id: sel.auditoria_id,
          items: hallados.map((it) => ({ id: it.id, ...itemState(it) })),
        })
      }}
    />
  ) : null

  // [MIG263] Aprobada = informe de salida emitido. El aviso reemplaza la ficha
  // completa: arriba de ~190 puntos el auditor no lo veía, volvía a tocar
  // «Aprobar» y recibía un error aunque el equipo ya estaba liberado.
  if (folioEmitido) {
    return (
      <div role="status" ref={(el) => el?.scrollIntoView({ block: 'center' })}
        className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm">
        <div className="flex items-center gap-2 text-base font-semibold text-emerald-800">
          <ShieldCheck className="h-5 w-5" /> Equipo liberado · Informe de salida {folioEmitido}
        </div>
        <p className="mt-1 text-emerald-900">
          {sel.label} quedó operativo con su verificación vigente. El informe lleva la foto de
          cada punto revisado y de cada hallazgo: es el documento que acompaña al equipo al arriendo.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={`/informe-salida/${sel.auditoria_id}`} target="_blank" rel="noreferrer"
            className="rounded bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700">
            Ver / imprimir el informe
          </a>
          <button type="button" onClick={onDone}
            className="rounded border border-emerald-400 px-4 py-2.5 text-sm font-medium text-emerald-700">
            Volver a la lista
          </button>
        </div>
        <div className="mt-3">{avisoOperaciones}</div>
      </div>
    )
  }

  if (rechazada) {
    return (
      <div role="status" ref={(el) => el?.scrollIntoView({ block: 'center' })}
        className="space-y-3 rounded-lg border border-red-300 bg-red-50 p-4 text-sm">
        <div className="text-base font-semibold text-red-800">{sel.label} quedó rechazado</div>
        {avisoOperaciones}
        <button type="button" onClick={onDone}
          className="rounded border border-red-300 bg-white px-4 py-2.5 text-sm font-medium text-red-800">
          Volver a la lista
        </button>
      </div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center justify-between">
          <span>{sel.label}</span>
          {criticosPendientes > 0 && <Badge variant="critica">{criticosPendientes} crítico(s) bloquea(n)</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {isLoading && <Spinner className="h-5 w-5" />}

        {/* [MIG747] Liberación remota: lo que Calidad revisa antes de firmar. */}
        {sel.remota?.enviada_calidad_at && (
          <div className="rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900">
            <div className="font-semibold">Liberación remota · inspección en terreno de {sel.remota.terreno_nombre ?? 'el supervisor'}</div>
            <div className="mt-0.5">Taller externo: <strong>{sel.remota.taller_externo}</strong> · enviada {cuandoFue(sel.remota.enviada_calidad_at)}</div>
            {sel.remota.terreno_observaciones && <div className="mt-0.5">«{sel.remota.terreno_observaciones}»</div>}
            <div className="mt-1 flex flex-wrap gap-3">
              {(sel.remota.informe_externo_urls ?? []).map((u, i) => (
                <a key={u} href={u} target="_blank" rel="noreferrer" className="font-medium underline">Informe del taller {i + 1}</a>
              ))}
            </div>
            <p className="mt-1 text-xs">Revise las fotos de cada punto y el informe del taller; si está conforme, firme abajo como siempre.</p>
          </div>
        )}
        {terreno && enviada && (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
            Enviado a Calidad. Felipe recibe el aviso, revisa la evidencia y firma el informe de salida a distancia.
          </div>
        )}

        {/* [MIG390] Avance + autoguardado. Ya no son los 188 del V03: son el
            estándar del camión más lo que ese camión tiene abierto. */}
        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-gray-50 px-3 py-2 text-xs">
            <span className="font-semibold text-gray-700">
              {marcados}/{items.length} ítems marcados
            </span>
            <div className="h-1.5 w-32 overflow-hidden rounded-full bg-gray-200">
              <div className="h-full bg-emerald-500 transition-all"
                   style={{ width: `${items.length ? Math.round((marcados / items.length) * 100) : 0}%` }} />
            </div>
            {noAplican > 0 && puedeMarcar && (
              <button type="button"
                onClick={() => marcarLote(items.filter((it) => !it.aplica_tipo &&
                  itemState(it).resultado === 'pendiente'), 'na')}
                className="rounded border border-gray-300 bg-white px-2 py-0.5 font-medium text-gray-600 hover:bg-gray-100">
                Marcar N/A los {noAplican} que no corresponden a este equipo
              </button>
            )}
            <span className="ml-auto flex items-center gap-1 text-gray-500">
              {guardarAvance.isPending
                ? <><Spinner className="h-3 w-3" /> guardando…</>
                : guardarErr
                  ? <span className="text-red-600">no se pudo guardar: {guardarErr}</span>
                  : guardadoAt
                    ? <><Save className="h-3 w-3" /> guardado {guardadoAt}</>
                    : <>se guarda solo a medida que marcas</>}
            </span>
          </div>
        )}

        {avisoOperaciones}

        {renderItems(tecnica, 'Calidad técnica')}
        {papelesErr && (
          <p className="text-sm text-red-700">No se pudieron leer los papeles de SICOM: {(papelesErr as Error).message}</p>
        )}
        {renderItems(docs, 'Documentación')}

        {/* Diferidos */}
        <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-1">
              <Clock className="h-4 w-4" /> Pendientes / diferidos del equipo ({diferidos.length})
            </h3>
            {diferidos.length > 0 && (
              <Button size="sm" variant="outline" disabled={generarOt.isPending}
                onClick={() => generarOt.mutate(sel.activo_id)}>
                <ClipboardList className="h-4 w-4 mr-1" /> Agrupar en OT
              </Button>
            )}
          </div>
          {diferidos.map((d: any) => (
            <div key={d.id} className="text-xs rounded border bg-white p-2 flex items-center justify-between">
              <span>{d.descripcion} {d.sistema && `· ${d.sistema}`}</span>
              <span className="flex items-center gap-2">
                <Badge variant={d.diferible === false ? 'critica' : 'default'} className="text-[10px]">{d.severidad}</Badge>
                {d.diferible === false
                  ? <span className="text-red-600">no diferible</span>
                  : <span className={cn(d.estado === 'vencido' && 'text-red-600 font-semibold')}>
                      plazo {d.plazo_fecha_limite ?? 's/d'} ({d.plazo_origen})
                    </span>}
              </span>
            </div>
          ))}
          {/* Form diferir */}
          {puedeAuditar && (
            <div className="grid gap-2 sm:grid-cols-2 border-t pt-2">
              <input className="rounded border px-2 py-1 text-sm" placeholder="Descripción del pendiente"
                value={dDesc} onChange={(e) => setDDesc(e.target.value)} />
              <input className="rounded border px-2 py-1 text-sm" placeholder="Sistema (frenos, motor…)"
                value={dSist} onChange={(e) => setDSist(e.target.value)} />
              <select className="rounded border px-2 py-1 text-sm" value={dSev}
                onChange={(e) => setDSev(e.target.value as any)}>
                <option value="baja">Baja</option><option value="media">Media</option>
                <option value="alta">Alta</option><option value="critica">Crítica (no diferible)</option>
              </select>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={dSeg} onChange={(e) => setDSeg(e.target.checked)} /> Es de seguridad (no diferible)
              </label>
              <input className="rounded border px-2 py-1 text-sm sm:col-span-2" placeholder="Motivo del diferimiento (decisión de compañía)"
                value={dMot} onChange={(e) => setDMot(e.target.value)} />
              <Button size="sm" variant="outline" className="sm:col-span-2" disabled={diferir.isPending || !dDesc.trim()}
                onClick={agregarDiferido}>
                <PlusCircle className="h-4 w-4 mr-1" /> Registrar pendiente
              </Button>
            </div>
          )}
        </div>

        {terreno && !enviada && items.length > 0 && (
          <EnvioRemoto auditoriaId={sel.auditoria_id}
            pendientes={items.filter((it) => it.aplica_tipo && itemState(it).resultado === 'pendiente').length}
            sinFoto={sinFoto.length}
            onEnviado={() => setEnviadaAhora(true)} />
        )}

        {marcados > 0 && avisoOperaciones}

        {/* Cierre */}
        {puedeAuditar && (
          <div className="space-y-3 border-t pt-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Observaciones
                <input value={obs} onChange={(e) => setObs(e.target.value)} className="mt-1 w-full rounded border px-2 py-1" />
              </label>
              <label className="text-sm">Vigencia (días)
                <input type="number" min={1} value={dias} onChange={(e) => setDias(Number(e.target.value))}
                  className="mt-1 w-full rounded border px-2 py-1" />
              </label>
            </div>
            <SignaturePad label="Firma del auditor de calidad" onCapture={setFirma} />
            <input className="w-full rounded border px-2 py-1 text-sm" placeholder="Motivo de rechazo (si rechaza)"
              value={motivo} onChange={(e) => setMotivo(e.target.value)} />

            {err && <div className="flex items-center gap-2 text-sm text-red-600"><AlertTriangle className="h-4 w-4" /> {err}</div>}

            <div className="flex flex-wrap gap-2">
              <Button disabled={saving} onClick={() => enviar('aprobado')}>
                <ShieldCheck className="h-4 w-4 mr-1" /> Aprobar y liberar a operativo
              </Button>
              <Button variant="outline" disabled={saving} onClick={() => enviar('aprobado_con_observaciones')}>
                Aprobar c/observaciones
              </Button>
              <Button variant="danger" disabled={saving} onClick={() => enviar('rechazado')}>
                <XCircle className="h-4 w-4 mr-1" /> Rechazar
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Kpi({ label, value, icon: Icon, warn }: { label: string; value: React.ReactNode; icon: any; warn?: boolean }) {
  return (
    <Card>
      <CardContent className="p-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground"><Icon className="h-4 w-4" /> {label}</div>
        <div className={cn('text-xl font-bold mt-1', warn && 'text-red-600')}>{value}</div>
      </CardContent>
    </Card>
  )
}

/**
 * [MIG778] Presión (PSI), profundidad de banda (mm) y torque (N·m) por
 * posición, tal como lo pide el ítem del Check-List V03.
 */
function MedicionesNeumatico({ posiciones, guardadas, resultado, disabled, onChange }: {
  posiciones: number[]
  guardadas?: MedicionNeumatico[] | null
  resultado: string
  disabled: boolean
  onChange: (meds: MedicionNeumatico[]) => void
}) {
  const [txt, setTxt] = useState<Record<string, string>>(() => {
    const t: Record<string, string> = {}
    for (const m of medicionesDe(posiciones, guardadas)) {
      for (const c of CAMPOS_NEUMATICO) {
        const v = m[c.campo]
        t[`${m.pos}.${c.campo}`] = v == null ? '' : String(v).replace('.', ',')
      }
    }
    return t
  })
  const meds: MedicionNeumatico[] = posiciones.map((pos) => ({
    pos,
    presion_psi: parseMedida(txt[`${pos}.presion_psi`] ?? ''),
    banda_mm: parseMedida(txt[`${pos}.banda_mm`] ?? ''),
    torque_nm: parseMedida(txt[`${pos}.torque_nm`] ?? ''),
  }))
  const cambiar = (pos: number, campo: CampoMedicion, valor: string) => {
    const limpio = valor.replace(/[^0-9.,]/g, '')
    const next = { ...txt, [`${pos}.${campo}`]: limpio }
    setTxt(next)
    onChange(posiciones.map((p) => ({
      pos: p,
      presion_psi: parseMedida(next[`${p}.presion_psi`] ?? ''),
      banda_mm: parseMedida(next[`${p}.banda_mm`] ?? ''),
      torque_nm: parseMedida(next[`${p}.torque_nm`] ?? ''),
    })))
  }
  const bajas = bandaBajoUmbral(meds)
  const raros = fueraDeRango(meds)
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50/60 p-2">
      <div className="mb-1 text-[11px] font-medium text-slate-600">Mediciones del neumático</div>
      <div className="space-y-1.5">
        {meds.map((m) => (
          <div key={m.pos} className="flex flex-wrap items-center gap-2">
            <span className="w-12 shrink-0 text-xs font-semibold text-slate-700">Pos.{m.pos}</span>
            {CAMPOS_NEUMATICO.map((c) => (
              <label key={c.campo} className="flex items-center gap-1 text-[11px] text-slate-600">
                {c.label}
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`Pos.${m.pos} ${c.label} (${c.unidad})`}
                  disabled={disabled}
                  className={cn('w-16 rounded border px-1.5 py-1 text-right text-sm',
                    c.campo === 'banda_mm' && m.banda_mm != null && m.banda_mm < UMBRAL_BANDA_MM && 'border-red-400 bg-red-50')}
                  value={txt[`${m.pos}.${c.campo}`] ?? ''}
                  onChange={(e) => cambiar(m.pos, c.campo, e.target.value)}
                />
                <span className="text-gray-400">{c.unidad}</span>
              </label>
            ))}
          </div>
        ))}
      </div>
      {bajas.length > 0 && (
        <div className="mt-1 text-[11px] font-medium text-red-700">
          Banda bajo {UMBRAL_BANDA_MM} mm (umbral minería) en Pos.{bajas.join(', Pos.')}
          {resultado === 'ok' && ': revise si corresponde marcar NO OK.'}
        </div>
      )}
      {raros.length > 0 && (
        <div className="mt-1 text-[11px] text-amber-700">Revise: {raros.join('; ')}</div>
      )}
      {meds.every((m) => m.banda_mm == null) && (
        <div className="mt-1 text-[10px] text-gray-400">
          Profundidad medida con profundímetro{meds.length > 1 ? ', una por neumático' : ''}. Ej.: {fmt(12.5)} mm.
        </div>
      )}
    </div>
  )
}

function Tg({ active, c, onClick, label, children }: { active: boolean; label: string; c: 'green' | 'red' | 'gray'; onClick: () => void; children: React.ReactNode }) {
  const colors = {
    green: active ? 'bg-green-600 text-white' : 'text-green-600 border-green-300',
    red: active ? 'bg-red-600 text-white' : 'text-red-600 border-red-300',
    gray: active ? 'bg-gray-500 text-white' : 'text-gray-500 border-gray-300',
  }[c]
  return <button type="button" aria-label={label} aria-pressed={active} onClick={onClick} className={cn('rounded border p-1.5 transition-colors', colors)}>{children}</button>
}
