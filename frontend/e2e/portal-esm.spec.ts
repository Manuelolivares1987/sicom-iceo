// Portal del mandante ESM: ingreso con clave temporal, informes, agenda y salida.
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'

const servicio = (n: number, extra = {}) => ({
  id: `e-${n}`, numero: `CAL-10000${n}`, fecha: '2026-12-15', faena: 'Centinela', instalacion: `Aljibe ${n}`, patente: null,
  tipo: 'calibracion', firmado: true, firmado_por: 'Rodrigo Prueba', tecnico: 'Técnico Prueba', informe_url: `https://e2e.supabase.co/i/${n}.pdf`, ...extra,
})

const grupo = (realizados: number, comprometidos: number, pct_realizado: number) => ({ realizados, comprometidos, firmados: realizados, pct_realizado, pct_firmado: pct_realizado })
const avance = [
  { faena: 'Centinela', inicio: '2026-11-01', trimestre: 'Nov-Ene 2026', unidad: 'servicios', vigencia: '2028-11-30', ...grupo(30, 45, 66.7),
    instalaciones: grupo(10, 25, 40), camiones: grupo(20, 20, 100), patentes: Array.from({ length: 22 }, (_, k) => `AA${10 + k}`) },
  { faena: 'Spence', inicio: '2027-01-01', trimestre: 'Ene-Mar 2027', unidad: 'servicios', vigencia: '2027-04-30', ...grupo(0, 16, 0),
    instalaciones: grupo(0, 8, 0), camiones: grupo(0, 8, 0), patentes: [] },
  { faena: 'Spence', inicio: '2026-10-01', trimestre: 'Oct-Dic 2026', unidad: 'servicios', vigencia: '2027-04-30', ...grupo(7, 16, 43.8),
    instalaciones: grupo(2, 8, 25), camiones: grupo(5, 8, 62.5), patentes: ['SZBD35'] },
  { faena: 'Lomas Bayas — Lubricantes', inicio: '2027-01-01', trimestre: 'Ene-Mar 2027', unidad: 'actividades', vigencia: null, ...grupo(30, 60, 50),
    firmados: null, pct_firmado: null, instalaciones: { ...grupo(30, 60, 50), firmados: null, pct_firmado: null }, camiones: null, patentes: [] },
]
const programa = {
  hoy: '2026-12-31', desde: '2026-10-01', visitas: [{ faena: 'Centinela', visitas: 12 }, { faena: 'Spence', visitas: 3 }], avance,
  puntos: [{ faena: 'Centinela', instalacion: 'EESS Óxido', lubricante: false }, { faena: 'Centinela', instalacion: 'Truck Shop Óxido', lubricante: true }],
  lugares: [{ faena: 'Lomas Bayas — Lubricantes', inicio: '2027-01-01', lugar: 'Rack 1', total: 60, hechas: 30 }], servicios: [] as Record<string, unknown>[],
}
const sinDesborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

