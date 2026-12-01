import {
  getCostoComparado, getPareto, AREAS_OPERACION, type AreaCosto, type FuenteCosto, type ItemPareto,
} from '@/lib/services/costos-operacion'
import { fmtMM, fmtPct, variacionPct } from '@/lib/costos-operacion'

// ============================================================================
// «¿Por qué cambió la variación del año?» (Manuel 01-12-2026)
// ----------------------------------------------------------------------------
// La variación del acumulado contra el año anterior se movió y Manuel quiere
// la explicación en el panel y en el correo, para mandarla con el informe.
// Se arma con las RPC que ya existen (misma puerta y mismas reglas):
//   · evolución  = rpc_costos_comparado_misma_fecha (acumulado al cierre de
//                  cada mes y hoy, año en curso vs el anterior a la misma fecha)
//   · cambios    = rpc_costos_pareto por familia y proveedor, último mes
//                  cerrado vs el mismo mes del año anterior
//   · seguros    = rpc_costos_pareto por proveedor, ene → último mes cerrado;
//                  si el año anterior no tiene OC a aseguradoras, la comparación no
//                  es pareja y se muestra cuánto daría sin ellas.
// ============================================================================

export type FilaEvolucion = { corte: string; actual: number; anterior: number; pct: number | null }
export type Cambio = { clave: string; nombre: string; actual: number; anterior: number; dif: number }

export type ExplicacionAnio = {
  anio: number
  hoy: string
  evolucion: FilaEvolucion[]
  /** Último mes cerrado del año en curso (YYYY-MM-01); null en enero. */
  mesCerrado: string | null
  mes: { actual: number; anterior: number } | null
  familias: Cambio[]
  proveedores: Cambio[]
  seguros: { actual: number; anterior: number; sinSegurosPct: number | null; hasta: string } | null
  conclusiones: string[]
}

const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre']
const iso = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const finDeMes = (a: number, m: number) => iso(a, m, new Date(a, m, 0).getDate())
const esSeguro = (i: { clave: string; etiqueta?: string | null }) => /seguro/i.test(`${i.clave} ${i.etiqueta ?? ''}`)

export const fechaCorta = (d: string) =>
  new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' })

/** Diferencias entre dos Pareto (mismo período, años distintos), de mayor a menor en valor absoluto. */
function cambios(act: ItemPareto[], ant: ItemPareto[], n = 6): Cambio[] {
  const m = new Map<string, Cambio>()
  for (const [lista, lado] of [[act, 'actual'], [ant, 'anterior']] as const) {
    for (const i of lista) {
      const c = m.get(i.clave) ?? { clave: i.clave, nombre: i.etiqueta ?? i.clave, actual: 0, anterior: 0, dif: 0 }
      c[lado] += Number(i.total) || 0
      m.set(i.clave, c)
    }
  }
  return Array.from(m.values()).map((c) => ({ ...c, dif: c.actual - c.anterior }))
    .sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif)).slice(0, n)
}

/** Texto de una variación de gasto: «▼ x % bajo <año> (−$y M)». */
export function textoVariacion(actual: number, anterior: number, anioAnt: number): string {
  const v = variacionPct(actual, anterior)
  if (v == null) return 'sin dato del año anterior'
  const dif = actual - anterior
  return `${v > 0 ? '▲' : '▼'} ${fmtPct(Math.abs(v))} ${v > 0 ? 'sobre' : 'bajo'} ${anioAnt} (${dif > 0 ? '+' : '−'}${fmtMM(Math.abs(dif))})`
}

