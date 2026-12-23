import { getCorrecciones, type CorreccionNc } from './nc-correccion'
import { supabase } from '@/lib/supabase'

// ============================================================================
// Orden de Servicio (MIG473)
// ----------------------------------------------------------------------------
// El escalón que faltaba entre la OT —la visita del equipo— y la no conformidad
// suelta. Responde quién lo hace, en cuántas horas y con qué repuestos.
//
// Lo importante del modelo no es la tabla: es que EL RELOJ SIGUE A LA PERSONA.
// Una OS la empieza uno, lo mandan a otro equipo y la retoma otro; el sistema
// guarda un tramo por persona y por vez. Y nadie puede tener dos trabajos
// corriendo a la vez — eso es un índice único, no una buena intención.
// ============================================================================

export type OrdenServicio = {
  id: string
  folio: string
  ot_id: string
  ot_folio: string
  patente: string | null
  equipo: string | null
  titulo: string
  descripcion: string | null
  estado: 'abierta' | 'en_ejecucion' | 'pausada' | 'finalizada' | 'anulada'
  prioridad: string | null
  horas_estimadas: number | null
  responsable_id: string | null
  responsable: string | null
  created_at: string
  cerrada_at: string | null
  ncs: number
  tramos_abiertos: number
  horas_reales: number
  /** Quiénes trabajaron en ella, no sólo el responsable. */
  quienes: string | null
  /** [MIG477] El trabajo se manda afuera: necesita gerencia y no paga bono. */
  es_externo: boolean
  proveedor_externo: string | null
  motivo_externo: string | null
  externo_autorizado_at: string | null
  externo_autorizado_por: string | null
}

export type OSPersona = {
  os_id: string
  os_folio: string
  tecnico_id: string
  tecnico: string
  tramos: number
  horas: number
  horas_estimadas: number | null
  trabajando_ahora: boolean
}

export async function getOSDeOT(otId: string): Promise<OrdenServicio[]> {
  const { data, error } = await supabase
    .from('v_taller_os').select('*').eq('ot_id', otId)
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as OrdenServicio[]
}

/** Qué actividad hizo quién, y por cuántas horas. */
export async function getPersonasDeOS(osId: string): Promise<OSPersona[]> {
  const { data, error } = await supabase
    .from('v_taller_os_personas').select('*').eq('os_id', osId)
    .order('tecnico')
  if (error) throw new Error(error.message)
  return (data ?? []) as OSPersona[]
}

// ── [MIG475] El techo de horas de la visita ─────────────────────────────────
//
// Lo pone el PLANIFICADOR en la jornada del plan, no el checklist. La suma de
// las OS no puede pasarlo sin que alguien escriba por qué.

export type PresupuestoOT = {
  /** El paraguas: lo que el plan le dio al equipo. null = no lo definió. */
  horas_plan: number | null
  /** [MIG476] Lo que ya se fue en revisar. Sale del mismo paraguas. */
  horas_revision: number
  /** Lo que queda para repartir en OS: plan menos revisión. */
  techo_os: number | null
  /** Lo que el checklist estima. Referencia, no manda. */
  horas_checklist: number
  sin_techo: boolean
  horas_en_os: number
  horas_libres: number
  excedida: boolean
  horas_reales_os: number
}

export async function getPresupuestoOT(otId: string): Promise<PresupuestoOT> {
  const { data, error } = await supabase.rpc('rpc_taller_ot_presupuesto', { p_ot_id: otId })
  if (error) throw new Error(error.message)
  return data as PresupuestoOT
}

export type CrearOSResp = {
  success: boolean
  os_id?: string; folio?: string; nc_asignadas?: number
  /** Cuando la suma pasa el techo del planificador y falta explicar por qué. */
  requiere_justificacion?: boolean
  horas_plan?: number; horas_en_os?: number; horas_con_esta?: number
  motivo?: string
  sin_techo?: boolean; excedida?: boolean
}

