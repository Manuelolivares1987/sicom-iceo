// Mantenimiento preventivo (MIG779): cuándo toca, qué se le hace según lo
// último que se le hizo y qué repuestos hay que comprar. Datos ficticios.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { FakeSupabase } from './fake-supabase'

const CAPT = process.env.E2E_CAPTURAS
const RUTA = '/dashboard/mantenimiento/horas-equipos/'
const dia = (d: number) => new Date(Date.now() + d * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })

const equipo = (n: number, extra: Record<string, unknown>) => ({
  activo_id: `eq-${n}`, patente: `TEST-0${n}`, codigo: null, nombre: 'Camión', faena: 'Faena Uno', estado: 'operativo',
  modelo_id: 'mod', modelo: 'Marca Modelo', intervalo: 400, meses_max: 12, anio: 2023, horometro: 2000,
  horas_por_dia: 10, horas_30d: 300, ultima_lectura: dia(0), plan_id: 'pl', proxima_pauta: 'Servicio 400', horas_faltan: 100,
  estado_preventiva: 'al_dia', ot_abierta: null, ultima_fecha: dia(-30), ultima_horas: 1700, ...extra,
})
const operacion = (id: string, nombre: string, cada: number) => ({
  id, modelo_id: 'mod', orden: 1, operacion: nombre, accion: 'sustituir', cada_servicios: cada, cada_meses: null,
  sistema: 'Motor', nota: null, activo: true,
})
const repuesto = (operacion_id: string, cod: string, descripcion: string, extra: Record<string, unknown> = {}) => ({
  id: `r-${cod}`, operacion_id, modelo_id: 'mod', orden: 0, n_parte: `NP-${cod}`, descripcion, cantidad: 1, unidad: 'un',
  producto_id: `p-${cod}`, producto_codigo: cod, producto_nombre: descripcion, stock_total: 0, stock_equivalente: 0,
  cod_softland: cod, cods_equivalentes: null, condicion: null, solo_patentes: null, confirmar_aplica: false,
  confirmar_parte: false, segun_indicador: false, dias_entrega: 15, contenido_envase: 1, nota: null, ...extra,
})

function preparar(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Jefe Taller', solo_su_faena: false }, null)
  fake.tablas.programa_servicio_operacion = [operacion('op-aceite', 'Motor: aceite y filtro(s), sustituir', 1), operacion('op-secador', 'Cartucho secador de aire, sustituir', 3)]
  fake.tablas.v_programa_repuesto = [
    repuesto('op-aceite', 'CLUACEITE', 'Aceite de motor', { cantidad: 35, unidad: 'L', contenido_envase: 19, dias_entrega: 7 }),
    repuesto('op-aceite', 'REPFILTRO', 'Filtro de aceite', { stock_total: 1, cods_equivalentes: ['REPVIEJO'] }),
    repuesto('op-secador', 'REPSECADOR', 'Cartucho secador'),
  ]
  const ficha = (id: string, operacion: string, tipo = 'camion') => ({ id, tipo, operacion, es_externo: false, estado_comercial: 'arrendado',
    ubicacion_actual: 'Mina Real', cliente_actual: 'Cliente Uno', gps_estado_actual: null })
  fake.tablas.activos = [ficha('eq-1', 'Calama'), ficha('eq-2', 'Calama'), ficha('eq-3', 'Coquimbo'), ficha('eq-4', 'Calama', 'bomba'), ficha('eq-5', 'Coquimbo')]
  fake.tablas.ordenes_trabajo = [{ id: 'ot-5', activo_id: 'eq-5', folio: 'OT-TEST-5', estado: 'creada', plan_mantenimiento_id: 'pl', fecha_programada: dia(3) }]
  fake.tablas.v_equipo_horas = [1, 2, 3, 4, 5].map((n) => ({ ...equipo(n, {}), horas_ayer: 5, horas_7d: 40, estado_preventiva: 'sin_plan', proxima_pauta: null }))
  fake.tablas.planes_mantenimiento = [{ id: 'pl', activo_id: 'eq-2', nombre: 'Servicio 400', frecuencia_horas: 400, activo_plan: true,
    ultima_ejecucion_fecha: dia(-30), ultima_ejecucion_horas: 1700, ultima_ejecucion_km: null }]
  fake.rpcs.fn_programa_servicio_puede_editar = () => true
  fake.rpcs.rpc_preventivo_datos = () => ({
    equipos: [
      equipo(1, { horas_faltan: -20 }),                                        // vencido, secador recién cambiado
      equipo(2, {}),                                                           // en 10 días, secador viejo
      equipo(3, { horas_por_dia: 0 }),                                         // detenido
      equipo(4, {}),                                                           // una bomba: no es flota
      // nuevo, sin mantenciones: el plan no lo reconoce, la proyección sí
      equipo(5, { intervalo: 500, horometro: 480, anio: new Date().getFullYear(), plan_id: null, horas_faltan: null, estado_preventiva: 'sin_plan', ultima_fecha: null, ultima_horas: null }),
    ],
    cambios: [
      { a: 'eq-1', c: 'REPSECADOR', o: 'bodega', f: dia(-30), q: 1 },
      { a: 'eq-2', c: 'REPSECADOR', o: 'bodega', f: dia(-900), q: 1 },
    ],
    ots: [], registros: [], softland_al: dia(-1), ve_precios: true,
    compras: [{ cod: 'CLUACEITE', fecha: dia(-60), proveedor: 'Proveedor Uno', precio: 1000, oc: 1 }],
  })
  fake.rpcs.rpc_preventivo_descripciones = () => ({
    REPFILTRO: 'FILTRO ACEITE ORIGINAL-1 / ALTERNATIVO-A / ALTERNATIVO-B', REPVIEJO: 'NO USAR = REPFILTRO', CLUACEITE: 'ACEITE 10W30 BALDE 19 L',
  })
  fake.rpcs.rpc_preventiva_operacion_registrar = () => 'reg-1'
}

