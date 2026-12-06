// ============================================================================
// Cálculo del estado de pago por patente (MIG764)
// ----------------------------------------------------------------------------
// ESPEJO EXACTO de fn_ep_calcular en la base (database/production_run/
// 764_finanzas_estado_pago.sql). La base es la que genera el estado de pago;
// este módulo existe para el simulador de la pantalla de tarifas («con esta
// tarifa y 28 días A + 2 M, se cobra…») y para probar las reglas con vitest.
// Si cambia una regla, cambia en los dos lados.
//
// Reglas:
//  · Indisponibilidad: cada día con código indisponible (M/T/F) vale 24 h. Si
//    el contrato descuenta y las horas indisponibles llegan al umbral, se
//    descuenta todo («total») o solo lo que pasa del umbral («exceso»).
//  · Mensual: mes completo = valor; mes parcial (con prorrateo) = días × valor
//    / base (días calendario o 30), sin pasar del valor mensual. El descuento
//    va aparte: días descontados × valor diario.
//  · Diaria: días × valor; descuento aparte.
//  · Horaria: horas trabajadas × valor. Si no llega al mínimo del mes
//    (prorrateado por días en contrato), se cobra la diferencia como «mínimo
//    garantizado»; la indisponibilidad rebaja ese mínimo, nunca lo trabajado.
//  · Horas extra (mensual/diaria): horas sobre las incluidas × valor hora extra.
//  · Tope: si la suma de la patente pasa el tope mensual, línea negativa.
//  · [MIG772] Varias tarifas en el mes (cambio a mitad de mes): cada tramo se
//    prorratea SIEMPRE por sus días, con tope y mínimo de horas prorrateados;
//    «no prorratea» vale solo para meses parciales de entrada/salida.
//  · [MIG772] Un día no tiene más de 24 h: el exceso es un salto del horómetro;
//    se cobran 24 h y el estado de pago avisa (horasDelMes / avisoSaltoHorometro).
//  · Montos en CLP enteros (la UF se convierte antes, con el valor del mes).
// ============================================================================

export type Modalidad = 'mensual' | 'diaria' | 'horaria'
export type Concepto = 'arriendo' | 'minimo_horas' | 'horas_extra' | 'indisponibilidad' | 'tope'

export type EntradaCalculo = {
  modalidad: Modalidad
  /** Valor de la tarifa en CLP (si la tarifa es en UF, ya multiplicado por el valor UF). */
  valor: number
  diasMes: number
  /** 'calendario' → días del mes; '30' → 30. */
  baseDias: 'calendario' | '30'
  prorratea: boolean
  /** Días en contrato que se cobran: facturables (A/C) + indisponibles. */
  diasFacturables: number
  diasIndisponibles: number
  descuenta: boolean
  umbralHoras: number
  modoUmbral: 'total' | 'exceso'
  horas?: number
  minimoHorasMes?: number | null
  horasIncluidasMes?: number | null
  valorHoraExtra?: number | null
  tope?: number | null
  /** El tramo es uno de varios (la tarifa cambió dentro del mes). MIG772. */
  variasTarifas?: boolean
}

export type LineaCalculo = { concepto: Concepto; cantidad: number; unidad: 'mes' | 'día' | 'hora'; precio: number; monto: number }

/** round() de Postgres para numeric: mitad lejos de cero. */
export function redondear(x: number, dec = 0): number {
  const f = 10 ** dec
  const v = Math.abs(x) * f
  // Corrige el error binario (2,675 → 2,67499…) antes de redondear.
  const r = Math.round(v + 1e-9) / f
  return x < 0 ? -r : r
}

/** Días a descontar por indisponibilidad (pueden ser fraccionarios en modo «exceso»). */
export function diasDescontados(e: Pick<EntradaCalculo, 'descuenta' | 'diasIndisponibles' | 'umbralHoras' | 'modoUmbral'>): number {
  const umbral = e.umbralHoras || 0
  if (!e.descuenta || e.diasIndisponibles <= 0 || e.diasIndisponibles * 24 < umbral) return 0
  return e.modoUmbral === 'exceso' ? redondear((e.diasIndisponibles * 24 - umbral) / 24, 2) : e.diasIndisponibles
}

