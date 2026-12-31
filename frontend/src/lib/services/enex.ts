import { exigirFilas } from './escritura'
// Módulo Calama-ENEX (MIG206) — control + KPI de cumplimiento del contrato de
// mantención de instalaciones de combustibles/lubricantes ENEX/ESM.
import { supabase } from '@/lib/supabase'
import { FILTRO_FUERA_KPI } from '@/lib/enex-servicio'

export type EnexFaena = {
  id: string
  codigo: string
  nombre: string
  cliente_minero: string | null
  contrato_minero: string | null
  operador: string | null
  lineas: string[] | null
  vigencia_hasta: string | null
  facturacion_mensual_clp: number
  pct_facturacion: number | null
  activo: boolean
  orden: number
  // [MIG658] Universo del contrato por trimestre.
  contrato_inst_combustible?: number | null
  contrato_inst_lubricante?: number | null
  contrato_camiones?: number | null
  contrato_universo_nota?: string | null
  // [MIG658] Mes en que parte el trimestre: 1 = calendario (Spence, Lomas), 2 = desde febrero (Centinela).
  trimestre_ancla?: number | null
}

export type EnexInstalacion = {
  id: string
  faena_id: string
  codigo: string | null
  nombre: string
  tipo: 'eess' | 'petrolera' | 'semimovil' | 'truck_shop' | 'camion' | 'otro' | 'obra_civil'
  linea: 'combustible' | 'lubricante' | 'oocc' | null
  // [MIG742] Obra civil (p. ej. pintado de piso epóxico): m² totales del trabajo.
  superficie_m2?: number | null
  pauta: string | null
  frecuencia_meses: number
  // Referencia del contrato (MIG230): frecuencia exigida por servicio.
  frecuencia_mantencion: string | null
  frecuencia_calibracion: string | null
  patente: string | null
  // Camiones / equipos (MIG234): ubicación operativa + última calibración conocida.
  ubicacion: string | null
  ultima_calibracion: string | null
  // Agrupador operativo del punto (MIG274): "Truck Shop Lomas 1". Lo usa el plan.
  area: string | null
  activo: boolean
  orden: number
  // [MIG651] «Camión por asignar»: se planifica contra él y la patente la pone
  // el supervisor en terreno. creada_en_terreno = patente nueva anotada allá.
  es_comodin?: boolean
  creada_en_terreno?: boolean
}

// "Mundo" del supervisor de terreno (MIG234): combustible vs lubricantes.
// Cada supervisor elige el suyo según su día; filtra la lista de terreno.
export type Mundo = 'combustible' | 'lubricante'
export const MUNDO_LABEL: Record<Mundo, string> = {
  combustible: 'Combustible', lubricante: 'Lubricantes',
}
// Instalaciones lubricantes = truck shops; el resto (EESS, petrolera,
// semimóvil, camión) es combustible/calibración.
export const mundoDeLinea = (linea: string | null | undefined): Mundo =>
  linea === 'lubricante' ? 'lubricante' : 'combustible'

// [MIG742] 'obra_civil' = trabajos de OOCC (pintado epóxico de piso en Spence):
// se planifican en la misma Gantt y el mantenedor los ve en /m/enex, pero NO
// cuentan en el KPI ni en el % de avance del contrato ENEX.
// [MIG790] 'ot_emergencia' = orden de trabajo de emergencia pedida por ESM
// (fuera del KPI y del avance; se cobra aparte con otra tarifa).
export type TipoServicio = 'mantencion' | 'calibracion' | 'obra_civil' | 'ot_emergencia'

/** Nombre del servicio para pantallas e informes. */
export { labelServicio, fueraDelKpi, esOtEmergencia } from '@/lib/enex-servicio'

/** ¿Es un trabajo de obras civiles (fuera del KPI del contrato)? */
export const esObraCivil = (r: { tipo_servicio?: string | null }): boolean => r.tipo_servicio === 'obra_civil'

export type EnexPanelRow = {
  programacion_id: string
  periodo_anio: number
  periodo_mes: number
  tipo_servicio: TipoServicio
  fecha_programada: string | null
  prog_observacion: string | null
  instalacion_id: string
  instalacion: string
  instalacion_tipo: string
  instalacion_codigo: string | null
  linea: string | null
  patente: string | null
  faena_id: string
  faena_codigo: string
  faena: string
  ejecucion_id: string | null
  estado: 'ejecutada' | 'cumplida' | 'no_realizada' | null
  fecha_ejecucion: string | null
  ot_numero: string | null
  /** [MIG777] Número único correlativo del servicio: CAL-100001 / MAN-100001 / OC-100001. */
  numero_servicio?: string | null
  ejecutor: string | null
  ejec_observacion: string | null
  evidencia_urls: string[] | null
  firma_mandante_url: string | null
  firmante_mandante_nombre: string | null
  firmante_mandante_at: string | null
  cumplida: boolean
  informe_pdf_url: string | null
  // [MIG278] La otra firma del informe: la del ejecutor de Pillado. `cumplida`
  // sigue siendo la del mandante, que es la que vale para el KPI.
  firma_tecnico_lista: boolean | null
  tecnico_nombre: string | null
  // [MIG651] Cambio de programa en terreno.
  es_comodin?: boolean | null
  creada_en_terreno?: boolean | null
  origen?: 'plan' | 'terreno' | 'cambio_esm' | null
  por_reprogramar_at?: string | null
  por_reprogramar_motivo?: string | null
  // [MIG658] Esta tarea la desplazó ESM (cambio de tarea).
  cambio_tarea_id?: string | null
  cambio_destino?: CambioDestino | null
  cambio_fecha?: string | null
  cambio_solicitante?: string | null
  cambio_motivo?: string | null
  cambio_nueva_fecha?: string | null
  cambio_adc_nombre?: string | null
  cambio_adc_url?: string | null
  cambio_evidencia_url?: string | null
  justificada?: boolean | null
  // [MIG658] Esta tarea se hizo en reemplazo de otra.
  reemplaza_cambio_id?: string | null
  reemplaza_instalacion?: string | null
  reemplaza_tipo_servicio?: TipoServicio | null
  faena_trimestre_ancla?: number | null
}

export type EnexKpi = {
  faena_id: string
  faena_codigo: string
  faena: string
  facturacion_mensual_clp: number
  periodo_anio: number
  periodo_mes: number
  programadas: number
  cumplidas: number
  cumplimiento_pct: number | null
  tramo_multa_pct: number
  monto_riesgo_clp: number
  en_revision_continuidad: boolean
}

export const TIPO_INSTALACION_LABEL: Record<string, string> = {
  eess: 'EESS', petrolera: 'Petrolera', semimovil: 'Semimóvil',
  truck_shop: 'Truck Shop', camion: 'Camión', otro: 'Otro', obra_civil: 'Obra civil',
}

export const SERVICIO_LABEL_SHORT: Record<TipoServicio, string> = {
  mantencion: 'Mantención', calibracion: 'Calibración', obra_civil: 'Obra civil', ot_emergencia: 'OT emergencia',
}

// ── Catálogo ──────────────────────────────────────────────────────────────
export async function getFaenas(): Promise<EnexFaena[]> {
  const { data, error } = await supabase.from('enex_faenas').select('*').eq('activo', true).order('orden')
  if (error) throw error
  return (data ?? []) as EnexFaena[]
}

export async function getInstalaciones(faenaId?: string): Promise<EnexInstalacion[]> {
  let q = supabase.from('enex_instalaciones').select('*').eq('activo', true).order('orden')
  if (faenaId) q = q.eq('faena_id', faenaId)
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as EnexInstalacion[]
}

export async function crearInstalacion(p: {
  faenaId: string; nombre: string; tipo: EnexInstalacion['tipo']
  linea?: string | null; codigo?: string | null; patente?: string | null; frecuenciaMeses?: number
  ubicacion?: string | null
}) {
  const { data, error } = await supabase.from('enex_instalaciones').insert({
    faena_id: p.faenaId, nombre: p.nombre, tipo: p.tipo, linea: p.linea ?? null,
    codigo: p.codigo ?? null, patente: p.patente ?? null, frecuencia_meses: p.frecuenciaMeses ?? 3,
    ubicacion: p.ubicacion ?? null,
  }).select('id').single()
  if (error) throw error
  return data
}

// Frecuencias del contrato por instalación (referencia editable — MIG230).
export async function actualizarFrecuencias(instalacionId: string, p: {
  frecuenciaMantencion?: string | null; frecuenciaCalibracion?: string | null
}) {
  const { data: filas, error } = await supabase.from('enex_instalaciones').update({
    frecuencia_mantencion: p.frecuenciaMantencion ?? null,
    frecuencia_calibracion: p.frecuenciaCalibracion ?? null,
  }).eq('id', instalacionId)
    .select('id')
  if (error) throw error
  exigirFilas(filas, 'el cambio')
}

// ── Panel mensual + KPI ───────────────────────────────────────────────────
export async function getPanelMensual(anio: number, mes: number, faenaId?: string): Promise<EnexPanelRow[]> {
  // [MIG742 · MIG790] El control y KPI del contrato no ve obras civiles ni OT de emergencia.
  let q = supabase.from('v_enex_panel_mensual').select('*')
    .eq('periodo_anio', anio).eq('periodo_mes', mes).not('tipo_servicio', 'in', FILTRO_FUERA_KPI)
  if (faenaId) q = q.eq('faena_id', faenaId)
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as EnexPanelRow[]
}

export async function getKpiMensual(anio: number, mes: number): Promise<EnexKpi[]> {
  const { data, error } = await supabase.from('v_enex_kpi_mensual').select('*')
    .eq('periodo_anio', anio).eq('periodo_mes', mes)
  if (error) throw error
  return (data ?? []) as EnexKpi[]
}

