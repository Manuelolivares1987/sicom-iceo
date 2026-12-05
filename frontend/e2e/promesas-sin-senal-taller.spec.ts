// [05-12-2026] VERIFICACIÓN INDEPENDIENTE de lo prometido a Manuel sobre el
// TALLER del panel /dashboard sin señal (Ola 1, PR #595). Una prueba (o un paso
// con nombre) por promesa; el código de la promesa va en el título.
// Ya cubiertas por offline-taller.spec.ts (no se repiten): B1 Hoy en el taller,
// B4 detalle de OT, B8 OT nunca abierta (precarga), B9 nota, B12 «Cerrar OT».
import { test, expect, sinPantallaDeError, prepararSinSenal } from './fixtures'
import { FOTO } from './datos-franke'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'
import {
  OT, OT2, prepararJefeTaller, paginaGuardada, consultaGuardada, abrirConSenalYsw,
} from './panel-sin-senal'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const HOY = new Date().toISOString().slice(0, 10)
const TEXTO_ABRA = 'Abra esta pantalla una vez con señal'

/** Gantt, plan semanal y no conformidades con un camión cada uno. */
function prepararPantallasTaller(fake: FakeSupabase) {
  prepararJefeTaller(fake)
  fake.rpcs.rpc_taller_gantt = () => ({
    hoy: HOY, desde: HOY, hasta: HOY, operacion: 'coquimbo', sin_agendar: [],
    camiones: [{ activo_id: 'a-GANT-77', patente: 'GANT-77', estado_codigo: 'M', dias: 2, en_taller: true, papeles: [], barras: [] }],
  })
  fake.tablas.taller_actividad_tipos = []
  fake.tablas.v_nc_recepcion = [{
    id: 'nc-1', activo_id: 'a-NCPT-55', patente: 'NCPT-55', codigo: 'NCPT-55', equipo: 'Camión NCPT-55',
    descripcion: 'Fuga de aceite en el cárter', severidad: 'alta', origen: 'recepcion', estado_planificacion: 'registrada',
    grupo_trabajo: null, horas_estimadas: null, tiempo_estimado_dias: null, informe_recepcion_id: null, plan_ot_id: null,
    resuelto: false, n_materiales: 0, created_at: new Date().toISOString(), ot_id: null, foto_url: null,
    checklist_item_ref: null, n_recursos_operador: 0, observacion_item: null, ot_folio: null,
    registrada_por_nombre: 'Rodrigo Cortés', recobro: null, recobro_fuente: 'sin_definir', recobro_nota: null,
    n_notas_operador: 0, recobro_informe_id: null, recobro_informe_folio: null, recobro_informe_estado: null,
    costo_materiales_estimado: 0, archivado_at: null, archivado_motivo: null, os_id: null, os_folio: null,
  }]
  prepararPlan(fake)
}

const PLAN = 'plan-sem-1'
const DIA1 = { id: 'dia-1', fecha: '2026-12-07' }
const DIA2 = { id: 'dia-2', fecha: '2026-12-08' }

