'use client'

import { useMemo, useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import {
  DndContext, DragEndEvent, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors,
} from '@dnd-kit/core'
import {
  Calendar, ArrowLeft, ChevronLeft, ChevronRight, Lock, Unlock, AlertTriangle, Trash2, User,
  Play, Pause, CheckCircle2, BarChart3, ShieldAlert, RefreshCw, Wrench, Layers, FileSpreadsheet,
  Truck, Mail, Pencil, Plus, Clock, Camera, ExternalLink, ListChecks, Upload, Package, X, Search,
  Smartphone, FileWarning, XCircle, Info,
} from 'lucide-react'
// [22-11-2026] Carga diferida: este módulo (PDF/Excel/Word) pesa cientos de kB y
// solo se usa al apretar el botón; antes se bajaba al abrir la pantalla.
const cargarPlanSemanalExcel = () => import('@/lib/export/plan-semanal-excel')
import { buildPlanSemanalTallerEmailHtml } from '@/lib/email/plan-semanal-taller-email'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { useToast } from '@/contexts/toast-context'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { useQuery, useQueryClient, useMutation} from '@tanstack/react-query'
import {
  useGetOrCreatePlanSemanalTaller, useDiasPlanSemanalTaller, useJornadasPlanSemanalTaller,
  useKpiSemanalTaller, useCumplimientoPmMesTaller,
  useCoberturaPm, useActivosSinPlan,
  useAgregarJornadaTaller, useMoverJornadaTaller, useQuitarJornadaTaller, useSacarOtDelPlan,
  useAsignarResponsableTaller, useConfirmarPlanSemanalTaller, useLiberarOtsTaller,
  useIniciarEjecucionTaller, usePausarEjecucionTaller, useFinalizarEjecucionTaller,
  useAdminSembrarPlanesFaltantes,
  useEditarJornadaTaller,
  useChecklistV3Taller, useV3SetTiempoTaller, useV3SetExcluidoTaller,
  useV3AgregarItemTaller, useV3EliminarCustomTaller,
  useTallerTecnicos, useAgregarTareaLibreTaller,
  useCrearTecnico, useDesactivarTecnico,
  usePlanPendingCount, useSyncTallerPlan, useAutoSyncTallerPlan, useDescargarSemanaOffline,
  useRecursosOTTaller, useValidarRecursoTaller, useAgregarRecursoTaller, useEmitirValeTaller,
  useSetCuadrillaTaller,
} from '@/hooks/use-taller-plan-semanal'
import { SignaturePad } from '@/components/ui/signature-pad'
import { RECURSO_ESTADO_LABEL, guardarMiFirma, type OTRecurso } from '@/lib/services/ot-recursos'
import { buscarProductos } from '@/lib/services/ot-materiales'
import { useNetworkStatus } from '@/hooks/use-calama-offline'
import {
  lunesDeIso, getJornadaEventos, getOtArrastre, descartarOt,
  CATEGORIA_TAREA_LABEL, CATEGORIAS_TAREA_LIBRE, medicionesNeumaticos, getCuadrillaJornada,
  rpcSetCuadrilla, rpcGetOrCreatePlanSemanal, rpcSetHorasPlan,
  type TallerPlanOTFull, type ChecklistV3Item, type TallerJornadaEvento,
  type TallerTecnico, type CategoriaTareaTaller, type TallerOtArrastre,
} from '@/lib/services/taller-plan-semanal'
import { getFlotaDashboard, type FlotaDashboardActivo } from '@/lib/services/flota-dashboard'
import {
  getPlanesActivo, getPreventivasDue, programarOtTaller, programarEntregaArriendo, getOtAbiertaDelTrabajo,
  getActividadesDelPlan,
  getEquiposPadre, getRecepcionesPorPlanificar, programarRecepcion,
  getNcOtsPorAgendar,
  getPapelesProblema, papelProblemaTexto, TIPO_DOC_LABEL,
  registrarEquipoExterno, TIPO_EQUIPO_EXTERNO_LABEL, type TipoEquipoExterno,
  type PlanActivo, type PreventivaDue, type TipoOtTaller, type PrioridadTaller,
  type RecepcionPorPlanificar, type NcOtPorAgendar, type PapelProblema,
} from '@/lib/services/taller-planificacion'
import { MAX_MECANICOS } from '@/lib/taller-grupos'
import { isoToday } from '@/lib/semana'
import { getConceptosBono, setConceptoOT } from '@/lib/services/taller-bono'
import { setMetaOT } from '@/lib/services/taller-os'
import { getCierresPorValidar, validarCierre } from '@/lib/services/taller-planificacion'
import { usePermissions } from '@/hooks/use-permissions'
import { todayISO } from '@/lib/utils'
import { rutaDetalleOT } from '@/lib/rutas-ot'
import { AbraConSenal, useSinDatosSinSenal } from '@/components/offline/sin-datos-sin-senal'

type Tab = 'kanban' | 'cobertura' | 'cumplimiento'

// Estados de flota: M/F (y T) primero en el panel de patentes.
const ESTADO_INFO: Record<string, { label: string; cls: string }> = {
  M: { label: 'Mantención',     cls: 'bg-amber-100 text-amber-800' },
  F: { label: 'Fuera servicio', cls: 'bg-red-100 text-red-800' },
  T: { label: 'Taller',         cls: 'bg-orange-100 text-orange-800' },
  Q: { label: 'Control calidad', cls: 'bg-pink-100 text-pink-800' },
  A: { label: 'Arrendado',      cls: 'bg-green-100 text-green-700' },
  C: { label: 'En contrato',    cls: 'bg-green-100 text-green-700' },
  D: { label: 'Disponible',     cls: 'bg-blue-100 text-blue-700' },
  R: { label: 'Tránsito',       cls: 'bg-cyan-100 text-cyan-700' },
  S: { label: 'Fuera de flota', cls: 'bg-slate-200 text-slate-700' },
  U: { label: 'Uso interno',    cls: 'bg-sky-100 text-sky-700' },
  L: { label: 'Leasing',        cls: 'bg-indigo-100 text-indigo-700' },
  V: { label: 'En venta',       cls: 'bg-purple-100 text-purple-700' },
  H: { label: 'Sin clasificar', cls: 'bg-gray-100 text-gray-600' },
}
const ORDEN_ESTADO: Record<string, number> = { M: 0, F: 1, T: 2 }

/**
 * [MIG491] Horas de taller que tiene un día planificado.
 *
 * Vive también en la base (`taller_bono_parametros.horas_jornada` y
 * `fn_taller_horas_por_dias`), que es la fuente si el taller cambia de turno.
 * Acá se repite para que el campo se recalcule sin ir al servidor en cada
 * clic sobre un día; si cambia allá, hay que cambiarlo acá.
 */
const HORAS_JORNADA = 8
function ordenEstado(cod: string | null): number {
  return cod && cod in ORDEN_ESTADO ? ORDEN_ESTADO[cod] : 9
}

// Mecánicos del taller (fuente única en lib/taller-grupos). Se guardan en `cuadrilla`.

// Objetivo de drop pendiente: patente/preventiva soltada en un día.
type DropTarget = {
  activoId: string
  label: string          // patente · código
  fecha: string
  planIdPre: string | null
  tipoPre: TipoOtTaller
  // [MIG607] Camión de un cliente: sin pauta ni entrega en arriendo.
  externo?: boolean
}

function fmtFecha(iso: string) {
  const d = new Date(iso + 'T12:00:00')
  return d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })
}

function colorTipo(tipo: string | null): string {
  switch (tipo) {
    case 'preventivo':  return 'bg-blue-100 text-blue-800 border-blue-300'
    case 'correctivo':  return 'bg-red-100 text-red-800 border-red-300'
    case 'inspeccion':  return 'bg-amber-100 text-amber-800 border-amber-300'
    case 'lubricacion': return 'bg-purple-100 text-purple-800 border-purple-300'
    default:            return 'bg-gray-100 text-gray-800 border-gray-300'
  }
}

// Color/etiqueta corta por categoría de tarea (MIG182).
function colorCategoria(cat: CategoriaTareaTaller | null): string {
  switch (cat) {
    case 'soldadura':          return 'bg-orange-100 text-orange-800 border-orange-300'
    case 'equipo_externo':     return 'bg-teal-100 text-teal-800 border-teal-300'
    case 'asistencia_terreno': return 'bg-cyan-100 text-cyan-800 border-cyan-300'
    case 'calibracion':        return 'bg-indigo-100 text-indigo-800 border-indigo-300'
    case 'preventiva':         return 'bg-blue-100 text-blue-800 border-blue-300'
    default:                   return 'bg-gray-100 text-gray-700 border-gray-300'
  }
}
const CATEGORIA_CORTA: Record<string, string> = {
  preventiva: 'PREV', calibracion: 'CALIB', equipo_flota: 'FLOTA',
  asistencia_terreno: 'TERRENO', equipo_externo: 'EXTERNO', soldadura: 'SOLD.',
}