// Vista trimestral: panel y KPI de varios meses del mismo año de una vez.
export async function getPanelMeses(anio: number, meses: number[], faenaId?: string): Promise<EnexPanelRow[]> {
  let q = supabase.from('v_enex_panel_mensual').select('*')
    .eq('periodo_anio', anio).in('periodo_mes', meses).not('tipo_servicio', 'in', FILTRO_FUERA_KPI)
  if (faenaId) q = q.eq('faena_id', faenaId)
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as EnexPanelRow[]
}

export async function getKpiMeses(anio: number, meses: number[]): Promise<EnexKpi[]> {
  const { data, error } = await supabase.from('v_enex_kpi_mensual').select('*')
    .eq('periodo_anio', anio).in('periodo_mes', meses)
  if (error) throw error
  return (data ?? []) as EnexKpi[]
}

// Informes del mes: todos los servicios EJECUTADOS del período (con o sin PDF),
// para la página de búsqueda de informes por día/mes.
export async function getInformesMes(anio: number, mes: number, faenaId?: string): Promise<EnexPanelRow[]> {
  let q = supabase.from('v_enex_panel_mensual').select('*')
    .eq('periodo_anio', anio).eq('periodo_mes', mes)
    .not('ejecucion_id', 'is', null)
  if (faenaId) q = q.eq('faena_id', faenaId)
  const { data, error } = await q
  if (error) throw error
  return ((data ?? []) as EnexPanelRow[])
    .sort((a, b) => (b.fecha_ejecucion ?? '').localeCompare(a.fecha_ejecucion ?? ''))
}

/**
 * Servicios ya firmados por ESM que quedaron sin PDF (21-12-2026). Al firmar,
 * la base borra el PDF viejo para que no circule uno sin firma; el nuevo se arma
 * en el navegador de alguien con sesión, porque ESM firma desde un enlace.
 */
export type FirmadoSinPdf = { ejecucion_id: string; numero_servicio: string | null; instalacion: string }
export async function getFirmadosSinPdf(limite = 25): Promise<FirmadoSinPdf[]> {
  const { data, error } = await supabase.from('v_enex_panel_mensual')
    .select('ejecucion_id,numero_servicio,instalacion')
    .eq('cumplida', true).is('informe_pdf_url', null).not('ejecucion_id', 'is', null)
    .order('fecha_ejecucion', { ascending: false }).limit(limite)
  if (error) throw error
  return (data ?? []) as FirmadoSinPdf[]
}

// ── [MIG742] Obras civiles: el «lugar» del trabajo (con sus m²) ────────────
export async function guardarObraCivil(p: {
  id?: string | null; faenaId: string; nombre: string; superficieM2?: number | null; ubicacion?: string | null
}): Promise<string> {
  const { data, error } = await supabase.rpc('rpc_enex_obra_civil_guardar', {
    p_id: p.id ?? null, p_faena_id: p.faenaId, p_nombre: p.nombre,
    p_superficie_m2: p.superficieM2 ?? null, p_ubicacion: p.ubicacion ?? null,
  })
  if (error) throw error
  return (data as { id: string }).id
}

// ── Acciones ──────────────────────────────────────────────────────────────
export async function programar(p: {
  instalacionId: string; tipoServicio: TipoServicio; anio: number; mes: number
  fecha?: string | null; observacion?: string | null
}) {
  const { data, error } = await supabase.rpc('rpc_enex_programar', {
    p_instalacion_id: p.instalacionId, p_tipo_servicio: p.tipoServicio,
    p_anio: p.anio, p_mes: p.mes, p_fecha: p.fecha ?? null, p_observacion: p.observacion ?? null,
  })
  if (error) throw error
  return data as { success: boolean; programacion_id: string }
}

export async function desprogramar(programacionId: string) {
  const { error } = await supabase.rpc('rpc_enex_desprogramar', { p_programacion_id: programacionId })
  if (error) throw error
}

export async function registrarEjecucion(p: {
  programacionId: string; fecha?: string | null; otNumero?: string | null; ejecutor?: string | null
  observacion?: string | null; evidenciaUrls?: string[] | null
  firmaMandanteUrl?: string | null; firmanteMandante?: string | null
}) {
  const { data, error } = await supabase.rpc('rpc_enex_registrar_ejecucion', {
    p_programacion_id: p.programacionId, p_fecha: p.fecha ?? null, p_ot_numero: p.otNumero ?? null,
    p_ejecutor: p.ejecutor ?? null, p_observacion: p.observacion ?? null,
    p_evidencia_urls: p.evidenciaUrls ?? null,
    p_firma_mandante_url: p.firmaMandanteUrl ?? null, p_firmante_mandante: p.firmanteMandante ?? null,
  })
  if (error) throw error
  return data as { success: boolean; estado: string; cumplida: boolean }
}

// Ejecución asociada a una programación (para generar el informe PDF post-cierre).
/** [MIG649] Reemplaza la lista de repuestos pedidos de la ejecución del servicio. */
export async function guardarRepuestosEnex(
  programacionId: string,
  repuestos: { id: string; descripcion: string; cantidad: number; unidad: string; urgente: boolean; nota?: string | null }[],
  pedidoPorNombre: string | null,
): Promise<void> {
  const { error } = await supabase.rpc('rpc_enex_guardar_repuestos', {
    p_programacion_id: programacionId, p_repuestos: repuestos, p_pedido_por_nombre: pedidoPorNombre,
  })
  if (error) throw new Error(`${error.message} (${error.code ?? ''})`)
}

export async function getEjecucionIdDeProgramacion(programacionId: string): Promise<string | null> {
  const { data, error } = await supabase.from('enex_ejecuciones')
    .select('id').eq('programacion_id', programacionId).maybeSingle()
  if (error) throw error
  return data?.id ?? null
}

export async function duplicarPeriodo(anioOrigen: number, mesOrigen: number, anioDest: number, mesDest: number) {
  const { data, error } = await supabase.rpc('rpc_enex_duplicar_periodo', {
    p_anio_origen: anioOrigen, p_mes_origen: mesOrigen, p_anio_dest: anioDest, p_mes_dest: mesDest,
  })
  if (error) throw error
  return data as { success: boolean; copiadas: number }
}

/** Sube el certificado de calibración firmado (PDF) y devuelve su URL pública. */
export async function subirCertificadoFirmado(pdf: Blob, programacionId: string, fecha: string): Promise<string> {
  const path = `enex-informes/${fecha.slice(0, 4)}/certificado-firmado_${fecha}_${programacionId}_${Date.now()}.pdf`
  const { error } = await supabase.storage.from('documentos').upload(path, pdf, { contentType: 'application/pdf', upsert: false })
  if (error) throw error
  return supabase.storage.from('documentos').getPublicUrl(path).data.publicUrl
}

/**
 * Cierra la calibración con el certificado firmado: queda cumplida, con su
 * número, y ese PDF es el informe oficial. Si el servicio ya estaba registrado
 * se completa el mismo. Repetirla con la misma URL no cambia nada.
 */
export async function cerrarConCertificado(p: {
  programacionId: string; url: string; fecha: string; firmante: string; ejecutor?: string | null; reemplazar?: boolean
  /** Archivos anteriores de este mismo teléfono que este viene a corregir. */
  previas?: string[]
}): Promise<void> {
  const leer = () => supabase.from('enex_ejecuciones').select('id, firma_mandante_url')
    .eq('programacion_id', p.programacionId).maybeSingle()
  const { data: antes, error: e1 } = await leer()
  if (e1) throw e1
  const actual = antes?.firma_mandante_url as string | null | undefined
  if (actual && actual !== p.url && !p.reemplazar && !p.previas?.includes(actual)) {
    throw new Error('Esta calibración ya está firmada en el sistema: puedes descartar este envío')
  }
  await registrarEjecucion({
    programacionId: p.programacionId, fecha: p.fecha, ejecutor: p.ejecutor?.trim() || null,
    firmaMandanteUrl: p.url, firmanteMandante: p.firmante.trim(),
  })
  const { data: ej, error: e2 } = await leer()
  if (e2) throw e2
  if (!ej) throw new Error('La calibración no quedó registrada: reintenta')
  const { error: e3 } = await supabase.rpc('rpc_enex_guardar_informe_pdf', { p_ejecucion_id: ej.id, p_url: p.url })
  if (e3) throw e3
}

// Firma del mandante / evidencias → buckets públicos existentes
export async function subirFirmaMandante(dataUrl: string): Promise<string> {
  const bin = dataUrl.split(',')[1]
  const bytes = Uint8Array.from(atob(bin), (c) => c.charCodeAt(0))
  const path = `enex-firmas/${Date.now()}_${Math.floor(Math.random() * 1e6)}.png`
  const { error } = await supabase.storage.from('calama-firmas').upload(path, bytes, { contentType: 'image/png' })
  if (error) throw error
  return supabase.storage.from('calama-firmas').getPublicUrl(path).data.publicUrl
}

export async function subirEvidenciaEnex(file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? 'jpg'
  const path = `enex/${Date.now()}_${Math.floor(Math.random() * 1e6)}.${ext}`
  const { error } = await supabase.storage.from('evidencias-verificacion').upload(path, file, {
    contentType: file.type || 'image/jpeg',
  })
  if (error) throw error
  return supabase.storage.from('evidencias-verificacion').getPublicUrl(path).data.publicUrl
}

// ── Pautas (checklists) — motor MIG207 ────────────────────────────────────
export type TipoCampo = 'ok_nook' | 'medicion' | 'si_no' | 'texto'
export type Periodicidad = 'trimestral' | 'mensual' | 'anual' | 'semestral' | 'requerimiento'