export async function getExplicacionAnio(conAdmin = false, fuente: FuenteCosto = 'oc'): Promise<ExplicacionAnio> {
  const areas: AreaCosto[] | null = conAdmin ? [...AREAS_OPERACION, 'administracion', 'comercial'] : null
  const comp = await getCostoComparado(areas, fuente, null)
  const hoy = comp.hoy
  const anio = Number(hoy.slice(0, 4))
  const mesHoy = Number(hoy.slice(5, 7))
  const aAct = comp.anios.find((a) => a.anio === anio)
  const aAnt = comp.anios.find((a) => a.anio === anio - 1)
  const totalMes = (a: number, m: number) => Number(comp.por_mes.find((x) => x.anio === a && x.mes === m)?.total ?? 0)

  // Acumulado al cierre de cada mes ya terminado + hoy (cortado el mismo día).
  const evolucion: FilaEvolucion[] = []
  let acA = 0, acB = 0
  for (let m = 1; m < mesHoy; m++) {
    acA += totalMes(anio, m); acB += totalMes(anio - 1, m)
    evolucion.push({ corte: finDeMes(anio, m), actual: acA, anterior: acB, pct: variacionPct(acA, acB) })
  }
  if (aAct && aAnt) {
    evolucion.push({ corte: hoy, actual: Number(aAct.total), anterior: Number(aAnt.total), pct: variacionPct(Number(aAct.total), Number(aAnt.total)) })
  }

  const mc = mesHoy > 1 ? mesHoy - 1 : null
  let mes: ExplicacionAnio['mes'] = null
  let familias: Cambio[] = []
  let proveedores: Cambio[] = []
  let seguros: ExplicacionAnio['seguros'] = null
  if (mc) {
    const p = (desde: string, hasta: string, dimension: 'familia' | 'proveedor') =>
      getPareto({ desde, hasta, filtros: {}, dimension, conAdmin, fuente })
    const [fA, fB, pA, pB, sA, sB] = await Promise.all([
      p(iso(anio, mc, 1), iso(anio, mc, 1), 'familia'),
      p(iso(anio - 1, mc, 1), iso(anio - 1, mc, 1), 'familia'),
      p(iso(anio, mc, 1), iso(anio, mc, 1), 'proveedor'),
      p(iso(anio - 1, mc, 1), iso(anio - 1, mc, 1), 'proveedor'),
      p(iso(anio, 1, 1), iso(anio, mc, 1), 'proveedor'),
      p(iso(anio - 1, 1, 1), iso(anio - 1, mc, 1), 'proveedor'),
    ])
    mes = { actual: Number(fA.total), anterior: Number(fB.total) }
    familias = cambios(fA.items, fB.items)
    proveedores = cambios(pA.items, pB.items)
    const sum = (xs: ItemPareto[]) => xs.filter(esSeguro).reduce((s, i) => s + (Number(i.total) || 0), 0)
    const segA = sum(sA.items), segB = sum(sB.items)
    const fila = evolucion.find((e) => e.corte === finDeMes(anio, mc))
    seguros = segA > 0 || segB > 0
      ? { actual: segA, anterior: segB, hasta: finDeMes(anio, mc),
          sinSegurosPct: fila ? variacionPct(fila.actual - segA, fila.anterior - segB) : null }
      : null
  }

  // Conclusiones en palabras, para el panel y el correo.
  const conclusiones: string[] = []
  const ult = evolucion[evolucion.length - 1]
  if (ult) {
    conclusiones.push(`Al ${fechaCorta(ult.corte)}, ${anio} va ${textoVariacion(ult.actual, ult.anterior, anio - 1)} a la misma fecha.`)
    const mejor = evolucion.slice(0, -1).filter((e) => e.pct != null).sort((a, b) => (a.pct as number) - (b.pct as number))[0]
    if (mejor && ult.pct != null && mejor.pct != null && mejor.pct < ult.pct - 0.5) {
      conclusiones.push(`El punto más favorable del año fue al cierre de ${MESES_LARGOS[Number(mejor.corte.slice(5, 7)) - 1]}: ${textoVariacion(mejor.actual, mejor.anterior, anio - 1)}.`)
    }
  }
  if (mc && mes) {
    const nm = MESES_LARGOS[mc - 1]
    conclusiones.push(`${nm[0].toUpperCase()}${nm.slice(1)} ${anio} gastó ${fmtMM(mes.actual)} contra ${fmtMM(mes.anterior)} en ${nm} ${anio - 1}: ${textoVariacion(mes.actual, mes.anterior, anio - 1)}.`)
    const suben = proveedores.filter((c) => c.dif > 0).slice(0, 3)
    if (suben.length) conclusiones.push(`Lo que más subió en ${nm}: ${suben.map((c) => `${c.nombre} (+${fmtMM(c.dif)})`).join(', ')}.`)
    const bajan = proveedores.filter((c) => c.dif < 0).slice(0, 3)
    if (bajan.length) conclusiones.push(`Lo que más bajó: ${bajan.map((c) => `${c.nombre} (−${fmtMM(-c.dif)})`).join(', ')}.`)
  }
  if (seguros && seguros.actual > 0) {
    const hasta = MESES_LARGOS[Number(seguros.hasta.slice(5, 7)) - 1]
    conclusiones.push(seguros.anterior > 0
      ? `Seguros (OC a aseguradoras) de enero a ${hasta}: ${fmtMM(seguros.actual)} en ${anio} contra ${fmtMM(seguros.anterior)} en ${anio - 1}.`
      : `Seguros: de enero a ${hasta} ${anio} lleva ${fmtMM(seguros.actual)} en OC a aseguradoras y ${anio - 1} no tiene ninguna (es probable que se pagaran por otro camino), así que la comparación no es pareja.`
        + (seguros.sinSegurosPct != null ? ` Sin seguros, ${anio} iría ${seguros.sinSegurosPct > 0 ? '▲' : '▼'} ${fmtPct(Math.abs(seguros.sinSegurosPct))} ${seguros.sinSegurosPct > 0 ? 'sobre' : 'bajo'} ${anio - 1} al cierre de ${hasta}.` : ''))
  }
  conclusiones.push('Las OC se cuentan por su fecha: una OC aprobada con atraso suma en el mes de su fecha y cambia meses que ya se habían informado.')

  return { anio, hoy, evolucion, mesCerrado: mc ? iso(anio, mc, 1) : null, mes, familias, proveedores, seguros, conclusiones }
}
