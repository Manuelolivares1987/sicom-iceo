// [MIG742] Nombre del tipo de servicio ENEX, sin dependencias (lo usan el portal
// público, los correos y los PDF). 'obra_civil' = trabajos de OOCC (pintado
// epóxico de piso), fuera del KPI del contrato.
export function labelServicio(t: string | null | undefined): string {
  return t === 'calibracion' ? 'Calibración' : t === 'obra_civil' ? 'Obra civil' : 'Mantención'
}
