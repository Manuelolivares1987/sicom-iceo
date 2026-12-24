// Fiabilidad: marcar varios estados en la torta, tiempo en control de calidad
// y Excel comercial. Datos ficticios.
import ExcelJS from 'exceljs'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import type { FakeSupabase } from './fake-supabase'

const EQUIPOS = [
  { id: 'a1', patente: 'AAAA-11', estados: ['A', 'A', 'A'] },
  { id: 'a2', patente: 'BBBB-22', estados: ['D', 'D', 'D'] },
  { id: 'a3', patente: 'CCCC-33', estados: ['M', 'Q', 'Q'] },
]
const DIAS = ['2026-12-01', '2026-12-02', '2026-12-03']

const fiabilidad = (e: (typeof EQUIPOS)[number]) => {
  const down = e.estados.filter((s) => 'MTFRHQ'.includes(s)).length
  const up = e.estados.length - down
  return {
    activo_id: e.id, patente: e.patente, categoria_uso: 'arriendo_comercial',
    dias_observados: 3, dias_up: up, dias_down: down, eventos_falla: e.estados.includes('M') ? 1 : 0,
    mtbf_dias: up, mttr_dias: 1, disponibilidad_inherente: up / 3, disponibilidad_fisica: up / 3,
  }
}
const CATEGORIAS = [{
  categoria: 'arriendo_comercial', total_equipos: 3, dias_equipo: 9, dias_up: 6, dias_down: 3,
  eventos_falla_total: 1, disponibilidad_fisica: 0.67, utilizacion_bruta: 0.33, mtbf_agregado: 6, mttr_agregado: 1,
}]
const celdas = (clave: string) => EQUIPOS.flatMap((e) =>
  DIAS.map((fecha, i) => ({ activo_id: e.id, fecha, [clave]: e.estados[i] })))

function preparar(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'administrador', solo_su_faena: false }, null)
  fake.tablas.activos = EQUIPOS.map((e) => ({
    id: e.id, patente: e.patente, nombre: `Equipo ${e.patente}`, tipo: 'camion', estado: 'operativo',
    es_prueba: false, es_externo: false, categoria_uso: 'arriendo_comercial', cliente_actual: 'Cliente Demo',
    anio_fabricacion: 2020, capacidad: '15.000 L', modelo: { nombre: 'Demo', marca: { nombre: 'Marca' } },
  }))
  fake.tablas.v_estado_diario_fiabilidad = celdas('estado_codigo')
  fake.rpcs.fn_calcular_fiabilidad_flota = () => CATEGORIAS
  fake.rpcs.fn_calcular_fiabilidad_activo = (a) => EQUIPOS.filter((e) => e.id === a.p_activo_id).map(fiabilidad)
  fake.rpcs.fn_calcular_oee_fiabilidad_activo = () => [{}]
  fake.rpcs.fn_fiabilidad_excluidos = () => []
  fake.rpcs.fn_reporte_fiabilidad_publico = () => ({
    desde: DIAS[0], hasta: DIAS[2], categorias: CATEGORIAS, combustible: [], matriz: celdas('estado'),
    equipos: EQUIPOS.map((e) => ({
      ...fiabilidad(e), equipamiento: `Equipo ${e.patente}`, marca: 'Marca', modelo: 'Demo', anio: 2020,
      capacidad: '15.000 L', cliente: 'Cliente Demo', contratos_dias: [],
    })),
  })
}

async function excelComercial(page: Page) {
  const [descarga] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Excel comercial/ }).click(),
  ])
  expect(descarga.suggestedFilename()).toMatch(/^flota_comercial_/)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile((await descarga.path())!)
  const ws = wb.getWorksheet('Equipos')!
  return {
    columnas: ws.columnCount,
    patentes: ws.getColumn(1).values.filter((v) => v && v !== 'Patente'),
    estados: ws.getColumn(7).values.filter((v) => v && v !== 'Estado del día'),
  }
}

for (const ruta of ['/dashboard/fiabilidad/', '/reporte-fiabilidad/']) {
  test(`varios estados a la vez y Excel comercial en ${ruta}`, async ({ page, fake, conSesion, erroresJs }) => {
    preparar(fake)
    await conSesion()
    await page.setViewportSize({ width: 1366, height: 900 })
    await page.goto(ruta)

    const estado = (nombre: RegExp) => page.locator('button[aria-pressed]').filter({ hasText: nombre })
    const excel = page.getByRole('button', { name: /Excel comercial/ })
    await expect(excel).toHaveText(/\(3\)/)

    await estado(/Disponible/).click()
    await expect(excel).toHaveText(/\(1\)/)
    await estado(/Control de calidad/).click()
    await expect(excel).toHaveText(/\(2\)/)
    await expect(estado(/Disponible/)).toHaveAttribute('aria-pressed', 'true')

    expect(await excelComercial(page)).toEqual({
      columnas: 22,
      patentes: ['BBBB-22', 'CCCC-33'],
      estados: ['D — Disponible', 'Q — Control de calidad'],
    })

    const calidad = page.locator('section').filter({ hasText: 'Tiempo en control de calidad' })
    await expect(calidad.getByText('Desde el 02-12 (2 d)')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('pantalla.png'), fullPage: true })

    await page.getByRole('button', { name: /Limpiar filtro/ }).click()
    await expect(excel).toHaveText(/\(3\)/)
    expect(erroresJs).toEqual([])
  })
}
