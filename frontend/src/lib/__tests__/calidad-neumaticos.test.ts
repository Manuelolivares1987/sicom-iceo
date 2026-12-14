import { describe, it, expect } from 'vitest'
import {
  posicionesNeumatico, parseMedida, medicionesDe, bandaBajoUmbral, fueraDeRango, resumenMediciones,
} from '@/lib/calidad-neumaticos'

describe('posicionesNeumatico', () => {
  it('lee las posiciones de los 6 ítems reales del V03', () => {
    expect(posicionesNeumatico('Neumatico Pos.1 delantero izq. - presion / banda (mm) / torque')).toEqual([1])
    expect(posicionesNeumatico('Neumatico Pos.2 delantero der. - presion / banda / torque')).toEqual([2])
    expect(posicionesNeumatico('Neumaticos Pos.3-4 medio izq./der. - presion / banda / torque')).toEqual([3, 4])
    expect(posicionesNeumatico('Neumaticos Pos.9-10 medio izq./der. - presion / banda / torque')).toEqual([9, 10])
  })

  it('el sistema de aire no es un neumático', () => {
    expect(posicionesNeumatico('Sistema neumatico / acumulador de aire - sin fugas')).toBeNull()
    expect(posicionesNeumatico('Corta corriente')).toBeNull()
  })
})

describe('parseMedida', () => {
  it('acepta coma decimal y rechaza basura y negativos', () => {
    expect(parseMedida('12,5')).toBe(12.5)
    expect(parseMedida(' 110 ')).toBe(110)
    expect(parseMedida('')).toBeNull()
    expect(parseMedida('abc')).toBeNull()
    expect(parseMedida('-3')).toBeNull()
  })
})

describe('medicionesDe', () => {
  it('arma una fila por posición y conserva lo guardado', () => {
    const r = medicionesDe([3, 4], [{ pos: 4, presion_psi: 110, banda_mm: 9, torque_nm: null }])
    expect(r).toEqual([
      { pos: 3, presion_psi: null, banda_mm: null, torque_nm: null },
      { pos: 4, presion_psi: 110, banda_mm: 9, torque_nm: null },
    ])
  })
})

describe('alertas', () => {
  const meds = [
    { pos: 1, presion_psi: 110, banda_mm: 4.5, torque_nm: 650 },
    { pos: 2, presion_psi: 1100, banda_mm: 12, torque_nm: null },
  ]
  it('marca la banda bajo 5 mm', () => expect(bandaBajoUmbral(meds)).toEqual([1]))
  it('marca valores imposibles', () => expect(fueraDeRango(meds)).toEqual(['Pos.2 presión 1.100 PSI']))
  it('resume para el informe y omite posiciones sin datos', () => {
    expect(resumenMediciones([...meds, { pos: 3, presion_psi: null, banda_mm: null, torque_nm: null }]))
      .toEqual(['Pos.1: 110 PSI · 4,5 mm · 650 N·m', 'Pos.2: 1.100 PSI · 12 mm · — N·m'])
  })
})