test('Portal ESM: clave temporal → resumen, por firmar, filtros, agenda y salir', async ({ page, fake }) => {
  const errores: string[] = []
  page.on('pageerror', (e) => errores.push(e.message))
  fake.rpcs.rpc_portal_flota_login = (a) => a.p_password !== 'Temporal123' ? { error: 'Correo o contraseña incorrectos.' } : {
    token: 'pf_prueba', expira_at: new Date(Date.now() + 3_600_000).toISOString(), nombre: 'ESM', empresa: 'ESM',
    email: 'esm@prueba.cl', debe_cambiar: true,
  }
  fake.rpcs.rpc_portal_flota_cambiar_password = () => null
  fake.rpcs.rpc_portal_flota_logout = () => null
  fake.rpcs.rpc_portal_esm_registrar_descarga = () => null
  fake.rpcs.rpc_portal_esm_datos = () => ({
    cuenta: { nombre: 'ESM', empresa: 'ESM', email: 'esm@prueba.cl', debe_cambiar: false }, generado_at: new Date().toISOString(),
    servicios: [
      servicio(1),
      servicio(2, { faena: 'Spence', fecha: '2026-10-20' }),
      servicio(3, { numero: 'MAN-100003', tipo: 'mantencion', instalacion: 'Rack 3', firmado: false, firmado_por: null }),
    ],
    agenda: [{ id: 'p-1', fecha: '2099-12-21', faena: 'Spence', instalacion: 'Petrolera P1', patente: null, tipo: 'calibracion' }],
  })

  fake.rpcs.rpc_portal_esm_programa = () => programa

  await page.goto('/portal-esm/')
  await page.getByLabel('Correo').fill('esm@prueba.cl')
  await page.getByLabel('Contraseña').fill('mala')
  await page.getByRole('button', { name: 'Ingresar' }).click()
  await expect(page.getByText('Correo o contraseña incorrectos.')).toBeVisible()
  await page.getByLabel('Contraseña').fill('Temporal123')
  await page.getByRole('button', { name: 'Ingresar' }).click()

  await page.getByLabel('Contraseña temporal').fill('Temporal123')
  await page.getByLabel('Contraseña nueva', { exact: true }).fill('Definitiva456')
  await page.getByLabel('Repita la contraseña nueva').fill('Definitiva456')
  await page.getByRole('button', { name: 'Guardar' }).click()

  await expect(page.getByText(/Petrolera P1, Spence/)).toBeVisible()
  // General: hecho sobre exigido, sin las actividades de Lubricantes (30 de 45 + 0 de 16).
  const general = page.getByRole('region', { name: 'Avance del contrato en el trimestre' })
  await expect(general).toContainText('30 de 61 servicios')
  await expect(general).toContainText('49,2 %')
  await expect(general.getByRole('group', { name: 'Camiones' })).toContainText('71,4 %')
  await expect(general.getByRole('group', { name: 'Instalaciones' })).toContainText('30,3 %')
  const faenas = page.getByRole('region', { name: 'Avance por faena' })
  await expect(faenas.getByRole('group', { name: 'Camiones' })).toHaveCount(2) // Lubricantes no tiene camiones
  await expect(faenas).toContainText('22 calibrados · 20 por contrato · 2 adicionales')
  await expect(faenas).toContainText('30 de 60 actividades de la pauta')
  await page.getByRole('button', { name: 'Trimestre anterior' }).click()
  await expect(faenas.getByRole('listitem')).toHaveCount(1)
  await expect(faenas).toContainText('43,8 %')
  await page.getByRole('button', { name: 'Trimestre actual' }).click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: /1 Falta su firma/ }).click()
  const filas = page.getByRole('region', { name: 'Informes' }).getByRole('listitem')
  await expect(filas).toHaveCount(1)
  await expect(filas.first()).toContainText('MAN-100003')
  await page.getByLabel('Firma', { exact: true }).selectOption('')
  await page.getByLabel('Faena', { exact: true }).selectOption('Spence')
  await expect(filas).toHaveCount(1)
  await expect(page.getByRole('link', { name: /Ver informe de Aljibe 2/ })).toHaveAttribute('href', 'https://e2e.supabase.co/i/2.pdf')
  await page.getByLabel('Buscar').fill('nada que ver')
  await page.getByRole('button', { name: 'Quitar filtros' }).click()
  await expect(filas).toHaveCount(3)
  // La pantalla no se corre para el lado en un teléfono.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

  await page.getByRole('button', { name: 'Planificación', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Próximos servicios' }).getByText('Petrolera P1')).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: 'Salir' }).click()
  await expect(page.getByRole('button', { name: 'Ingresar' })).toBeVisible()
  expect(errores).toEqual([])
})

