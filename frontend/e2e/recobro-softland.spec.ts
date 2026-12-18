// [17-12-2026] El planificador arma el recobro con los valores de Softland y ve
// con qué fotos salió el camión (MIG782).
import { test, expect, sinPantallaDeError } from './fixtures'
import type { FakeSupabase } from './fake-supabase'

const OT = 'b7a1d6c2-0000-4000-8000-000000000782'
const INF = 'c7a1d6c2-0000-4000-8000-000000000782'
const FOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const linea = (o: Record<string, unknown>) => ({
  fuente: 'bodega', fecha: '2026-09-11', numero: 114974, origen: null, cantidad: 1, aviso: null, ya_en: null, ...o,
})

function preparar(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'planificador', nombre_completo: 'Planificación' }, null)
  fake.tablas.ordenes_trabajo = [{
    id: OT, folio: 'OT-202609-00011', estado: 'cerrada', tipo: 'correctivo', prioridad: 'normal',
    created_at: '2026-09-11T12:00:00Z', fecha_programada: '2026-09-11', activo_id: 'a1', faena_id: 'f1',
    activo: { id: 'a1', patente: 'SVCZ-38', codigo: 'SVCZ-38', nombre: 'Aljibe', tipo: 'camion', modelo: null },
    faena: { id: 'f1', codigo: 'COQ', nombre: 'Coquimbo' }, responsable: null, tecnico: null,
  }]
  fake.tablas.informes_recepcion = [{
    id: INF, folio: 'IR-202609-00001', estado: 'borrador', ot_correctiva_id: OT, ok_jefe_at: null,
    subtotal_neto: 0, iva: 0, total: 0, total_cobrable_cliente: 0, total_no_cobrable: 0, created_at: '2026-09-11T12:00:00Z',
  }]
  fake.tablas.informe_recepcion_hallazgos = []
  fake.tablas.informe_recepcion_costos = []
  fake.tablas.v_nc_recepcion = []
  fake.rpcs.rpc_recobro_softland = () => ({
    desde: '2026-09-11', centros: ['AI-20-04'], actualizado: null,
    lineas: [
      linea({ clave: 'B|S|02|1|1', cod_prod: 'VAL', descripcion: 'VALVULA MARIPOSA', precio_unit: 47444, total: 47444 }),
      linea({ clave: 'B|S|02|1|2', cod_prod: 'ACE', descripcion: 'ACEITE 10W30', cantidad: 40, precio_unit: 4280, total: 171215,
        aviso: 'Parece mantención preventiva: no se recobra' }),
      linea({ clave: 'O|7|1', fuente: 'oc', numero: 14276, origen: 'PROVEEDOR', cod_prod: 'LLA', descripcion: 'LLANTA 22.5',
        precio_unit: 56000, total: 56000, ya_en: 'IR-202608-00002' }),
    ],
  })
  fake.rpcs.rpc_recobro_softland_agregar = (a, db) => {
    db.tablas.informe_recepcion_costos = [{
      id: 'p1', informe_id: INF, tipo: 'repuesto', descripcion: 'VALVULA MARIPOSA', cantidad: 1, unidad: null,
      precio_unitario: 47444, total: 47444, cobrable_cliente: true, hallazgo_id: null, producto_id: null, created_at: '2026-12-17',
    }]
    return (a.p_claves as string[]).length
  }
}