export type EnexPauta = {
  id: string
  codigo: string
  nombre: string
  tipo_servicio: TipoServicio
  aplica_tipos: string[]
  linea: string | null
  version: number
  es_borrador: boolean
  activo: boolean
}
export type EnexPautaItem = {
  id: string
  pauta_id: string
  bloque: string
  bloque_orden: number
  orden: number
  codigo: string | null
  descripcion: string
  periodicidad: Periodicidad
  tipo_campo: TipoCampo
  unidad: string | null
  valor_referencia: number | null
  tolerancia_min: number | null
  tolerancia_max: number | null
  requiere_foto: boolean
  obligatorio: boolean
  // Actividad crítica (MIG238): exige foto del antes y del después en terreno.
  critico: boolean
  activo: boolean
}

export const TIPO_CAMPO_LABEL: Record<TipoCampo, string> = {
  ok_nook: 'OK / NO OK', medicion: 'Medición (valor)', si_no: 'Sí / No', texto: 'Texto libre',
}

export async function getPautas(): Promise<EnexPauta[]> {
  const { data, error } = await supabase.from('enex_pautas').select('*').eq('activo', true).order('tipo_servicio').order('codigo')
  if (error) throw error
  return (data ?? []) as EnexPauta[]
}
export async function getPautaItems(pautaId: string): Promise<EnexPautaItem[]> {
  const { data, error } = await supabase.from('enex_pauta_items').select('*')
    .eq('pauta_id', pautaId).eq('activo', true).order('bloque_orden').order('orden')
  if (error) throw error
  return (data ?? []) as EnexPautaItem[]
}
export async function guardarPauta(p: {
  id?: string | null; codigo: string; nombre: string; tipoServicio: TipoServicio
  aplicaTipos: string[]; linea?: string | null; esBorrador?: boolean
}) {
  const { data, error } = await supabase.rpc('rpc_enex_pauta_guardar', {
    p_id: p.id ?? null, p_codigo: p.codigo, p_nombre: p.nombre, p_tipo_servicio: p.tipoServicio,
    p_aplica_tipos: p.aplicaTipos, p_linea: p.linea ?? null, p_es_borrador: p.esBorrador ?? true,
  })
  if (error) throw error
  return data as { success: boolean; pauta_id: string }
}
export async function guardarPautaItem(p: {
  id?: string | null; pautaId: string; bloque: string; bloqueOrden: number; orden: number
  codigo?: string | null; descripcion: string; periodicidad: Periodicidad; tipoCampo: TipoCampo
  unidad?: string | null; valorReferencia?: number | null; toleranciaMin?: number | null
  toleranciaMax?: number | null; requiereFoto?: boolean; obligatorio?: boolean; critico?: boolean
}) {
  const { data, error } = await supabase.rpc('rpc_enex_pauta_item_guardar', {
    p_id: p.id ?? null, p_pauta_id: p.pautaId, p_bloque: p.bloque, p_bloque_orden: p.bloqueOrden,
    p_orden: p.orden, p_codigo: p.codigo ?? null, p_descripcion: p.descripcion,
    p_periodicidad: p.periodicidad, p_tipo_campo: p.tipoCampo, p_unidad: p.unidad ?? null,
    p_valor_referencia: p.valorReferencia ?? null, p_tolerancia_min: p.toleranciaMin ?? null,
    p_tolerancia_max: p.toleranciaMax ?? null, p_requiere_foto: p.requiereFoto ?? false,
    p_obligatorio: p.obligatorio ?? true, p_critico: p.critico ?? false,
  })
  if (error) throw error
  return data as { success: boolean; item_id: string }
}
export async function eliminarPautaItem(itemId: string) {
  const { error } = await supabase.rpc('rpc_enex_pauta_item_eliminar', { p_item_id: itemId })
  if (error) throw error
}

// ── Ejecución en terreno (MIG208) ─────────────────────────────────────────
export type EnexPendiente = {
  /** [MIG777] Lo asigna el servidor al crearse la ejecución (null hasta que sube). */
  numero_servicio?: string | null
  programacion_id: string
  periodo_anio: number
  periodo_mes: number
  tipo_servicio: TipoServicio
  fecha_programada: string | null
  instalacion_id: string
  instalacion: string
  instalacion_tipo: string
  patente: string | null
  linea: string | null
  faena_id: string
  faena_codigo: string
  faena: string
  pauta_id: string | null
  pauta_nombre: string | null
  pauta_borrador: boolean | null
  pauta_items: number
  ejecucion_id: string | null
  estado: string | null
  cumplida: boolean
  // MIG234: el punto+servicio ya tiene otra ejecución en el mismo trimestre → recobro.
  es_recobro: boolean
  // [MIG651] Camión por asignar / creado en terreno / no se hizo (pedido ESM).
  es_comodin?: boolean | null
  origen?: 'plan' | 'terreno' | null
  por_reprogramar_at?: string | null
  por_reprogramar_motivo?: string | null
  // Solo en el teléfono: creado sin señal, todavía no llega al servidor.
  local?: boolean
}

export type EnexItemResultado = {
  pauta_item_id: string
  resultado?: string | null       // ok/no_ok/na/si/no
  valor_medicion?: string | null
  foto_url?: string | null
  // Actividades críticas (MIG238): foto del antes y del después.
  foto_antes_url?: string | null
  foto_despues_url?: string | null
  // [MIG265] Todo ítem lleva antes/después y admite varias fotos de cada uno.
  fotos_antes?: string[]
  fotos_despues?: string[]
  observacion?: string | null
}

export async function getTerrenoPendientes(anio: number, mes: number): Promise<EnexPendiente[]> {
  const { data, error } = await supabase.from('v_enex_terreno_pendientes').select('*')
    .eq('periodo_anio', anio).eq('periodo_mes', mes)
  if (error) throw error
  return (data ?? []) as EnexPendiente[]
}

/**
 * Un servicio puntual, sin filtrar por período. La pantalla de ejecución lo
 * buscaba solo dentro del mes en curso: un trabajo de julio abierto el 2 de
 * agosto se quedaba en «Cargando servicio…» para siempre.
 */
export async function getPendientePorId(programacionId: string): Promise<EnexPendiente | null> {
  const { data, error } = await supabase.from('v_enex_terreno_pendientes').select('*')
    .eq('programacion_id', programacionId).maybeSingle()
  if (error) throw error
  return (data ?? null) as EnexPendiente | null
}

// ── Cambio de programa en terreno (MIG651) ──────────────────────────────────
// Todo esto viaja por la cola del teléfono (puede pasar sin señal), por eso los
// RPC son idempotentes y el id de un servicio nuevo lo genera el teléfono.

/** Patente del camión que se calibra (y, si no existía, el servicio). */
export async function terrenoCamion(p: {
  programacionId: string; patente: string; faenaId?: string | null; fecha?: string | null; motivo?: string | null
}) {
  const { data, error } = await supabase.rpc('rpc_enex_terreno_camion', {
    p_programacion_id: p.programacionId, p_patente: p.patente,
    p_faena_id: p.faenaId ?? null, p_fecha: p.fecha ?? null, p_motivo: p.motivo ?? null,
  })
  if (error) throw error
  return data as { success: boolean; instalacion_id: string; patente: string; camion_nuevo: boolean }
}

/** Servicio que no estaba planificado (otra zona, otro punto). */
export async function terrenoServicio(p: {
  programacionId: string; instalacionId: string; tipoServicio: TipoServicio; fecha: string; motivo?: string | null
}) {
  const { error } = await supabase.rpc('rpc_enex_terreno_servicio', {
    p_programacion_id: p.programacionId, p_instalacion_id: p.instalacionId,
    p_tipo_servicio: p.tipoServicio, p_fecha: p.fecha, p_motivo: p.motivo ?? null,
  })
  if (error) throw error
}

/**
 * [MIG790] Orden de trabajo de emergencia creada en terreno (idempotente: el id
 * lo genera el teléfono). Si el lugar no está en la base, `lugar` es su nombre y
 * `instalacionId` un id nuevo del teléfono: el servidor crea el lugar.
 */
export async function terrenoOt(p: {
  programacionId: string; instalacionId: string; faenaId: string; lugar?: string | null; fecha: string; motivo: string
}): Promise<void> {
  const { error } = await supabase.rpc('rpc_enex_terreno_ot', {
    p_programacion_id: p.programacionId, p_instalacion_id: p.instalacionId, p_faena_id: p.faenaId,
    p_lugar: p.lugar ?? null, p_fecha: p.fecha, p_motivo: p.motivo,
  })
  if (error) throw error
}

/** Inicio Seguro saltado tras un cambio de tarea: motivo, quién (sesión) y hora. Idempotente por id. */
export async function omitirInicioSeguro(p: { id: string; programacionId: string; motivo: string; omitidoAt: string }): Promise<void> {
  const { error } = await supabase.rpc('rpc_inicio_seguro_omitir', {
    p_id: p.id, p_programacion_id: p.programacionId, p_motivo: p.motivo, p_omitido_at: p.omitidoAt,
  })
  if (error) throw error
}

/** «No se hizo»: queda por reprogramar con el motivo (o se deshace). */
export async function porReprogramar(programacionId: string, motivo: string | null, deshacer = false) {
  const { error } = await supabase.rpc('rpc_enex_por_reprogramar', {
    p_programacion_id: programacionId, p_motivo: motivo, p_deshacer: deshacer,
  })
  if (error) throw error
}

/** Lomas: la zona planificada no se hizo (hacer=false) o se hace hoy (hacer=true). */
export async function zonaTerreno(lugarId: string, fecha: string, hacer: boolean, motivo: string | null) {
  const { error } = await supabase.rpc('rpc_enex_zona_terreno', {
    p_lugar_id: lugarId, p_fecha: fecha, p_hacer: hacer, p_motivo: motivo,
  })
  if (error) throw error
}

