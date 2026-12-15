import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import { esFlota, lugarDe, porUrgenciaYZona, porZona, zonaDe, type FichaFlota } from '../flota-zona'

const ficha = (x: Partial<FichaFlota> = {}): FichaFlota =>
  ({ id: 'a', tipo: 'camion', operacion: 'Calama', es_externo: false, estado_comercial: 'arrendado', ...x })

describe('qué es flota', () => {
  it('camiones y camionetas propios', () => {
    expect(['camion', 'camion_cisterna', 'camioneta'].every((tipo) => esFlota(ficha({ tipo })))).toBe(true)
  })
  it('fuera bombas, equipos menores, externos, en venta y vendidos', () => {
    for (const x of [{ tipo: 'bomba' }, { tipo: 'equipo_menor' }, { tipo: null }, { es_externo: true },
      { estado_comercial: 'en_venta' }, { estado_comercial: 'vendido' }]) expect(esFlota(ficha(x))).toBe(false)
  })
})

describe('dónde está', () => {
  const AHORA = Date.parse('2026-12-15T12:00:00Z')
  const en = (latitud: number, longitud: number, ts_gps = '2026-12-15T11:00:00Z') => ({ latitud, longitud, ts_gps })
  const lugar = (ubicacion_actual: string | null, cliente_actual: string | null, gps: ReturnType<typeof en> | null = null) =>
    lugarDe({ ubicacion_actual, cliente_actual, gps }, AHORA)
  it('manda el planificador, con el cliente', () => {
    expect(lugar('Faena Nueva Victoria', 'Esmax', en(-20.91, -69.63))).toBe('Faena Nueva Victoria · Esmax')
    expect(lugar('Taller Pillado, Coquimbo', 'Sin contrato')).toBe('Taller Pillado, Coquimbo')
    expect(lugar(null, null)).toBe('Sin ubicación')
  })
  it('si el GPS lo ve en el taller, está en el taller; y al revés', () => {
    expect(lugar('Faena Galanta', 'Cliente', en(-29.975, -71.265))).toBe('Taller Coquimbo · Cliente')
    expect(lugar('Taller Pillado, Coquimbo', 'Cliente', en(-25.93, -70.07))).toBe('Fuera del taller según GPS · Cliente')
  })
  it('un GPS viejo no corrige nada', () => {
    expect(lugar('Faena Galanta', null, en(-29.975, -71.265, '2026-12-01T11:00:00Z'))).toBe('Faena Galanta')
  })
})

describe('zonas', () => {
  it('lo que no es Calama ni Coquimbo queda a la vista como «Sin zona»', () => {
    expect([zonaDe('Calama'), zonaDe('Coquimbo'), zonaDe(null)]).toEqual(['Calama', 'Coquimbo', 'Sin zona'])
  })
  it('todo lo vencido va antes que lo próximo, en las dos zonas', () => {
    const f = (n: number, s: string | null, z: string) => ({ n, s, z })
    const filas = [f(1, 'vencida', 'Coquimbo'), f(2, 'vencida', 'Calama'), f(3, 'proxima', 'Calama'), f(4, 'al_dia', 'Calama'), f(5, null, 'Calama')]
    expect(porUrgenciaYZona(filas, (x) => x.s, (x) => x.z).map((g) => [g.grupo, g.zona, g.filas.map((x) => x.n)])).toEqual([
      ['Vencidas', 'Calama', [2]], ['Vencidas', 'Coquimbo', [1]], ['Próximas a vencer', 'Calama', [3]], ['Resto de la flota', 'Calama', [4, 5]],
    ])
  })
  it('separa sin perder el orden ni filas, y omite zonas vacías', () => {
    const filas = [{ n: 1, z: 'Coquimbo' }, { n: 2, z: undefined }, { n: 3, z: 'Coquimbo' }]
    expect(porZona(filas, (f) => f.z).map((g) => [g.zona, g.filas.map((f) => f.n)]))
      .toEqual([['Coquimbo', [1, 3]], ['Sin zona', [2]]])
  })
})
