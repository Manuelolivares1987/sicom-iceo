/** Validación del checklist antes de resolver una auditoría de calidad. */

export type ResultadoCierre = 'aprobado' | 'aprobado_con_observaciones' | 'rechazado'

export type PuntoCierre = {
  resultado: 'ok' | 'no_ok' | 'na' | 'pendiente'
  obligatorio: boolean
  critico: boolean
}

/**
 * Motivo por el que el checklist no permite el cierre, o null si lo permite.
 * Un hallazgo NO OK ya está marcado: no cuenta como pendiente. Si no es crítico,
 * se libera con «Aprobar c/observaciones».
 */
export function motivoChecklistNoCierra(
  puntos: PuntoCierre[],
  resultado: ResultadoCierre,
): string | null {
  if (resultado === 'rechazado') return null
  if (puntos.some((p) => p.critico && p.resultado === 'no_ok')) {
    return 'Hay ítems críticos en NO OK: no se puede aprobar.'
  }
  const porMarcar = puntos.filter((p) => p.obligatorio && p.resultado === 'pendiente').length
  if (porMarcar > 0) return `Faltan ${porMarcar} ítem(s) obligatorio(s) por marcar.`

  const hallazgos = puntos.filter((p) => p.obligatorio && p.resultado === 'no_ok').length
  if (resultado === 'aprobado' && hallazgos > 0) {
    return `Hay ${hallazgos} punto(s) obligatorio(s) en NO OK: use «Aprobar c/observaciones».`
  }
  return null
}
