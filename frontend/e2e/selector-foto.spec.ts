// Fotos desde la cámara o la galería en toda la app (02-12-2026).
// Los inputs con capture="environment" abren directo la cámara; el selector
// global pregunta primero «Tomar foto» o «Elegir de la galería».
import { test, expect } from './fixtures'

test.use({ viewport: { width: 360, height: 760 } })

test('una foto pedida con cámara también se puede elegir de la galería', async ({ page, erroresJs }) => {
  await page.goto('/login/')
  await page.evaluate(() => {
    const l = document.createElement('label')
    l.textContent = 'Foto de prueba'
    const i = document.createElement('input')
    i.type = 'file'; i.accept = 'image/*'; i.setAttribute('capture', 'environment'); i.id = 'foto-prueba'
    i.style.display = 'none'
    l.appendChild(i)
    document.body.appendChild(l)
  })
  const input = page.locator('#foto-prueba')

  // Tocar la foto ya no abre la cámara directo: pregunta.
  await page.getByText('Foto de prueba').click()
  const selector = page.getByTestId('selector-foto')
  await expect(selector).toBeVisible()

  // Galería: el selector del teléfono se abre SIN capture (y después se restaura).
  const [elegir] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Elegir de la galería' }).click(),
  ])
  expect(elegir.element()).toBeTruthy()
  await elegir.setFiles([]) // cerrar el selector: mientras siga abierto no se abre otro
  await expect(selector).toBeHidden()
  await expect(input).toHaveAttribute('capture', 'environment')

  // Cámara: se abre con capture.
  await page.getByText('Foto de prueba').click()
  const [camara] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Tomar foto' }).click(),
  ])
  await camara.setFiles([])

  // Cancelar no abre nada.
  await page.getByText('Foto de prueba').click()
  await page.getByRole('button', { name: 'Cancelar' }).click()
  await expect(selector).toBeHidden()

  // data-camara-directa: sin selector.
  await page.evaluate(() => document.getElementById('foto-prueba')!.setAttribute('data-camara-directa', '1'))
  const [directo] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('Foto de prueba').click()])
  await directo.setFiles([])
  await expect(selector).toBeHidden()
  expect(erroresJs).toEqual([])
})
