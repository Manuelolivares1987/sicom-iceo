// [05-12-2026] VERIFICACIÓN INDEPENDIENTE de lo prometido a Manuel sobre el
// PANEL /dashboard sin señal (Ola 0, PR #593) y la tarjeta de preventivas del
// planificador (PR #594). Una prueba por promesa; el código va en el título.
// Ya cubiertas por panel-offline.spec.ts (no se repiten): A1 (recarga sin señal
// con «Sin señal · datos de hace»), A3 abrir Pendientes nunca abierta, y en A5 el
// borrado de sicom-consultas / sicom-terreno-cache. A6 con datos: offline-taller.
// Lo del taller (B*) está en promesas-sin-senal-taller.spec.ts.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import {
  OT, prepararJefeTaller, paginaGuardada, consultaGuardada, consultasGuardadas, abrirConSenalYsw, existeBase, tallerHoy,
} from './panel-sin-senal'

async function hoyListo(page: Page) {
  await expect(page.getByText(/Hoy hay 27 cosas esperando por usted/)).toBeVisible({ timeout: 30_000 })
}

test('A2 Franja global «Sin señal · N pendientes»: aparece sin señal y desaparece al volver la señal', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararJefeTaller(fake)
  await conSesion()
  await abrirConSenalYsw(page, '/dashboard/mantenimiento/hoy/', () => hoyListo(page))
  // Con señal y nada pendiente: no hay franja.
  await expect(page.getByTestId('estado-conexion')).toHaveCount(0)

  await modoAvion(true)
  await expect(page.getByTestId('estado-conexion')).toContainText('Sin señal · nada pendiente', { timeout: 30_000 })

  await modoAvion(false)
  await expect(page.getByTestId('estado-conexion')).toHaveCount(0, { timeout: 45_000 })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

// Lo que nunca debe quedar en el equipo (mismas palabras que la lista negra de la app).
const SENSIBLE = /bono|sueldo|remunera|incentivo|tarifa|tiempos|costo|valoriz|fifo|precio|gerencia|finanz|cobranza|cxc|factura|softland|conciliac|ppto|presupuesto|recobro|iceo|copiloto/i
const MARCA = 'MARCA-SENSIBLE-7731'

test('A4 Sueldos, bono, costos, finanzas y gerencia NUNCA quedan guardados en el equipo', async ({ page, conSesion, fake }) => {
  test.slow()
  prepararJefeTaller(fake)
  fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Manuel Olivares' })
  // Todo lo que esas pantallas pidan con nombre sensible vuelve con una marca:
  // si la marca aparece en IndexedDB, algo sensible se escribió al disco.
  const servidas = new Set<string>()
  const fila = { id: 'm-1', marca: MARCA, nombre: MARCA, descripcion: MARCA, monto: 1, total: 1, valor: 1 }
  fake.rpcs = new Proxy(fake.rpcs, {
    get(t, k) {
      if (typeof k === 'string' && !(k in t) && SENSIBLE.test(k)) return () => { servidas.add(`rpc ${k}`); return [fila] }
      return (t as Record<string | symbol, unknown>)[k]
    },
  })
  fake.tablas = new Proxy(fake.tablas, {
    get(t, k) {
      if (typeof k === 'string' && !(k in t) && SENSIBLE.test(k)) { servidas.add(`tabla ${k}`); return [fila] }
      return (t as Record<string | symbol, unknown>)[k]
    },
  })
  await conSesion()
  await abrirConSenalYsw(page, '/dashboard/mantenimiento/hoy/', () => hoyListo(page))
  await consultaGuardada(page, '["taller-hoy"]')

  for (const ruta of [
    '/dashboard/mantenimiento/bono-taller/', // bono / sueldos del taller
    '/dashboard/mantenimiento/tiempos/',
    '/dashboard/gerencia/',
    '/dashboard/gerencia/costos/',
    '/dashboard/flota/costos/',
    '/dashboard/inventario/costos-fifo/',
    '/dashboard/finanzas/cobranza/',
    '/dashboard/iceo/',
  ]) {
    await test.step(`abre con señal ${ruta}`, async () => {
      await page.goto(ruta)
      await page.waitForLoadState('networkidle').catch(() => undefined)
      // Más que la espera del guardado (1 s) para que, si se guardara, se vea.
      await page.waitForTimeout(2500)
    })
  }
  // Volver a una pantalla operacional: dispara otro guardado con todo lo que hay en memoria.
  await page.goto('/dashboard/mantenimiento/hoy/')
  await hoyListo(page)
  await page.waitForTimeout(2500)

  // Las pantallas sí pidieron datos sensibles (si no, la prueba no probaría nada).
  expect(Array.from(servidas).length, `pedidos sensibles servidos: ${Array.from(servidas).join(', ')}`).toBeGreaterThan(3)
  const g = await consultasGuardadas(page)
  expect(g).not.toBeNull()
  expect(g!.claves.length).toBeGreaterThan(0)
  expect(g!.claves.filter((k) => SENSIBLE.test(k))).toEqual([])
  expect(g!.json.includes(MARCA)).toBe(false)
})

test('A5 Al cerrar sesión con algo pendiente avisa antes; sin pendientes borra sicom-consultas, terreno-cache y la bandeja', async ({ page, conSesion, fake, modoAvion }) => {
  test.slow()
  prepararJefeTaller(fake)
  fake.rpcs.rpc_ot_nota_agregar = (b) => ({ ok: true, id: `nota-${String(b.p_client_uuid)}` })
  await conSesion()
  await abrirConSenalYsw(page, '/dashboard/mantenimiento/hoy/', () => hoyListo(page))
  const detalle = `/dashboard/ordenes-trabajo/ver/?id=${OT}`
  await page.goto(detalle)
  await expect(page.getByText('OT-202612-00031').first()).toBeVisible({ timeout: 30_000 })
  await paginaGuardada(page, '/dashboard/ordenes-trabajo/ver/')
  await consultaGuardada(page, JSON.stringify(['orden-trabajo', OT]))

  // Sin señal deja una nota pendiente.
  await modoAvion(true)
  await page.reload()
  await expect(page.getByText('OT-202612-00031').first()).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Agregar nota' }).click()
  await page.getByLabel('Nota para la OT').fill('Revisar fuga en la culata')
  await page.getByRole('button', { name: 'Guardar nota' }).click()
  await expect(page.getByTestId('estado-conexion')).toContainText(/1 pendiente/, { timeout: 15_000 })

  await test.step('con 1 pendiente: «Cerrar sesión» avisa y, si no acepta, no cierra ni borra', async () => {
    const avisos: string[] = []
    page.once('dialog', (d) => { avisos.push(d.message()); void d.dismiss() })
    await page.getByRole('button', { name: 'Menú de usuario' }).click()
    await page.getByRole('button', { name: 'Cerrar Sesión', exact: true }).click()
    await expect.poll(() => avisos.length).toBe(1)
    expect(avisos[0]).toMatch(/Hay 1 registro\(s\) guardados sin señal/)
    await page.waitForTimeout(1000)
    await expect(page).toHaveURL(/\/dashboard\/ordenes-trabajo\/ver\//)
    expect(await existeBase(page, 'sicom-bandeja')).toBe(true)
    expect(await existeBase(page, 'sicom-consultas')).toBe(true)
  })

  await test.step('sin pendientes: cierra sin preguntar y no queda nada guardado', async () => {
    await modoAvion(false)
    await expect.poll(() => fake.rpcLlamadas('rpc_ot_nota_agregar').length, { timeout: 150_000 }).toBe(1)
    await expect(page.getByTestId('estado-conexion')).toHaveCount(0, { timeout: 30_000 })
    const avisos: string[] = []
    page.on('dialog', (d) => { avisos.push(d.message()); void d.dismiss() })
    await page.getByRole('button', { name: 'Menú de usuario' }).click()
    await page.getByRole('button', { name: 'Cerrar Sesión', exact: true }).click()
    await page.waitForURL(/\/login\//, { timeout: 30_000 })
    expect(avisos).toEqual([])
    await expect.poll(() => existeBase(page, 'sicom-consultas'), { timeout: 15_000 }).toBe(false)
    await expect.poll(() => existeBase(page, 'sicom-terreno-cache')).toBe(false)
    await expect.poll(() => existeBase(page, 'sicom-bandeja')).toBe(false)
  })
})

test('A6 Una pantalla del panel nunca abierta con señal dice «Abra esta pantalla una vez con señal» (no ruedita eterna)', async ({ page, conSesion, fake, modoAvion }) => {
  test.slow()
  prepararJefeTaller(fake)
  await conSesion()
  await abrirConSenalYsw(page, '/dashboard/mantenimiento/hoy/', () => hoyListo(page))
  await modoAvion(true)
  // El Gantt nunca se abrió en este equipo.
  await page.goto('/dashboard/mantenimiento/gantt-taller/')
  await expect(page.getByText('Abra esta pantalla una vez con señal')).toBeVisible({ timeout: 30_000 })
  await sinPantallaDeError(page)
})

test('D Planificador: la tarjeta «Preventivas por planificar» se ve sin señal con los datos guardados', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  fake.comoPerfil({ rol: 'planificador', nombre_completo: 'Catalina Rojas' }, null)
  fake.tablas.ot_recursos_solicitados = []
  fake.rpcs.rpc_taller_hoy = () => tallerHoy({
    repuestos_por_aprobar: 0, repuestos_mas_viejo_dias: null, nc_sin_planificar: 0, nc_mas_vieja_dias: null,
    atrasadas: 0, atrasadas_lista: [], calidad_abiertos: 0, calidad_por_firmar: 0, calidad_rechazados: 0, por_cerrar: 0,
    preventivas_por_planificar: 2, preventivas_vencidas_sin_ot: 1,
    preventivas_por_planificar_lista: [
      { id: 'p1', folio: 'OT-202612-00009', patente: 'WBGD-20', pauta: 'Renault C440 - Servicio lubricacion SL (300h)', fecha: '2026-12-05' },
      { id: 'p2', folio: 'OT-202612-00014', patente: 'TRST-58', pauta: 'P450B - Servicio S (400h)', fecha: '2026-12-05' },
    ],
  })
  await conSesion()
  const tarjeta = () => page.getByRole('link', { name: /Preventivas por planificar/ }).first()
  await abrirConSenalYsw(page, '/dashboard/', () => expect(tarjeta()).toBeVisible({ timeout: 30_000 }))
  await paginaGuardada(page, '/dashboard/')
  await consultaGuardada(page, '["taller-hoy"]')

  await modoAvion(true)
  await page.reload()
  await expect(tarjeta()).toBeVisible({ timeout: 30_000 })
  await expect(tarjeta()).toContainText('2')
  await expect(page.getByText('WBGD-20 · OT-202612-00009')).toBeVisible()
  await expect(page.getByText('P450B - Servicio S (400h)')).toBeVisible()
  await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/)
  await expect(page.getByText(/Sin señal · datos de hace/).first()).toBeVisible()
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
