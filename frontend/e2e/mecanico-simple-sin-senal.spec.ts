// [05-12-2026] El teléfono del mecánico SIN SEÑAL, de punta a punta: cuenta
// compartida → su nombre → su trabajo → horas del camión → «Mal» con foto →
// «Avisar al jefe» → firma y «3. Terminé» → «Terminada · por subir». Al volver
// la señal cada cosa llega UNA vez y en orden (horas → reloj → tarea → foto →
// nota → firma → cierre), a nombre del mecánico elegido.
import { test, expect, prepararSinSenal, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'
import { FOTO } from './datos-franke'

const OT_JOEL = 'o0000000-0000-4000-8000-000000000911'
const OT_SERGIO = 'o0000000-0000-4000-8000-000000000912'
const ITEM = 'i0000000-0000-4000-8000-000000000911'
const INST = 'n0000000-0000-4000-8000-000000000911'
const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })

const ot = (id: string, folio: string, patente: string, cuadrilla: string) => ({
  ot_id: id, ot_folio: folio, ot_tipo: 'correctivo', ot_estado: 'asignada', ot_prioridad: 'normal',
  preparacion_ok_at: new Date().toISOString(), fecha_programada: hoy(), activo_id: `a-${patente}`, activo_codigo: patente,
  activo_nombre: 'Mack Granite', activo_patente: patente, cuadrilla, responsable_id: null, responsable: null,
  asignada_a_mi: false, checklist_total: 1, checklist_completados: 0, tiempo_estimado_total_min: 90,
  horas_planificadas: null, fecha_entrega_plan: null, fecha_grupo: hoy(), relojes: [],
})

function preparar(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'operador_taller', nombre_completo: 'Taller Coquimbo' }, null)
  fake.rpcs.fn_taller_mi_tecnico_id = () => null
  fake.rpcs.rpc_taller_tecnicos_activos = () => [
    { id: 't-joel', nombre: 'Joel Coo', operacion: 'Coquimbo' },
    { id: 't-sergio', nombre: 'Sergio Rojas', operacion: 'Coquimbo' },
  ]
  fake.tablas.v_taller_mecanico_ots = [
    ot(OT_JOEL, 'OT-202612-00911', 'HHWB-44', 'Joel Coo'),
    ot(OT_SERGIO, 'OT-202612-00912', 'KXLP-12', 'Sergio Rojas'),
  ]
  fake.tablas.v_calidad_puntos_retencion = []
  fake.tablas.v_ot_recursos_estado = [{
    recurso_id: 'r1', ot_id: OT_JOEL, ot_folio: 'OT-202612-00911', patente: 'HHWB-44', descripcion: 'Pastillas de freno',
    cantidad: 2, unidad: 'un', estado_simple: 'listo_retirar', vale_folio: 'VB-0042', nota_jefe: null, pedido_at: new Date().toISOString(),
  }]
  fake.tablas.evidencias_ot = []
  const tarea = {
    id: ITEM, instance_item_id: ITEM, instance_id: INST, ot_id: OT_JOEL, instance_estado: 'en_progreso', bloque: 'b01_frenos', bloque_orden: 1, orden: 1,
    codigo: 'B01.03', descripcion: 'Frenos delanteros', tiempo_min: 30, tiempo_editado: false, requiere_foto: false,
    obligatorio: false, critico: false, categoria_calidad: null, resultado: null as string | null, observacion: null, foto_url: null as string | null, foto_urls: [] as string[],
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
  fake.rpcs.rpc_ot_nota_agregar = (a, db) => {
    const ya = db.tablas.evidencias_ot.find((n) => (n.metadata as Record<string, unknown>)?.client_uuid === a.p_client_uuid)
    if (ya) return { ok: true, id: ya.id, duplicado: true }
    const id = `nota-${db.tablas.evidencias_ot.length + 1}`
    db.tablas.evidencias_ot.push({ id, ot_id: a.p_ot_id, tipo: 'nota', descripcion: a.p_texto, archivo_url: null,
      metadata: { client_uuid: a.p_client_uuid, autor: a.p_autor, fotos: a.p_fotos }, created_at: new Date().toISOString() })
    return { ok: true, id }
  }
  // Cierre: como en la base, la OT sale de la lista del mecánico.
  fake.rpcs.rpc_taller_finalizar_mecanico = (a, db) => {
    db.tablas.v_taller_mecanico_ots = db.tablas.v_taller_mecanico_ots.filter((r) => r.ot_id !== a.p_ot_id)
    return { success: true }
  }
}

/** Lo que el mecánico ESCRIBE en el servidor, en orden (las lecturas por RPC no cuentan). */
const RPC_ESCRITURA = ['rpc_taller_registrar_medidores', 'rpc_taller_reanudar_ejecucion_ot', 'rpc_taller_iniciar_ejecucion_ot',
  'rpc_ot_nota_agregar', 'rpc_taller_finalizar_mecanico', 'rpc_taller_pausar_ejecucion_ot']
