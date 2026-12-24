// Cuánto tiempo pasan los equipos en un estado (se usa para 'Q', control de
// calidad). La unidad es el día: estado_diario_flota guarda un estado por
// equipo y día, así que no se puede medir en horas desde aquí.

export type CeldaEstado = { activo_id: string; fecha: string; estado: string }

export type TiempoEnEstado = {
  activo_id: string
  dias: number
  /** Rachas de días seguidos: cada una es un paso por el estado. */
  pasos: number
  promedio: number
  /** Inicio del paso en curso, o null si el equipo ya salió del estado. */
  enCursoDesde: string | null
  diasEnCurso: number
}

const DIA_MS = 86_400_000
const numeroDeDia = (fecha: string) => Date.parse(`${fecha}T00:00:00Z`) / DIA_MS

/**
 * Solo ve lo que trae la matriz: un paso que empezó antes del rango se cuenta
 * desde el primer día del rango.
 */
export function tiemposEnEstado(matriz: CeldaEstado[], estado: string): TiempoEnEstado[] {
  const fechas = new Map<string, Set<string>>()
  let ultimoDia = ''
  for (const c of matriz) {
    const f = c.fecha.slice(0, 10)
    if (f > ultimoDia) ultimoDia = f
    if (c.estado !== estado) continue
    fechas.set(c.activo_id, (fechas.get(c.activo_id) ?? new Set<string>()).add(f))
  }

  return Array.from(fechas, ([activo_id, set]) => {
    const dias = Array.from(set).sort()
    const inicios = dias.filter((f, i) => i === 0 || numeroDeDia(f) - numeroDeDia(dias[i - 1]) > 1)
    const enCurso = dias[dias.length - 1] === ultimoDia
    const desde = enCurso ? inicios[inicios.length - 1] : null
    return {
      activo_id,
      dias: dias.length,
      pasos: inicios.length,
      promedio: dias.length / inicios.length,
      enCursoDesde: desde,
      diasEnCurso: desde ? numeroDeDia(ultimoDia) - numeroDeDia(desde) + 1 : 0,
    }
  }).sort((a, b) => b.diasEnCurso - a.diasEnCurso || b.dias - a.dias)
}
