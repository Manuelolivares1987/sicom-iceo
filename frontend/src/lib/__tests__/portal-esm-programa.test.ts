import { describe, expect, test } from 'vitest'
import { diasDelMes, filasGantt, mesesPrograma, resumirSubidas, subidas } from '@/lib/portal-esm-programa'
import type { ProgramaEsm } from '@/lib/services/portal-esm'

const HOY = '2026-12-31'
let n = 0
const p = (extra: Partial<ProgramaEsm>): ProgramaEsm => ({
  id: `p${++n}`, faena: 'Centinela', instalacion: 'EESS Óxido', patente: null, tipo: 'mantencion', numero: null,
  fecha_plan: '2026-12-10', fecha_real: null, fuera_de_plan: false, estado: 'sin_registro', ...extra,
})
const hecho = (plan: string, real: string, extra: Partial<ProgramaEsm> = {}) => p({ fecha_plan: plan, fecha_real: real, estado: 'firmado', ...extra })

describe('subidas', () => {
  test('dos servicios el mismo día en la misma faena son una subida; en otra faena, otra', () => {
    const r = subidas([hecho('2026-12-10', '2026-12-10'), hecho('2026-12-10', '2026-12-10'), hecho('2026-12-10', '2026-12-10', { faena: 'Spence' })], HOY)
    expect(r.map((s) => [s.faena, s.estado])).toEqual([['Centinela', 'en_fecha'], ['Spence', 'en_fecha']])
  })
  test('cada estado y el resumen cuadra', () => {
    const r = subidas([
      hecho('2026-12-01', '2026-12-01'), p({ fecha_plan: '2026-12-01' }),              // a medias: igual se subió
      hecho('2026-12-02', '2026-12-05'),                                                // otro día
      p({ fecha_plan: '2026-12-08', estado: 'por_reprogramar' }),
      p({ fecha_plan: '2026-12-09', estado: 'por_reprogramar' }), p({ fecha_plan: '2026-12-09' }), // uno sin registro manda
      p({ fecha_plan: HOY, estado: 'programado' }), p({ fecha_plan: '2027-01-06', estado: 'programado' }),
      hecho('2026-12-20', '2026-12-20', { fuera_de_plan: true }),
    ], HOY)
    expect(resumirSubidas(r, 'Centinela')).toEqual({
      faena: 'Centinela', planificadas: 4, enFecha: 1, otroDia: 1, porReprogramar: 1, sinRegistro: 1, fueraDePlan: 2, ejecutadas: 3, porVenir: 2,
    })
  })
  test('lo hecho fuera del programa un día planificado cuenta como subida en su fecha', () => {
    const r = subidas([p({ fecha_plan: '2026-12-29' }), hecho('2026-12-29', '2026-12-29', { fuera_de_plan: true })], HOY)
    expect(r).toHaveLength(1)
    expect(r[0].estado).toBe('en_fecha')
    expect(r[0].servicios).toHaveLength(2)
  })
})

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
