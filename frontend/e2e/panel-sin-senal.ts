// Ayudas compartidas de las pruebas «promesas sin señal» del panel /dashboard.
// Solo leen el estado del navegador (service worker, IndexedDB): la lógica
// offline que se prueba es la de la app, sin tocarla.
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { USUARIO_ID, type FakeSupabase } from './fake-supabase'

export const OT = 'c3d0e2f1-0000-4000-8000-000000000031'
export const OT2 = 'c3d0e2f1-0000-4000-8000-000000000032'

export function filaOT(id: string, folio: string, patente: string, estado: string, extra: Record<string, unknown> = {}) {
  return {
    id, folio, estado, tipo: 'correctivo', prioridad: 'normal', created_at: new Date().toISOString(),
    fecha_programada: new Date().toISOString().slice(0, 10), activo_id: `a-${patente}`, faena_id: 'f1',
    responsable_id: USUARIO_ID,
    activo: { id: `a-${patente}`, patente, codigo: patente, nombre: `Camión ${patente}`, tipo: 'camion', modelo: null },
    faena: { id: 'f1', codigo: 'COQ', nombre: 'Coquimbo' },
    responsable: { id: USUARIO_ID, nombre_completo: 'Rodrigo Cortés' }, tecnico: null,
    ...extra,
  }
}

export function tallerHoy(extra: Record<string, unknown> = {}) {
  return {
    repuestos_por_aprobar: 3, repuestos_mas_viejo_dias: 2, nc_sin_planificar: 20, nc_mas_vieja_dias: 40,
    atrasadas: 2, atrasadas_lista: [
      { id: OT, folio: 'OT-202612-00031', patente: 'KVDK-20', estado: 'asignada', mecanico: 'Yeran Sanhueza', dias: 18 },
    ],
    calidad_abiertos: 5, calidad_por_firmar: 1, calidad_rechazados: 1,
    por_cerrar: 1, por_cerrar_lista: [], salida_disponibles: 0, salida_sin_liberar: 0, salida_sin_liberar_lista: [],
    equipo_ahora: [], calculado_at: new Date().toISOString(),
    ...extra,
  }
}

/** Jefe de taller con «Hoy en el taller» y dos OT abiertas. */
export function prepararJefeTaller(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Rodrigo Cortés' }, null)
  fake.rpcs.rpc_taller_hoy = () => tallerHoy()
  fake.tablas.ot_recursos_solicitados = []
  fake.tablas.evidencias_ot = []
  fake.tablas.ordenes_trabajo = [
    filaOT(OT, 'OT-202612-00031', 'KVDK-20', 'asignada'),
    filaOT(OT2, 'OT-202612-00032', 'KVDK-21', 'en_ejecucion'),
  ]
}

/** ¿La página quedó en la caché del service worker del panel? */
export async function paginaGuardada(page: Page, ruta: string, timeout = 45_000) {
  await expect.poll(() => page.evaluate(async (r) => {
    for (const k of await caches.keys()) {
      if (!k.startsWith('dashboard-paginas-')) continue
      if (await (await caches.open(k)).match(`${location.origin}${r}`)) return true
    }
    return false
  }, ruta), { timeout, message: `página ${ruta} guardada en el equipo` }).toBe(true)
}

/** Lo guardado en IndexedDB «sicom-consultas»: claves y el JSON completo. null = no existe la base. */
export async function consultasGuardadas(page: Page): Promise<{ claves: string[]; json: string } | null> {
  return page.evaluate(async () => {
    const dbs = await indexedDB.databases()
    if (!dbs.some((d) => d.name === 'sicom-consultas')) return null
    return new Promise<{ claves: string[]; json: string }>((ok) => {
      const r = indexedDB.open('sicom-consultas')
      r.onerror = () => ok({ claves: [], json: '' })
      r.onsuccess = () => {
        const db = r.result
        if (!db.objectStoreNames.contains('clientes')) { db.close(); ok({ claves: [], json: '' }); return }
        const g = db.transaction('clientes').objectStore('clientes').getAll()
        g.onsuccess = () => {
          db.close()
          const filas = g.result as Array<{ cliente: { clientState: { queries: Array<{ queryKey: unknown }> } } }>
          ok({
            claves: filas.flatMap((f) => f.cliente.clientState.queries.map((q) => JSON.stringify(q.queryKey))),
            json: JSON.stringify(filas),
          })
        }
        g.onerror = () => { db.close(); ok({ claves: [], json: '' }) }
      }
    })
  })
}

export async function clavesGuardadas(page: Page): Promise<string[]> {
  return (await consultasGuardadas(page))?.claves ?? []
}

/** Espera a que una consulta (queryKey exacto o prefijo JSON) quede escrita en el equipo. */
export async function consultaGuardada(page: Page, prefijoJson: string, timeout = 20_000) {
  await expect.poll(async () => (await clavesGuardadas(page)).some((k) => k.startsWith(prefijoJson)),
    { timeout, message: `consulta ${prefijoJson}… guardada en sicom-consultas` }).toBe(true)
}

/** Primera visita con señal y el service worker al mando (como el usuario real al segundo ingreso). */
export async function abrirConSenalYsw(page: Page, ruta: string, listo: () => Promise<void>) {
  await page.goto(ruta)
  await listo()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await listo()
}

export async function existeBase(page: Page, nombre: string): Promise<boolean> {
  return page.evaluate(async (n) => (await indexedDB.databases()).some((d) => d.name === n), nombre)
}
