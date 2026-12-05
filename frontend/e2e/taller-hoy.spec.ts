// [05-12-2026] «Hoy en el taller»: el jefe abre SICOM y ve 6 tarjetas con una
// acción cada una. Manuel: el jefe sabe poco de tecnología; flujos claros.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'

const CAPT = process.env.E2E_CAPTURAS
const foto = async (page: Page, nombre: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${nombre}.png`, fullPage: true }) }
const ayer = new Date(Date.now() - 86_400_000).toISOString()
const haceUnaSemana = new Date(Date.now() - 7 * 86_400_000).toISOString()

test('Jefe de taller: la portada dice qué hacer hoy y cada tarjeta lleva a su acción', async ({ page, conSesion, fake, erroresJs }) => {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Rodrigo Cortés' }, null)
  fake.rpcs.rpc_taller_hoy = () => ({
    repuestos_por_aprobar: 3, repuestos_mas_viejo_dias: 2,
    nc_sin_planificar: 20, nc_mas_vieja_dias: 40,
    atrasadas: 2, atrasadas_lista: [
      { id: 'o1', folio: 'OT-202611-00011', patente: 'KVDK-20', estado: 'asignada', mecanico: 'Yeran Sanhueza', dias: 18 },
      { id: 'o2', folio: 'OT-202611-00019', patente: 'KVDK-21', estado: 'creada', mecanico: null, dias: 3 },
    ],
    calidad_abiertos: 5, calidad_por_firmar: 1, calidad_rechazados: 1,
    por_cerrar: 1, por_cerrar_lista: [{ id: 'o3', folio: 'OT-202610-00004', patente: 'HHWB-44', estado: 'ejecutada_con_observaciones', updated_at: ayer, cierre_validacion_estado: 'por_validar' }],
    salida_disponibles: 14, salida_sin_liberar: 14, salida_sin_liberar_lista: [],
    equipo_ahora: [
      { id: 'o4', folio: 'OT-202610-00023', patente: 'FJTJ-60', mecanico: 'Joel Coo', estado: 'en_ejecucion', updated_at: new Date().toISOString() },
      { id: 'o5', folio: 'OT-202607-00038', patente: 'SVBJ-55', mecanico: 'Marco Díaz', estado: 'en_ejecucion', updated_at: haceUnaSemana },
    ],
    calculado_at: new Date().toISOString(),
  })
  fake.tablas.ot_recursos_solicitados = []
  await conSesion()
  await page.goto('/dashboard/mantenimiento/hoy/')
  await expect(page.getByRole('heading', { name: /Hoy en el taller/ })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByAltText('Pillado Empresas').first()).toBeVisible()
  // Resumen en una frase: 3 + 20 + 2 + 1 rechazada + 1 por cerrar = 27
  await expect(page.getByText(/Hoy hay 27 cosas esperando por usted/)).toBeVisible()
  for (const t of ['Repuestos por aprobar', 'Problemas sin planificar', 'Trabajos atrasados', 'Esperando a Calidad', 'Por revisar y cerrar', 'Camiones sin permiso de salida']) {
    await expect(page.getByText(t, { exact: true }).first()).toBeVisible()
  }
  // El que no se mueve hace una semana salta a la vista.
  await expect(page.getByText(/Sin movimiento hace 7 días/)).toBeVisible()
  await expect(page.getByText('18 días tarde')).toBeVisible()
  await expect(page.getByText('Validar pendientes')).toBeVisible()
  // Cada tarjeta lleva a UNA acción.
  await expect(page.getByRole('link', { name: /Problemas sin planificar/ })).toHaveAttribute('href', /no-conformidades/)
  await expect(page.getByRole('link', { name: /Esperando a Calidad/ })).toHaveAttribute('href', /tab=retencion/)
  await foto(page, '20-jefe-hoy-en-el-taller')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Jefe de taller: su inicio (/dashboard) es «Hoy en el taller»', async ({ page, conSesion, fake }) => {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Rodrigo Cortés' }, null)
  fake.rpcs.rpc_taller_hoy = () => ({
    repuestos_por_aprobar: 0, repuestos_mas_viejo_dias: null, nc_sin_planificar: 0, nc_mas_vieja_dias: null,
    atrasadas: 0, atrasadas_lista: [], calidad_abiertos: 0, calidad_por_firmar: 0, calidad_rechazados: 0,
    por_cerrar: 0, por_cerrar_lista: [], salida_disponibles: 0, salida_sin_liberar: 0, salida_sin_liberar_lista: [],
    equipo_ahora: [], calculado_at: new Date().toISOString(),
  })
  await conSesion()
  await page.goto('/dashboard/')
  await expect(page.getByText(/Todo al día/)).toBeVisible({ timeout: 30_000 })
})