function prepararPlan(fake: FakeSupabase) {
  fake.rpcs.rpc_taller_get_or_create_plan_semanal = () => ({
    success: true, plan_semanal_id: PLAN, fecha_inicio: DIA1.fecha, fecha_fin: '2026-12-13', creado_nuevo: false,
  })
  fake.tablas.taller_planes_semanales = [{ id: PLAN, fecha_inicio: DIA1.fecha, fecha_fin: '2026-12-13', estado: 'borrador', confirmado_at: null, observaciones: null }]
  fake.tablas.taller_plan_semanal_dias = [DIA1, DIA2].map((d, i) => ({
    id: d.id, plan_semanal_id: PLAN, fecha: d.fecha, nombre_dia: i === 0 ? 'Lunes' : 'Martes', orden: i + 1, estado: 'abierto',
  }))
  fake.tablas.v_taller_plan_semanal_ots_full = [{
    plan_ot_id: 'pot-1', plan_semanal_id: PLAN, plan_dia_id: DIA1.id, dia_fecha: DIA1.fecha, dia_nombre: 'Lunes', dia_orden: 1,
    fecha_inicio_semana: DIA1.fecha, fecha_fin_semana: '2026-12-13', plan_estado: 'borrador',
    ot_id: OT, ot_folio: 'OT-202612-00031', ot_tipo: 'correctivo', ot_estado: 'asignada', ot_prioridad: 'normal',
    preparacion_ok_at: new Date().toISOString(), ot_fecha_programada: DIA1.fecha, plan_mantenimiento_id: null, pm_nombre: null,
    pm_proxima_fecha: null, activo_id: 'a-PLAN-12', activo_codigo: 'PLAN-12', activo_nombre: 'Camión PLAN-12', activo_patente: 'PLAN-12',
    activo_tipo: 'camion', faena_id: 'f1', faena_nombre: 'Coquimbo', contrato_id: null, contrato_codigo: null, contrato_cliente: null,
    responsable_id: null, responsable: 'Yeran Sanhueza', cuadrilla: null, horas_planificadas: 4, avance_objetivo_pct: 100,
    secuencia_jornada: 1, jornada_estado: 'planificada', observaciones: null, checklist_total: 0, checklist_completados: 0,
    tiempo_estimado_total_min: null, ejecucion_activa_id: null, ejecucion_activa_estado: null, relojes: [],
    ultima_ejecucion_avance: null, categoria: null, es_tarea_libre: false, titulo: null, tarea_descripcion: null,
    equipo_externo: null, operacion: null, tecnico_id: null, tecnico_nombre: null, tecnico_especialidad: null,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }]
  fake.rpcs.rpc_taller_mover_jornada = () => ({ success: true })
}

/** El primer elemento VISIBLE con ese texto (en el teléfono la tabla de escritorio está oculta). */
const visible = (page: Page, t: string) => page.locator(`text=${t} >> visible=true`).first()

async function hoyListo(page: Page) {
  await expect(page.getByText(/Hoy hay 27 cosas esperando por usted/)).toBeVisible({ timeout: 30_000 })
}

test('B2-B7 Taller sin señal: se VEN Mis OTs, listado de OT, detalle (/ver/?id=), plan semanal, Gantt y Problemas y repuestos', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararPantallasTaller(fake)
  await conSesion()
  await abrirConSenalYsw(page, '/dashboard/mantenimiento/hoy/', () => hoyListo(page))

  // Con señal, una vez cada pantalla (como el jefe en su día normal).
  const pantallas: Array<{ ruta: string; listo: () => Promise<void>; clave?: string }> = [
    { ruta: '/dashboard/mis-ots/', listo: () => expect(visible(page, 'OT-202612-00031')).toBeVisible({ timeout: 30_000 }), clave: '["ordenes-trabajo",{"responsable_id"' },
    { ruta: '/dashboard/ordenes-trabajo/', listo: () => expect(visible(page, 'OT-202612-00032')).toBeVisible({ timeout: 30_000 }), clave: '["ordenes-trabajo",{}]' },
    { ruta: `/dashboard/ordenes-trabajo/ver/?id=${OT2}`, listo: () => expect(visible(page, 'OT-202612-00032')).toBeVisible({ timeout: 30_000 }), clave: JSON.stringify(['orden-trabajo', OT2]) },
    { ruta: '/dashboard/mantenimiento/plan-semanal-taller/', listo: () => expect(visible(page, 'PLAN-12')).toBeVisible({ timeout: 30_000 }) },
    { ruta: '/dashboard/mantenimiento/gantt-taller/', listo: () => expect(visible(page, 'GANT-77')).toBeVisible({ timeout: 30_000 }), clave: '["gantt-taller"' },
    { ruta: '/dashboard/mantenimiento/no-conformidades/', listo: () => expect(visible(page, 'NCPT-55')).toBeVisible({ timeout: 30_000 }), clave: '["nc-recepcion"' },
  ]
  for (const p of pantallas) {
    await test.step(`con señal: ${p.ruta}`, async () => {
      await page.goto(p.ruta)
      await p.listo()
      await paginaGuardada(page, p.ruta.split('?')[0])
      if (p.clave) await consultaGuardada(page, p.clave)
    })
  }

  await modoAvion(true)
  const sinSenal: Array<{ nombre: string; ruta: string; listo: () => Promise<void>; conAviso: boolean }> = [
    { nombre: 'B2 Mis OTs', ruta: '/dashboard/mis-ots/', listo: pantallas[0].listo, conAviso: true },
    { nombre: 'B3 listado de OT', ruta: '/dashboard/ordenes-trabajo/', listo: pantallas[1].listo, conAviso: true },
    { nombre: 'B4 detalle de OT (/ver/?id=)', ruta: pantallas[2].ruta, listo: pantallas[2].listo, conAviso: true },
    { nombre: 'B5 plan semanal', ruta: pantallas[3].ruta, listo: pantallas[3].listo, conAviso: false },
    { nombre: 'B6 Gantt', ruta: pantallas[4].ruta, listo: pantallas[4].listo, conAviso: true },
    { nombre: 'B7 Problemas y repuestos (no conformidades)', ruta: pantallas[5].ruta, listo: pantallas[5].listo, conAviso: true },
  ]
  for (const p of sinSenal) {
    await test.step(`${p.nombre}: se ve sin señal`, async () => {
      await page.goto(p.ruta)
      await p.listo()
      await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/)
      if (p.conAviso) await expect(page.getByText(/Sin señal · datos de hace/).first()).toBeVisible()
      await expect(page.getByText(TEXTO_ABRA)).toHaveCount(0)
      await sinPantallaDeError(page)
    })
  }
  expect(erroresJs).toEqual([])
})

