import { describe, expect, test } from 'vitest'
import { motivoChecklistNoCierra, type PuntoCierre } from '../calidad-cierre'

const punto = (p: Partial<PuntoCierre> = {}): PuntoCierre =>
  ({ resultado: 'ok', obligatorio: true, critico: false, ...p })

describe('motivoChecklistNoCierra', () => {
  test('permite aprobar con observaciones con hallazgos obligatorios no críticos (JTYK-88)', () => {
    const puntos = [punto(), punto({ resultado: 'na' }), punto({ resultado: 'no_ok' })]
    expect(motivoChecklistNoCierra(puntos, 'aprobado_con_observaciones')).toBeNull()
  })

  test('con hallazgos obligatorios, «aprobado» orienta a aprobar con observaciones', () => {
    expect(motivoChecklistNoCierra([punto({ resultado: 'no_ok' })], 'aprobado'))
      .toContain('Aprobar c/observaciones')
  })

  test('un crítico NO OK impide ambas aprobaciones', () => {
    const puntos = [punto({ resultado: 'no_ok', critico: true })]
    expect(motivoChecklistNoCierra(puntos, 'aprobado')).toContain('críticos')
    expect(motivoChecklistNoCierra(puntos, 'aprobado_con_observaciones')).toContain('críticos')
  })

  test('los obligatorios sin marcar impiden aprobar y se cuentan', () => {
    const puntos = [punto({ resultado: 'pendiente' }), punto({ resultado: 'pendiente' })]
    expect(motivoChecklistNoCierra(puntos, 'aprobado_con_observaciones')).toContain('Faltan 2')
  })

  test('un opcional sin marcar no impide aprobar', () => {
    expect(motivoChecklistNoCierra([punto({ resultado: 'pendiente', obligatorio: false })], 'aprobado')).toBeNull()
  })

  test('rechazar no exige el checklist completo', () => {
    expect(motivoChecklistNoCierra([punto({ resultado: 'pendiente' })], 'rechazado')).toBeNull()
  })
})
