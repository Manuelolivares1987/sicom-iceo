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

  // [Ola 1] Las pantallas del grupo Taller del menú tienen que abrir sin señal.
  it('las consultas del taller se guardan (Hoy, OT, plan, Gantt, problemas y repuestos)', () => {
    for (const k of [
      ['taller-hoy'], ['ordenes-trabajo', { responsable_id: 'u1' }], ['orden-trabajo', 'ot1'], ['checklist-v3', 'ot1'],
      ['evidencias-ot', 'ot1'], ['materiales-ot', 'ot1'], ['historial-ot', 'ot1'], ['ot-jornadas', 'ot1'], ['ot-notas', 'ot1'],
      ['os-de-ot', 'ot1'], ['nc-de-ot', 'ot1'], ['taller-tecnicos-activos'], ['os-abiertas-taller'],
      ['taller', 'plan', 'p1'], ['taller', 'dias', 'p1'], ['taller', 'jornadas', 'p1'], ['taller', 'kpi', 'p1'],
      ['taller-ot-arrastre', 'p1'], ['cierres-por-validar'], ['preventivas-due', 15], ['recepciones-por-planificar'],
      ['nc-ot-por-agendar'], ['flota-dashboard'], ['equipos-padre'],
      ['gantt-taller', '2026-12-01', '2026-12-13', 'Coquimbo'], ['gantt-camiones', 'Coquimbo'], ['pantallas-taller'],
      ['nc-recepcion'], ['nc-insumos-operador', 'n1'], ['nc-notas-operador'], ['vales-equipo'], ['recursos-por-aprobar'],
      ['seguimiento-repuestos'], ['vale-equipos-listos'], ['productos-nc'], ['ots-stats', undefined],
    ]) {
      expect(claveEsPersistible(k), JSON.stringify(k)).toBe(true)
    }
    // Lo sensible del taller sigue fuera aunque la pantalla lo pida.
    for (const k of [['tarifas-hh'], ['conceptos-bono'], ['os-presupuesto', 'ot1'], ['taller', 'usuarios'], ['tiempos-taller']]) {
      expect(claveEsPersistible(k), JSON.stringify(k)).toBe(false)
    }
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