export default function PlanSemanalTallerPage() {
  useRequireAuth()
  const toast = useToast()
  // Offline: sincroniza la cola del jefe al recuperar conexión.
  useAutoSyncTallerPlan()
  const online = useNetworkStatus()
  const { data: pendientesOffline = 0 } = usePlanPendingCount()
  const syncPlan = useSyncTallerPlan()
  const descargarSemana = useDescargarSemanaOffline()

  const [semanaIso, setSemanaIso] = useState<string>(() => lunesDeIso(new Date()))
  const [planSemanalId, setPlanSemanalId] = useState<string>('')
  const [tab, setTab] = useState<Tab>('kanban')

  const getOrCreate = useGetOrCreatePlanSemanalTaller()
  const { data: dias } = useDiasPlanSemanalTaller(planSemanalId || null)
  const { data: jornadas, isLoading: loadJornadas } = useJornadasPlanSemanalTaller(planSemanalId || null)
  // [Ola 1 offline] El plan ya trae su capa sin señal (taller-plan-offline: copia
  // en el equipo + cola de mover/play/pausa). Si esta semana nunca se abrió con
  // señal, se dice qué hacer en vez de dejar el tablero vacío.
  const planSinDatos = useSinDatosSinSenal(!!planSemanalId && dias !== undefined) && !getOrCreate.isPending
  const { data: flota } = useQuery({ queryKey: ['flota-dashboard'], queryFn: getFlotaDashboard, staleTime: 60_000 })
  // Solo la flota real (55): tipo móvil, sin activo_padre_id, no dada de baja. Excluye auxiliares.
  const { data: fleet } = useQuery({ queryKey: ['equipos-padre'], queryFn: getEquiposPadre, staleTime: 60_000 })
  const { data: preventivas } = useQuery({ queryKey: ['preventivas-due', 15], queryFn: () => getPreventivasDue(15), staleTime: 60_000 })
  const { data: recepciones } = useQuery({ queryKey: ['recepciones-por-planificar'], queryFn: getRecepcionesPorPlanificar, staleTime: 60_000 })
  const { data: ncOts } = useQuery({ queryKey: ['nc-ot-por-agendar'], queryFn: getNcOtsPorAgendar, staleTime: 60_000 })
  // [MIG259] El trabajo abierto que NO está en esta semana. Antes no se veía en
  // ninguna parte: si no se cerraba, solo volvía si alguien lo recordaba.
  const { data: arrastre } = useQuery({
    queryKey: ['taller-ot-arrastre', planSemanalId],
    queryFn: () => getOtArrastre(planSemanalId),
    enabled: !!planSemanalId,
    staleTime: 60_000,
  })
  const { data: kpi } = useKpiSemanalTaller(planSemanalId || null)
  const { data: cobertura } = useCoberturaPm()

  const moverJornada = useMoverJornadaTaller(planSemanalId)
  const agregarJornada = useAgregarJornadaTaller(planSemanalId)
  const quitarJornada = useQuitarJornadaTaller(planSemanalId)
  // [MIG488] Sacar la OT completa. Una OT multidía tiene una jornada por día:
  // quitarlas de a una dejaba el equipo en el tablero y parecía que no se podía.
  const sacarOt = useSacarOtDelPlan(planSemanalId)
  const [sacarTarget, setSacarTarget] = useState<TallerPlanOTFull | null>(null)
  const [sacarDescartar, setSacarDescartar] = useState(true)
  const [sacarMotivo, setSacarMotivo] = useState('')
  const [sacarForzar, setSacarForzar] = useState(false)
  const [sacarAviso, setSacarAviso] = useState<string | null>(null)
  // Los días de una OT que YA está en el tablero.
  const [diasOtTarget, setDiasOtTarget] = useState<TallerPlanOTFull | null>(null)
  // Quitar una jornada que está corriendo: se pregunta antes de detenerla.
  const [detenerTarget, setDetenerTarget] = useState<TallerPlanOTFull | null>(null)

  // El tablero no cabe entero en un notebook: son siete días de 210px. Si se
  // abre en el lunes, un miércoles hay que scrollear para ver el trabajo de
  // hoy. Se centra solo, una vez, cuando llegan las jornadas.
  const tableroRef = useRef<HTMLDivElement | null>(null)
  const yaCentrado = useRef(false)
  useEffect(() => {
    if (yaCentrado.current || !tableroRef.current) return
    const col = tableroRef.current.querySelector('[data-hoy="si"]')
    if (!col) return
    yaCentrado.current = true
    col.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' })
  }, [jornadas])
  const confirmarPlan = useConfirmarPlanSemanalTaller(planSemanalId)
  const liberarOts = useLiberarOtsTaller(planSemanalId)
  const iniciarEjec = useIniciarEjecucionTaller(planSemanalId)
  const pausarEjec  = usePausarEjecucionTaller(planSemanalId)
  const finalizarEjec = useFinalizarEjecucionTaller(planSemanalId)

  const [asignarOpen, setAsignarOpen] = useState<TallerPlanOTFull | null>(null)
  const [detalleOpen, setDetalleOpen] = useState<TallerPlanOTFull | null>(null)
  const [finalizarOpen, setFinalizarOpen] = useState<TallerPlanOTFull | null>(null)
  const [finAvance, setFinAvance] = useState<number>(100)
  const [finObs, setFinObs] = useState<string>('')
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  const [recepTarget, setRecepTarget] = useState<{ activoId: string; label: string; fecha: string } | null>(null)
  // [MIG259] Descartar una OT que ya no corresponde: exige motivo.
  const [descartarTarget, setDescartarTarget] = useState<TallerOtArrastre | null>(null)
  const [descartarMotivo, setDescartarMotivo] = useState('')
  const [descartando, setDescartando] = useState(false)
  // Control de cambios: reprogramación de jornada en plan confirmado exige motivo.
  const [reprogTarget, setReprogTarget] = useState<{ planOtId: string; fechaDestino: string; label: string; diaActual: string } | null>(null)
  const [reprogMotivo, setReprogMotivo] = useState('')
  const qc = useQueryClient()
  const [filtroPatente, setFiltroPatente] = useState('')
  // Filtro por operación/zona (Coquimbo / Calama). '' = todas.
  const [filtroOperacion, setFiltroOperacion] = useState('')
  const [tareaLibreOpen, setTareaLibreOpen] = useState(false)
  const [externoOpen, setExternoOpen] = useState(false)
  const [gestionTecnicosOpen, setGestionTecnicosOpen] = useState(false)
  const { data: tecnicos } = useTallerTecnicos(filtroOperacion || null)
  const agregarTareaLibre = useAgregarTareaLibreTaller(planSemanalId)

  // Solo las 55 patentes de la flota (excluye auxiliares y otros activos de la vista).
  const fleetIds = useMemo(() => new Set((fleet ?? []).map((e) => e.id)), [fleet])

  // Patentes ordenadas: Mantención y Fuera de servicio primero (luego Taller, luego resto).
  const patentesOrdenadas = useMemo(() => {
    const q = filtroPatente.trim().toLowerCase()
    return (flota ?? [])
      .filter((a) => fleetIds.has(a.activo_id))
      .filter((a) => !q || (a.patente ?? '').toLowerCase().includes(q) || a.activo_codigo.toLowerCase().includes(q) || a.activo_nombre.toLowerCase().includes(q))
      .slice()
      .sort((a, b) => {
        const da = ordenEstado(a.estado_codigo_hoy), db = ordenEstado(b.estado_codigo_hoy)
        if (da !== db) return da - db
        return (a.patente ?? a.activo_codigo).localeCompare(b.patente ?? b.activo_codigo)
      })
  }, [flota, fleetIds, filtroPatente])

  // Preventivas sugeridas: una por patente (la más vencida), solo flota real.
  const preventivasPatentes = useMemo(() => {
    const m = new Map<string, PreventivaDue>()
    for (const p of preventivas ?? []) {
      if (fleetIds.size > 0 && !fleetIds.has(p.activo_id)) continue
      const prev = m.get(p.activo_id)
      if (!prev || p.criticidad > prev.criticidad) m.set(p.activo_id, p)
    }
    return Array.from(m.values()).sort((a, b) => b.criticidad - a.criticidad)
  }, [preventivas, fleetIds])

  // Operaciones/zonas presentes (para el filtro Coquimbo/Calama).
  const operaciones = useMemo(() => {
    const set = new Set<string>(['Coquimbo', 'Calama'])
    for (const j of jornadas ?? []) if (j.operacion) set.add(j.operacion)
    return Array.from(set).sort()
  }, [jornadas])

  // Jornadas visibles según el filtro de operación.
  const jornadasVisibles = useMemo(
    () => (jornadas ?? []).filter((j) => !filtroOperacion || (j.operacion ?? '') === filtroOperacion),
    [jornadas, filtroOperacion],
  )

  // Estado real del plan (para no permitir re-confirmar uno ya confirmado).
  const planEstado = kpi?.plan_estado ?? jornadas?.[0]?.plan_estado ?? null
  const planConfirmado = planEstado != null && planEstado !== 'borrador'

  // OTs del plan que el mecánico AÚN no ve en /m/taller (sin liberar a ejecución).
  const otsSinLiberar = useMemo(() => {
    const ids = (jornadas ?? [])
      .filter((j) => !j.es_tarea_libre && j.ot_id && !j.preparacion_ok_at && j.jornada_estado !== 'finalizada')
      .map((j) => j.ot_id as string)
    return Array.from(new Set(ids))
  }, [jornadas])

  // Resolver/crear plan al cambiar de semana
  useEffect(() => {
    if (!semanaIso) return
    getOrCreate.mutate({ fechaInicio: semanaIso }, {
      onSuccess: (d) => setPlanSemanalId(d.plan_semanal_id),
      onError: (e) => toast.error((e as Error).message),
    })
  /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [semanaIso])

  const navSemana = (delta: number) => {
    const d = new Date(semanaIso + 'T12:00:00')
    d.setDate(d.getDate() + delta * 7)
    setSemanaIso(lunesDeIso(d))
  }

  // Drag & drop. En el celular el drag pelea con el scroll: el TouchSensor
  // exige mantener presionado 250 ms para "levantar" la tarjeta, y además
  // TOCAR una patente/preventiva abre el mismo diálogo de programación sin
  // arrastrar nada (pedido Manuel 2026-09-11: planificar desde el teléfono).
  const sensors = useSensors(
    // MouseSensor ignora el touch; el par Mouse+Touch evita que el scroll del
    // teléfono "agarre" tarjetas (el PointerSensor de antes capturaba ambos).
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  )

  // Un drag que termina dispara igual el click del elemento origen en algunos
  // navegadores: se ignora el tap si acaba de soltarse un arrastre.
  const dragEndAt = useRef(0)
  const fechaTapDefault = () => {
    const hoy = todayISO()
    return (dias ?? []).some((d) => d.fecha === hoy) ? hoy : ((dias ?? [])[0]?.fecha ?? hoy)
  }
  const tapProgramar = (t: DropTarget) => {
    if (Date.now() - dragEndAt.current < 400) return
    setDropTarget(t)
  }

  const handleDragEnd = (e: DragEndEvent) => {
    dragEndAt.current = Date.now()
    const aOver = e.over?.id?.toString()
    const aActive = e.active?.id?.toString()
    if (!aOver || !aActive || !aOver.startsWith('dia:')) return
    const fechaDestino = aOver.replace('dia:', '')

    if (aActive.startsWith('patente:')) {
      // patente:<activoId> -> abrir diálogo para elegir tipo + pauta (actividades)
      const activoId = aActive.replace('patente:', '')
      const a = (flota ?? []).find((x) => x.activo_id === activoId)
      if (!a) return
      setDropTarget({
        activoId,
        label: a.patente ? `${a.patente} · ${a.activo_codigo}` : a.activo_codigo,
        fecha: fechaDestino,
        planIdPre: null,
        tipoPre: 'preventivo',
      })
    } else if (aActive.startsWith('preventiva:')) {
      // preventiva:<activoId>:<planId> -> diálogo con la pauta vencida preseleccionada
      const [, activoId, planId] = aActive.split(':')
      const p = (preventivas ?? []).find((x) => x.activo_id === activoId && x.plan_id === planId)
      setDropTarget({
        activoId,
        label: p ? `${p.patente} · ${p.pauta_nombre ?? 'PM'}` : activoId,
        fecha: fechaDestino,
        planIdPre: planId,
        tipoPre: 'preventivo',
      })
    } else if (aActive.startsWith('ncot:')) {
      // ncot:<otId> -> agendar la OT correctiva (NC ya planificada) directo, con su grupo
      const otId = aActive.replace('ncot:', '')
      const n = (ncOts ?? []).find((x) => x.ot_id === otId)
      agregarJornada.mutate(
        { planSemanalId, otId, fecha: fechaDestino, cuadrilla: n?.grupo_trabajo ?? null },
        {
          onSuccess: () => { toast.success('Correctivo de recepción agendado'); qc.invalidateQueries({ queryKey: ['nc-ot-por-agendar'] }) },
          onError: (err) => toast.error((err as Error).message),
        },
      )
    } else if (aActive.startsWith('arrastre:')) {
      // [MIG259] arrastre:<otId> -> la MISMA OT abierta entra a esta semana.
      // No se crea nada: se le agrega el día, con su checklist y sus horas.
      const otId = aActive.replace('arrastre:', '')
      const o = (arrastre ?? []).find((x) => x.ot_id === otId)
      agregarJornada.mutate(
        { planSemanalId, otId, fecha: fechaDestino, cuadrilla: o?.grupo_trabajo ?? null },
        {
          onSuccess: () => {
            toast.success(`${o?.ot_folio ?? 'OT'} sumada a esta semana — sigue siendo la misma OT`)
            qc.invalidateQueries({ queryKey: ['taller-ot-arrastre'] })
          },
          onError: (err) => toast.error((err as Error).message),
        },
      )
    } else if (aActive.startsWith('recepcion:')) {
      // recepcion:<activoId> -> al soltar en un día se crea la OT de inspección de recepción
      const activoId = aActive.replace('recepcion:', '')
      const r = (recepciones ?? []).find((x) => x.activo_id === activoId)
      setRecepTarget({ activoId, label: r ? `${r.patente ?? r.codigo}` : activoId, fecha: fechaDestino })
    } else if (aActive.startsWith('jornada:')) {
      const planOtId = aActive.replace('jornada:', '')
      const j = (jornadas ?? []).find((x) => x.plan_ot_id === planOtId)
      if (!j || j.dia_fecha === fechaDestino) return // mismo día: nada que mover
      // Plan confirmado → exigir motivo del cambio (control de cambios).
      if (j.plan_estado !== 'borrador') {
        setReprogMotivo('')
        setReprogTarget({
          planOtId,
          fechaDestino,
          label: `${j.activo_patente ?? j.activo_codigo ?? ''} · OT ${j.ot_folio}`,
          diaActual: j.dia_fecha,
        })
        return
      }
      moverJornada.mutate({ planOtId, fechaDestino }, {
        onSuccess: () => toast.success('Jornada movida'),
        onError: (err) => toast.error((err as Error).message),
      })
    }
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/mantenimiento">
            <Button variant="ghost" size="sm" className="gap-1"><ArrowLeft className="h-4 w-4" /> Mantenimiento</Button>
          </Link>
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              <Wrench className="h-6 w-6 text-blue-700" />
              Plan semanal del taller
            </h1>
            <p className="text-sm text-muted-foreground">
              Arrastra una patente a un día y elige las actividades (pauta). Drag &amp; drop entre días.
            </p>
          </div>
          {planSinDatos && <AbraConSenal compacto que="esta semana" className="rounded-lg bg-amber-50 px-3 py-2" />}
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" size="sm" onClick={() => navSemana(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSemanaIso(lunesDeIso(new Date()))}>
            <Calendar className="h-4 w-4 mr-1" /> Hoy
          </Button>
          <Button variant="outline" size="sm" onClick={() => navSemana(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!jornadas || jornadas.length === 0}
            onClick={async () => {
              try {
                const blob = await (await cargarPlanSemanalExcel()).exportarPlanSemanalExcel({
                  titulo: 'Plan semanal del taller',
                  fechaInicio: semanaIso,
                  fechaFin: dias?.[6]?.fecha ?? semanaIso,
                  jornadas: (jornadas ?? []).map((j) => ({
                    fecha: j.dia_fecha,
                    dia_nombre: j.dia_nombre,
                    folio: j.ot_folio ?? j.titulo ?? '(tarea)',
                    tipo: j.ot_tipo ?? (j.categoria ?? ''),
                    prioridad: j.ot_prioridad ?? '',
                    activo: j.activo_codigo ? `${j.activo_codigo}${j.activo_patente ? ' · ' + j.activo_patente : ''}` : null,
                    pm_nombre: j.pm_nombre,
                    responsable: j.responsable,
                    cuadrilla: j.cuadrilla,
                    horas_planificadas: j.horas_planificadas,
                    avance_objetivo: j.avance_objetivo_pct,
                    secuencia_jornada: j.secuencia_jornada,
                    estado_jornada: j.jornada_estado,
                    estado_ot: j.ot_estado,
                    avance_final: j.ultima_ejecucion_avance,
                    faena: j.faena_nombre,
                    cliente: j.contrato_cliente,
                    observaciones: j.observaciones,
                  })),
                  resumen: kpi ? {
                    jornadas_planificadas: kpi.jornadas_planificadas,
                    jornadas_finalizadas: kpi.jornadas_finalizadas,
                    jornadas_en_ejecucion: kpi.jornadas_en_ejecucion,
                    jornadas_pendientes: kpi.jornadas_pendientes,
                    jornadas_atrasadas: kpi.jornadas_atrasadas,
                    cumplimiento_pct: kpi.cumplimiento_pct,
                    horas_planificadas: kpi.horas_planificadas,
                    horas_reales: kpi.horas_reales,
                  } : null,
                  scopeNombre: 'Taller (global)',
                })
                ;(await cargarPlanSemanalExcel()).descargarBlob(blob, `plan_taller_${semanaIso}.xlsx`)
                toast.success('Plan exportado')
              } catch (err) {
                toast.error((err as Error).message)
              }
            }}
          >
            <FileSpreadsheet className="h-4 w-4 mr-1" /> Excel
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!jornadas || jornadas.length === 0}
            onClick={async () => {
              const html = buildPlanSemanalTallerEmailHtml({
                dias: dias ?? [],
                jornadas: jornadas ?? [],
                kpi: kpi ?? null,
                semanaInicio: semanaIso,
                semanaFin: dias?.[6]?.fecha ?? semanaIso,
                faena: jornadas?.[0]?.faena_nombre ?? null,
                link: `${window.location.origin}/dashboard/mantenimiento/plan-semanal-taller`,
              })
              try {
                await navigator.clipboard.write([new ClipboardItem({
                  'text/html': new Blob([html], { type: 'text/html' }),
                  'text/plain': new Blob([`Plan Semanal de Taller — ${semanaIso}`], { type: 'text/plain' }),
                })])
                toast.success('Copiado ✓ — pega en Outlook/Gmail (Ctrl+V)')
              } catch {
                const w = window.open('', '_blank')
                if (w) { w.document.write(html); w.document.close() }
                toast.success('Se abrió en otra pestaña: Ctrl+A → Ctrl+C → pega en el correo')
              }
            }}
          >
            <Mail className="h-4 w-4 mr-1" /> Copiar para correo
          </Button>
          <select
            value={filtroOperacion}
            onChange={(e) => setFiltroOperacion(e.target.value)}
            className="h-8 rounded border border-gray-300 px-2 text-xs focus:border-blue-500 focus:outline-none"
            title="Filtrar por operación / zona"
          >
            <option value="">Todas las operaciones</option>
            {operaciones.map((op) => <option key={op} value={op}>{op}</option>)}
          </select>
          <Button
            variant="outline"
            size="sm"
            disabled={!planSemanalId}
            onClick={() => setTareaLibreOpen(true)}
            title="Programar una tarea (asistencia en terreno, equipo externo, soldadura, etc.)"
          >
            <Plus className="h-4 w-4 mr-1" /> Programar tarea
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!planSemanalId}
            onClick={() => setExternoOpen(true)}
            title="Camión de un cliente (fuera de la flota): OT con checklist y tareas, igual que la flota"
          >
            <Truck className="h-4 w-4 mr-1" /> Camión externo
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setGestionTecnicosOpen(true)}
            title="Agregar o quitar técnicos del taller"
          >
            <User className="h-4 w-4 mr-1" /> Técnicos
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!online || descargarSemana.isPending}
            onClick={() => descargarSemana.mutate(semanaIso, {
              onSuccess: (r) => toast.success(`Semana descargada para uso sin internet (${r.jornadas} jornadas, ${r.checklists} checklists)`),
              onError: (err) => toast.error((err as Error).message),
            })}
            title="Guarda el plan de esta semana en el teléfono para trabajar sin señal"
          >
            {descargarSemana.isPending ? <Spinner className="h-4 w-4 mr-1" /> : <Upload className="h-4 w-4 mr-1 rotate-180" />}
            Descargar semana
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open('/m/taller', '_blank', 'noopener')}
            title="Abre la misma pantalla que ve el mecánico en su teléfono, con todas las OTs liberadas"
          >
            <Smartphone className="h-4 w-4 mr-1" />
            Ver como el mecánico
          </Button>
          {otsSinLiberar.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={liberarOts.isPending}
              onClick={() => liberarOts.mutate(otsSinLiberar, {
                onSuccess: (d) => toast.success(`${d.liberadas} OT(s) liberadas — los mecánicos ya las ven en su teléfono`),
                onError: (err) => toast.error((err as Error).message),
              })}
              className="border-amber-400 text-amber-800 hover:bg-amber-50"
              title="Los mecánicos NO ven las OTs en /m/taller hasta liberarlas a ejecución"
            >
              {liberarOts.isPending ? <Spinner className="h-4 w-4 mr-1" /> : <Unlock className="h-4 w-4 mr-1" />}
              Liberar a ejecución ({otsSinLiberar.length})
            </Button>
          )}
          <Button
            size="sm"
            disabled={!planSemanalId || confirmarPlan.isPending || planConfirmado}
            onClick={() => confirmarPlan.mutate(planSemanalId, {
              onSuccess: (d) => toast.success(`Plan confirmado: ${d.ots_confirmadas} jornadas`),
              onError: (err) => toast.error((err as Error).message),
            })}
            className="bg-pillado-green-600 hover:bg-pillado-green-700 disabled:opacity-100"
            title={planConfirmado ? 'El plan de esta semana ya está confirmado' : undefined}
          >
            <Lock className="h-4 w-4 mr-1" />
            {planConfirmado ? 'Plan confirmado ✓' : 'Confirmar plan'}
          </Button>
        </div>
      </div>

      {/* Estado de conexión / cola offline del Kanban */}
      {(!online || pendientesOffline > 0) && (
        <Card className={!online ? 'border-amber-300 bg-amber-50' : 'border-blue-300 bg-blue-50'}>
          <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <div className={`flex items-center gap-2 ${!online ? 'text-amber-800' : 'text-blue-800'}`}>
              <AlertTriangle className="h-4 w-4" />
              <span>
                {!online
                  ? <><strong>Sin conexión</strong> — los cambios (play/pausa/finalizar, mover, asignar) se guardan en el teléfono y se envían al volver la señal.</>
                  : <strong>Conexión recuperada</strong>}
                {pendientesOffline > 0 && <> · {pendientesOffline} cambio{pendientesOffline === 1 ? '' : 's'} por sincronizar</>}
              </span>
            </div>
            {online && pendientesOffline > 0 && (
              <Button size="sm" variant="outline" disabled={syncPlan.isPending}
                onClick={() => syncPlan.mutate(undefined, {
                  onSuccess: (r) => r.failed > 0
                    ? toast.error(`${r.ok} sincronizados, ${r.failed} con error (se reintentarán)`)
                    : toast.success(`${r.ok} cambios sincronizados`),
                })}>
                {syncPlan.isPending ? <Spinner className="h-4 w-4 mr-1" /> : <RefreshCw className="h-4 w-4 mr-1" />}
                Sincronizar ahora
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* Banner cobertura PM */}
      {cobertura && cobertura.activos_sin_plan > 0 && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="flex items-center justify-between p-3 text-sm">
            <div className="flex items-center gap-2 text-amber-800">
              <ShieldAlert className="h-4 w-4" />
              <span>
                <strong>{cobertura.activos_sin_plan} activos sin plan preventivo</strong>
                {' '}— cobertura actual {cobertura.cobertura_pct}%.
              </span>
            </div>
            <Button size="sm" variant="outline" onClick={() => setTab('cobertura')}>Ver detalle</Button>
          </CardContent>
        </Card>
      )}

      {/* Tabs */}
      <div className="flex gap-2 border-b">
        <TabBtn active={tab === 'kanban'} onClick={() => setTab('kanban')} icon={<Layers className="h-4 w-4" />}>Kanban semanal</TabBtn>
        <TabBtn active={tab === 'cobertura'} onClick={() => setTab('cobertura')} icon={<ShieldAlert className="h-4 w-4" />}>
          Cobertura PM {cobertura && cobertura.activos_sin_plan > 0 ? `(${cobertura.activos_sin_plan})` : ''}
        </TabBtn>
        <TabBtn active={tab === 'cumplimiento'} onClick={() => setTab('cumplimiento')} icon={<BarChart3 className="h-4 w-4" />}>Cumplimiento PM</TabBtn>
      </div>

      {/* [MIG472] Cierres con tareas pendientes esperando a la jefatura. Va
          arriba porque es lo único del tablero que retiene plata: mientras no se
          decida, ese trabajo no le paga a nadie. */}
      <CierresPorValidarCard />

      {/* KPIs semana actual */}
      {kpi && tab === 'kanban' && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-xs">
          <KpiCard label="Planificadas" valor={kpi.jornadas_planificadas} />
          <KpiCard label="Finalizadas" valor={kpi.jornadas_finalizadas} color="text-green-700" />
          <KpiCard label="En ejecución" valor={kpi.jornadas_en_ejecucion} color="text-amber-700" />
          <KpiCard label="Atrasadas" valor={kpi.jornadas_atrasadas} color="text-red-700" />
          <KpiCard label="Cumplim. %" valor={`${kpi.cumplimiento_pct}%`} color="text-blue-700" />
          <KpiCard label="Hs plan / real" valor={`${Math.round(kpi.horas_planificadas)} / ${Math.round(kpi.horas_reales)}`} />
        </div>
      )}

      {tab === 'kanban' && (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-3">
            {/* Patentes izq */}
            <PatentesPanel
              items={patentesOrdenadas}
              total={fleet?.length ?? 0}
              filtro={filtroPatente}
              onFiltro={setFiltroPatente}
              onTap={(a) => tapProgramar({
                activoId: a.activo_id,
                label: a.patente ? `${a.patente} · ${a.activo_codigo}` : a.activo_codigo,
                fecha: fechaTapDefault(),
                planIdPre: null,
                tipoPre: 'preventivo',
              })}
            />

            {/* Días + preventivas sugeridas */}
            <div className="min-w-0 space-y-3">
              <div ref={tableroRef} className="flex snap-x gap-2 overflow-x-auto pb-2">
                {loadJornadas ? (
                  <div className="flex w-full justify-center py-10"><Spinner /></div>
                ) : (
                  (dias ?? []).map((dia) => (
                    <DiaColumna
                      key={dia.id}
                      fecha={dia.fecha}
                      nombre={dia.nombre_dia}
                      // Por fecha y no por plan_dia_id: una jornada movida SIN SEÑAL solo
                      // trae la fecha nueva (taller-plan-offline) y se quedaba en el día viejo.
                      jornadas={jornadasVisibles.filter((j) => j.dia_fecha === dia.fecha)}
                      onAsignar={(j) => setAsignarOpen(j)}
                      onDetalle={(j) => setDetalleOpen(j)}
                      onQuitar={(j) => {
                        // En ejecución hay que detenerla primero, y eso se
                        // pregunta: nadie corta un trabajo andando sin querer.
                        if (j.jornada_estado === 'en_ejecucion') { setDetenerTarget(j); return }
                        quitarJornada.mutate({ planOtId: j.plan_ot_id }, {
                          onSuccess: (r) => toast.success(r?.ot_descartada
                            ? `Jornada quitada. La OT ${r.ot_descartada} se descartó: se creó al programar y no alcanzó a tener trabajo`
                            : 'Jornada quitada del plan'),
                          onError: (err) => toast.error((err as Error).message),
                        })
                      }}
                      onSacarOt={(j) => {
                        setSacarTarget(j); setSacarMotivo(''); setSacarForzar(false); setSacarAviso(null)
                      }}
                      onDias={(j) => setDiasOtTarget(j)}
                      onIniciar={(j) => j.ot_id && iniciarEjec.mutate({ otId: j.ot_id, planOtId: j.plan_ot_id }, {
                        onSuccess: () => toast.success('OT iniciada'),
                        onError: (err) => toast.error((err as Error).message),
                      })}
                      onPausar={(j) => (j.ot_id || j.ejecucion_activa_id) && pausarEjec.mutate(
                        { ejecucionId: j.ejecucion_activa_id, otId: j.ot_id, planOtId: j.plan_ot_id }, {
                        onSuccess: () => toast.success('OT pausada'),
                        onError: (err) => toast.error((err as Error).message),
                      })}
                      onFinalizar={(j) => { setFinalizarOpen(j); setFinAvance(100); setFinObs('') }}
                      onLiberar={(j) => j.ot_id && liberarOts.mutate([j.ot_id], {
                        onSuccess: () => toast.success(`${j.ot_folio} liberada — el mecánico ya la ve en su teléfono`),
                        onError: (err) => toast.error((err as Error).message),
                      })}
                    />
                  ))
                )}
              </div>

              {/* [MIG259] Lo que viene de semanas anteriores y no está en esta */}
              <ArrastreCard items={arrastre ?? []} onDescartar={(o) => { setDescartarMotivo(''); setDescartarTarget(o) }} />

              {/* Recepción por planificar (marcadas 'R' en Sugerencias de estado) */}
              <RecepcionPorPlanificarCard items={recepciones ?? []} />

              {/* NC ya planificadas (OT creada) esperando día en el plan.
                  Llegan de CUALQUIER origen —inspección, ejecución, auditoría,
                  checklist del cliente, recepción— no sólo de recepción. */}
              <NcOtPorAgendarCard items={ncOts ?? []} />

              {/* Preventivas sugeridas (arrástralas a un día, o tócalas) */}
              <PreventivasSugeridas
                items={preventivasPatentes}
                onTap={(p) => tapProgramar({
                  activoId: p.activo_id,
                  label: `${p.patente} · ${p.pauta_nombre ?? 'PM'}`,
                  fecha: fechaTapDefault(),
                  planIdPre: p.plan_id,
                  tipoPre: 'preventivo',
                })}
              />

              {/* Los papeles NO viven acá. Estaban en dos tarjetas más —Revisión
                  Técnica por vencer y Documentos con problemas— que repetían lo
                  que ya muestra Control documental, y que empujaban el trabajo
                  de la semana fuera de la pantalla.

                  Lo que sí hace falta al planificar es saber si LA patente que
                  estás soltando trae un papel malo, y eso ahora sale en el
                  diálogo de programar, con el aviso a la jefatura (MIG441). */}
            </div>
          </div>
        </DndContext>
      )}

      {tab === 'cobertura' && <CoberturaTab />}
      {tab === 'cumplimiento' && <CumplimientoTab />}

      {/* Modal asignar responsable */}
      {asignarOpen && (
        <AsignarResponsableModal
          jornada={asignarOpen}
          onClose={() => setAsignarOpen(null)}
          planId={planSemanalId}
        />
      )}

      {/* Modal detalle / edición de la OT (jefe de taller) */}
      {detalleOpen && (
        <JornadaDetalleModal
          jornada={detalleOpen}
          onClose={() => setDetalleOpen(null)}
          planId={planSemanalId}
        />
      )}

      {/* Modal gestionar técnicos (agregar / quitar) */}
      {gestionTecnicosOpen && (
        <GestionarTecnicosDialog
          operacionInicial={filtroOperacion || null}
          onClose={() => setGestionTecnicosOpen(false)}
        />
      )}

      {/* Modal programar tarea libre (sin equipo de flota) */}
      {tareaLibreOpen && planSemanalId && (
        <TareaLibreDialog
          dias={dias ?? []}
          tecnicos={tecnicos ?? []}
          operacionInicial={filtroOperacion || null}
          enviando={agregarTareaLibre.isPending}
          onClose={() => setTareaLibreOpen(false)}
          onUsarExterno={() => { setTareaLibreOpen(false); setExternoOpen(true) }}
          onSubmit={({ tecnicoIds, ...payload }) => agregarTareaLibre.mutate(
            { planSemanalId, ...payload },
            {
              onSuccess: async (r) => {
                // [MIG624] La cuadrilla completa va por persona (de ahí sale el
                // bono); el RPC de la tarea sólo conoce al titular.
                if (r.plan_ot_id && (tecnicoIds?.length ?? 0) > 1) {
                  try { await rpcSetCuadrilla(r.plan_ot_id, tecnicoIds!) }
                  catch (e) { toast.error(`La tarea se creó, pero la cuadrilla no: ${(e as Error).message}`) }
                }
                toast.success(r.folio
                  ? `Tarea programada con la OT ${r.folio}: queda lista para liberar`
                  : 'Tarea programada')
                setTareaLibreOpen(false)
              },
              onError: (err) => toast.error((err as Error).message),
            },
          )}
        />
      )}

      {/* [MIG607] Camión externo: se registra la ficha y sigue el camino de la flota */}
      {externoOpen && (
        <EquipoExternoDialog
          operacionInicial={filtroOperacion === 'Calama' ? 'Calama' : 'Coquimbo'}
          onClose={() => setExternoOpen(false)}
          onRegistrado={(r) => {
            setExternoOpen(false)
            setDropTarget({
              activoId: r.activo_id,
              label: `${r.patente} · EXTERNO`,
              fecha: fechaTapDefault(),
              planIdPre: null,
              tipoPre: 'correctivo',
              externo: true,
            })
          }}
        />
      )}

      {/* Modal finalizar ejecución */}
      {finalizarOpen && finalizarOpen.ejecucion_activa_id && (
        <Modal open={true} onClose={() => setFinalizarOpen(null)} title={`Finalizar ${finalizarOpen.ot_folio ?? finalizarOpen.titulo ?? ''}`}>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium">Avance final (%)</label>
              <Input type="number" min="0" max="100" value={finAvance}
                     onChange={(e) => setFinAvance(Number(e.target.value))} />
            </div>
            <div>
              <label className="text-xs font-medium">Observación cierre</label>
              <Input value={finObs} onChange={(e) => setFinObs(e.target.value)} placeholder="opcional" />
            </div>
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setFinalizarOpen(null)}>Cancelar</Button>
            <Button onClick={() => {
              finalizarEjec.mutate({
                ejecucionId: finalizarOpen.ejecucion_activa_id!,
                otId: finalizarOpen.ot_id,
                planOtId: finalizarOpen.plan_ot_id,
                avanceFinal: finAvance,
                observacion: finObs.trim() || null,
              }, {
                onSuccess: () => { toast.success('OT finalizada'); setFinalizarOpen(null) },
                onError: (err) => toast.error((err as Error).message),
              })
            }}>Finalizar</Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Control de cambios: motivo al reprogramar una jornada de un plan confirmado */}
      {reprogTarget && (
        <Modal open={true} onClose={() => setReprogTarget(null)}
               title="Reprogramar jornada (plan confirmado)">
          <div className="space-y-3">
            <div className="text-xs text-gray-600">
              <p className="font-medium text-gray-800">{reprogTarget.label}</p>
              <p>Mueves de <b>{fmtFecha(reprogTarget.diaActual)}</b> a <b>{fmtFecha(reprogTarget.fechaDestino)}</b>.</p>
            </div>
            <div className="flex items-start gap-2 rounded bg-amber-50 border border-amber-200 px-2 py-1.5 text-[11px] text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>El plan ya está confirmado. Indica el motivo del cambio: quedará registrado en el control de cambios.</span>
            </div>
            <div>
              <label className="text-xs font-medium">Motivo de la reprogramación <span className="text-red-500">*</span></label>
              <textarea value={reprogMotivo} onChange={(e) => setReprogMotivo(e.target.value)}
                        rows={3} autoFocus
                        className="w-full border rounded px-2 py-1.5 text-sm"
                        placeholder="Ej: falta de repuesto, equipo no llegó a taller, prioridad de cliente…" />
            </div>
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setReprogTarget(null)}>Cancelar</Button>
            <Button disabled={moverJornada.isPending || !reprogMotivo.trim()}
                    onClick={() => {
                      moverJornada.mutate(
                        { planOtId: reprogTarget.planOtId, fechaDestino: reprogTarget.fechaDestino, motivo: reprogMotivo.trim() },
                        {
                          onSuccess: () => { toast.success('Jornada reprogramada'); setReprogTarget(null) },
                          onError: (err) => toast.error((err as Error).message),
                        },
                      )
                    }}>
              {moverJornada.isPending ? <Spinner className="h-4 w-4 mr-1" /> : null}
              Reprogramar
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Diálogo: programar patente en el día (elige tipo + pauta) */}
      {dropTarget && (
        <ProgramarOtDialog
          target={dropTarget}
          planSemanalId={planSemanalId}
          dias={(dias ?? []).map((d) => ({ fecha: d.fecha, nombre: d.nombre_dia }))}
          onClose={() => setDropTarget(null)}
          onDone={() => { setDropTarget(null) }}
          agregarJornada={agregarJornada}
        />
      )}

      {/* Renovar un papel se hace en Control documental, que es donde se
          guarda el archivo y se deja la trazabilidad. Acá se planifica. */}

      {/* [MIG488] Sacar la OT completa del plan */}
      {sacarTarget && (
        <Modal open onClose={() => { setSacarTarget(null); setSacarAviso(null) }}
               title={`Sacar del plan · ${sacarTarget.ot_folio ?? sacarTarget.activo_patente ?? ''}`}>
          <div className="space-y-3">
            <p className="text-sm text-gray-700">
              Saca <b>todas las jornadas</b> de esta OT del plan, no sólo la de este día.
              Lo que esté corriendo se detiene y el tiempo trabajado queda registrado.
            </p>

            <label className="flex items-start gap-2 rounded-lg border border-gray-200 bg-gray-50 p-2.5">
              <input type="checkbox" className="mt-0.5" checked={sacarDescartar}
                     onChange={(e) => setSacarDescartar(e.target.checked)} />
              <span className="text-xs text-gray-700">
                <b>Descartar también la OT.</b> Si no, la OT queda abierta y vuelve a aparecer
                en «viene de semanas anteriores» — que es el mismo tablero por otra puerta.
              </span>
            </label>

            {sacarDescartar && (
              <div>
                <label className="text-xs font-medium text-gray-600">¿Por qué se descarta?</label>
                <input value={sacarMotivo} onChange={(e) => setSacarMotivo(e.target.value)}
                       placeholder="Ej: era una prueba, se rehace"
                       className={`mt-1 w-full rounded border px-2 py-1.5 text-sm ${
                         sacarMotivo.trim().length < 5 ? 'border-amber-400 bg-amber-50' : 'border-gray-300'}`} />
                {/* El botón antes se deshabilitaba en silencio y parecía que
                    «no dejaba» sacar la OT: ahora el porqué está a la vista. */}
                {sacarMotivo.trim().length < 5 && (
                  <p className="mt-1 text-[11px] font-medium text-amber-700">
                    Escribe el motivo (mínimo 5 letras) para poder descartar — o desmarca
                    el cuadro de arriba si solo quieres sacarla del plan.
                  </p>
                )}
                <p className="mt-1 text-[11px] text-gray-500">
                  Queda escrito en la OT con tu nombre. Las no conformidades no se borran:
                  si el hallazgo es real, sigue siéndolo.
                </p>
              </div>
            )}

            {sacarAviso && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <p>{sacarAviso}</p>
                <label className="mt-1.5 flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5" checked={sacarForzar}
                         onChange={(e) => setSacarForzar(e.target.checked)} />
                  <span>
                    Descartarla igual. El movimiento de bodega no se deshace —el material
                    salió— y queda colgando de una OT descartada.
                  </span>
                </label>
              </div>
            )}
          </div>

          <ModalFooter>
            <Button variant="outline" onClick={() => { setSacarTarget(null); setSacarAviso(null) }}>
              Cancelar
            </Button>
            <Button disabled={sacarOt.isPending}
                    onClick={() => {
                      const j = sacarTarget
                      // Antes el botón se deshabilitaba sin decir por qué y el
                      // silencio se leía como «el sistema no me deja»: ahora
                      // el clic siempre contesta.
                      if (sacarDescartar && sacarMotivo.trim().length < 5) {
                        toast.error('Para descartar la OT escribe el motivo (mínimo 5 letras). Si solo quieres sacarla del plan, desmarca «Descartar también la OT».')
                        return
                      }
                      if (!j?.ot_id) {
                        toast.error('Esta tarjeta no tiene una OT asociada: no hay OT que sacar.')
                        return
                      }
                      sacarOt.mutate({
                        otId: j.ot_id, descartar: sacarDescartar,
                        motivo: sacarMotivo || null, forzar: sacarForzar,
                      }, {
                        onSuccess: (r) => {
                          // El bloqueo informa; no cierra el modal, ofrece forzar.
                          if (r.no_se_pudo_descartar && !r.ot_cancelada) {
                            setSacarAviso(r.no_se_pudo_descartar)
                            toast.success(`${r.jornadas_quitadas} jornada(s) fuera del plan`)
                            return
                          }
                          toast.success(
                            `${r.folio}: ${r.jornadas_quitadas} jornada(s) fuera del plan`
                            + (r.ot_cancelada ? ' y la OT quedó descartada' : '')
                            + (r.nc_abiertas > 0 ? `. Quedan ${r.nc_abiertas} NC abierta(s) por agendar` : ''))
                          setSacarTarget(null); setSacarAviso(null)
                          setSacarMotivo(''); setSacarForzar(false)
                        },
                        onError: (err) => toast.error((err as Error).message),
                      })
                    }}>
              {sacarOt.isPending ? 'Sacando…' : 'Sacar del plan'}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Quitar una jornada que está corriendo */}
      {detenerTarget && (
        <Modal open onClose={() => setDetenerTarget(null)}
               title={`Quitar del plan · ${detenerTarget.ot_folio ?? ''}`}>
          <div className="space-y-2 text-sm">
            <p className="font-semibold text-amber-900">Esta jornada está en ejecución.</p>
            <p className="text-gray-700">
              Al quitarla se detiene el trabajo. El avance registrado se conserva; se pierde
              el detalle de play/pausa de esta jornada.
            </p>
            <p className="text-gray-700">
              La OT <span className="font-mono">{detenerTarget.ot_folio}</span> sigue abierta y
              vuelve a «Viene de semanas anteriores».
            </p>
          </div>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setDetenerTarget(null)}>Cancelar</Button>
            <Button
              onClick={() => {
                const j = detenerTarget
                quitarJornada.mutate({ planOtId: j.plan_ot_id, detener: true }, {
                  onSuccess: (r) => { setDetenerTarget(null); toast.success(r?.ot_descartada
                    ? `Trabajo detenido y jornada quitada. La OT ${r.ot_descartada} se descartó`
                    : 'Trabajo detenido y jornada quitada del plan') },
                  onError: (err) => toast.error((err as Error).message),
                })
              }}
              disabled={quitarJornada.isPending}>
              {quitarJornada.isPending ? 'Deteniendo…' : 'Detener y quitar'}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Estirar o recortar los días de una OT que ya está en el tablero */}
      {diasOtTarget && (
        <DiasDeLaOtDialog
          jornada={diasOtTarget}
          dias={dias ?? []}
          jornadasDeLaOt={(jornadas ?? []).filter((j) => j.ot_id && j.ot_id === diasOtTarget.ot_id)}
          planSemanalId={planSemanalId}
          agregarJornada={agregarJornada}
          quitarJornada={quitarJornada}
          onClose={() => setDiasOtTarget(null)}
        />
      )}

      {/* Diálogo: planificar inspección de recepción (asigna grupo + día) */}
      {recepTarget && (
        <RecepcionDialog
          target={recepTarget}
          planSemanalId={planSemanalId}
          dias={(dias ?? []).map((d) => ({ fecha: d.fecha, nombre: d.nombre_dia }))}
          agregarJornada={agregarJornada}
          onClose={() => setRecepTarget(null)}
          onDone={() => {
            setRecepTarget(null)
            qc.invalidateQueries({ queryKey: ['recepciones-por-planificar'] })
          }}
        />
      )}

      {/* [MIG259] Descartar una OT que ya no corresponde: motivo obligatorio.
          No se borra: queda cancelada, con su historial, y sus NC vuelven a la
          bandeja para replanificarlas. */}
      {descartarTarget && (
        <Modal open onClose={() => setDescartarTarget(null)}
               title={`Descartar OT ${descartarTarget.ot_folio}`}>
          <div className="space-y-3">
            <div className="rounded border bg-gray-50 p-2 text-xs">
              <div className="font-mono font-semibold">
                {descartarTarget.patente ?? descartarTarget.codigo} · {descartarTarget.ot_tipo} · {descartarTarget.ot_estado}
              </div>
              <div className="text-gray-500">
                {descartarTarget.nunca_planificada
                  ? 'Nunca se agendó en un plan.'
                  : `Última vez en el plan: semana del ${descartarTarget.ultima_semana_en_plan} (${descartarTarget.semanas_atraso} semanas).`}
              </div>
            </div>

            <p className="text-xs text-gray-600">
              La OT queda <strong>cancelada</strong> —no se borra, su historial se conserva— y sale del plan.
            </p>

            {descartarTarget.ncs > 0 && (
              <p className="rounded border border-orange-300 bg-orange-50 p-2 text-xs text-orange-900">
                Tiene <strong>{descartarTarget.ncs} No Conformidades</strong>: vuelven a la bandeja para
                replanificarlas. No se pierden.
              </p>
            )}
            {descartarTarget.tiene_avance && (
              <p className="rounded border border-red-300 bg-red-50 p-2 text-xs text-red-800">
                Ojo: esta OT <strong>ya tiene avance</strong> (horas de mecánico o checklist respondido).
                Si el trabajo se hizo, corresponde finalizarla, no descartarla.
              </p>
            )}

            <div>
              <label className="text-xs font-medium">
                Motivo <span className="text-red-500">*</span>
              </label>
              <Input value={descartarMotivo} onChange={(e) => setDescartarMotivo(e.target.value)}
                     placeholder="Ej: el equipo salió a arriendo, el trabajo lo hizo el proveedor…" />
              <p className="mt-1 text-[11px] text-gray-400">Queda registrado en la OT con tu nombre y la fecha.</p>
            </div>
          </div>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setDescartarTarget(null)}>Cancelar</Button>
            <Button
              className="bg-red-600 hover:bg-red-700"
              disabled={descartando || descartarMotivo.trim().length < 5}
              onClick={async () => {
                setDescartando(true)
                try {
                  const r = await descartarOt(descartarTarget.ot_id, descartarMotivo.trim())
                  toast.success(r?.mensaje ?? 'OT descartada')
                  setDescartarTarget(null)
                  qc.invalidateQueries({ queryKey: ['taller-ot-arrastre'] })
                  qc.invalidateQueries({ queryKey: ['nc-ot-por-agendar'] })
                  qc.invalidateQueries({ queryKey: ['taller', 'jornadas'] })
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : 'No se pudo descartar la OT')
                } finally {
                  setDescartando(false)
                }
              }}>
              {descartando ? 'Descartando…' : 'Descartar OT'}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  )
}