export type EnexTerrenoInstalacion = {
  instalacion_id: string
  instalacion: string
  instalacion_tipo: string
  patente: string | null
  linea: string | null
  area: string | null
  es_comodin: boolean
  faena_id: string
  faena_codigo: string
  faena: string
  pauta_mantencion_id: string | null
  pauta_calibracion_id: string | null
  /** [MIG790] Pauta de la orden de trabajo de emergencia (null antes de aplicar la migración). */
  pauta_ot_id?: string | null
}

export async function getTerrenoInstalaciones(): Promise<EnexTerrenoInstalacion[]> {
  const { data, error } = await supabase.from('v_enex_terreno_instalaciones').select('*')
  if (error) throw error
  return (data ?? []) as EnexTerrenoInstalacion[]
}

export async function getLugarItemsTodas(): Promise<EnexLugarItem[]> {
  const { data, error } = await supabase.from('v_enex_pauta_lugar_items').select('*')
    .order('area').order('lugar_orden').order('orden')
  if (error) throw error
  return (data ?? []) as EnexLugarItem[]
}

export async function getEjecucionItems(ejecucionId: string) {
  const { data, error } = await supabase.from('v_enex_ejecucion_items').select('*').eq('ejecucion_id', ejecucionId)
  if (error) throw error
  return data ?? []
}

export async function ejecutarPauta(p: {
  programacionId: string; items: EnexItemResultado[]
  otNumero?: string | null; ejecutor?: string | null; observacion?: string | null
  fecha?: string | null; evidenciaUrls?: string[] | null
  firmaTecnicoUrl?: string | null; tecnicoNombre?: string | null
  firmaMandanteUrl?: string | null; firmanteMandante?: string | null
  clientUuid?: string | null
  // [MIG265] Tiempo medido por la app de terreno.
  inicioAt?: string | null; finAt?: string | null; duracionSegundos?: number | null
  /**
   * [MIG267] La app manda el estado completo de lo que tiene en pantalla, así
   * que lo que llega vacío se vacía: una foto mal sacada sale del informe y una
   * actividad desmarcada deja de figurar. Sin esto, el servidor solo suma.
   * Las firmas nunca se borran por esta vía.
   */
  reemplazar?: boolean
}) {
  const { data, error } = await supabase.rpc('rpc_enex_ejecutar_pauta', {
    p_programacion_id: p.programacionId, p_items: p.items,
    p_ot_numero: p.otNumero ?? null, p_ejecutor: p.ejecutor ?? null, p_observacion: p.observacion ?? null,
    p_fecha: p.fecha ?? null, p_evidencia_urls: p.evidenciaUrls ?? null,
    p_firma_tecnico_url: p.firmaTecnicoUrl ?? null, p_tecnico_nombre: p.tecnicoNombre ?? null,
    p_firma_mandante_url: p.firmaMandanteUrl ?? null, p_firmante_mandante: p.firmanteMandante ?? null,
    p_client_uuid: p.clientUuid ?? null,
    p_inicio_at: p.inicioAt ?? null, p_fin_at: p.finAt ?? null,
    p_duracion_segundos: p.duracionSegundos ?? null,
    p_reemplazar: p.reemplazar ?? false,
  })
  if (error) throw error
  return data as { success: boolean; ejecucion_id: string; estado: string; cumplida: boolean; items: number }
}

// Firma genérica ENEX (técnico o mandante) → bucket público
export const subirFirmaEnex = subirFirmaMandante

// ── Recobros (MIG234) ──────────────────────────────────────────────────────
// 2ª+ atención/calibración del mismo punto/patente dentro del trimestre = recobro.
export type EnexRecobro = {
  ejecucion_id: string
  fecha_ejecucion: string | null
  estado: string
  ot_numero: string | null
  ejecutor: string | null
  programacion_id: string
  tipo_servicio: TipoServicio
  instalacion_id: string
  instalacion: string
  instalacion_tipo: string
  patente: string | null
  linea: string | null
  faena_id: string
  faena_codigo: string
  faena: string
  trimestre_key: number
  trimestre: string
  secuencia: number
  es_recobro: boolean
}

export async function getRecobros(soloRecobros = true): Promise<EnexRecobro[]> {
  let q = supabase.from('v_enex_recobros').select('*').order('fecha_ejecucion', { ascending: false })
  if (soloRecobros) q = q.eq('es_recobro', true)
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as EnexRecobro[]
}

export async function checkRecobro(p: {
  instalacionId: string; tipoServicio: TipoServicio; fecha?: string | null; excluirProgramacion?: string | null
}): Promise<{ previas: number; es_recobro: boolean; trimestre: string }> {
  const { data, error } = await supabase.rpc('rpc_enex_recobro_check', {
    p_instalacion_id: p.instalacionId, p_tipo_servicio: p.tipoServicio,
    p_fecha: p.fecha ?? null, p_excluir_prog: p.excluirProgramacion ?? null,
  })
  if (error) throw error
  return data as { previas: number; es_recobro: boolean; trimestre: string }
}

// ── Reprogramación (MIG234) — registro formato ESM/PILLADO para ENEX ────────
export const REPROG_RESPONSABLE: Record<string, string> = {
  mandante: 'Mandante', operaciones_esm: 'Operaciones ESM', pillado: 'PILLADO',
  cliente: 'Cliente', otro: 'Otro',
}
export const REPROG_CAUSA: Record<string, string> = {
  equipo_no_disponible: 'Equipo/Camión no disponible', prioridad_operacional: 'Prioridad operacional',
  emergencia: 'Emergencia', falta_autorizacion: 'Falta autorización', otro: 'Otro',
}

export type EnexReprogramacion = {
  id: string
  programacion_id: string | null
  faena_id?: string | null
  faena: string | null
  instalacion: string | null
  patente: string | null
  tipo_activo: string | null
  actividad: string | null
  hora_ingreso: string | null
  supervisor_esm: string | null
  tecnicos_pillado: string | null
  fecha_original: string | null
  hora_original: string | null
  semana: string | null
  trimestre: string | null
  responsable: string | null
  causa: string | null
  descripcion: string | null
  nueva_fecha: string | null
  nueva_hora: string | null
  firma_tecnico_url: string | null
  firma_esm_url: string | null
  firma_mandante_url: string | null
  pdf_url: string | null
  creado_por_nombre: string | null
  created_at: string
  /** cambio_tarea = se fue y se hizo otro trabajo a pedido de ESM (MIG658); no es lo mismo que no poder trabajar. */
  origen?: 'formulario' | 'cambio_tarea'
}

export async function reprogramar(p: {
  programacionId: string
  horaIngreso?: string | null; supervisorEsm?: string | null; tecnicosPillado?: string | null
  responsable?: string | null; causa?: string | null; descripcion: string
  semana?: string | null; nuevaFecha?: string | null; nuevaHora?: string | null
  firmaTecnicoUrl?: string | null; firmaEsmUrl?: string | null; firmaMandanteUrl?: string | null
  moverFecha?: boolean
}) {
  const { data, error } = await supabase.rpc('rpc_enex_reprogramar', {
    p_programacion_id: p.programacionId, p_hora_ingreso: p.horaIngreso ?? null,
    p_supervisor_esm: p.supervisorEsm ?? null, p_tecnicos_pillado: p.tecnicosPillado ?? null,
    p_responsable: p.responsable ?? null, p_causa: p.causa ?? null, p_descripcion: p.descripcion,
    p_semana: p.semana ?? null, p_nueva_fecha: p.nuevaFecha ?? null, p_nueva_hora: p.nuevaHora ?? null,
    p_firma_tecnico_url: p.firmaTecnicoUrl ?? null, p_firma_esm_url: p.firmaEsmUrl ?? null,
    p_firma_mandante_url: p.firmaMandanteUrl ?? null, p_mover_fecha: p.moverFecha ?? true,
  })
  if (error) throw error
  return data as { success: boolean; reprogramacion_id: string }
}

export async function getReprogramacion(id: string): Promise<EnexReprogramacion | null> {
  const { data, error } = await supabase.from('v_enex_reprogramaciones').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return (data ?? null) as EnexReprogramacion | null
}

export async function getReprogramaciones(): Promise<EnexReprogramacion[]> {
  const { data, error } = await supabase.from('v_enex_reprogramaciones').select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as EnexReprogramacion[]
}

export async function setReprogramacionPdf(id: string, url: string) {
  const { error } = await supabase.rpc('rpc_enex_reprogramacion_set_pdf', { p_id: id, p_url: url })
  if (error) throw error
}

// ── Plan semanal de trabajo (MIG274) ───────────────────────────────────────
// El trabajo no se hace "toda la pauta de una vez": se reparte por día y por
// área ("lunes 10, Lomas 2, ítems 1.1 a 1.4"). El plan organiza esa semana; el
// KPI del contrato lo sigue midiendo la programación trimestral.
export type EnexPlanEstado = 'borrador' | 'publicado' | 'cerrado'
export type EnexTareaEstado = 'pendiente' | 'en_proceso' | 'hecha' | 'no_realizada'

export const TAREA_ESTADO_LABEL: Record<EnexTareaEstado, string> = {
  pendiente: 'Pendiente', en_proceso: 'En proceso', hecha: 'Hecha', no_realizada: 'No realizada',
}

export type EnexPlan = {
  id: string
  faena_id: string
  semana_inicio: string
  semana_fin: string
  nombre: string | null
  estado: EnexPlanEstado
  observacion: string | null
  created_at: string
}

export type EnexPlanTarea = {
  id: string
  plan_id: string
  faena_id: string
  faena: string
  semana_inicio: string
  semana_fin: string
  plan_estado: EnexPlanEstado
  fecha: string
  area: string | null
  instalacion_id: string | null
  instalacion: string | null
  instalacion_codigo: string | null
  pauta_item_id: string | null
  codigo_item: string | null
  actividad: string | null
  bloque: string | null
  bloque_orden: number | null
  periodicidad: string | null
  tipo_campo: string | null
  alcance: string | null
  comentario: string | null
  estado: EnexTareaEstado
  ejecucion_id: string | null
  orden: number
}

