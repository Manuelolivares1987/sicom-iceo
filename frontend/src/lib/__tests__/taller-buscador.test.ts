import { describe, expect, it } from 'vitest'
import {
  agruparOTs, buscarEquipos, equipoExacto, normalizarPatente, quienesOT, sePuedeTrabajar, tituloOT,
  type OSDePatente, type OTDePatente,
} from '../taller-buscador'

const equipos = ['ABCD-44', 'ABCD-42', 'WXYZ-60', 'XXAB-10'].map((patente) => ({ id: patente, patente, nombre: null, codigo: null }))
const ot = (x: Partial<OTDePatente>): OTDePatente => ({
  id: 'o1', folio: 'OT-1', tipo: 'correctivo', estado: 'creada', fecha_programada: null, fecha_termino: null,
  created_at: '2026-01-01', preparacion_ok_at: null, archivado_at: null, observaciones: null, trabajo_realizado: null,
  cuadrilla: null, tecnico: null, responsable: null, jornadas: [], ...x,
})

describe('buscador por patente', () => {
  it('la patente calza con guion, espacio o minúsculas', () => {
    for (const t of ['ABCD-44', 'abcd44', ' abcd 44 ']) {
      expect(normalizarPatente(t)).toBe('ABCD44')
      expect(equipoExacto(equipos, t)?.id).toBe('ABCD-44')
    }
    expect(equipoExacto(equipos, '')).toBeNull()
    expect(equipoExacto(equipos, 'ABCD')).toBeNull()
  })

  it('sugiere por una parte de la patente y pone primero las que parten igual', () => {
    expect(buscarEquipos(equipos, 'ab').map((e) => e.id)).toEqual(['ABCD-42', 'ABCD-44', 'XXAB-10'])
    expect(buscarEquipos(equipos, '60').map((e) => e.id)).toEqual(['WXYZ-60'])
    expect(buscarEquipos(equipos, 'a')).toEqual([])
  })

  it('ninguna OT se pierde, sea cual sea su estado, y cada OS queda en su OT', () => {
    const estados = ['creada', 'asignada', 'en_ejecucion', 'pausada', 'ejecutada_ok', 'ejecutada_con_observaciones',
      'no_ejecutada', 'cancelada', 'cerrada', 'estado_nuevo']
    const os = [{ id: 's1', ot_id: 'cerrada' }, { id: 's2', ot_id: 'cerrada' }] as OSDePatente[]
    const g = agruparOTs(estados.map((e) => ot({ id: e, estado: e })), os)
    expect(g.abiertas.length + g.terminadas.length + g.anuladas.length).toBe(estados.length)
    expect(g.terminadas.find((o) => o.id === 'cerrada')?.os.map((o) => o.id)).toEqual(['s1', 's2'])
    expect(g.anuladas.map((o) => o.id).sort()).toEqual(['cancelada', 'no_ejecutada'])
  })

  it('la más nueva va primero', () => {
    const g = agruparOTs([ot({ id: 'a', created_at: '2026-01-01' }), ot({ id: 'b', created_at: '2026-05-01' })], [])
    expect(g.abiertas.map((o) => o.id)).toEqual(['b', 'a'])
  })

  it('solo se abre para trabajar una OT liberada y activa', () => {
    expect(sePuedeTrabajar(ot({ estado: 'asignada', preparacion_ok_at: '2026-01-01' }))).toBe(true)
    expect(sePuedeTrabajar(ot({ estado: 'asignada' }))).toBe(false)
    expect(sePuedeTrabajar(ot({ estado: 'cerrada', preparacion_ok_at: '2026-01-01' }))).toBe(false)
  })

  it('título y nombres salen del plan y, si no hay, de la OT', () => {
    const conPlan = ot({ observaciones: 'x', jornadas: [{ titulo: 'Lavado', cuadrilla: 'Mecánico Uno, Mecánico Dos' }, { titulo: 'Lavado', cuadrilla: 'Mecánico Uno' }] })
    expect(tituloOT(conPlan)).toBe('Lavado')
    expect(quienesOT(conPlan)).toBe('Mecánico Uno, Mecánico Dos')
    const sinPlan = ot({ observaciones: '\nCambio de frenos\nmás', jornadas: null, responsable: { nombre_completo: 'Ana' } })
    expect(tituloOT(sinPlan)).toBe('Cambio de frenos')
    expect(quienesOT(sinPlan)).toBe('Ana')
  })
})
