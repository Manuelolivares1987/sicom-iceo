// [05-12-2026] Ola 1 offline: el TALLER del panel (/dashboard) sin señal.
// «Hoy en el taller» y el detalle de una OT se ven con lo último cargado; una
// nota se encola y sube UNA sola vez al volver la señal (client_uuid); cerrar
// la OT exige señal. Las OT abiertas quedan guardadas aunque no se hayan abierto.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'

const OT = 'b7a1d6c2-0000-4000-8000-000000000011'
const OT2 = 'b7a1d6c2-0000-4000-8000-000000000019'

function filaOT(id: string, folio: string, patente: string, estado: string) {
  return {
    id, folio, estado, tipo: 'correctivo', prioridad: 'normal', created_at: new Date().toISOString(),
    fecha_programada: new Date().toISOString().slice(0, 10), activo_id: `a-${patente}`, faena_id: 'f1',
    activo: { id: `a-${patente}`, patente, codigo: patente, nombre: `Camión ${patente}`, tipo: 'camion', modelo: null },
    faena: { id: 'f1', codigo: 'COQ', nombre: 'Coquimbo' },
    responsable: null, tecnico: null,
  }
}

function prepararTaller(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Rodrigo Cortés' }, null)
  fake.rpcs.rpc_taller_hoy = () => ({
    repuestos_por_aprobar: 3, repuestos_mas_viejo_dias: 2, nc_sin_planificar: 20, nc_mas_vieja_dias: 40,
    atrasadas: 2, atrasadas_lista: [
      { id: OT, folio: 'OT-202611-00011', patente: 'KVDK-20', estado: 'ejecutada_ok', mecanico: 'Yeran Sanhueza', dias: 18 },
    ],
    calidad_abiertos: 5, calidad_por_firmar: 1, calidad_rechazados: 1,
    por_cerrar: 1, por_cerrar_lista: [], salida_disponibles: 0, salida_sin_liberar: 0, salida_sin_liberar_lista: [],
    equipo_ahora: [], calculado_at: new Date().toISOString(),
  })
  fake.tablas.ot_recursos_solicitados = []
  fake.tablas.evidencias_ot = []
  // Terminada, esperando el cierre del supervisor: aparece «Cerrar OT».
  fake.tablas.ordenes_trabajo = [
    filaOT(OT, 'OT-202611-00011', 'KVDK-20', 'ejecutada_ok'),
    filaOT(OT2, 'OT-202611-00019', 'KVDK-21', 'asignada'),
  ]
  fake.rpcs.rpc_ot_nota_agregar = (b) => ({ ok: true, id: `nota-${String(b.p_client_uuid)}` })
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

/** Con señal: Hoy en el taller + la OT, con el service worker al mando. */
async function abrirConSenal(page: Page) {
  await page.goto('/dashboard/mantenimiento/hoy/')
  await expect(page.getByText(/Hoy hay 27 cosas esperando por usted/)).toBeVisible({ timeout: 30_000 })
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await expect(page.getByText(/Hoy hay 27 cosas esperando por usted/)).toBeVisible({ timeout: 30_000 })
  await paginaGuardada(page, '/dashboard/mantenimiento/hoy/')
}

test('Taller sin señal: Hoy y la OT se ven, la nota sube UNA vez al volver y «Cerrar OT» exige señal', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararTaller(fake)
  await conSesion()
  await abrirConSenal(page)

  // El enlace de la OT apunta a la página fija (abre sin señal).
  await expect(page.getByRole('link', { name: /OT-202611-00011/ }).first()).toHaveAttribute('href', new RegExp(`/dashboard/ordenes-trabajo/ver/\\?id=${OT}`))
  await page.goto(`/dashboard/ordenes-trabajo/ver/?id=${OT}`)
  await expect(page.getByText('OT-202611-00011').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Cerrar OT', exact: true })).toBeEnabled()
  await paginaGuardada(page, '/dashboard/ordenes-trabajo/ver/')
  await expect.poll(() => clavesGuardadas(page), { timeout: 15_000 }).toContain(JSON.stringify(['orden-trabajo', OT]))

  await modoAvion(true)
  await page.goto('/dashboard/mantenimiento/hoy/')
  await expect(page.getByText(/Hoy hay 27 cosas esperando por usted/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/)

  await page.goto(`/dashboard/ordenes-trabajo/ver/?id=${OT}`)
  await expect(page.getByText('OT-202611-00011').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/Sin señal · datos de hace/).first()).toBeVisible()
  // Cerrar la OT no se deja pendiente.
  const cerrar = page.getByRole('button', { name: /Cerrar OT/ })
  await expect(cerrar).toBeDisabled()
  await expect(cerrar).toContainText('Necesita señal')

  // Nota sin señal: queda pendiente.
  await page.getByRole('button', { name: 'Agregar nota' }).click()
  await page.getByLabel('Nota para la OT').fill('Falta el filtro de aire, se pidió a bodega')
  await page.getByRole('button', { name: 'Guardar nota' }).click()
  await expect(page.getByText(/quedó pendiente y se sube solo/)).toBeVisible()
  await expect(page.getByText('Falta el filtro de aire, se pidió a bodega')).toBeVisible()
  await expect(page.getByTestId('estado-conexion')).toContainText(/1 pendiente/, { timeout: 15_000 })
  expect(fake.rpcLlamadas('rpc_ot_nota_agregar')).toHaveLength(0)

  // Vuelve la señal: sube sola, UNA vez, con su client_uuid.
  await modoAvion(false)
  await expect.poll(() => fake.rpcLlamadas('rpc_ot_nota_agregar').length, { timeout: 150_000 }).toBe(1)
  const cuerpo = fake.rpcLlamadas('rpc_ot_nota_agregar')[0].cuerpo as Record<string, unknown>
  expect(cuerpo.p_ot_id).toBe(OT)
  expect(cuerpo.p_texto).toBe('Falta el filtro de aire, se pidió a bodega')
  expect(String(cuerpo.p_client_uuid)).toMatch(/^[0-9a-f-]{36}$/)
  await page.waitForTimeout(3000)
  expect(fake.rpcLlamadas('rpc_ot_nota_agregar')).toHaveLength(1)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Taller sin señal: una OT abierta que nunca se abrió igual se ve (precarga) y otra sin datos lo dice', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararTaller(fake)
  await conSesion()
  await abrirConSenal(page)
  // La precarga del taller deja la página fija del detalle y las OT abiertas en el equipo.
  await paginaGuardada(page, '/dashboard/ordenes-trabajo/ver/')
  await expect.poll(() => clavesGuardadas(page), { timeout: 45_000 }).toContain(JSON.stringify(['orden-trabajo', OT2]))

  await modoAvion(true)
  await page.goto(`/dashboard/ordenes-trabajo/ver/?id=${OT2}`)
  await expect(page.getByText('OT-202611-00019').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/)

  await page.goto('/dashboard/ordenes-trabajo/ver/?id=ot-que-no-esta')
  await expect(page.getByText('Abra esta pantalla una vez con señal')).toBeVisible({ timeout: 30_000 })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
