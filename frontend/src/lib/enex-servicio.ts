// [MIG742] Nombre del tipo de servicio ENEX, sin dependencias (lo usan el portal
// público, los correos y los PDF). 'obra_civil' = trabajos de OOCC (pintado
// epóxico de piso), fuera del KPI del contrato.
// [MIG790] 'ot_emergencia' = orden de trabajo de emergencia pedida por ESM:
// fuera del KPI y del avance del contrato, se cobra aparte (otra tarifa).
export function labelServicio(t: string | null | undefined): string {
  return t === 'calibracion' ? 'Calibración'
    : t === 'obra_civil' ? 'Obra civil'
    : t === 'ot_emergencia' ? 'OT emergencia'
    : 'Mantención'
}

/** Tipos que NO cuentan en el KPI ni en el % de avance (espejo de fn_enex_fuera_kpi). */
export const SERVICIOS_FUERA_KPI = ['obra_civil', 'ot_emergencia'] as const

/** ¿Este tipo de servicio va fuera del KPI del contrato? */
export const fueraDelKpi = (t: string | null | undefined): boolean =>
  (SERVICIOS_FUERA_KPI as readonly string[]).includes(t ?? '')

/** Filtro PostgREST: `.not('tipo_servicio', 'in', FILTRO_FUERA_KPI)`. */
export const FILTRO_FUERA_KPI = `(${SERVICIOS_FUERA_KPI.join(',')})`

/** ¿Es una orden de trabajo de emergencia (se cobra aparte)? */
export const esOtEmergencia = (r: { tipo_servicio?: string | null } | null | undefined): boolean =>
  r?.tipo_servicio === 'ot_emergencia'

/** Prefijo del número correlativo (espejo de fn_enex_prefijo_servicio, MIG777/790). */
export function prefijoServicio(t: string | null | undefined): string {
  return t === 'calibracion' ? 'CAL' : t === 'obra_civil' ? 'OC' : t === 'ot_emergencia' ? 'OT' : 'MAN'
}
