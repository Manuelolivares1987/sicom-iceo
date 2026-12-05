// «Mi bodega» (05-12-2026, MIG753): los 4 mundos del bodeguero en una pantalla
// y la auditoría de despachos de combustible (rpc_combustible_auditar).
import { test, expect, sinPantallaDeError } from './fixtures'

const MUNDOS = {
  taller: { vales_por_entregar: 0, vales_atrasados: 0, listos_retirar: 3, por_conseguir: 2 },
  combustible: {
    estanques: [
      { id: 'e1', codigo: 'EST-15K', nombre: 'Estanque principal 15.000 lt', capacidad_lt: 15000, stock_lt: 1918, pct: 12.8, bajo_minimo: false, minimo_lt: 1500 },
      { id: 'e2', codigo: 'EST-600', nombre: 'Estanque auxiliar 600 lt', capacidad_lt: 600, stock_lt: 0, pct: 0, bajo_minimo: true, minimo_lt: 60 },
    ],
    stock_total_lt: 1918, hoy_litros: 120, hoy_despachos: 3, mes_litros: 3884,
    mes_por_empresa: [{ empresa: 'MYG', litros: 784, despachos: 21 }],
    auditoria_rojo: 1, auditoria_ambar: 1, auditoria_sin_revisar: 2, auditoria_observados: 0,
  },
  lubricantes: { productos: 1, valor: 0, bajo_minimo: 1, salidas_30d: 4, lista: [{ id: 'l1', nombre: 'Aceite 15W40 balde', cantidad: 2, minimo: 5 }] },
  bodegas: [
    { codigo: 'BOD-CQB-F01', nombre: 'Coquimbo', items: 1517, valor: 3046595, bajo_minimo: 13, ultimo_movimiento: null, combustible_lt: null, combustible_capacidad_lt: null, envios_en_camino: 0 },
    { codigo: 'BOD-FRK-F01', nombre: 'Franke', items: 141, valor: 6631964, bajo_minimo: 6, ultimo_movimiento: null, combustible_lt: 0, combustible_capacidad_lt: 55000, envios_en_camino: 0 },
    { codigo: 'BOD-CMP-F01', nombre: 'Romeral', items: 0, valor: 0, bajo_minimo: 0, ultimo_movimiento: null, combustible_lt: 151134, combustible_capacidad_lt: 216000, envios_en_camino: 0 },
  ],
  calculado_at: new Date().toISOString(),
}

const despacho = (n: number, extra: Record<string, unknown>) => ({
  kardex_id: `k${n}`, fecha_movimiento: new Date().toISOString(), folio_movimiento: null, tipo_texto: 'Camión externo',
  estanque_nombre: 'Estanque principal', patente: `RPSY-6${n}`, empresa: 'MYG', litros: 60, litros_promedio_patente: 40,
  kilometraje_vehiculo: 1000, km_anterior: 1200, nombre_receptor: 'Chofer', despachado_por: 'Gustavo', despachado_por_id: 'otro',
  foto_patente_url: null, foto_medidor_inicial_url: null, foto_medidor_final_url: null, firma_receptor_url: null, recarga_dia_motivo: null,
  senales: [], nivel: 'ok', revision_estado: null, revision_nota: null, revisado_por: null, ...extra,
})

test('Mi bodega: 4 mundos, estanques y auditoría que revisa la jefatura', async ({ page, conSesion, fake, erroresJs }) => {
  fake.comoPerfil({ rol: 'jefe_operaciones', nombre_completo: 'Jefa Ops', solo_su_faena: false }, null)
  fake.rpcs.rpc_bodega_mundos = () => MUNDOS
  fake.rpcs.rpc_combustible_auditar = () => ({ revisados: 1 })
  fake.tablas.v_combustible_auditoria_despachos = [
    despacho(1, { senales: ['km_retrocede'], nivel: 'rojo' }),
    despacho(2, { senales: ['litros_altos'], nivel: 'ambar' }),
  ]
  await conSesion()
  await page.goto('/dashboard/bodega/mi-bodega/?mundo=combustible')
  await expect(page.getByRole('heading', { name: 'Mi bodega' })).toBeVisible({ timeout: 30_000 })
  await sinPantallaDeError(page)

  for (const t of ['Taller', 'Combustible Coquimbo', 'Lubricantes', 'Bodegas']) await expect(page.getByRole('tab', { name: new RegExp(t) })).toBeVisible()
  await expect(page.getByText('Estanque auxiliar 600 lt')).toBeVisible()
  await expect(page.getByText(/Bajo el mínimo/).first()).toBeVisible()
  await expect(page.getByText('El kilometraje retrocedió', { exact: true })).toBeVisible()

  await page.getByRole('checkbox', { name: /RPSY-61/ }).check()
  await page.getByRole('button', { name: 'Observar' }).click()
  await expect(page.getByText('Para observar, escriba qué está mal.')).toBeVisible()
  await page.getByPlaceholder(/Nota/).fill('Km no calza con GPS')
  await page.getByRole('button', { name: 'Observar' }).click()
  await expect.poll(() => fake.rpcLlamadas('rpc_combustible_auditar').length).toBe(1)
  expect(fake.rpcLlamadas('rpc_combustible_auditar')[0].cuerpo).toMatchObject({ p_ids: ['k1'], p_estado: 'observado' })

  await page.getByRole('tab', { name: /Bodegas/ }).click()
  await expect(page.getByText('Romeral (CMP)')).toBeVisible()
  await page.getByRole('tab', { name: /Lubricantes/ }).click()
  await expect(page.getByText('Aceite 15W40 balde')).toBeVisible()
  expect(erroresJs).toEqual([])
})