// ── Sub-componentes ─────────────────────────────────────────────────────────

function TabBtn({ active, onClick, children, icon }: {
  active: boolean; onClick: () => void; children: React.ReactNode; icon?: React.ReactNode
}) {
  return (
    <button onClick={onClick}
            className={`flex items-center gap-1 px-3 py-2 text-sm font-medium border-b-2 transition-colors ${
              active
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}>
      {icon}{children}
    </button>
  )
}

function KpiCard({ label, valor, color }: { label: string; valor: string | number; color?: string }) {
  return (
    <div className="rounded-lg border bg-white p-2">
      <div className="text-[10px] uppercase tracking-wide text-gray-500">{label}</div>
      <div className={`text-lg font-bold tabular-nums ${color ?? 'text-gray-900'}`}>{valor}</div>
    </div>
  )
}

function PatentesPanel({ items, total, filtro, onFiltro, onTap }: {
  items: FlotaDashboardActivo[]
  total: number
  filtro: string
  onFiltro: (v: string) => void
  /** Tocar la tarjeta programa sin arrastrar (imprescindible en el celular). */
  onTap: (a: FlotaDashboardActivo) => void
}) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Truck className="h-4 w-4" /> Patentes ({items.length}/{total})
        </CardTitle>
      </CardHeader>
      <CardContent className="p-2 space-y-2">
        <Input value={filtro} onChange={(e) => onFiltro(e.target.value)}
               placeholder="Buscar patente / código…" className="h-8 text-xs" />
        <div className="text-[10px] text-gray-400">Mantención y fuera de servicio primero. Arrastra a un día → o tócala para programarla.</div>
        <div className="max-h-[64vh] overflow-y-auto space-y-1.5">
          {items.length === 0 ? (
            <div className="text-xs text-gray-400 p-4 text-center">Sin patentes</div>
          ) : (
            items.map((a) => <PatenteCard key={a.activo_id} a={a} onTap={() => onTap(a)} />)
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function PatenteCard({ a, onTap }: { a: FlotaDashboardActivo; onTap: () => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `patente:${a.activo_id}` })
  const style = transform
    ? { transform: `translate3d(${transform.x}px,${transform.y}px,0)`, opacity: isDragging ? 0.5 : 1 }
    : undefined
  const est = a.estado_codigo_hoy ? ESTADO_INFO[a.estado_codigo_hoy] : undefined

  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} onClick={onTap}
         className="rounded border bg-white p-2 cursor-grab active:cursor-grabbing hover:border-blue-400 shadow-sm">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-mono font-bold">{a.patente ?? a.activo_codigo}</span>
        {est && <span className={`text-[8px] px-1 py-0.5 rounded font-bold ${est.cls}`}>{est.label}</span>}
      </div>
      <div className="text-[10px] text-gray-500 truncate">{a.activo_codigo} · {a.activo_nombre}</div>
      {a.pm_status === 'vencido' && (
        <div className="text-[9px] text-red-600 mt-0.5 font-semibold">PM vencido</div>
      )}
    </div>
  )
}

function PreventivasSugeridas({ items, onTap }: { items: PreventivaDue[]; onTap: (p: PreventivaDue) => void }) {
  return (
    <Card className="border-amber-200">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2 text-amber-800">
          <ShieldAlert className="h-4 w-4" /> Preventivas sugeridas ({items.length})
          <span className="text-[10px] font-normal text-gray-400">— vencidas o próximas (15 días). Arrástralas a un día, o tócalas para programarlas.</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-2">
        {items.length === 0 ? (
          <div className="text-xs text-gray-400 p-3 text-center">Sin preventivas vencidas ni próximas.</div>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {items.map((p) => <PreventivaCard key={`${p.activo_id}:${p.plan_id}`} p={p} onTap={() => onTap(p)} />)}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function PreventivaCard({ p, onTap }: { p: PreventivaDue; onTap: () => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `preventiva:${p.activo_id}:${p.plan_id}`,
  })
  const style = transform
    ? { transform: `translate3d(${transform.x}px,${transform.y}px,0)`, opacity: isDragging ? 0.5 : 1 }
    : undefined
  const vencida = p.vencida
  const ejeIcon = p.eje_critico === 'km' ? '🛣' : p.eje_critico === 'horas' ? '⏱' : '📅'

  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} onClick={onTap}
         title={`${p.detalle}${p.pauta_nombre ? ` · ${p.pauta_nombre}` : ''}${!p.baseline_confiable ? ' · ⚠ revisar lectura km/h del plan' : ''}`}
         className={`rounded border px-2.5 py-1.5 cursor-grab active:cursor-grabbing shadow-sm min-w-[120px] ${
           vencida ? 'border-red-300 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-800'
         }`}>
      <div className="font-mono text-[12px] font-bold flex items-center gap-1">
        {p.patente}
        {!p.baseline_confiable && <AlertTriangle className="h-3 w-3 text-orange-500" />}
      </div>
      <div className="text-[10px] font-normal opacity-80">{ejeIcon} {p.detalle}</div>
    </div>
  )
}

// ── [MIG259] «Viene de semanas anteriores» ──────────────────────────────────
// El agujero que cerró esta tarjeta: una OT que se agendaba y no se terminaba
// desaparecía del plan. La semana nueva nace vacía y «Correctivos por agendar»
// escondía toda OT que ya hubiera tenido un día. Quedaban abiertas semanas.
const TIPO_CORTO: Record<string, string> = {
  preventivo: 'PREV', correctivo: 'CORR', inspeccion: 'INSP',
  inspeccion_recepcion: 'RECEP', lubricacion: 'LUB', abastecimiento: 'ABAST',
  verificacion_disponibilidad: 'VERIF', inventario: 'INV', regularizacion: 'REGUL',
}

function ArrastreCard({ items, onDescartar }: {
  items: TallerOtArrastre[]
  onDescartar: (o: TallerOtArrastre) => void
}) {
  const [verSinAgendar, setVerSinAgendar] = useState(false)
  const deAntes     = items.filter((i) => !i.nunca_planificada)
  const sinAgendar  = items.filter((i) => i.nunca_planificada)
  const visibles    = verSinAgendar ? [...deAntes, ...sinAgendar] : deAntes
  const masAtrasada = deAntes.reduce((m, i) => Math.max(m, i.semanas_atraso), 0)

  return (
    <Card className="border-amber-300">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex flex-wrap items-center gap-2 text-amber-900">
          <RefreshCw className="h-4 w-4" /> Viene de semanas anteriores ({deAntes.length})
          {masAtrasada >= 3 && (
            <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
              la más atrasada, {masAtrasada} semanas
            </span>
          )}
          <span className="text-[10px] font-normal text-gray-400">
            — OT abiertas que no están en esta semana. Arrástrala a un día → sigue siendo la MISMA OT.
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-2">
        {visibles.length === 0 ? (
          <div className="text-xs text-gray-400 p-3 text-center">
            Nada arrastrándose: todo el trabajo abierto está en el plan de esta semana.
          </div>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {visibles.map((o) => <ArrastreChip key={o.ot_id} o={o} onDescartar={onDescartar} />)}
          </div>
        )}
        {sinAgendar.length > 0 && (
          <button
            onClick={() => setVerSinAgendar((v) => !v)}
            className="mt-1 text-[11px] text-amber-700 underline hover:text-amber-900">
            {verSinAgendar
              ? 'Ocultar las que nunca se agendaron'
              : `+ ${sinAgendar.length} OT abiertas que nunca se agendaron`}
          </button>
        )}
      </CardContent>
    </Card>
  )
}

function ArrastreChip({ o, onDescartar }: {
  o: TallerOtArrastre
  onDescartar: (o: TallerOtArrastre) => void
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `arrastre:${o.ot_id}` })
  const style = transform
    ? { transform: `translate3d(${transform.x}px,${transform.y}px,0)`, opacity: isDragging ? 0.5 : 1 }
    : undefined
  const atrasoColor = o.nunca_planificada ? 'bg-gray-200 text-gray-700'
    : o.semanas_atraso >= 3 ? 'bg-red-200 text-red-800'
    : o.semanas_atraso >= 1 ? 'bg-amber-200 text-amber-900'
    : 'bg-gray-200 text-gray-700'
  const enMarcha = o.ot_estado === 'en_ejecucion' || o.ot_estado === 'pausada'

  return (
    <div ref={setNodeRef} style={style}
         className="relative shrink-0 w-[158px] rounded border border-amber-300 bg-amber-50 text-amber-900 px-2.5 py-1.5 shadow-sm text-[12px]">
      {/* El botón va fuera del área arrastrable: descartar no debe soltar la OT en un día */}
      <button
        onClick={() => onDescartar(o)}
        onPointerDown={(e) => e.stopPropagation()}
        title="Descartar esta OT (pide motivo)"
        className="absolute -right-1 -top-1 rounded-full bg-white p-0.5 text-gray-400 shadow hover:text-red-600">
        <X className="h-3 w-3" />
      </button>
      <div {...listeners} {...attributes}
           title={`${o.ot_folio} · ${o.ot_tipo} · ${o.ot_estado}${o.ultima_semana_en_plan ? ` · última vez en el plan: semana del ${o.ultima_semana_en_plan}` : ' · nunca se agendó'}${o.observaciones ? `\n${o.observaciones}` : ''}`}
           className="cursor-grab active:cursor-grabbing text-center">
        <div className="font-mono font-bold truncate">{o.patente ?? o.codigo}</div>
        <div className="flex items-center justify-center gap-1 text-[9px]">
          <span className="rounded bg-white/70 px-1 font-semibold">{TIPO_CORTO[o.ot_tipo] ?? o.ot_tipo}</span>
          <span className={`rounded px-1 font-semibold ${atrasoColor}`}>
            {o.nunca_planificada ? 'sin agendar' : `${o.semanas_atraso} sem`}
          </span>
        </div>
        <div className="text-[9px] font-mono text-amber-700 truncate">{o.ot_folio}</div>
        <div className="flex items-center justify-center gap-1 text-[9px]">
          {enMarcha && (
            <span className="rounded bg-blue-200 px-1 font-semibold text-blue-900">
              {o.ot_estado === 'pausada' ? 'pausada' : 'en ejecución'}
            </span>
          )}
          {o.ncs > 0 && (
            <span className="rounded bg-orange-200 px-1 font-semibold text-orange-900">{o.ncs} NC</span>
          )}
          {o.tiene_avance && !enMarcha && (
            <span className="rounded bg-emerald-200 px-1 font-semibold text-emerald-900">con avance</span>
          )}
        </div>
      </div>
    </div>
  )
}

function NcOtPorAgendarCard({ items }: { items: NcOtPorAgendar[] }) {
  return (
    <Card className="border-orange-200">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2 text-orange-800">
          <AlertTriangle className="h-4 w-4" /> No conformidades por agendar ({items.length})
          <span className="text-[10px] font-normal text-gray-400">
            — OT correctivas creadas desde NC en la bandeja de No Conformidades.
            Arrástralas a un día para que el mecánico las vea.
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-2">
        {items.length === 0 ? (
          <div className="text-xs text-gray-400 p-3 text-center">
            Sin NC pendientes de agendar. Las que aún no tienen OT se planifican en
            Mantenimiento → No Conformidades.
          </div>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {items.map((n) => <NcOtCard key={n.ot_id} n={n} />)}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function NcOtCard({ n }: { n: NcOtPorAgendar }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `ncot:${n.ot_id}` })
  const style = transform
    ? { transform: `translate3d(${transform.x}px,${transform.y}px,0)`, opacity: isDragging ? 0.5 : 1 }
    : undefined
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes}
         title={`${n.descripcion}${n.grupo_trabajo ? ' · ' + n.grupo_trabajo : ''}${n.horas_estimadas ? ' · ' + n.horas_estimadas + 'h' : ''}`}
         className="shrink-0 w-[140px] rounded border border-orange-300 bg-orange-50 text-orange-900 px-2.5 py-1.5 cursor-grab active:cursor-grabbing shadow-sm text-[12px] text-center">
      <div className="font-mono font-bold">
        {n.patente ?? n.codigo}
        {n.n_ncs > 1 && <span className="ml-1 rounded bg-orange-200 px-1 text-[9px] font-sans font-semibold">{n.n_ncs} NC</span>}
      </div>
      <div className="text-[10px] truncate">{n.descripcion}</div>
      {(n.grupo_trabajo || n.horas_estimadas) && (
        <div className="text-[9px] text-orange-700">{n.grupo_trabajo ?? ''}{n.horas_estimadas ? ` · ${n.horas_estimadas}h` : ''}</div>
      )}
    </div>
  )
}

function RecepcionPorPlanificarCard({ items }: { items: RecepcionPorPlanificar[] }) {
  return (
    <Card className="border-cyan-200">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2 text-cyan-800">
          <Truck className="h-4 w-4" /> Recepción por planificar ({items.length})
          <span className="text-[10px] font-normal text-gray-400">— marcadas «R» en Sugerencias. Arrástrala a un día → crea la inspección de recepción.</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-2">
        {items.length === 0 ? (
          <div className="text-xs text-gray-400 p-3 text-center">Sin recepciones marcadas.</div>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {items.map((r) => <RecepcionCard key={r.activo_id} r={r} />)}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function RecepcionCard({ r }: { r: RecepcionPorPlanificar }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `recepcion:${r.activo_id}` })
  const style = transform
    ? { transform: `translate3d(${transform.x}px,${transform.y}px,0)`, opacity: isDragging ? 0.5 : 1 }
    : undefined
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes}
         title={`Recepción marcada ${r.fecha_recepcion ?? ''}`}
         className="shrink-0 rounded border border-cyan-300 bg-cyan-50 text-cyan-800 px-2.5 py-1.5 cursor-grab active:cursor-grabbing shadow-sm text-[12px] font-bold text-center font-mono">
      {r.patente ?? r.codigo}
    </div>
  )
}

function RecepcionDialog({ target, planSemanalId, dias, agregarJornada, onClose, onDone }: {
  target: { activoId: string; label: string; fecha: string }
  planSemanalId: string
  dias: { fecha: string; nombre: string }[]
  agregarJornada: ReturnType<typeof useAgregarJornadaTaller>
  onClose: () => void
  onDone: () => void
}) {
  const toast = useToast()
  const { data: tecnicos } = useTallerTecnicos()
  const [mecanicos, setMecanicos] = useState<string[]>([])
  const [fechasSel, setFechasSel] = useState<Set<string>>(new Set([target.fecha]))
  const [enviando, setEnviando] = useState(false)
  const toggleDia = (f: string) => setFechasSel((prev) => { const n = new Set(prev); n.has(f) ? n.delete(f) : n.add(f); return n })

  const submit = async () => {
    if (fechasSel.size === 0) return
    setEnviando(true)
    try {
      const fechas = Array.from(fechasSel).sort()
      // [MIG471] `mecanicos` son IDS desde MIG451, no nombres. Pegarlos con
      // comas en el campo de texto dejaba UUIDs en pantalla y —peor— ninguna
      // fila en taller_ot_cuadrilla, que es de donde sale el bono. Se guarda con
      // el RPC que escribe las personas y re-deriva el texto.
      const { ot_id } = await programarRecepcion(target.activoId)
      for (const f of fechas) {
        const j = await agregarJornada.mutateAsync({ planSemanalId, otId: ot_id, fecha: f })
        if (mecanicos.length) await rpcSetCuadrilla(j.plan_ot_id, mecanicos)
      }
      toast.success(`Recepción de ${target.label} planificada (${fechas.length} día${fechas.length > 1 ? 's' : ''})`)
      onDone()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al planificar recepción')
    } finally { setEnviando(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Planificar recepción · ${target.label}`}>
      <div className="space-y-3">
        <p className="text-xs text-gray-500">Se crea la OT de inspección de recepción (checklist profundo) y se asigna al grupo en el/los día(s) elegidos.</p>
        <div>
          <label className="text-xs font-medium">Días (puede ser más de uno)</label>
          <div className="mt-1 grid grid-cols-4 gap-1">
            {dias.map((d) => {
              const on = fechasSel.has(d.fecha)
              return (
                <button key={d.fecha} type="button" onClick={() => toggleDia(d.fecha)}
                        className={`rounded border px-1.5 py-1 text-[11px] capitalize ${on ? 'border-cyan-500 bg-cyan-500 text-white' : 'border-gray-200 bg-white text-gray-600 hover:bg-cyan-50'}`}>
                  {d.nombre.slice(0, 3)} {fmtFecha(d.fecha)}
                </button>
              )
            })}
          </div>
        </div>
        <div>
          <label className="text-xs font-medium">Grupo de trabajo (hasta {MAX_MECANICOS})</label>
          <MecanicosPicker value={mecanicos} onChange={setMecanicos} opciones={tecnicos ?? []} />
        </div>
      </div>
      <ModalFooter>
        <Button variant="outline" onClick={onClose} disabled={enviando}>Cancelar</Button>
        <Button onClick={submit} disabled={enviando}>{enviando ? 'Creando…' : 'Planificar recepción'}</Button>
      </ModalFooter>
    </Modal>
  )
}

