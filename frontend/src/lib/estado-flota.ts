// ============================================================================
// El vocabulario de estados de flota, en un solo lugar.
// ----------------------------------------------------------------------------
// Antes cada pantalla escribía su propia tabla de códigos. Cuando MIG306 sumó
// 'S' (siniestrado / robado) el listado de Sugerencias lo mostró como una
// píldora gris "S · S" porque su tabla local no lo tenía. Este módulo es la
// única definición: si mañana entra otro código, entra aquí y aparece en
// Sugerencias, en Activos y en la ficha a la vez.
//
// Este es el estado que confirma el planificador cada día en
// /dashboard/flota/sugerencias y que queda en estado_diario_flota. Es el que
// manda: la ficha del equipo (activos.estado) se sincroniza desde él (MIG307).
// ============================================================================

export type EstadoFlotaCodigo =
  | 'A' | 'C' | 'D' | 'H' | 'R' | 'M' | 'T' | 'F' | 'V' | 'U' | 'L' | 'S' | 'B' | 'Q'

export const ESTADO_FLOTA_COLOR: Record<string, string> = {
  A: '#16A34A', // Arrendado
  C: '#15803D', // En contrato
  L: '#4F46E5', // Leasing
  U: '#0891B2', // Uso interno
  D: '#2563EB', // Disponible
  H: '#A855F7', // Habilitación
  R: '#06B6D4', // Recepción
  M: '#F59E0B', // Mantención
  T: '#FB923C', // Taller
  Q: '#DB2777', // Control de calidad
  F: '#DC2626', // Fuera de servicio
  V: '#9333EA', // Venta
  S: '#7F1D1D', // Siniestrado / robado (MIG306)
  B: '#374151', // Vendido (MIG585)
}

export const ESTADO_FLOTA_LABEL: Record<string, string> = {
  A: 'Arrendado',
  C: 'En contrato',
  D: 'Disponible',
  H: 'Habilitación',
  R: 'Recepción',
  M: 'Mantención',
  T: 'Taller',
  Q: 'Control de calidad',
  F: 'Fuera de servicio',
  V: 'Venta',
  U: 'Uso interno',
  L: 'Leasing',
  S: 'Siniestrado / robado',
  B: 'Vendido',
}

// Orden en que se ofrecen al planificador: primero lo comercial, después lo
// transitorio, al final lo excepcional.
export const ESTADO_FLOTA_OPCIONES: EstadoFlotaCodigo[] =
  ['A', 'C', 'D', 'H', 'R', 'M', 'T', 'Q', 'F', 'U', 'L', 'V', 'S', 'B']

// Cómo se traduce el estado del planificador al estado operativo de la ficha.
// Mismo mapeo que rpc_confirmar_estado_dia y rpc_actualizar_estado_diario_manual
// en la base (MIG307). Se replica aquí sólo para explicarlo en pantalla.
export const ESTADO_FLOTA_A_FICHA: Record<string, 'operativo' | 'en_mantenimiento' | 'fuera_servicio'> = {
  M: 'en_mantenimiento', T: 'en_mantenimiento', H: 'en_mantenimiento', Q: 'en_mantenimiento',
  F: 'fuera_servicio', S: 'fuera_servicio',
}

// [MIG585] Estados que NO cuentan en fiabilidad ni disponibilidad: el equipo
// dejó de ser flota operable. Sus días salen del denominador.
//   S siniestrado/robado · V en venta · B vendido (la ficha queda dada de baja)
export const ESTADOS_FUERA_DE_FLOTA = ['S', 'V', 'B'] as const

// Qué equipos cierra el planificador todos los días. Es la misma lista que
// filtra fn_sugerencias_estado_gps en la base: si no está aquí, el equipo NO
// aparece en Sugerencias y su último estado puede ser de hace meses. Mostrarle
// ese código a alguien sería peor que no mostrar nada — una bomba quedaría
// marcada "en Taller" desde mayo.
export const TIPOS_FLOTA_PLANIFICADOR = [
  'camion_cisterna', 'camion', 'camioneta', 'lubrimovil', 'equipo_menor',
] as const

export function esFlotaDelPlanificador(tipo: string | null | undefined): boolean {
  return !!tipo && (TIPOS_FLOTA_PLANIFICADOR as readonly string[]).includes(tipo)
}

export function estadoFlotaLabel(codigo: string | null | undefined): string {
  if (!codigo) return 'Sin estado'
  return ESTADO_FLOTA_LABEL[codigo] ?? codigo
}

export function estadoFlotaColor(codigo: string | null | undefined): string {
  if (!codigo) return '#9CA3AF'
  return ESTADO_FLOTA_COLOR[codigo] ?? '#9CA3AF'
}
