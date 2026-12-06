// Reglas del estado de pago (espejo de fn_ep_calcular, MIG764). Montos de juguete.
import { describe, expect, it } from 'vitest'
import {
  avisoSaltoHorometro, calcularLineas, diasDescontados, horasDelMes, redondear, textoDias, totales, type EntradaCalculo,
} from './calculo-estado-pago'
import { fechaIso, filasDesdeTabla, numeroChile } from './importar-tarifas'
import { armarArchivoEstadoPago } from './formato-softland-estado-pago'

const base: EntradaCalculo = {
  modalidad: 'mensual', valor: 3_000_000, diasMes: 30, baseDias: 'calendario', prorratea: true,
  diasFacturables: 30, diasIndisponibles: 0, descuenta: false, umbralHoras: 0, modoUmbral: 'total',
}
const montos = (e: EntradaCalculo) => calcularLineas(e).map((l) => [l.concepto, l.cantidad, l.monto])

describe('mensual y prorrateo', () => {
  it('mes completo cobra el valor mensual, sin importar los días del mes', () => {
    expect(montos(base)).toEqual([['arriendo', 1, 3_000_000]])
    expect(montos({ ...base, diasMes: 31, diasFacturables: 31, baseDias: '30' })).toEqual([['arriendo', 1, 3_000_000]])
    expect(montos({ ...base, diasMes: 28, diasFacturables: 28, baseDias: '30' })).toEqual([['arriendo', 1, 3_000_000]])
  })
  it('mes parcial prorratea por días calendario', () => {
    // 3.000.000 / 31 × 10 = 967.741,9 → 967.742
    expect(montos({ ...base, diasMes: 31, diasFacturables: 10 })).toEqual([['arriendo', 10, 967_742]])
  })
  it('base 30 días: el prorrateo nunca pasa el valor mensual', () => {
    expect(montos({ ...base, diasMes: 31, diasFacturables: 30, baseDias: '30' })).toEqual([['arriendo', 30, 3_000_000]])
    expect(montos({ ...base, diasMes: 31, diasFacturables: 15, baseDias: '30' })).toEqual([['arriendo', 15, 1_500_000]])
  })
  it('sin prorrateo, cualquier día en contrato cobra el mes', () => {
    expect(montos({ ...base, prorratea: false, diasFacturables: 3 })).toEqual([['arriendo', 1, 3_000_000]])
  })
  it('sin días en contrato no hay líneas', () => {
    expect(calcularLineas({ ...base, diasFacturables: 0 })).toEqual([])
  })
})

describe('indisponibilidad según contrato', () => {
  const conM = { ...base, diasIndisponibles: 2, descuenta: true }
  it('28 A + 2 M, descuenta desde 24 h: línea aparte de 2 días', () => {
    const l = calcularLineas({ ...conM, umbralHoras: 24 })
    expect(l.map((x) => [x.concepto, x.cantidad, x.unidad, x.monto])).toEqual([
      ['arriendo', 1, 'mes', 3_000_000], ['indisponibilidad', 2, 'día', -200_000]])
    expect(totales(l.map((x) => x.monto))).toEqual({ neto: 2_800_000, iva: 532_000, total: 3_332_000 })
  })
  it('bajo el umbral no descuenta', () => {
    expect(diasDescontados({ ...conM, umbralHoras: 72 })).toBe(0)
    expect(montos({ ...conM, umbralHoras: 72 })).toEqual([['arriendo', 1, 3_000_000]])
  })
  it('modo exceso descuenta solo lo que pasa del umbral (puede ser fracción de día)', () => {
    expect(diasDescontados({ ...conM, umbralHoras: 36, modoUmbral: 'exceso' })).toBe(0.5)
    expect(montos({ ...conM, umbralHoras: 36, modoUmbral: 'exceso' })).toEqual([['arriendo', 1, 3_000_000], ['indisponibilidad', 0.5, -50_000]])
  })
  it('si el contrato no descuenta, no hay línea', () => {
    expect(montos({ ...conM, descuenta: false })).toEqual([['arriendo', 1, 3_000_000]])
  })
  it('diaria: días × valor y el descuento aparte', () => {
    expect(montos({ ...conM, modalidad: 'diaria', valor: 100_000, diasFacturables: 12 }))
      .toEqual([['arriendo', 12, 1_200_000], ['indisponibilidad', 2, -200_000]])
  })
})

