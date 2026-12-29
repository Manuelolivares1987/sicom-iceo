// El mecánico digita una patente y ve TODAS las OT y OS del camión, también las
// cerradas, las anuladas y las de otros; sin señal, lo último consultado.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'

const CAPT = process.env.E2E_CAPTURAS
const foto = async (page: Page, nombre: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${nombre}.png`, fullPage: true }) }

const ot = (id: string, estado: string, creada: string, mas: object = {}) => ({
  id, folio: `OT-${id}`, tipo: 'correctivo', estado, activo_id: 'a44', fecha_programada: creada, fecha_termino: null,
  created_at: `${creada}T12:00:00Z`, preparacion_ok_at: null, archivado_at: null, observaciones: null,
  trabajo_realizado: null, cuadrilla: null, tecnico: null, responsable: null, jornadas: [], ...mas,
})
const os = (id: string, otId: string, patente: string, estado: string, titulo: string) => ({
  id, folio: `OS-${id}`, ot_id: otId, patente, titulo, descripcion: 'Se cambiaron las balatas', estado, responsable: 'Mecánico Dos',
  quienes: null, horas_estimadas: 4, horas_reales: 3.5, ncs: 1, created_at: '2026-10-07T12:00:00Z', cerrada_at: null,
  es_externo: false, proveedor_externo: null,
})

function preparar(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'operador_taller', nombre_completo: 'Taller Coquimbo' }, null)
  fake.rpcs.fn_taller_mi_tecnico_id = () => 't-uno'
  fake.tablas.v_taller_mecanico_ots = []
  fake.tablas.activos = [
    { id: 'a44', patente: 'ABCD-44', nombre: 'Camión Volvo FMX', codigo: 'C44' },
    { id: 'a42', patente: 'ABCD-42', nombre: 'Camión Volvo FM', codigo: 'C42' },
    { id: 'a60', patente: 'WXYZ-60', nombre: 'Grúa Mack', codigo: 'C60' },
  ]
  fake.tablas.ordenes_trabajo = [
    ot('4', 'asignada', '2026-12-20', { preparacion_ok_at: '2026-12-20T12:00:00Z', jornadas: [{ titulo: 'Cambio de frenos', cuadrilla: 'Mecánico Dos' }] }),
    ot('3', 'cancelada', '2026-11-20', { archivado_at: '2026-11-21T12:00:00Z' }),
    ot('1', 'cerrada', '2026-07-01', { trabajo_realizado: 'Ejecutado: cambio de aceite', responsable: { nombre_completo: 'Mecánico Dos' } }),
    ot('99', 'cerrada', '2026-07-01', { activo_id: 'a42' }),
  ]
  fake.tablas.v_taller_os = [
    os('4A', '4', 'ABCD-44', 'abierta', 'Frenos delanteros'),
    os('1A', '1', 'ABCD-44', 'finalizada', 'Balatas traseras'),
    os('99A', '99', 'ABCD-42', 'abierta', 'De otro camión'),
  ]
}

test('Desde la portada: digita la patente y ve todas las OT y OS del camión', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  await conSesion()
  await page.goto('/m/taller/')
  await page.getByRole('link', { name: /Buscar camión por patente/ }).click({ timeout: 30_000 })
  const campo = page.getByLabel('Patente', { exact: true })
  await campo.fill('abcd')
  await expect(page.getByRole('button', { name: /ABCD-42/ })).toBeVisible()
  await foto(page, 'buscar-1-sugerencias')
  await campo.fill('abcd44')
  await expect(page.getByText('3 OT · 2 OS')).toBeVisible()
  for (const t of ['Abiertas (1)', 'Terminadas (1)', 'Anuladas o no hechas (1)']) await expect(page.getByRole('heading', { name: t })).toBeVisible()
  await expect(page.getByText('Cambio de frenos')).toBeVisible()
  await expect(page.getByText('Archivada')).toBeVisible()
  await expect(page.getByText('OT-99')).toHaveCount(0)
  await expect(page.getByText('De otro camión')).toHaveCount(0)

  // La abierta lleva a trabajar; la cerrada y su OS solo muestran qué se hizo.
  await expect(page.getByRole('link', { name: /OS-4A/ })).toHaveAttribute('href', /\/m\/taller\/os\/4A/)
  await page.getByRole('button', { name: /OT-4/ }).click()
  await expect(page.getByRole('link', { name: 'Abrir este trabajo' })).toHaveAttribute('href', /\/m\/taller\/ot\/4/)
  await page.getByRole('button', { name: /OT-1 / }).click()
  await expect(page.getByText('Ejecutado: cambio de aceite')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Abrir este trabajo' })).toHaveCount(1)
  await page.getByRole('button', { name: /OS-1A/ }).click()
  await expect(page.getByText('3.5 h trabajadas de 4 h asignadas')).toBeVisible()
  await foto(page, 'buscar-2-resultado')

  // Al recargar o volver, sigue el mismo camión.
  await expect(page).toHaveURL(/p=ABCD-44/)
  await page.reload()
  await expect(page.getByText('3 OT · 2 OS')).toBeVisible({ timeout: 30_000 })
  // El botón «volver» de la OT regresa a este camión, no a la portada.
  await page.getByRole('button', { name: /OT-4/ }).click()
  await page.getByRole('link', { name: 'Abrir este trabajo' }).click()
  await page.getByRole('link', { name: 'ABCD-44', exact: true }).click()
  await expect(page.getByText('3 OT · 2 OS')).toBeVisible({ timeout: 30_000 })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Patente que no existe: lo dice', async ({ page, conSesion, fake }) => {
  preparar(fake)
  await conSesion()
  await page.goto('/m/taller/buscar/')
  await page.getByLabel('Patente', { exact: true }).fill('ZZZZ-99')
  await expect(page.getByText(/No hay ningún camión con la patente «ZZZZ-99»/)).toBeVisible({ timeout: 30_000 })
})

test('Sin señal: muestra lo último consultado y avisa si ese camión nunca se consultó', async ({ page, conSesion, fake, modoAvion }) => {
  preparar(fake)
  await conSesion()
  await page.goto('/m/taller/buscar/')
  const campo = page.getByLabel('Patente', { exact: true })
  await campo.fill('ABCD-44')
  await expect(page.getByText('3 OT · 2 OS')).toBeVisible({ timeout: 30_000 })
  await modoAvion(true)
  await campo.fill('WXYZ-60')
  await expect(page.getByText(/este camión no se ha consultado antes/)).toBeVisible({ timeout: 30_000 })
  await campo.fill('ABCD-44')
  await expect(page.getByText('3 OT · 2 OS')).toBeVisible()
  await expect(page.getByText(/Sin señal: esto es lo guardado/)).toBeVisible()
})

test('Con señal pero el servidor falla: avisa que es lo guardado y se actualiza al reintentar', async ({ page, context, conSesion, fake }) => {
  preparar(fake)
  await conSesion()
  await page.goto('/m/taller/buscar/?p=ABCD-44')
  await expect(page.getByText('3 OT · 2 OS')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/^Consultado el/)).toBeVisible()
  await expect(page.getByText(/esto es lo guardado/)).toHaveCount(0)

  const falla = '**/rest/v1/ordenes_trabajo*'
  await context.route(falla, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"caído"}' }))
  fake.tablas.ordenes_trabajo.push(ot('5', 'creada', '2026-12-28'))
  await page.reload()
  await expect(page.getByText(/No se pudo actualizar: esto es lo guardado/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('3 OT · 2 OS')).toBeVisible()

  await context.unroute(falla)
  await page.getByRole('button', { name: 'Probar de nuevo' }).click()
  await expect(page.getByText('4 OT · 2 OS')).toBeVisible()
  await expect(page.getByText(/esto es lo guardado/)).toHaveCount(0)
})
