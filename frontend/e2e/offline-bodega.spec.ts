// [05-12-2026] Ola 2 offline: BODEGA y COMBUSTIBLE del panel (/dashboard) sin señal.
// Mi bodega se ve con lo último cargado; la carga de combustible con fotos y
// firma se guarda en el teléfono y sube UNA vez al volver la señal (client_uuid,
// fotos a ruta fija); entregar un vale igual; «Aprobar y ajustar» exige señal.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'
import { FOTO } from './datos-franke'

const EST = 'e0000000-0000-4000-8000-000000000760'
const ACT = 'a0000000-0000-4000-8000-000000000760'
const BOD = 'b0000000-0000-4000-8000-000000000760'
const TK = 't0000000-0000-4000-8000-000000000760'
const TI = 'f0000000-0000-4000-8000-000000000760'
const PROD = 'd0000000-0000-4000-8000-000000000760'
const C1 = 'c0000000-0000-4000-8000-000000000760'

const MUNDOS = {
  taller: { vales_por_entregar: 1, vales_atrasados: 0, listos_retirar: 1, por_conseguir: 0 },
  combustible: {
    estanques: [{ id: EST, codigo: 'EST-15K', nombre: 'Estanque principal 15.000 lt', capacidad_lt: 15000, stock_lt: 1918, pct: 12.8, bajo_minimo: false, minimo_lt: 1500 }],
    stock_total_lt: 1918, hoy_litros: 120, hoy_despachos: 3, mes_litros: 3884,
    mes_por_empresa: [{ empresa: 'MYG', litros: 784, despachos: 21 }],
    auditoria_rojo: 0, auditoria_ambar: 0, auditoria_sin_revisar: 0, auditoria_observados: 0,
  },
  lubricantes: { productos: 0, valor: 0, bajo_minimo: 0, salidas_30d: 0, lista: [] },
  bodegas: [],
  calculado_at: new Date().toISOString(),
}

function prepararBodega(fake: FakeSupabase, rol = 'bodeguero') {
  fake.comoPerfil({ rol, nombre_completo: 'Gustavo Bodega', solo_su_faena: false }, null)
  const t = fake.tablas
  fake.rpcs.rpc_bodega_mundos = () => MUNDOS
  t.v_combustible_auditoria_despachos = []
  t.combustible_estanques = [{ id: EST, codigo: 'EST-15K', nombre: 'Estanque principal', capacidad_lt: 15000, stock_teorico_lt: 1918, costo_promedio_lt: 900, faena_id: null, activo: true }]
  t.activos = [{ id: ACT, codigo: 'KVDK-20', nombre: 'Camión KVDK-20', tipo: 'camion', estado: 'operativo' }]
  t.faenas = [{ id: 'f1', codigo: 'COQ', nombre: 'Coquimbo' }]
  t.vehiculos_autorizados_externos = []
  t.centros_costo = []
  t.bodegas = [{ id: BOD, codigo: 'BOD-CQB-F01', nombre: 'Bodega Coquimbo', faena_id: null, tipo: 'central' }]
  t.v_bodega_ticket = [{
    id: TK, folio: 'TKT-202612-00760', qr_code: null, ot_id: null, activo_id: ACT, bodega_id: BOD, estado: 'emitido',
    emitido_por: null, firma_jefe_url: null, observacion: null, entregado_por: null, entregado_at: null,
    created_at: new Date().toISOString(), origen: 'manual', motivo: null, ceco_id: null, ceco_codigo: null, ceco_nombre: null,
    ot_folio: null, faena_id: null, activo_codigo: 'KVDK-20', activo_nombre: 'Camión KVDK-20', activo_patente: 'KVDK-20',
    emitido_por_nombre: 'Rodrigo', entregado_por_nombre: null, n_items: 1, n_entregados: 0, n_sin_producto: 0,
  }]
  t.v_bodega_ticket_items = [{
    id: TI, ticket_id: TK, producto_id: PROD, descripcion: 'Filtro de aceite', unidad: 'un', cantidad_solicitada: 2,
    cantidad_entregada: 0, pendiente: 2, nc_id: null, comentario: null, producto_codigo: 'FIL-001',
    producto_nombre: 'Filtro de aceite Mack', unidad_medida: 'un', fotos: [], solicitado_nombre: 'Yeran', nc_descripcion: null,
  }]
  t.inventario_capas = [{ producto_id: PROD, bodega_id: BOD, cantidad_disponible: 5, estado: 'disponible' }]
  t.v_bodega_ticket_disponibilidad = []
  fake.rpcs.rpc_registrar_salida_combustible_valorizada = (b) => ({
    success: true, kardex_id: `k-${String(b.p_client_uuid)}`, folio: 'SCB-202612-00001', estanque_codigo: 'EST-15K',
    litros_salida: b.p_litros, destino_tipo: b.p_destino_tipo, cpp_vigente: 900, costo_total: Number(b.p_litros) * 900,
    stock_anterior: 1918, stock_nuevo: 1918 - Number(b.p_litros), tipo_movimiento_kardex: 'salida_equipo', ya_registrado: false,
  })
  fake.rpcs.rpc_entregar_ticket_bodega = () => ({ success: true, despacho_folio: 'SAL-202612-00001', estado: 'entregado', ya_registrado: false })
}