describe('horaria y mínimo de horas', () => {
  const hor: EntradaCalculo = { ...base, modalidad: 'horaria', valor: 20_000, minimoHorasMes: 200, horas: 150 }
  it('cobra lo trabajado más la diferencia al mínimo', () => {
    expect(montos(hor)).toEqual([['arriendo', 150, 3_000_000], ['minimo_horas', 50, 1_000_000]])
  })
  it('sobre el mínimo no agrega nada', () => {
    expect(montos({ ...hor, horas: 230 })).toEqual([['arriendo', 230, 4_600_000]])
  })
  it('el mínimo se prorratea por los días en contrato', () => {
    // 200 × 15/30 = 100 h mínimas; trabajó 80 → faltan 20
    expect(montos({ ...hor, diasFacturables: 15, horas: 80 })).toEqual([['arriendo', 80, 1_600_000], ['minimo_horas', 20, 400_000]])
  })
  it('la indisponibilidad rebaja el mínimo, nunca lo trabajado', () => {
    // 3 días M: 200 × 3/30 = 20 h menos de mínimo
    expect(montos({ ...hor, diasIndisponibles: 3, descuenta: true }))
      .toEqual([['arriendo', 150, 3_000_000], ['minimo_horas', 50, 1_000_000], ['indisponibilidad', 20, -400_000]])
  })
})

describe('UF, horas extra y tope', () => {
  it('UF: la tarifa se convierte con el valor UF del mes antes de calcular', () => {
    const uf = 39_876.54
    const l = calcularLineas({ ...base, valor: 80 * uf, diasMes: 31, diasFacturables: 20 })
    // 80 UF × 39.876,54 = 3.190.123,2 ; /31 × 20 = 2.058.143,99 → 2.058.144
    expect(l).toEqual([{ concepto: 'arriendo', cantidad: 20, unidad: 'día', precio: 102_907.2, monto: 2_058_144 }])
  })
  it('horas extra sobre las incluidas', () => {
    expect(montos({ ...base, horas: 210, horasIncluidasMes: 180, valorHoraExtra: 15_000 }))
      .toEqual([['arriendo', 1, 3_000_000], ['horas_extra', 30, 450_000]])
  })
  it('el tope corta el total de la patente', () => {
    expect(montos({ ...base, horas: 300, horasIncluidasMes: 180, valorHoraExtra: 15_000, tope: 4_000_000 }))
      .toEqual([['arriendo', 1, 3_000_000], ['horas_extra', 120, 1_800_000], ['tope', 1, -800_000]])
  })
})

describe('tarifa que cambia a mitad de mes (MIG772, caso 4.06)', () => {
  // Contrato «no prorratea»; noviembre (30 días): 3.100.000 hasta el 15 y 3.410.000 desde el 16, tope 3.000.000.
  const tramo = (valor: number): EntradaCalculo => ({ ...base, valor, prorratea: false, diasFacturables: 15, tope: 3_000_000, variasTarifas: true })
  it('cada tramo se prorratea por sus días aunque el contrato no prorratee', () => {
    expect(montos(tramo(3_100_000))).toEqual([['arriendo', 15, 1_550_000], ['tope', 1, -50_000]])
    expect(montos(tramo(3_410_000))).toEqual([['arriendo', 15, 1_705_000], ['tope', 1, -205_000]])
    // Total del mes = el tope completo una sola vez (antes: 6.000.000, dos meses y dos topes).
    const neto = totales([...calcularLineas(tramo(3_100_000)), ...calcularLineas(tramo(3_410_000))].map((l) => l.monto)).neto
    expect(neto).toBe(3_000_000)
  })
  it('el mínimo de horas también se prorratea por tramo', () => {
    const hor: EntradaCalculo = { ...base, modalidad: 'horaria', valor: 10_000, prorratea: false, diasFacturables: 15, horas: 50, minimoHorasMes: 200 }
    expect(montos({ ...hor, variasTarifas: true })).toEqual([['arriendo', 50, 500_000], ['minimo_horas', 50, 500_000]])
    // Una sola tarifa en un mes parcial con «no prorratea»: sigue cobrando el mínimo completo (regla del contrato).
    expect(montos(hor)).toEqual([['arriendo', 50, 500_000], ['minimo_horas', 150, 1_500_000]])
  })
  it('con una sola tarifa el tope no se prorratea (igual que antes)', () => {
    expect(montos({ ...base, prorratea: true, diasFacturables: 15, tope: 1_000_000 })).toEqual([['arriendo', 15, 1_500_000], ['tope', 1, -500_000]])
  })
})

