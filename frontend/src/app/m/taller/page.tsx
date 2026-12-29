'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Wrench, ChevronRight, ChevronDown, RefreshCw, Play, Pause, User, LogOut,
  ArrowLeft, PackageSearch, Download, ChevronLeft, Calendar, Bot, Search,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Spinner } from '@/components/ui/spinner'
import { getMiTecnicoId } from '@/lib/services/taller-os'
import { getTecnicosActivos } from '@/lib/services/taller-plan-semanal'
import { conRespaldo } from '@/lib/offline/terreno-cache'
import { estaEnLinea } from '@/lib/conectividad'
import { EncabezadoPillado, Seccion } from '@/components/operaciones/ui'
import {
  EstadoEnvio, QuienEres, TarjetaTrabajo, FilaRepuesto, useRepuestosEstado, ordenarRepuestos,
} from './mecanico-ui'
import { useAuth } from '@/contexts/auth-context'
import { MECANICOS } from '@/lib/taller-grupos'
import {
  useMecanicoOTs, usePendingCount, useSyncTaller, useAutoSyncTaller, useNetworkStatus,
  useDescargarOffline,
} from '@/hooks/use-taller-mecanico'
import { useTallerTecnicos } from '@/hooks/use-taller-plan-semanal'
import type { MecanicoOT } from '@/lib/offline/taller-mecanico-sync'
import { MisOrdenesDeServicio } from './mis-os'
import { MisActividades } from './mis-actividades'
import { getOSAbiertas } from '@/lib/services/taller-os'
import { CalendarDays } from 'lucide-react'
import {
  DIAS_INICIAL, isoToday, startOfWeekISOOffset, endOfWeekISOOffset, diasDeSemana,
  rangoSemanaLabel, formatDiaCorto,
} from '@/lib/semana'

const LS_KEY = 'taller-mecanico'

// [MIG541] La OT vive en su día VIGENTE del plan: si se replanificó, agrupa
// en la nueva fecha y no en la original (la OT-00011 quedó «3 días de
// atraso» estando planificada para hoy, y nadie la encontraba).
const diaDe = (o: MecanicoOT) => o.fecha_grupo ?? o.fecha_programada

// Etiqueta de día para agrupar las OTs igual que el plan del jefe de taller
// (Hoy / Mañana / día de la semana + fecha). Recibe 'YYYY-MM-DD'.
function diaLabel(fecha: string | null): string {
  if (!fecha) return 'Sin fecha programada'
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0)
  const [y, m, d] = fecha.split('-').map(Number)
  const f = new Date(y, (m ?? 1) - 1, d ?? 1)
  const diffDias = Math.round((f.getTime() - hoy.getTime()) / 86400000)
  const dow = f.toLocaleDateString('es-CL', { weekday: 'long' })
  const fmt = f.toLocaleDateString('es-CL', { day: 'numeric', month: 'short' })
  const cap = dow.charAt(0).toUpperCase() + dow.slice(1)
  if (diffDias === 0) return `Hoy · ${cap} ${fmt}`
  if (diffDias === 1) return `Mañana · ${cap} ${fmt}`
  if (diffDias === -1) return `Ayer · ${cap} ${fmt}`
  return `${cap} ${fmt}`
}

// Los tres estados que le importan a quien está parado en el taller. El resto
// de la máquina de estados no llega hasta acá: una OT liberada o está andando,
// o está detenida, o no ha partido.
type EstadoFiltro = 'todas' | 'en_ejecucion' | 'pausada' | 'por_iniciar'

function grupoEstado(estado: string): Exclude<EstadoFiltro, 'todas'> {
  if (estado === 'en_ejecucion') return 'en_ejecucion'
  if (estado === 'pausada') return 'pausada'
  return 'por_iniciar'
}

function estadoBadge(estado: string) {
  switch (estado) {
    case 'en_ejecucion': return { cls: 'bg-amber-100 text-amber-800', label: 'En ejecución', icon: Play }
    case 'pausada':      return { cls: 'bg-orange-100 text-orange-800', label: 'Pausada', icon: Pause }
    default:             return { cls: 'bg-blue-100 text-blue-800', label: 'Por iniciar', icon: Wrench }
  }
}

const ESTADOS: { key: EstadoFiltro; label: string }[] = [
  { key: 'todas', label: 'Todas' },
  { key: 'en_ejecucion', label: 'En ejecución' },
  { key: 'pausada', label: 'Pausadas' },
  { key: 'por_iniciar', label: 'Por iniciar' },
]

/**
 * ¿Esta OT lleva el nombre de este mecánico en la cuadrilla?
 *
 * Va aparte de `esMia` a propósito: para contar cuántas OTs trae CADA nombre
 * no sirve mirar `asignada_a_mi` —esa es de la cuenta que abrió sesión, y le
 * sumaría las mismas OTs a los diez mecánicos de la lista—.
 */
function nombreCoincide(nombre: string, o: MecanicoOT): boolean {
  const n = nombre.trim().toLowerCase()
  if (!n) return false
  const primer = n.split(/\s+/)[0] ?? ''
  const c = (o.cuadrilla ?? '').toLowerCase()
  return c.includes(n) || (primer.length >= 3 && c.includes(primer))
}

