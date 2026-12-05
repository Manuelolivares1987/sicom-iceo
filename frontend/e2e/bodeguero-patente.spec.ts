// [05-12-2026] Manuel: «¿cómo agrego una patente de MYG de forma rápida?».
// El bodeguero la agrega dentro de la carga de combustible y queda elegida.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'

const CAPT = process.env.E2E_CAPTURAS
const foto = async (page: Page, nombre: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${nombre}.png`, fullPage: true }) }

test('Bodeguero: agrega una patente de MYG sin salir de la carga de combustible', async ({ page, conSesion, fake, erroresJs }) => {
  fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Gustavo Bodega' }, null)
  fake.tablas.vehiculos_autorizados_externos = [
    { id: 'v1', patente: 'HRWL-50', empresa: 'MYG', contrato_id: null, activo: true, fecha_autorizacion: '2026-05-19', notas: null },
    { id: 'v2', patente: 'KHPH-26', empresa: 'LISSET LOPEZ G', contrato_id: null, activo: true, fecha_autorizacion: '2026-05-19', notas: null },
  ]
  await conSesion()
  await page.goto('/dashboard/combustible/salida/')
  await page.getByText(/Vehiculo EXTERNO autorizado/).click({ timeout: 30_000 })
  await page.getByRole('button', { name: /Agregar patente nueva/ }).click()
  const campo = page.getByPlaceholder('HRWL-50')
  // Ya existe: avisa y no duplica.
  await campo.fill('hrwl 50')
  await page.getByRole('button', { name: 'MYG', exact: true }).click()
  await page.getByRole('button', { name: /Agregar y usar/ }).click()
  await expect(page.getByText(/ya está en la lista/)).toBeVisible()
  // Nueva: se escribe como venga y se guarda con el formato correcto.
  await campo.fill('rpsy 68')
  await expect(page.getByText('Se guarda como')).toContainText('RPSY-68')
  await foto(page, '30-bodeguero-patente-nueva')
  await page.getByRole('button', { name: /Agregar y usar/ }).click()
  await expect(page.getByRole('combobox').filter({ hasText: 'RPSY-68' })).toBeVisible()
  const alta = fake.llamadas.find((l) => l.metodo === 'POST' && l.ruta.includes('vehiculos_autorizados_externos'))
  expect(JSON.stringify(alta?.cuerpo)).toContain('"patente":"RPSY-68"')
  expect(JSON.stringify(alta?.cuerpo)).toContain('"empresa":"MYG"')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