export async function crearOS(p: {
  otId: string; titulo: string; ncIds?: string[]
  responsableId?: string | null; horasEstimadas?: number | null
  descripcion?: string | null; prioridad?: string | null
  justificacion?: string | null
  /** [MIG507] Qué día se programa ejecutar. */
  fechaProgramada?: string | null
}) {
  const { data, error } = await supabase.rpc('rpc_taller_os_crear', {
    p_ot_id: p.otId,
    p_titulo: p.titulo,
    p_nc_ids: p.ncIds?.length ? p.ncIds : null,
    p_responsable_id: p.responsableId ?? null,
    p_horas_estimadas: p.horasEstimadas ?? null,
    p_descripcion: p.descripcion ?? null,
    p_prioridad: p.prioridad ?? null,
    p_justificacion: p.justificacion ?? null,
    p_fecha_programada: p.fechaProgramada ?? null,
  })
  if (error) throw new Error(error.message)
  return data as CrearOSResp
}

// ── [MIG498] La OS nace de las NC, en la bandeja del jefe ───────────────────
//
// El modal de planificación en una sola llamada: asegura la OT correctiva del
// equipo (reutilizando la abierta), crea la OS con las NC seleccionadas y
// asigna a los técnicos elegidos («de a pares» = varios). Al asignar, a cada
// técnico se le saca de donde estaba con su reloj cerrado (regla de MIG474);
// los avisos de eso vienen en `avisos`.

export type PlanificarOsResp = CrearOSResp & {
  ot_id?: string
  tecnicos?: number
  avisos?: string[]
}

export async function planificarOsDesdeNc(p: {
  ncIds: string[]; tecnicoIds: string[]; horas: number
  /** [MIG507] Planificar ES ponerle día — obligatorio (YYYY-MM-DD). */
  fechaProgramada: string
  titulo?: string | null; descripcion?: string | null; justificacion?: string | null
  /** [MIG499] El trabajo lo hace un tercero: sin técnicos nuestros, con
   *  proveedor y motivo. La autoriza gerencia y no paga bono (MIG477). */
  externo?: boolean; proveedor?: string | null; motivoExterno?: string | null
  /** [MIG509] Trabajo APARTE: abrir OTRA OT para estas NC (preventivo +
   *  correctivo el mismo día son dos OT). Solo con NC sin OT previa. */
  otSeparada?: boolean
}) {
  const { data, error } = await supabase.rpc('rpc_nc_planificar_os', {
    p_nc_ids: p.ncIds,
    p_tecnico_ids: p.tecnicoIds,
    p_horas: p.horas,
    p_fecha_programada: p.fechaProgramada,
    p_titulo: p.titulo ?? null,
    p_descripcion: p.descripcion ?? null,
    p_justificacion: p.justificacion ?? null,
    p_externo: p.externo ?? false,
    p_proveedor: p.proveedor ?? null,
    p_motivo_externo: p.motivoExterno ?? null,
    p_ot_separada: p.otSeparada ?? false,
  })
  if (error) throw new Error(error.message)
  return data as PlanificarOsResp
}

// ── [MIG474] Al operador lo mueve el jefe ───────────────────────────────────
//
// Asignar es la decisión del jefe: a quién le toca esta OS. Mover a alguien es
// reasignarlo, y eso además le para el reloj donde estaba. El operador sólo
// puede empezar y pausar lo que ya le asignaron.

export type AsignacionVigente = {
  tecnico_id: string; tecnico: string
  os_id: string; os_folio: string; titulo: string
  ot_folio: string; patente: string | null
  asignado_desde: string; asignado_por: string | null; motivo: string | null
  trabajando: boolean
}

/** A qué está asignado cada mecánico ahora, y si está trabajando o no. */
export async function getAsignacionesVigentes(): Promise<AsignacionVigente[]> {
  const { data, error } = await supabase
    .from('v_taller_os_asignacion_vigente').select('*').order('tecnico')
  if (error) throw new Error(error.message)
  return (data ?? []) as AsignacionVigente[]
}

