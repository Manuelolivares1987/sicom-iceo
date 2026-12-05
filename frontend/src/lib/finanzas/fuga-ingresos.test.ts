// Fuga de ingresos: horas GPS vs facturadas (espejo de rpc_estado_pago_fuga, MIG768). Montos de juguete.
import { describe, expect, it } from 'vitest'
import { detectarFugas, type EntradaFuga } from './fuga-ingresos'

const base: EntradaFuga = {
  tieneLinea: true, modalidad: 'mensual', valor: 3_000_000, factorUf: 1, horasIncluidasMes: 200, valorHoraExtra: 20_000,
  prorratea: true, diasFacturables: 30, diasMes: 30, baseDias: 'calendario', horasGps: 200, horasExtraCobradas: 0,
  horasArriendoCobradas: 0, horasMinimoCobradas: 0, ajustePositivo: 0, ajusteNegativo: 0, descuenta: false, umbralHoras: 0,
  diasIndisponibles: 0, tieneLineaIndisponibilidad: false, diasEnContrato: 30,
}
const tipos = (e: EntradaFuga) => detectarFugas(e).map((f) => f.tipo)

describe('horas extra', () => {
  it('dentro de lo incluido o ya cobrado no alerta', () => {
    expect(detectarFugas(base)).toEqual([])
    expect(detectarFugas({ ...base, horasGps: 260, horasExtraCobradas: 60 })).toEqual([])
    expect(detectarFugas({ ...base, horasGps: 200.9 })).toEqual([])   // tolerancia 1 h
  })
  it('trabajó más de lo incluido y no se cobró la extra', () => {
    expect(detectarFugas({ ...base, horasGps: 250 })).toEqual([
      { tipo: 'horas_extra_sin_cobrar', sentido: 'no_cobrado', horas: 50, dias: null, montoEstimado: 1_000_000 }])
  })
  it('mes parcial: las incluidas se prorratean (como el cálculo)', () => {
    // 28 de 30 días: 186,67 h incluidas; GPS 300; cobradas 93,33 → faltan 20 h
    const f = detectarFugas({ ...base, diasFacturables: 28, horasGps: 300, horasExtraCobradas: 93.33, factorUf: 40_000, valorHoraExtra: 0.5 })
    expect(f).toEqual([{ tipo: 'horas_extra_sin_cobrar', sentido: 'no_cobrado', horas: 20, dias: null, montoEstimado: 400_067 }])
  })
  it('sin valor de hora extra alerta igual, sin monto', () => {
    expect(detectarFugas({ ...base, horasGps: 250, valorHoraExtra: null })[0].montoEstimado).toBeNull()
  })
  it('un ajuste positivo en la patente calla la alerta', () => {
    expect(tipos({ ...base, horasGps: 250, ajustePositivo: 500_000 })).toEqual([])
  })
  it('sin horas incluidas en la tarifa no hay hora extra que cobrar', () => {
    expect(tipos({ ...base, horasIncluidasMes: null, horasGps: 400 })).toEqual([])
  })
})

describe('tarifa por hora', () => {
  const hora: EntradaFuga = { ...base, modalidad: 'horaria', valor: 25_000, horasIncluidasMes: null }
  it('GPS mayor a lo cobrado (trabajadas + mínimo)', () => {
    expect(detectarFugas({ ...hora, horasGps: 180, horasArriendoCobradas: 150 })).toEqual([
      { tipo: 'horas_sin_cobrar', sentido: 'no_cobrado', horas: 30, dias: null, montoEstimado: 750_000 }])
  })
  it('lo que cubre el mínimo garantizado no es fuga', () => {
    expect(tipos({ ...hora, horasGps: 180, horasArriendoCobradas: 150, horasMinimoCobradas: 50 })).toEqual([])
  })
})

describe('indisponibilidad que el contrato descuenta', () => {
  const conM: EntradaFuga = { ...base, descuenta: true, umbralHoras: 24, diasIndisponibles: 2 }
  it('cobrado completo con 2 días M sin descuento → cobro de más', () => {
    expect(detectarFugas(conM)).toEqual([
      { tipo: 'indisponibilidad_sin_descuento', sentido: 'cobrado_de_mas', horas: null, dias: 2, montoEstimado: -200_000 }])
  })
  it('no alerta si ya hay línea de descuento, ajuste negativo, bajo el umbral o el contrato no descuenta', () => {
    expect(tipos({ ...conM, tieneLineaIndisponibilidad: true })).toEqual([])
    expect(tipos({ ...conM, ajusteNegativo: -200_000 })).toEqual([])
    expect(tipos({ ...conM, umbralHoras: 72 })).toEqual([])
    expect(tipos({ ...conM, descuenta: false })).toEqual([])
  })
  it('base 30 días y tarifa diaria', () => {
    expect(detectarFugas({ ...conM, diasMes: 31, diasFacturables: 31, baseDias: '30' })[0].montoEstimado).toBe(-200_000)
    expect(detectarFugas({ ...conM, modalidad: 'diaria', valor: 90_000 })[0].montoEstimado).toBe(-180_000)
  })
})

describe('equipo sin línea', () => {
  it('días en contrato sin cobro', () => {
    expect(detectarFugas({ ...base, tieneLinea: false, diasEnContrato: 12, horasGps: 96.04 })).toEqual([
      { tipo: 'equipo_sin_cobro', sentido: 'no_cobrado', horas: 96, dias: 12, montoEstimado: null }])
    expect(detectarFugas({ ...base, tieneLinea: false, diasEnContrato: 0 })).toEqual([])
  })
})
