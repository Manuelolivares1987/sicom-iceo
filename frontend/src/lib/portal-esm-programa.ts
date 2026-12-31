// Gantt del portal ESM: cálculos puros, sin pantalla ni red.
import type { EstadoProgramaEsm, ProgramaEsm } from '@/lib/services/portal-esm'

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
export const camionesAdicionales = (c: { calibrados: number; contrato: number }): number => Math.max(0, c.calibrados - c.contrato)