/**
 * Los días de una OT que ya está en el tablero.
 *
 * El multidía existe desde que se armó el Kanban —una OT, varios días, con su
 * badge J2/J3—, pero sólo se podía decidir al soltar la patente por primera
 * vez. Después, arrastrar la tarjeta la MUEVE de día: no había forma de decir
 * «esto además sigue el miércoles» sin volver a arrastrar la patente desde el
 * panel y pasar de nuevo por el diálogo de programar.
 *
 * Un día que ya arrancó no se puede sacar: el trabajo hecho no se borra desde
 * un calendario. Es la misma regla que ya impide arrastrar esa tarjeta.
 */
function DiasDeLaOtDialog({
  jornada, dias, jornadasDeLaOt, planSemanalId, agregarJornada, quitarJornada, onClose,
}: {
  jornada: TallerPlanOTFull
  dias: { id: string; fecha: string; nombre_dia: string }[]
  jornadasDeLaOt: TallerPlanOTFull[]
  planSemanalId: string
  agregarJornada: ReturnType<typeof useAgregarJornadaTaller>
  quitarJornada: ReturnType<typeof useQuitarJornadaTaller>
  onClose: () => void
}) {
  const toast = useToast()
  const [ocupado, setOcupado] = useState(false)
  const porFecha = new Map(jornadasDeLaOt.map((j) => [j.dia_fecha, j]))
  const equipo = jornada.activo_patente ?? jornada.activo_codigo ?? 'equipo'

  const toggle = async (fecha: string) => {
    const ya = porFecha.get(fecha)
    setOcupado(true)
    try {
      if (ya) {
        if (jornadasDeLaOt.length === 1) {
          toast.error('Es el único día de la OT. Para sacarla del plan usa el botón de quitar.')
          return
        }
        await quitarJornada.mutateAsync({ planOtId: ya.plan_ot_id })
        toast.success('Día quitado de la OT')
      } else {
        await agregarJornada.mutateAsync({
          planSemanalId, otId: jornada.ot_id!, fecha, cuadrilla: jornada.cuadrilla ?? null,
        })
        toast.success('Día agregado — sigue siendo la misma OT')
      }
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`Días de la OT ${jornada.ot_folio ?? ''} · ${equipo}`}>
      <div className="space-y-3">
        <p className="text-xs text-gray-600">
          Marca los días en que el equipo va a estar en el taller. Es <strong>una sola OT</strong>:
          mantiene su folio, su checklist y su avance; sólo se le suman o restan días.
        </p>
        <div className="grid grid-cols-4 gap-1.5">
          {dias.map((d) => {
            const j = porFecha.get(d.fecha)
            const arrancado = !!j && (j.jornada_estado === 'en_ejecucion' || j.jornada_estado === 'finalizada')
            return (
              <button key={d.id} type="button"
                      disabled={ocupado || arrancado}
                      onClick={() => toggle(d.fecha)}
                      title={arrancado ? 'Este día ya arrancó: no se puede sacar' : undefined}
                      className={`rounded border px-2 py-1.5 text-left text-[11px] transition disabled:opacity-60 ${
                        j ? 'border-blue-500 bg-blue-50 font-medium text-blue-900'
                          : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
                <div className="truncate">{d.nombre_dia}</div>
                <div className="text-[10px] text-gray-500">{d.fecha.slice(8, 10)}/{d.fecha.slice(5, 7)}</div>
                {arrancado && <div className="text-[9px] font-semibold text-amber-700">ya arrancó</div>}
              </button>
            )
          })}
        </div>
        <p className="text-[11px] text-gray-500">
          {jornadasDeLaOt.length} día{jornadasDeLaOt.length === 1 ? '' : 's'} en el plan de esta semana.
        </p>
      </div>
      <ModalFooter>
        <Button variant="secondary" onClick={onClose}>Listo</Button>
      </ModalFooter>
    </Modal>
  )
}

/**
 * [MIG441] Los papeles del equipo, a la vista antes de meterlo al plan.
 *
 * No bloquea: un equipo con la revisión técnica vencida puede entrar a taller
 * —muchas veces es justo donde tiene que estar— y el trabajo que se programa
 * puede ser el que arregla el papel. Lo que faltaba era que se supiera, y que
 * la jefatura se enterara sin depender de que alguien se acuerde de avisar.
 *
 * El aviso a jefe de taller y jefe de operaciones NO sale de acá: lo dispara un
 * trigger en la tabla del plan. Al plan se entra por cinco caminos distintos y
 * sólo uno pasa por este diálogo.
 */
function PapelesDelEquipoAviso({ activoId }: { activoId: string }) {
  const { data: papeles } = useQuery({
    queryKey: ['papeles-problema', activoId],
    queryFn: () => getPapelesProblema(activoId),
    staleTime: 60_000,
  })
  const items: PapelProblema[] = papeles ?? []
  if (items.length === 0) return null

  const vencidos = items.filter((p) => p.estado === 'vencido').length
  const grave = vencidos > 0

  return (
    <div className={`rounded-lg border p-2.5 text-xs ${
      grave ? 'border-red-300 bg-red-50' : 'border-amber-300 bg-amber-50'}`}>
      <p className={`flex items-center gap-1.5 font-semibold ${grave ? 'text-red-900' : 'text-amber-900'}`}>
        <FileWarning className="h-4 w-4 shrink-0" />
        Este equipo tiene {items.length} papel{items.length === 1 ? '' : 'es'} con problema
        {vencidos > 0 && ` · ${vencidos} vencido${vencidos === 1 ? '' : 's'}`}
      </p>
      <ul className={`mt-1.5 space-y-0.5 ${grave ? 'text-red-800' : 'text-amber-800'}`}>
        {items.slice(0, 5).map((p) => (
          <li key={p.tipo} className="flex items-center justify-between gap-3">
            <span className="truncate">{TIPO_DOC_LABEL[p.tipo] ?? p.tipo}</span>
            <span className="shrink-0 font-medium">{papelProblemaTexto(p)}</span>
          </li>
        ))}
        {items.length > 5 && (
          <li className="opacity-70">y {items.length - 5} más</li>
        )}
      </ul>
      <p className={`mt-1.5 ${grave ? 'text-red-800' : 'text-amber-800'}`}>
        Se puede planificar igual. Al hacerlo se avisa al Jefe de Taller y al Jefe de Operaciones.
        Los papeles se renuevan en{' '}
        <Link href="/dashboard/flota/control-documental" target="_blank"
              className="font-medium underline">Control documental</Link>.
      </p>
    </div>
  )
}

function ProgramarOtDialog({ target, planSemanalId, dias, onClose, onDone, agregarJornada }: {
  target: DropTarget
  planSemanalId: string
  dias: { fecha: string; nombre: string }[]
  onClose: () => void
  onDone: () => void
  agregarJornada: ReturnType<typeof useAgregarJornadaTaller>
}) {
  const toast = useToast()
  const { data: planes } = useQuery({
    queryKey: ['planes-activo', target.activoId],
    queryFn: () => getPlanesActivo(target.activoId),
  })
  const { data: tecnicos } = useTallerTecnicos()
  const [tipo, setTipo] = useState<TipoOtTaller>(target.tipoPre)
  const [planId, setPlanId] = useState<string>(target.planIdPre ?? '')
  const [verPauta, setVerPauta] = useState(false)
  // [MIG494] Los pasos como los va a ver el mecánico: con las referencias entre
  // servicios abiertas. La pauta cruda dice «SM2 completo», que en el teléfono
  // no le sirve a nadie.
  const { data: actividadesPlan = [], isLoading: cargandoPauta } = useQuery({
    queryKey: ['pauta-actividades', planId],
    queryFn: () => getActividadesDelPlan(planId),
    enabled: !!planId && verPauta,
    staleTime: 5 * 60_000,
  })
  const [prioridad, setPrioridad] = useState<PrioridadTaller>('normal')
  const [mecanicos, setMecanicos] = useState<string[]>([])
  // [MIG466] El tipo de trabajo del bono se declara acá, al planificar. Antes se
  // deducía del kárdex días después, así que el planificador no podía saber
  // contra qué plazo se iba a medir lo que estaba programando.
  const [concepto, setConcepto] = useState<string>('')
  const [motivoConcepto, setMotivoConcepto] = useState('')
  const { data: conceptos = [] } = useQuery({
    queryKey: ['conceptos-bono'], queryFn: getConceptosBono, staleTime: 10 * 60_000,
  })
  // La entrega en arriendo no es un trabajo de taller: no se mide contra el
  // plan de incentivo, así que no lleva concepto ni meta.
  const conceptoSugerido = tipo === 'entrega' ? '' : tipo === 'correctivo' ? 'RSR' : 'MPN'
  useEffect(() => { setConcepto(conceptoSugerido); setMotivoConcepto('') }, [conceptoSugerido])
  const conceptoCambiado = !!concepto && concepto !== conceptoSugerido

  // Un equipo se puede programar para VARIOS días (multidía): el día soltado viene marcado.
  const [fechasSel, setFechasSel] = useState<Set<string>>(new Set([target.fecha]))
  const [enviando, setEnviando] = useState(false)
  // [MIG256] Si el equipo ya tiene una OT abierta de este mismo trabajo, se
  // sigue usando esa en vez de duplicarla semana a semana.
  const [forzarNueva, setForzarNueva] = useState(false)
  const { data: otAbierta } = useQuery({
    queryKey: ['ot-abierta-trabajo', target.activoId, tipo, planId || null],
    queryFn: () => getOtAbiertaDelTrabajo(
      target.activoId, tipo, tipo === 'preventivo' ? (planId || null) : null),
  })

  // Preseleccionar la primera pauta cuando cargan los planes (si no vino preset).
  useEffect(() => {
    if (!target.planIdPre && tipo === 'preventivo' && !planId && planes && planes.length > 0) {
      setPlanId(planes[0].id)
    }
  /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [planes])

  // [MIG466] Contra qué tramo cae lo que se está planificando.
  //
  // El bono NO cuenta jornadas: cuenta los días de calendario entre el inicio y
  // el cierre de la OT. Planificar lunes y viernes son dos jornadas pero cinco
  // días, y eso cambia el tramo. Y si se reutiliza una OT abierta, el reloj ya
  // viene corriendo desde antes.
  const conceptoSel = conceptos.find((c) => c.concepto === concepto) ?? null

  // [MIG476] El tipo de tarea da el tiempo total del equipo. El planificador ya
  // no parte de una hoja en blanco: el estándar propone, él confirma o ajusta.
  // Ese número es el paraguas del que después cuelgan las Órdenes de Servicio.
  const [horasEquipo, setHorasEquipo] = useState('')
  const [horasTocadas, setHorasTocadas] = useState(false)
  // [MIG477] El planificador COMPROMETE una meta dentro de los límites del tipo:
  // optimizado o normal. Antes el sistema contaba los días y después avisaba en
  // qué tramo habían caído — al revés de como se planifica.
  const [meta, setMeta] = useState<'optimizado' | 'normal'>('normal')
  // [MIG477] La semana siguiente, para trabajos que no caben en cinco días.
  const [verSemana2, setVerSemana2] = useState(false)
  const lunesSemana2 = useMemo(() => {
    const base = dias[0]?.fecha
    if (!base) return null
    const d = new Date(base + 'T12:00:00'); d.setDate(d.getDate() + 7)
    return lunesDeIso(d)
  }, [dias])
  const { data: plan2 } = useQuery({
    queryKey: ['plan-semana-siguiente', lunesSemana2],
    queryFn: () => rpcGetOrCreatePlanSemanal(lunesSemana2!),
    enabled: verSemana2 && !!lunesSemana2,
  })
  const { data: dias2 } = useDiasPlanSemanalTaller(plan2?.plan_semanal_id ?? null)
  const diasSemana2 = dias2 ?? []
  const diasMeta = meta === 'optimizado'
    ? conceptoSel?.dias_optimizado ?? null
    : conceptoSel?.dias_normal ?? null
  // [MIG493] Las horas las manda la META, que es el compromiso: optimizado o
  // normal por la jornada del taller. Los días del calendario son los que
  // ocupan el taller, pero el número que se compromete es el del tramo.
  const horasMeta = diasMeta != null ? diasMeta * HORAS_JORNADA : null
  // El tramo NORMAL es el techo de lo que se compromete sin explicar.
  const topeSinJustificar = conceptoSel?.dias_normal != null
    ? conceptoSel.dias_normal * HORAS_JORNADA : null
  const horasNum = Number(horasEquipo) || 0
  const excedeNormal = topeSinJustificar != null && horasNum > topeSinJustificar
  const [justHoras, setJustHoras] = useState('')

  useEffect(() => {
    if (horasTocadas) return
    setHorasEquipo(horasMeta != null ? String(horasMeta) : '')
  }, [horasMeta, horasTocadas])
  const tramoPlan = useMemo(() => {
    if (!conceptoSel || fechasSel.size === 0) return null
    const orden = Array.from(fechasSel).sort()
    const inicioReal = (!forzarNueva && otAbierta)
      ? (otAbierta.fecha_inicio ?? otAbierta.created_at).slice(0, 10)
      : orden[0]
    const desde = inicioReal < orden[0] ? inicioReal : orden[0]
    const hasta = orden[orden.length - 1]
    const dias = Math.max(1, Math.round(
      (new Date(hasta + 'T00:00:00').getTime() - new Date(desde + 'T00:00:00').getTime())
      / 86_400_000) + 1)
    const tramo =
      dias <= conceptoSel.dias_optimizado ? 'optimizado'
      : dias <= conceptoSel.dias_normal   ? 'normal'
      : dias <= conceptoSel.dias_demora   ? 'con demora'
      : 'fuera de plazo'
    return { desde, hasta, dias, tramo, arrastra: desde < orden[0] }
  }, [conceptoSel, fechasSel, otAbierta, forzarNueva])

  const toggleDia = (f: string) => setFechasSel((prev) => {
    const next = new Set(prev)
    if (next.has(f)) next.delete(f); else next.add(f)
    return next
  })

  const submit = async () => {
    if (fechasSel.size === 0) return
    setEnviando(true)
    try {
      const fechas = Array.from(fechasSel).sort()

      // Una sola OT (con su checklist desde la pauta); se agrega como jornada en cada día.
      // [MIG538] La entrega va por su propio camino: SIEMPRE OT nueva y con el
      // Check-List de Entrega V02 en vez de la inspección.
      const r = tipo === 'entrega'
        ? await programarEntregaArriendo({ activoId: target.activoId, prioridad, fecha: fechas[0] })
        : await programarOtTaller({
            activoId: target.activoId, tipo, prioridad, fecha: fechas[0],
            responsableId: null,
            planId: tipo === 'preventivo' ? (planId || null) : null,
            reutilizar: !forzarNueva,
          })
      // [MIG471] Igual que en recepción: se guardan PERSONAS, no un texto con
      // ids adentro. De esto depende que la OT le pague a alguien.
      // [MIG476] Las horas van en la PRIMERA jornada: son el total del equipo
      // para esta visita, no una cuota por día. La suma de las jornadas es el
      // paraguas, así que repetirlas en cada día lo multiplicaría.
      const horasN = horasEquipo.trim() ? Number(horasEquipo) : null
      // [MIG477] La meta que se compromete: los días se miden contra ella.
      // La entrega queda fuera del incentivo: sin meta ni concepto.
      if (tipo !== 'entrega') await setMetaOT(r.id, meta)
      let primera = true
      for (const f of fechas) {
        // [MIG477] Cada fecha va al plan de SU semana. Si el trabajo cruza el
        // domingo, las jornadas se reparten entre los dos planes solas.
        const deSemana2 = diasSemana2.some((d) => d.fecha === f)
        const j = await agregarJornada.mutateAsync({
          planSemanalId: deSemana2 ? (plan2?.plan_semanal_id ?? planSemanalId) : planSemanalId,
          otId: r.id, fecha: f,
          horasPlanificadas: primera ? horasN : null,
        })
        if (mecanicos.length) await rpcSetCuadrilla(j.plan_ot_id, mecanicos)
        primera = false
      }
      // [MIG493] Las horas comprometidas pasan por el RPC, que es quien valida
      // el tramo normal. La pantalla ya avisó; acá se confirma contra la base.
      if (horasN) {
        const rh = await rpcSetHorasPlan(r.id, horasN, justHoras.trim() || null)
        if (rh?.requiere_justificacion) {
          toast.error(rh.motivo ?? 'Faltó justificar las horas de la visita')
          setEnviando(false)
          return
        }
      }
      // [MIG466] Se declara después de crear la OT porque antes no existe. Si
      // esto falla, la OT queda igual: cae a la deducción automática, que es
      // exactamente lo que hacía el sistema antes.
      if (concepto) {
        try {
          await setConceptoOT(r.id, concepto, motivoConcepto.trim() || null)
        } catch (e) {
          toast.error(`OT ${r.folio} programada, pero el tipo de trabajo quedó sin declarar: ${(e as Error).message}`)
        }
      }
      const nDias = `${fechas.length} día${fechas.length > 1 ? 's' : ''}`
      toast.success(r.reutilizada
        ? `Se siguió usando la OT ${r.folio} — ${nDias} en el plan, sin duplicarla`
        : `OT ${r.folio} programada (${nDias})`)
      onDone()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`Programar · ${target.label}`}>
      <div className="space-y-3">
        {/* Lo primero, porque es lo que puede hacerte cambiar de opinión. */}
        <PapelesDelEquipoAviso activoId={target.activoId} />

        {target.externo && (
          <div className="rounded-lg border border-teal-200 bg-teal-50 p-2.5 text-xs text-teal-900">
            <p className="font-semibold">Camión externo (no es flota Pillado)</p>
            <p className="mt-0.5 text-teal-800">
              Lleva su OT con el checklist de inspección del tipo de equipo, y el jefe de
              taller le puede agregar tareas y pedir recursos igual que a la flota. No cuenta
              en disponibilidad ni en los indicadores de la flota.
            </p>
          </div>
        )}

        {/* [MIG256] El trabajo que se arrastra de una semana a otra sigue en la
            misma OT: un solo folio, con su checklist y su avance, hasta cerrarla. */}
        {otAbierta && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-xs">
            <p className="font-semibold text-blue-900">
              Este equipo ya tiene la OT {otAbierta.folio} abierta ({otAbierta.estado})
              {otAbierta.fecha_programada ? ` · programada para el ${otAbierta.fecha_programada}` : ''}
            </p>
            <p className="mt-0.5 text-blue-800">
              Se seguirá usando esa misma OT: mantiene su checklist y su avance, y solo se
              le agregan los días de esta semana.
            </p>
            <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-blue-900">
              <input type="checkbox" checked={forzarNueva} onChange={(e) => setForzarNueva(e.target.checked)} />
              Crear una OT nueva de todas formas (es un trabajo distinto)
            </label>
          </div>
        )}
        <div>
          <label className="text-xs font-medium">Tipo de trabajo</label>
          <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoOtTaller)}
                  className="w-full rounded border px-2 py-1.5 text-sm">
            <option value="preventivo">{target.externo ? 'Preventivo' : 'Preventivo (actividades desde pauta)'}</option>
            <option value="correctivo">Correctivo</option>
            <option value="inspeccion">Inspección</option>
            {/* [MIG538] La entrega se planifica y la ejecuta el operador.
                [MIG607] Un camión externo no se entrega en arriendo. */}
            {!target.externo && <option value="entrega">Entrega en arriendo (Check-List V02)</option>}
          </select>
          {tipo === 'entrega' && (
            <p className="mt-1 text-[11px] text-gray-500">
              La OT llega al teléfono del operador con el Check-List de Entrega:
              pruebas funcionales, estado del equipo y las firmas del técnico y
              del representante del cliente.
            </p>
          )}
        </div>

        {/* [MIG466] Qué tipo de tarea es, en términos del plan de incentivo.
            Decide el estándar de días contra el que se mide el trabajo, así que
            tiene que estar decidido ANTES de ejecutar, no deducido después.
            La ENTREGA no: no es mantención, no entra al plan de incentivo. */}
        {tipo !== 'entrega' && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
          <label className="text-xs font-semibold text-emerald-900">
            Tipo de tarea para el plan de incentivo
          </label>
          <select value={concepto} onChange={(e) => setConcepto(e.target.value)}
                  className="mt-1 w-full rounded border border-emerald-300 bg-white px-2 py-1.5 text-sm">
            {conceptos.map((c) => (
              <option key={c.concepto} value={c.concepto}>
                {c.concepto} — {c.descripcion}
              </option>
            ))}
          </select>

          {conceptos.length > 0 && (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[380px] text-[11px]">
                <thead className="text-emerald-800">
                  <tr>
                    <th className="py-1 text-left font-semibold">Tipo</th>
                    <th className="py-1 text-right font-semibold">Horas del equipo</th>
                    <th className="py-1 text-right font-semibold">Optimizado</th>
                    <th className="py-1 text-right font-semibold">Normal</th>
                    <th className="py-1 text-right font-semibold">Con demora</th>
                  </tr>
                </thead>
                <tbody className="text-emerald-900">
                  {conceptos.map((c) => (
                    <tr key={c.concepto}
                        className={c.concepto === concepto ? 'font-semibold' : 'opacity-70'}>
                      <td className="py-0.5">{c.concepto}</td>
                      <td className="py-0.5 text-right tabular-nums">
                        {c.horas_estandar != null ? `${c.horas_estandar} h` : '—'}
                      </td>
                      <td className="py-0.5 text-right tabular-nums">hasta {c.dias_optimizado} d</td>
                      <td className="py-0.5 text-right tabular-nums">hasta {c.dias_normal} d</td>
                      <td className="py-0.5 text-right tabular-nums">desde {c.dias_demora} d</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-[10px] text-emerald-800">
                Las <b>horas del equipo</b> son el tiempo que el tipo de tarea le da a la visita:
                es el tiempo del planificador, y de ahí cuelgan las Órdenes de Servicio. Los plazos
                en días son los del incentivo: cerrar dentro del optimizado paga el máximo del
                tramo, y pasado el de demora esa OT no paga.
              </p>
            </div>
          )}

          <div className="mt-2 rounded border border-emerald-300 bg-white px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-emerald-900">
                Tiempo del equipo para esta visita
              </span>
              <input type="number" step="0.5" min="0" value={horasEquipo}
                     onChange={(e) => { setHorasTocadas(true); setHorasEquipo(e.target.value) }}
                     className="w-24 rounded border border-emerald-300 px-2 py-1 text-sm tabular-nums" />
              <span className="text-[11px] text-emerald-800">horas</span>
              {horasTocadas && horasMeta != null && horasNum !== horasMeta && (
                <button type="button"
                        onClick={() => { setHorasTocadas(false); setHorasEquipo(String(horasMeta)); setJustHoras('') }}
                        className="text-[11px] font-medium text-emerald-700 underline">
                  volver a las {horasMeta} h de la meta {meta}
                </button>
              )}
            </div>
            <p className="mt-1 text-[10px] text-emerald-800">
              {horasMeta != null
                ? <>Sale de la meta que elegiste arriba: <b>{meta} · {diasMeta} día
                    {(diasMeta ?? 0) > 1 ? 's' : ''} × {HORAS_JORNADA} h</b> de jornada. Cambia sola
                    al cambiar de meta, y se puede ajustar a mano.</>
                : <>Elige el tipo de tarea y la meta, y el tiempo se calcula solo.</>}
            </p>
            {/* [MIG491] El estándar del tipo de tarea NO se va: es otra cosa y
                conviene verla al lado. Uno dice cuánto TRABAJO tiene una MTN;
                el otro, cuánto va a estar el camión detenido. */}
            {conceptoSel?.horas_estandar != null && horasNum > 0 && (() => {
              const est = Number(conceptoSel.horas_estandar)
              const holgura = horasNum - est
              return (
                <p className={`mt-1 text-[10px] ${holgura < 0 ? 'text-amber-800 font-medium' : 'text-emerald-700'}`}>
                  El estándar de {concepto} son <b>{est} h de trabajo</b>.
                  {holgura >= 0
                    ? ` Con esta meta quedan ${holgura.toFixed(1)} h de holgura.`
                    : ` Con esta meta faltan ${Math.abs(holgura).toFixed(1)} h: el trabajo no cabe en el plazo.`}
                </p>
              )
            })()}

            {/* [MIG493] Pasarse del tramo normal se puede, pero se explica: ahí
                el equipo entra en demora, que es donde el incentivo castiga y
                donde el camión está detenido de más. El candado real está en el
                RPC; esto es para no hacerte escribir la OT dos veces. */}
            {excedeNormal && (
              <div className="mt-2 rounded border border-amber-300 bg-amber-50 px-2.5 py-2">
                <p className="text-[11px] font-medium text-amber-900">
                  Estás comprometiendo {horasNum} h y el tramo normal de {concepto} son{' '}
                  {topeSinJustificar} h. ¿Por qué esta visita necesita más?
                </p>
                <input value={justHoras} onChange={(e) => setJustHoras(e.target.value)}
                       placeholder="Ej: el motor sale a rectificado y vuelve recién el jueves"
                       className="mt-1.5 w-full rounded border border-amber-300 px-2 py-1.5 text-sm" />
                <p className="mt-1 text-[10px] text-amber-800">
                  Queda escrito en la OT con tu nombre. Sin esto no se puede programar.
                </p>
              </div>
            )}
            <p className="mt-1 text-[10px] text-emerald-800">
              Es el paraguas total: cubre la revisión del equipo y todas las Órdenes de Servicio
              que salgan de ella. Si el jefe reparte más horas que éstas va a tener que justificarlo.
            </p>
            {conceptoSel?.horas_fuente && (
              <p className="mt-0.5 text-[10px] text-emerald-700 opacity-75">
                De dónde sale: {conceptoSel.horas_fuente}
              </p>
            )}

            {/* [MIG477] Entre los dos límites del tipo, el planificador elige. */}
            <div className="mt-2 border-t border-emerald-200 pt-2">
              <span className="text-[11px] font-semibold text-emerald-900">
                A qué te comprometes
              </span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {(['optimizado', 'normal'] as const).map((m) => {
                  const d = m === 'optimizado' ? conceptoSel?.dias_optimizado : conceptoSel?.dias_normal
                  return (
                    <button key={m} type="button" onClick={() => setMeta(m)}
                            className={`rounded border px-2 py-1 text-[11px] capitalize ${
                              meta === m ? 'border-emerald-600 bg-emerald-600 text-white'
                                         : 'border-emerald-300 bg-white text-emerald-800'}`}>
                      {m} · {d ?? '—'} {d === 1 ? 'día' : 'días'}
                    </button>
                  )
                })}
              </div>
              <p className="mt-1 text-[10px] text-emerald-800">
                Las horas son las mismas: optimizado no es trabajar menos, es terminar antes.
                Los días de la visita se van a medir contra esta meta.
              </p>
            </div>
          </div>

          {tramoPlan && (
            <div className={`mt-2 rounded-lg border px-2.5 py-2 text-[11px] ${
              tramoPlan.tramo === 'optimizado' ? 'border-green-300 bg-green-50 text-green-900'
              : tramoPlan.tramo === 'normal'   ? 'border-blue-300 bg-blue-50 text-blue-900'
              : tramoPlan.tramo === 'con demora' ? 'border-amber-300 bg-amber-50 text-amber-900'
              : 'border-red-300 bg-red-50 text-red-900'}`}>
              <p className="font-semibold">
                Del {fmtFecha(tramoPlan.desde)} al {fmtFecha(tramoPlan.hasta)} ·{' '}
                {tramoPlan.dias} {tramoPlan.dias === 1 ? 'día' : 'días'} ·{' '}
                {concepto} cae en «{tramoPlan.tramo}»
                {diasMeta != null && tramoPlan.dias > diasMeta && (
                  <> — te comprometiste a {meta} en {diasMeta} {diasMeta === 1 ? 'día' : 'días'}</>
                )}
              </p>
              {tramoPlan.arrastra && (
                <p className="mt-0.5">
                  El reloj de esta OT ya venía corriendo desde el {fmtFecha(tramoPlan.desde)}:
                  los días se cuentan desde ahí, no desde el primer día que marques.
                </p>
              )}
              {tramoPlan.tramo === 'fuera de plazo' && (
                <p className="mt-0.5 font-medium">
                  Así como está, esta OT no pagaría bono. Si el trabajo de verdad toma esos
                  días, revisa si el tipo de tarea es el correcto.
                </p>
              )}
              <p className="mt-0.5 opacity-80">
                Es una estimación sobre lo planificado. El bono cuenta los días reales entre
                el inicio y el cierre de la OT.
              </p>
            </div>
          )}

          {conceptoCambiado && (
            <div className="mt-2">
              <label className="text-[11px] font-medium text-emerald-900">
                Cambiaste la sugerencia ({conceptoSugerido}). ¿Por qué?
              </label>
              <input value={motivoConcepto} onChange={(e) => setMotivoConcepto(e.target.value)}
                     placeholder="Queda guardado junto al bono (mínimo 10 caracteres)"
                     className="mt-0.5 w-full rounded border border-emerald-300 px-2 py-1.5 text-sm" />
            </div>
          )}
        </div>
        )}

        {tipo === 'preventivo' && (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-medium">Pauta / actividades</label>
              {/* El planificador tiene que poder ver QUÉ manda hacer la pauta
                  antes de programarla: «PM Mensual» es una sigla, y de ahí no
                  se deduce si es lo que el camión necesita esta semana. */}
              {planId && (
                <button type="button" onClick={() => setVerPauta((v) => !v)}
                        className="flex items-center gap-1 text-[11px] font-medium text-blue-600 underline">
                  <Info className="h-3 w-3" />
                  {verPauta ? 'ocultar las actividades' : 'ver las actividades'}
                </button>
              )}
            </div>
            <select value={planId} onChange={(e) => setPlanId(e.target.value)}
                    className="w-full rounded border px-2 py-1.5 text-sm">
              <option value="">— Sin pauta (checklist genérico) —</option>
              {(planes ?? []).map((pl: PlanActivo) => (
                <option key={pl.id} value={pl.id}>
                  {pl.pauta_nombre ?? pl.nombre ?? 'Pauta'}{pl.duracion_estimada_hrs ? ` (${pl.duracion_estimada_hrs}h)` : ''}
                </option>
              ))}
            </select>
            {planes && planes.length === 0 && (
              <p className="text-[10px] text-amber-600 mt-1">Este equipo no tiene pautas cargadas; se usará el checklist genérico del tipo de OT.</p>
            )}

            {/* Las actividades de la pauta elegida, tal como las va a ver el
                mecánico en su teléfono. */}
            {verPauta && (() => {
              const pl = (planes ?? []).find((x: PlanActivo) => x.id === planId)
              if (!pl) return null
              if (cargandoPauta) return (
                <div className="mt-1.5 flex justify-center py-3"><Spinner className="h-4 w-4" /></div>
              )
              // Se muestran los pasos expandidos; si por lo que sea no hay
              // checklist armado, se cae a la pauta cruda antes que no mostrar nada.
              const pasos = actividadesPlan.length > 0
                ? actividadesPlan.map((a) => a.descripcion)
                : pl.actividades
              if (pasos.length === 0) return (
                <p className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800">
                  Esta pauta no tiene actividades cargadas. Se va a programar igual, pero el
                  mecánico no va a tener los pasos del fabricante en el teléfono.
                </p>
              )
              const heredados = pasos.filter((t) => / · /.test(t)).length
              return (
                <div className="mt-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-2">
                  <p className="text-[11px] font-semibold text-blue-900">
                    {pl.pauta_nombre ?? pl.nombre} · {pasos.length} actividad
                    {pasos.length > 1 ? 'es' : ''}
                    {pl.duracion_estimada_hrs ? ` · ${pl.duracion_estimada_hrs} h estimadas por el fabricante` : ''}
                  </p>
                  <ol className="mt-1.5 max-h-56 list-decimal space-y-0.5 overflow-y-auto pl-5 pr-1">
                    {pasos.map((a: string, i: number) => (
                      <li key={i} className="text-[11px] leading-snug text-blue-900">{a}</li>
                    ))}
                  </ol>
                  {heredados > 0 && (
                    <p className="mt-1.5 text-[10px] text-blue-700">
                      Los servicios del fabricante son escalonados: {heredados} de estos pasos
                      vienen de un servicio anterior que éste incluye completo, y llevan
                      anotado de cuál.
                    </p>
                  )}
                  <p className="mt-1 text-[10px] text-blue-700">
                    Es lo que el mecánico va a ver como checklist. Si la pauta está mal, se
                    corrige en la pauta del modelo y se actualiza sola.
                  </p>
                </div>
              )
            })()}
            {/* [MIG490/492] Con pauta elegida Y tipo de tarea MPN, el mecánico
                abre los pasos del fabricante. En una MTN —la mantención total
                cuando el equipo vuelve de arriendo— lo que corresponde es la
                revisión completa, así que ahí manda el checklist genérico. */}
            {(() => {
              const pl = (planes ?? []).find((x: PlanActivo) => x.id === planId)
              if (!pl) return planId === '' && planes && planes.length > 0 ? (
                <p className="mt-1 text-[10px] text-gray-500">
                  Sin pauta, el mecánico abre el checklist de inspección general.
                </p>
              ) : null
              if (concepto && concepto !== 'MPN') return (
                <p className="mt-1 text-[10px] text-amber-700">
                  La pauta del fabricante se abre en las <b>MPN</b>. Como esta la declaraste
                  <b> {concepto}</b>, el mecánico va a ver la inspección general.
                </p>
              )
              return (
                <p className="mt-1 text-[10px] text-emerald-700">
                  El mecánico va a ver <b>los {pl.pasos} pasos de esta pauta</b> en su teléfono,
                  no la inspección general.
                  {pl.duracion_estimada_hrs
                    ? ` El fabricante estima ${pl.duracion_estimada_hrs} h de trabajo.` : ''}
                  {!concepto && ' (Se aplica al declarar el tipo de tarea como MPN.)'}
                </p>
              )
            })()}
          </div>
        )}

        {/* Días (multidía). [MIG477] Un trabajo de más de una semana se planifica
            de una vez: la semana siguiente se abre acá mismo, sin salir del modal
            ni volver a arrastrar la patente. */}
        <div>
          <div className="flex flex-wrap items-baseline gap-2">
            <label className="text-xs font-medium">Días (puede ser más de uno)</label>
            {!verSemana2 && (
              <button type="button" onClick={() => setVerSemana2(true)}
                      className="text-[11px] font-medium text-blue-600 underline">
                + agregar la semana siguiente
              </button>
            )}
          </div>
          <div className="mt-1 grid grid-cols-4 gap-1">
            {dias.map((d) => {
              const on = fechasSel.has(d.fecha)
              return (
                <button key={d.fecha} type="button" onClick={() => toggleDia(d.fecha)}
                        className={`rounded border px-1.5 py-1 text-[11px] capitalize transition-colors ${
                          on ? 'border-blue-500 bg-blue-500 text-white' : 'border-gray-200 bg-white text-gray-600 hover:bg-blue-50'
                        }`}>
                  {d.nombre.slice(0, 3)} {fmtFecha(d.fecha)}
                </button>
              )
            })}
          </div>

          {verSemana2 && (
            <>
              <p className="mt-2 text-[11px] font-medium text-gray-500">Semana siguiente</p>
              <div className="mt-1 grid grid-cols-4 gap-1">
                {diasSemana2.map((d) => {
                  const on = fechasSel.has(d.fecha)
                  return (
                    <button key={d.fecha} type="button" onClick={() => toggleDia(d.fecha)}
                            className={`rounded border px-1.5 py-1 text-[11px] capitalize transition-colors ${
                              on ? 'border-blue-500 bg-blue-500 text-white' : 'border-gray-200 bg-white text-gray-600 hover:bg-blue-50'
                            }`}>
                      {d.nombre_dia.slice(0, 3)} {fmtFecha(d.fecha)}
                    </button>
                  )
                })}
              </div>
              <p className="mt-1 text-[10px] text-gray-500">
                Las jornadas de la semana siguiente se crean en su propio plan. Es la misma OT: un
                folio, un checklist, un avance.
              </p>
            </>
          )}
        </div>

        {/* Mecánicos a cargo (hasta MAX_MECANICOS) */}
        <div>
          <label className="text-xs font-medium">Técnicos a cargo (hasta {MAX_MECANICOS})</label>
          <MecanicosPicker value={mecanicos} onChange={setMecanicos} opciones={tecnicos ?? []} />
        </div>

        <div>
          <label className="text-xs font-medium">Prioridad</label>
          <select value={prioridad} onChange={(e) => setPrioridad(e.target.value as PrioridadTaller)}
                  className="w-full rounded border px-2 py-1.5 text-sm">
            <option value="emergencia">Emergencia</option>
            <option value="alta">Alta</option>
            <option value="normal">Normal</option>
            <option value="baja">Baja</option>
          </select>
        </div>
      </div>
      <ModalFooter>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button disabled={enviando || fechasSel.size === 0} onClick={submit}>
          {enviando ? <Spinner className="h-4 w-4 mr-1" /> : null}
          Programar
        </Button>
      </ModalFooter>
    </Modal>
  )
}

/**
 * [MIG451] Elige personas, no nombres.
 *
 * Antes devolvía los nombres y la pantalla los juntaba con comas en un campo de
 * texto. Para repartir el bono hay que saber QUIÉN es cada uno, y un string con
 * «Yusdel Sarduy Joel Coo» adentro no lo dice. El orden importa: el primero que
 * se marca queda como titular de la jornada.
 */
function MecanicosPicker({ value, onChange, opciones }: {
  value: string[]
  onChange: (v: string[]) => void
  opciones: TallerTecnico[]
}) {
  const toggle = (id: string) => {
    if (value.includes(id)) onChange(value.filter((x) => x !== id))
    else if (value.length < MAX_MECANICOS) onChange([...value, id])
  }
  if (opciones.length === 0) {
    return <p className="mt-1 text-xs text-gray-400">No hay técnicos registrados para esta operación.</p>
  }
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {opciones.map((t) => {
        const on = value.includes(t.id)
        const bloqueado = !on && value.length >= MAX_MECANICOS
        const titular = on && value[0] === t.id
        return (
          <button key={t.id} type="button" onClick={() => toggle(t.id)} disabled={bloqueado}
                  title={t.especialidad}
                  className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                    on ? 'border-blue-500 bg-blue-500 text-white'
                       : bloqueado ? 'border-gray-100 bg-gray-50 text-gray-300 cursor-not-allowed'
                       : 'border-gray-200 bg-white text-gray-700 hover:bg-blue-50'
                  }`}>
            {t.nombre}
            {titular && <span className="ml-1 text-[9px] font-semibold text-blue-100">titular</span>}
            <span className={`ml-1 text-[9px] ${on ? 'text-blue-100' : 'text-gray-400'}`}>{t.especialidad}</span>
          </button>
        )
      })}
    </div>
  )
}