test('Recobro: el planificador trae valores de Softland y ve cómo salió el camión', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  fake.rpcs.rpc_recobro_respaldo_salida = () => ({
    auditoria_id: 'aud-1', folio: 'INF-SAL-202609-0001', fecha: '2026-09-01T12:00:00Z',
    generales: [{ descripcion: 'Vista trasera completa', foto_url: FOTO }], hallazgos: {},
  })
  await conSesion()
  await page.goto(`/dashboard/ordenes-trabajo/ver/?id=${OT}`)
  await page.getByRole('button', { name: /Informe de recobro/ }).click({ timeout: 30_000 })
  await expect(page.getByTestId('recobro-te-toca')).toContainText('Espera el OK del jefe de taller')
  await expect(page.getByText('INF-SAL-202609-0001')).toBeVisible()
  await expect(page.getByAltText('Vista trasera completa')).toBeVisible()

  await page.getByRole('button', { name: '+ Valores de Softland' }).click()
  // Lo de mantención viene oculto, nada viene marcado y lo ya cobrado no se deja marcar.
  await expect(page.getByText('ACEITE 10W30')).toHaveCount(0)
  await expect(page.getByLabel('Cobrar LLANTA 22.5')).toBeDisabled()
  await expect(page.getByText('Ya está en IR-202608-00002')).toBeVisible()
  const agregar = page.getByRole('button', { name: /Agregar .*al recobro/ })
  await expect(agregar).toBeDisabled()
  await page.getByLabel('Cobrar VALVULA MARIPOSA').check()
  await expect(page.getByText('$47.444 neto')).toBeVisible()
  await page.screenshot({ path: 'test-results/recobro-softland.png', fullPage: true })
  await agregar.click()
  await expect(page.getByText('1 partida agregada con precio de Softland')).toBeVisible()
  expect(fake.rpcLlamadas('rpc_recobro_softland_agregar')[0].cuerpo).toEqual({ p_informe_id: INF, p_claves: ['B|S|02|1|1'] })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Recobro: sin informe de salida lo advierte, y sin la migración lo dice claro', async ({ page, conSesion, fake }) => {
  preparar(fake)
  fake.rpcs.rpc_recobro_respaldo_salida = () => null
  fake.rpcs.rpc_recobro_softland = () => { throw new Error('Could not find the function public.rpc_recobro_softland') }
  await conSesion()
  await page.goto(`/dashboard/ordenes-trabajo/ver/?id=${OT}`)
  await page.getByRole('button', { name: /Informe de recobro/ }).click({ timeout: 30_000 })
  await expect(page.getByText('Sin fotos de salida.')).toBeVisible()
  await page.getByRole('button', { name: '+ Valores de Softland' }).click()
  await expect(page.getByText(/todavía no están habilitados en la base/)).toBeVisible()
})

test('Recobro: un recobro de OT abierto desde la pantalla antigua se va a su OT', async ({ page, conSesion, fake }) => {
  preparar(fake)
  fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Admin' }, null)
  fake.tablas.informes_recepcion[0] = { ...fake.tablas.informes_recepcion[0], activo_id: 'a1', fecha_recepcion: '2026-09-11' }
  fake.rpcs.rpc_recobro_respaldo_salida = () => null
  await conSesion()
  await page.goto(`/dashboard/flota/recepcion/${INF}/emitir/`)
  await expect(page).toHaveURL(new RegExp(`/dashboard/ordenes-trabajo/ver/\\?id=${OT}&tab=recobro`), { timeout: 30_000 })
  // Abre directo en la pestaña Recobro, sin buscarla.
  await expect(page.getByTestId('recobro-te-toca')).toContainText('Agrega lo que se le cobra')
  await expect(page.getByRole('button', { name: 'Emitir informe final y generar PDF' })).toHaveCount(0)
})

// [18-12-2026] Manuel: el recobro lo emiten el planificador, los jefes, Calidad o
// gerencia (MIG783). Se mantiene la doble firma: quien dio el OK no emite.
function conOkYPrecios(fake: FakeSupabase, okPor: string) {
  preparar(fake)
  fake.tablas.informes_recepcion[0] = { ...fake.tablas.informes_recepcion[0], ok_jefe_at: '2026-09-25T19:09:29Z', ok_jefe_por: okPor,
    cliente_nombre: 'Moutain Drilling' }
  fake.tablas.informe_recepcion_costos = [{
    id: 'p1', informe_id: INF, tipo: 'mano_obra', descripcion: 'HH mecánico', cantidad: 4, unidad: 'HH',
    precio_unitario: 25000, total: 100000, cobrable_cliente: true, hallazgo_id: null, producto_id: null, created_at: '2026-09-25',
  }]
  fake.rpcs.rpc_recobro_respaldo_salida = () => null
}