/** La acción del jefe. `arrancar` deja al mecánico andando de inmediato. */
export async function asignarOS(p: {
  osId: string; tecnicoId: string; motivo?: string | null; arrancar?: boolean
}) {
  const { data, error } = await supabase.rpc('rpc_taller_os_asignar', {
    p_os_id: p.osId, p_tecnico_id: p.tecnicoId,
    p_motivo: p.motivo ?? null, p_arrancar: p.arrancar ?? false,
  })
  if (error) throw new Error(error.message)
  return data as { success: boolean; ya_estaba?: boolean; aviso?: string | null; arrancada?: boolean }
}

export async function desasignarTecnico(tecnicoId: string, motivo?: string | null) {
  const { error } = await supabase.rpc('rpc_taller_os_desasignar', {
    p_tecnico_id: tecnicoId, p_motivo: motivo ?? null,
  })
  if (error) throw new Error(error.message)
}

export async function iniciarOS(osId: string, tecnicoId: string) {
  const { data, error } = await supabase.rpc('rpc_taller_os_iniciar', {
    p_os_id: osId, p_tecnico_id: tecnicoId,
  })
  if (error) throw new Error(error.message)
  return data as { success: boolean; ya_estaba?: boolean; aviso?: string | null }
}

export async function pausarOS(
  osId: string, tecnicoId: string, motivo?: string | null, motivoTipo?: string | null,
) {
  // [MIG672] motivoTipo = código de MOTIVOS_PAUSA (por qué se para el reloj).
  const { error } = await supabase.rpc('rpc_taller_os_pausar', {
    p_os_id: osId, p_tecnico_id: tecnicoId, p_motivo: motivo ?? null, p_motivo_tipo: motivoTipo ?? null,
  })
  if (error) throw new Error(error.message)
}

export async function finalizarOS(osId: string, observacion?: string | null) {
  const { data, error } = await supabase.rpc('rpc_taller_os_finalizar', {
    p_os_id: osId, p_observacion: observacion ?? null,
  })
  if (error) throw new Error(error.message)
  return data as { success: boolean; horas_reales: number }
}

export type OSEnCurso = {
  tecnico_id: string; tecnico: string; os_id: string; os_folio: string
  titulo: string; patente: string | null; desde: string; horas: number
}

/** En qué anda cada mecánico ahora mismo. Uno solo por persona, por diseño. */
export async function getOSEnCurso(): Promise<OSEnCurso[]> {
  const { data, error } = await supabase.rpc('rpc_taller_os_en_curso')
  if (error) throw new Error(error.message)
  return (data ?? []) as OSEnCurso[]
}

export const ESTADO_OS_LABEL: Record<string, string> = {
  abierta: 'Por empezar',
  en_ejecucion: 'En ejecución',
  pausada: 'Pausada',
  finalizada: 'Terminada',
  anulada: 'Anulada',
}

// ── [MIG477] La meta del planificador, y las OS que se van afuera ───────────

/** Optimizado o normal: a qué se compromete quien planifica, dentro del tipo. */
export async function setMetaOT(otId: string, meta: 'optimizado' | 'normal') {
  const { data, error } = await supabase.rpc('rpc_taller_ot_set_meta', {
    p_ot_id: otId, p_meta: meta,
  })
  if (error) throw new Error(error.message)
  return data as { success: boolean; meta: string; dias: number | null }
}

/**
 * Declara que una OS la hace un tercero.
 *
 * Lo declara la jefatura de taller; lo autoriza gerencia, y hasta entonces la OS
 * no arranca. Tampoco cuenta para el bono ni ocupa el techo de horas: las horas
 * de un externo no son horas del taller.
 */
export async function declararOSExterna(p: {
  osId: string; externo: boolean; proveedor?: string | null; motivo?: string | null
}) {
  const { error } = await supabase.rpc('rpc_taller_os_declarar_externo', {
    p_os_id: p.osId, p_externo: p.externo,
    p_proveedor: p.proveedor ?? null, p_motivo: p.motivo ?? null,
  })
  if (error) throw new Error(error.message)
}

export async function autorizarOSExterna(osId: string) {
  const { data, error } = await supabase.rpc('rpc_taller_os_autorizar_externo', { p_os_id: osId })
  if (error) throw new Error(error.message)
  return data as { success: boolean; folio: string }
}