// [MIG780] Bodega entra desde su menú: ve qué comprar y a qué precio, pero no edita.
test('Mantenimiento preventivo: bodega lo ve sin poder editar', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Bodega Prueba', solo_su_faena: false }, null)
  fake.rpcs.fn_programa_servicio_puede_editar = () => false
  await conSesion()
  await page.goto('/dashboard/bodega/mi-bodega/')
  await page.getByRole('button', { name: 'Abrir menú' }).click()
  await page.getByRole('link', { name: 'Mantenimiento preventivo' }).click()
  await expect(page.getByRole('heading', { name: 'Mantenimiento preventivo' })).toBeVisible()

  await page.getByRole('button', { name: 'Detalle de TEST-02' }).click()
  await expect(page.getByRole('button', { name: 'Descargar pauta en Excel' })).toBeVisible()
  await page.getByRole('button', { name: 'Horas y mantenciones' }).click()
  await expect(page.getByRole('cell', { name: 'Servicio 400' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Corregir horómetro|Cambiar próxima|Registrar/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Repuestos a comprar' }).click()
  await expect(page.getByRole('row', { name: /Aceite de motor/ })).toContainText('Proveedor Uno')

  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Mantenimiento preventivo: cuándo toca, qué se hace y qué falta comprar', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  await conSesion()
  await page.goto(RUTA)
  await expect(page.getByRole('heading', { name: 'Mantenimiento preventivo' })).toBeVisible()

  // Vencidas, próximas y resto, cada grupo por zona. La bomba no aparece.
  const filas = page.locator('tbody > tr')
  await expect(filas.nth(0)).toContainText('Vencidas · Calama · 1 equipo')
  await expect(filas.nth(1)).toContainText('TEST-01')
  await expect(filas.nth(1)).toContainText('Venció hace 2 días')
  await expect(filas.nth(1).locator('td').nth(1)).toHaveText('2.000 h')
  await expect(filas.nth(1).locator('td').nth(2)).toHaveText('10')
  await expect(filas.nth(2)).toContainText('Próximas a vencer · Calama')
  await expect(filas.nth(3)).toContainText('TEST-02')
  await expect(filas.nth(4)).toContainText('Próximas a vencer · Coquimbo')
  await expect(filas.nth(5)).toContainText('TEST-05')
  await expect(filas.nth(5)).toContainText('Mina Real · Cliente Uno')
  await expect(filas.nth(5)).toContainText('OT-TEST-5')
  await expect(filas.nth(6)).toContainText('Resto de la flota · Coquimbo')
  await expect(filas.nth(7)).toContainText('Detenido')
  await expect(page.getByText('TEST-04')).toHaveCount(0)

  const zona = page.getByRole('group', { name: 'Zona' })
  await zona.getByRole('button', { name: /Coquimbo/ }).click()
  await expect(filas).toHaveCount(4)
  await zona.getByRole('button', { name: /Calama/ }).click()
  await expect(filas).toHaveCount(4)

  // En el teléfono la página no se ensancha (solo la tabla se desliza).
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(393)

  // Al 01 no le toca el secador (se cambió en la última); al 02 sí.
  await page.getByRole('button', { name: 'Detalle de TEST-01' }).click()
  await expect(page.getByText('35 L · Aceite de motor')).toBeVisible()
  await expect(page.getByText('1 un · Cartucho secador')).toHaveCount(0)
  // Softland: descripción completa, el equivalente y el código sin descripción.
  await expect(page.getByText('REPFILTRO · FILTRO ACEITE ORIGINAL-1 / ALTERNATIVO-A / ALTERNATIVO-B')).toBeVisible()
  await expect(page.getByText('Equivalente REPVIEJO · NO USAR = REPFILTRO')).toBeVisible()
  await page.getByRole('button', { name: 'Detalle de TEST-02' }).click()
  await expect(page.getByText('1 un · Cartucho secador')).toBeVisible()
  await expect(page.getByText('REPSECADOR · sin descripción en Softland')).toBeVisible()
  if (CAPT) await page.screenshot({ path: `${CAPT}/preventivo-proximas.png`, fullPage: true })

  // La pauta que se está viendo baja en Excel, con el nombre de la patente.
  const pauta = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Descargar pauta en Excel' }).click()
  expect((await pauta).suggestedFilename()).toMatch(/^pauta-TEST-02-.*\.xlsx$/)

  // Quien edita sí tiene las acciones que bodega no ve.
  await page.getByRole('button', { name: 'Registrar mantención / horómetro' }).click()
  for (const name of ['Corregir horómetro', 'Cambiar próxima mantención', 'Registrar hecha']) await expect(page.getByRole('button', { name })).toBeVisible()
  await page.keyboard.press('Escape')

  // Anotar cuándo se hizo un trabajo.
  await page.getByRole('button', { name: 'Qué se le ha hecho' }).click()
  await page.getByRole('button', { name: 'Anotar cuándo se hizo' }).last().click()
  await page.getByLabel('Horómetro (opcional)').fill('1.850,5')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect.poll(() => fake.rpcLlamadas('rpc_preventiva_operacion_registrar').length).toBe(1)
  expect(fake.rpcLlamadas('rpc_preventiva_operacion_registrar')[0].cuerpo).toMatchObject({ p_activo_id: 'eq-2', p_horas: 1850.5 })

  // Compras a 30 días: 70 L = 4 baldes; el filtro en stock cubre solo al primero.
  await page.getByRole('button', { name: 'Repuestos a comprar' }).click()
  await page.getByRole('button', { name: '30 días' }).click()
  await expect(page.getByRole('row', { name: /Aceite de motor/ })).toContainText('4 envases de 19 L')
  await expect(page.getByRole('row', { name: /Aceite de motor/ })).toContainText('Proveedor Uno')
  await expect(page.getByRole('row', { name: /Filtro de aceite/ })).toContainText('1 un')
  await expect(page.getByRole('row', { name: /Filtro de aceite/ })).toContainText('ALTERNATIVO-B')
  if (CAPT) await page.screenshot({ path: `${CAPT}/preventivo-compras.png`, fullPage: true })

  const descarga = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Excel' }).click()
  expect((await descarga).suggestedFilename()).toContain('compras-preventivo-calama-')

  // Horas y uso: misma regla y mismo orden; el camión nuevo no queda «sin plan».
  await page.getByRole('button', { name: 'Horas y uso' }).click()
  await zona.getByRole('button', { name: /Coquimbo/ }).click()
  await expect(filas.nth(1)).toContainText('TEST-05')
  await expect(filas.nth(1)).toContainText('Servicio cada 500 h (primero)')
  await expect(filas.nth(1)).toContainText('20 h')
  if (CAPT) await page.screenshot({ path: `${CAPT}/preventivo-horas.png`, fullPage: true })

  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

// Sin las descripciones (base sin la migración o caída) la página sigue igual, con el código a la vista.
test('Mantenimiento preventivo: si fallan las descripciones de Softland, queda el código', async ({ page, conSesion, fake }) => {
  preparar(fake)
  fake.rpcs.rpc_preventivo_descripciones = () => { throw new Error('sin función') }
  await conSesion()
  await page.goto(RUTA)
  await page.getByRole('button', { name: 'Detalle de TEST-02' }).click()
  await expect(page.getByText(/REPFILTRO · no se pudo leer la descripción/)).toBeVisible()
  await expect(page.getByText('1 un · Filtro de aceite')).toBeVisible()
  await sinPantallaDeError(page)
})

test('Mantenimiento preventivo: el programa por modelo muestra la descripción de Softland', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  fake.tablas.programa_servicio = [{ modelo_id: 'mod', intervalo_horas: 400, meses_max: 12, fuente: null, notas: null, modelo: { nombre: 'Modelo', marca: { nombre: 'Marca' } } }]
  await conSesion()
  await page.goto(RUTA)
  await page.getByRole('button', { name: 'Programa por modelo' }).click()
  await page.getByRole('button', { name: '2 repuestos' }).click()
  await expect(page.getByText('REPFILTRO · FILTRO ACEITE ORIGINAL-1 / ALTERNATIVO-A / ALTERNATIVO-B')).toBeVisible()
  expect(erroresJs).toEqual([])
})
