// Gantt del portal ESM: cálculos puros, sin pantalla ni red.
import type { AvanceContratoEsm, EstadoProgramaEsm, ProgramaEsm } from '@/lib/services/portal-esm'

export type MarcaGantt = { s: ProgramaEsm; clase: EstadoProgramaEsm | 'movido' }
export type FilaGanttEsm = { faena: string; instalacion: string; dias: Map<string, MarcaGantt[]> }

/** Filas instalación × día. Lo hecho otro día deja una marca vacía en la fecha planificada. */
export function filasGantt(servicios: ProgramaEsm[], mes: string): FilaGanttEsm[] {
  const filas = new Map<string, FilaGanttEsm>()
  const poner = (s: ProgramaEsm, fecha: string, clase: MarcaGantt['clase']) => {
    if (!fecha.startsWith(mes)) return
    const clave = `${s.faena}|${s.instalacion}`
    const fila = filas.get(clave) ?? { faena: s.faena, instalacion: s.instalacion, dias: new Map<string, MarcaGantt[]>() }
    fila.dias.set(fecha, [...(fila.dias.get(fecha) ?? []), { s, clase }])
    filas.set(clave, fila)
  }
  for (const s of servicios) {
    poner(s, s.fecha_real ?? s.fecha_plan, s.estado)
    if (s.fecha_real && s.fecha_real !== s.fecha_plan) poner(s, s.fecha_plan, 'movido')
  }
  return Array.from(filas.values()).sort((a, b) => a.faena.localeCompare(b.faena) || a.instalacion.localeCompare(b.instalacion))
}

export function diasDelMes(mes: string): { fecha: string; dia: number; letra: string; finde: boolean }[] {
  const [y, m] = mes.split('-').map(Number)
  return Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, k) => {
    const dow = new Date(Date.UTC(y, m - 1, k + 1)).getUTCDay()
    return { fecha: `${mes}-${String(k + 1).padStart(2, '0')}`, dia: k + 1, letra: 'DLMMJVS'[dow], finde: dow === 0 || dow === 6 }
  })
}

/** Meses con algo planificado o hecho, sin saltos. */
export function mesesPrograma(servicios: ProgramaEsm[], desde: string, hoy: string): string[] {
  const usados = [desde, hoy, ...servicios.flatMap((s) => [s.fecha_plan, s.fecha_real ?? s.fecha_plan])].map((f) => f.slice(0, 7)).filter((m) => m >= desde.slice(0, 7)).sort()
  const [y, m] = usados[0].split('-').map(Number), [y2, m2] = usados[usados.length - 1].split('-').map(Number)
  return Array.from({ length: (y2 - y) * 12 + m2 - m + 1 }, (_, k) => {
    const n = m - 1 + k
    return `${y + Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`
  })
}

/** «Nov 2026 – Ene 2027» a partir del primer día del trimestre. */
export function nombreTrimestre(inicio: string): string {
  const [anio, mes] = inicio.split('-').map(Number)
  const nombre = (m: number) => {
    const texto = new Date(anio, m, 1).toLocaleDateString('es-CL', { month: 'short' }).replace('.', '').slice(0, 3)
    return `${texto.charAt(0).toUpperCase()}${texto.slice(1)} ${new Date(anio, m, 1).getFullYear()}`
  }
  return `${nombre(mes - 1)} – ${nombre(mes + 1)}`
}

/** Camiones calibrados por sobre los que incluye el contrato; nunca negativo. */
export const camionesAdicionales = (a: Pick<AvanceContratoEsm, 'patentes' | 'camiones'>): number =>
  a.camiones ? Math.max(0, a.patentes.length - a.camiones.comprometidos) : 0

/** El trimestre vigente de cada faena, o el anterior si se pide. */
export function avancePeriodo(avance: AvanceContratoEsm[], anterior: boolean): AvanceContratoEsm[] {
  const faenas = Array.from(new Set(avance.map((a) => a.faena)))
  return faenas.flatMap((f) => {
    const propios = avance.filter((a) => a.faena === f).sort((a, b) => b.inicio.localeCompare(a.inicio))
    return propios.slice(anterior ? 1 : 0, anterior ? 2 : 1)
  })
}

export type TotalAvance = { hechos: number; exigidos: number; pct: number }
const sumar = (filas: { realizados: number; comprometidos: number }[]): TotalAvance | null => {
  const hechos = filas.reduce((n, f) => n + f.realizados, 0)
  const exigidos = filas.reduce((n, f) => n + f.comprometidos, 0)
  return exigidos > 0 ? { hechos, exigidos, pct: (100 * hechos) / exigidos } : null
}

/**
 * Fórmula del KPI del contrato (V8): tareas ejecutadas / tareas exigidas. Combustibles y
 * lubricantes van por separado, porque son contratos de faena distintos.
 */
export function avanceGeneral(filas: AvanceContratoEsm[]) {
  const servicios = filas.filter((f) => f.unidad === 'servicios')
  return {
    camiones: sumar(servicios.flatMap((f) => f.camiones ?? [])),
    instalaciones: sumar(servicios.flatMap((f) => f.instalaciones ?? [])),
    combustibles: sumar(servicios),
    lubricantes: sumar(filas.filter((f) => f.unidad === 'actividades')),
  }
}

export type EstadoPunto = { clase: 'firmado' | 'realizado' | 'planificado' | 'pendiente'; fecha: string | null }

/** Estado de un punto del contrato en el trimestre, ubicado por fecha planificada como el avance. */
export function estadoPunto(servicios: ProgramaEsm[], punto: { faena: string; instalacion: string }, tipo: string, inicio: string, hoy: string): EstadoPunto {
  const [anio, mes] = inicio.split('-').map(Number)
  const fin = new Date(Date.UTC(anio, mes + 2, 1)).toISOString().slice(0, 10)
  const propios = servicios
    .filter((s) => s.faena === punto.faena && s.instalacion === punto.instalacion && s.tipo === tipo && s.fecha_plan >= inicio && s.fecha_plan < fin)
    .sort((a, b) => a.fecha_plan.localeCompare(b.fecha_plan))
  const hecho = propios.find((s) => s.estado === 'firmado') ?? propios.find((s) => s.estado === 'por_firmar')
  if (hecho) return { clase: hecho.estado === 'firmado' ? 'firmado' : 'realizado', fecha: hecho.fecha_real }
  const proximo = propios.find((s) => s.fecha_plan >= hoy && s.estado === 'programado')
  return proximo ? { clase: 'planificado', fecha: proximo.fecha_plan } : { clase: 'pendiente', fecha: null }
}
