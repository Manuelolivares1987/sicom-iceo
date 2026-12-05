// [MIG759] Búsqueda global (Ctrl+K · ⌘K · «/»): un buscador arriba de todas las
// pantallas del panel. Se escribe la patente como sale («rpsy68», sin guion) y
// aparece el equipo; flechas + Enter abren su ficha; Escape cierra y el foco
// vuelve a donde estaba. Sin señal no llama a la base: ofrece las pantallas del
// menú y lo abierto hace poco, y lo dice.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'

const EQUIPO_ID = '5a5a5a5a-1111-4222-8333-444444444444'
const OT_ID = '6b6b6b6b-1111-4222-8333-444444444444'

function preparar(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Rodrigo Cortés' }, null)
  fake.rpcs.rpc_taller_hoy = () => ({
    repuestos_por_aprobar: 0, repuestos_mas_viejo_dias: null, nc_sin_planificar: 0, nc_mas_vieja_dias: null,
    atrasadas: 0, atrasadas_lista: [], calidad_abiertos: 0, calidad_por_firmar: 0, calidad_rechazados: 0,
    por_cerrar: 0, por_cerrar_lista: [], salida_disponibles: 0, salida_sin_liberar: 0, salida_sin_liberar_lista: [],
    equipo_ahora: [], calculado_at: new Date().toISOString(),
  })
  fake.rpcs.buscar_global = (args) => {
    const q = String(args.p_q ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase()
    if (!'RPSY68'.startsWith(q) && !q.startsWith('RPSY')) return []
    return [
      { tipo: 'equipo', id: EQUIPO_ID, titulo: 'RPSY-68', subtitulo: 'Camión Pluma Mercedes · CP-10-01 · operativo', codigo: 'CP-10-01', href: `/dashboard/activos/${EQUIPO_ID}` },
      { tipo: 'ot', id: OT_ID, titulo: 'OT-202612-00008', subtitulo: 'RPSY-68 · correctivo · en_ejecucion', href: `/dashboard/ordenes-trabajo/${OT_ID}` },
    ]
  }
}

async function abrirPanel(page: Page) {
  await page.goto('/dashboard/mantenimiento/hoy/')
  await expect(page.getByText(/Todo al día/)).toBeVisible({ timeout: 30_000 })
}

test('Ctrl+K abre, «rpsy68» encuentra el equipo y flechas + Enter abren su ficha', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  await conSesion()
  await abrirPanel(page)

  await page.keyboard.press('Control+k')
  const dialogo = page.getByRole('dialog', { name: 'Buscar en SICOM' })
  await expect(dialogo).toBeVisible()
  const caja = dialogo.getByRole('combobox')
  await expect(caja).toBeFocused()

  await caja.fill('rpsy68')
  const equipo = dialogo.getByRole('option', { name: /RPSY-68.*Camión Pluma/ })
  await expect(equipo).toBeVisible()
  await expect(dialogo.getByRole('group', { name: 'Equipos' })).toBeVisible()
  await expect(dialogo.getByRole('group', { name: 'Órdenes de trabajo' })).toBeVisible()
  // La base recibió lo que se escribió, tal cual (ella normaliza).
  expect(fake.rpcLlamadas('buscar_global').some((l) => (l.cuerpo as { p_q?: string }).p_q === 'rpsy68')).toBe(true)

  // El primero queda marcado; flecha abajo pasa a la OT y flecha arriba vuelve.
  await expect(equipo).toHaveAttribute('aria-selected', 'true')
  await caja.press('ArrowDown')
  await expect(dialogo.getByRole('option', { name: /OT-202612-00008/ })).toHaveAttribute('aria-selected', 'true')
  await expect(caja).toHaveAttribute('aria-activedescendant', /.+/)
  await caja.press('ArrowUp')
  await expect(equipo).toHaveAttribute('aria-selected', 'true')
  await caja.press('Enter')

  await page.waitForURL(new RegExp(`/dashboard/activos/${EQUIPO_ID}/?$`), { timeout: 30_000 })
  await expect(dialogo).toHaveCount(0)

  // Queda en «Recientes» para la próxima vez.
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('group', { name: 'Recientes' }).getByRole('option', { name: /RPSY-68/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Escape cierra y devuelve el foco al botón que lo abrió', async ({ page, conSesion, fake }) => {
  preparar(fake)
  await conSesion()
  await abrirPanel(page)

  const lupa = page.getByRole('button', { name: 'Buscar', exact: true })
  await lupa.click()
  const dialogo = page.getByRole('dialog', { name: 'Buscar en SICOM' })
  await expect(dialogo).toBeVisible()
  // En el teléfono ocupa toda la pantalla y los botones son de dedo (≥ 44 px).
  const caja = await dialogo.boundingBox()
  const vista = page.viewportSize()!
  expect(caja!.width).toBeGreaterThanOrEqual(vista.width - 1)
  for (const nombre of ['Escanear QR', 'Cerrar buscador']) {
    const b = await dialogo.getByRole('button', { name: nombre }).boundingBox()
    expect(b!.height, nombre).toBeGreaterThanOrEqual(44)
  }

  await page.keyboard.press('Escape')
  await expect(dialogo).toHaveCount(0)
  await expect(lupa).toBeFocused()

  // «/» también lo abre (fuera de un campo de texto).
  await page.keyboard.press('/')
  await expect(dialogo).toBeVisible()
  await dialogo.getByRole('button', { name: 'Cerrar buscador' }).click()
  await expect(dialogo).toHaveCount(0)
})

test('Sin señal: ofrece las pantallas del menú y avisa que busca solo en lo guardado', async ({ page, conSesion, fake, modoAvion }) => {
  preparar(fake)
  await conSesion()
  await abrirPanel(page)

  await modoAvion(true)
  await page.keyboard.press('Control+k')
  const dialogo = page.getByRole('dialog', { name: 'Buscar en SICOM' })
  await expect(dialogo.getByText('Sin señal: busca solo en lo guardado')).toBeVisible()
  await expect(dialogo.getByRole('group', { name: 'Pantallas' })).toBeVisible()

  const antes = fake.rpcLlamadas('buscar_global').length
  await dialogo.getByRole('combobox').fill('problemas')
  const pantalla = dialogo.getByRole('option', { name: /Problemas y repuestos/ })
  await expect(pantalla).toBeVisible()
  await page.waitForTimeout(400) // pasa el debounce: igual no debe llamar a la base
  expect(fake.rpcLlamadas('buscar_global').length).toBe(antes)
  // Solo ofrece lo que su menú le muestra: el jefe de taller no tiene Administración.
  await dialogo.getByRole('combobox').fill('perfiles y roles')
  await expect(dialogo.getByText(/Sin resultados/)).toBeVisible()
})
