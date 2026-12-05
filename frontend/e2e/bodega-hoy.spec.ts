// «Hoy en bodega» (05-12-2026): la bandeja de Gustavo. Tres tarjetas con
// números, vales por camión del más viejo al más nuevo, lo que falta conseguir
// y el cierre de lo viejo CON MOTIVO (rpc_bodega_cerrar_pendientes, MIG749).
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'

const CAPT = process.env.E2E_CAPTURAS // carpeta para mirar las pantallas (opcional)
const foto = async (page: Page, nombre: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${nombre}.png`, fullPage: true }) }

const haceDias = (d: number) => new Date(Date.now() - d * 86_400_000 - 3_600_000).toISOString()
const id = (n: number) => `t0000000-0000-4000-8000-00000000000${n}`
const rid = (n: number) => `r0000000-0000-4000-8000-00000000000${n}`

const vale = (n: number, patente: string, dias: number, extra: Record<string, unknown> = {}) => ({
  id: id(n), folio: `TKT-202612-0000${n}`, qr_code: null, ot_id: `o${n}`, activo_id: `a-${patente}`, bodega_id: null,
  estado: 'emitido', emitido_por: null, firma_jefe_url: null, observacion: null, entregado_por: null, entregado_at: null,
  created_at: haceDias(dias), origen: 'ot', motivo: null, ceco_id: null, ceco_codigo: null, ceco_nombre: null,
  ot_folio: `OT-202612-0000${n}`, faena_id: null, activo_codigo: patente, activo_nombre: 'Mack', activo_patente: patente,
  emitido_por_nombre: 'Jefe Taller', entregado_por_nombre: null, n_items: 1, n_entregados: 0, n_sin_producto: 0, ...extra,
})

const item = (n: number, ticket: number, nombre: string, extra: Record<string, unknown> = {}) => ({
  id: `i${ticket}-${n}`, ticket_id: id(ticket), producto_id: `p${n}`, descripcion: nombre, unidad: 'un',
  cantidad_solicitada: 2, cantidad_entregada: 0, pendiente: 2, nc_id: null, comentario: null,
  producto_codigo: `REP-${n}`, producto_nombre: nombre, unidad_medida: 'un', fotos: null, solicitado_nombre: null, nc_descripcion: null, ...extra,
})

const recurso = (n: number, extra: Record<string, unknown>) => ({
  recurso_id: rid(n), ot_id: `o${n}`, ot_folio: `OT-202612-0010${n}`, activo_id: 'a', patente: 'FJTJ-60', descripcion: `Repuesto ${n}`,
  cantidad: 1, unidad: 'un', estado_sistema: 'en_vale', vale_folio: null, vale_estado: null, cantidad_entregada: 0,
  stock_bodega: 0, estado_simple: 'bodega_consiguiendo', nota_jefe: null, pedido_at: haceDias(2), ...extra,
})

function preparar(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Gustavo Bodega', solo_su_faena: false }, null)
  fake.tablas.v_bodega_ticket = [
    vale(3, 'HHWB-44', 0),                       // hoy
    vale(2, 'FJTJ-60', 1),
    vale(1, 'HHWB-44', 5, { estado: 'parcial' }), // el más viejo: rojo
    vale(4, 'KXYZ-11', 45),                      // viejo: va al cajón
    vale(5, 'ZZZZ-99', 2, { estado: 'entregado' }),
  ]
  fake.tablas.v_bodega_ticket_items = [
    item(1, 1, 'Filtro de aceite Mack'),
    item(2, 2, 'Pastilla de freno'),
    item(3, 3, 'Ampolleta H4'),
    item(4, 4, 'Correa alternador'),
    item(5, 1, 'Ya entregado', { cantidad_entregada: 2, pendiente: 0 }),
  ]
  fake.tablas.v_ot_recursos_estado = [
    recurso(1, { descripcion: 'Manguera radiador', vale_folio: 'TKT-202612-00002' }),       // sin código
    recurso(2, { descripcion: 'Turbo', vale_folio: 'TKT-202612-00002' }),                   // sin stock
    recurso(3, { descripcion: 'Embrague', estado_sistema: 'en_compra' }),                   // ya comprado
    recurso(4, { descripcion: 'Espejo lateral', estado_sistema: 'aprobado', pedido_at: haceDias(40), patente: 'KXYZ-11' }), // viejo sin vale
    recurso(5, { descripcion: 'Listo', estado_simple: 'listo_retirar' }),
  ]
  fake.tablas.v_ot_recursos = [
    { id: rid(1), producto_id: null, producto_codigo: null, producto_nombre: null, stock_total: null, ticket_id: id(2), oc_item_id: null, oc_numero: null, oc_numero_externo: null, oc_fecha_entrega: null },
    { id: rid(2), producto_id: 'p-turbo', producto_codigo: 'REP-T', producto_nombre: 'Turbo Mack', stock_total: 0, ticket_id: id(2), oc_item_id: null, oc_numero: null, oc_numero_externo: null, oc_fecha_entrega: null },
    { id: rid(3), producto_id: 'p-emb', producto_codigo: 'REP-E', producto_nombre: 'Embrague', stock_total: 0, ticket_id: null, oc_item_id: 'oci', oc_numero: 'SOL-1', oc_numero_externo: '4500', oc_fecha_entrega: null },
    { id: rid(4), producto_id: 'p-esp', producto_codigo: 'REP-S', producto_nombre: 'Espejo', stock_total: 0, ticket_id: null, oc_item_id: null, oc_numero: null, oc_numero_externo: null, oc_fecha_entrega: null },
  ]
  fake.tablas.bodega_ticket_items = [
    { id: 'it-r1', recurso_id: rid(1), ticket_id: id(2), created_at: haceDias(2) },
    { id: 'it-r2', recurso_id: rid(2), ticket_id: id(2), created_at: haceDias(2) },
  ]
  fake.tablas.productos = [{ id: 'p-mang', codigo: 'REP-M', nombre: 'Manguera radiador Mack', unidad_medida: 'un' }]
  fake.rpcs.rpc_bodega_cerrar_pendientes = (a, db) => {
    const tk = a.p_ticket_ids as string[]
    const rs = a.p_recurso_ids as string[]
    db.tablas.v_bodega_ticket = db.tablas.v_bodega_ticket.filter((t) => !tk.includes(String(t.id)))
    db.tablas.v_ot_recursos_estado = db.tablas.v_ot_recursos_estado.filter((r) => !rs.includes(String(r.recurso_id)))
    return { vales: tk.length, repuestos: rs.length }
  }
  fake.rpcs.rpc_ticket_item_producto = () => ({ success: true, producto: 'Manguera radiador Mack', codigo: 'REP-M' })
  fake.rpcs.rpc_ticket_item_a_compra = () => ({ success: true, recurso_id: rid(2), cantidad: 1, vale: 'TKT-202612-00002' })
}

test('Hoy en bodega: cuenta lo que hay que hacer y ordena los vales del más viejo al más nuevo', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  await conSesion()
  await page.goto('/dashboard/bodega/hoy/')
  await expect(page.getByRole('heading', { name: 'Hoy en bodega' })).toBeVisible({ timeout: 30_000 })

  const tarjetas = page.getByTestId('tarjetas-hoy')
  // Por entregar: 3 vales (el entregado no cuenta y el de 45 días se va a «viejos»).
  await expect(tarjetas.getByRole('button', { name: /Por entregar/ })).toContainText('3')
  await expect(tarjetas.getByRole('button', { name: /Por entregar/ })).toContainText(/1 con más de 3 días/)
  // Por conseguir: sin código + sin stock + ya comprado (el aprobado viejo va a «viejos»).
  await expect(tarjetas.getByRole('button', { name: /Por conseguir/ })).toContainText('3')
  await expect(tarjetas.getByRole('button', { name: /Por conseguir/ })).toContainText('1 sin código · 1 sin stock · 1 ya en compra')
  await expect(tarjetas.getByRole('link', { name: /Llegó mercadería/ })).toHaveAttribute('href', /\/dashboard\/bodega\/ingreso/)

  // Por camión: el que más espera arriba; dentro del camión, el vale más viejo primero.
  await expect(page.getByTestId('patente')).toHaveText(['HHWB-44', 'FJTJ-60'])
  const valesHHWB = page.getByTestId('grupo-camion').first().getByTestId('vale')
  await expect(valesHHWB).toHaveCount(2)
  await expect(valesHHWB.nth(0)).toContainText('TKT-202612-00001')
  await expect(valesHHWB.nth(0)).toContainText('5 días esperando')
  await expect(valesHHWB.nth(0)).toContainText('Filtro de aceite Mack')
  await expect(valesHHWB.nth(0)).not.toContainText('Ya entregado')
  await expect(valesHHWB.nth(1)).toContainText('TKT-202612-00003')
  // «Entregar» abre el vale en Pedidos a bodega, ya cargado.
  await expect(valesHHWB.nth(0).getByRole('link', { name: 'Entregar' }))
    .toHaveAttribute('href', /^\/dashboard\/bodega\/tickets\/?\?folio=TKT-202612-00001$/)

  // Por conseguir: una acción por tarjeta.
  const conseguir = page.getByTestId('conseguir')
  await expect(conseguir).toHaveCount(2)
  await expect(conseguir.filter({ hasText: 'Manguera radiador' }).getByRole('button', { name: 'Vincular producto' })).toBeVisible()
  await expect(conseguir.filter({ hasText: 'Turbo' }).getByRole('button', { name: 'Pedir compra' })).toBeVisible()

  // Vincular: busca en el catálogo y amarra el ítem del vale.
  await conseguir.filter({ hasText: 'Manguera radiador' }).getByRole('button', { name: 'Vincular producto' }).click()
  await page.getByRole('button', { name: /Manguera radiador Mack/ }).click()
  await expect.poll(() => fake.rpcLlamadas('rpc_ticket_item_producto').length).toBe(1)
  expect(fake.rpcLlamadas('rpc_ticket_item_producto')[0].cuerpo).toEqual({ p_item_id: 'it-r1', p_producto_id: 'p-mang' })

  // Pedir compra: confirma en la misma tarjeta, sin ventanas del navegador.
  await conseguir.filter({ hasText: 'Turbo' }).getByRole('button', { name: 'Pedir compra' }).click()
  await page.getByRole('button', { name: 'Sí, pedir compra' }).click()
  await expect.poll(() => fake.rpcLlamadas('rpc_ticket_item_a_compra').length).toBe(1)
  expect((fake.rpcLlamadas('rpc_ticket_item_a_compra')[0].cuerpo as Record<string, unknown>).p_ticket_item_id).toBe('it-r2')

  await foto(page, 'bodega-hoy-01-telefono')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Viejos sin cerrar: se cierran en bloque sólo con motivo, y llama a la RPC con los ids marcados', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  await conSesion()
  await page.goto('/dashboard/bodega/hoy/')
  const viejos = page.getByTestId('viejos')
  await expect(viejos.getByRole('button', { name: /Viejos sin cerrar \(2\)/ })).toBeVisible({ timeout: 30_000 })
  // Cerrado por defecto.
  await expect(viejos.getByTestId('viejo-vale')).toHaveCount(0)
  await viejos.getByRole('button', { name: /Viejos sin cerrar/ }).click()
  await expect(viejos.getByTestId('viejo-vale')).toHaveCount(1)
  await expect(viejos.getByTestId('viejo-recurso')).toHaveCount(1)

  await viejos.getByLabel('Vale TKT-202612-00004').check()
  await viejos.getByLabel(/Repuesto Espejo lateral/).check()
  const cerrar = viejos.getByRole('button', { name: /Cerrar seleccionados \(2\)/ })
  // Sin motivo (o muy corto) no deja.
  await expect(cerrar).toBeDisabled()
  await viejos.getByLabel('Motivo del cierre').fill('ok')
  await expect(cerrar).toBeDisabled()
  await viejos.getByRole('button', { name: 'Ya no se necesita' }).click()
  await expect(cerrar).toBeEnabled()
  await cerrar.click()
  // Confirmación en la misma pantalla.
  await expect(viejos.getByRole('alertdialog')).toContainText('¿Cerrar 1 vale y 1 repuesto?')
  await foto(page, 'bodega-hoy-02-cerrar-viejos')
  expect(fake.rpcLlamadas('rpc_bodega_cerrar_pendientes')).toHaveLength(0)
  await viejos.getByRole('button', { name: 'Sí, cerrar' }).click()

  await expect.poll(() => fake.rpcLlamadas('rpc_bodega_cerrar_pendientes').length).toBe(1)
  expect(fake.rpcLlamadas('rpc_bodega_cerrar_pendientes')[0].cuerpo).toEqual({
    p_ticket_ids: [id(4)], p_recurso_ids: [rid(4)], p_motivo: 'Ya no se necesita',
  })
  await expect(page.getByText(/Listo: se cerraron 1 vale y 1 repuesto/).first()).toBeVisible()
  // Recargó: ya no hay viejos.
  await expect(viejos).toHaveCount(0)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test.describe('en el computador de bodega', () => {
  test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false })

  test('dos columnas y todo vacío dice qué sigue', async ({ page, conSesion, fake, erroresJs }) => {
    preparar(fake)
    await conSesion()
    await page.goto('/dashboard/bodega/hoy/')
    await expect(page.getByTestId('patente').first()).toBeVisible({ timeout: 30_000 })
    await foto(page, 'bodega-hoy-03-escritorio')

    // Sin nada pendiente: mensajes que dicen qué hacer después.
    fake.tablas.v_bodega_ticket = []
    fake.tablas.v_ot_recursos_estado = []
    await page.reload()
    await expect(page.getByText('Todo entregado.')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('link', { name: /Si llega mercadería, regístrala aquí/ })).toHaveAttribute('href', /^\/dashboard\/bodega\/ingreso\/?$/)
    await expect(page.getByText('Nada que conseguir.')).toBeVisible()
    await expect(page.getByTestId('viejos')).toHaveCount(0)
    await foto(page, 'bodega-hoy-04-vacio')
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })
})