export default function MecanicoHomePage() {
  useAutoSyncTaller()
  const online = useNetworkStatus()
  const router = useRouter()
  const { perfil, signOut } = useAuth()
  const { data: ots, isLoading, refetch, isFetching } = useMecanicoOTs()
  const { data: pendientes = 0 } = usePendingCount()
  const sync = useSyncTaller()
  const descargar = useDescargarOffline()
  const [descargaMsg, setDescargaMsg] = useState<string>('')

  // La cuenta operador_taller es COMPARTIDA por los mecánicos: ve TODAS las
  // OTs liberadas (MIG193) y cada uno elige su nombre del catálogo de técnicos
  // para filtrar/destacar las suyas (nombre en la cuadrilla del plan).
  const esOperador = perfil?.rol === 'operador_taller'
  // [05-12] Con un nombre elegido, la portada muestra SOLO lo suyo: antes
  // partía mostrando las OTs de todo el taller y había que buscar las propias.
  const [soloMias, setSoloMias] = useState(true)
  const [estadoFiltro, setEstadoFiltro] = useState<EstadoFiltro>('todas')
  const { data: tecnicosCat } = useTallerTecnicos(null)

  const [mecanico, setMecanico] = useState<string>('')
  // Hasta leer el teléfono no se sabe si ya eligió nombre: sin esto la pantalla
  // «¿Quién eres?» aparecía un instante aunque el nombre estuviera guardado.
  const [nombreLeido, setNombreLeido] = useState(false)
  useEffect(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem(LS_KEY) : null
    if (saved) setMecanico(saved)
    setNombreLeido(true)
  }, [])

  // Los diez nombres ocupaban tres filas encima de la lista: en un teléfono el
  // trabajo del día empezaba recién a media pantalla. Ahora el picker se abre
  // cuando se necesita — y para el operador que todavía no dice quién es, se
  // abre solo, porque ese es su primer paso.
  const [pickerAbierto, setPickerAbierto] = useState(false)
  // [MIG479] Con cuenta personal la sesión ya dice quién es. La cuenta
  // compartida es la única que necesita que alguien declare su nombre.
  const { data: miTecnicoId, isFetched: miTecnicoListo } = useQuery({
    queryKey: ['mi-tecnico'],
    queryFn: () => conRespaldo('taller:mi-tecnico', getMiTecnicoId),
    networkMode: 'always',
    staleTime: 10 * 60_000,
    retry: false,
  })
  // El mismo catálogo con que la OT resuelve quién pone el tiempo (MIG448):
  // un nombre que no está acá no sirve para el reloj, así que la pantalla
  // «¿Quién eres?» solo ofrece estos.
  const { data: tecnicosReloj = [], isError: tecnicosSinDatos } = useQuery({
    queryKey: ['taller-tecnicos-activos'],
    queryFn: () => conRespaldo('taller:tecnicos', getTecnicosActivos),
    networkMode: 'always',
    staleTime: 30 * 60_000,
    // Sin señal y sin lista guardada no hay nada que reintentar: se avisa ya.
    retry: (n) => estaEnLinea() && n < 2,
  })
  // «Cambiar» en el encabezado vuelve a la pantalla de nombres.
  const [cambiando, setCambiando] = useState(false)

  function elegir(m: string) {
    // En la lista de «Ver todo», volver a tocar el nombre elegido lo suelta.
    const nuevo = m === mecanico ? '' : m
    setMecanico(nuevo)
    if (nuevo) setSoloMias(true)
    if (typeof window !== 'undefined') localStorage.setItem(LS_KEY, nuevo)
  }
  function elegirEnPantalla(m: string) {
    setMecanico(m)
    setSoloMias(true)
    setCambiando(false)
    if (typeof window !== 'undefined') localStorage.setItem(LS_KEY, m)
  }

  async function salir() {
    if (await signOut()) router.replace('/login')
  }

  // Nombres del selector "Soy:" del operador (catálogo real; MECANICOS de respaldo).
  const nombresPicker = useMemo(() => {
    const reloj = tecnicosReloj.map((t) => t.nombre)
    if (reloj.length > 0) return reloj
    const cat = (tecnicosCat ?? []).filter((t) => t.activo).map((t) => t.nombre)
    return cat.length > 0 ? cat : [...MECANICOS]
  }, [tecnicosCat, tecnicosReloj])

  // ¿La OT es del mecánico elegido? Nombre completo o primer nombre en la
  // cuadrilla (planes antiguos usan nombres cortos), o asignación por cuenta.
  const esMia = useMemo(() => {
    return (o: MecanicoOT): boolean => {
      if (o.asignada_a_mi) return true
      return nombreCoincide(mecanico, o)
    }
  }, [mecanico])

  const todas = useMemo(() => ots ?? [], [ots])
  const conMiNombre = useMemo(() => todas.filter(esMia).length, [todas, esMia])

  // Cuánto trabajo trae cada mecánico. Sin esto el picker eran diez botones
  // mudos: había que apretarlos uno por uno para descubrir quién tenía OTs.
  const conteoPorMecanico = useMemo(() => {
    const m: Record<string, number> = {}
    for (const n of nombresPicker) m[n] = todas.filter((o) => nombreCoincide(n, o)).length
    return m
  }, [nombresPicker, todas])

  // El mecánico es el filtro grueso; el estado, el fino. Por eso los contadores
  // de estado se calculan sobre lo que ya dejó pasar el mecánico.
  const porMecanico = useMemo(
    () => (soloMias && mecanico ? todas.filter(esMia) : todas),
    [todas, soloMias, mecanico, esMia]
  )

  const conteoPorEstado = useMemo(() => {
    const c: Record<EstadoFiltro, number> = { todas: porMecanico.length, en_ejecucion: 0, pausada: 0, por_iniciar: 0 }
    for (const o of porMecanico) c[grupoEstado(o.ot_estado)] += 1
    return c
  }, [porMecanico])

  // Todos ven TODAS las OTs liberadas; el nombre sólo ordena y filtra.
  //
  // Antes, un perfil que no fuera operador_taller caía en `if (!mecanico)
  // return []` y veía la pantalla vacía: el jefe y el administrador no tenían
  // forma de mirar la ejecución del personal, ni siquiera entrando a la URL.
  // Además el filtro era por `cuadrilla`, así que las OTs sin cuadrilla
  // asignada eran invisibles para cualquier nombre que se eligiera.
  const misOts = useMemo(() => {
    const list = estadoFiltro === 'todas'
      ? porMecanico
      : porMecanico.filter((o) => grupoEstado(o.ot_estado) === estadoFiltro)
    if (soloMias) return list
    // Todas, pero las del mecánico elegido primero.
    return [...list].sort((a, b) => Number(esMia(b)) - Number(esMia(a)))
  }, [porMecanico, estadoFiltro, soloMias, esMia])

  /**
   * La semana, igual que en Calama — y por la misma razón.
   *
   * Una OT vieja se sigue trabajando: no está cerrada, está atrasada. La lista
   * completa sirve para eso, pero cuando hay catorce órdenes repartidas en
   * ocho días, «lo del martes pasado» hay que ir a buscarlo entre todo lo
   * demás. La tira deja pararse en un día.
   *
   * Lo que se ve, según dónde estés parado:
   *   · semana actual y sin día elegido → TODO, como antes: hoy, lo atrasado,
   *     lo que viene y lo sin fecha. Es la vista que ya estaba y no se pierde.
   *   · un día elegido                  → sólo ese día.
   *   · otra semana                     → sólo los días de esa semana.
   */
  const [weekOffset, setWeekOffset] = useState(0)
  const [diaSeleccionado, setDiaSeleccionado] = useState<string | null>(null)
  const weekStart = useMemo(() => startOfWeekISOOffset(weekOffset), [weekOffset])
  const weekEnd = useMemo(() => endOfWeekISOOffset(weekOffset), [weekOffset])
  const diasSemanaVisible = useMemo(() => diasDeSemana(weekStart), [weekStart])

  // Si cambias de semana, el día que tenías elegido deja de existir en pantalla.
  useEffect(() => {
    if (diaSeleccionado && (diaSeleccionado < weekStart || diaSeleccionado > weekEnd)) {
      setDiaSeleccionado(null)
    }
  }, [diaSeleccionado, weekStart, weekEnd])

  // [MIG508] Las OS también viven en la tira: el día que Manuel les puso al
  // planificarlas cuenta y se ve, igual que una OT.
  const { data: osAbiertas = [] } = useQuery({
    queryKey: ['os-abiertas-taller'],
    queryFn: getOSAbiertas,
    staleTime: 60_000,
    retry: false,
  })
  const osDelDia = useMemo(
    () => diaSeleccionado ? osAbiertas.filter((o) => o.fecha_programada === diaSeleccionado) : [],
    [osAbiertas, diaSeleccionado])

  // Cuántas OTs (y OS, MIG508) tiene cada día de la semana visible. Se cuenta
  // sobre lo que ya dejaron pasar los filtros de mecánico y estado.
  const conteosPorDia = useMemo(() => {
    const m = new Map<string, number>()
    for (const o of misOts) {
      const f = diaDe(o)
      if (!f) continue
      m.set(f, (m.get(f) ?? 0) + 1)
    }
    for (const o of osAbiertas) {
      if (!o.fecha_programada) continue
      m.set(o.fecha_programada, (m.get(o.fecha_programada) ?? 0) + 1)
    }
    return m
  }, [misOts, osAbiertas])

  const totalSemana = useMemo(
    () => diasSemanaVisible.reduce((acc, d) => acc + (conteosPorDia.get(d) ?? 0), 0),
    [diasSemanaVisible, conteosPorDia]
  )

  const enSemanaActual = weekOffset === 0

  const otsEnVista = useMemo(() => {
    if (diaSeleccionado) return misOts.filter((o) => diaDe(o) === diaSeleccionado)
    if (enSemanaActual) return misOts
    return misOts.filter((o) => { const f = diaDe(o); return !!f && f >= weekStart && f <= weekEnd })
  }, [misOts, diaSeleccionado, enSemanaActual, weekStart, weekEnd])

  // Agrupar por día (fecha_programada), igual que el plan del jefe de taller.
  // Los días ordenados cronológicamente; "sin fecha" al final. Dentro de cada
  // día se conserva el orden de misOts (las del mecánico primero).
  const gruposPorDia = useMemo(() => {
    const m = new Map<string, MecanicoOT[]>()
    for (const o of otsEnVista) {
      const k = diaDe(o) ?? ''
      const arr = m.get(k) ?? []
      arr.push(o)
      m.set(k, arr)
    }
    // [26-08] Antes se ordenaba puro cronológico, así que arriba de todo
    // quedaban las OT de julio que siguen «Por iniciar» —seis semanas
    // atrasadas— y el trabajo de hoy había que ir a buscarlo abajo, después de
    // ocho grupos. El mecánico abre su lista para ver qué le toca HOY.
    //
    // Orden: hoy · atrasadas (de la más vieja) · lo que viene · sin fecha.
    const hoyISO = isoToday()
    const rango = (f: string) => (f === hoyISO ? 0 : f < hoyISO ? 1 : 2)
    return Array.from(m.entries())
      .sort(([a], [b]) => {
        if (!a) return 1        // sin fecha al final
        if (!b) return -1
        const ra = rango(a), rb = rango(b)
        if (ra !== rb) return ra - rb
        // Dentro de las atrasadas, primero la que lleva más tiempo esperando.
        return a.localeCompare(b)
      })
      .map(([fecha, items]) => ({
        fecha: fecha || null,
        label: diaLabel(fecha || null),
        atrasado: !!fecha && fecha < hoyISO,
        diasAtraso: fecha && fecha < hoyISO
          ? Math.round((new Date(hoyISO).getTime() - new Date(fecha).getTime()) / 86400000)
          : 0,
        items,
      }))
  }, [otsEnVista])

  // Días plegados (colapsables). Por defecto todos desplegados; el operador
  // pliega los que no le interesan para ver mejor los del día.
  const [diasPlegados, setDiasPlegados] = useState<Set<string>>(new Set())
  function toggleDia(clave: string) {
    setDiasPlegados((prev) => {
      const next = new Set(prev)
      if (next.has(clave)) next.delete(clave)
      else next.add(clave)
      return next
    })
  }

  const chip = (activo: boolean) =>
    `min-h-[48px] rounded-full border px-3.5 text-sm transition ${
      activo ? 'border-pillado-green-700 bg-pillado-green-600 font-semibold text-white'
             : 'border-gray-300 bg-white text-gray-700 active:bg-gray-100'}`

  const puedeDescargar = (esOperador || mecanico) && misOts.length > 0 && online

  // ── Portada «Tu trabajo de hoy» ─────────────────────────────────────────
  // Lo de hoy y lo atrasado (una OT vieja se sigue trabajando), del mecánico
  // elegido. Lo que viene más adelante queda en «Más → Ver todo el trabajo».
  const hoyISO = isoToday()
  const trabajoHoy = useMemo(() => {
    // Lo ya terminado (por subir) va al final: el mecánico sigue con otra.
    const rangoEstado = (o: MecanicoOT) => (o.cierre_local === 'por_subir' ? 3
      : o.ot_estado === 'en_ejecucion' ? 0 : o.ot_estado === 'pausada' ? 1 : 2)
    return porMecanico
      .filter((o) => { const f = diaDe(o); return !f || f <= hoyISO })
      .map((o) => {
        const f = diaDe(o)
        const diasAtraso = f && f < hoyISO
          ? Math.round((new Date(hoyISO).getTime() - new Date(f).getTime()) / 86400000) : 0
        return { o, diasAtraso }
      })
      .sort((a, b) => (rangoEstado(a.o) - rangoEstado(b.o)) || (a.diasAtraso - b.diasAtraso))
  }, [porMecanico, hoyISO])
  const masAdelante = porMecanico.length - trabajoHoy.length
  const hayTrabajoDeOtros = todas.length > porMecanico.length

  // Cuánto trabajo de hoy trae cada nombre (lo muestra «¿Quién eres?»).
  const conteoHoyPorNombre = useMemo(() => {
    const m: Record<string, number> = {}
    const deHoy = todas.filter((o) => { const f = diaDe(o); return !f || f <= hoyISO })
    for (const n of nombresPicker) m[n] = deHoy.filter((o) => nombreCoincide(n, o)).length
    return m
  }, [nombresPicker, todas, hoyISO])

  // Mis repuestos: lo pedido para MIS trabajos (con nombre) o para los de hoy.
  const idsRepuestos = useMemo(
    () => (mecanico && soloMias ? porMecanico : trabajoHoy.map((t) => t.o)).map((o) => o.ot_id),
    [mecanico, soloMias, porMecanico, trabajoHoy])
  const { data: repuestos = [] } = useRepuestosEstado(mecanico || 'hoy', idsRepuestos)
  const repuestosVivos = useMemo(
    () => ordenarRepuestos(repuestos.filter((r) => r.estado_simple !== 'entregado')),
    [repuestos])

  const [verMas, setVerMas] = useState(false)
  const [verTodo, setVerTodo] = useState(false)

  const mostrarQuienEres = esOperador && nombreLeido && miTecnicoListo && !miTecnicoId
    && ((!mecanico && tecnicosReloj.length > 0) || cambiando)

  // [05-12-2026] Primer uso sin señal: el teléfono nunca guardó la lista de
  // nombres. Antes la pantalla «¿Quién eres?» se saltaba y aparecía el trabajo
  // de TODO el taller como si fuera suyo.
  const sinNombresGuardados = esOperador && nombreLeido && miTecnicoListo && !miTecnicoId
    && !mecanico && tecnicosReloj.length === 0 && tecnicosSinDatos && !online

  if (sinNombresGuardados) {
    return (
      <div className="min-h-screen space-y-4 bg-gray-50 p-4">
        <EncabezadoPillado titulo="¿Quién eres?" subtitulo={<span className="text-base">Taller</span>} />
        <div role="alert" className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-amber-900">
          <p className="text-lg font-bold">Sin señal: todavía no está la lista de mecánicos</p>
          <p className="mt-1 text-base">
            Este teléfono nunca se abrió con señal, así que no sabe quién eres ni cuál es tu trabajo.
            Ábrelo una vez con señal (wifi del taller o datos) y después funciona sin señal.
          </p>
        </div>
        <button type="button" onClick={() => window.location.reload()}
                className="flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-pillado-green-solid text-[17px] font-semibold text-white">
          Probar de nuevo
        </button>
      </div>
    )
  }

  if (mostrarQuienEres) {
    return (
      <QuienEres nombres={nombresPicker} conteo={conteoHoyPorNombre} actual={mecanico || undefined}
                 onElegir={elegirEnPantalla}
                 onVolver={cambiando && mecanico ? () => setCambiando(false) : undefined}
                 onSalir={salir} />
    )
  }

  return (
    <div className="space-y-4 p-3">
      <EncabezadoPillado
        titulo="Tu trabajo de hoy"
        subtitulo={esOperador ? (
          mecanico ? (
            <span className="flex flex-wrap items-center gap-x-1 text-base">
              Hola, <b className="text-pillado-ink">{mecanico}</b>
              {!miTecnicoId && (
                <button type="button" onClick={() => setCambiando(true)}
                        className="inline-flex min-h-[48px] items-center px-2 font-semibold text-pillado-green-700 underline">
                  Cambiar
                </button>
              )}
            </span>
          ) : <span className="text-base">Taller</span>
        ) : <span className="text-base">Supervisión del taller</span>}
        derecha={!esOperador ? (
          <Link href="/dashboard" aria-label="Volver al panel" title="Volver al panel"
                className="flex h-12 w-12 items-center justify-center rounded-xl text-gray-500 active:bg-gray-100">
            <ArrowLeft className="h-6 w-6" />
          </Link>
        ) : undefined}
      />

      <EstadoEnvio online={online} pendientes={pendientes} enviando={sync.isPending} onEnviar={() => sync.mutate()} />

      {/* Historial de un camión: todas sus OT y OS, también las antiguas. */}
      <Link href="/m/taller/buscar"
            className="flex min-h-[56px] items-center gap-3 rounded-2xl border-2 border-gray-300 bg-white px-4 active:bg-gray-50">
        <Search className="h-6 w-6 shrink-0 text-pillado-green-600" />
        <span className="min-w-0">
          <span className="block text-[17px] font-semibold text-pillado-ink">Buscar camión por patente</span>
          <span className="block truncate text-sm text-gray-600">todas sus OT y OS</span>
        </span>
        <ChevronRight className="ml-auto h-5 w-5 shrink-0 text-gray-400" />
      </Link>

      {/* Lo suyo de hoy: una tarjeta por camión, un botón «Abrir». */}
      <section className="space-y-3" aria-label="Tu trabajo de hoy">
        {isLoading ? (
          <div className="flex justify-center py-8"><Spinner /></div>
        ) : trabajoHoy.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-gray-300 bg-white px-4 py-6 text-center">
            <p className="text-lg font-semibold text-pillado-ink">Tu jefe todavía no te asigna trabajo para hoy</p>
            {masAdelante > 0 && (
              <p className="mt-1 text-base text-gray-600">
                Tienes {masAdelante} trabajo{masAdelante === 1 ? '' : 's'} para más adelante: está en «Más».
              </p>
            )}
            {hayTrabajoDeOtros && !!mecanico && (
              <button type="button" onClick={() => { setVerMas(true); setVerTodo(true); setSoloMias(false) }}
                      className="mt-3 min-h-[48px] px-3 text-base font-semibold text-pillado-green-700 underline">
                Ver el trabajo de todo el taller
              </button>
            )}
          </div>
        ) : (
          trabajoHoy.map(({ o, diasAtraso }) => <TarjetaTrabajo key={o.ot_id} o={o} diasAtraso={diasAtraso} />)
        )}
      </section>

      {/* Mis repuestos: en qué va cada uno. Lo listo, en verde y arriba. */}
      {repuestosVivos.length > 0 && (
        <Seccion titulo="Mis repuestos">
          <div className="space-y-2">
            {repuestosVivos.map((r) => <FilaRepuesto key={r.recurso_id} r={r} conPatente />)}
          </div>
        </Seccion>
      )}

      {/* [MIG668] Lavado, RT y otros papeles que el planificador puso en el Gantt. */}
      <MisActividades online={online} />

      <MisOrdenesDeServicio online={online} hayOtroTrabajo={trabajoHoy.length > 0} />

      {/* Todo lo demás, guardado bajo «Más» para que la portada sea solo el trabajo. */}
      <button type="button" onClick={() => setVerMas((v) => !v)} aria-expanded={verMas}
              className="flex min-h-[56px] w-full items-center gap-2 rounded-2xl border-2 border-gray-300 bg-white px-4 text-[17px] font-semibold text-pillado-ink active:bg-gray-50">
        <ChevronDown className={`h-5 w-5 text-gray-500 transition-transform ${verMas ? '' : '-rotate-90'}`} />
        Más
        <span className="ml-auto truncate text-sm font-normal text-gray-600">insumos, Copiloto, todo el trabajo</span>
      </button>

      {verMas && (
        <div className="space-y-3">
          {/* [MIG386] Lo del taller que no es de ningún equipo. */}
          <Link href="/m/taller/insumos"
                className="flex min-h-[56px] items-center gap-3 rounded-2xl border-2 border-gray-200 bg-white px-4 active:bg-gray-50">
            <PackageSearch className="h-6 w-6 shrink-0 text-pillado-orange-600" />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-pillado-ink">Pedir insumos</span>
              <span className="block truncate text-sm text-gray-600">guantes, trapos, discos</span>
            </span>
            <ChevronRight className="ml-auto h-5 w-5 shrink-0 text-gray-400" />
          </Link>
          {/* Copiloto Técnico: diagnóstico con los manuales de la flota. */}
          <Link href="/m/taller/copiloto"
                className="flex min-h-[56px] items-center gap-3 rounded-2xl border-2 border-gray-200 bg-white px-4 active:bg-gray-50">
            <Bot className="h-6 w-6 shrink-0 text-indigo-600" />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-pillado-ink">Copiloto Técnico</span>
              <span className="block truncate text-sm text-gray-600">ayuda para encontrar la falla</span>
            </span>
            <ChevronRight className="ml-auto h-5 w-5 shrink-0 text-gray-400" />
          </Link>
          <button type="button" onClick={() => setVerTodo((v) => !v)} aria-expanded={verTodo}
                  className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border-2 border-gray-200 bg-white px-4 text-left active:bg-gray-50">
            <Calendar className="h-6 w-6 shrink-0 text-pillado-green-600" />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-pillado-ink">Ver todo el trabajo</span>
              <span className="block truncate text-sm text-gray-600">
                {masAdelante > 0 ? `${masAdelante} para más adelante · ` : ''}semana, filtros, otros mecánicos
              </span>
            </span>
            <ChevronDown className={`ml-auto h-5 w-5 shrink-0 text-gray-500 transition-transform ${verTodo ? '' : '-rotate-90'}`} />
          </button>
          {puedeDescargar && (
            <button type="button"
              onClick={() => descargar.mutate(misOts.map((o) => o.ot_id), {
                onSuccess: (n) => setDescargaMsg(`${n} OTs guardadas en el teléfono`),
              })}
              disabled={descargar.isPending}
              className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border-2 border-gray-200 bg-white px-4 text-left text-base font-semibold text-pillado-ink active:bg-gray-50 disabled:opacity-50">
              {descargar.isPending ? <Spinner className="h-5 w-5" /> : <Download className="h-6 w-6 text-gray-600" />}
              Guardar sin internet
            </button>
          )}
          {descargaMsg && <p className="text-center text-base text-pillado-green-700">{descargaMsg}</p>}
          {esOperador && (
            <button type="button" onClick={salir}
                    className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border-2 border-gray-200 bg-white px-4 text-left text-base font-semibold text-gray-700 active:bg-gray-50">
              <LogOut className="h-6 w-6 text-gray-500" /> Cerrar sesión
            </button>
          )}
        </div>
      )}

      {verMas && osAbiertas.some((o) => !o.fecha_programada) && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="font-semibold">
            {osAbiertas.filter((o) => !o.fecha_programada).length} orden(es) de servicio sin día asignado:
          </p>
          {osAbiertas.filter((o) => !o.fecha_programada).map((os) => (
            <Link key={os.os_id} href={`/m/taller/os/${os.os_id}`} className="block underline">
              {os.folio} · {os.titulo ?? ''}
            </Link>
          ))}
          <p className="mt-0.5 text-sm">Pídele al planificador que les ponga día para que aparezcan en la tira.</p>
        </div>
      )}


      {verMas && verTodo && (
      <div className="space-y-3">
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {ESTADOS.map((e) => (
            <button key={e.key} onClick={() => setEstadoFiltro(e.key)} className={chip(estadoFiltro === e.key)}>
              {e.label}{' '}
              <span className={estadoFiltro === e.key ? 'text-white' : 'text-gray-500'}>
                {conteoPorEstado[e.key]}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button onClick={() => setPickerAbierto((v) => !v)}
                  aria-expanded={pickerAbierto}
                  className="flex min-h-[48px] items-center gap-1 rounded-full border border-gray-300 bg-white px-3.5 text-sm text-gray-700 active:bg-gray-100">
            <User className="h-4 w-4 text-gray-400" />
            {esOperador ? 'Soy:' : 'Mecánico:'}
            <span className="font-medium text-gray-900">{mecanico || 'todos'}</span>
            <ChevronDown className={`h-3.5 w-3.5 text-gray-500 transition-transform ${pickerAbierto ? '' : '-rotate-90'}`} />
          </button>

          {/* Sólo tiene sentido preguntar «todas o las suyas» cuando ya hay un
              «suyas». Con nadie elegido, este par de botones era ruido. */}
          {mecanico && (
            <div className="flex gap-1.5">
              <button onClick={() => setSoloMias(false)} className={chip(!soloMias)}>Todas</button>
              <button onClick={() => setSoloMias(true)} className={chip(soloMias)}>
                {esOperador ? 'Solo lo mío' : `Solo ${mecanico.split(' ')[0]}`}{' '}
                <span className={soloMias ? 'text-white' : 'text-gray-500'}>{conMiNombre}</span>
              </button>
            </div>
          )}
        </div>

        {pickerAbierto && (
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-gray-200 bg-white p-2">
            {nombresPicker.map((m) => {
              const n = conteoPorMecanico[m] ?? 0
              return (
                <button key={m} onClick={() => elegir(m)}
                        className={`min-h-[48px] rounded-full border px-3.5 text-sm transition ${
                          mecanico === m ? 'border-pillado-green-700 bg-pillado-green-600 font-medium text-white'
                          : n === 0 ? 'border-gray-200 bg-gray-50 text-gray-500'
                                    : 'border-gray-300 bg-white text-gray-700 active:bg-gray-100'}`}>
                  {m} <span className={mecanico === m ? 'text-white' : 'text-gray-500'}>{n}</span>
                </button>
              )
            })}
            <p className="w-full pt-1 text-sm text-gray-500">
              El número es cuántos trabajos trae ese nombre. Tócalo de nuevo para soltarlo.
            </p>
          </div>
        )}
      </div>

      {/* Tira semanal — el mismo control que usa Calama */}
      <div className="rounded-xl border border-gray-200 bg-white">
        <div className="flex items-center justify-between px-2 pt-2 pb-1">
          <button type="button" onClick={() => setWeekOffset((o) => o - 1)}
                  aria-label="Semana anterior"
                        className="flex h-12 w-12 items-center justify-center rounded-xl text-gray-700 active:bg-gray-100">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2 text-sm font-bold text-gray-800">
            <Calendar className="h-3.5 w-3.5 text-gray-500" />
            <span>{rangoSemanaLabel(weekStart, weekEnd)}</span>
            <span className="font-mono text-sm text-gray-500">({totalSemana})</span>
            {!enSemanaActual && (
              <button type="button" onClick={() => { setWeekOffset(0); setDiaSeleccionado(null) }}
                      className="rounded bg-orange-100 px-1.5 py-0.5 text-sm font-semibold text-orange-800 active:bg-orange-200">
                Hoy
              </button>
            )}
          </div>
          <button type="button" onClick={() => setWeekOffset((o) => o + 1)}
                  aria-label="Semana siguiente"
                  className="flex h-12 w-12 items-center justify-center rounded-xl text-gray-700 active:bg-gray-100">
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 px-2 pb-2">
          {diasSemanaVisible.map((fechaISO, idx) => {
            const conteo = conteosPorDia.get(fechaISO) ?? 0
            const esHoy = fechaISO === isoToday()
            const esSeleccionado = diaSeleccionado === fechaISO
            const tieneOTs = conteo > 0
            return (
              <button key={fechaISO} type="button"
                      onClick={() => setDiaSeleccionado(esSeleccionado ? null : fechaISO)}
                      className={`flex flex-col items-center rounded-lg border py-1.5 transition-colors ${
                        esSeleccionado ? 'border-orange-600 bg-orange-700 text-white'
                        : esHoy ? 'border-orange-300 bg-orange-50 text-orange-900'
                        : tieneOTs ? 'border-gray-300 bg-white text-gray-800'
                        : 'border-gray-200 bg-gray-50 text-gray-500'}`}>
                <span className="text-sm font-semibold uppercase leading-none tracking-wide">
                  {DIAS_INICIAL[idx]}
                </span>
                <span className="mt-0.5 text-base font-bold leading-tight">
                  {Number(fechaISO.slice(8, 10))}
                </span>
                <span className={`mt-0.5 font-mono text-sm leading-none ${
                  esSeleccionado ? 'text-white' : tieneOTs ? 'text-gray-700' : 'text-gray-500'}`}>
                  {tieneOTs ? conteo : '—'}
                </span>
              </button>
            )
          })}
        </div>
        {diaSeleccionado && (
          <button type="button" onClick={() => setDiaSeleccionado(null)}
                  className="w-full rounded-b-xl border-t border-gray-200 bg-gray-100 py-2 text-sm font-medium text-gray-700 active:bg-gray-200">
            Ver todo otra vez
          </button>
        )}
      </div>

      {/* Que la tira vacía no se lea como «no hay trabajo»: hoy TODAS las OTs
          liberadas están atrasadas, así que la semana en curso sale en cero y
          el trabajo real está más abajo. */}
      {enSemanaActual && !diaSeleccionado && totalSemana === 0 && misOts.length > 0 && (
        <p className="rounded-lg bg-amber-50 px-2.5 py-2 text-sm text-amber-800">
          Esta semana no tiene trabajos programados.{' '}
          {misOts.length === 1
            ? 'La que hay sigue abierta de una semana anterior — está abajo y se puede seguir trabajando.'
            : `Las ${misOts.length} que hay siguen abiertas de semanas anteriores — están abajo y se pueden seguir trabajando.`}
        </p>
      )}

      {/* Lista */}
      <div className="flex items-center justify-between pt-1">
        <h2 className="text-base font-semibold text-gray-700">
          {diaSeleccionado
            ? formatDiaCorto(diaSeleccionado)
            : !enSemanaActual
              ? `Semana del ${rangoSemanaLabel(weekStart, weekEnd)}`
              : soloMias && mecanico
                ? (esOperador ? 'Mis trabajos' : `Trabajos de ${mecanico}`)
                : 'Todo el trabajo del taller'}
          <span className="ml-1.5 font-normal text-gray-500">{otsEnVista.length + osDelDia.length}</span>
        </h2>
        <button onClick={() => refetch()} aria-label="Actualizar"
                className="flex h-12 w-12 items-center justify-center rounded-xl text-gray-500 active:bg-gray-100" disabled={isFetching}>
          <RefreshCw className={`h-5 w-5 ${isFetching ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* [MIG508] Las OS programadas para el día elegido, junto a las OT de ese
          día: es lo que Manuel planificó con fecha y tiene que verse acá. */}
      {osDelDia.length > 0 && (
        <div className="space-y-2">
          {osDelDia.map((os) => (
            <Link key={os.os_id} href={`/m/taller/os/${os.os_id}`}
                  className="block rounded-xl border border-blue-200 bg-blue-50/60 p-3 active:bg-blue-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-white px-1.5 py-0.5 font-mono text-sm text-blue-800">{os.folio}</span>
                <span className="text-sm font-bold text-gray-900">{os.patente ?? '—'}</span>
                <span className="rounded-full bg-blue-100 px-2 py-0.5 text-sm font-medium text-blue-700">
                  Orden de servicio
                </span>
              </div>
              <p className="mt-0.5 text-sm text-gray-800">{os.titulo}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-gray-600">
                {os.responsable && <span>asignada a <b>{os.responsable}</b></span>}
                {os.horas_estimadas ? <span>· {os.horas_estimadas} h</span> : null}
                {os.ncs > 0 && <span>· {os.ncs} actividad{os.ncs > 1 ? 'es' : ''}</span>}
                <span className="ml-auto flex items-center gap-0.5 font-semibold text-blue-700">
                  <CalendarDays className="h-3 w-3" /> ver actividades
                </span>
              </p>
            </Link>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : otsEnVista.length === 0 && osDelDia.length > 0 ? (
        <p className="pb-2 text-center text-sm text-gray-500">
          Nada más programado este día: las órdenes de servicio de arriba son el trabajo del día.
        </p>
      ) : otsEnVista.length === 0 ? (
        <div className="py-8 text-center text-sm text-gray-500">
          {/* El vacío tiene que decir cuál de los filtros lo dejó vacío, y
              ofrecer soltarlo. Antes decía «no hay OTs» y punto. */}
          {diaSeleccionado ? (
            <>
              <p>Nada programado para el {formatDiaCorto(diaSeleccionado)}.</p>
              <button onClick={() => setDiaSeleccionado(null)} className="mt-2 text-sm font-medium text-orange-700 underline">
                Ver todo otra vez
              </button>
            </>
          ) : !enSemanaActual ? (
            <>
              <p>La semana del {rangoSemanaLabel(weekStart, weekEnd)} no tiene trabajos.</p>
              <button onClick={() => setWeekOffset(0)} className="mt-2 text-sm font-medium text-orange-700 underline">
                Volver a hoy
              </button>
            </>
          ) : estadoFiltro !== 'todas' ? (
            <>
              <p>
                No hay trabajos «{ESTADOS.find((e) => e.key === estadoFiltro)?.label.toLowerCase()}»
                {soloMias && mecanico ? ` de ${mecanico}` : ''}.
              </p>
              <button onClick={() => setEstadoFiltro('todas')} className="mt-2 text-sm font-medium text-orange-700 underline">
                Ver todos los estados
              </button>
            </>
          ) : soloMias && mecanico ? (
            <>
              <p>Ningún trabajo trae el nombre de {mecanico}.</p>
              <button onClick={() => setSoloMias(false)} className="mt-2 text-sm font-medium text-orange-700 underline">
                Ver todas
              </button>
            </>
          ) : (
            <p>Tu jefe todavía no te asigna trabajo.</p>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {gruposPorDia.map((grupo) => {
            const clave = grupo.fecha ?? 'sin-fecha'
            const plegado = diasPlegados.has(clave)
            return (
            <div key={clave} className="space-y-2">
              {/* Encabezado del día — pulsable para plegar/desplegar */}
              <button
                type="button"
                onClick={() => toggleDia(clave)}
                aria-expanded={!plegado}
                className={`sticky top-0 z-10 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 ${
                  grupo.atrasado ? 'bg-red-100 active:bg-red-200' : 'bg-gray-100 active:bg-gray-200'}`}>
                <ChevronDown className={`h-4 w-4 transition-transform ${plegado ? '-rotate-90' : ''} ${
                  grupo.atrasado ? 'text-red-600' : 'text-gray-500'}`} />
                <span className={`text-sm font-semibold ${grupo.atrasado ? 'text-red-800' : 'text-gray-700'}`}>
                  {grupo.label}
                </span>
                {/* Que el atraso se vea, y cuánto. Antes una OT de hace seis
                    semanas se veía igual que la de hoy. */}
                {grupo.atrasado && (
                  <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-sm font-bold text-white">
                    {grupo.diasAtraso} día{grupo.diasAtraso !== 1 ? 's' : ''} de atraso
                  </span>
                )}
                <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-sm font-medium text-gray-500">
                  {grupo.items.length} trabajo{grupo.items.length !== 1 ? 's' : ''}
                </span>
              </button>
              {!plegado && grupo.items.map((o) => {
                const b = estadoBadge(o.ot_estado)
                const Icon = b.icon
                const total = o.checklist_total ?? 0
                const hechos = o.checklist_completados ?? 0
                // El destacado NO depende del rol. Estaba detrás de
                // `esOperador`, así que el jefe y el administrador elegían un
                // nombre y no se marcaba nada: el filtro parecía roto porque su
                // único efecto era invisible. Con «sólo las suyas» activo sobra,
                // que ahí todas lo son.
                const destacada = !!mecanico && !soloMias && esMia(o)
                return (
                  <Link key={o.ot_id} href={`/m/taller/ot/${o.ot_id}`}
                        className={`block rounded-xl border bg-white p-3 active:bg-gray-50 ${
                          destacada ? 'border-orange-400 ring-1 ring-orange-200' : 'border-gray-200'}`}>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-gray-900">{o.ot_folio}</span>
                      {destacada && (
                        <span className="rounded-full bg-orange-100 px-2 py-0.5 text-sm font-medium text-orange-700">
                          ★ {esOperador ? 'Mi nombre' : mecanico.split(' ')[0]}
                        </span>
                      )}
                      <span className={`ml-auto flex items-center gap-1 rounded-full px-2 py-0.5 text-sm font-medium ${b.cls}`}>
                        <Icon className="h-3 w-3" /> {b.label}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-medium text-gray-800">
                      {o.activo_codigo} {o.activo_patente && <span className="text-gray-500">· {o.activo_patente}</span>}
                    </div>
                    <div className="text-sm text-gray-500">{o.activo_nombre}</div>
                    {/* [MIG608] Tarea programada: el nombre de la ficha de servicio no dice qué hacer. */}
                    {o.tarea_titulo && (
                      <div className="mt-0.5 text-sm font-medium text-teal-700">{o.tarea_titulo}</div>
                    )}
                    {/* Quién la tiene. Estaba en los datos y no se mostraba: para
                        supervisar había que abrir la OT una por una. */}
                    {o.cuadrilla && (
                      <div className="mt-1 truncate text-sm text-gray-500">
                        <User className="mr-1 inline h-3 w-3 text-gray-400" />{o.cuadrilla}
                      </div>
                    )}
                    <div className="mt-2 flex items-center justify-between">
                      <div className="text-sm text-gray-500">
                        {hechos}/{total} tareas · {Math.round(((o.tiempo_estimado_total_min ?? 0) / 60) * 10) / 10} h
                      </div>
                      <ChevronRight className="h-4 w-4 text-gray-400" />
                    </div>
                    {total > 0 && (
                      <div className="mt-1.5 h-1.5 w-full rounded-full bg-gray-100">
                        <div className="h-1.5 rounded-full bg-orange-500"
                             style={{ width: `${Math.min(100, Math.round((hechos / total) * 100))}%` }} />
                      </div>
                    )}
                  </Link>
                )
              })}
            </div>
            )
          })}
        </div>
      )}
      </div>
      )}
    </div>
  )
}
