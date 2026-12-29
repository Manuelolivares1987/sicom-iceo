import ExcelJS from 'exceljs'
import { describe, expect, it, vi } from 'vitest'
import { proyectarEquipo, type EquipoPrev, type OperacionPrev, type Proyeccion, type RepuestoPrev, type Visita } from '../proyeccion-preventiva'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import { libroPauta } from '@/components/mantenimiento/preventivo/excel-pauta'

const HOY = '2026-12-15'
const equipo: EquipoPrev = {
  activo_id: 'a1', patente: 'AAAA-11', codigo: null, nombre: null, faena: 'Mina', estado: 'operativo', zona: 'Calama',
  modelo_id: 'm', modelo: 'Volvo X', intervalo: 400, meses_max: 12, anio: 2024, horometro: 2300, horas_por_dia: 5, horas_30d: 150,
  ultima_lectura: HOY, plan_id: 'p', proxima_pauta: null, horas_faltan: 100, estado_preventiva: 'al_dia', ot_abierta: 'OT-9',
  ultima_fecha: '2026-10-16', ultima_horas: 2000,
}
const op = (id: string, operacion: string, cada: number): OperacionPrev =>
  ({ id, modelo_id: 'm', orden: 1, operacion, accion: 'sustituir', cada_servicios: cada, cada_meses: null, sistema: null, nota: null })
const rep = (id: string, descripcion: string, x: Partial<RepuestoPrev> = {}): RepuestoPrev => ({
  id, operacion_id: 'aceite', modelo_id: 'm', orden: 0, n_parte: `NP-${id}`, descripcion, cantidad: 1, unidad: 'un', producto_id: null,
  producto_codigo: null, producto_nombre: null, stock_total: 0, cod_softland: `SL-${id}`, cods_equivalentes: null, condicion: null,
  solo_patentes: null, confirmar_aplica: false, confirmar_parte: false, segun_indicador: false, dias_entrega: 15, contenido_envase: 1, nota: null, ...x,
})
const OPS = [op('aceite', 'Cambiar aceite', 1), op('engrase', 'Engrasar', 1), op('caja', 'Aceite de caja', 8)]
const REPS = [rep('ac', 'Aceite', { cantidad: 35, unidad: 'L', stock_total: 2, contenido_envase: 19 }), rep('fi', 'Filtro', { stock_equivalente: 3 }),
  rep('cj', 'Aceite caja', { operacion_id: 'caja' })]
const proyectar = (x: Partial<EquipoPrev> = {}) =>
  proyectarEquipo({ ...equipo, ...x }, OPS, REPS, { cambios: [], ots: [], registros: [{ id: 'r', activo_id: 'a1', operacion_id: 'caja', fecha: '2026-09-01', horas: 1900, nota: null, quien: null }] }, HOY)

/** Lo que vería quien abre el archivo. */
async function abrir(p: Proyeccion, visita?: Visita, descripciones = {}) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await (await libroPauta(p, visita, descripciones)).xlsx.writeBuffer())
  const ws = wb.getWorksheet('Pauta')!
  const filas: unknown[][] = []
  ws.eachRow((r) => { filas.push((r.values as unknown[]).slice(1)) })
  const i = filas.findIndex((f) => f[0] === 'Trabajo')
  return { ws, ficha: filas.slice(0, i), tabla: filas.slice(i + 1) }
}

describe('la pauta de un equipo en Excel', () => {
  it('trae solo lo que toca en la visita, una fila por repuesto', async () => {
    const p = proyectar()
    const { ws, ficha, tabla } = await abrir(p, p.visitas[0], { 'SL-AC': 'ACEITE X / ALT-1' })
    expect(ficha[0][0]).toContain('AAAA-11')
    expect(ficha).toContainEqual(['OT', 'OT-9'])
    expect(tabla).toHaveLength(3)
    expect(tabla[0][0]).toBe('Cambiar aceite')
    expect(tabla[0].slice(3, 10)).toEqual(['Aceite', 'NP-ac', 'SL-ac', 'ACEITE X / ALT-1', 35, 'L', 'En bodega: 38 L'])
    expect(tabla[1][0]).toBeFalsy()
    expect(tabla[1].slice(3, 10)).toEqual(['Filtro', 'NP-fi', 'SL-fi', 'sin descripción en Softland', 1, 'un', 'Sin stock · hay 3 de un equivalente'])
    expect(tabla[2][0]).toBe('Engrasar')
    // Editable: nada combinado ni protegido.
    expect(ws.hasMerges).toBe(false)
    expect((ws as unknown as { sheetProtection: unknown }).sheetProtection ?? null).toBeNull()
  })

  it('en una visita futura la última vez es la real y no la proyectada, y no lleva la OT actual', async () => {
    const p = proyectar()
    const { ficha, tabla } = await abrir(p, p.visitas[1])
    expect(tabla[0][2]).toContain('2.000 h')
    expect(ficha.some((f) => f[0] === 'OT')).toBe(false)
  })

  it('la vencida dice desde cuándo', async () => {
    const p = proyectar({ horas_faltan: -50 })
    const toca = (await abrir(p, p.visitas[0])).ficha.find((f) => f[0] === 'Toca')!
    expect(toca[1]).toMatch(/vencida desde el 05.dic.26/)
  })

  it('un equipo detenido, sin fecha, baja su programa completo con repuestos', async () => {
    const p = proyectar({ horas_por_dia: 0 })
    expect(p.visitas).toHaveLength(0)
    const { ficha, tabla } = await abrir(p)
    expect(ficha[0][0]).toContain('Programa completo')
    expect(ficha.some((f) => f[0] === 'Aviso' && String(f[1]).includes('detenido'))).toBe(true)
    expect(tabla.map((f) => f[3])).toContain('Aceite caja')
  })
})
