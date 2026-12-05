// [05-12-2026] El teléfono del mecánico, simple: cuenta compartida → «¿Quién
// eres?» → «Tu trabajo de hoy» (solo lo suyo) → abrir → pasos que dicen qué
// falta → «Mis repuestos» con lo que está listo para retirar en bodega.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'
import { FOTO } from './datos-franke'

const OT_JOEL = 'o0000000-0000-4000-8000-000000000901'
const OT_SERGIO = 'o0000000-0000-4000-8000-000000000902'
const ITEM = 'i0000000-0000-4000-8000-000000000901'
const INST = 'n0000000-0000-4000-8000-000000000901'
const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })
const CAPT = process.env.E2E_CAPTURAS
const foto = async (page: Page, nombre: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${nombre}.png`, fullPage: true }) }

const ot = (id: string, folio: string, patente: string, cuadrilla: string) => ({
  ot_id: id, ot_folio: folio, ot_tipo: 'correctivo', ot_estado: 'asignada', ot_prioridad: 'normal',
  preparacion_ok_at: new Date().toISOString(), fecha_programada: hoy(), activo_id: `a-${patente}`, activo_codigo: patente,
  activo_nombre: 'Mack Granite', activo_patente: patente, cuadrilla, responsable_id: null, responsable: null,
  asignada_a_mi: false, checklist_total: 1, checklist_completados: 0, tiempo_estimado_total_min: 90,
  horas_planificadas: null, fecha_entrega_plan: null, fecha_grupo: hoy(), relojes: [],
})

const repuesto = (id: string, otId: string, descripcion: string, estado: string, patente: string) => ({
  recurso_id: id, ot_id: otId, ot_folio: 'OT-X', patente, descripcion, cantidad: 2, unidad: 'un',
  estado_simple: estado, vale_folio: estado === 'listo_retirar' ? 'VB-0042' : null, nota_jefe: null,
  pedido_at: new Date().toISOString(),
})

function preparar(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'operador_taller', nombre_completo: 'Taller Coquimbo' }, null)
  // La cuenta es compartida: el servidor no resuelve técnico para la sesión.
  fake.rpcs.fn_taller_mi_tecnico_id = () => null
  fake.rpcs.rpc_taller_tecnicos_activos = () => [
    { id: 't-joel', nombre: 'Joel Coo', operacion: 'Coquimbo' },
    { id: 't-sergio', nombre: 'Sergio Rojas', operacion: 'Coquimbo' },
  ]
  fake.tablas.v_taller_mecanico_ots = [
    ot(OT_JOEL, 'OT-202612-00901', 'HHWB-44', 'Joel Coo'),
    ot(OT_SERGIO, 'OT-202612-00902', 'KXLP-12', 'Sergio Rojas'),
  ]
  fake.tablas.v_ot_recursos_estado = [
    repuesto('r1', OT_JOEL, 'Pastillas de freno', 'listo_retirar', 'HHWB-44'),
    repuesto('r2', OT_JOEL, 'Filtro de aire', 'esperando_jefe', 'HHWB-44'),
    repuesto('r3', OT_SERGIO, 'Correa de alternador', 'listo_retirar', 'KXLP-12'),
  ]
  // La vista y la tabla son la MISMA fila: lo que la app escribe en la tarea
  // (resultado, fotos) se ve al releer la vista, como en la base real.
  const tarea = {
    id: ITEM, instance_item_id: ITEM, instance_id: INST, ot_id: OT_JOEL, instance_estado: 'en_progreso', bloque: 'b01_frenos', bloque_orden: 1, orden: 1,
    codigo: 'B01.03', descripcion: 'Frenos delanteros', tiempo_min: 30, tiempo_editado: false, requiere_foto: false,
    obligatorio: false, critico: false, categoria_calidad: null, resultado: null, observacion: null, foto_url: null as string | null, foto_urls: [] as string[],
    excluido: false, es_custom: false, mediciones: null, tipo_respuesta: 'ok_no_ok', valor_numerico: null, observado: false,
  }
  fake.tablas.v_taller_ot_checklist_v3 = [tarea]
  fake.tablas.checklist_v2_instance_item = [tarea]
  fake.tablas.checklist_v2_instance = [{ id: INST, ot_id: OT_JOEL, horometro: null, kilometraje: null, cuenta_litros: null,
    medidores_por: null, activo_id: 'a-HHWB-44', activos: { tipo: 'grua', tipo_equipamiento: null } }]
  fake.rpcs.rpc_taller_registrar_medidores = (a, db) => {
    Object.assign(db.tablas.checklist_v2_instance[0], { horometro: a.p_horometro, medidores_por: 'u-1' })
    return { success: true }
  }
  fake.rpcs.rpc_taller_reanudar_ejecucion_ot = () => ({ sin_ejecucion: true })
  fake.rpcs.rpc_taller_iniciar_ejecucion_ot = (a, db) => {
    const fila = db.tablas.v_taller_mecanico_ots.find((r) => r.ot_id === a.p_ot_id)!
    Object.assign(fila, { ot_estado: 'en_ejecucion', relojes: [{ ejecucion_id: 'e1', tecnico_id: a.p_tecnico_id, tecnico: 'Joel Coo', estado: 'en_ejecucion', segundos: 0 }] })
    return { success: true, ejecucion_id: 'e1', plan_ot_id: null }
  }
}

test('Mecánico en cuenta compartida: elige su nombre, ve solo lo suyo, sigue los pasos y ve el repuesto listo', async ({ page, conSesion, fake, erroresJs }) => {
  test.slow()
  preparar(fake)
  await conSesion()
  await page.goto('/m/taller/')

  // 1. Primera pantalla: ¿Quién eres? con botones grandes.
  await expect(page.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible({ timeout: 30_000 })
  const joel = page.getByRole('button', { name: /Joel Coo/ })
  await expect(joel).toBeVisible()
  expect((await joel.boundingBox())!.height).toBeGreaterThanOrEqual(64)
  await expect(joel).toContainText('1 trabajo para hoy')
  await foto(page, 'm01-quien-eres')
  await joel.click()

  // 2. Tu trabajo de hoy: solo la OT con su nombre.
  await expect(page.getByRole('heading', { name: 'Tu trabajo de hoy' })).toBeVisible()
  await expect(page.getByText('Hola,')).toBeVisible()
  await expect(page.getByText('HHWB-44').first()).toBeVisible()
  await expect(page.getByText('KXLP-12')).toHaveCount(0)
  await expect(page.getByText('✓ Todo enviado')).toBeVisible()

  // 3. Mis repuestos: lo suyo, con lo listo destacado; lo de Sergio no aparece.
  await expect(page.getByRole('heading', { name: 'Mis repuestos' })).toBeVisible()
  await expect(page.getByText('Listo: retíralo en bodega')).toBeVisible()
  await expect(page.getByText('Pastillas de freno')).toBeVisible()
  await expect(page.getByText('Esperando al jefe')).toBeVisible()
  await expect(page.getByText('Correa de alternador')).toHaveCount(0)
  await foto(page, 'm02-tu-trabajo-de-hoy')

  // El teléfono recuerda el nombre: al volver no pregunta de nuevo.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Tu trabajo de hoy' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '¿Quién eres?' })).toHaveCount(0)

  // 4. Abrir → pasos. Primero las horas del camión; el botón lleva hasta ahí.
  await page.getByText('Abrir', { exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/m/taller/ot/${OT_JOEL}`))
  const paso1 = page.getByRole('button', { name: '1. Anota las horas del camión' })
  await expect(paso1).toBeVisible()
  await foto(page, 'm03-ot-paso-1')
  await paso1.click()
  const horometro = page.getByText('Horómetro (h)').locator('xpath=..').locator('input')
  await expect(horometro).toBeFocused()
  await horometro.fill('1234')
  await page.getByRole('button', { name: 'Guardar horas' }).click()

  // Al guardarlas el reloj parte solo, a nombre de Joel.
  await expect.poll(() => fake.rpcLlamadas('rpc_taller_iniciar_ejecucion_ot').length, { timeout: 30_000 }).toBeGreaterThan(0)
  expect((fake.rpcLlamadas('rpc_taller_iniciar_ejecucion_ot')[0].cuerpo as Record<string, unknown>).p_tecnico_id).toBe('t-joel')
  await expect(page.getByRole('button', { name: '3. Terminé' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible()

  // 5. Checklist con palabras de taller. «Mal» abre la cámara en el mismo toque.
  await expect(page.getByRole('button', { name: 'Bien', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'No aplica' })).toBeVisible()
  const bien = page.getByRole('button', { name: 'Bien', exact: true })
  expect((await bien.boundingBox())!.height).toBeGreaterThanOrEqual(52)
  const [camara] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Mal', exact: true }).click(),
  ])
  expect(camara).toBeTruthy()
  // Sin foto, el botón grande dice qué falta (y no deja abrir la firma).
  const falta = page.getByRole('button', { name: /Falta foto de: Frenos delanteros/ })
  await expect(falta).toBeVisible()
  await foto(page, 'm04-ot-falta-foto')
  await falta.click()
  await expect(page.getByText('Terminar el trabajo')).toHaveCount(0)
  await expect(page.getByText(/sin foto/).first()).toBeVisible()

  // Con la foto, vuelve a decir «3. Terminé».
  await camara.setFiles(FOTO)
  await expect(page.getByRole('button', { name: '3. Terminé' })).toBeVisible({ timeout: 30_000 })
  await foto(page, 'm05-ot-lista-para-terminar')

  // 6. Avisar al jefe: un solo botón, tres opciones grandes.
  await page.getByRole('button', { name: 'Avisar al jefe' }).click()
  await expect(page.getByRole('button', { name: /Foto o nota/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Pedir repuesto/ }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /Problema/ })).toBeVisible()
  await foto(page, 'm06-avisar-al-jefe')
  await page.getByRole('button', { name: /Problema/ }).click()
  await expect(page.getByPlaceholder(/Escribe la nota/)).toHaveValue('Problema: ')

  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Cuenta compartida: «Cambiar» vuelve a «¿Quién eres?» y sin trabajo dice que el jefe no ha asignado', async ({ page, conSesion, fake, erroresJs }) => {
  preparar(fake)
  fake.tablas.v_taller_mecanico_ots = [ot(OT_SERGIO, 'OT-202612-00902', 'KXLP-12', 'Sergio Rojas')]
  await conSesion()
  await page.goto('/m/taller/')
  await page.getByRole('button', { name: /Joel Coo/ }).click()
  await expect(page.getByText('Tu jefe todavía no te asigna trabajo para hoy')).toBeVisible()
  await expect(page.getByText(/Libéralas/)).toHaveCount(0)
  await expect(page.getByText('KXLP-12')).toHaveCount(0)
  await foto(page, 'm07-sin-trabajo')
  await page.getByRole('button', { name: 'Cambiar' }).click()
  await expect(page.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible()
  await page.getByRole('button', { name: /Sergio Rojas/ }).click()
  await expect(page.getByText('KXLP-12').first()).toBeVisible()
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