const ESPECIALIDADES = ['MECANICO', 'SOLDADURA', 'TRASLADOS', 'ELECTRICO', 'HIDRAULICA', 'OTRO'] as const

// Diálogo: gestionar técnicos del taller (agregar / quitar).
function GestionarTecnicosDialog({ operacionInicial, onClose }: {
  operacionInicial: string | null
  onClose: () => void
}) {
  const toast = useToast()
  const [verOperacion, setVerOperacion] = useState(operacionInicial ?? '')
  const { data: tecnicos, isLoading } = useTallerTecnicos(verOperacion || null)
  const crear = useCrearTecnico()
  const desactivar = useDesactivarTecnico()

  const [nombre, setNombre] = useState('')
  const [especialidad, setEspecialidad] = useState<string>('MECANICO')
  const [operacion, setOperacion] = useState(operacionInicial ?? 'Coquimbo')

  const agregar = () => {
    if (!nombre.trim()) { toast.error('Indica el nombre del técnico'); return }
    crear.mutate({ nombre, especialidad, operacion: operacion || null }, {
      onSuccess: () => { toast.success('Técnico agregado'); setNombre('') },
      onError: (e) => toast.error((e as Error).message),
    })
  }

  return (
    <Modal open onClose={onClose} title="Técnicos del taller" className="sm:max-w-lg">
      <div className="space-y-4">
        {/* Agregar */}
        <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 space-y-2">
          <div className="text-xs font-semibold text-gray-700">Agregar técnico</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Input value={nombre} onChange={(e) => setNombre(e.target.value)}
                   placeholder="Nombre y apellido"
                   onKeyDown={(e) => { if (e.key === 'Enter') agregar() }} />
            <select value={especialidad} onChange={(e) => setEspecialidad(e.target.value)}
                    className="rounded border border-gray-300 px-2 py-1.5 text-sm">
              {ESPECIALIDADES.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
            <select value={operacion} onChange={(e) => setOperacion(e.target.value)}
                    className="rounded border border-gray-300 px-2 py-1.5 text-sm">
              <option value="Coquimbo">Coquimbo</option>
              <option value="Calama">Calama</option>
              <option value="">Sin operación</option>
            </select>
            <Button size="sm" onClick={agregar} disabled={crear.isPending || !nombre.trim()}>
              <Plus className="h-4 w-4 mr-1" /> Agregar
            </Button>
          </div>
        </div>

        {/* Filtro de lista */}
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-gray-700">Técnicos registrados</span>
          <select value={verOperacion} onChange={(e) => setVerOperacion(e.target.value)}
                  className="h-7 rounded border border-gray-300 px-2 text-xs">
            <option value="">Todas las operaciones</option>
            <option value="Coquimbo">Coquimbo</option>
            <option value="Calama">Calama</option>
          </select>
        </div>

        {/* Lista */}
        <div className="max-h-72 overflow-auto rounded-lg border border-gray-200 divide-y">
          {isLoading ? (
            <div className="flex justify-center py-6"><Spinner className="h-5 w-5" /></div>
          ) : (tecnicos ?? []).length === 0 ? (
            <p className="py-6 text-center text-xs text-gray-400">Sin técnicos para esta operación.</p>
          ) : (
            (tecnicos ?? []).map((t) => (
              <div key={t.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="font-medium text-gray-800">{t.nombre}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">{t.especialidad}</span>
                {t.operacion && <span className="text-[10px] text-gray-400">{t.operacion}</span>}
                <button
                  onClick={() => desactivar.mutate(t.id, {
                    onSuccess: () => toast.success('Técnico quitado'),
                    onError: (e) => toast.error((e as Error).message),
                  })}
                  disabled={desactivar.isPending}
                  className="ml-auto text-[11px] inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-red-600 hover:bg-red-50 disabled:opacity-50"
                  title="Quitar técnico">
                  <Trash2 className="h-3.5 w-3.5" /> Quitar
                </button>
              </div>
            ))
          )}
        </div>
      </div>
      <ModalFooter>
        <Button variant="outline" onClick={onClose}>Cerrar</Button>
      </ModalFooter>
    </Modal>
  )
}

// [MIG607] Diálogo: registrar el camión externo. Si la patente ya vino antes,
// se reutiliza su ficha (y su historial). Después se abre el mismo diálogo de
// programación que la flota.
function EquipoExternoDialog({ operacionInicial, onClose, onRegistrado }: {
  operacionInicial: 'Coquimbo' | 'Calama'
  onClose: () => void
  onRegistrado: (r: { activo_id: string; patente: string; nombre: string; nuevo: boolean }) => void
}) {
  const toast = useToast()
  const [patente, setPatente] = useState('')
  const [cliente, setCliente] = useState('')
  const [descripcion, setDescripcion] = useState('')
  const [tipoEquipo, setTipoEquipo] = useState<TipoEquipoExterno>('generico')
  const [operacion, setOperacion] = useState<'Coquimbo' | 'Calama'>(operacionInicial)
  const [enviando, setEnviando] = useState(false)

  const valido = patente.replace(/[^A-Za-z0-9]/g, '').length >= 4 && cliente.trim().length >= 2

  const submit = async () => {
    setEnviando(true)
    try {
      const r = await registrarEquipoExterno({
        patente, cliente: cliente.trim(), descripcion: descripcion.trim() || null, tipoEquipo, operacion,
      })
      toast.success(r.nuevo
        ? `Camión externo ${r.patente} registrado`
        : `${r.patente} ya había venido: se usa su misma ficha`)
      onRegistrado(r)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Camión externo">
      <div className="space-y-3">
        <p className="text-xs text-gray-600">
          Camión de un cliente, fuera de la flota Pillado. Lleva OT con checklist y tareas igual
          que la flota, pero no cuenta en disponibilidad ni en los indicadores.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs font-medium">Patente <span className="text-red-500">*</span></label>
            <Input value={patente} onChange={(e) => setPatente(e.target.value.toUpperCase())}
                   placeholder="ABCD-12" maxLength={12} />
          </div>
          <div>
            <label className="text-xs font-medium">Operación</label>
            <select value={operacion} onChange={(e) => setOperacion(e.target.value as 'Coquimbo' | 'Calama')}
                    className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm">
              <option value="Coquimbo">Coquimbo</option>
              <option value="Calama">Calama</option>
            </select>
          </div>
        </div>
        <div>
          <label className="text-xs font-medium">Cliente / dueño <span className="text-red-500">*</span></label>
          <Input value={cliente} onChange={(e) => setCliente(e.target.value)}
                 placeholder="Ej. ACME — TPC Terminal Puerto Coquimbo" maxLength={120} />
        </div>
        <div>
          <label className="text-xs font-medium">Tipo de equipo</label>
          <select value={tipoEquipo} onChange={(e) => setTipoEquipo(e.target.value as TipoEquipoExterno)}
                  className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm">
            {(Object.keys(TIPO_EQUIPO_EXTERNO_LABEL) as TipoEquipoExterno[]).map((t) => (
              <option key={t} value={t}>{TIPO_EQUIPO_EXTERNO_LABEL[t]}</option>
            ))}
          </select>
          <p className="mt-0.5 text-[10px] text-gray-500">Define los ítems del checklist de inspección.</p>
        </div>
        <div>
          <label className="text-xs font-medium">Descripción del equipo</label>
          <Input value={descripcion} onChange={(e) => setDescripcion(e.target.value)}
                 placeholder="Ej. Camión de meter Mercedes Atego" maxLength={80} />
        </div>
      </div>
      <ModalFooter>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button disabled={enviando || !valido} onClick={submit}>
          {enviando ? <Spinner className="h-4 w-4 mr-1" /> : null}
          Seguir: programar la OT
        </Button>
      </ModalFooter>
    </Modal>
  )
}

// Diálogo: programar una tarea sin equipo de flota (terreno / externo / soldadura).
function TareaLibreDialog({ dias, tecnicos, operacionInicial, enviando, onClose, onSubmit, onUsarExterno }: {
  onUsarExterno: () => void
  dias: { fecha: string; nombre_dia: string }[]
  tecnicos: TallerTecnico[]
  operacionInicial: string | null
  enviando: boolean
  onClose: () => void
  onSubmit: (payload: {
    fecha: string
    categoria: CategoriaTareaTaller
    titulo: string
    descripcion?: string | null
    equipoExterno?: string | null
    operacion?: string | null
    tecnicoId?: string | null
    cuadrilla?: string | null
    horas?: number | null
    /** [MIG624] Toda la cuadrilla; el primero es el titular. */
    tecnicoIds?: string[]
  }) => void
}) {
  const [categoria, setCategoria] = useState<CategoriaTareaTaller>(CATEGORIAS_TAREA_LIBRE[0])
  const [titulo, setTitulo] = useState('')
  const [equipoExterno, setEquipoExterno] = useState('')
  const [descripcion, setDescripcion] = useState('')
  const [operacion, setOperacion] = useState(operacionInicial ?? '')
  const [fecha, setFecha] = useState(dias[0]?.fecha ?? '')
  const [mecanicos, setMecanicos] = useState<string[]>([])
  const [horas, setHoras] = useState('')

  const nombresMecanicos = mecanicos
    .map((id) => tecnicos.find((t) => t.id === id)?.nombre)
    .filter(Boolean) as string[]

  return (
    <Modal open onClose={onClose} title="Programar tarea">
      <div className="space-y-3">
        <div>
          <label className="text-xs font-medium">Tipo de trabajo</label>
          <select value={categoria} onChange={(e) => setCategoria(e.target.value as CategoriaTareaTaller)}
                  className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm">
            {CATEGORIAS_TAREA_LIBRE.map((c) => (
              <option key={c} value={c}>{CATEGORIA_TAREA_LABEL[c]}</option>
            ))}
          </select>
        </div>
        {/* [MIG608] Toda tarea programada crea su OT (se libera y la ve el jefe). */}
        {categoria === 'equipo_externo' && (
          <div className="rounded-lg border border-teal-200 bg-teal-50 p-2.5 text-xs text-teal-900">
            ¿Es un camión de un cliente que necesita checklist y tareas, como la flota?{' '}
            <button type="button" onClick={onUsarExterno} className="font-semibold underline">
              Prográmalo como Camión externo
            </button>
            {' '}para registrar el camión con sus datos. Si no, al programarla igual se le crea su
            OT, pero con el checklist vacío: el jefe de taller le agrega las tareas.
          </div>
        )}
        <div>
          <label className="text-xs font-medium">Título <span className="text-red-500">*</span></label>
          <Input value={titulo} onChange={(e) => setTitulo(e.target.value)}
                 placeholder="Ej. Soldadura de estanque, asistencia generador faena X" />
        </div>
        <div>
          <label className="text-xs font-medium">Equipo / cliente / lugar</label>
          <Input value={equipoExterno} onChange={(e) => setEquipoExterno(e.target.value)}
                 placeholder="Ej. Generador Cliente ACME — Faena La Negra" />
        </div>
        <div>
          <label className="text-xs font-medium">Descripción</label>
          <textarea value={descripcion} onChange={(e) => setDescripcion(e.target.value)}
                    className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm min-h-[60px]"
                    placeholder="Detalle del trabajo" maxLength={800} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs font-medium">Día</label>
            <select value={fecha} onChange={(e) => setFecha(e.target.value)}
                    className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm">
              {dias.map((d) => (
                <option key={d.fecha} value={d.fecha}>{d.nombre_dia} · {fmtFecha(d.fecha)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium">Operación / zona</label>
            <select value={operacion} onChange={(e) => setOperacion(e.target.value)}
                    className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm">
              <option value="">— Sin asignar —</option>
              <option value="Coquimbo">Coquimbo</option>
              <option value="Calama">Calama</option>
              {operacion && !['', 'Coquimbo', 'Calama'].includes(operacion) && (
                <option value={operacion}>{operacion}</option>
              )}
            </select>
          </div>
        </div>
        <div>
          <label className="text-xs font-medium">Técnicos a cargo (hasta {MAX_MECANICOS})</label>
          <MecanicosPicker value={mecanicos} onChange={setMecanicos} opciones={tecnicos} />
        </div>
        <div className="w-1/2 pr-1">
          <label className="text-xs font-medium">Horas estimadas</label>
          <Input type="number" min="0" value={horas} onChange={(e) => setHoras(e.target.value)} placeholder="opcional" />
        </div>
      </div>
      <ModalFooter>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button disabled={enviando || !titulo.trim() || !fecha}
                onClick={() => onSubmit({
                  fecha,
                  categoria,
                  titulo: titulo.trim(),
                  descripcion: descripcion.trim() || null,
                  equipoExterno: equipoExterno.trim() || null,
                  operacion: operacion || null,
                  tecnicoId: mecanicos[0] ?? null,
                  cuadrilla: nombresMecanicos.length ? nombresMecanicos.join(', ') : null,
                  tecnicoIds: mecanicos,
                  horas: horas ? Number(horas) : null,
                })}>
          {enviando ? <Spinner className="h-4 w-4 mr-1" /> : null}
          Programar
        </Button>
      </ModalFooter>
    </Modal>
  )
}

function DiaColumna({ fecha, nombre, jornadas, onAsignar, onDetalle, onQuitar, onSacarOt, onDias, onIniciar, onPausar, onFinalizar, onLiberar }: {
  fecha: string
  nombre: string
  jornadas: TallerPlanOTFull[]
  onAsignar: (j: TallerPlanOTFull) => void
  onDetalle: (j: TallerPlanOTFull) => void
  onQuitar: (j: TallerPlanOTFull) => void
  /** [MIG488] La OT completa, con todas sus jornadas. */
  onSacarOt: (j: TallerPlanOTFull) => void
  onDias: (j: TallerPlanOTFull) => void
  onIniciar: (j: TallerPlanOTFull) => void
  onPausar: (j: TallerPlanOTFull) => void
  onFinalizar: (j: TallerPlanOTFull) => void
  onLiberar: (j: TallerPlanOTFull) => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `dia:${fecha}` })

  // isoToday() y no toISOString(): este último pasa a UTC, así que desde las
  // nueve de la noche en Chile «hoy» se corría al día siguiente y la columna
  // marcada era la equivocada.
  const hoy = isoToday()
  const esHoy = fecha === hoy
  const esPasado = fecha < hoy
  const d = new Date(fecha + 'T12:00:00')
  const dow = d.getDay()
  const finDeSemana = dow === 0 || dow === 6

  // El nombre sale de la fecha y no de nombre_dia: en la base están sin tilde
  // («Miercoles», «Sabado») y en una cabecera grande se nota.
  const diaTexto = d.toLocaleDateString('es-CL', { weekday: 'long' }) || nombre

  const nOts = jornadas.length
  const horas = jornadas.reduce((a, j) => a + (j.horas_planificadas ?? 0), 0)

  const marco =
    isOver ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-300'
    : esHoy ? 'border-blue-400 bg-white'
    : finDeSemana ? 'border-gray-200 bg-gray-50/70'
    : 'border-gray-200 bg-white'

  const cabecera =
    isOver ? 'border-blue-200 bg-blue-100'
    : esHoy ? 'border-blue-200 bg-blue-50'
    : finDeSemana ? 'border-gray-200 bg-gray-100'
    : 'border-gray-200 bg-gray-50'

  return (
    <div
      ref={setNodeRef}
      data-hoy={esHoy ? 'si' : undefined}
      className={`flex min-w-[190px] flex-1 snap-start flex-col overflow-hidden rounded-xl border transition-colors ${marco} ${
        esPasado && !esHoy ? 'opacity-80' : ''}`}
    >
      {/* La cabecera se queda pegada: con la columna llena de OTs, al bajar ya
          no se sabía en qué día se estaba mirando. */}
      <div className={`sticky top-0 z-10 border-b px-2.5 py-1.5 ${cabecera}`}>
        <div className="flex items-center gap-1.5">
          <span className={`truncate text-sm font-bold capitalize ${esHoy ? 'text-blue-900' : 'text-gray-800'}`}>
            {diaTexto}
          </span>
          <span className="shrink-0 text-[11px] text-gray-500">{fmtFecha(fecha)}</span>
          {esHoy && (
            <span className="ml-auto shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-white">
              HOY
            </span>
          )}
        </div>
        {/* Cuánto tiene el día encima: es lo que decide dónde cae la próxima. */}
        <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-gray-500">
          {nOts === 0 ? (
            <span>libre</span>
          ) : (
            <>
              <span className="font-medium tabular-nums text-gray-700">{nOts}</span>
              <span>OT{nOts === 1 ? '' : 's'}</span>
              {horas > 0 && <span className="tabular-nums">· {Math.round(horas * 10) / 10} h</span>}
            </>
          )}
        </div>
      </div>

      <div className="flex min-h-[240px] flex-1 flex-col gap-1.5 p-2">
        {nOts === 0 ? (
          /* El vacío tiene que invitar a soltar. Antes decía «Sin OTs» en gris
             chico y no se leía como una zona donde se puede dejar algo. */
          <div className={`flex flex-1 items-center justify-center rounded-lg border-2 border-dashed px-2 text-center text-[10px] leading-tight transition-colors ${
            isOver ? 'border-blue-400 bg-blue-50 font-medium text-blue-700' : 'border-gray-200 text-gray-400'}`}>
            {isOver ? 'Suelta aquí' : 'Arrastra una patente'}
          </div>
        ) : (
          jornadas.map((j) => (
            <JornadaCard key={j.plan_ot_id} jornada={j}
                         onAsignar={onAsignar} onDetalle={onDetalle} onQuitar={onQuitar}
                         onSacarOt={onSacarOt} onDias={onDias}
                         onIniciar={onIniciar} onPausar={onPausar} onFinalizar={onFinalizar}
                         onLiberar={onLiberar} />
          ))
        )}
      </div>
    </div>
  )
}


function JornadaCard({ jornada, onAsignar, onDetalle, onQuitar, onSacarOt, onDias, onIniciar, onPausar, onFinalizar, onLiberar }: {
  jornada: TallerPlanOTFull
  onAsignar: (j: TallerPlanOTFull) => void
  onDetalle: (j: TallerPlanOTFull) => void
  onQuitar: (j: TallerPlanOTFull) => void
  /** [MIG488] La OT completa, con todas sus jornadas. */
  onSacarOt: (j: TallerPlanOTFull) => void
  onDias: (j: TallerPlanOTFull) => void
  onIniciar: (j: TallerPlanOTFull) => void
  onPausar: (j: TallerPlanOTFull) => void
  onFinalizar: (j: TallerPlanOTFull) => void
  onLiberar: (j: TallerPlanOTFull) => void
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `jornada:${jornada.plan_ot_id}`,
    disabled: jornada.jornada_estado === 'en_ejecucion' || jornada.jornada_estado === 'finalizada',
  })
  const style = transform
    ? { transform: `translate3d(${transform.x}px,${transform.y}px,0)`, opacity: isDragging ? 0.5 : 1 }
    : undefined

  const enEjec = jornada.ejecucion_activa_estado === 'en_ejecucion'
  const pausada = jornada.ejecucion_activa_estado === 'pausada'
  const finalizada = jornada.jornada_estado === 'finalizada'
  const libre = jornada.es_tarea_libre

  return (
    <div ref={setNodeRef} style={style}
         className={`rounded border p-2 shadow-sm bg-white text-[11px] ${
           finalizada ? 'opacity-60 border-green-200' :
           enEjec ? 'border-amber-400 ring-1 ring-amber-200' :
           'hover:border-blue-300'
         }`}>
      <div {...listeners} {...attributes} className="cursor-grab active:cursor-grabbing">
        <div className="flex items-center gap-1">
          {libre ? (
            <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold border ${colorCategoria(jornada.categoria)}`}>
              {jornada.categoria ? (CATEGORIA_CORTA[jornada.categoria] ?? 'TAREA') : 'TAREA'}
            </span>
          ) : (
            <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${colorTipo(jornada.ot_tipo)}`}>
              {(jornada.ot_tipo ?? 'OT').toUpperCase().slice(0, 4)}
            </span>
          )}
          {jornada.secuencia_jornada > 1 && (
            <span className="text-[9px] px-1 py-0.5 rounded bg-purple-100 text-purple-700 font-bold">
              J{jornada.secuencia_jornada}
            </span>
          )}
          {!libre && !jornada.preparacion_ok_at && !finalizada && (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold"
                  title="El mecánico NO la ve en su teléfono hasta liberarla a ejecución">
              sin liberar
            </span>
          )}
          {jornada.horas_planificadas && (
            <span className="text-[9px] text-gray-500 ml-auto">{jornada.horas_planificadas}h</span>
          )}
        </div>
        {libre ? (
          <>
            <div className="font-semibold mt-0.5 line-clamp-2">{jornada.titulo}</div>
            {jornada.equipo_externo && (
              <div className="text-[10px] text-teal-700 mt-0.5 line-clamp-1">🔧 {jornada.equipo_externo}</div>
            )}
            {jornada.tarea_descripcion && (
              <div className="text-[10px] text-gray-500 mt-0.5 line-clamp-2">{jornada.tarea_descripcion}</div>
            )}
          </>
        ) : (
          <>
            <div className="font-mono font-bold mt-0.5">{jornada.ot_folio}</div>
            {/* [MIG608] La OT de una tarea programada: lo que importa es la tarea. */}
            {jornada.categoria && (
              <>
                <div className="font-semibold mt-0.5 line-clamp-2">
                  <span className={`mr-1 text-[9px] px-1 py-0.5 rounded font-bold border ${colorCategoria(jornada.categoria)}`}>
                    {CATEGORIA_CORTA[jornada.categoria] ?? 'TAREA'}
                  </span>
                  {jornada.titulo}
                </div>
                {jornada.equipo_externo && (
                  <div className="text-[10px] text-teal-700 mt-0.5 line-clamp-1">🔧 {jornada.equipo_externo}</div>
                )}
              </>
            )}
            {jornada.activo_codigo && !jornada.activo_codigo.startsWith('EXT-SERV-') && (
              <div className="text-[10px] text-gray-600">
                {jornada.activo_codigo} {jornada.activo_patente && `· ${jornada.activo_patente}`}
              </div>
            )}
            {jornada.pm_nombre && (
              <div className="text-[10px] text-blue-700 mt-0.5 line-clamp-1">{jornada.pm_nombre}</div>
            )}
          </>
        )}
        <div className="flex items-center gap-1 mt-1">
          <User className="h-3 w-3 text-gray-400" />
          <span className="text-[10px] text-gray-600 truncate">
            {jornada.cuadrilla ?? jornada.responsable ?? 'Sin asignar'}
          </span>
        </div>
        {/* [MIG624] Un reloj por mecánico: quién está trabajando y quién en pausa. */}
        {(jornada.relojes?.length ?? 0) > 0 && !finalizada && (
          <div className="mt-0.5 flex flex-wrap gap-0.5">
            {jornada.relojes!.map((r) => (
              <span key={r.ejecucion_id}
                    title={r.estado === 'en_ejecucion' ? 'Trabajando' : 'En pausa'}
                    className={`rounded px-1 py-0.5 text-[9px] font-medium ${
                      r.estado === 'en_ejecucion' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-500'}`}>
                {r.estado === 'en_ejecucion' ? '▶' : '⏸'} {r.tecnico.split(' ')[0]}
              </span>
            ))}
          </div>
        )}
        {jornada.avance_objetivo_pct && (
          <div className="text-[9px] text-gray-500 mt-0.5">Meta {jornada.avance_objetivo_pct}%</div>
        )}
        {(jornada.checklist_total ?? 0) > 0 && (() => {
          const hechos = jornada.checklist_completados ?? 0
          const total  = jornada.checklist_total ?? 0
          const pct    = total > 0 ? Math.round((hechos / total) * 100) : 0
          // Liberada y sin un solo ítem marcado es la señal que hay que ver de
          // lejos: el mecánico la tiene en el teléfono y no la ha empezado.
          const sinEmpezar = Boolean(jornada.preparacion_ok_at) && hechos === 0 && !finalizada
          const barra = pct >= 90 ? 'bg-green-500'
                      : pct >= 40 ? 'bg-amber-500'
                      : sinEmpezar ? 'bg-red-400' : 'bg-gray-300'
          return (
            <div className="mt-1">
              <div className="flex items-center gap-1 text-[9px] text-gray-600">
                <ListChecks className="h-3 w-3" />
                <span className="font-semibold tabular-nums">{hechos}/{total}</span>
                <span>ítems</span>
                <span className="ml-auto font-bold tabular-nums">{pct}%</span>
              </div>
              <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
                <div className={`h-full ${barra}`} style={{ width: `${Math.max(pct, 2)}%` }} />
              </div>
              {sinEmpezar && (
                <div className="mt-0.5 text-[9px] font-semibold text-red-600">
                  liberada · sin iniciar
                </div>
              )}
              {(jornada.tiempo_estimado_total_min ?? 0) > 0 && (
                <div className="text-[9px] text-gray-400">
                  {Math.round(jornada.tiempo_estimado_total_min ?? 0)} min estimados
                </div>
              )}
            </div>
          )
        })()}
      </div>

      {/* Acciones.
          `flex-wrap`: la tarjeta vive en una columna angosta y con OT liberada
          llega a tener siete botones. Sin envolver, los últimos —entre ellos el
          basurero— se salían de la tarjeta y no se veían. */}
      <div className="flex flex-wrap gap-1 mt-1.5">
        {libre ? (
          /* Tarea libre: asignar técnicos + quitar (sin ejecución de OT) */
          <>
            <button onClick={() => onAsignar(jornada)} title="Técnicos a cargo"
                    className="text-[9px] px-1.5 py-0.5 rounded bg-gray-100 hover:bg-gray-200 flex items-center gap-1">
              <User className="h-3 w-3" />
            </button>
            <button onClick={() => onQuitar(jornada)} title="Quitar del plan"
                    className="text-[9px] px-1.5 py-0.5 rounded bg-red-50 hover:bg-red-100 text-red-600 ml-auto">
              <Trash2 className="h-3 w-3" />
            </button>
          </>
        ) : (
        <>
        <button onClick={() => onDetalle(jornada)} title="Ver / editar OT"
                className="text-[9px] px-1.5 py-0.5 rounded bg-blue-100 hover:bg-blue-200 text-blue-700 flex items-center gap-1">
          <Pencil className="h-3 w-3" />
        </button>
        {!finalizada && (
          <>
            <button onClick={() => onAsignar(jornada)} title="Mecánicos"
                    className="text-[9px] px-1.5 py-0.5 rounded bg-gray-100 hover:bg-gray-200 flex items-center gap-1">
              <User className="h-3 w-3" />
            </button>
            {!jornada.preparacion_ok_at && (
              <button onClick={() => onLiberar(jornada)} title="Liberar a ejecución: el mecánico la ve en su teléfono"
                      className="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-800 flex items-center gap-1 font-semibold">
                <Unlock className="h-3 w-3" /> Liberar
              </button>
            )}
            {!enEjec && !pausada && (
              <button onClick={() => onIniciar(jornada)} title="Iniciar"
                      className="text-[9px] px-1.5 py-0.5 rounded bg-green-100 hover:bg-green-200 text-green-700">
                <Play className="h-3 w-3" />
              </button>
            )}
            {enEjec && (
              <>
                <button onClick={() => onPausar(jornada)} title="Pausar"
                        className="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-700">
                  <Pause className="h-3 w-3" />
                </button>
                <button onClick={() => onFinalizar(jornada)} title="Finalizar"
                        className="text-[9px] px-1.5 py-0.5 rounded bg-green-100 hover:bg-green-200 text-green-700">
                  <CheckCircle2 className="h-3 w-3" />
                </button>
              </>
            )}
            {pausada && (
              <button onClick={() => onFinalizar(jornada)} title="Finalizar"
                      className="text-[9px] px-1.5 py-0.5 rounded bg-green-100 hover:bg-green-200 text-green-700">
                <CheckCircle2 className="h-3 w-3" />
              </button>
            )}
            {/* El mismo equipo, más de un día. Arrastrar la tarjeta la MUEVE;
                esto la estira. */}
            {jornada.ot_id && (
              <button onClick={() => onDias(jornada)} title="Días de esta OT (el mismo equipo, varios días)"
                      className="text-[9px] px-1.5 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-700">
                <Calendar className="h-3 w-3" />
              </button>
            )}
          </>
        )}
        {finalizada && (
          <div className="text-[9px] text-green-700 flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3" /> {jornada.ultima_ejecucion_avance ?? 100}% completada
          </div>
        )}
        {/* Quitar del plan vive FUERA del bloque de arriba a propósito: estaba
            dentro de {!finalizada}, así que en una jornada finalizada la
            tarjeta se quedaba sin botón y no había forma de saber por qué.
            Ahora siempre está; si no se puede, lo explica. */}
        <button onClick={() => onQuitar(jornada)}
                disabled={finalizada}
                title={finalizada
                  ? 'Esta jornada ya se finalizó: es parte del historial del plan y no se saca'
                  : enEjec
                    ? 'Quitar este día del plan — hay que detener el trabajo primero'
                    : 'Quitar este día del plan'}
                className={`text-[9px] px-1.5 py-0.5 rounded ml-auto ${
                  finalizada ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                             : 'bg-red-50 hover:bg-red-100 text-red-600'}`}>
          <Trash2 className="h-3 w-3" />
        </button>
        {/* [MIG488] La OT entera. El botón de al lado saca ESTE día; una OT
            multidía tiene una tarjeta por día, y sacarlas de a una dejaba el
            equipo en el tablero — se leía como que no se podía sacar. */}
        {jornada.ot_id && !finalizada && (
          <button onClick={() => onSacarOt(jornada)}
                  title="Sacar la OT completa del plan (todas sus jornadas)"
                  className="text-[9px] px-1.5 py-0.5 rounded bg-red-100 hover:bg-red-200 text-red-700 font-semibold">
            <XCircle className="h-3 w-3" />
          </button>
        )}
        </>
        )}
      </div>
    </div>
  )
}

function AsignarResponsableModal({ jornada, planId, onClose }: {
  jornada: TallerPlanOTFull
  planId: string
  onClose: () => void
}) {
  const toast = useToast()
  const setCuadrilla = useSetCuadrillaTaller(planId)
  const { data: tecnicos } = useTallerTecnicos(jornada.operacion)

  // [MIG451] La cuadrilla que ya está guardada, por persona. Antes se
  // reconstruía partiendo el texto por comas, que fallaba con «Yusdel Sarduy
  // Joel Coo» —dos personas, una sola coma ausente—.
  const { data: guardada } = useQuery({
    queryKey: ['cuadrilla-jornada', jornada.plan_ot_id],
    queryFn: () => getCuadrillaJornada(jornada.plan_ot_id),
  })
  const [mecanicos, setMecanicos] = useState<string[]>([])
  const [tocado, setTocado] = useState(false)
  useEffect(() => {
    if (tocado || !guardada) return
    setMecanicos(guardada.map((g) => g.tecnico_id).slice(0, MAX_MECANICOS))
  }, [guardada, tocado])
  const [motivo, setMotivo] = useState('')

  const confirmado = jornada.plan_estado !== 'borrador'
  const idsGuardados = (guardada ?? []).map((g) => g.tecnico_id).join('|')
  const cuadrillaCambia = mecanicos.join('|') !== idsGuardados
  const requiereMotivo = confirmado && cuadrillaCambia

  return (
    <Modal open={true} onClose={onClose} title={`Técnicos a cargo · ${jornada.titulo ?? jornada.ot_folio ?? 'Tarea'}`}>
      <div className="space-y-3">
        <div>
          <label className="text-xs font-medium">Técnicos a cargo (hasta {MAX_MECANICOS})</label>
          <MecanicosPicker value={mecanicos}
                           onChange={(v) => { setTocado(true); setMecanicos(v) }}
                           opciones={tecnicos ?? []} />
          <p className="mt-1 text-[11px] text-gray-500">
            El primero que marques queda como titular. Esta lista es la que reparte el bono,
            y se congela cuando la OT queda ejecutada.
          </p>
        </div>
        {requiereMotivo && (
          <div>
            <label className="text-xs font-medium text-amber-800">
              Motivo del cambio <span className="text-red-500">*</span>
            </label>
            <Input value={motivo} onChange={(e) => setMotivo(e.target.value)}
                   placeholder="El plan está confirmado: por qué cambian los mecánicos" />
          </div>
        )}
      </div>
      <ModalFooter>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button disabled={setCuadrilla.isPending || (requiereMotivo && !motivo.trim())}
                onClick={() => setCuadrilla.mutate({
                  planOtId: jornada.plan_ot_id,
                  tecnicoIds: mecanicos,
                  motivo: motivo.trim() || null,
                }, {
                  onSuccess: (r) => {
                    toast.success(r?.personas
                      ? `Cuadrilla guardada: ${r.cuadrilla}`
                      : 'Jornada sin mecánicos asignados')
                    onClose()
                  },
                  onError: (err) => toast.error((err as Error).message),
                })}>
          {setCuadrilla.isPending ? <Spinner className="h-4 w-4 mr-1" /> : null}
          Guardar
        </Button>
      </ModalFooter>
    </Modal>
  )
}

// ── Detalle / edición de la OT (jefe de taller) ─────────────────────────────
function prettyBloque(b: string): string {
  const sinPrefijo = b.replace(/^b[0-9]*_?/i, '').replace(/_/g, ' ').trim()
  const txt = sinPrefijo || b
  return txt.charAt(0).toUpperCase() + txt.slice(1)
}

function JornadaDetalleModal({ jornada, planId, onClose }: {
  jornada: TallerPlanOTFull
  planId: string
  onClose: () => void
}) {
  const toast = useToast()
  const { data: tecnicos } = useTallerTecnicos(jornada.operacion)
  const editar = useEditarJornadaTaller(planId)
  const { data: checklist, isLoading: loadCl } = useChecklistV3Taller(jornada.ot_id)
  const agregar = useV3AgregarItemTaller(planId, jornada.ot_id)

  // [MIG471] La cuadrilla guardada se lee POR PERSONA. Antes se partía el texto
  // por comas y se le pasaba al selector, que desde MIG451 trabaja con ids: no
  // calzaba nada, así que abría vacío y al guardar escribía ids en el texto.
  const { data: cuadrillaGuardada } = useQuery({
    queryKey: ['cuadrilla-jornada', jornada.plan_ot_id],
    queryFn: () => getCuadrillaJornada(jornada.plan_ot_id),
  })
  const [mecanicos, setMecanicos] = useState<string[]>([])
  const [mecTocado, setMecTocado] = useState(false)
  useEffect(() => {
    if (mecTocado || !cuadrillaGuardada) return
    setMecanicos(cuadrillaGuardada.map((g) => g.tecnico_id).slice(0, MAX_MECANICOS))
  }, [cuadrillaGuardada, mecTocado])
  // Responsable = técnico del catálogo de taller (mismo selector que el
  // planificador, MIG194). Si la jornada aún no guarda tecnico_id, se muestra
  // el primero de la cuadrilla que calce con el catálogo (planes antiguos).
  const tecnicoDefault = useMemo(() => {
    if (jornada.tecnico_id) return jornada.tecnico_id
    const primero = (jornada.cuadrilla ?? '').split(',')[0]?.trim().toLowerCase()
    if (!primero) return ''
    return (tecnicos ?? []).find((t) => t.nombre.trim().toLowerCase() === primero)?.id ?? ''
  }, [jornada.tecnico_id, jornada.cuadrilla, tecnicos])
  const [tecnicoSel, setTecnicoSel] = useState<string | null>(null) // null = sin tocar
  const tecnicoId = tecnicoSel ?? tecnicoDefault
  const tecnicoCambia = tecnicoSel !== null && tecnicoSel !== (jornada.tecnico_id ?? '')
  const [horas, setHoras] = useState<string>(jornada.horas_planificadas != null ? String(jornada.horas_planificadas) : '')
  const [meta, setMeta] = useState<string>(jornada.avance_objetivo_pct != null ? String(jornada.avance_objetivo_pct) : '')
  const [obs, setObs] = useState<string>(jornada.observaciones ?? '')
  const [nuevaTarea, setNuevaTarea] = useState('')
  const [nuevoTiempo, setNuevoTiempo] = useState('')
  const [motivo, setMotivo] = useState('')

  // Control de cambios: si el plan está confirmado y cambia el personal, exigir motivo.
  const confirmado = jornada.plan_estado !== 'borrador'
  const idsGuardadosJornada = (cuadrillaGuardada ?? []).map((g) => g.tecnico_id).join('|')
  const personalCambia =
    tecnicoCambia ||
    (mecanicos.join('|') !== idsGuardadosJornada)
  const requiereMotivo = confirmado && personalCambia

  function guardarCabecera() {
    if (requiereMotivo && !motivo.trim()) {
      toast.error('El plan está confirmado: indica el motivo del cambio de personal.')
      return
    }
    editar.mutate({
      planOtId: jornada.plan_ot_id,
      // Solo se envía si el usuario lo cambió (la RPC exige motivo con plan confirmado)
      tecnicoId: tecnicoCambia ? (tecnicoId || null) : null,
      // [MIG471] La cuadrilla ya NO viaja como texto acá: la escribe el RPC de
      // personas, que además re-deriva el texto para que los dos digan lo mismo.
      horasPlanificadas: horas ? Number(horas) : null,
      avanceObjetivo: meta ? Number(meta) : null,
      observaciones: obs.trim() || null,
      motivo: motivo.trim() || null,
    }, {
      onSuccess: async () => {
        try {
          if (mecanicos.join('|') !== idsGuardadosJornada) {
            await rpcSetCuadrilla(jornada.plan_ot_id, mecanicos, motivo.trim() || null)
          }
          toast.success('Jornada actualizada')
          onClose()
        } catch (e) {
          toast.error(`La jornada se guardó, pero la cuadrilla no: ${(e as Error).message}`)
        }
      },
      onError: (err) => toast.error((err as Error).message),
    })
  }

  function agregarTarea() {
    if (!nuevaTarea.trim()) return
    agregar.mutate({
      otId: jornada.ot_id ?? '', descripcion: nuevaTarea.trim(),
      tiempoMin: nuevoTiempo ? Number(nuevoTiempo) : null,
    }, {
      onSuccess: () => { setNuevaTarea(''); setNuevoTiempo('') },
      onError: (err) => toast.error((err as Error).message),
    })
  }

  const items = checklist ?? []
  const activos = items.filter((i) => !i.excluido)
  const tiempoTotal = activos.reduce((s, i) => s + (i.tiempo_min ?? 0), 0)
  // Agrupar por bloque preservando el orden (ya viene ordenado por bloque_orden, orden)
  const grupos: { bloque: string; items: ChecklistV3Item[] }[] = []
  for (const it of items) {
    let g = grupos.find((x) => x.bloque === it.bloque)
    if (!g) { g = { bloque: it.bloque, items: [] }; grupos.push(g) }
    g.items.push(it)
  }

  return (
    <Modal open onClose={onClose} title={`OT ${jornada.ot_folio} · ${jornada.activo_codigo ?? ''}`}>
      <div className="space-y-4 max-h-[72vh] overflow-y-auto pr-1">
        {/* Cabecera de la OT */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className={`px-1.5 py-0.5 rounded font-bold ${colorTipo(jornada.ot_tipo)}`}>
            {(jornada.ot_tipo ?? 'OT').toUpperCase()}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-700">{jornada.ot_estado}</span>
          <span className="text-gray-600">{jornada.activo_nombre} {jornada.activo_patente && `· ${jornada.activo_patente}`}</span>
          {jornada.pm_nombre && <span className="text-blue-700">· {jornada.pm_nombre}</span>}
          <Link href={rutaDetalleOT(jornada.ot_id ?? '')}
                className="ml-auto text-blue-600 hover:underline flex items-center gap-1">
            <ExternalLink className="h-3 w-3" /> Ficha completa
          </Link>
        </div>

        {/* Campos editables de la actividad */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium">Responsable (técnico de taller)</label>
            <select value={tecnicoId} onChange={(e) => setTecnicoSel(e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">Sin asignar</option>
              {(tecnicos ?? []).map((t) => (
                <option key={t.id} value={t.id}>{t.nombre} ({t.especialidad})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium">Horas planificadas</label>
            <Input type="number" min="0" step="0.5" value={horas} onChange={(e) => setHoras(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs font-medium">Mecánicos a cargo (hasta {MAX_MECANICOS})</label>
            <MecanicosPicker value={mecanicos}
                             onChange={(v) => { setMecTocado(true); setMecanicos(v) }}
                             opciones={tecnicos ?? []} />
          </div>
          <div>
            <label className="text-xs font-medium">Meta de avance (%)</label>
            <Input type="number" min="0" max="100" value={meta} onChange={(e) => setMeta(e.target.value)} />
          </div>
          <div>
            <label className="text-xs font-medium">Observaciones</label>
            <Input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="opcional" />
          </div>
          {requiereMotivo && (
            <div className="sm:col-span-2">
              <label className="text-xs font-medium text-amber-800">
                Motivo del cambio de personal <span className="text-red-500">*</span>
              </label>
              <Input value={motivo} onChange={(e) => setMotivo(e.target.value)}
                     placeholder="El plan está confirmado: por qué cambia el personal" />
            </div>
          )}
        </div>

        {/* Checklist V03 de la OT */}
        <div className="border-t pt-3">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold flex items-center gap-1">
              <ListChecks className="h-4 w-4 text-blue-600" /> Checklist de la actividad
            </h3>
            <span className="text-[11px] text-gray-500 flex items-center gap-3">
              <span>{activos.length} tareas</span>
              <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> {tiempoTotal} min ({(tiempoTotal / 60).toFixed(1)} h)</span>
            </span>
          </div>

          {loadCl ? (
            <div className="flex justify-center py-4"><Spinner /></div>
          ) : items.length === 0 ? (
            <div className="text-xs text-gray-400 py-2">Esta OT aún no tiene checklist. Agrega tareas abajo.</div>
          ) : (
            <div className="space-y-3">
              {grupos.map((g) => {
                const tBloque = g.items.filter((i) => !i.excluido).reduce((s, i) => s + (i.tiempo_min ?? 0), 0)
                const nBloque = g.items.filter((i) => !i.excluido).length
                return (
                  <div key={g.bloque}>
                    <div className="flex items-center justify-between bg-gray-100 rounded px-2 py-1 mb-1">
                      <span className="text-[11px] font-semibold text-gray-700">{prettyBloque(g.bloque)}</span>
                      <span className="text-[10px] text-gray-500">{nBloque} · {tBloque} min</span>
                    </div>
                    <div className="space-y-1">
                      {g.items.map((it) => (
                        <ChecklistV3Row key={it.instance_item_id} item={it} otId={jornada.ot_id ?? ''} planId={planId} />
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Agregar tarea a medida */}
          <div className="flex items-end gap-2 mt-3">
            <div className="flex-1">
              <label className="text-[11px] font-medium text-gray-600">Agregar tarea a esta OT</label>
              <Input value={nuevaTarea} onChange={(e) => setNuevaTarea(e.target.value)}
                     placeholder="Descripción de la tarea"
                     onKeyDown={(e) => { if (e.key === 'Enter') agregarTarea() }} />
            </div>
            <div className="w-20">
              <label className="text-[11px] font-medium text-gray-600">Min</label>
              <Input type="number" min="0" value={nuevoTiempo} onChange={(e) => setNuevoTiempo(e.target.value)} />
            </div>
            <Button variant="outline" disabled={!nuevaTarea.trim() || agregar.isPending} onClick={agregarTarea}>
              <Plus className="h-4 w-4 mr-1" /> Agregar
            </Button>
          </div>
        </div>

        {/* Recursos que pidió el operador → validar y emitir vale de bodega */}
        <RecursosJefeSection otId={jornada.ot_id} otFolio={jornada.ot_folio} />

        {/* Control de cambios: bitácora de reprogramaciones y cambios de personal */}
        <JornadaEventosTimeline planOtId={jornada.plan_ot_id} />
      </div>

      <ModalFooter>
        <Button variant="outline" onClick={onClose}>Cerrar</Button>
        <Button disabled={editar.isPending} onClick={guardarCabecera}>
          {editar.isPending ? <Spinner className="h-4 w-4 mr-1" /> : null}
          Guardar cambios
        </Button>
      </ModalFooter>
    </Modal>
  )
}

// ── Recursos del operador: validar (aprobar/rechazar/ajustar/agregar) y vale ─
type ProductoLiteJefe = { id: string; codigo: string | null; nombre: string; unidad_medida: string | null }

function RecursosJefeSection({ otId, otFolio }: { otId: string | null; otFolio: string | null }) {
  const toast = useToast()
  const { data: recursos, isLoading } = useRecursosOTTaller(otId)
  const validar = useValidarRecursoTaller(otId)
  const agregarRec = useAgregarRecursoTaller(otId)
  const emitir = useEmitirValeTaller(otId)

  // Ajuste de cantidad por fila (default = lo pedido)
  const [cantidades, setCantidades] = useState<Record<string, string>>({})
  // Agregar ítem del jefe
  const [agregarOpen, setAgregarOpen] = useState(false)
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState<ProductoLiteJefe[]>([])
  const [prod, setProd] = useState<ProductoLiteJefe | null>(null)
  const [cant, setCant] = useState('')
  // Vale con firma
  const [valeOpen, setValeOpen] = useState(false)
  const [firma, setFirma] = useState('')
  const [guardarFirma, setGuardarFirma] = useState(false)

  useEffect(() => {
    if (prod || q.trim().length < 2) { setResultados([]); return }
    const t = setTimeout(async () => {
      try {
        const { data } = await buscarProductos(q, 8)
        setResultados((data ?? []) as ProductoLiteJefe[])
      } catch { setResultados([]) }
    }, 300)
    return () => clearTimeout(t)
  }, [q, prod])

  const lista = recursos ?? []
  const pendientes = lista.filter((r) => r.estado === 'solicitado').length
  const aprobados = lista.filter((r) => r.estado === 'aprobado').length
  // [MIG395] Aprobar ya emite el vale, así que 'aprobado' casi nunca queda: lo
  // normal es que el ítem pase derecho a 'en_vale'. El folio se muestra para que
  // el jefe vea que salió, en vez de un botón muerto en (0).
  const enVale = lista.filter((r) => r.estado === 'en_vale')
  const valeFolio = enVale.find((r) => r.ticket_folio)?.ticket_folio ?? null

  function aprobar(r: OTRecurso) {
    const cantTxt = cantidades[r.id]
    const cantAprob = cantTxt !== undefined && cantTxt !== '' ? Number(cantTxt) : r.cantidad
    if (!cantAprob || cantAprob <= 0) { toast.error('Cantidad aprobada inválida'); return }
    validar.mutate({ recursoId: r.id, accion: 'aprobar', cantidadAprobada: cantAprob }, {
      // [MIG395] El vale sale al aprobar: decirlo, o el jefe sigue buscando el botón.
      onSuccess: (res) => {
        if (res?.ticket_folio) toast.success(`Aprobado y al vale ${res.ticket_folio} — bodega ya lo tiene`)
      },
      onError: (e) => toast.error((e as Error).message),
    })
  }
  function rechazar(r: OTRecurso) {
    const nota = window.prompt('Motivo del rechazo (lo verá el mecánico):') ?? undefined
    validar.mutate({ recursoId: r.id, accion: 'rechazar', nota: nota?.trim() || null },
      { onError: (e) => toast.error((e as Error).message) })
  }
  function agregarItem() {
    const n = Number(cant)
    if (!n || n <= 0 || (!prod && q.trim().length < 3)) return
    agregarRec.mutate({
      otId: otId ?? '', cantidad: n,
      productoId: prod?.id ?? null, descripcion: prod ? null : q.trim(),
      unidad: prod?.unidad_medida ?? null,
    }, {
      onSuccess: () => { setQ(''); setProd(null); setCant(''); setAgregarOpen(false) },
      onError: (e) => toast.error((e as Error).message),
    })
  }
  function emitirVale() {
    if (!firma) return
    if (guardarFirma) {
      // No bloquea la emisión: si falla guardar la firma, el vale igual sale.
      guardarMiFirma(firma)
        .then(() => toast.success('Firma guardada — los vales automáticos saldrán firmados'))
        .catch(() => toast.error('El vale se emitió, pero no se pudo guardar la firma'))
    }
    emitir.mutate({ firmaDataUrl: firma }, {
      onSuccess: (r) => { toast.success(`Vale ${r.folio} emitido (${r.items} ítems) — bodega lo despacha con el QR`); setValeOpen(false); setFirma('') },
      onError: (e) => toast.error((e as Error).message),
    })
  }

  return (
    <div className="border-t pt-3">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold flex items-center gap-1">
          <Package className="h-4 w-4 text-orange-600" /> Recursos solicitados
          {pendientes > 0 && (
            <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {pendientes} por validar
            </span>
          )}
        </h3>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setAgregarOpen((v) => !v)}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Ítem
          </Button>
          {/* [MIG395] El vale ya no depende de que alguien se acuerde: sale al
              aprobar. El botón queda para el caso manual con firma (o para
              re-emitir tras anular), y cuando no hay nada suelto se muestra el
              folio del vale que sí salió. */}
          {aprobados > 0 ? (
            <Button disabled={emitir.isPending} onClick={() => setValeOpen(true)}>
              {emitir.isPending ? <Spinner className="h-4 w-4 mr-1" /> : <Package className="h-4 w-4 mr-1" />}
              Generar vale ({aprobados})
            </Button>
          ) : valeFolio ? (
            <a href={`/vale/${enVale.find((r) => r.ticket_folio)?.ticket_id ?? ''}`}
               target="_blank" rel="noreferrer"
               title="Bodega ya lo tiene en su bandeja. Abre para imprimirlo."
               className="flex items-center gap-1 rounded-lg border border-green-300 bg-green-50 px-2.5 py-1.5 text-[11px] font-semibold text-green-800 hover:bg-green-100">
              <Package className="h-3.5 w-3.5" /> En bodega · {valeFolio}
            </a>
          ) : null}
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-3"><Spinner className="h-4 w-4" /></div>
      ) : lista.length === 0 ? (
        <p className="text-[11px] text-gray-400 py-1">El operador aún no pide recursos para esta OT.</p>
      ) : (
        <div className="space-y-1.5">
          {lista.map((r) => {
            const chip = RECURSO_ESTADO_LABEL[r.estado]
            return (
              <div key={r.id} className="rounded-lg border border-gray-100 bg-gray-50 px-2.5 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex-1 min-w-[140px] text-xs font-medium text-gray-800">
                    {r.producto_nombre ?? r.descripcion}
                    {r.producto_codigo && <span className="ml-1 font-mono text-[10px] text-gray-400">{r.producto_codigo}</span>}
                    {r.instance_item_id && (
                      <span className="ml-1.5 rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-semibold text-red-700">
                        hallazgo NO OK
                      </span>
                    )}
                  </span>
                  {r.producto_id && (
                    <span className={`text-[10px] ${Number(r.stock_total ?? 0) > 0 ? 'text-gray-500' : 'text-red-600 font-semibold'}`}>
                      stock {r.stock_total ?? 0}
                    </span>
                  )}
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${chip.cls}`}>
                    {chip.label}{r.estado === 'en_vale' && r.ticket_folio ? ` · ${r.ticket_folio}` : ''}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-gray-600">
                  <span>
                    Pide {r.cantidad} {r.unidad ?? 'un'}
                    {r.solicitado_nombre ? ` · ${r.solicitado_nombre}` : r.agregado_por_jefe ? ' · agregado por jefatura' : ''}
                  </span>
                  {r.comentario && <span className="italic">«{r.comentario}»</span>}
                  {r.estado === 'solicitado' && (
                    <span className="ml-auto flex items-center gap-1.5">
                      <input type="number" min="0" step="any"
                             value={cantidades[r.id] ?? String(r.cantidad)}
                             onChange={(e) => setCantidades((p) => ({ ...p, [r.id]: e.target.value }))}
                             className="w-16 rounded border border-gray-300 px-1.5 py-0.5 text-xs" />
                      <button onClick={() => aprobar(r)} disabled={validar.isPending}
                              className="rounded bg-green-600 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50">
                        Aprobar
                      </button>
                      <button onClick={() => rechazar(r)} disabled={validar.isPending}
                              className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50">
                        Rechazar
                      </button>
                    </span>
                  )}
                  {r.estado === 'aprobado' && (
                    <span className="ml-auto text-green-700 font-medium">
                      Aprobado {r.cantidad_aprobada ?? r.cantidad} {r.unidad ?? 'un'}
                      {r.validado_por_nombre ? ` · ${r.validado_por_nombre}` : ''}
                    </span>
                  )}
                </div>
                {r.nota_jefe && <p className="mt-0.5 text-[10px] italic text-gray-500">Nota: «{r.nota_jefe}»</p>}
                {(r.fotos?.length ?? 0) > 0 && (
                  <div className="mt-1.5 flex gap-1.5">
                    {(r.fotos ?? []).map((url, i) => (
                      <a key={i} href={url} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt={`foto ${i + 1}`}
                             className="h-14 w-14 rounded-lg border object-cover hover:opacity-80" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Agregar ítem directo (nace aprobado) */}
      {agregarOpen && (
        <div className="mt-2 space-y-2 rounded-lg border border-orange-200 bg-orange-50/50 p-2.5">
          {prod ? (
            <div className="flex items-center gap-2 rounded border border-green-200 bg-green-50 px-2 py-1.5 text-xs">
              <span className="flex-1 font-medium text-green-800">{prod.nombre}</span>
              <button onClick={() => { setProd(null); setQ('') }} className="text-green-700"><X className="h-3.5 w-3.5" /></button>
            </div>
          ) : (
            <div>
              <Input value={q} onChange={(e) => setQ(e.target.value)}
                     placeholder="Busca en bodega o describe el material…" />
              {resultados.length > 0 && (
                <div className="mt-1 overflow-hidden rounded border border-gray-200 bg-white">
                  {resultados.map((p) => (
                    <button key={p.id} onClick={() => { setProd(p); setResultados([]) }}
                            className="flex w-full items-center gap-2 border-b border-gray-100 px-2 py-1.5 text-left text-xs last:border-0 hover:bg-gray-50">
                      <span className="flex-1">{p.nombre}</span>
                      {p.codigo && <span className="font-mono text-[10px] text-gray-400">{p.codigo}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input type="number" min="0" value={cant} onChange={(e) => setCant(e.target.value)}
                   placeholder="Cantidad" className="w-28" />
            <Button variant="outline" disabled={agregarRec.isPending || !Number(cant) || (!prod && q.trim().length < 3)}
                    onClick={agregarItem}>
              {agregarRec.isPending ? <Spinner className="h-4 w-4 mr-1" /> : <Plus className="h-4 w-4 mr-1" />}
              Agregar aprobado
            </Button>
          </div>
        </div>
      )}

      {/* Vale de bodega con firma del jefe */}
      {valeOpen && (
        <Modal open onClose={() => setValeOpen(false)} title={`Vale de bodega · OT ${otFolio ?? ''}`}>
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              Se emite un ticket con los {aprobados} recursos aprobados (más los materiales de NC
              pendientes de esta OT, si los hay). Bodega lo despacha escaneando el QR.
            </p>
            <SignaturePad label="Firma del jefe de taller (obligatoria)" onCapture={setFirma} />
            {/* [MIG396] Guardarla una vez y que los vales automáticos salgan
                firmados: aprobar un repuesto YA es autorizar su salida, así que
                la firma sólo le pone cara a un acto que igual ocurrió.
                Ojo: esto es la firma de quien AUTORIZA. Las de recibo —operador
                retira, bodega entrega— se firman en el mesón, porque son la
                prueba de la entrega y guardarlas las vaciaría de sentido. */}
            <label className="flex items-start gap-2 rounded-lg border border-gray-200 bg-gray-50 p-2 text-[12px] text-gray-700">
              <input type="checkbox" className="mt-0.5" checked={guardarFirma}
                     onChange={(e) => setGuardarFirma(e.target.checked)} />
              <span>
                <b>Guardar mi firma</b> para que los vales automáticos salgan firmados.
                <span className="block text-[11px] text-gray-500">
                  Se usa sólo en la línea «Jefe de Taller (autoriza)». El operador y bodega
                  siguen firmando al retirar y entregar.
                </span>
              </span>
            </label>
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setValeOpen(false)}>Cancelar</Button>
            <Button disabled={!firma || emitir.isPending} onClick={emitirVale}>
              {emitir.isPending ? <Spinner className="h-4 w-4 mr-1" /> : <CheckCircle2 className="h-4 w-4 mr-1" />}
              Emitir vale
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  )
}

// ── Control de cambios: línea de tiempo de eventos de la jornada ────────────
const TIPO_EVENTO_LABEL: Record<TallerJornadaEvento['tipo'], string> = {
  reprogramacion: 'Reprogramación',
  cambio_responsable: 'Cambio de responsable',
  cambio_cuadrilla: 'Cambio de mecánicos',
  cambio_horas: 'Cambio de horas',
  cambio_avance: 'Cambio de meta',
  creacion: 'Creación',
  eliminacion: 'Eliminación',
  otro: 'Cambio',
}

function JornadaEventosTimeline({ planOtId }: { planOtId: string }) {
  const { data: eventos, isLoading } = useQuery({
    queryKey: ['taller', 'jornada-eventos', planOtId],
    queryFn: () => getJornadaEventos(planOtId),
    staleTime: 10_000,
  })

  function detalle(e: TallerJornadaEvento): string {
    if (e.tipo === 'reprogramacion' && e.dia_anterior && e.dia_nuevo)
      return `${fmtFecha(e.dia_anterior)} → ${fmtFecha(e.dia_nuevo)}`
    if (e.tipo === 'cambio_responsable') {
      // campo='tecnico' (MIG194): los nombres vienen del catálogo en valor_*
      if (e.campo === 'tecnico')
        return `${e.valor_anterior ?? 'Sin asignar'} → ${e.valor_nuevo ?? 'Sin asignar'}`
      return `${e.responsable_anterior_nombre ?? 'Sin asignar'} → ${e.responsable_nuevo_nombre ?? 'Sin asignar'}`
    }
    if (e.tipo === 'cambio_cuadrilla')
      return `${e.cuadrilla_anterior ?? '—'} → ${e.cuadrilla_nueva ?? '—'}`
    if (e.valor_anterior != null || e.valor_nuevo != null)
      return `${e.valor_anterior ?? '—'} → ${e.valor_nuevo ?? '—'}`
    return ''
  }

  return (
    <div className="border-t pt-3">
      <h3 className="text-sm font-semibold flex items-center gap-1 mb-2">
        <RefreshCw className="h-4 w-4 text-gray-500" /> Control de cambios
      </h3>
      {isLoading ? (
        <div className="flex justify-center py-3"><Spinner className="h-4 w-4" /></div>
      ) : !eventos || eventos.length === 0 ? (
        <p className="text-[11px] text-gray-400 py-1">Sin cambios registrados en esta jornada.</p>
      ) : (
        <ul className="space-y-2">
          {eventos.map((e) => (
            <li key={e.id} className="flex gap-2 text-[11px]">
              <div className="mt-1 h-1.5 w-1.5 rounded-full bg-gray-400 shrink-0" />
              <div className="flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-gray-800">{TIPO_EVENTO_LABEL[e.tipo]}</span>
                  <span className="text-gray-600">{detalle(e)}</span>
                  {e.plan_confirmado && (
                    <span className="text-[9px] px-1 rounded bg-amber-100 text-amber-700">plan confirmado</span>
                  )}
                </div>
                {e.motivo && <p className="text-gray-600 italic">«{e.motivo}»</p>}
                <p className="text-gray-400">
                  {e.autor_nombre ?? '—'} · {new Date(e.created_at).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ChecklistV3Row({ item, otId, planId }: {
  item: ChecklistV3Item
  otId: string
  planId: string
}) {
  const toast = useToast()
  const setTiempo = useV3SetTiempoTaller(planId, otId)
  const setExcluido = useV3SetExcluidoTaller(planId, otId)
  const eliminarCustom = useV3EliminarCustomTaller(planId, otId)
  const [tiempo, setTiempoStr] = useState(item.tiempo_min != null ? String(item.tiempo_min) : '')
  const ejecutado = !!item.resultado && item.resultado !== 'pendiente'

  function guardarTiempo() {
    const nuevo = tiempo ? Number(tiempo) : null
    if (nuevo === (item.tiempo_min ?? null)) return
    setTiempo.mutate({ itemId: item.instance_item_id, tiempoMin: nuevo }, {
      onError: (err) => toast.error((err as Error).message),
    })
  }

  return (
    <div className={`border rounded px-2 py-1.5 ${item.excluido ? 'bg-gray-100 opacity-60' : 'bg-white'}`}>
      <div className="flex items-center gap-2">
        {item.codigo && <span className="text-[9px] text-gray-400 font-mono shrink-0">{item.codigo}</span>}
        <span className={`flex-1 text-[12px] ${item.excluido ? 'line-through text-gray-400' : 'text-gray-800'}`}>
          {item.descripcion}
          {item.es_custom && <span className="ml-1 text-[9px] px-1 rounded bg-purple-100 text-purple-700">añadida</span>}
          {item.critico && <span className="ml-1 text-[9px] px-1 rounded bg-red-100 text-red-700">crítica</span>}
          {item.arrastre && <span className="ml-1 text-[9px] px-1 rounded bg-orange-100 text-orange-700">no conformidad</span>}
        </span>
        {item.requiere_foto && <Camera className="h-3 w-3 text-gray-400 shrink-0" />}
        <div className="w-16 shrink-0">
          <Input type="number" min="0" value={tiempo} disabled={item.excluido}
                 onChange={(e) => setTiempoStr(e.target.value)} onBlur={guardarTiempo}
                 className="h-7 text-xs" placeholder="min" />
        </div>
        {ejecutado && (
          <span className={`text-[9px] px-1 rounded font-medium shrink-0 ${
            item.resultado === 'ok' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
          }`}>{item.resultado}</span>
        )}
        <div className="flex items-center gap-1 shrink-0">
          {item.es_custom ? (
            <button onClick={() => eliminarCustom.mutate(item.instance_item_id, {
                      onError: (err) => toast.error((err as Error).message),
                    })} disabled={eliminarCustom.isPending} title="Eliminar tarea añadida"
                    className="px-1 py-0.5 rounded bg-red-50 hover:bg-red-100 text-red-600">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button onClick={() => setExcluido.mutate({ itemId: item.instance_item_id, excluido: !item.excluido }, {
                      onError: (err) => toast.error((err as Error).message),
                    })} disabled={setExcluido.isPending || ejecutado}
                    title={item.excluido ? 'Incluir en esta OT' : 'No aplica a esta OT'}
                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                      item.excluido ? 'bg-green-100 hover:bg-green-200 text-green-700'
                                    : 'bg-gray-100 hover:bg-gray-200 text-gray-600'}`}>
              {item.excluido ? 'Incluir' : 'No aplica'}
            </button>
          )}
        </div>
      </div>
      {/* Profundidad por neumático registrada por el mecánico (MIG203) */}
      {medicionesNeumaticos(item.mediciones).length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {medicionesNeumaticos(item.mediciones).map((m, i) => (
            <span key={i} className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
              m.mm != null && m.mm < 3 ? 'bg-red-100 text-red-700' : 'bg-blue-50 text-blue-800 border border-blue-100'}`}>
              {m.pos}: {m.mm ?? '—'} mm
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Tab Cobertura PM ────────────────────────────────────────────────────────
function CoberturaTab() {
  const toast = useToast()
  const { data: cobertura } = useCoberturaPm()
  const { data: sinPlan } = useActivosSinPlan()
  const sembrar = useAdminSembrarPlanesFaltantes()

  return (
    <div className="space-y-3">
      {cobertura && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <KpiCard label="Activos totales" valor={cobertura.activos_totales} />
          <KpiCard label="Con plan PM" valor={cobertura.activos_con_plan} color="text-green-700" />
          <KpiCard label="SIN plan PM" valor={cobertura.activos_sin_plan}
                   color={cobertura.activos_sin_plan > 0 ? 'text-red-700' : 'text-green-700'} />
          <KpiCard label="Cobertura" valor={`${cobertura.cobertura_pct}%`} color="text-blue-700" />
        </div>
      )}

      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold">Activos descubiertos ({sinPlan?.length ?? 0})</h3>
        <Button size="sm" disabled={sembrar.isPending}
                onClick={() => sembrar.mutate(undefined, {
                  onSuccess: (d) => toast.success(`Sembrados ${d.planes_creados} planes en ${d.activos_revisados} activos`),
                  onError: (err) => toast.error((err as Error).message),
                })}>
          {sembrar.isPending ? <Spinner className="h-4 w-4 mr-1" /> : <RefreshCw className="h-4 w-4 mr-1" />}
          Sembrar planes faltantes
        </Button>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {!sinPlan || sinPlan.length === 0 ? (
            <div className="p-8 text-center text-sm text-green-700">
              <CheckCircle2 className="h-8 w-8 mx-auto mb-2" />
              ¡Excelente! Todos los activos vivos con modelo tienen sus planes preventivos.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-2 py-2 text-left">Activo</th>
                  <th className="px-2 py-2 text-left">Modelo</th>
                  <th className="px-2 py-2 text-left">Faena</th>
                  <th className="px-2 py-2 text-left">Cliente</th>
                  <th className="px-2 py-2 text-right">Pautas dispon.</th>
                  <th className="px-2 py-2 text-right">Planes asign.</th>
                  <th className="px-2 py-2 text-right">Sin cubrir</th>
                </tr>
              </thead>
              <tbody>
                {sinPlan.map((a) => (
                  <tr key={a.activo_id} className="border-t hover:bg-amber-50">
                    <td className="px-2 py-1.5 font-mono">
                      {a.activo_codigo} {a.patente && `· ${a.patente}`}
                      <div className="text-[10px] text-gray-500 font-sans">{a.activo_nombre}</div>
                    </td>
                    <td className="px-2 py-1.5">{a.modelo_marca} {a.modelo_nombre}</td>
                    <td className="px-2 py-1.5">{a.faena_nombre ?? '—'}</td>
                    <td className="px-2 py-1.5">{a.contrato_cliente ?? '—'}</td>
                    <td className="px-2 py-1.5 text-right">{a.pautas_disponibles}</td>
                    <td className="px-2 py-1.5 text-right">{a.planes_asignados}</td>
                    <td className="px-2 py-1.5 text-right font-bold text-red-700">{a.pautas_sin_cubrir}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ── Tab Cumplimiento PM ─────────────────────────────────────────────────────
function CumplimientoTab() {
  const { data: cumpl } = useCumplimientoPmMesTaller()
  if (!cumpl) return <div className="flex justify-center py-10"><Spinner /></div>
  if (cumpl.length === 0) {
    return <div className="text-center text-sm text-gray-500 py-10">Sin datos de cumplimiento en los últimos 12 meses.</div>
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Cumplimiento PM mensual (últimos 12 meses)</CardTitle>
      </CardHeader>
      <CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-3 py-2 text-left">Mes</th>
              <th className="px-3 py-2 text-right">PM Total</th>
              <th className="px-3 py-2 text-right">PM Completados</th>
              <th className="px-3 py-2 text-right">PM No ejecutados</th>
              <th className="px-3 py-2 text-right">Correctivos</th>
              <th className="px-3 py-2 text-right">Cumpl. %</th>
            </tr>
          </thead>
          <tbody>
            {cumpl.map((m) => (
              <tr key={m.mes} className="border-t">
                <td className="px-3 py-2 capitalize">
                  {new Date(m.mes + 'T12:00:00').toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })}
                </td>
                <td className="px-3 py-2 text-right">{m.pm_total}</td>
                <td className="px-3 py-2 text-right text-green-700">{m.pm_completados}</td>
                <td className="px-3 py-2 text-right text-red-700">{m.pm_no_ejecutados}</td>
                <td className="px-3 py-2 text-right">{m.correctivos_total}</td>
                <td className="px-3 py-2 text-right font-bold">
                  <span className={m.cumplimiento_pm_pct >= 80 ? 'text-green-700' : m.cumplimiento_pm_pct >= 60 ? 'text-amber-700' : 'text-red-700'}>
                    {m.cumplimiento_pm_pct}%
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  )
}


/**
 * [MIG472] Los cierres con tareas obligatorias sin hacer.
 *
 * El mecánico pudo cerrar porque escribió por qué; ahora le toca a la jefatura
 * decidir. No es una notificación: es una cola de trabajo con dos salidas, y
 * ninguna de las dos es dejarla ahí — mientras esté sin decidir, esa OT no paga
 * bono y bloquea el cierre del período.
 */
function CierresPorValidarCard() {
  const toast = useToast()
  const qc = useQueryClient()
  const { rol } = usePermissions()
  const puede = ['jefe_mantenimiento', 'administrador', 'subgerente_operaciones', 'jefe_operaciones']
    .includes(rol ?? '')

  const { data: cierres = [] } = useQuery({
    queryKey: ['cierres-por-validar'],
    queryFn: getCierresPorValidar,
    staleTime: 30_000,
    retry: false,
  })
  const [devolviendo, setDevolviendo] = useState<string | null>(null)
  const [comentario, setComentario] = useState('')

  const decidir = useMutation({
    mutationFn: (v: { otId: string; aprueba: boolean; comentario?: string | null }) =>
      validarCierre(v.otId, v.aprueba, v.comentario),
    onSuccess: (r) => {
      toast.success(r.estado === 'validado'
        ? `${r.folio} validada: el trabajo ya cuenta`
        : `${r.folio} devuelta al taller`)
      setDevolviendo(null); setComentario('')
      qc.invalidateQueries({ queryKey: ['cierres-por-validar'] })
      qc.invalidateQueries({ queryKey: ['taller'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })

  if (cierres.length === 0) return null

  return (
    <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3">
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
        <h2 className="text-sm font-semibold text-amber-900">
          Cierres con tareas pendientes por validar ({cierres.length})
        </h2>
      </div>
      <p className="mt-0.5 text-[11px] text-amber-800">
        Se cerraron con tareas obligatorias sin hacer. Hasta que decidas, ese trabajo no paga
        bono y el período no se puede cerrar.
      </p>

      <div className="mt-2 space-y-2">
        {cierres.map((c) => (
          <div key={c.ot_id} className="rounded-lg border border-amber-200 bg-white p-2.5">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-mono text-[11px] text-gray-500">{c.folio}</span>
              <span className="text-sm font-medium text-gray-800">{c.patente ?? c.equipo}</span>
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                {c.pendientes} de {c.total} tareas sin hacer
              </span>
              {c.cuadrilla && <span className="text-[11px] text-gray-500">· {c.cuadrilla}</span>}
            </div>
            {c.motivo && (
              <p className="mt-1 rounded bg-gray-50 px-2 py-1 text-xs text-gray-700">“{c.motivo}”</p>
            )}

            {devolviendo === c.ot_id ? (
              <div className="mt-2">
                <textarea rows={2} value={comentario} onChange={(e) => setComentario(e.target.value)}
                          placeholder="Qué falta para poder cerrarla (mínimo 10 caracteres)"
                          className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm" />
                <div className="mt-1.5 flex gap-2">
                  <Button size="sm" disabled={decidir.isPending || comentario.trim().length < 10}
                          onClick={() => decidir.mutate({ otId: c.ot_id, aprueba: false, comentario })}>
                    Devolver al taller
                  </Button>
                  <Button size="sm" variant="outline"
                          onClick={() => { setDevolviendo(null); setComentario('') }}>
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : puede ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" disabled={decidir.isPending}
                        onClick={() => decidir.mutate({ otId: c.ot_id, aprueba: true })}>
                  Validar el cierre
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDevolviendo(c.ot_id)}>
                  Devolver — falta trabajo
                </Button>
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-gray-500">
                Lo valida la jefatura de taller.
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