describe('horómetro con salto (MIG772, caso 4.15)', () => {
  it('cada día cuenta 24 h como máximo y se informa el salto', () => {
    const r = horasDelMes([{ fecha: '2026-11-09', horas: 10 }, { fecha: '2026-11-10', horas: 5000 }, { fecha: '2026-11-11', horas: -3 }])
    expect(r.horas).toBe(34)
    expect(r.saltos).toEqual([{ fecha: '2026-11-10', horas: 5000 }])
    expect(avisoSaltoHorometro('PRUEBA-772', r.saltos[0]))
      .toBe('PRUEBA-772: Horómetro con salto: 5000 h en un día (10-11). Se cobraron 24 h; si corresponde cobrar más, agregue un ajuste manual con motivo.')
  })
  it('por hora: se cobra lo topado, no el salto', () => {
    const { horas } = horasDelMes([...Array.from({ length: 29 }, (_, i) => ({ fecha: `2026-11-${String(i + 1).padStart(2, '0')}`, horas: 10 })),
                                   { fecha: '2026-11-30', horas: 5000 }])
    expect(montos({ ...base, modalidad: 'horaria', valor: 10_000, horas })).toEqual([['arriendo', 314, 3_140_000]])
  })
})

describe('utilidades', () => {
  it('redondea como Postgres (mitad lejos de cero)', () => {
    expect(redondear(2.5)).toBe(3)
    expect(redondear(-2.5)).toBe(-3)
    expect(redondear(2.675, 2)).toBe(2.68)
  })
  it('texto de días', () => {
    expect(textoDias({ M: 2, A: 28 })).toBe('28 días A, 2 días M')
    expect(textoDias({ A: 1 })).toBe('1 día A')
  })
})

describe('importación de tarifas y archivo para Softland', () => {
  it('lee números y fechas a la chilena', () => {
    expect(numeroChile('1.234.567')).toBe(1_234_567)
    expect(numeroChile('80,5')).toBe(80.5)
    expect(numeroChile('')).toBeNull()
    expect(fechaIso('01-11-2026')).toBe('2026-11-01')
  })
  it('reconoce los títulos sin importar tildes ni mayúsculas', () => {
    const f = filasDesdeTabla([['Contrato', 'Patente', 'Modalidad', 'Valor', 'Moneda', 'Mínimo horas', 'Vigente desde'],
                               ['CTR-PRUEBA', 'AAAA-11', 'Horaria', '0,9', 'uf', '200', '01-11-2026']])
    expect(f).toEqual([expect.objectContaining({ contrato: 'CTR-PRUEBA', patente: 'AAAA-11', modalidad: 'horaria', valor: 0.9,
                                                 moneda: 'UF', minimo_horas_mes: 200, vigente_desde: '2026-11-01' })])
  })
  it('el archivo de carga trae RUT, CECO, neto, IVA y total por patente', () => {
    const csv = armarArchivoEstadoPago([{ estado_pago_id: 'x', cod_aux: '11111111', rut: '11.111.111-1', cliente: 'CLIENTE DEMO; SPA',
      fecha: '2026-12-05', periodo: '2026-11-01', contrato: 'CTR-PRUEBA', patente: 'AAAA-11', ceco: 'EQ-01',
      glosa: 'Arriendo 11-2026 AAAA-11 CTR-PRUEBA', neto: 2_800_000, iva: 532_000, total: 3_332_000 }])
    expect(csv.startsWith('﻿RUT cliente;Cod. auxiliar;Cliente;Fecha;Glosa;CECO;Neto;IVA 19%;Total')).toBe(true)
    expect(csv).toContain('11.111.111-1;11111111;"CLIENTE DEMO; SPA";05/12/2026;Arriendo 11-2026 AAAA-11 CTR-PRUEBA;EQ-01;2800000;532000;3332000')
  })
})