test('Portal ESM: cuenta de otro portal o sesión vencida vuelve al ingreso diciendo por qué', async ({ page }) => {
  await page.route('**/rest/v1/rpc/rpc_portal_esm_datos', (r) => r.fulfill({
    status: 403, contentType: 'application/json',
    body: JSON.stringify({ code: '42501', message: 'Su cuenta no tiene acceso a este portal. Vuelva a ingresar.' }),
  }))
  await page.addInitScript(() => {
    if (sessionStorage.getItem('puesta')) return
    sessionStorage.setItem('puesta', '1')
    localStorage.setItem('portal-esm-sesion', JSON.stringify({ token: 'pf_otro', expira_at: new Date(Date.now() + 3_600_000).toISOString(), nombre: 'X', empresa: null, email: 'x@x.cl', debe_cambiar: false }))
  })
  await page.goto('/portal-esm/')
  await expect(page.getByText(/no tiene acceso a este portal/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ingresar' })).toBeVisible()
})

test('Admin crea la cuenta ESM: clave temporal una sola vez y mensaje listo con el enlace', async ({ page, conSesion, fake }) => {
  fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Admin Prueba' }, null)
  const cuentas: Record<string, unknown>[] = []
  fake.rpcs.rpc_admin_portal_flota_listar = () => []
  fake.rpcs.rpc_admin_portal_esm_listar = () => [...cuentas]
  fake.rpcs.rpc_admin_portal_esm_crear = (a) => {
    cuentas.push({ id: 'c-1', email: a.p_email, nombre: a.p_nombre, activo: true, debe_cambiar: true, bloqueado: false,
      ultimo_acceso_at: null, n_ingresos: 0, n_descargas: 0, clave: a.p_password })
    return 'c-1'
  }
  await conSesion()
  await page.goto('/dashboard/admin/portal-usuarios/')
  await expect(page.getByText('ESM todavía no tiene cuenta.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Crear cuenta ESM' }).click()
  await page.getByLabel(/Correo \(será el usuario\)/).fill('esm@prueba.cl')
  await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
  const mensaje = page.getByText(/Contraseña temporal:/)
  await expect(mensaje).toContainText('/portal-esm/')
  await expect(mensaje).toContainText(String(cuentas[0].clave))
  await page.getByRole('button', { name: 'Listo' }).click()
  await expect(page.getByText('Nunca ha ingresado', { exact: false })).toBeVisible()
})

test('Portal ESM: ZIP de lo filtrado con índice', async ({ page, fake }) => {
  fake.rpcs.rpc_portal_esm_registrar_descarga = () => null
  fake.rpcs.rpc_portal_esm_datos = () => ({
    cuenta: { nombre: 'ESM', empresa: 'ESM', email: 'x@x.cl', debe_cambiar: false }, generado_at: new Date().toISOString(),
    servicios: [servicio(1), servicio(2, { faena: 'Spence' })], agenda: [],
  })
  await page.route('**/i/*.pdf', (r) => r.fulfill({ contentType: 'application/pdf', headers: { 'access-control-allow-origin': '*' }, body: '%PDF-1.4' }))
  await page.addInitScript(() => localStorage.setItem('portal-esm-sesion', JSON.stringify({
    token: 'pf_x', expira_at: new Date(Date.now() + 3_600_000).toISOString(), nombre: 'ESM', empresa: 'ESM', email: 'x@x.cl', debe_cambiar: false })))
  await page.goto('/portal-esm/')
  await page.getByRole('button', { name: 'Informes', exact: true }).click()
  await page.getByLabel('Faena', { exact: true }).selectOption('Spence')
  const bajada = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Descargar 1 en ZIP' }).click()
  expect((await bajada).suggestedFilename()).toBe('Informes ESM Spence.zip')
  await expect(page.getByText('Listo: 1 informe.')).toBeVisible()
})

test('Portal ESM: puntos del contrato, visitas y Gantt de solo lectura', async ({ page, fake }) => {
  const fila = (id: string, extra = {}) => ({
    id, faena: 'Centinela', instalacion: 'EESS Óxido', tipo: 'mantencion', fecha_plan: '2026-12-10', fecha_real: null, estado: 'programado', ...extra,
  })
  fake.rpcs.rpc_portal_esm_datos = () => ({
    cuenta: { nombre: 'ESM', empresa: 'ESM', email: 'x@x.cl', debe_cambiar: false }, generado_at: new Date().toISOString(), servicios: [], agenda: [],
  })
  fake.rpcs.rpc_portal_esm_programa = () => ({ ...programa,
    servicios: [
      fila('1'), fila('2', { fecha_plan: '2026-12-09', fecha_real: '2026-12-15', estado: 'firmado' }),
      fila('3', { faena: 'Spence', instalacion: 'Petrolera P1', fecha_plan: '2026-12-22', fecha_real: '2026-12-22', estado: 'por_firmar' }),
      fila('4', { faena: 'Spence', instalacion: 'Petrolera P1', fecha_plan: '2027-01-06' }),
    ] })
  await page.addInitScript(() => localStorage.setItem('portal-esm-sesion', JSON.stringify({
    token: 'pf_x', expira_at: new Date(Date.now() + 3_600_000).toISOString(), nombre: 'ESM', empresa: 'ESM', email: 'x@x.cl', debe_cambiar: false })))
  await page.goto('/portal-esm/')
  await page.getByRole('button', { name: 'Contrato', exact: true }).click()
  const puntos = page.getByRole('list', { name: 'Puntos de Centinela' })
  await expect(puntos.getByRole('listitem').filter({ hasText: 'EESS Óxido' }).getByRole('definition')).toHaveText(['Realizado y firmado · 15-12-2026', 'Pendiente'])
  await expect(puntos.getByRole('listitem').filter({ hasText: 'Truck Shop' }).getByRole('definition')).toHaveText(['Pendiente']) // lubricante: solo mantención
  await expect(page.getByText('2 por sobre el contrato.')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Camiones calibrados en Centinela' }).getByRole('listitem')).toHaveCount(22)
  await page.getByText('Lomas Bayas — Lubricantes').click()
  await expect(page.getByText('30 de 60 actividades')).toBeVisible()
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await sinDesborde(page)).toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: 'Resumen', exact: true }).click()
  expect(await sinDesborde(page)).toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: 'Planificación', exact: true }).click()
  const visitas = page.getByRole('region', { name: 'Visitas realizadas' })
  await expect(visitas.getByRole('definition')).toHaveText(['12', '3', '15'])
  await expect(visitas).toContainText('Desde el 01-10-2026')
  const gantt = page.getByRole('region', { name: 'Carta Gantt · Diciembre de 2026' })
  await expect(gantt.getByRole('rowheader', { name: 'EESS Óxido' })).toBeVisible()
  await expect(gantt.getByText('Mantención · Realizado y firmado')).toHaveCount(1)
  await expect(gantt.getByRole('button')).toHaveCount(0) // solo lectura
  await page.getByRole('combobox', { name: 'Faena', exact: true }).selectOption('Spence')
  await expect(visitas.getByRole('definition')).toHaveText(['3'])
  await page.getByLabel('Mes de la carta Gantt').selectOption('2027-01')
  await expect(page.getByText('Mantención · Planificado')).toHaveCount(1)
  // La Gantt se corre por dentro; la pantalla no.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
