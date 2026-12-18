// [18-12-2026] El jefe no podía programar el RSCY-86: la OT no estaba en el plan
// y nada lo decía. Se agenda desde la misma OT y avisa lo que frena al mecánico.
import { test, expect, sinPantallaDeError } from './fixtures'

const OT = 'b7a1d6c2-0000-4000-8000-000000000786'
const TEC = 't1'

test('OT fuera del plan: el jefe la agenda desde la ficha con su mecánico', async ({ page, conSesion, fake, erroresJs }) => {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Jefe de Taller' }, null)
  fake.tablas.ordenes_trabajo = [{
    id: OT, folio: 'OT-202612-00019', estado: 'pausada', tipo: 'correctivo', prioridad: 'alta',
    created_at: '2026-12-09T12:00:00Z', fecha_programada: '2026-12-18', activo_id: 'a1', faena_id: 'f1', tecnico_id: TEC,
    activo: { id: 'a1', patente: 'RSCY-86', codigo: 'CS-06-02', nombre: 'Carrocería', tipo: 'camion', modelo: null },
    faena: { id: 'f1', codigo: 'COQ', nombre: 'Coquimbo' }, responsable: null, tecnico: null,
  }]
  fake.tablas.taller_tecnicos = [{ id: TEC, nombre: 'Yusdel Sarduy', especialidad: 'Mecánico B', operacion: 'Coquimbo', activo: true }]
  fake.tablas.v_taller_plan_semanal_ots_full = []
  fake.rpcs.rpc_taller_get_or_create_plan_semanal = () => ({ success: true, plan_semanal_id: 'plan-1' })
  fake.rpcs.rpc_taller_agregar_jornada_ot = (a, db) => {
    db.tablas.v_taller_plan_semanal_ots_full = [{ plan_ot_id: 'j1', ot_id: OT, dia_fecha: a.p_fecha, dia_nombre: 'viernes',
      cuadrilla: 'Yusdel Sarduy', responsable: null, jornada_estado: 'asignada', horas_planificadas: null }]
    return { success: true, plan_ot_id: 'j1', secuencia: 1 }
  }
  fake.rpcs.rpc_taller_set_cuadrilla = () => ({ success: true })
  fake.rpcs.rpc_taller_editar_jornada = () => ({ success: true })
  fake.rpcs.fn_taller_ot_medidores_listos = () => 'Antes de empezar falta anotar confirmar la lectura real del equipo.'

  await conSesion()
  await page.goto(`/dashboard/ordenes-trabajo/ver/?id=${OT}`)
  await page.getByRole('button', { name: 'Agendar en el plan' }).click({ timeout: 30_000 })
  // El mecánico de la OT ya viene elegido.
  await expect(page.getByTestId('agendar-en-plan').getByRole('button', { name: 'Yusdel Sarduy' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Agendar', exact: true }).click()

  await expect(page.getByText(/Programada en el plan semanal/)).toBeVisible()
  await expect(page.getByText(/Para que el mecánico pueda empezar/)).toBeVisible()
  await expect(page.getByTestId('agendar-en-plan')).toHaveCount(0)
  expect(fake.rpcLlamadas('rpc_taller_set_cuadrilla')[0].cuerpo).toMatchObject({ p_plan_ot_id: 'j1', p_tecnico_ids: [TEC] })
  expect(fake.rpcLlamadas('rpc_taller_editar_jornada')[0].cuerpo).toMatchObject({ p_plan_ot_id: 'j1', p_tecnico_id: TEC })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