async function clavesGuardadas(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const dbs = await indexedDB.databases()
    if (!dbs.some((d) => d.name === 'sicom-consultas')) return []
    return new Promise<string[]>((ok) => {
      const r = indexedDB.open('sicom-consultas')
      r.onerror = () => ok([])
      r.onsuccess = () => {
        const db = r.result
        if (!db.objectStoreNames.contains('clientes')) { db.close(); ok([]); return }
        const g = db.transaction('clientes').objectStore('clientes').getAll()
        g.onsuccess = () => {
          db.close()
          ok((g.result as Array<{ cliente: { clientState: { queries: Array<{ queryKey: unknown }> } } }>)
            .flatMap((f) => f.cliente.clientState.queries.map((q) => JSON.stringify(q.queryKey))))
        }
        g.onerror = () => { db.close(); ok([]) }
      }
    })
  })
}

async function paginaGuardada(page: Page, ruta: string) {
  await expect.poll(() => page.evaluate(async (r) => {
    for (const k of await caches.keys()) {
      if (!k.startsWith('dashboard-paginas-')) continue
      if (await (await caches.open(k)).match(`${location.origin}${r}`)) return true
    }
    return false
  }, ruta), { timeout: 45_000 }).toBe(true)
}

/** Con señal: abre la pantalla con el service worker al mando y la deja guardada. */
async function abrirConSenal(page: Page, ruta: string, listo: () => Promise<void>) {
  await page.goto(ruta)
  await listo()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await listo()
  await paginaGuardada(page, ruta.split('?')[0])
}