/** Lunes de la semana de una fecha (el plan se ancla al lunes). */
export function lunesDe(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const dow = (dt.getDay() + 6) % 7          // 0 = lunes
  dt.setDate(dt.getDate() - dow)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

export async function getPlanSemana(faenaId: string, semana: string): Promise<EnexPlan | null> {
  const { data, error } = await supabase.from('enex_planes').select('*')
    .eq('faena_id', faenaId).eq('semana_inicio', lunesDe(semana)).maybeSingle()
  if (error) throw error
  return (data ?? null) as EnexPlan | null
}

export async function getPlanTareas(planId: string): Promise<EnexPlanTarea[]> {
  const { data, error } = await supabase.from('v_enex_plan_tareas').select('*')
    .eq('plan_id', planId).order('fecha').order('orden')
  if (error) throw error
  return (data ?? []) as EnexPlanTarea[]
}

/** Tareas de un día (terreno). Solo de planes publicados. */
export async function getPlanTareasDia(fecha: string): Promise<EnexPlanTarea[]> {
  const { data, error } = await supabase.from('v_enex_plan_tareas').select('*')
    .eq('fecha', fecha).eq('plan_estado', 'publicado').order('orden')
  if (error) throw error
  return (data ?? []) as EnexPlanTarea[]
}

export async function crearPlan(p: {
  faenaId: string; semana: string; nombre?: string | null; observacion?: string | null
}) {
  const { data, error } = await supabase.rpc('rpc_enex_plan_guardar', {
    p_faena_id: p.faenaId, p_semana: lunesDe(p.semana),
    p_nombre: p.nombre ?? null, p_observacion: p.observacion ?? null,
  })
  if (error) throw error
  return data as { success: boolean; plan_id: string; semana_inicio: string; semana_fin: string }
}

export type EnexTareaImport = {
  fecha: string
  area?: string | null
  instalacion_id?: string | null
  codigo_item?: string | null
  alcance?: string | null
  comentario?: string | null
}

export async function importarPlanTareas(planId: string, tareas: EnexTareaImport[], reemplazar = true) {
  const { data, error } = await supabase.rpc('rpc_enex_plan_importar', {
    p_plan_id: planId, p_tareas: tareas, p_reemplazar: reemplazar,
  })
  if (error) throw error
  return data as { success: boolean; tareas: number; sin_actividad: number }
}

export async function guardarPlanTarea(p: {
  id?: string | null; planId: string; fecha: string; area?: string | null
  instalacionId?: string | null; pautaItemId?: string | null
  alcance?: string | null; comentario?: string | null; estado?: EnexTareaEstado | null
}) {
  const { data, error } = await supabase.rpc('rpc_enex_plan_tarea_guardar', {
    p_id: p.id ?? null, p_plan_id: p.planId, p_fecha: p.fecha, p_area: p.area ?? null,
    p_instalacion_id: p.instalacionId ?? null, p_pauta_item_id: p.pautaItemId ?? null,
    p_alcance: p.alcance ?? null, p_comentario: p.comentario ?? null, p_estado: p.estado ?? null,
  })
  if (error) throw error
  return data as { success: boolean; tarea_id: string }
}

export async function eliminarPlanTarea(id: string) {
  const { error } = await supabase.rpc('rpc_enex_plan_tarea_eliminar', { p_id: id })
  if (error) throw error
}

export async function cambiarEstadoPlan(planId: string, estado: EnexPlanEstado) {
  const { error } = await supabase.rpc('rpc_enex_plan_estado', { p_plan_id: planId, p_estado: estado })
  if (error) throw error
}

export async function avanceTarea(id: string, estado: EnexTareaEstado, ejecucionId?: string | null) {
  const { error } = await supabase.rpc('rpc_enex_plan_tarea_avance', {
    p_id: id, p_estado: estado, p_ejecucion_id: ejecucionId ?? null,
  })
  if (error) throw error
}

// ── Comentarios y requerimientos al mandante (MIG287) ──────────────────────
// El informe cuenta lo que se hizo; esto cuenta lo que HAY QUE HACER y que
// excede la visita (comprar, autorizar, coordinar). Sale impreso en el mismo
// documento que ESM firma, así que al firmar queda informado de la necesidad.
export type EnexReqTipo = 'comentario' | 'requerimiento'
export type EnexReqPrioridad = 'baja' | 'media' | 'alta'

export const REQ_TIPO_LABEL: Record<EnexReqTipo, string> = {
  requerimiento: 'Requerimiento', comentario: 'Comentario',
}
export const REQ_PRIORIDAD_LABEL: Record<EnexReqPrioridad, string> = {
  alta: 'Alta', media: 'Media', baja: 'Baja',
}

export type EnexRequerimiento = {
  id: string
  ejecucion_id: string
  tipo: EnexReqTipo
  prioridad: EnexReqPrioridad
  titulo: string | null
  descripcion: string
  pauta_item_id: string | null
  plazo: string | null
  orden: number
  item_codigo: string | null
  item_descripcion: string | null
  creado_por_nombre: string | null
  informe_firmado: boolean
  created_at: string
  updated_at: string
}

/** Orden del documento: primero lo que pide acción, y dentro, lo más urgente. */
const ordenReq = (a: EnexRequerimiento, b: EnexRequerimiento) => {
  const t = (r: EnexRequerimiento) => (r.tipo === 'requerimiento' ? 0 : 1)
  const p = (r: EnexRequerimiento) => ({ alta: 0, media: 1, baja: 2 }[r.prioridad] ?? 1)
  return t(a) - t(b) || p(a) - p(b) || a.orden - b.orden
}

export async function getRequerimientos(ejecucionId: string): Promise<EnexRequerimiento[]> {
  const { data, error } = await supabase.from('v_enex_requerimientos').select('*')
    .eq('ejecucion_id', ejecucionId)
  if (error) throw error
  return ((data ?? []) as EnexRequerimiento[]).sort(ordenReq)
}

/** Cuántos lleva cada servicio: la lista de informes muestra el contador. */
export async function getRequerimientosCount(ejecucionIds: string[]): Promise<Record<string, number>> {
  if (ejecucionIds.length === 0) return {}
  const { data, error } = await supabase.from('enex_requerimientos')
    .select('ejecucion_id').in('ejecucion_id', ejecucionIds)
  if (error) throw error
  const out: Record<string, number> = {}
  for (const r of (data ?? []) as { ejecucion_id: string }[]) {
    out[r.ejecucion_id] = (out[r.ejecucion_id] ?? 0) + 1
  }
  return out
}

export async function guardarRequerimiento(p: {
  id?: string | null; ejecucionId: string; tipo: EnexReqTipo; prioridad: EnexReqPrioridad
  titulo?: string | null; descripcion: string; pautaItemId?: string | null; plazo?: string | null
}) {
  const { data, error } = await supabase.rpc('rpc_enex_requerimiento_guardar', {
    p_id: p.id ?? null, p_ejecucion_id: p.ejecucionId, p_tipo: p.tipo, p_prioridad: p.prioridad,
    p_titulo: p.titulo ?? null, p_descripcion: p.descripcion,
    p_pauta_item_id: p.pautaItemId ?? null, p_plazo: p.plazo ?? null, p_orden: null,
  })
  if (error) throw error
  return data as { success: boolean; requerimiento_id: string }
}

export async function eliminarRequerimiento(id: string) {
  const { error } = await supabase.rpc('rpc_enex_requerimiento_eliminar', { p_id: id })
  if (error) throw error
}

// ── Firma remota del mandante (MIG276) ─────────────────────────────────────
// El supervisor de ENEX no siempre está el día del trabajo. Se le manda un link
// con token y firma desde donde esté; recién ahí el servicio cuenta para el KPI.
/** El informe lleva dos firmas: el técnico que ejecutó y quien recibe por ESM. */
export type TipoFirma = 'tecnico' | 'mandante'

export const FIRMA_LABEL: Record<TipoFirma, string> = {
  tecnico: 'Técnico ejecutor (Pillado)',
  mandante: 'Recepción ESM / ENEX',
}

export type EnexFirmaDatos = {
  ok: boolean
  motivo?: 'no_existe' | 'revocado' | 'vencido'
  tipo?: TipoFirma
  ya_firmado?: boolean
  firmante?: string | null
  firmado_at?: string | null
  firma_tecnico_lista?: boolean
  firma_mandante_lista?: boolean
  tecnico_nombre?: string | null
  mandante_nombre?: string | null
  fecha?: string | null
  ot_numero?: string | null
  observacion?: string | null
  tecnico?: string | null
  firma_tecnico_url?: string | null
  instalacion?: string
  faena?: string
  tipo_servicio?: string
  pauta?: string | null
  evidencia_urls?: string[] | null
  actividades?: {
    codigo: string | null; descripcion: string; bloque: string | null
    resultado: string | null; valor: number | null; unidad: string | null
    observacion: string | null
    fotos_antes: string[] | null; fotos_despues: string[] | null
  }[]
  // [MIG287] Lo que se le pide al mandante, a la vista antes de que firme.
  requerimientos?: {
    id: string; tipo: EnexReqTipo; prioridad: EnexReqPrioridad
    titulo: string | null; descripcion: string; plazo: string | null
    item_codigo: string | null; item_descripcion: string | null
  }[]
  datos_servicio?: Record<string, string>
}

/** Crea (o reusa) el link de firma de un servicio, por firmante. */
export async function crearLinkFirma(ejecucionId: string, tipo: TipoFirma): Promise<string> {
  const { data, error } = await supabase.rpc('rpc_enex_firma_link', {
    p_ejecucion_id: ejecucionId, p_tipo: tipo,
  })
  if (error) throw error
  const { token } = data as { token: string }
  return `${window.location.origin}/firma-enex/${token}`
}

export async function getDatosFirma(token: string): Promise<EnexFirmaDatos> {
  const { data, error } = await supabase.rpc('rpc_enex_firma_datos', { p_token: token })
  if (error) throw error
  return data as EnexFirmaDatos
}

export async function registrarFirmaRemota(token: string, nombre: string, firmaDataUrl: string) {
  const { error } = await supabase.rpc('rpc_enex_firma_registrar', {
    p_token: token, p_nombre: nombre, p_firma: firmaDataUrl,
  })
  if (error) throw error
}

// ── [MIG740] Firma del día: un link para todos los servicios de una faena en un día ──
export type EnexFirmaDiaServicio = EnexFirmaDatos & { ejecucion_id: string; ya_firmado: boolean }
export type EnexFirmaDiaDatos = {
  ok: boolean
  motivo?: 'no_existe' | 'revocado' | 'vencido'
  tipo?: TipoFirma
  fecha?: string
  faena?: string
  firmado_at?: string | null
  firmante?: string | null
  excluidas?: { id: string; instalacion: string | null; motivo: string }[]
  servicios?: EnexFirmaDiaServicio[]
}

/** Crea (o reusa) el link de firma de todos los servicios de una faena en un día. */
export async function crearLinkFirmaDia(faenaId: string, fecha: string, tipo: TipoFirma): Promise<{ url: string; servicios: number }> {
  const { data, error } = await supabase.rpc('rpc_enex_firma_dia_link', {
    p_faena_id: faenaId, p_fecha: fecha, p_tipo: tipo,
  })
  if (error) throw error
  const { token, servicios } = data as { token: string; servicios: number }
  return { url: `${window.location.origin}/firma-enex-dia/${token}`, servicios }
}

export async function getDatosFirmaDia(token: string): Promise<EnexFirmaDiaDatos> {
  const { data, error } = await supabase.rpc('rpc_enex_firma_dia_datos', { p_token: token })
  if (error) throw error
  return data as EnexFirmaDiaDatos
}

/** Firma una vez y queda en cada servicio, menos los desmarcados (con motivo). */
export async function registrarFirmaDia(
  token: string, nombre: string, firmaDataUrl: string, excluir: { id: string; motivo: string }[],
): Promise<{ firmados: number; excluidos: number }> {
  const { data, error } = await supabase.rpc('rpc_enex_firma_dia_registrar', {
    p_token: token, p_nombre: nombre, p_firma: firmaDataUrl, p_excluir: excluir,
  })
  if (error) throw error
  return data as { firmados: number; excluidos: number }
}

export async function revocarLinkFirma(ejecucionId: string, tipo?: TipoFirma) {
  const { error } = await supabase.rpc('rpc_enex_firma_revocar', {
    p_ejecucion_id: ejecucionId, p_tipo: tipo ?? null,
  })
  if (error) throw error
}

export const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
export const clp = (n: number | null | undefined) =>
  '$' + Math.round(Number(n || 0)).toLocaleString('es-CL')

// ── Fase 3: reporte de servicio / certificado de calibración (por ejecución) ──
export type EnexReporteItem = {
  id: string
  resultado: string | null
  valor_medicion: number | null
  dentro_tolerancia: boolean | null
  foto_url: string | null
  // [MIG265] Evidencia del antes y del después de cada actividad.
  fotos_antes: string[] | null
  fotos_despues: string[] | null
  observacion: string | null
  item: {
    id?: string
    bloque: string | null; bloque_orden: number | null; orden: number | null
    codigo: string | null; descripcion: string; tipo_campo: string | null
    unidad: string | null; valor_referencia: string | null
    tolerancia_min: number | null; tolerancia_max: number | null
    periodicidad?: string | null; critico?: boolean | null; requiere_foto?: boolean | null
  } | null
}

export type EnexReporte = {
  id: string
  estado: string
  fecha_ejecucion: string | null
  ot_numero: string | null
  numero_servicio?: string | null
  ejecutor: string | null
  observacion: string | null
  evidencia_urls: string[] | null
  firma_tecnico_url: string | null
  tecnico_nombre: string | null
  firma_mandante_url: string | null
  firmante_mandante_nombre: string | null
  firmante_mandante_at: string | null
  informe_pdf_url?: string | null
  // [MIG265] Tiempo real medido por la app de terreno.
  inicio_at: string | null
  fin_at: string | null
  duracion_segundos: number | null
  pauta_id: string | null
  programacion: {
    tipo_servicio: string
    fecha_programada: string | null
    periodo_anio: number
    periodo_mes: number
    instalacion: {
      nombre: string; codigo: string | null; tipo: string | null
      linea: string | null; patente: string | null
      faena: { nombre: string; codigo: string | null } | null
    } | null
  } | null
  pauta: { codigo: string | null; nombre: string; tipo_servicio: string | null; version: number | null } | null
  programacion_id?: string | null
}

/** Lo que el informe muestra del inicio seguro (MIG735): quién trabajó y con qué resguardos. */
export type EnexReporteSeguridad = {
  estado: string
  tarea: string | null
  cuadrilla: { nombre: string }[]
  art: string | null
  bloqueos: number
  retiros: number
  /** Bloqueos con foto de energía cero: sin ella el informe no puede afirmarla. */
  energia_cero?: number
  sin_bloqueo_motivo: string | null
  controles: number
  solicitado_at: string | null
  decidido_at: string | null
  aprobador: string | null
  /** [19-12-2026] Evidencia del control de energías: bloqueo, energía cero y retiro. */
  fotos?: { url: string; titulo: string }[]
  /** [MIG790] Solo visita de verificación: no se intervino nada. */
  solo_visita?: boolean
}

export async function getEjecucionReporte(id: string): Promise<{
  reporte: EnexReporte | null; items: EnexReporteItem[]; requerimientos: EnexRequerimiento[]
  seguridad: EnexReporteSeguridad | null
}> {
  const { data, error } = await supabase
    .from('enex_ejecuciones')
    .select(`*,
      programacion:enex_programaciones(tipo_servicio, fecha_programada, periodo_anio, periodo_mes,
        instalacion:enex_instalaciones(nombre, codigo, tipo, linea, patente,
          faena:enex_faenas(nombre, codigo))),
      pauta:enex_pautas(codigo, nombre, tipo_servicio, version)`)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) return { reporte: null, items: [], requerimientos: [], seguridad: null }
  const { data: items, error: e2 } = await supabase
    .from('enex_ejecucion_items')
    .select(`id, resultado, valor_medicion, dentro_tolerancia, foto_url, observacion,
      fotos_antes, fotos_despues,
      item:enex_pauta_items(id, bloque, bloque_orden, orden, codigo, descripcion, tipo_campo,
        unidad, valor_referencia, tolerancia_min, tolerancia_max, periodicidad, critico, requiere_foto)`)
    .eq('ejecucion_id', id)
  if (e2) throw e2

  // El informe refleja lo que hicieron en terreno: los ítems de la pauta que no
  // se tocaron no van al documento del mandante.
  const ejecutados = ((items ?? []) as unknown as EnexReporteItem[]).sort((a, b) =>
    (a.item?.bloque_orden ?? 99) - (b.item?.bloque_orden ?? 99) || (a.item?.orden ?? 999) - (b.item?.orden ?? 999))

  // [MIG287] Los comentarios y requerimientos son parte del documento firmable.
  const requerimientos = await getRequerimientos(id)
  const seguridad = await getSeguridadReporte((data as { programacion_id?: string | null }).programacion_id ?? null)

  return { reporte: data as unknown as EnexReporte, items: ejecutados, requerimientos, seguridad }
}

