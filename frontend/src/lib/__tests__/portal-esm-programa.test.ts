import { expect, test } from 'vitest'
import { diasDelMes, filasGantt, mesesPrograma, nombreTrimestre, camionesAdicionales } from '@/lib/portal-esm-programa'
import type { ProgramaEsm } from '@/lib/services/portal-esm'

const HOY = '2026-12-31'
let n = 0
const p = (extra: Partial<ProgramaEsm>): ProgramaEsm => ({
  id: `p${++n}`, faena: 'Centinela', instalacion: 'EESS Óxido', tipo: 'mantencion',
  fecha_plan: '2026-12-10', fecha_real: null, estado: 'sin_registro', ...extra,
})
const hecho = (plan: string, real: string, extra: Partial<ProgramaEsm> = {}) => p({ fecha_plan: plan, fecha_real: real, estado: 'firmado', ...extra })

test('la Gantt marca el día real y deja la fecha planificada como movida', () => {
  const [f] = filasGantt([hecho('2026-12-09', '2026-12-15')], '2026-12')
  expect(f.dias.get('2026-12-15')?.[0].clase).toBe('firmado')
  expect(f.dias.get('2026-12-09')?.[0].clase).toBe('movido')
  expect(filasGantt([hecho('2026-11-30', '2026-12-02')], '2026-11')[0].dias.get('2026-11-30')?.[0].clase).toBe('movido')
})

test('días y meses, cruzando el año', () => {
  expect(diasDelMes('2026-02')).toHaveLength(28)
  expect(diasDelMes('2026-12')[0]).toEqual({ fecha: '2026-12-01', dia: 1, letra: 'M', finde: false })
  expect(mesesPrograma([p({ fecha_plan: '2027-01-06' })], '2026-11-01', HOY)).toEqual(['2026-11', '2026-12', '2027-01'])
})

test('el trimestre se nombra con sus dos años cuando cruza de año', () => {
  expect(nombreTrimestre('2026-11-01')).toBe('Nov 2026 – Ene 2027')
  expect(nombreTrimestre('2026-10-01')).toBe('Oct 2026 – Dic 2026')
})

test('adicionales: solo lo que supera el contrato', () => {
  expect(camionesAdicionales({ calibrados: 22, contrato: 20 })).toBe(2)
  expect(camionesAdicionales({ calibrados: 20, contrato: 20 })).toBe(0)
  expect(camionesAdicionales({ calibrados: 6, contrato: 20 })).toBe(0)
})