test('Recobro: Calidad revisa los precios y emite el informe', async ({ page, conSesion, fake }) => {
  conOkYPrecios(fake, '99999999-9999-4999-8999-999999999999')
  fake.comoPerfil({ rol: 'auditor_calidad', nombre_completo: 'Calidad' }, null)
  let emitido = false
  fake.rpcs.rpc_recobro_emitir = (_a, db) => {
    emitido = true
    db.tablas.informes_recepcion[0] = { ...db.tablas.informes_recepcion[0], estado: 'emitido', emitido_en: '2026-12-18T12:00:00Z' }
    return { ok: true, folio: 'IR-202609-00001', total: 119000 }
  }
  await conSesion()
  await page.goto(`/dashboard/ordenes-trabajo/ver/?id=${OT}&tab=recobro`)
  await expect(page.getByTestId('recobro-te-toca')).toContainText('Todo tiene precio', { timeout: 30_000 })
  await page.getByRole('button', { name: 'Emitir informe de recobro' }).click()
  await expect(page.getByText('Informe emitido')).toBeVisible()
  expect(emitido).toBe(true)
  await expect(page.getByTestId('recobro-te-toca')).toContainText('Descarga el Word')
})

test('Recobro: quien dio el OK puede ajustar valores pero no emitir', async ({ page, conSesion, fake }) => {
  conOkYPrecios(fake, '22222222-2222-4222-8222-222222222222')
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Jefe de Taller' }, null)
  await conSesion()
  await page.goto(`/dashboard/ordenes-trabajo/ver/?id=${OT}&tab=recobro`)
  await expect(page.getByTestId('recobro-te-toca')).toContainText('lo emite otra persona', { timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Emitir informe de recobro' })).toBeDisabled()
  // Los valores se pueden editar: la HH pasa de 25.000 a 36.384.
  let precio: unknown = null
  fake.rpcs.rpc_recobro_partida_guardar = (a) => { precio = a.p_precio_unitario; return 'p1' }
  await page.getByRole('button', { name: 'Editar / precio' }).click()
  await page.getByPlaceholder('Precio unitario neto $').fill('36.384')
  await page.getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect.poll(() => precio).toBe(36384)
})

test('Recobro: sin cliente no se emite; se corrige con el del último contrato en un toque', async ({ page, conSesion, fake }) => {
  conOkYPrecios(fake, '99999999-9999-4999-8999-999999999999')
  fake.tablas.informes_recepcion[0] = { ...fake.tablas.informes_recepcion[0], cliente_nombre: 'Sin contrato' }
  fake.rpcs.rpc_recobro_cliente_sugerido = () => 'Moutain Drilling'
  fake.rpcs.rpc_recobro_cliente = (a, db) => {
    db.tablas.informes_recepcion[0] = { ...db.tablas.informes_recepcion[0], cliente_nombre: a.p_cliente }
    return a.p_cliente
  }
  await conSesion()
  await page.goto(`/dashboard/ordenes-trabajo/ver/?id=${OT}&tab=recobro`)
  await expect(page.getByTestId('recobro-te-toca')).toContainText('Falta el cliente', { timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Emitir informe de recobro' })).toBeDisabled()
  await page.getByRole('button', { name: /Usar «Moutain Drilling»/ }).click()
  await expect(page.getByTestId('recobro-cliente')).toContainText('Moutain Drilling')
  await expect(page.getByTestId('recobro-te-toca')).toContainText('Todo tiene precio')
  await expect(page.getByRole('button', { name: 'Emitir informe de recobro' })).toBeEnabled()
  // Cambiarlo: solo nombres del sistema para este equipo.
  fake.rpcs.rpc_recobro_clientes_equipo = () => ['Moutain Drilling', 'FAENA GALANTA ANDACOLLO', 'Rentamaq']
  await page.getByRole('button', { name: 'Cambiar' }).click()
  await page.getByLabel('Cliente registrado').selectOption('Rentamaq')
  await page.getByRole('button', { name: 'Guardar cliente' }).click()
  await expect(page.getByTestId('recobro-cliente')).toContainText('Rentamaq')
})
