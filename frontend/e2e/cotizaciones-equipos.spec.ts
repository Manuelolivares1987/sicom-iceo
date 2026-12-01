// Cotizaciones de camiones y estanques (MIG736): lista por tipo, comparador
// lado a lado (precio + ficha técnica) y biblioteca de archivos.
// Datos FICTICIOS (el repositorio es público: nada de precios reales).
import { test, expect, sinPantallaDeError } from './fixtures'

const base = {
  fuente: 'resumen', configuracion: null, fecha_texto: null, cantidad: 1, plazo_entrega: 'Inmediata', observaciones: null,
  origen: null, ficha_archivo_id: null, historica: false, vigente_en_resumen: true, updated_at: '2026-12-01T10:00:00Z',
}
const OFERTAS = [
  { ...base, id: 'o1', orden: 1, categoria: 'Camión 6x4', proveedor: 'Proveedor Uno', marca_modelo: 'Camión Demo A 6x4',
    numero: '111', fecha: '2026-11-20', valida_hasta: '2099-12-31', moneda: 'CLP', valor_unitario: 100_000_000, total: 100_000_000,
    archivo_nombre: 'Uno - A - Cot 111.pdf', archivo_id: 'a1', ficha: { potencia: '360 cv', torque: '1.700 Nm', traccion: '6x4' } },
  { ...base, id: 'o2', orden: 2, categoria: 'Camión 6x4', proveedor: 'Proveedor Dos', marca_modelo: 'Camión Demo B 6x4',
    numero: '222', fecha: '2026-11-21', valida_hasta: '7 días (vencida)', moneda: 'USD', valor_unitario: 110_000, total: 110_000,
    archivo_nombre: null, archivo_id: null, ficha: { potencia: '420 cv', traccion: '6x4' } },
  { ...base, id: 'o3', orden: 3, categoria: 'Plataforma lubricadora', proveedor: 'Proveedor Tres', marca_modelo: 'Plataforma Demo',
    numero: '333', fecha: '2026-11-22', valida_hasta: null, moneda: 'CLP', valor_unitario: 200_000_000, total: 200_000_000,
    archivo_nombre: null, archivo_id: null, ficha: {} },
]
const ARCHIVOS = [
  { id: 'a1', sha256: 'x1', nombre: 'Uno - A - Cot 111.pdf', extension: 'pdf', bytes: 300_000, mime: 'application/pdf',
    storage_path: 'x1.pdf', categoria: 'Camión 6x4', proveedor: 'Proveedor Uno', marca: null, modelo: 'A', tipo_documento: 'Cotización',
    numero: '111', fecha: '2026-11-20', historica: false, rutas_origen: [], created_at: '2026-12-01T10:00:00Z' },
]