// ── [MIG479] Fase 3 · El teléfono del mecánico ──────────────────────────────

/** Una OS asignada a quien abrió sesión, con lo justo para decidir en 2 segundos. */
export type MiOS = {
  os_id: string
  folio: string
  titulo: string
  descripcion: string | null
  estado: string
  prioridad: string | null
  ot_id: string
  ot_folio: string
  patente: string
  equipo: string | null
  ncs: number
  horas_estimadas: number | null
  /** Sólo las mías: el reloj de la OS es por persona. */
  mis_horas: number
  trabajando: boolean
  asignado_desde: string
  asignado_por: string | null
  motivo: string | null
  /** Lo que impide arrancar, dicho antes de apretar y no después. */
  bloqueo: string | null
  /** [MIG507] Qué día está programada. */
  fecha_programada: string | null
}

// ── [MIG507] TODAS las OS abiertas, de solo lectura ─────────────────────────
// Ver el trabajo repartido no es personal (la cuenta compartida también puede);
// mover el reloj sí lo es.
export type OSAbierta = {
  os_id: string
  folio: string
  titulo: string
  estado: string
  patente: string | null
  equipo: string | null
  ot_folio: string
  responsable: string | null
  fecha_programada: string | null
  horas_estimadas: number | null
  ncs: number
  es_externo: boolean
}

export async function getOSAbiertas(): Promise<OSAbierta[]> {
  const { data, error } = await supabase.rpc('rpc_taller_os_abiertas')
  if (error) throw new Error(error.message)
  return (data ?? []) as OSAbierta[]
}

// ── [MIG508] El detalle de UNA OS: cabecera + sus actividades ───────────────
export type OSActividad = {
  nc_id: string
  descripcion: string
  severidad: string | null
  foto_url: string | null
  observacion: string | null
  resuelto: boolean
  /** [MIG509] El ítem del checklist del que nació la NC: por ahí se escriben
   *  la foto y el comentario de la ejecución (mismo canal de siempre). */
  item_id: string | null
  instance_id: string | null
  fotos: string[]
  /** [MIG790] Solo en las NC que informó Calidad. */
  correccion?: CorreccionNc | null
}

export type OSDetalle = {
  os_id: string
  folio: string
  titulo: string
  descripcion: string | null
  estado: string
  fecha_programada: string | null
  horas_estimadas: number | null
  es_externo: boolean
  ot_id: string
  ot_folio: string
  patente: string | null
  equipo: string | null
  responsable: string | null
  /** ¿La OS es del técnico detrás de esta sesión? (habilita el reloj) */
  mi_asignada: boolean
  asignados: string[]
  actividades: OSActividad[]
}

export async function getOSDetalle(osId: string): Promise<OSDetalle> {
  const { data, error } = await supabase.rpc('rpc_taller_os_detalle', { p_os_id: osId })
  if (error) throw new Error(error.message)
  const os = data as OSDetalle
  const correcciones = await getCorrecciones(os.actividades.map((a) => a.nc_id))
  return {
    ...os,
    actividades: os.actividades.map((a) => ({ ...a, correccion: correcciones.find((c) => c.id === a.nc_id) ?? null })),
  }
}

/**
 * Lo que el jefe de taller me repartió.
 *
 * Sólo lee. Acá nadie se asigna trabajo solo: si la lista viene vacía es porque
 * no hay nada asignado, o porque la cuenta no está vinculada a un técnico (la
 * compartida, por ejemplo).
 */
export async function getMisOS(): Promise<MiOS[]> {
  const { data, error } = await supabase.rpc('rpc_taller_mis_os')
  if (error) throw new Error(error.message)
  return (data ?? []) as MiOS[]
}

/** El técnico que hay detrás de la sesión; null si la cuenta no está vinculada. */
export async function getMiTecnicoId(): Promise<string | null> {
  const { data, error } = await supabase.rpc('fn_taller_mi_tecnico_id')
  if (error) throw new Error(error.message)
  return (data as string | null) ?? null
}