test('B10 B11 B12 + A3: sin señal se pide repuesto y se anota horómetro (suben UNA vez con client_uuid); lo que exige señal queda bloqueado; lo no aceptado se ve en Pendientes y se descarta', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  test.slow()
  prepararJefeTaller(fake)
  // La OT2 está en ejecución: tiene «Pausar»/«Finalizar» (firma) en la barra.
  fake.tablas.ordenes_trabajo[1] = { ...fake.tablas.ordenes_trabajo[1], ejecutada_por_externo: true, proveedor_externo: 'Taller Externo SpA', externo_autorizado_at: null }
  // Administrador: aprueba repuestos y autoriza el trabajo externo.
  fake.comoPerfil({ rol: 'administrador' })
  // Un pedido de repuesto esperando aprobación (sale en «Hoy en el taller»).
  fake.tablas.v_ot_recursos_seguimiento = [{
    id: 'rec-1', ot_id: OT2, estado: 'solicitado', cantidad: 2, descripcion: 'Filtro de petróleo', unidad: 'un',
    es_insumo_taller: false, dias_desde_solicitud: 1, producto_id: null, producto_nombre: null, producto_codigo: null,
    activo_patente: 'KVDK-21', activo_nombre: 'Camión KVDK-21', ot_folio: 'OT-202612-00032', solicitado_nombre: 'Yeran',
    created_at: new Date().toISOString(), fotos: null, comentario: null, por_comprar: false,
  }]
  fake.tablas.v_taller_ot_checklist_v3 = [{
    instance_item_id: 'it-1', instance_id: 'ins-1', ot_id: OT2, instance_estado: 'en_ejecucion', bloque: 'Motor', bloque_orden: 1,
    orden: 1, codigo: 'M-01', descripcion: 'Revisar correa del alternador', tiempo_min: 10, tiempo_editado: false, requiere_foto: false,
    obligatorio: true, critico: false, categoria_calidad: null, resultado: null, observacion: null, foto_url: null, foto_urls: null,
    excluido: false, es_custom: false, mediciones: null, tipo_respuesta: 'ok_no_ok', valor_numerico: null,
  }]
  fake.rpcs.rpc_ot_recurso_solicitar = (b) => ({ success: true, recurso_id: `r-${String(b.p_client_uuid)}` })
  let medidorRechaza = false
  fake.rpcs.rpc_taller_registrar_medidores = () => (medidorRechaza
    ? { requiere_confirmacion: true, motivo: 'el horómetro 100 es menor que el último registrado (12.500 h)' }
    : { ok: true })

  await conSesion()
  await abrirConSenalYsw(page, '/dashboard/mantenimiento/hoy/', () => hoyListo(page))
  await page.getByText('Aprobar aquí').click()
  await expect(page.getByRole('button', { name: /^Aprobar$/ })).toBeEnabled({ timeout: 30_000 })
  await consultaGuardada(page, '["recursos-por-aprobar"]')
  const detalle = `/dashboard/ordenes-trabajo/ver/?id=${OT2}`
  await page.goto(detalle)
  await expect(visible(page, 'OT-202612-00032')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Autorizar el trabajo externo' })).toBeVisible()
  await paginaGuardada(page, '/dashboard/ordenes-trabajo/ver/')
  await consultaGuardada(page, JSON.stringify(['orden-trabajo', OT2]))
  await consultaGuardada(page, JSON.stringify(['checklist-v3', OT2]))

  await modoAvion(true)

  await test.step('B12 Exigen señal: Aprobar repuesto (emite vale) deshabilitado con «Necesita señal»', async () => {
    await page.goto('/dashboard/mantenimiento/hoy/')
    await hoyListo(page)
    await page.getByText('Aprobar aquí').click()
    const aprobar = page.getByRole('button', { name: /Aprobar/ }).first()
    await expect(aprobar).toBeDisabled()
    await expect(aprobar).toContainText('Necesita señal')
    await expect(page.getByRole('button', { name: /Rechazar/ }).first()).toBeDisabled()
  })

  await page.goto(detalle)
  await expect(visible(page, 'OT-202612-00032')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/)

  await test.step('B12 Exigen señal: Pausar / Finalizar (con firma) deshabilitados con «Necesita señal»', async () => {
    for (const nombre of [/Pausar/, /Finalizar OK/, /Finalizar con Obs/]) {
      const b = page.getByRole('button', { name: nombre }).first()
      await expect(b).toBeDisabled()
      await expect(b).toContainText('Necesita señal')
    }
  })
  await test.step('B12 Exigen señal: marcar el checklist (solo lectura con «Necesita señal»)', async () => {
    await expect(page.getByText('Revisar correa del alternador').first()).toBeVisible()
    await expect(page.getByText(/Necesita señal: sin señal el checklist se puede mirar/)).toBeVisible()
  })
  await test.step('B12 Exigen señal: autorizar trabajo externo no se ofrece sin señal', async () => {
    await expect(page.getByRole('button', { name: 'Autorizar el trabajo externo' })).toHaveCount(0)
  })
  await test.step('B12 Exigen señal: pestañas Costos y Recobro no muestran nada sin señal', async () => {
    await page.locator('#tabs-ot button').nth(3).click() // Costos
    await expect(page.getByText(/Necesita señal: los costos y el recobro se ven con señal/)).toBeVisible()
    await expect(page.getByText('Costos de Mano de Obra')).toHaveCount(0)
    await page.locator('#tabs-ot button').nth(4).click() // Recobro
    await expect(page.getByText(/Necesita señal: los costos y el recobro se ven con señal/)).toBeVisible()
  })

  await test.step('B10 Pedir repuesto sin señal → queda pendiente', async () => {
    await page.getByRole('button', { name: 'Pedir repuesto' }).click()
    await page.getByLabel('Repuesto').fill('Filtro de aire primario')
    await page.getByLabel('Cantidad').fill('2')
    await page.getByLabel('Unidad').fill('un')
    await page.getByRole('button', { name: 'Pedir', exact: true }).click()
    await expect(page.getByText(/Pedido de repuesto \(queda por aprobar\): sin señal, quedó pendiente/)).toBeVisible()
  })
  await test.step('B11 Anotar horómetro/km sin señal → queda pendiente', async () => {
    await page.getByRole('button', { name: 'Anotar horómetro / km' }).click()
    await page.getByLabel('Horómetro (h)').fill('12.640')
    await page.getByLabel('Kilometraje (km)').fill('210500')
    await page.getByRole('button', { name: 'Anotar', exact: true }).click()
    await expect(page.getByText(/Medidores: sin señal, quedó pendiente/)).toBeVisible()
  })
  await expect(page.getByTestId('estado-conexion')).toContainText(/2 pendientes/, { timeout: 15_000 })
  expect(fake.rpcLlamadas('rpc_ot_recurso_solicitar')).toHaveLength(0)
  expect(fake.rpcLlamadas('rpc_taller_registrar_medidores')).toHaveLength(0)

  await test.step('A3 Pendientes sin señal: muestra lo guardado con Reintentar (necesita señal) y Descartar', async () => {
    await page.getByRole('link', { name: 'Ver pendientes' }).click()
    await page.waitForURL(/\/dashboard\/pendientes\/$/)
    await expect(page.getByText('2 por subir')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/Repuesto para OT-202612-00032: 2 un Filtro de aire primario/)).toBeVisible()
    await expect(page.getByText(/Medidores de OT-202612-00032: 12640 h · 210500 km/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Descartar' }).first()).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Reintentar' }).first()).toBeDisabled()
  })

  await test.step('B10 + B11 Vuelve la señal: suben solas, UNA vez cada una, con client_uuid', async () => {
    await modoAvion(false)
    await expect.poll(() => fake.rpcLlamadas('rpc_ot_recurso_solicitar').length, { timeout: 150_000 }).toBe(1)
    await expect.poll(() => fake.rpcLlamadas('rpc_taller_registrar_medidores').length, { timeout: 60_000 }).toBe(1)
    const rep = fake.rpcLlamadas('rpc_ot_recurso_solicitar')[0].cuerpo as Record<string, unknown>
    expect(rep.p_ot_id).toBe(OT2)
    expect(rep.p_descripcion).toBe('Filtro de aire primario')
    expect(rep.p_cantidad).toBe(2)
    expect(String(rep.p_client_uuid)).toMatch(UUID)
    const med = fake.rpcLlamadas('rpc_taller_registrar_medidores')[0].cuerpo as Record<string, unknown>
    expect(med.p_ot_id).toBe(OT2)
    expect(med.p_horometro).toBe(12640)
    expect(med.p_kilometraje).toBe(210500)
    await expect(page.getByText('Todo subido')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(3000)
    expect(fake.rpcLlamadas('rpc_ot_recurso_solicitar')).toHaveLength(1)
    expect(fake.rpcLlamadas('rpc_taller_registrar_medidores')).toHaveLength(1)
  })

  await test.step('B11 Horómetro que no calza: el servidor lo rechaza y queda «no aceptado» en Pendientes; A3 Reintentar y Descartar', async () => {
    medidorRechaza = true
    await page.goto(detalle)
    await expect(visible(page, 'OT-202612-00032')).toBeVisible({ timeout: 30_000 })
    await modoAvion(true)
    await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/, { timeout: 30_000 })
    await page.getByRole('button', { name: 'Anotar horómetro / km' }).click()
    await page.getByLabel('Horómetro (h)').fill('100')
    await page.getByRole('button', { name: 'Anotar', exact: true }).click()
    await expect(page.getByText(/Medidores: sin señal, quedó pendiente/)).toBeVisible()
    await modoAvion(false)
    await expect.poll(() => fake.rpcLlamadas('rpc_taller_registrar_medidores').length, { timeout: 150_000 }).toBe(2)
    await expect(page.getByTestId('estado-conexion')).toContainText(/1 no aceptado/, { timeout: 30_000 })
    await page.getByRole('link', { name: 'Ver pendientes' }).click()
    await page.waitForURL(/\/dashboard\/pendientes\/$/)
    await expect(page.getByText('No aceptado por el sistema (1)')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/No se aceptó: .*menor que el último registrado/)).toBeVisible()
    // Reintentar (con señal) lo vuelve a mandar: el servidor lo vuelve a rechazar.
    await page.getByRole('button', { name: 'Reintentar' }).click()
    await expect.poll(() => fake.rpcLlamadas('rpc_taller_registrar_medidores').length, { timeout: 30_000 }).toBe(3)
    await expect(page.getByText('No aceptado por el sistema (1)')).toBeVisible({ timeout: 30_000 })
    // Descartar pide confirmación y lo saca del equipo.
    await page.getByRole('button', { name: 'Descartar' }).click()
    await page.getByRole('button', { name: 'Sí, borrar del equipo' }).click()
    await expect(page.getByText('No aceptado por el sistema (1)')).toHaveCount(0)
    await expect(page.getByText('Todo subido')).toBeVisible()
    await expect(page.getByTestId('estado-conexion')).toHaveCount(0)
  })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test.describe('plan semanal en el PC del jefe', () => {
  test.use({ viewport: { width: 1400, height: 900 }, isMobile: false, hasTouch: false })

  test('B13 Plan semanal: mover una tarea sin señal se guarda y sube después', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
    test.slow()
    prepararJefeTaller(fake)
    prepararPlan(fake)
    await conSesion()
    const ruta = '/dashboard/mantenimiento/plan-semanal-taller/'
    const tarjeta = () => visible(page, 'PLAN-12')
    await abrirConSenalYsw(page, ruta, () => expect(tarjeta()).toBeVisible({ timeout: 30_000 }))
    await paginaGuardada(page, ruta)

    await modoAvion(true)
    await page.reload()
    await expect(tarjeta()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('estado-conexion')).toContainText(/Sin señal/)

    // Arrastrar la tarjeta del lunes 07 al martes 08.
    const col = (dia: RegExp) => page.locator('div.snap-start').filter({ hasText: dia }).first()
    await expect(col(/lunes/).getByText('PLAN-12')).toBeVisible()
    const origen = await col(/lunes/).getByText('PLAN-12').first().boundingBox()
    const destino = await col(/martes/).boundingBox()
    expect(origen && destino).toBeTruthy()
    await page.mouse.move(origen!.x + origen!.width / 2, origen!.y + origen!.height / 2)
    await page.mouse.down()
    await page.mouse.move(origen!.x + origen!.width / 2 + 15, origen!.y + origen!.height / 2, { steps: 5 })
    await page.mouse.move(destino!.x + destino!.width / 2, destino!.y + 80, { steps: 15 })
    await page.mouse.up()

    await expect(page.getByText('Jornada movida')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/1 cambio por sincronizar/)).toBeVisible({ timeout: 15_000 })
    // Se ve ya movida: en el martes y no en el lunes.
    await expect(col(/martes/).getByText('PLAN-12')).toBeVisible()
    await expect(col(/lunes/).getByText('PLAN-12')).toHaveCount(0)
    expect(fake.rpcLlamadas('rpc_taller_mover_jornada')).toHaveLength(0)

    // Vuelve la señal: sube sola, una vez, con el día de destino.
    await modoAvion(false)
    await expect.poll(() => fake.rpcLlamadas('rpc_taller_mover_jornada').length, { timeout: 60_000 }).toBe(1)
    const c = fake.rpcLlamadas('rpc_taller_mover_jornada')[0].cuerpo as Record<string, unknown>
    expect(c.p_plan_ot_id).toBe('pot-1')
    expect(c.p_fecha_destino).toBe(DIA2.fecha)
    await page.waitForTimeout(3000)
    expect(fake.rpcLlamadas('rpc_taller_mover_jornada')).toHaveLength(1)
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })
})

