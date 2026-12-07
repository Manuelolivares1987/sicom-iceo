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

// [MIG758] Manuel: al planificador «le debería saltar» lo preventivo. Su tarjeta va
// primera y la lista dice qué OT preventivas creó el sistema y faltan en el plan.
test('Planificador: las preventivas por planificar le saltan primero', async ({ page, conSesion, fake, erroresJs }) => {
  fake.comoPerfil({ rol: 'planificador', nombre_completo: 'Catalina Rojas' }, null)
  fake.rpcs.rpc_taller_hoy = () => ({
    repuestos_por_aprobar: 0, repuestos_mas_viejo_dias: null, nc_sin_planificar: 0, nc_mas_vieja_dias: null,
    preventivas_por_planificar: 2, preventivas_vencidas_sin_ot: 1,
    preventivas_por_planificar_lista: [
      { id: 'p1', folio: 'OT-202612-00009', patente: 'WBGD-20', pauta: 'Renault C440 - Servicio lubricacion SL (300h)', fecha: '2026-12-05' },
      { id: 'p2', folio: 'OT-202612-00014', patente: 'TRST-58', pauta: 'P450B - Servicio S (400h)', fecha: '2026-12-05' },
    ],
    atrasadas: 0, atrasadas_lista: [], calidad_abiertos: 0, calidad_por_firmar: 0, calidad_rechazados: 0,
    por_cerrar: 0, por_cerrar_lista: [], salida_disponibles: 0, salida_sin_liberar: 0, salida_sin_liberar_lista: [],
    equipo_ahora: [], calculado_at: new Date().toISOString(),
  })
  await conSesion()
  await page.goto('/dashboard/')
  const primera = page.getByRole('link', { name: /Preventivas por planificar/ }).first()
  await expect(primera).toBeVisible({ timeout: 30_000 })
  await expect(primera).toContainText('2')
  await expect(page.getByText(/Además 1 vencida sin OT/)).toBeVisible()
  await expect(page.getByText(/Hoy hay 2 cosas esperando/)).toBeVisible()
  await expect(page.getByText('WBGD-20 · OT-202612-00009')).toBeVisible()
  await expect(page.getByText('P450B - Servicio S (400h)')).toBeVisible()
  await foto(page, '40-planificador-preventivas')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

// [07-12-2026] Manuel: «no tengo dónde ver las OT… si el jefe de taller quiere ver
// sus OT, o crear OT, eso desapareció». Ahora están en su portada: pestañas por
// estado con su número, buscador por patente y el botón «Crear OT».
test('Jefe de taller: ve sus OT por estado, las busca por patente y puede crear una', async ({ page, conSesion, fake, erroresJs }) => {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Rodrigo Cortés' }, null)
  fake.rpcs.rpc_taller_hoy = () => ({
    repuestos_por_aprobar: 0, repuestos_mas_viejo_dias: null, nc_sin_planificar: 0, nc_mas_vieja_dias: null,
    atrasadas: 0, atrasadas_lista: [], calidad_abiertos: 0, calidad_por_firmar: 0, calidad_rechazados: 0,
    por_cerrar: 0, por_cerrar_lista: [], salida_disponibles: 0, salida_sin_liberar: 0, salida_sin_liberar_lista: [],
    equipo_ahora: [], calculado_at: new Date().toISOString(),
  })
  const ot = (id: string, folio: string, patente: string, estado: string, tipo = 'correctivo', fecha = '2026-12-01') => ({
    id, folio, tipo, estado, prioridad: 'normal', fecha_programada: fecha, updated_at: ayer,
    activo: { patente, codigo: patente, nombre: 'Camión' }, tecnico: { nombre: 'Joel Coo' }, responsable: null,
  })
  fake.tablas.ordenes_trabajo = [
    ot('a1', 'OT-202612-00001', 'KVDK-20', 'creada', 'preventivo', '2000-01-01'),
    ot('a2', 'OT-202612-00002', 'KVDK-21', 'asignada', 'correctivo', '2099-01-01'),
    ot('a3', 'OT-202612-00003', 'FJTJ-60', 'en_ejecucion'),
    ot('a4', 'OT-202612-00004', 'HHWB-44', 'ejecutada_ok'),
    ot('a5', 'OT-202611-00005', 'SVBJ-55', 'cerrada'),
  ]
  fake.tablas.ot_recursos_solicitados = []
  await conSesion()
  await page.goto('/dashboard/mantenimiento/hoy/')
  await expect(page.getByRole('heading', { name: 'Las OT del taller' })).toBeVisible({ timeout: 30_000 })
  // Arriba, un atajo a la lista.
  await expect(page.getByRole('link', { name: /Ver y crear OT/ })).toHaveAttribute('href', '#ots')
  // Pestañas con su número, con palabras de taller.
  await expect(page.getByRole('tab', { name: /Por hacer\s*2/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: /Trabajando\s*1/ })).toBeVisible()
  await expect(page.getByRole('tab', { name: /Terminadas sin cerrar\s*1/ })).toBeVisible()
  await expect(page.getByRole('tab', { name: /Cerradas \(30 días\)\s*1/ })).toBeVisible()
  const lista = page.locator('#ots')
  await expect(lista.getByText('KVDK-20 · OT-202612-00001')).toBeVisible()
  await expect(lista.getByText('Atrasada')).toBeVisible()
  await expect(lista.getByText('FJTJ-60 · OT-202612-00003')).toHaveCount(0)
  await page.getByRole('tab', { name: /Trabajando/ }).click()
  await expect(lista.getByText('FJTJ-60 · OT-202612-00003')).toBeVisible()
  // Cada fila abre la OT.
  await expect(lista.getByRole('link', { name: /FJTJ-60/ })).toHaveAttribute('href', /ordenes-trabajo\/ver\/\?id=a3/)
  // Buscar por patente busca en todos los estados.
  await page.getByPlaceholder('Buscar por patente, folio o mecánico').fill('svbj')
  await expect(lista.getByText('SVBJ-55 · OT-202611-00005')).toBeVisible()
  await expect(lista.getByText(/1 OT encontrada/)).toBeVisible()
  await page.getByPlaceholder('Buscar por patente, folio o mecánico').fill('')
  await foto(page, '50-jefe-ots-del-taller')
  // Crear OT, sin salir de la portada.
  await page.getByRole('button', { name: 'Crear OT' }).click()
  await expect(page.getByText('Nueva Orden de Trabajo')).toBeVisible()
  await foto(page, '51-jefe-crear-ot')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
