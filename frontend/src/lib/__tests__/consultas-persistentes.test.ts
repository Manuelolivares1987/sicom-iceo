import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import {
  claveEsPersistible, debePersistirConsulta, fijarUsuarioConsultas, guardarConsultasYa, borrarConsultas,
  restaurarConsultas, persisterConsultas,
} from '@/lib/offline/consultas-persistentes'

describe('qué se guarda del panel en el equipo', () => {
  it('lo operacional sí', () => {
    for (const k of [['taller-hoy'], ['ordenes-trabajo', { estado: 'x' }], ['activos'], ['stock-bodega', 'b1'],
      ['combustible', 'estanques'], ['rol-permisos-overrides'], ['permisos-extra', 'u1'], ['calama', 'dashboard'],
      ['planes-mantenimiento'], ['prevencion-control-documental'], ['calidad-puntos-retencion'], ['bodega-mundos'], ['faenas']]) {
      expect(claveEsPersistible(k), JSON.stringify(k)).toBe(true)
    }
  })

  it('lo sensible y lo no listado, nunca', () => {
    for (const k of [['bono-cartola'], ['bono-periodos'], ['costos-por-ot'], ['informe-costos'], ['panel-gerencia'],
      ['cxc-cartera'], ['tiempos-nc'], ['tarifas-hh'], ['iceo-periodo'], ['copiloto-panel'], ['ppto-resumen'],
      ['os-presupuesto', 'x'], ['valorizacion-total'], ['bodega-oc'], ['franke-ventas'], ['franke-compras'],
      ['recobro-ot', 'x'], ['portal-vale-accesos'], ['admin-usuarios'], ['cotiz-ofertas'], ['taller', 'costos'],
      ['algo-que-no-esta'], [42]]) {
      expect(claveEsPersistible(k), JSON.stringify(k)).toBe(false)
    }
    expect(claveEsPersistible(['activos'], { sensible: true })).toBe(false)
  })

  it('solo lo que terminó bien y no pesa más de 2 MB', () => {
    const ok = { queryKey: ['activos'], meta: undefined, state: { status: 'success', data: [1, 2] } }
    expect(debePersistirConsulta(ok as never)).toBe(true)
    expect(debePersistirConsulta({ ...ok, state: { status: 'error', data: undefined } } as never)).toBe(false)
    const grande = 'x'.repeat(2 * 1024 * 1024 + 10)
    expect(debePersistirConsulta({ ...ok, state: { status: 'success', data: { grande } } } as never)).toBe(false)
  })

  it('guarda por usuario, restaura y se borra al cerrar sesión', async () => {
    fijarUsuarioConsultas('u1')
    const qc = new QueryClient()
    qc.setQueryData(['taller-hoy'], { atrasadas: 2 })
    qc.setQueryData(['bono-cartola'], { monto: 1 })
    await guardarConsultasYa(qc)
    const guardado = await persisterConsultas.restoreClient()
    const claves = guardado!.clientState.queries.map((q) => q.queryKey[0])
    expect(claves).toEqual(['taller-hoy'])

    const qc2 = new QueryClient()
    await restaurarConsultas(qc2)
    expect(qc2.getQueryData(['taller-hoy'])).toEqual({ atrasadas: 2 })

    await borrarConsultas()
    fijarUsuarioConsultas('u1')
    expect(await persisterConsultas.restoreClient()).toBeUndefined()
  })
})
