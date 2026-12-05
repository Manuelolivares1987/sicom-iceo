// [MIG751] Conteo físico de punta a punta: contar → revisar diferencias →
// aprobar y ajustar el stock. Antes «Finalizar conteo» dejaba el conteo
// terminado y el stock nunca se corregía. Además: el bodeguero no ve el botón
// de aprobar, un conteo pegado se cancela con motivo, y «Bajo mínimo» muestra
// solo mínimos reales con «Pedir reposición». Datos ficticios.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { FakeSupabase } from './fake-supabase'
import type { Page } from '@playwright/test'

const BOD = 'b0000000-0000-4000-8000-000000000751'
const C1 = 'c0000000-0000-4000-8000-000000000751'
const C_PEGADO = 'c0000000-0000-4000-8000-000000000140'
const P1 = 'd0000000-0000-4000-8000-000000000001'
const P2 = 'd0000000-0000-4000-8000-000000000002'
const P3 = 'd0000000-0000-4000-8000-000000000003'
const CAPT = process.env.E2E_CAPTURAS
const foto = async (page: Page, n: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${n}.png`, fullPage: true }) }

const haceDias = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString()
const BODEGA = { id: BOD, nombre: 'Bodega Central Coquimbo', codigo: 'BOD-CQB-F01' }
const prod = (id: string, codigo: string, nombre: string, extra: Record<string, unknown> = {}) =>
  ({ id, codigo, nombre, unidad_medida: 'un', categoria: 'repuestos', stock_minimo: 0, stock_maximo: null, ...extra })

function prepararConteo(fake: FakeSupabase) {
  fake.tablas.bodegas = [BODEGA]
  fake.tablas.productos = [
    prod(P1, 'FIL-001', 'Filtro de aceite Mack'),
    prod(P2, 'COR-002', 'Correa alternador'),
    prod(P3, 'AMP-003', 'Ampolleta H4'),
  ]
  fake.tablas.stock_bodega = [{ id: 's3', bodega_id: BOD, producto_id: P3, cantidad: 5, costo_promedio: 1000 }]
  fake.tablas.conteos_inventario = [{
    id: C1, bodega_id: BOD, tipo: 'general', estado: 'en_proceso', fecha_inicio: haceDias(1), created_at: haceDias(1),
    bodega: { nombre: BODEGA.nombre }, responsable: { nombre_completo: 'Gustavo Bodega' }, supervisor: null,
  }]
  // Dos productos ya contados: uno falta (−2 × $5.000) y otro cuadra.
  fake.tablas.conteo_detalle = [
    { id: 'l1', conteo_id: C1, producto_id: P1, stock_sistema: 10, stock_fisico: 8, diferencia_valorizada: 10000,
      ajuste_aplicado: false, created_at: haceDias(1), producto: { codigo: 'FIL-001', nombre: 'Filtro de aceite Mack', unidad_medida: 'un' } },
    { id: 'l2', conteo_id: C1, producto_id: P2, stock_sistema: 4, stock_fisico: 4, diferencia_valorizada: 0,
      ajuste_aplicado: false, created_at: haceDias(1), producto: { codigo: 'COR-002', nombre: 'Correa alternador', unidad_medida: 'un' } },
  ]
  fake.rpcs.rpc_aprobar_conteo_inventario = (a, db) => {
    const c = db.tablas.conteos_inventario.find((r) => r.id === a.p_conteo_id)!
    if (c.estado !== 'completado') throw new Error('Solo se puede aprobar un conteo terminado.')
    c.estado = 'aprobado'
    return { conteo_id: c.id, ajustes_generados: 2, ajustes_positivos: 1, ajustes_negativos: 1 }
  }
}

test('Jefatura: cuenta, revisa diferencias con totales y aprueba el ajuste del stock', async ({ page, fake, conSesion, erroresJs }) => {
  fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Jefe de Bodega' }, null)
  prepararConteo(fake)
  fake.rpcs.fn_inventario_puede_aprobar = () => true
  await conSesion()

  await page.goto('/dashboard/inventario/conteo/')
  await expect(page.getByRole('heading', { name: 'Conteo de inventario' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Seguir contando' }).click()

  // Cuenta un producto más: hay 7 y el sistema dice 5.
  await page.getByPlaceholder('Buscar por codigo o nombre...').fill('Ampolleta')
  await page.getByRole('button', { name: /Ampolleta H4/ }).click()
  await page.getByPlaceholder('Cantidad contada...').fill('7')
  await page.getByRole('button', { name: 'Registrar', exact: true }).click()
  await expect.poll(() => fake.llamadas.filter((l) => l.metodo === 'POST' && l.ruta === 'conteo_detalle').length).toBe(1)
  const linea = fake.llamadas.find((l) => l.metodo === 'POST' && l.ruta === 'conteo_detalle')!.cuerpo as Record<string, unknown>
  expect(linea).toMatchObject({ conteo_id: C1, producto_id: P3, stock_sistema: 5, stock_fisico: 7, diferencia_valorizada: 2000 })
  await foto(page, '01-contando')

  await page.getByRole('button', { name: /Terminé de contar: revisar diferencias/ }).click()
  await expect(page.getByRole('heading', { name: 'Revisar diferencias' })).toBeVisible()
  expect(fake.tablas.conteos_inventario[0].estado).toBe('completado')

  const tabla = page.getByTestId('tabla-diferencias')
  await expect(tabla.getByText('Filtro de aceite Mack')).toBeVisible()
  await expect(tabla.getByText('−$10.000').first()).toBeVisible()
  await expect(tabla.getByText('+$2.000').first()).toBeVisible()
  // Lo que cuadra no aparece mientras esté «solo los que no cuadran».
  await expect(tabla.getByText('Correa alternador')).toHaveCount(0)
  await expect(page.getByTestId('total-neto')).toHaveText('−$8.000')
  await page.setViewportSize({ width: 1366, height: 900 })
  await foto(page, '02-revisar-diferencias')

  await page.getByRole('button', { name: 'Aprobar y ajustar el stock' }).click()
  await expect(page.getByText(/Se cambiará el stock de 2 productos/)).toBeVisible()
  await page.getByRole('button', { name: 'Sí, ajustar el stock' }).click()
  await expect(page.getByRole('heading', { name: 'Stock ajustado' })).toBeVisible()
  expect(fake.rpcLlamadas('rpc_aprobar_conteo_inventario')).toHaveLength(1)
  expect((fake.rpcLlamadas('rpc_aprobar_conteo_inventario')[0].cuerpo as Record<string, unknown>).p_conteo_id).toBe(C1)
  await foto(page, '03-stock-ajustado')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Bodeguero: termina el conteo pero no ve el botón de aprobar', async ({ page, fake, conSesion, erroresJs }) => {
  fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Gustavo Bodega' }, null)
  prepararConteo(fake)
  fake.tablas.conteos_inventario[0].estado = 'completado'
  fake.rpcs.fn_inventario_puede_aprobar = () => false
  await conSesion()

  await page.goto('/dashboard/inventario/conteo/')
  await expect(page.getByText(/1 conteo terminado esperando/)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /Revisar diferencias/ }).click()
  await expect(page.getByTestId('total-neto')).toHaveText('−$10.000')
  await expect(page.getByText(/Avísele a su jefe/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Aprobar y ajustar el stock' })).toHaveCount(0)
  expect(fake.rpcLlamadas('rpc_aprobar_conteo_inventario')).toHaveLength(0)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Conteo pegado hace 140 días: se cancela con motivo', async ({ page, fake, conSesion, erroresJs }) => {
  fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Gustavo Bodega' }, null)
  fake.tablas.bodegas = [BODEGA]
  fake.tablas.conteos_inventario = [{
    id: C_PEGADO, bodega_id: BOD, tipo: 'general', estado: 'en_proceso', fecha_inicio: haceDias(140), created_at: haceDias(140),
    bodega: { nombre: BODEGA.nombre }, responsable: { nombre_completo: 'Gustavo Bodega' }, supervisor: null,
  }]
  fake.tablas.conteo_detalle = []
  fake.rpcs.fn_inventario_puede_aprobar = () => false
  fake.rpcs.rpc_cancelar_conteo_inventario = (a, db) => {
    const c = db.tablas.conteos_inventario.find((r) => r.id === a.p_conteo_id)!
    Object.assign(c, { estado: 'cancelado', motivo_cancelacion: a.p_motivo })
    return { conteo_id: c.id, estado: 'cancelado' }
  }
  await conSesion()

  await page.goto('/dashboard/inventario/conteo/')
  await expect(page.getByText(/Lleva 140 días abierto/)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Cancelar conteo' }).click()
  const boton = page.getByRole('button', { name: 'Cancelar conteo' })
  await expect(boton).toBeDisabled()
  await page.getByLabel('¿Por qué se cancela este conteo?').fill('Quedó abierto y nunca se terminó')
  await boton.click()
  await expect.poll(() => fake.rpcLlamadas('rpc_cancelar_conteo_inventario').length).toBe(1)
  expect((fake.rpcLlamadas('rpc_cancelar_conteo_inventario')[0].cuerpo as Record<string, unknown>).p_motivo)
    .toBe('Quedó abierto y nunca se terminó')
  await expect(page.getByRole('heading', { name: 'Conteo de inventario' })).toBeVisible()
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Panel Bodega: bajo mínimo solo con mínimos reales y «Pedir reposición» arma la OC', async ({ page, fake, conSesion, erroresJs }) => {
  fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Gustavo Bodega' }, null)
  const pConMin = prod(P1, 'FIL-001', 'Filtro de aceite Mack', { stock_minimo: 10, stock_maximo: 20 })
  const pSinMin = prod(P2, 'COR-002', 'Correa alternador')
  fake.tablas.bodegas = [BODEGA]
  fake.tablas.productos = [pConMin, pSinMin]
  fake.tablas.stock_bodega = [
    { id: 's1', bodega_id: BOD, producto_id: P1, cantidad: 2, costo_promedio: 5000, valor_total: 10000, producto: pConMin, bodega: BODEGA },
    { id: 's2', bodega_id: BOD, producto_id: P2, cantidad: 0, costo_promedio: 3000, valor_total: 0, producto: pSinMin, bodega: BODEGA },
  ]
  fake.tablas.conteos_inventario = []
  await conSesion()

  await page.goto('/dashboard/inventario/')
  await expect(page.getByRole('heading', { name: 'Panel Bodega' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('kpi-bajo-minimo')).toHaveText('1')
  await page.getByRole('tab', { name: /Bajo mínimo/ }).click()
  const tabla = page.getByTestId('tabla-bajo-minimo')
  await expect(tabla.getByText('Filtro de aceite Mack')).toBeVisible()
  await expect(tabla.getByText('Correa alternador')).toHaveCount(0)
  await foto(page, '04-bajo-minimo')
  await tabla.getByRole('link', { name: 'Pedir reposición' }).click()
  await expect(page).toHaveURL(new RegExp(`/dashboard/abastecimiento/oc/nueva/?\\?producto=${P1}&cantidad=18`))
  await expect(page.locator(`select option[value="${P1}"]:checked`)).toHaveCount(1, { timeout: 20_000 })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
