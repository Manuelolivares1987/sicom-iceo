// Felipe (Calidad) en la tablet: informa los hallazgos mientras avanza la
// auditoría, la cierra una sola vez y encuentra el informe emitido.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'

const AUD = 'a0000000-0000-4000-8000-000000000790'
const ACT = 'c0000000-0000-4000-8000-000000000790'
const CAPT = process.env.E2E_CAPTURAS
const foto = async (page: Page, nombre: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${nombre}.png` }) }
const RUTA = '**/api/notificaciones/hallazgos-calidad/'

const item = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `i0000000-0000-4000-8000-00000000079${n}`, auditoria_id: AUD, categoria: 'tecnica', orden: n,
  descripcion: `Punto ${n} del estándar`, obligatorio: true, critico: false, resultado: 'ok', bloque: 'b01_cabina',
  bloque_orden: 1, requiere_foto: false, aplica_tipo: true, observacion: null, foto_url: null, ...extra,
})

function preparar(fake: import('./fake-supabase').FakeSupabase) {
  fake.comoPerfil({ rol: 'auditor_calidad', nombre_completo: 'Felipe López' }, null)
  fake.tablas.activos = [{ id: ACT, codigo: 'HHWB-44', patente: 'HHWB-44', nombre: 'Mack', estado: 'en_mantencion', operacion: 'Coquimbo' }]
  fake.tablas.v_auditorias_calidad_pendientes = [{
    id: AUD, activo_id: ACT, patente: 'HHWB-44', codigo: 'HHWB-44', items_total: 3, items_marcados: 3, operacion: 'Coquimbo',
  }]
  const malo = { resultado: 'no_ok', observacion: 'Fuga por el filtro', foto_url: 'https://e2e.supabase.co/f.jpg' }
  fake.tablas.auditoria_calidad_items = [item(1), item(2, malo), item(3, malo)]
  fake.tablas.no_conformidades = [{
    id: 'n1', activo_id: ACT, auditoria_item_id: item(2).id, email_notificada_at: '2026-12-22T15:00:00Z',
    resuelto: false, accion_correctiva: null, created_at: '2026-12-22T15:00:00Z',
  }]
}

const abrir = async (page: Page) => {
  await page.goto('/dashboard/mantenimiento/auditoria-calidad/')
  await page.getByRole('button', { name: /HHWB-44.*3\/3 marcados/s }).click()
  await expect(page.getByText('1 hallazgo sin informar al taller').first()).toBeVisible({ timeout: 30_000 })
}

test('informa solo lo nuevo y después el botón queda en reposo', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  let enviados = 0
  await page.route(RUTA, async (r) => {
    enviados += 1
    expect(r.request().postDataJSON()).toEqual({ auditoriaId: AUD })
    fake.tablas.no_conformidades.push({
      id: 'n2', activo_id: ACT, auditoria_item_id: item(3).id, email_notificada_at: new Date().toISOString(),
      resuelto: false, accion_correctiva: null, created_at: new Date().toISOString(),
    })
    await r.fulfill({ json: { ok: true, nuevos: 1, enSicom: true } })
  })
  await conSesion()
  await abrir(page)
  await page.getByText('1 hallazgo sin informar al taller').first().scrollIntoViewIfNeeded()
  await foto(page, '01-por-informar')
  await page.getByRole('button', { name: 'Informar a Operaciones' }).first().click()
  await expect(page.getByText(/Listo: 1 hallazgo enviado/)).toBeVisible()
  await expect(page.getByText('El taller ya tiene todos los hallazgos').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Informar a Operaciones' }).first()).toBeDisabled()
  await foto(page, '02-informado')
  expect(enviados).toBe(1)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('si el correo falla, dice que SICOM ya lo tiene y deja reintentar', async ({ page, conSesion, fake }) => {
  preparar(fake)
  await page.route(RUTA, (r) => r.fulfill({ status: 502, json: { error: 'No se pudo enviar el correo.', nuevos: 1, enSicom: true } }))
  await conSesion()
  await abrir(page)
  await page.getByRole('button', { name: 'Informar a Operaciones' }).first().click()
  await expect(page.getByText(/ya ve los hallazgos en SICOM, pero el correo no salió/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Informar a Operaciones' }).first()).toBeEnabled()
})

test('al aprobar, el aviso reemplaza la ficha y no se puede aprobar dos veces', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  fake.rpcs.fn_resolver_auditoria_calidad = () => ({ folio: 'INF-SAL-202612-0002' })
  await conSesion()
  await abrir(page)
  const lienzo = page.locator('canvas').first()
  await lienzo.scrollIntoViewIfNeeded()
  const c = (await lienzo.boundingBox())!
  await page.mouse.move(c.x + 30, c.y + 30)
  await page.mouse.down()
  await page.mouse.move(c.x + 120, c.y + 60, { steps: 6 })
  await page.mouse.up()
  const confirmar = page.getByRole('button', { name: /Confirmar|Guardar firma|Usar firma/ })
  if (await confirmar.count()) await confirmar.first().click()
  await page.getByRole('button', { name: 'Aprobar c/observaciones' }).click()
  await expect(page.getByText(/Equipo liberado · Informe de salida INF-SAL-202612-0002/)).toBeInViewport()
  await expect(page.getByRole('button', { name: /Aprobar/ })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ver / imprimir el informe' })).toHaveAttribute('href', new RegExp(AUD))
  await foto(page, '03-cerrada')
  expect(fake.rpcLlamadas('fn_resolver_auditoria_calidad')).toHaveLength(1)
  expect(erroresJs).toEqual([])
})

test('un punto informado que pasa a OK cierra su NC y si vuelve a fallar la reabre', async ({ page, conSesion, fake }) => {
  preparar(fake)
  fake.rpcs.rpc_guardar_avance_auditoria = (a, db) => {
    for (const it of a.p_items as Record<string, unknown>[]) Object.assign(db.tablas.auditoria_calidad_items.find((r) => r.id === it.id)!, it)
    return { guardados: 1, marcados: 3, total: 3 }
  }
  fake.rpcs.rpc_calidad_nc_gestionar = (a, db) => {
    for (const id of a.p_ids as string[]) Object.assign(db.tablas.no_conformidades.find((r) => r.id === id)!, { resuelto: true, accion_correctiva: a.p_nota })
    return { n: 1 }
  }
  await conSesion()
  await abrir(page)
  await page.getByRole('button', { name: 'cabina', exact: true }).click()
  const punto = page.locator('div').filter({ hasText: /Punto 2 del estándar/ }).filter({ has: page.getByRole('button', { name: 'OK', exact: true }) }).last()
  await punto.getByRole('button', { name: 'OK', exact: true }).click()
  await expect.poll(() => fake.tablas.no_conformidades[0].resuelto).toBe(true)
  await punto.getByRole('button', { name: 'NO OK', exact: true }).click()
  await expect.poll(() => fake.tablas.no_conformidades[0].resuelto).toBe(false)
  await expect(page.getByText('2 hallazgos sin informar al taller').first()).toBeVisible()
})

test('al rechazar, todavía se puede informar lo que falta', async ({ page, conSesion, fake }) => {
  preparar(fake)
  fake.rpcs.fn_resolver_auditoria_calidad = () => ({ ok: true })
  await conSesion()
  await abrir(page)
  await page.getByRole('button', { name: /^Rechazar/ }).click()
  await expect(page.getByText('HHWB-44 quedó rechazado')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Informar a Operaciones' })).toBeEnabled()
})

test('los informes emitidos se buscan por patente', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  const informe = (n: number, patente: string) => ({
    auditoria_id: `${n}0000000-0000-4000-8000-000000000790`, folio: `INF-SAL-202612-000${n}`, activo_id: ACT, patente, codigo: patente,
    resultado: 'aprobado_con_observaciones', fecha_auditoria: '2026-12-23T17:29:05Z', vigente_hasta: '2026-12-26T17:29:05Z',
    vigente: true, puntaje: 81, items_total: 188, items_ok: 153, items_no_ok: 5, items_na: 30, fotos: 40, auditor: 'Felipe López',
  })
  fake.tablas.v_informes_salida_arriendo = [informe(1, 'JTYK-88'), informe(2, 'SVBJ-55')]
  await conSesion()
  await page.goto('/dashboard/mantenimiento/auditoria-calidad/?tab=informes')
  await expect(page.getByText('JTYK-88')).toBeVisible({ timeout: 30_000 })
  await foto(page, '04-informes')
  await page.getByLabel('Buscar informe').fill('jtyk88')
  await expect(page.getByText('SVBJ-55')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /JTYK-88/ })).toHaveAttribute('href', /informe-salida\/10000000/)
  let cuerpo: unknown = null
  await page.route(RUTA, async (r) => { cuerpo = r.request().postDataJSON(); await r.fulfill({ json: { ok: true, nuevos: 5, enSicom: true } }) })
  await page.getByRole('button', { name: /Enviar a Operaciones/ }).click()
  await expect(page.getByText(/Informe enviado por correo/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Enviar a Operaciones/ })).toBeDisabled()
  expect(cuerpo).toEqual({ auditoriaId: '10000000-0000-4000-8000-000000000790', informe: true })
  await foto(page, '05-informe-enviado')
  expect(erroresJs).toEqual([])
})