/**
 * [03-12-2026] El inicio seguro del servicio, para el informe: la cuadrilla con
 * nombre (antes el informe solo decía «Supervisor Terreno» y tres RUT), la ART
 * y el control de energías aprobado. Nunca rompe el informe: si no hay inicio
 * seguro o RLS no lo deja leer, la sección simplemente no sale.
 */
type BloqueoGuardado = { punto?: string; foto_bloqueo?: string | null; foto_energia_cero?: string | null; foto_retiro?: string | null }

/** Las fotos del bloqueo ya se sacan en el inicio seguro; el informe no las mostraba. */
export function fotosDeBloqueo(bloqueos: unknown[] | null, retiros: unknown[] | null): { url: string; titulo: string }[] {
  const par = (url: string | null | undefined, que: string, punto?: string) =>
    url ? [{ url, titulo: punto ? `${que} · ${punto}` : que }] : []
  return [
    ...((bloqueos ?? []) as BloqueoGuardado[]).flatMap((b) => [
      ...par(b?.foto_bloqueo, 'Bloqueo', b?.punto), ...par(b?.foto_energia_cero, 'Energía cero', b?.punto)]),
    ...((retiros ?? []) as BloqueoGuardado[]).flatMap((b) => par(b?.foto_retiro, 'Retiro del bloqueo', b?.punto)),
  ]
}

