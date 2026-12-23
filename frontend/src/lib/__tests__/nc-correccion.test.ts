import { describe, expect, test } from 'vitest'
import { agruparPorEquipo, type NcPorVerificar } from '../services/nc-correccion'

const nc = (id: string, activo: string, severidad: string) =>
  ({ id, activo_id: activo, patente: activo, equipo: null, severidad }) as NcPorVerificar

describe('agruparPorEquipo', () => {
  test('junta por equipo y deja lo crítico primero', () => {
    const r = agruparPorEquipo([nc('1', 'A', 'media'), nc('2', 'B', 'alta'), nc('3', 'A', 'critica')])
    expect(r.map((g) => [g.activoId, g.ncs.map((n) => n.id)])).toEqual([['A', ['3', '1']], ['B', ['2']]])
  })
  test('sin NC no hay equipos', () => expect(agruparPorEquipo([])).toEqual([]))
})