test('Mi bodega sin señal: se ve lo último cargado, con «datos de hace»', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararBodega(fake)
  await conSesion()
  const listo = async () => { await expect(page.getByText('Estanque principal 15.000 lt')).toBeVisible({ timeout: 30_000 }) }
  await abrirConSenal(page, '/dashboard/bodega/mi-bodega/?mundo=combustible', listo)
  await expect.poll(() => clavesGuardadas(page), { timeout: 15_000 }).toContain(JSON.stringify(['bodega-mundos']))

  await modoAvion(true)
  await page.goto('/dashboard/bodega/mi-bodega/?mundo=combustible')
  await listo()
  await expect(page.getByRole('heading', { name: 'Mi bodega' })).toBeVisible()
  await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/)
  await expect(page.getByText(/Sin señal · datos de hace/).first()).toBeVisible()
  await expect(page.getByText(/No se pudo cargar/)).toHaveCount(0)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Cargar combustible sin señal: fotos + firma quedan en el teléfono y suben UNA vez al volver', async ({ page, context, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararBodega(fake)
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: -29.95, longitude: -71.34, accuracy: 10 })
  await conSesion()
  const listo = async () => { await expect(page.getByRole('heading', { name: /Salida valorizada de combustible/ })).toBeVisible({ timeout: 30_000 }) }
  await abrirConSenal(page, '/dashboard/combustible/salida/', listo)
  await expect.poll(() => clavesGuardadas(page), { timeout: 15_000 }).toContain(JSON.stringify(['combustible', 'estanques-activos']))
  await expect.poll(() => clavesGuardadas(page), { timeout: 15_000 }).toContain(JSON.stringify(['combustible', 'activos']))

  await modoAvion(true)
  await page.goto('/dashboard/combustible/salida/')
  await listo()
  await expect(page.getByTestId('salida-sin-senal')).toContainText(/puede cargar igual/)

  await page.locator('select').filter({ has: page.locator('option', { hasText: 'Selecciona estanque' }) }).selectOption(EST)
  await page.locator('input[type="number"]').first().fill('50')
  await page.locator('select').filter({ has: page.locator('option', { hasText: 'Selecciona equipo' }) }).selectOption(ACT)
  await page.getByPlaceholder(/Despacho a camioneta/).fill('Despacho operacional')
  for (let i = 0; i < 3; i++) {
    await page.locator('input[type="file"][capture]').first().setInputFiles(FOTO)
    await expect(page.getByRole('button', { name: 'Cambiar foto' })).toHaveCount(i + 1, { timeout: 15_000 })
  }
  await page.getByPlaceholder('Nombre del receptor *').fill('Juan Chofer')
  await page.getByPlaceholder('RUT del receptor *').fill('11111111-1')
  const lienzo = page.locator('canvas').first()
  await lienzo.scrollIntoViewIfNeeded()
  const b = (await lienzo.boundingBox())!
  await page.mouse.move(b.x + 20, b.y + 20)
  await page.mouse.down()
  await page.mouse.move(b.x + 120, b.y + 50, { steps: 8 })
  await page.mouse.move(b.x + 200, b.y + 30, { steps: 8 })
  await page.mouse.up()
  await page.getByRole('button', { name: 'Guardar firma' }).click()

  await page.getByRole('button', { name: 'Guardar salida (sin señal)' }).click()
  await expect(page.getByTestId('salida-sin-senal')).toContainText(/1 carga guardada en el teléfono/, { timeout: 15_000 })
  await expect(page.getByTestId('estado-conexion')).toContainText(/1 pendiente/, { timeout: 15_000 })
  expect(fake.rpcLlamadas('rpc_registrar_salida_combustible_valorizada')).toHaveLength(0)

  // Vuelve la señal: fotos y firma suben una vez a su ruta fija y la RPC se llama UNA vez.
  await modoAvion(false)
  await expect.poll(() => fake.rpcLlamadas('rpc_registrar_salida_combustible_valorizada').length, { timeout: 150_000 }).toBe(1)
  const c = fake.rpcLlamadas('rpc_registrar_salida_combustible_valorizada')[0].cuerpo as Record<string, unknown>
  const uuid = String(c.p_client_uuid)
  expect(uuid).toMatch(/^[0-9a-f-]{36}$/)
  expect(c).toMatchObject({ p_estanque_id: EST, p_litros: 50, p_destino_tipo: 'equipo', p_equipo_id: ACT, p_nombre_receptor: 'Juan Chofer' })
  for (const [campo, clave] of [['p_foto_medidor_inicial_url', 'foto_ini'], ['p_foto_medidor_final_url', 'foto_fin'], ['p_foto_patente_url', 'foto_patente'], ['p_firma_receptor_url', 'firma']]) {
    expect(String(c[campo])).toContain(`medidor/${EST}/offline-${uuid}-${clave}.`)
  }
  const subidas = () => fake.llamadas.filter((l) => l.metodo === 'POST' && l.ruta.includes(`offline-${uuid}-`))
  expect(subidas()).toHaveLength(4)
  await page.waitForTimeout(3000)
  expect(fake.rpcLlamadas('rpc_registrar_salida_combustible_valorizada')).toHaveLength(1)
  expect(subidas()).toHaveLength(4)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Entregar vale sin señal: queda pendiente y sube UNA vez con su client_uuid', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararBodega(fake)
  await conSesion()
  const listo = async () => { await expect(page.getByText('TKT-202612-00760').first()).toBeVisible({ timeout: 30_000 }) }
  await abrirConSenal(page, '/dashboard/bodega/tickets/', listo)
  await expect.poll(() => clavesGuardadas(page), { timeout: 15_000 }).toContain(JSON.stringify(['ticket-items', TK]))

  await modoAvion(true)
  await page.goto('/dashboard/bodega/tickets/')
  await listo()
  await page.getByText('TKT-202612-00760').first().click()
  await expect(page.getByText('Filtro de aceite Mack').first()).toBeVisible()
  await page.getByRole('button', { name: 'todo', exact: true }).click()
  await page.getByRole('button', { name: /Confirmar entrega \(se sube al volver la señal\)/ }).click()
  await expect(page.getByText(/Entrega guardada en el teléfono/)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('estado-conexion')).toContainText(/1 pendiente/, { timeout: 15_000 })
  expect(fake.rpcLlamadas('rpc_entregar_ticket_bodega')).toHaveLength(0)

  await modoAvion(false)
  await expect.poll(() => fake.rpcLlamadas('rpc_entregar_ticket_bodega').length, { timeout: 150_000 }).toBe(1)
  const c = fake.rpcLlamadas('rpc_entregar_ticket_bodega')[0].cuerpo as Record<string, unknown>
  expect(c).toMatchObject({ p_ticket_id: TK, p_bodega_id: BOD, p_entregas: [{ ticket_item_id: TI, cantidad: 2 }] })
  expect(String(c.p_client_uuid)).toMatch(/^[0-9a-f-]{36}$/)
  await page.waitForTimeout(3000)
  expect(fake.rpcLlamadas('rpc_entregar_ticket_bodega')).toHaveLength(1)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Conteo sin señal: «Aprobar y ajustar el stock» queda deshabilitado y dice que necesita señal', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararBodega(fake, 'administrador')
  fake.rpcs.fn_inventario_puede_aprobar = () => true
  fake.tablas.productos = [{ id: PROD, codigo: 'FIL-001', nombre: 'Filtro de aceite Mack', unidad_medida: 'un', categoria: 'repuestos' }]
  fake.tablas.conteos_inventario = [{
    id: C1, bodega_id: BOD, tipo: 'general', estado: 'completado', fecha_inicio: new Date().toISOString(), created_at: new Date().toISOString(),
    bodega: { nombre: 'Bodega Coquimbo' }, responsable: { nombre_completo: 'Gustavo Bodega' }, supervisor: null,
  }]
  fake.tablas.conteo_detalle = [{
    id: 'l1', conteo_id: C1, producto_id: PROD, stock_sistema: 10, stock_fisico: 8, diferencia_valorizada: 10000,
    ajuste_aplicado: false, created_at: new Date().toISOString(), producto: { codigo: 'FIL-001', nombre: 'Filtro de aceite Mack', unidad_medida: 'un' },
  }]
  fake.rpcs.rpc_aprobar_conteo_inventario = () => ({ conteo_id: C1, ajustes_generados: 1, ajustes_positivos: 0, ajustes_negativos: 1 })
  await conSesion()
  const listo = async () => { await expect(page.getByRole('heading', { name: 'Conteo de inventario' })).toBeVisible({ timeout: 30_000 }) }
  await abrirConSenal(page, '/dashboard/inventario/conteo/', listo)
  // Con señal se abre la revisión una vez (queda guardada) y el botón está activo.
  await page.getByRole('button', { name: /Revisar diferencias/ }).first().click()
  await expect(page.getByRole('button', { name: /Aprobar y ajustar el stock/ })).toBeEnabled({ timeout: 15_000 })
  await expect.poll(() => clavesGuardadas(page), { timeout: 15_000 }).toContain(JSON.stringify(['conteo-detalle', C1]))
  await expect.poll(() => clavesGuardadas(page), { timeout: 15_000 }).toContain(JSON.stringify(['inventario-puede-aprobar']))

  await modoAvion(true)
  await page.goto('/dashboard/inventario/conteo/')
  await listo()
  await page.getByRole('button', { name: /Revisar diferencias/ }).first().click()
  const aprobar = page.getByRole('button', { name: /Aprobar y ajustar el stock/ })
  await expect(aprobar).toBeDisabled({ timeout: 15_000 })
  await expect(aprobar).toContainText(/necesita señal/)
  // Empezar un conteo nuevo tampoco se deja pendiente.
  expect(fake.rpcLlamadas('rpc_aprobar_conteo_inventario')).toHaveLength(0)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
