import { describe, expect, test } from 'vitest'
import { agendaPorDia, contarPor, filtrarServicios, FILTRO_VACIO, labelDia, labelMes, mesDe } from '@/lib/portal-esm'
import type { ServicioEsm } from '@/lib/services/portal-esm'

const s = (id: string, extra: Partial<ServicioEsm> = {}): ServicioEsm => ({
  id, numero: `CAL-${id}`, fecha: '2026-12-15', faena: 'Centinela', instalacion: 'EESS Óxido', patente: null,
  tipo: 'calibracion', firmado: true, firmado_por: 'R. Alvarado', tecnico: null, informe_url: 'https://x/1.pdf', ...extra,
})
const lista = [s('1'), s('2', { firmado: false, tipo: 'mantencion' }), s('3', { faena: 'Spence', fecha: '2026-10-20', patente: 'SZBK99' })]

describe('filtrarServicios', () => {
  test('sin filtros devuelve todo', () => expect(filtrarServicios(lista, FILTRO_VACIO)).toHaveLength(3))
  test('por faena, mes, tipo y estado', () => {
    const ids = (f: object) => filtrarServicios(lista, { ...FILTRO_VACIO, ...f }).map((x) => x.id)
    expect(ids({ faena: 'Spence' })).toEqual(['3'])
    expect(ids({ mes: '2026-12' })).toEqual(['1', '2'])
    expect(ids({ tipo: 'mantencion' })).toEqual(['2'])
    expect(ids({ estado: 'por_firmar' })).toEqual(['2'])
    expect(ids({ estado: 'firmado' })).toEqual(['1', '3'])
  })
  test('busca sin importar tildes ni mayúsculas, y por patente', () => {
    expect(filtrarServicios(lista, { ...FILTRO_VACIO, texto: 'oxido' })).toHaveLength(3)
    expect(filtrarServicios(lista, { ...FILTRO_VACIO, texto: 'szbk' }).map((x) => x.id)).toEqual(['3'])
  })
})

test('contarPor separa firmados y por firmar', () => {
  expect(contarPor(lista, (x) => mesDe(x.fecha))).toEqual([
    { clave: '2026-12', total: 2, firmados: 1, porFirmar: 1 },
    { clave: '2026-10', total: 1, firmados: 1, porFirmar: 0 },
  ])
})

test('agendaPorDia agrupa y ordena por fecha', () => {
  const r = agendaPorDia([s('b', { fecha: '2026-12-23' }), s('a', { fecha: '2026-12-21' }), s('c', { fecha: '2026-12-21' })])
  expect(r.map((d) => [d.fecha, d.items.length])).toEqual([['2026-12-21', 2], ['2026-12-23', 1]])
})

test('las fechas no se corren un día por la zona horaria', () => {
  expect(labelDia('2026-12-21')).toMatch(/^Lunes.*21 de diciembre$/)
  expect(labelMes('2026-12')).toBe('Diciembre de 2026')
})
