// [MIG745] Puntos de retención de Calidad, recorridos como el mecánico y como
// Felipe (Calidad) en el teléfono. La OT no se finaliza sin la firma de Calidad.
import { test, expect, sinPantallaDeError, prepararSinSenal } from './fixtures'
import type { Page } from '@playwright/test'
import { FOTO } from './datos-franke'

const OT_ID = 'o0000000-0000-4000-8000-000000000745'
const PR1 = 'p0000000-0000-4000-8000-000000000001'
const PR2 = 'p0000000-0000-4000-8000-000000000002'
const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })
const CAPT = process.env.E2E_CAPTURAS // carpeta para mirar las pantallas (opcional)
const foto = async (page: Page, nombre: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${nombre}.png`, fullPage: true }) }

const punto = (id: string, extra: Record<string, unknown>) => ({
  id, ot_id: OT_ID, ot_folio: 'OT-202610-00020', ot_estado: 'en_ejecucion', activo_id: 'a1', patente: 'HHWB-44',
  plantilla_codigo: 'TORQUE_RUEDAS', nombre: 'Torque de ruedas', criterio: 'Apriete según fabricante, verificado con torquímetro',
  requiere_valor: true, unidad: 'Nm', requiere_foto: true, origen: 'auto', estado: 'pendiente', nc_ids: [], n_nc: 1,
  solicitado_at: null, solicitado_por: null, valor: null, foto_url: null, nota: null, firmado_at: null, firmado_por: null,
  firmado_suplente: false, rechazos: 0, created_at: new Date().toISOString(), ...extra,
})

function prepararOT(fake: import('./fake-supabase').FakeSupabase) {
  fake.tablas.v_taller_mecanico_ots = [{
    ot_id: OT_ID, ot_folio: 'OT-202610-00020', ot_tipo: 'correctivo', ot_estado: 'en_ejecucion', ot_prioridad: 'normal',
    preparacion_ok_at: new Date().toISOString(), fecha_programada: hoy(), activo_id: 'a1', activo_codigo: 'HHWB-44', activo_nombre: 'Mack',
    activo_patente: 'HHWB-44', cuadrilla: null, responsable_id: null, responsable: 'Mecánico Taller', asignada_a_mi: true,
    checklist_total: 0, checklist_completados: 0, tiempo_estimado_total_min: 60, horas_planificadas: null,
    fecha_entrega_plan: null, fecha_grupo: hoy(), relojes: [],
  }]
  fake.tablas.v_calidad_puntos_retencion = [
    punto(PR1, {}),
    punto(PR2, { plantilla_codigo: 'FRENOS', nombre: 'Frenos', criterio: 'Espesor de balatas y regulación', unidad: 'mm',
      estado: 'rechazado', nota: 'Falta regular el lado izquierdo', firmado_por: 'Felipe López', rechazos: 1 }),
  ]
  fake.rpcs.rpc_pr_solicitar = (a, db) => {
    const p = db.tablas.v_calidad_puntos_retencion.find((r) => r.id === a.p_id)!
    Object.assign(p, { estado: 'solicitado', solicitado_por: 'Mecánico Taller', solicitado_at: new Date().toISOString() })
    return { success: true }
  }
  fake.rpcs.rpc_taller_finalizar_mecanico = (_a, db) => {
    const abiertos = db.tablas.v_calidad_puntos_retencion.filter((r) => r.estado !== 'aceptado')
    if (abiertos.length) throw new Error(`PUNTO DE RETENCIÓN: la OT OT-202610-00020 no se puede finalizar sin la firma de Calidad en: ${abiertos.map((r) => r.nombre).join(', ')}`)
    return { success: true }
  }
}


test('Mecánico con señal: ve los puntos, pide inspección y no puede finalizar hasta que Calidad firme', async ({ page, conSesion, fake, erroresJs }) => {
  fake.comoPerfil({ rol: 'operador_taller', nombre_completo: 'Mecánico Taller' }, null)
  prepararOT(fake)
  await conSesion()
  await page.goto(`/m/taller/ot/${OT_ID}/`)
  await expect(page.getByText(/Firma de Calidad · 2 por firmar/)).toBeVisible()
  await expect(page.getByText(/Calidad rechazó: Falta regular el lado izquierdo/)).toBeVisible()
  // El aviso está junto a Finalizar, antes de firmar nada.
  await expect(page.getByText(/Falta la firma de Calidad: /)).toBeVisible()
  await foto(page, '01-mecanico-ot-con-puntos')

  await page.getByRole('button', { name: /Terminé: pedir inspección a Calidad/ }).click()
  await expect(page.getByText('Esperando a Calidad')).toBeVisible()
  expect(fake.rpcLlamadas('rpc_pr_solicitar')).toHaveLength(1)
  await foto(page, '02-mecanico-pidio-inspeccion')

  // Finalizar no abre el modal de firma: lo lleva a los puntos.
  await page.getByRole('button', { name: 'Finalizar', exact: true }).click()
  await expect(page.getByText('Finalizar OT')).toHaveCount(0)
  await expect(page.getByText(/Falta la firma de Calidad: /)).toBeVisible()
  expect(fake.rpcLlamadas('rpc_taller_finalizar_mecanico')).toHaveLength(0)
  await foto(page, '03-mecanico-intenta-finalizar')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Mecánico sin señal: igual ve los puntos de retención de la OT', async ({ page, modoAvion, conSesion, fake }) => {
  test.slow()
  fake.comoPerfil({ rol: 'operador_taller', nombre_completo: 'Mecánico Taller' }, null)
  prepararOT(fake)
  await conSesion()
  await prepararSinSenal(page, '/m/taller/')
  await page.getByText('OT-202610-00020').first().click()
  await expect(page.getByText(/Firma de Calidad/).first()).toBeVisible()
  await modoAvion(true)
  await page.reload()
  await foto(page, '04-mecanico-sin-senal')
  await expect(page.getByText(/Firma de Calidad · 2 por firmar/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Sin señal: pídela al volver la señal/ }).first()).toBeDisabled()
  // Finalizar sin señal tampoco queda en cola: avisa en el acto.
  await page.getByRole('button', { name: 'Finalizar', exact: true }).click()
  await expect(page.getByText('Finalizar OT')).toHaveCount(0)
})

test('Felipe en el teléfono: acepta el torque con valor con coma y foto', async ({ page, conSesion, fake, erroresJs }) => {
  fake.comoPerfil({ rol: 'auditor_calidad', nombre_completo: 'Felipe López' }, null)
  prepararOT(fake)
  fake.tablas.v_calidad_puntos_retencion[0].estado = 'solicitado'
  fake.rpcs.rpc_pr_resolver = (a, db) => {
    const p = db.tablas.v_calidad_puntos_retencion.find((r) => r.id === a.p_id)!
    Object.assign(p, { estado: a.p_aceptado ? 'aceptado' : 'rechazado', valor: a.p_valor, foto_url: a.p_foto_url, firmado_por: 'Felipe López', firmado_at: new Date().toISOString() })
    return { success: true }
  }
  await conSesion()
  await page.goto('/dashboard/mantenimiento/auditoria-calidad/?tab=retencion')
  await expect(page.getByText('Torque de ruedas').first()).toBeVisible({ timeout: 30_000 })
  await foto(page, '05-felipe-pestana')
  await page.getByRole('button', { name: 'Firmar como Calidad' }).first().click()
  await page.getByLabel(/Valor medido/).fill('450,5')
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles(FOTO)
  await expect(page.getByRole('button', { name: /Cambiar foto/ })).toBeVisible()
  await foto(page, '06-felipe-firmando')
  await page.getByRole('button', { name: 'Aceptar', exact: true }).click()
  await expect.poll(() => fake.rpcLlamadas('rpc_pr_resolver').length).toBe(1)
  const args = fake.rpcLlamadas('rpc_pr_resolver')[0].cuerpo as Record<string, unknown>
  expect(args.p_valor).toBe(450.5)
  expect(String(args.p_foto_url)).toContain('puntos-retencion/')
  await foto(page, '07-felipe-acepto')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