async function getSeguridadReporte(programacionId: string | null): Promise<EnexReporteSeguridad | null> {
  if (!programacionId) return null
  try {
    const { data } = await supabase
      .from('enex_inicio_seguro')
      // '*': trae solo_visita (MIG790) sin romper el informe si la columna aún no existe.
      .select('*')
      .eq('programacion_id', programacionId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!data) return null
    const r = data as {
      estado: string; tarea: string | null; cuadrilla: { nombre?: string }[] | null
      art: { texto?: string } | null; bloqueos: unknown[] | null; retiro_bloqueos: unknown[] | null
      sin_bloqueo_motivo: string | null; psgcc: unknown[] | null
      solicitado_at: string | null; decidido_at: string | null; decidido_por: string | null
      solo_visita?: boolean | null
    }
    let aprobador: string | null = null
    if (r.decidido_por) {
      const { data: p } = await supabase.from('usuarios_perfil')
        .select('nombre_completo').eq('id', r.decidido_por).maybeSingle()
      aprobador = (p as { nombre_completo?: string } | null)?.nombre_completo ?? null
    }
    return {
      estado: r.estado, tarea: r.tarea,
      cuadrilla: (r.cuadrilla ?? []).filter((c) => c?.nombre).map((c) => ({ nombre: c.nombre! })),
      art: r.art?.texto ?? null,
      bloqueos: r.bloqueos?.length ?? 0, retiros: r.retiro_bloqueos?.length ?? 0,
      sin_bloqueo_motivo: r.sin_bloqueo_motivo, controles: r.psgcc?.length ?? 0, solo_visita: !!r.solo_visita,
      solicitado_at: r.solicitado_at, decidido_at: r.decidido_at, aprobador,
      energia_cero: ((r.bloqueos ?? []) as BloqueoGuardado[]).filter((b) => b?.foto_energia_cero).length,
      fotos: fotosDeBloqueo(r.bloqueos, r.retiro_bloqueos),
    }
  } catch { return null }
}

// ── [MIG588] Editar el informe completo desde la web ────────────────────────
// Encabezado, actividades y fotos. Lo que se manda de cada actividad reemplaza
// lo que había (una foto que no viaja sale del informe); una actividad que va
// vacía se borra. Se puede mientras ESM no haya firmado; deja el PDF para rehacer.
export type EnexInformeItemEdit = {
  pauta_item_id: string
  resultado: string | null
  valor_medicion: string | null
  observacion: string | null
  fotos_antes: string[]
  fotos_despues: string[]
}

export async function guardarInformeEnex(p: {
  ejecucionId: string
  fecha: string | null
  otNumero: string | null
  ejecutor: string | null
  observacion: string | null
  evidenciaUrls: string[]
  items: EnexInformeItemEdit[]
}): Promise<{ actividades: number; borradas: number }> {
  const { data, error } = await supabase.rpc('rpc_enex_informe_guardar', {
    p_ejecucion_id: p.ejecucionId,
    p_fecha: p.fecha,
    p_ot_numero: p.otNumero,
    p_ejecutor: p.ejecutor,
    p_observacion: p.observacion,
    p_evidencia_urls: p.evidenciaUrls,
    p_items: p.items,
  })
  if (error) throw error
  const r = (data ?? {}) as { actividades?: number; borradas?: number }
  return { actividades: r.actividades ?? 0, borradas: r.borradas ?? 0 }
}

/** Sube una foto agregada desde la oficina: comprimida y en JPEG (HEIC incluida). */
export async function subirFotoInformeEnex(file: File): Promise<string> {
  const { compressImage } = await import('@/lib/image/compress')
  const blob = await compressImage(file, { maxDim: 1600, quality: 0.75 })
  const esJpeg = blob.type === 'image/jpeg'
  const nombre = esJpeg ? 'foto.jpg' : file.name
  return subirEvidenciaEnex(new File([blob], nombre, { type: blob.type || file.type || 'image/jpeg' }))
}

// ── Planificación diaria (MIG590) ──────────────────────────────────────────
// La Gantt de /dashboard/enex/planificacion lee y escribe las MISMAS
// programaciones que el mantenedor ve por fecha en /m/enex.

/**
 * Panel de varios meses que pueden cruzar el año (Nov–Ene).
 * [MIG742 · MIG790] Las obras civiles y las OT de emergencia quedan fuera (KPI,
 * informes del contrato) salvo que se pidan: la Gantt y el correo del plan
 * semanal sí las muestran (`incluirObraCivil` = incluir lo que va fuera del KPI).
 */
export async function getPanelVentana(meses: { anio: number; mes: number }[], faenaId?: string,
  opts: { incluirObraCivil?: boolean } = {}): Promise<EnexPanelRow[]> {
  if (meses.length === 0) return []
  let q = supabase.from('v_enex_panel_mensual').select('*')
    .or(meses.map((m) => `and(periodo_anio.eq.${m.anio},periodo_mes.eq.${m.mes})`).join(','))
  if (faenaId) q = q.eq('faena_id', faenaId)
  if (!opts.incluirObraCivil) q = q.not('tipo_servicio', 'in', FILTRO_FUERA_KPI)
  const { data, error } = await q.limit(5000)
  if (error) throw error
  return (data ?? []) as EnexPanelRow[]
}

export async function moverProgramacion(programacionId: string, fecha: string) {
  const { error } = await supabase.rpc('rpc_enex_mover_programacion', { p_programacion_id: programacionId, p_fecha: fecha })
  if (error) throw error
}

// ── [MIG658] Cambio de tarea por instrucción de ESM ─────────────────────────
// ESM saca una tarea programada y pide otra. La desplazada se reprograma dentro
// del trimestre, o sale del KPI solo con el correo del ADC (KPI V8, Consid. 1).
export type CambioDestino = 'reprogramada' | 'pendiente_adc' | 'justificada_adc'
export const CAMBIO_DESTINO_TXT: Record<CambioDestino, string> = {
  reprogramada: 'Reprogramada', pendiente_adc: 'Esperando correo del ADC', justificada_adc: 'Justificada por ADC (fuera del KPI)',
}
export type CambioReemplazo = { programacion_id: string } | { instalacion_id: string; tipo_servicio: TipoServicio } | { patente: string }

export async function registrarCambioTarea(p: {
  programacionId: string; solicitante: string; motivo: string; destino: CambioDestino
  nuevaFecha?: string | null; evidenciaUrl?: string | null; adcNombre?: string | null; adcUrl?: string | null
  reemplazos: CambioReemplazo[]
}) {
  const { data, error } = await supabase.rpc('rpc_enex_cambio_tarea', {
    p_programacion_id: p.programacionId, p_solicitante: p.solicitante, p_motivo: p.motivo, p_destino: p.destino,
    p_nueva_fecha: p.nuevaFecha ?? null, p_evidencia_url: p.evidenciaUrl ?? null,
    p_adc_nombre: p.adcNombre ?? null, p_adc_url: p.adcUrl ?? null, p_reemplazos: p.reemplazos,
  })
  if (error) throw error
  return data as { success: boolean; cambio_id: string; reemplazos: number }
}

export async function cambiarDestinoCambio(p: { cambioId: string; destino: CambioDestino; nuevaFecha?: string | null; adcNombre?: string | null; adcUrl?: string | null }) {
  const { error } = await supabase.rpc('rpc_enex_cambio_tarea_destino', {
    p_cambio_id: p.cambioId, p_destino: p.destino, p_nueva_fecha: p.nuevaFecha ?? null,
    p_adc_nombre: p.adcNombre ?? null, p_adc_url: p.adcUrl ?? null,
  })
  if (error) throw error
}

export async function anularCambioTarea(cambioId: string) {
  const { data, error } = await supabase.rpc('rpc_enex_cambio_tarea_anular', { p_cambio_id: cambioId })
  if (error) throw error
  return data as { success: boolean; reemplazos_borrados: number }
}