export function calcularLineas(e: EntradaCalculo): LineaCalculo[] {
  const out: LineaCalculo[] = []
  if (!(e.diasFacturables > 0)) return out
  const desc = diasDescontados(e)
  const horas = Math.max(e.horas ?? 0, 0)
  const parcial = (e.prorratea || !!e.variasTarifas) && e.diasFacturables < e.diasMes
  const base = e.baseDias === '30' ? 30 : e.diasMes
  let sub = 0
  const push = (l: LineaCalculo) => { out.push(l); sub += l.monto }

  if (e.modalidad === 'mensual') {
    const vd = e.valor / base
    if (!parcial) push({ concepto: 'arriendo', cantidad: 1, unidad: 'mes', precio: redondear(e.valor, 2), monto: redondear(e.valor) })
    else push({ concepto: 'arriendo', cantidad: e.diasFacturables, unidad: 'día', precio: redondear(vd, 2),
                monto: redondear(Math.min(e.valor, vd * e.diasFacturables)) })
    if (desc > 0) push({ concepto: 'indisponibilidad', cantidad: desc, unidad: 'día', precio: redondear(vd, 2), monto: -redondear(vd * desc) })
  } else if (e.modalidad === 'diaria') {
    push({ concepto: 'arriendo', cantidad: e.diasFacturables, unidad: 'día', precio: redondear(e.valor, 2),
           monto: redondear(e.valor * e.diasFacturables) })
    if (desc > 0) push({ concepto: 'indisponibilidad', cantidad: desc, unidad: 'día', precio: redondear(e.valor, 2), monto: -redondear(e.valor * desc) })
  } else {
    if (horas > 0) push({ concepto: 'arriendo', cantidad: redondear(horas, 2), unidad: 'hora', precio: redondear(e.valor, 2), monto: redondear(e.valor * horas) })
    const minimo = e.minimoHorasMes ?? 0
    if (minimo > 0) {
      const minB = parcial ? (minimo * e.diasFacturables) / e.diasMes : minimo
      const falta = minB - horas
      if (falta > 0) {
        push({ concepto: 'minimo_horas', cantidad: redondear(falta, 2), unidad: 'hora', precio: redondear(e.valor, 2), monto: redondear(e.valor * falta) })
        if (desc > 0) {
          const red = Math.min(falta, (minimo * desc) / e.diasMes)
          push({ concepto: 'indisponibilidad', cantidad: redondear(red, 2), unidad: 'hora', precio: redondear(e.valor, 2), monto: -redondear(e.valor * red) })
        }
      }
    }
  }

  const incl = e.horasIncluidasMes ?? 0
  const extra = e.valorHoraExtra ?? 0
  if (e.modalidad !== 'horaria' && incl > 0 && extra > 0) {
    const inclP = parcial ? (incl * e.diasFacturables) / e.diasMes : incl
    const exc = horas - inclP
    if (exc > 0) push({ concepto: 'horas_extra', cantidad: redondear(exc, 2), unidad: 'hora', precio: redondear(extra, 2), monto: redondear(extra * exc) })
  }

  const tope = e.variasTarifas && e.diasFacturables < e.diasMes
    ? ((e.tope ?? 0) * e.diasFacturables) / e.diasMes
    : (e.tope ?? 0)
  if (tope > 0 && sub > redondear(tope)) {
    const m = redondear(tope) - sub
    out.push({ concepto: 'tope', cantidad: 1, unidad: 'mes', precio: m, monto: m })
  }
  return out
}

/** Horas que se cobran en un día como máximo (MIG772). */
export const MAX_HORAS_DIA = 24

/**
 * Horas del mes con el tope de 24 h por día (como fn_ep_construir y la fuga).
 * Devuelve también los días con salto del horómetro (más de 24 h).
 */
export function horasDelMes(dias: { fecha: string; horas: number }[]): { horas: number; saltos: { fecha: string; horas: number }[] } {
  let horas = 0
  const saltos: { fecha: string; horas: number }[] = []
  for (const d of dias) {
    const h = Math.max(d.horas || 0, 0)
    horas += Math.min(h, MAX_HORAS_DIA)
    if (h > MAX_HORAS_DIA) saltos.push({ fecha: d.fecha, horas: h })
  }
  return { horas, saltos }
}

/** Mismo texto que el aviso del estado de pago (fn_ep_construir, MIG772). Fecha ISO yyyy-mm-dd. */
export function avisoSaltoHorometro(patente: string, s: { fecha: string; horas: number }): string {
  const [, m, d] = s.fecha.slice(0, 10).split('-')
  return `${patente}: Horómetro con salto: ${redondear(s.horas)} h en un día (${d}-${m}). Se cobraron 24 h; si corresponde cobrar más, agregue un ajuste manual con motivo.`
}

/** Neto, IVA 19 % y total, como fn_ep_totales. */
export function totales(montos: number[]): { neto: number; iva: number; total: number } {
  const neto = montos.reduce((a, b) => a + b, 0)
  const iva = redondear(neto * 0.19)
  return { neto, iva, total: neto + iva }
}

/** «28 días A, 2 días M» desde {A: 28, M: 2}: más días primero. */
export function textoDias(dias: Record<string, number> | null | undefined): string {
  const e = Object.entries(dias ?? {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return e.map(([c, n]) => `${n} día${n === 1 ? '' : 's'} ${c}`).join(', ')
}

export const ETIQUETA_CONCEPTO: Record<string, string> = {
  arriendo: 'Arriendo',
  minimo_horas: 'Mínimo garantizado',
  horas_extra: 'Horas extra',
  indisponibilidad: 'Indisponibilidad',
  tope: 'Tope del contrato',
  combustible: 'Combustible',
  recobro: 'Recobro',
  ajuste: 'Ajuste',
}
