import { expect, test } from 'vitest'
import { diasDelMes, filasGantt, mesesPrograma, nombreTrimestre, camionesAdicionales, avanceGeneral, avancePeriodo, estadoPunto } from '@/lib/portal-esm-programa'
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

const grupo = (realizados: number, comprometidos: number) => ({ realizados, comprometidos, firmados: 0, pct_realizado: 0, pct_firmado: 0 })
const avance = (faena: string, inicio: string, inst: [number, number], cam: [number, number] | null, extra = {}) => ({
  ...grupo(inst[0] + (cam?.[0] ?? 0), inst[1] + (cam?.[1] ?? 0)), faena, inicio, trimestre: '', unidad: 'servicios' as const, vigencia: null,
  patentes: [] as string[], instalaciones: grupo(...inst), camiones: cam && grupo(...cam), ...extra,
})

test('adicionales: solo los camiones que superan el contrato', () => {
  const con = (n: number) => ({ patentes: Array.from({ length: n }, (_, k) => `P${k}`), camiones: grupo(0, 20) })
  expect(camionesAdicionales(con(22))).toBe(2)
  expect(camionesAdicionales(con(20))).toBe(0)
  expect(camionesAdicionales({ patentes: ['A'], camiones: null })).toBe(0)
})

test('el avance general es ejecutado sobre exigido, con combustibles y lubricantes por separado', () => {
  const g = avanceGeneral([avance('C', '2026-11-01', [12, 25], [6, 20]), avance('S', '2026-10-01', [2, 8], [5, 8]),
    avance('L', '2026-10-01', [37, 38], null, { unidad: 'actividades' })])
  expect(g.camiones).toEqual({ hechos: 11, exigidos: 28, pct: (100 * 11) / 28 })
  expect(g.instalaciones).toMatchObject({ hechos: 14, exigidos: 33 })
  expect(g.combustibles).toMatchObject({ hechos: 25, exigidos: 61 })
  expect(g.lubricantes).toMatchObject({ hechos: 37, exigidos: 38 })
  expect(avanceGeneral([]).combustibles).toBeNull()
})

test('periodo: vigente y anterior por faena', () => {
  const filas = [avance('S', '2027-01-01', [0, 8], null), avance('S', '2026-10-01', [2, 8], null), avance('C', '2026-11-01', [1, 25], null)]
  expect(avancePeriodo(filas, false).map((a) => a.inicio)).toEqual(['2027-01-01', '2026-11-01'])
  expect(avancePeriodo(filas, true).map((a) => a.inicio)).toEqual(['2026-10-01'])
})

test('estado de un punto: lo hecho manda; lo vencido sin hacer queda pendiente', () => {
  const s = (fecha_plan: string, estado: string, fecha_real: string | null = null) => ({ id: fecha_plan, faena: 'C', instalacion: 'E', tipo: 'mantencion', fecha_plan, fecha_real, estado }) as never
  const ver = (...filas: never[]) => estadoPunto(filas, { faena: 'C', instalacion: 'E' }, 'mantencion', '2026-11-01', '2026-12-31')
  expect(ver(s('2026-12-15', 'sin_registro'), s('2026-12-22', 'firmado', '2026-12-23'))).toEqual({ clase: 'firmado', fecha: '2026-12-23' })
  expect(ver(s('2026-12-07', 'sin_registro'), s('2027-01-07', 'programado'))).toEqual({ clase: 'planificado', fecha: '2027-01-07' })
  expect(ver(s('2026-12-07', 'sin_registro'))).toEqual({ clase: 'pendiente', fecha: null })
  expect(ver(s('2027-02-02', 'programado'))).toEqual({ clase: 'pendiente', fecha: null }) // otro trimestre
})