/** Correo del ADC o captura del pedido (PDF, imagen, .eml/.msg) → documentos/enex-cambios-tarea/. */
export async function subirArchivoCambio(file: File): Promise<string> {
  const ext = (file.name.split('.').pop() ?? 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'
  const path = `enex-cambios-tarea/${new Date().getFullYear()}/${Date.now()}_${Math.floor(Math.random() * 1e6)}.${ext}`
  const { error } = await supabase.storage.from('documentos').upload(path, file, {
    contentType: file.type || 'application/octet-stream', upsert: false,
  })
  if (error) throw error
  return supabase.storage.from('documentos').getPublicUrl(path).data.publicUrl
}

export async function guardarUniversoFaena(faenaId: string, u: { combustible: number | null; lubricante: number | null; camiones: number | null }) {
  const { error } = await supabase.rpc('rpc_enex_faena_universo', {
    p_faena_id: faenaId, p_combustible: u.combustible, p_lubricante: u.lubricante, p_camiones: u.camiones,
  })
  if (error) throw error
}

export async function programarLote(items: { instalacion_id: string; tipo_servicio: TipoServicio; fecha: string; observacion?: string | null; cantidad?: number }[]) {
  const { data, error } = await supabase.rpc('rpc_enex_programar_lote', { p_items: items })
  if (error) throw error
  return data as { success: boolean; creadas: number; omitidas: number }
}

// ── Informe trimestral (consolidado de los informes del período) ───────────
export type EnexItemEjecutado = {
  ejecucion_id: string
  pauta_item_id: string
  item_codigo: string | null
  descripcion: string | null
  bloque: string | null
  periodicidad: string | null
  resultado: string | null
  valor_medicion: number | null
  dentro_tolerancia: boolean | null
  observacion: string | null
  critico: boolean | null
  tipo_campo: string | null
}

export async function getItemsDeEjecuciones(ejecucionIds: string[]): Promise<EnexItemEjecutado[]> {
  if (ejecucionIds.length === 0) return []
  const { data, error } = await supabase.from('v_enex_ejecucion_items')
    .select('ejecucion_id,pauta_item_id,item_codigo,descripcion,bloque,periodicidad,resultado,valor_medicion,dentro_tolerancia,observacion,critico,tipo_campo')
    .in('ejecucion_id', ejecucionIds).limit(10000)
  if (error) throw error
  return (data ?? []) as EnexItemEjecutado[]
}

// [MIG679] Puntos de pauta malos o fuera de tolerancia, para el informe semanal.
export async function getHallazgosDeEjecuciones(ejecucionIds: string[]) {
  if (ejecucionIds.length === 0) return []
  const { data, error } = await supabase.from('v_enex_ejecucion_items')
    .select('ejecucion_id,pauta_item_id,descripcion,observacion,foto_url,foto_antes_url,foto_despues_url')
    .in('ejecucion_id', ejecucionIds)
    .or('resultado.in.(no_ok,no),dentro_tolerancia.eq.false')
    .limit(2000)
  if (error) throw error
  return (data ?? []).map((h) => ({
    ejecucion_id: h.ejecucion_id as string, pauta_item_id: h.pauta_item_id as string,
    descripcion: h.descripcion as string | null, observacion: h.observacion as string | null,
    foto: (h.foto_url ?? h.foto_antes_url ?? h.foto_despues_url ?? null) as string | null,
  }))
}

// [MIG679] Reprogramaciones con fecha original desde ese día (incluye las re-reprogramaciones posteriores).
export async function getReprogramacionesDesde(desde: string): Promise<EnexReprogramacion[]> {
  const { data, error } = await supabase.from('v_enex_reprogramaciones').select('*').gte('fecha_original', desde).limit(1000)
  if (error) throw error
  return (data ?? []) as EnexReprogramacion[]
}

/**
 * Cambios de tarea (MIG658) con destino «reprogramada», en la forma de una reprogramación:
 * la tarea se movió a pedido de ESM aunque no tenga el formulario de reprogramación.
 */
export async function getCambiosReprogramadosDesde(desde: string): Promise<EnexReprogramacion[]> {
  const { data, error } = await supabase
    .from('enex_cambios_tarea')
    .select('id, programacion_id, fecha, motivo, nueva_fecha, solicitante_esm, created_at, enex_programaciones!enex_cambios_tarea_programacion_id_fkey(tipo_servicio, enex_instalaciones(nombre, faena_id))')
    .eq('destino', 'reprogramada').gte('fecha', desde).limit(1000)
  if (error) throw error
  type Fila = {
    id: string; programacion_id: string; fecha: string; motivo: string | null; nueva_fecha: string | null; solicitante_esm: string | null; created_at: string
    enex_programaciones: { tipo_servicio: string; enex_instalaciones: { nombre: string; faena_id: string } | null } | null
  }
  return ((data ?? []) as unknown as Fila[]).map((c) => ({
    id: `cambio:${c.id}`, programacion_id: c.programacion_id,
    faena_id: c.enex_programaciones?.enex_instalaciones?.faena_id ?? null, faena: null,
    instalacion: c.enex_programaciones?.enex_instalaciones?.nombre ?? null, patente: null, tipo_activo: null,
    actividad: c.enex_programaciones?.tipo_servicio ?? null, hora_ingreso: null, supervisor_esm: c.solicitante_esm, tecnicos_pillado: null,
    fecha_original: c.fecha, hora_original: null, semana: null, trimestre: null,
    responsable: 'operaciones_esm', causa: 'Cambio de tarea pedido por ESM', descripcion: c.motivo,
    nueva_fecha: c.nueva_fecha, nueva_hora: null, firma_tecnico_url: null, firma_esm_url: null, firma_mandante_url: null, pdf_url: null,
    creado_por_nombre: null, created_at: c.created_at, origen: 'cambio_tarea' as const,
  }))
}

export type EnvioInformeSemanal = {
  id: string; semana_inicio: string; destinatarios: string[]; copia: string[]
  estado: 'enviando' | 'enviado' | 'error'; enviado_at: string | null; created_at: string
}

// [MIG679] Envíos de la semana y, si no hay, el último, para reutilizar los destinatarios.
export async function getEnviosInformeSemanal(lunes: string): Promise<EnvioInformeSemanal[]> {
  const { data, error } = await supabase.from('enex_informes_semanales')
    .select('id,semana_inicio,destinatarios,copia,estado,enviado_at,created_at')
    .order('created_at', { ascending: false }).limit(50)
  if (error) throw error
  const todos = (data ?? []) as EnvioInformeSemanal[]
  const deSemana = todos.filter((e) => e.semana_inicio === lunes)
  return deSemana.length > 0 ? deSemana : todos.filter((e) => e.estado === 'enviado').slice(0, 1).map((e) => ({ ...e, estado: 'error' as const }))
}

export async function getRequerimientosDeEjecuciones(ejecucionIds: string[]): Promise<EnexRequerimiento[]> {
  if (ejecucionIds.length === 0) return []
  const { data, error } = await supabase.from('v_enex_requerimientos').select('*').in('ejecucion_id', ejecucionIds)
  if (error) throw error
  return ((data ?? []) as EnexRequerimiento[]).sort(ordenReq)
}

export async function getReprogramacionesDeProgramaciones(programacionIds: string[]): Promise<EnexReprogramacion[]> {
  if (programacionIds.length === 0) return []
  const { data, error } = await supabase.from('v_enex_reprogramaciones').select('*')
    .in('programacion_id', programacionIds).order('created_at')
  if (error) throw error
  return (data ?? []) as EnexReprogramacion[]
}

/** Actividades de la pauta (para medir cobertura: qué ítems trimestrales se hicieron). */
export async function getItemsDePautas(pautaIds: string[]): Promise<EnexPautaItem[]> {
  if (pautaIds.length === 0) return []
  const { data, error } = await supabase.from('enex_pauta_items').select('*')
    .in('pauta_id', pautaIds).eq('activo', true).order('bloque_orden').order('orden')
  if (error) throw error
  return (data ?? []) as EnexPautaItem[]
}

export type EnexEjecucionMeta = { id: string; pauta_id: string | null; duracion_segundos: number | null }

export async function getEjecucionesMeta(ejecucionIds: string[]): Promise<EnexEjecucionMeta[]> {
  if (ejecucionIds.length === 0) return []
  const { data, error } = await supabase.from('enex_ejecuciones').select('id,pauta_id,duracion_segundos').in('id', ejecucionIds)
  if (error) throw error
  return (data ?? []) as EnexEjecucionMeta[]
}

// ── Pauta trimestral por lugar (MIG591) ────────────────────────────────────
// Lomas Bayas Lubricantes: 33 actividades por Truck Shop repartidas en
// lugares (housekeeping, TK, sala de microfiltrado, racks). El avance se mide
// por actividad, no por servicio. Planificar con fecha la deja en el «Plan de
// hoy» del mantenedor (sin cambiar su pantalla).
export type EstadoActividad = 'pendiente' | 'planificada' | 'ejecutada' | 'reprogramada' | 'no_aplica'

export type EnexLugarItem = {
  lugar_item_id: string
  lugar_id: string
  faena_id: string
  area: string
  lugar: string
  lugar_observacion: string | null
  instalacion_ids: string[]
  lugar_orden: number
  orden: number
  observacion: string | null
  pauta_item_id: string
  codigo: string
  descripcion: string
  bloque: string
  periodicidad: string
}

export type EnexActividadTrimestre = {
  id: string
  lugar_item_id: string
  trimestre_inicio: string
  estado: EstadoActividad
  fecha_plan: string | null
  fecha_ejecucion: string | null
  ejecucion_id: string | null
  comentario: string | null
  origen: 'manual' | 'informe' | 'planilla'
  // [MIG651] La zona no se hizo en terreno (pedido ESM): espera fecha nueva.
  por_reprogramar_at?: string | null
  por_reprogramar_motivo?: string | null
}

export async function getFaenasConLugares(): Promise<string[]> {
  const { data, error } = await supabase.from('enex_pauta_lugares').select('faena_id').eq('activo', true)
  if (error) throw error
  return Array.from(new Set((data ?? []).map((r: { faena_id: string }) => r.faena_id)))
}

export async function getLugarItems(faenaId: string): Promise<EnexLugarItem[]> {
  const { data, error } = await supabase.from('v_enex_pauta_lugar_items').select('*')
    .eq('faena_id', faenaId).order('area').order('lugar_orden').order('orden')
  if (error) throw error
  return (data ?? []) as EnexLugarItem[]
}

export async function getActividadesTrimestre(lugarItemIds: string[], trimestreInicio: string): Promise<EnexActividadTrimestre[]> {
  if (lugarItemIds.length === 0) return []
  const { data, error } = await supabase.from('enex_trimestre_actividades').select('*')
    .eq('trimestre_inicio', trimestreInicio).in('lugar_item_id', lugarItemIds)
  if (error) throw error
  return (data ?? []) as EnexActividadTrimestre[]
}

export async function setActividadesTrimestre(p: {
  lugarItemIds: string[]; trimestreInicio: string; estado: EstadoActividad; fecha?: string | null; comentario?: string | null
}) {
  const { data, error } = await supabase.rpc('rpc_enex_trimestre_actividad_set', {
    p_lugar_item_ids: p.lugarItemIds, p_trimestre_inicio: p.trimestreInicio, p_estado: p.estado,
    p_fecha: p.fecha ?? null, p_comentario: p.comentario ?? null,
  })
  if (error) throw error
  return data as { success: boolean; actualizadas: number; plan_en_borrador: boolean }
}

export async function sincronizarTrimestre(faenaId: string, trimestreInicio: string) {
  const { data, error } = await supabase.rpc('rpc_enex_trimestre_sincronizar', { p_faena_id: faenaId, p_trimestre_inicio: trimestreInicio })
  if (error) throw error
  return data as { success: boolean; marcadas: number }
}

export async function getInformesPdfDe(ejecucionIds: string[]): Promise<Record<string, string | null>> {
  if (ejecucionIds.length === 0) return {}
  const { data, error } = await supabase.from('enex_ejecuciones').select('id,informe_pdf_url').in('id', ejecucionIds)
  if (error) throw error
  return Object.fromEntries((data ?? []).map((r: { id: string; informe_pdf_url: string | null }) => [r.id, r.informe_pdf_url]))
}
