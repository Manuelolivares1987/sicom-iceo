// El cliente abre el informe con su enlace, sin cuenta, y ve las fotos en grande.
import { test, expect, sinPantallaDeError } from './fixtures'

const CAPT = process.env.E2E_CAPTURAS
const RUTA = '**/api/calidad/enlace-informe/**'
const svg = (c: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="${c}"/></svg>`)}`
const punto = (n: number, foto: string | null) => ({
  descripcion: `Punto ${n} del estándar`, resultado: 'ok', observacion: null, foto_url: foto, critico: false, aplica_tipo: true,
})
const INFORME = {
  auditoria_id: '', folio: 'INF-SAL-202612-0001', resultado: 'aprobado', fecha: '2026-12-23', vigente_hasta: null, dias_vigencia: null,
  observaciones: null, motivo_rechazo: null, puntaje: null, calidad_tecnica_ok: null, documentacion_ok: null,
  auditor: { nombre: 'Auditor Calidad', firma_url: null },
  equipo: { id: '', patente: 'AAAA-11', codigo: 'AAAA-11', nombre: 'Camión pluma', tipo: null, tipo_equipamiento: null, marca: 'Volvo', modelo: 'FMX', anio: 2021, kilometraje: 139433, horas_uso: 7895, cliente: 'Cliente', contrato: null, faena: 'Faena' },
  resumen: { total: 3, ok: 3, no_ok: 0, na: 0 },
  bloques: [{ bloque: 'b01_cabina', orden: '1', categoria: 'tecnica', items: [punto(1, svg('teal')), punto(2, null), punto(3, svg('orange'))] }],
  hallazgos: [], pendientes: [], documentos: [],
}

test('sin cuenta: ve el informe, amplía una foto y pasa a la siguiente', async ({ page, erroresJs }) => {
  await page.route(RUTA, (r) => r.fulfill({ json: INFORME }))
  await page.goto('/informe-cliente/abc123/')
  await expect(page.getByRole('heading', { name: 'Informe de salida a arriendo' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: /Versión interna|Enlace para el cliente/ })).toHaveCount(0)
  await expect(page.getByText('No conformes')).toHaveCount(0)
  if (CAPT) await page.screenshot({ path: `${CAPT}/cliente-informe.png` })

  await page.getByRole('button', { name: 'Ampliar foto: Punto 1 del estándar' }).click()
  const visor = page.getByRole('dialog', { name: 'Foto ampliada' })
  await expect(visor.getByText('Foto 1 de 2')).toBeVisible()
  const foto = visor.locator('img')
  const ancho = (await foto.boundingBox())!.width
  expect(ancho).toBeGreaterThan(300)
  if (CAPT) await page.screenshot({ path: `${CAPT}/cliente-foto.png` })
  await visor.getByRole('button', { name: 'Acercar' }).click()
  expect((await foto.boundingBox())!.width).toBeGreaterThan(ancho * 2)
  await visor.getByRole('button', { name: 'Foto siguiente' }).click()
  await expect(visor.getByText('Punto 3 del estándar')).toBeVisible()
  await expect(visor.getByRole('button', { name: 'Foto siguiente' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(visor).toBeHidden()
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('un enlace vencido dice qué hacer', async ({ page }) => {
  await page.route(RUTA, (r) => r.fulfill({ status: 410, json: { error: 'Este enlace venció. Pida uno nuevo a Pillado Empresas.' } }))
  await page.goto('/informe-cliente/abc123/')
  await expect(page.getByText(/Este enlace venció/)).toBeVisible({ timeout: 30_000 })
})

test('Calidad crea el enlace desde Informes de salida', async ({ page, conSesion, fake }) => {
  fake.comoPerfil({ rol: 'auditor_calidad', nombre_completo: 'Auditor Calidad' }, null)
  const id = '10000000-0000-4000-8000-000000000790'
  fake.tablas.v_informes_salida_arriendo = [{
    auditoria_id: id, folio: 'INF-SAL-202612-0001', activo_id: 'c1', patente: 'AAAA-11', codigo: 'AAAA-11', resultado: 'aprobado',
    fecha_auditoria: '2026-12-23T17:29:05Z', vigente_hasta: null, vigente: true, puntaje: 98, items_total: 3, items_ok: 3, items_no_ok: 0, items_na: 0, fotos: 2, auditor: null,
  }]
  let cuerpo: unknown = null
  await page.route(RUTA, async (r) => {
    cuerpo = r.request().postDataJSON()
    await r.fulfill({ json: { enlace: 'https://sicom.test/informe-cliente/abc123/', vence: '2027-03-23T12:00:00Z' } })
  })
  await conSesion()
  await page.goto('/dashboard/mantenimiento/auditoria-calidad/?tab=informes')
  await page.getByRole('button', { name: 'Enlace para el cliente AAAA-11' }).click({ timeout: 30_000 })
  await expect(page.getByLabel('Enlace del informe')).toHaveValue('https://sicom.test/informe-cliente/abc123/')
  expect(cuerpo).toEqual({ auditoriaId: id })
  if (CAPT) await page.screenshot({ path: `${CAPT}/cliente-boton.png` })
})