const escrituras = (fake: FakeSupabase) => fake.llamadas
  .filter((l) => (l.metodo === 'POST' && l.ruta.startsWith('object/'))
    || (l.metodo === 'PATCH' && l.ruta.startsWith('checklist_v2_instance_item'))
    || RPC_ESCRITURA.some((n) => l.ruta === `rpc/${n}`))
  .map((l) => l.ruta.startsWith('object/') ? `storage:${l.ruta.includes('taller-mecanico-firmas') ? 'firma' : 'foto'}` : l.ruta.split('?')[0])

async function firmar(page: Page) {
  const lienzo = page.getByRole('dialog').locator('canvas').last()
  await lienzo.scrollIntoViewIfNeeded()
  const b = (await lienzo.boundingBox())!
  await page.mouse.move(b.x + 20, b.y + 20); await page.mouse.down()
  await page.mouse.move(b.x + 140, b.y + 50, { steps: 8 }); await page.mouse.up()
  const guardar = page.getByRole('button', { name: 'Guardar firma' })
  if (await guardar.isVisible().catch(() => false)) await guardar.last().click()
}

/** Con señal: elige su nombre, abre su OT (queda guardada) y vuelve a la portada. */
async function dejarGuardado(page: Page) {
  await prepararSinSenal(page, '/m/taller/')
  await expect(page.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /Joel Coo/ }).click()
  await expect(page.getByText('HHWB-44').first()).toBeVisible()
  await expect(page.getByText('Pastillas de freno')).toBeVisible()
  await page.getByText('Abrir', { exact: true }).click()
  await expect(page.getByText('Frenos delanteros')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: '1. Anota las horas del camión' })).toBeVisible()
  await page.getByRole('link', { name: /Tu trabajo/ }).click()
  await expect(page.getByRole('heading', { name: 'Tu trabajo de hoy' })).toBeVisible()
}

