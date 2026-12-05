// [05-12-2026] Ola 0 offline del panel (/dashboard): «ver todo + operar».
// Sin señal se ve lo último cargado (páginas en el service worker, datos en
// IndexedDB «sicom-consultas»), con la franja «Sin señal». Al cerrar sesión no
// queda nada guardado, y nunca se guarda lo sensible.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'

const SENSIBLE = /bono|costo|sueldo|gerencia|finanz|cobranza|cxc|ppto|presupuesto|softland|copiloto|iceo|tarifa|tiempos/i

function prepararTaller(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Rodrigo Cortés' }, null)
  fake.rpcs.rpc_taller_hoy = () => ({
    repuestos_por_aprobar: 3, repuestos_mas_viejo_dias: 2, nc_sin_planificar: 20, nc_mas_vieja_dias: 40,
    atrasadas: 2, atrasadas_lista: [
      { id: 'o1', folio: 'OT-202611-00011', patente: 'KVDK-20', estado: 'asignada', mecanico: 'Yeran Sanhueza', dias: 18 },
    ],
    calidad_abiertos: 5, calidad_por_firmar: 1, calidad_rechazados: 1,
    por_cerrar: 1, por_cerrar_lista: [], salida_disponibles: 0, salida_sin_liberar: 0, salida_sin_liberar_lista: [],
    equipo_ahora: [], calculado_at: new Date().toISOString(),
  })
  fake.tablas.ot_recursos_solicitados = []
}

/** Claves (queryKey) guardadas en sicom-consultas, sin crear la base si no existe. */
async function clavesGuardadas(page: Page): Promise<string[] | null> {
  return page.evaluate(async () => {
    const dbs = await indexedDB.databases()
    if (!dbs.some((d) => d.name === 'sicom-consultas')) return null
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

/** Abre «Hoy en el taller» con señal y espera a que la página y sus datos queden en el equipo. */
async function abrirConSenal(page: Page) {
  await page.goto('/dashboard/mantenimiento/hoy/')
  await expect(page.getByText(/Hoy hay 27 cosas esperando por usted/)).toBeVisible({ timeout: 30_000 })
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  // Con el service worker al mando, la página queda guardada.
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await expect(page.getByText(/Hoy hay 27 cosas esperando por usted/)).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => page.evaluate(async () => {
    for (const k of await caches.keys()) {
      if (!k.startsWith('dashboard-paginas-')) continue
      if (await (await caches.open(k)).match(`${location.origin}/dashboard/mantenimiento/hoy/`)) return true
    }
    return false
  }), { timeout: 30_000 }).toBe(true)
  await expect.poll(async () => (await clavesGuardadas(page)) ?? [], { timeout: 15_000 })
    .toContain(JSON.stringify(['taller-hoy']))
}

test('Panel sin señal: recarga y se ve lo último cargado, con la franja «Sin señal»', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararTaller(fake)
  await conSesion()
  await abrirConSenal(page)

  await modoAvion(true)
  await page.reload()
  await expect(page.getByText(/Hoy hay 27 cosas esperando por usted/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/)
  await expect(page.getByText(/Sin señal · datos de hace/)).toBeVisible()
  await expect(page.getByText(/No se pudo cargar el resumen/)).toHaveCount(0)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Panel: nunca guarda lo sensible y al cerrar sesión no queda nada guardado', async ({ page, conSesion, fake }) => {
  test.slow()
  prepararTaller(fake)
  await conSesion()
  await abrirConSenal(page)
  const claves = (await clavesGuardadas(page)) ?? []
  expect(claves.length).toBeGreaterThan(0)
  expect(claves.filter((k) => SENSIBLE.test(k))).toEqual([])

  await page.getByRole('button', { name: 'Menú de usuario' }).click()
  await page.getByRole('button', { name: 'Cerrar Sesión', exact: true }).click()
  await page.waitForURL(/\/login\//, { timeout: 30_000 })
  await expect.poll(async () => ((await clavesGuardadas(page)) ?? []).length, { timeout: 15_000 }).toBe(0)
  await expect.poll(() => page.evaluate(async () =>
    (await indexedDB.databases()).some((d) => d.name === 'sicom-terreno-cache'))).toBe(false)
})

test('Panel sin señal: «Pendientes» abre y muestra la bandeja', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararTaller(fake)
  await conSesion()
  await abrirConSenal(page)
  // La precarga (8 s después de abrir) deja «Pendientes» guardada aunque nunca se haya abierto.
  await expect.poll(() => page.evaluate(async () => {
    for (const k of await caches.keys()) {
      if (!k.startsWith('dashboard-paginas-')) continue
      if (await (await caches.open(k)).match(`${location.origin}/dashboard/pendientes/`)) return true
    }
    return false
  }), { timeout: 45_000 }).toBe(true)

  await modoAvion(true)
  await page.reload()
  await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/, { timeout: 30_000 })
  await page.getByRole('link', { name: 'Ver pendientes' }).click()
  await page.waitForURL(/\/dashboard\/pendientes\/$/)
  await expect(page.getByRole('heading', { name: 'Pendientes' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Todo subido')).toBeVisible()
  await expect(page.getByText(/Sin señal: se sube solo apenas vuelva/)).toBeVisible()
  await expect(page.getByText('Apps de terreno en este equipo')).toBeVisible()
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
