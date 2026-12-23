// [MIG790] El ciclo después de informar: el mecánico corrige con foto (con y sin
// señal) y Calidad verifica solo eso, con el antes y el después.
import { test, expect, sinPantallaDeError, prepararSinSenal } from './fixtures'
import { FOTO } from './datos-franke'
import type { Page } from '@playwright/test'

const OS = '50000000-0000-4000-8000-000000000790'
const OT = '60000000-0000-4000-8000-000000000790'
const NC = '70000000-0000-4000-8000-000000000790'
const CAPT = process.env.E2E_CAPTURAS
const foto = async (page: Page, n: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${n}.png` }) }

function prepararTaller(fake: import('./fake-supabase').FakeSupabase) {
  fake.comoPerfil({ rol: 'operador_taller', nombre_completo: 'Mecánico Taller' }, null)
  fake.tablas.no_conformidades = [{
    id: NC, auditoria_item_id: 'i1', correccion_at: null, correccion_nombre: null, correccion_nota: null, correccion_foto_url: null,
    calidad_verificada_at: null, calidad_devoluciones: 1, calidad_devolucion_nota: 'Sigue goteando el filtro',
  }]
  fake.rpcs.rpc_taller_os_detalle = () => ({
    os_id: OS, folio: 'OS-1', titulo: 'Hallazgos de Calidad', descripcion: null, estado: 'asignada', fecha_programada: null,
    horas_estimadas: 4, es_externo: false, ot_id: OT, ot_folio: 'OT-202612-00050', patente: 'HHWB-44', equipo: 'Mack', responsable: null,
    mi_asignada: true, asignados: ['Mecánico Taller'],
    actividades: [{ nc_id: NC, descripcion: 'Fuga por el filtro', severidad: 'alta', foto_url: null, observacion: null, resuelto: false, item_id: null, instance_id: null, fotos: [] }],
  })
  fake.rpcs.rpc_nc_marcar_corregida = (a, db) => {
    Object.assign(db.tablas.no_conformidades[0], { correccion_at: new Date().toISOString(), correccion_nota: a.p_nota, correccion_foto_url: a.p_foto_url })
    return { ok: true }
  }
}

const corregir = async (page: Page) => {
  await page.locator('input[type="file"][capture]').first().setInputFiles(FOTO)
  await page.getByLabel('Qué se hizo').fill('Se cambió el filtro')
  await page.getByRole('button', { name: 'Corregida', exact: true }).click()
}

test('mecánico: ve por qué la devolvieron y la corrige con foto y comentario', async ({ page, conSesion, fake, erroresJs }) => {
  prepararTaller(fake)
  await conSesion()
  await page.goto(`/m/taller/os/${OS}/`)
  await expect(page.getByText('Calidad la devolvió: Sigue goteando el filtro')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: /falta la foto/ })).toBeDisabled()
  await foto(page, '10-mecanico')
  await corregir(page)
  await expect(page.getByText('Corregida: espera que Calidad la verifique')).toBeVisible()
  const args = fake.rpcLlamadas('rpc_nc_marcar_corregida')[0].cuerpo as Record<string, unknown>
  expect(args).toMatchObject({ p_nc_id: NC, p_nota: 'Se cambió el filtro' })
  expect(String(args.p_foto_url)).toContain(`nc/${NC}/correccion`)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('mecánico sin señal: queda en el teléfono y sube sola al volver', async ({ page, conSesion, modoAvion, fake }) => {
  test.slow()
  prepararTaller(fake)
  await conSesion()
  await prepararSinSenal(page, '/m/taller/')
  await page.goto(`/m/taller/os/${OS}/`)
  await expect(page.getByText('Fuga por el filtro')).toBeVisible({ timeout: 30_000 })
  await modoAvion(true)
  await corregir(page)
  await expect(page.getByText(/Guardada en este teléfono/)).toBeVisible()
  expect(fake.rpcLlamadas('rpc_nc_marcar_corregida')).toHaveLength(0)
  // Sin salir ni recargar: sube sola al volver la señal.
  await modoAvion(false)
  await expect.poll(() => fake.rpcLlamadas('rpc_nc_marcar_corregida').length, { timeout: 60_000 }).toBe(1)
  await expect(page.getByText('Corregida: espera que Calidad la verifique')).toBeVisible({ timeout: 20_000 })
})

test('mecánico sin señal: si el sistema la rechaza, dice por qué y no la da por enviada', async ({ page, conSesion, modoAvion, fake }) => {
  test.slow()
  prepararTaller(fake)
  fake.rpcs.rpc_nc_marcar_corregida = () => { throw new Error('Primero hay que planificar esta NC en una OT y asignarle personal.') }
  await conSesion()
  await prepararSinSenal(page, '/m/taller/')
  await page.goto(`/m/taller/os/${OS}/`)
  await expect(page.getByText('Fuga por el filtro')).toBeVisible({ timeout: 30_000 })
  await modoAvion(true)
  await corregir(page)
  await expect(page.getByText(/Guardada en este teléfono/)).toBeVisible()
  await modoAvion(false)
  await expect(page.getByText(/No subió: Primero hay que planificar/)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('button', { name: /Foto de cómo quedó/ })).toBeVisible()
})

const porVerificar = (id: string, descripcion: string, extra = {}) => ({
  id, activo_id: 'c1', patente: 'HHWB-44', equipo: 'Mack', descripcion, severidad: 'alta',
  foto_antes: 'https://e2e.supabase.co/a.jpg', informada_at: '2026-12-23T18:00:00Z', corregida_at: '2026-12-24T15:00:00Z',
  corregida_por: 'Mecánico Uno', correccion_nota: 'Se cambió el filtro', foto_despues: 'https://e2e.supabase.co/d.jpg', accion_correctiva: null,
  ot_id: OT, ot_folio: 'OT-202612-00050', calidad_devoluciones: 0, calidad_devolucion_nota: null, auditoria_id: 'x', auditoria_abierta: true, ...extra,
})

test('Calidad: verifica una, devuelve otra y la lista se vacía', async ({ page, conSesion, fake, erroresJs }) => {
  fake.comoPerfil({ rol: 'auditor_calidad', nombre_completo: 'Auditor Calidad' }, null)
  fake.tablas.v_calidad_nc_por_verificar = [
    porVerificar('n1', 'Fuga por el filtro'),
    porVerificar('n2', 'Luz trasera', { foto_despues: null, correccion_nota: null, accion_correctiva: 'Se cerró con la OT OT-202612-00050' }),
  ]
  fake.rpcs.rpc_calidad_verificar_nc = (a, db) => {
    db.tablas.v_calidad_nc_por_verificar = db.tablas.v_calidad_nc_por_verificar.filter((n) => n.id !== a.p_nc_id)
    return { ok: true }
  }
  await conSesion()
  await page.goto('/dashboard/mantenimiento/auditoria-calidad/?tab=verificar')
  await expect(page.getByText('Mecánico Uno', { exact: false }).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('El taller no dejó foto')).toBeVisible()
  await foto(page, '11-por-verificar')
  const tarjeta = (t: string) => page.getByRole('listitem').filter({ hasText: t }).filter({ has: page.getByRole('button', { name: 'Quedó bien' }) })
  await tarjeta('Fuga por el filtro').getByRole('button', { name: 'Quedó bien' }).click()
  await expect(page.getByText(/El punto quedó OK en la auditoría/)).toBeVisible()
  await expect(page.getByText('Fuga por el filtro')).toHaveCount(0)
  await page.getByRole('button', { name: 'Sigue mal' }).click()
  await expect(page.getByRole('button', { name: 'Devolver al taller' })).toBeDisabled()
  await page.getByLabel('Qué falta por corregir').fill('La luz sigue apagada')
  await page.getByRole('button', { name: 'Devolver al taller' }).click()
  await expect(page.getByText(/Nada por verificar/)).toBeVisible()
  expect(fake.rpcLlamadas('rpc_calidad_verificar_nc').map((l) => l.cuerpo)).toMatchObject([
    { p_nc_id: 'n1', p_ok: true }, { p_nc_id: 'n2', p_ok: false, p_nota: 'La luz sigue apagada' }])
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
