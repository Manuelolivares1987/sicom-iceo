// Gantt y subidas del portal ESM: cálculos puros, sin pantalla ni red.
//
// Una SUBIDA es un día en que se va a una faena, tenga uno o varios servicios.
//   · Planificada: día con al menos un servicio del programa en esa faena.
//   · Ejecutada: día con al menos un servicio realizado (con firma o informe).
// SICOM no lleva un registro aparte de ingresos a faena: lo ejecutado se prueba con informes.
import type { EstadoProgramaEsm, ProgramaEsm } from '@/lib/services/portal-esm'

export type EstadoSubida = 'en_fecha' | 'otro_dia' | 'por_reprogramar' | 'sin_registro' | 'por_venir' | 'fuera_de_plan'
export type SubidaEsm = {
  faena: string; fecha: string; estado: EstadoSubida
  /** Días en que se hizo de verdad lo planificado para esta fecha. */
  reales: string[]
  servicios: ProgramaEsm[]
}

const unicos = <T,>(xs: T[]) => Array.from(new Set(xs))
const esPlan = (s: ProgramaEsm) => !s.fuera_de_plan

export function subidas(servicios: ProgramaEsm[], hoy: string): SubidaEsm[] {
  return unicos(servicios.map((s) => s.faena)).flatMap((faena) => {
    const filas = servicios.filter((s) => s.faena === faena)
    const planificadas = unicos(filas.filter(esPlan).map((s) => s.fecha_plan))
    const ejecutadas = unicos(filas.flatMap((s) => (s.fecha_real ? [s.fecha_real] : [])))
    const delPlan = planificadas.map((fecha): SubidaEsm => {
      const propios = filas.filter((s) => esPlan(s) && s.fecha_plan === fecha)
      const reales = unicos(propios.flatMap((s) => (s.fecha_real ? [s.fecha_real] : []))).sort()
      const estado: EstadoSubida = ejecutadas.includes(fecha) ? 'en_fecha'
        : reales.length > 0 ? 'otro_dia'
        : fecha >= hoy ? 'por_venir'
        : propios.every((s) => s.estado === 'por_reprogramar' || s.estado === 'justificado') ? 'por_reprogramar'
        : 'sin_registro'
      return { faena, fecha, estado, reales, servicios: filas.filter((s) => s.fecha_real === fecha || (esPlan(s) && s.fecha_plan === fecha)) }
    })
    const extra = ejecutadas.filter((f) => !planificadas.includes(f)).map((fecha): SubidaEsm => ({
      faena, fecha, estado: 'fuera_de_plan', reales: [fecha], servicios: filas.filter((s) => s.fecha_real === fecha),
    }))
    return [...delPlan, ...extra]
  }).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.faena.localeCompare(b.faena))
}

export type ResumenSubidas = {
  faena: string
  planificadas: number   // con fecha hasta ayer, o de hoy si ya se hizo
  enFecha: number; otroDia: number; porReprogramar: number; sinRegistro: number
  fueraDePlan: number    // días ejecutados que no estaban en el programa
  ejecutadas: number     // enFecha + fueraDePlan: días reales en faena
  porVenir: number
}

export function resumirSubidas(lista: SubidaEsm[], faena: string): ResumenSubidas {
  const n = (e: EstadoSubida) => lista.filter((s) => s.estado === e).length
  const enFecha = n('en_fecha'), otroDia = n('otro_dia'), porReprogramar = n('por_reprogramar'), sinRegistro = n('sin_registro')
  return {
    faena, enFecha, otroDia, porReprogramar, sinRegistro,
    planificadas: enFecha + otroDia + porReprogramar + sinRegistro,
    fueraDePlan: n('fuera_de_plan'), ejecutadas: enFecha + n('fuera_de_plan'), porVenir: n('por_venir'),
  }
}

// ── Gantt ────────────────────────────────────────────────────────────────────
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