test('cotizaciones: comparar dos camiones con precio en pesos y ficha técnica', async ({ page, fake, conSesion, erroresJs }) => {
  fake.comoPerfil({ rol: 'comercial', nombre_completo: 'Comercial Demo' }, null)
  fake.tablas.cotiz_ofertas = OFERTAS
  fake.tablas.cotiz_archivos = ARCHIVOS
  await conSesion()
  await page.setViewportSize({ width: 1366, height: 900 })

  await page.goto('/dashboard/comercial/cotizaciones-equipos/')
  await expect(page.getByRole('heading', { name: /Cotizaciones de camiones y estanques/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Camión 6x4/ })).toBeVisible()
  await expect(page.getByText('Vencida: pedir actualización')).toBeVisible()
  // El perfil comercial puede cargar.
  await expect(page.getByRole('button', { name: /Cargar carpeta/ })).toBeVisible()

  const comparar = page.getByRole('button', { name: 'Comparar', exact: true })
  await expect(comparar).toBeDisabled()
  await page.getByLabel('Comparar Camión Demo A 6x4 de Proveedor Uno').check()
  await page.getByLabel('Comparar Camión Demo B 6x4 de Proveedor Dos').check()
  await comparar.click()

  // Dólar 950 → USD 110.000 = $104.500.000: A ($100 M) es la menor y B +4,5 %.
  await expect(page.getByText('Menor', { exact: true })).toBeVisible()
  await expect(page.getByText('+4,5%')).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Potencia' })).toBeVisible()
  await expect(page.getByText('420 cv')).toBeVisible()
  // Torque solo lo trae A: B queda «sin dato».
  await expect(page.getByText('sin dato', { exact: true })).toBeVisible()
  // Cambiar el dólar recalcula: con 800, B ($88 M) pasa a ser la menor.
  await page.getByLabel('Dólar ($)').fill('800')
  await expect(page.getByText('+13,6%')).toBeVisible()

  // Solo lo que cambia: Tracción (igual en ambas) desaparece.
  await page.getByLabel('Mostrar solo lo que cambia').check()
  await expect(page.getByRole('rowheader', { name: 'Tracción' })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/cotizaciones-comparador.png', fullPage: true })

  await page.getByRole('button', { name: 'Volver a la lista' }).click()
  await page.getByRole('tab', { name: 'Archivos' }).click()
  await page.getByRole('button', { name: /Camión 6x4/ }).click()
  await expect(page.getByText('Uno - A - Cot 111.pdf')).toBeVisible()

  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('cotizaciones: sin el permiso comercial no se ven', async ({ page, fake, conSesion }) => {
  fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Bodega' }, null)
  await conSesion()
  await page.goto('/dashboard/comercial/cotizaciones-equipos/')
  await expect(page.getByText(/no tiene acceso a las cotizaciones/)).toBeVisible()
})

test('portal externo: correo, código y comparación sin cuenta SICOM', async ({ page, erroresJs }) => {
  const llamadas: string[] = []
  await page.route('**/api/portal-cotizaciones/**', async (route) => {
    const ruta = new URL(route.request().url()).pathname
    llamadas.push(ruta)
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) })
    if (ruta.includes('/codigo')) return json({ ok: true, mensaje: 'Si el correo está autorizado, le llegará un código.' })
    if (ruta.includes('/verificar')) {
      const b = route.request().postDataJSON() as { codigo: string }
      return b.codigo === '123456'
        ? json({ token: 't'.repeat(43), email: 'gerencia@ejemplo.cl', nombre: 'Gerencia Demo', expira_at: '2099-01-01T00:00:00Z' })
        : json({ error: 'Código incorrecto o vencido. Pida uno nuevo.' }, 401)
    }
    if (ruta.includes('/datos')) return json({ ofertas: OFERTAS, archivos: ARCHIVOS.map((a) => ({ ...a, storage_path: 'si' })) })
    return json({ url: 'about:blank' })
  })
  await page.setViewportSize({ width: 1366, height: 900 })
  await page.goto('/portal-cotizaciones/')
  await page.getByLabel('Correo corporativo').fill('gerencia@ejemplo.cl')
  await page.getByRole('button', { name: /Enviarme un código/ }).click()
  await page.getByLabel(/Código de 6 dígitos/).fill('000000')
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByText('Código incorrecto o vencido')).toBeVisible()
  await page.getByLabel(/Código de 6 dígitos/).fill('123456')
  await page.getByRole('button', { name: 'Entrar' }).click()

  await expect(page.getByText('Gerencia Demo')).toBeVisible()
  await page.getByLabel('Comparar Camión Demo A 6x4 de Proveedor Uno').check()
  await page.getByLabel('Comparar Camión Demo B 6x4 de Proveedor Dos').check()
  await page.getByRole('button', { name: 'Comparar', exact: true }).click()
  await expect(page.getByText('Menor', { exact: true })).toBeVisible()
  // El portal es de solo lectura.
  await expect(page.getByRole('button', { name: /Cargar carpeta/ })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/portal-cotizaciones.png', fullPage: true })

  // La sesión queda guardada: al recargar sigue adentro.
  await page.reload()
  await expect(page.getByText('Gerencia Demo')).toBeVisible()
  await page.getByRole('button', { name: 'Salir' }).click()
  await expect(page.getByLabel('Correo corporativo')).toBeVisible()
  expect(llamadas.some((l) => l.endsWith('/codigo/'))).toBe(true)
  expect(erroresJs).toEqual([])
})