/** Sin señal, dentro de la OT: horas → «Mal» con foto → «Avisar al jefe» → firma y «Terminé». */
async function trabajarSinSenal(page: Page) {
  await page.getByText('Abrir', { exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/m/taller/ot/${OT_JOEL}`))
  await page.getByRole('button', { name: '1. Anota las horas del camión' }).click()
  await page.getByText('Horómetro (h)').locator('xpath=..').locator('input').fill('1234')
  await page.getByRole('button', { name: 'Guardar horas' }).click()
  // El reloj parte solo (en la cola) y aparecen los botones del trabajo.
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible({ timeout: 30_000 })

  const [camara] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Mal', exact: true }).click(),
  ])
  await expect(page.getByRole('button', { name: /Falta foto de: Frenos delanteros/ })).toBeVisible()
  await camara.setFiles(FOTO)
  await expect(page.getByRole('button', { name: '3. Terminé' })).toBeVisible({ timeout: 30_000 })

  await page.getByRole('button', { name: 'Avisar al jefe' }).click()
  await page.getByRole('button', { name: /Problema/ }).click()
  const nota = page.getByPlaceholder(/Escribe la nota/)
  await expect(nota).toHaveValue('Problema: ')
  await nota.fill('Problema: la balata izquierda viene cristalizada')
  await page.getByRole('button', { name: 'Enviar al jefe' }).click()
  await expect(page.getByText(/la balata izquierda viene cristalizada/)).toBeVisible()

  await page.getByRole('button', { name: '3. Terminé' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await firmar(page)
  await page.getByRole('button', { name: 'Terminar', exact: true }).click()
  await expect(page.getByText('✓ Terminada · por subir')).toBeVisible({ timeout: 30_000 })
}

test('Mecánico sin señal: su nombre y su trabajo siguen; horas, foto, nota, firma y cierre suben una vez y en orden', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  preparar(fake)
  await conSesion()
  await dejarGuardado(page)
  const antes = escrituras(fake).length

  await modoAvion(true)
  await page.reload()
  // Sigue sabiendo quién es y muestra SOLO lo suyo, con el repuesto guardado.
  await expect(page.getByRole('heading', { name: 'Tu trabajo de hoy' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Joel Coo').first()).toBeVisible()
  await expect(page.getByText('HHWB-44').first()).toBeVisible()
  await expect(page.getByText('KXLP-12')).toHaveCount(0)
  await expect(page.getByText('Pastillas de freno')).toBeVisible()

  await trabajarSinSenal(page)
  // La portada la muestra terminada y por subir; puede seguir con otra.
  await page.getByRole('link', { name: 'Volver a tu trabajo de hoy' }).click()
  await expect(page.getByText('Terminada · por subir')).toBeVisible()
  await expect(page.getByText(/esperando señal/)).toBeVisible()
  expect(escrituras(fake).length).toBe(antes)

  // Vuelve la señal: todo sube solo.
  await modoAvion(false)
  await expect.poll(() => fake.rpcLlamadas('rpc_taller_finalizar_mecanico').length, { timeout: 60_000 }).toBe(1)
  await expect(page.getByText('✓ Todo enviado')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('HHWB-44')).toHaveCount(0)

  const orden = escrituras(fake).slice(antes)
  expect(orden).toEqual([
    'rpc/rpc_taller_registrar_medidores',
    'rpc/rpc_taller_reanudar_ejecucion_ot',
    'rpc/rpc_taller_iniciar_ejecucion_ot',
    'checklist_v2_instance_item',      // «Mal»
    'storage:foto',
    'checklist_v2_instance_item',      // la foto en la tarea
    'rpc/rpc_ot_nota_agregar',
    'storage:firma',
    'rpc/rpc_taller_finalizar_mecanico',
  ])
  const cuerpo = (n: string) => fake.rpcLlamadas(n)[0].cuerpo as Record<string, unknown>
  expect(cuerpo('rpc_taller_registrar_medidores').p_horometro).toBe(1234)
  expect(cuerpo('rpc_taller_iniciar_ejecucion_ot').p_tecnico_id).toBe('t-joel')
  expect(cuerpo('rpc_ot_nota_agregar').p_client_uuid).toBeTruthy()
  expect(cuerpo('rpc_ot_nota_agregar').p_autor).toBe('Joel Coo')
  expect(String(cuerpo('rpc_ot_nota_agregar').p_texto)).toMatch(/^Problema: /)
  expect(String(cuerpo('rpc_taller_finalizar_mecanico').p_firma_tecnico_url)).toContain('taller-mecanico-firmas/')
  const item = fake.tablas.checklist_v2_instance_item[0]
  expect(item.resultado).toBe('no_ok')
  expect((item.foto_urls as string[]).length).toBe(1)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Mecánico sin señal: si el servidor rechaza el cierre (falta Calidad) queda a la vista, el jefe se entera y no se pierde la firma', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  preparar(fake)
  await conSesion()
  await dejarGuardado(page)

  await modoAvion(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Tu trabajo de hoy' })).toBeVisible({ timeout: 30_000 })
  // Mientras tanto Calidad dejó un punto de retención que el teléfono no conoce.
  fake.rpcs.rpc_taller_finalizar_mecanico = () => {
    throw new Error('PUNTO DE RETENCIÓN: la OT OT-202612-00911 no se puede finalizar sin la firma de Calidad en: Torque de ruedas')
  }
  await trabajarSinSenal(page)

  await modoAvion(false)
  await expect.poll(() => fake.rpcLlamadas('rpc_taller_finalizar_mecanico').length, { timeout: 60_000 }).toBe(1)
  // En el teléfono: el motivo en palabras simples y «Reintentar el cierre».
  await expect(page.getByText('No se pudo cerrar este trabajo')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/Falta la firma de Calidad en: Torque de ruedas/).first()).toBeVisible()
  await expect(page.getByText('Cierre del trabajo (tu firma sigue guardada)')).toBeVisible()
  // El jefe lo ve: una nota «Problema: …» en la OT, una sola vez.
  await expect.poll(() => fake.rpcLlamadas('rpc_ot_nota_agregar').length, { timeout: 30_000 }).toBe(2)
  const avisos = fake.tablas.evidencias_ot.filter((n) => /no se pudo cerrar el trabajo/.test(String(n.descripcion)))
  expect(avisos).toHaveLength(1)
  expect(String(avisos[0].descripcion)).toMatch(/^Problema: /)
  // No se reintenta solo (cerraría la OT apenas Calidad firme).
  await page.waitForTimeout(1500)
  expect(fake.rpcLlamadas('rpc_taller_finalizar_mecanico')).toHaveLength(1)

  // Calidad firma; el mecánico reintenta con la MISMA firma (no se vuelve a subir).
  fake.rpcs.rpc_taller_finalizar_mecanico = (a, db) => {
    db.tablas.v_taller_mecanico_ots = db.tablas.v_taller_mecanico_ots.filter((r) => r.ot_id !== a.p_ot_id)
    return { success: true }
  }
  await page.getByRole('button', { name: 'Reintentar el cierre' }).click()
  await expect.poll(() => fake.rpcLlamadas('rpc_taller_finalizar_mecanico').length, { timeout: 30_000 }).toBe(2)
  const firmas = (fake.tablas.__storage ?? []).filter((f) => String(f.path).includes('taller-mecanico-firmas/'))
  expect(firmas).toHaveLength(1)
  const [r1, r2] = fake.rpcLlamadas('rpc_taller_finalizar_mecanico').map((l) => (l.cuerpo as Record<string, unknown>).p_firma_tecnico_url)
  expect(r2).toBe(r1)
  await expect(page.getByText(/ya no está en tu lista/)).toBeVisible({ timeout: 30_000 })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Primer uso sin señal y sin nombres guardados: lo dice claro y no muestra el trabajo de otros', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  preparar(fake)
  // Con señal la lista de nombres no llegó: el teléfono nunca la guardó.
  fake.rpcs.rpc_taller_tecnicos_activos = () => { throw Object.assign(new Error('no disponible'), { status: 400 }) }
  await conSesion()
  await prepararSinSenal(page, '/m/taller/')
  await modoAvion(true)
  await page.reload()
  await expect(page.getByText('Sin señal: todavía no está la lista de mecánicos')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('HHWB-44')).toHaveCount(0)
  await expect(page.getByText('KXLP-12')).toHaveCount(0)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