// C: lo de terreno ya está cubierto por otras specs (ver matriz del PR), salvo el
// NO OK con foto en la app del mecánico /m/taller (flujos.spec cubre el de Franke).
test('C Mecánico /m/taller: tarea marcada «Mal» (NO OK) con foto obligatoria sin señal, sube una vez con su foto', async ({ page, modoAvion, conSesion, fake, erroresJs }) => {
  test.slow()
  const OTM = 'o0000000-0000-4000-8000-000000000071'
  const ITEM = 'i0000000-0000-4000-8000-000000000071'
  const INST = 'n0000000-0000-4000-8000-000000000071'
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })
  fake.comoPerfil({ rol: 'operador_taller', nombre_completo: 'Mecánico Taller' }, null)
  fake.tablas.v_taller_mecanico_ots = [{
    ot_id: OTM, ot_folio: 'OT-2026-0771', ot_tipo: 'correctivo', ot_estado: 'en_ejecucion', ot_prioridad: 'normal',
    preparacion_ok_at: new Date().toISOString(), fecha_programada: hoy, activo_id: 'a1', activo_codigo: 'HHWB-44', activo_nombre: 'Mack',
    activo_patente: 'HHWB-44', cuadrilla: null, responsable_id: null, responsable: 'Mecánico Taller', asignada_a_mi: true,
    checklist_total: 1, checklist_completados: 0, tiempo_estimado_total_min: 60, horas_planificadas: null,
    fecha_entrega_plan: null, fecha_grupo: hoy, relojes: [],
  }]
  fake.tablas.v_taller_ot_checklist_v3 = [{
    instance_item_id: ITEM, instance_id: INST, ot_id: OTM, instance_estado: 'en_progreso', bloque: 'b01_frenos', bloque_orden: 1, orden: 1,
    codigo: null, descripcion: 'Revisar balatas del eje trasero', tiempo_min: 30, tiempo_editado: false, requiere_foto: false,
    obligatorio: true, critico: false, categoria_calidad: null, resultado: null, observacion: null, foto_url: null, foto_urls: null,
    excluido: false, es_custom: false, mediciones: null, tipo_respuesta: 'ok_no_ok', valor_numerico: null, observado: false,
  }]
  fake.tablas.checklist_v2_instance_item = [{ id: ITEM, instance_id: INST, resultado: null, foto_url: null, foto_urls: [] }]
  // Medidores ya anotados: el checklist no está bloqueado.
  fake.tablas.checklist_v2_instance = [{ id: INST, ot_id: OTM, horometro: 4321, kilometraje: null, cuenta_litros: null,
    medidores_por: 'u-1', activo_id: 'a1', activos: { tipo: 'grua', tipo_equipamiento: null } }]
  fake.rpcs.rpc_taller_reanudar_ejecucion_ot = () => ({ sin_ejecucion: true })
  fake.rpcs.rpc_taller_iniciar_ejecucion_ot = () => ({ success: true })
  const fotosSubidas = () => (fake.tablas.__storage ?? []).map((f) => String(f.path)).filter((p) => p.includes(`checklist-v2/${INST}/${ITEM}`))
  await conSesion()
  await prepararSinSenal(page, '/m/taller/')
  await page.getByText('OT-2026-0771').first().click()
  await expect(page.getByText('Revisar balatas del eje trasero')).toBeVisible()

  await modoAvion(true)
  await page.getByRole('button', { name: 'Mal', exact: true }).first().click()
  await expect(page.getByRole('button', { name: /Sacar foto \(obligatoria\)/ })).toBeVisible()
  await page.locator('input[type="file"][multiple]').last().setInputFiles(FOTO)
  await expect(page.getByText(/todavía en este teléfono/)).toBeVisible()
  expect(fotosSubidas()).toHaveLength(0)
  expect(fake.tablas.checklist_v2_instance_item[0].resultado).toBeNull()

  await modoAvion(false)
  await expect.poll(() => fake.tablas.checklist_v2_instance_item[0].resultado, { timeout: 90_000 }).toBe('no_ok')
  await expect.poll(() => ((fake.tablas.checklist_v2_instance_item[0].foto_urls as string[] | null) ?? []).length, { timeout: 60_000 }).toBe(1)
  await page.waitForTimeout(3000)
  expect(fotosSubidas()).toHaveLength(1)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
