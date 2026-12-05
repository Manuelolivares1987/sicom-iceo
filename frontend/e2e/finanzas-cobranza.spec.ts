// Cobranza activa y flujo de caja (MIG763). Datos FICTICIOS (repositorio público).
import { test, expect, sinPantallaDeError } from './fixtures'

const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date())
const masDias = (n: number) => {
  const d = new Date(`${HOY}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10)
}

const DOCS = [
  { cod_aux: '33333333', rut: '33.333.333-3', cliente: 'MINERA FICTICIA SUR SPA', tipo: 'V1', folio: 7101, emision: '2026-08-01',
    vence: '2026-08-31', monto: 30_000_000, notas_credito: 0, pagado: 0, saldo: 30_000_000, ultimo_pago: null, n_pagos: 0,
    estado: 'vencida', dias_vencida: 96, dias_pago: null, dias_atraso: null, patentes: [] },
  { cod_aux: '33333333', rut: '33.333.333-3', cliente: 'MINERA FICTICIA SUR SPA', tipo: 'V1', folio: 7102, emision: '2026-09-15',
    vence: '2026-10-15', monto: 12_500_000, notas_credito: 0, pagado: 0, saldo: 12_500_000, ultimo_pago: null, n_pagos: 0,
    estado: 'vencida', dias_vencida: 51, dias_pago: null, dias_atraso: null, patentes: [] },
  { cod_aux: '44444444', rut: '44.444.444-4', cliente: 'TRANSPORTES INVENTADOS LTDA', tipo: 'V1', folio: 7201, emision: '2026-11-20',
    vence: '2026-12-20', monto: 8_000_000, notas_credito: 0, pagado: 0, saldo: 8_000_000, ultimo_pago: null, n_pagos: 0,
    estado: 'por_vencer', dias_vencida: 0, dias_pago: null, dias_atraso: null, patentes: [] },
]

const CARTERA = {
  sincronizado_at: '2026-12-05T10:00:00Z',
  resumen: {
    facturado: 200_000_000, pagado: 149_500_000, por_vencer: 8_000_000, vencido: 42_500_000, n_por_vencer: 1, n_vencido: 2, n_pagada: 20,
    tramos: { '1_30': 0, '31_60': 12_500_000, '61_90': 0, mas_90: 30_000_000 }, credito_a_favor: 0,
  },
  mensual: [{ mes: '2026-11', facturado: 50_000_000, cobrado: 42_000_000, pendiente: 8_000_000 }],
  clientes: [
    { cod_aux: '33333333', rut: '33.333.333-3', cliente: 'MINERA FICTICIA SUR SPA', deuda: 42_500_000, vencido: 42_500_000,
      abiertas: 2, facturas: 8, facturado: 120_000_000, dias_pago_prom: 88, dias_atraso_prom: 58, pagadas_con_dato: 6, max_dias_vencida: 96 },
    { cod_aux: '44444444', rut: '44.444.444-4', cliente: 'TRANSPORTES INVENTADOS LTDA', deuda: 8_000_000, vencido: null,
      abiertas: 1, facturas: 10, facturado: 80_000_000, dias_pago_prom: 31, dias_atraso_prom: 1, pagadas_con_dato: 9, max_dias_vencida: 0 },
  ],
  documentos: DOCS,
}

const HOY_COBRANZA = {
  hoy: HOY, sincronizado_at: '2026-12-05T10:00:00Z',
  llamar_hoy: [{
    cod_aux: '33333333', cliente: 'MINERA FICTICIA SUR SPA', rut: '33.333.333-3', deuda: 42_500_000, vencido: 42_500_000,
    n_vencidas: 2, max_dias: 96, puntaje: 3_517_500_000,
    contactos: { correos: ['tesoreria@ficticia.invalid'], telefono: '+56 2 0000 0000' },
    ultima_gestion: null, promesa: null,
  }],
  promesas_hoy: [{ id: 'p-hoy', cod_aux: '55555555', cliente: 'SERVICIOS DE PRUEBA SPA', monto: 3_000_000, fecha_comprometida: HOY,
    pagado_detectado: 0, folios: null, contactos: { correos: [], telefono: null } }],
  promesas_incumplidas: [{ id: 'p-inc', cod_aux: '66666666', cliente: 'CONSTRUCTORA EJEMPLAR LTDA', monto: 5_000_000,
    fecha_comprometida: masDias(-6), pagado_detectado: 1_000_000, deuda: 9_000_000, vencido: 9_000_000, contactos: { correos: [], telefono: null } }],
  promesas_pendientes: [],
  sin_correo: [{ cod_aux: '66666666', cliente: 'CONSTRUCTORA EJEMPLAR LTDA', deuda: 9_000_000 }],
  resumen: { deuda: 50_500_000, vencido: 42_500_000, clientes_vencidos: 1, dso: 61, dias_pago: 47.3,
    promesas_pendientes_monto: 3_000_000, gestiones_hoy: 0, recordatorios_activos: 0 },
}

const FICHA = {
  cliente: { cod_aux: '33333333', rut: '33.333.333-3', nombre: 'MINERA FICTICIA SUR SPA', email: 'tesoreria@ficticia.invalid', email_dte: null, telefono: null, dia_plazo: 30 },
  contactos: { correos: ['tesoreria@ficticia.invalid'], telefono: '+56 2 0000 0000' },
  contactos_extra: [],
  cartera: { deuda: 42_500_000, vencido: 42_500_000, por_vencer: 0, abiertas: 2, facturado: 120_000_000, max_dias_vencida: 96 },
  abiertas: DOCS.slice(0, 2),
  dso: { fecha: HOY, cxc: 42_500_000, ventas: 30_000_000, dias_ventana: 90, dso: 128 },
  dso_serie: [{ fecha: '2026-11-30', mes: '2026-11', cxc: 1, ventas: 1, dias_ventana: 90, dso: 120 }],
  dias_pago: { promedio: 88, n: 6, ult90: 80, n_ult90: 2, prev90: 95, tendencia: 'mejora' },
  gestiones: [], promesas: [],
  recordatorio: { activo: false, escalera: [-3, 1, 15, 30], configurado: false },
  puede_gestionar: true,
}

const FLUJO = {
  hoy: HOY, desde: '2026-11-30', hasta: '2027-02-21', semanas_n: 12, sincronizado_at: '2026-12-05T10:00:00Z',
  semanas: Array.from({ length: 12 }, (_, i) => ({
    inicio: masDias(i * 7), fin: masDias(i * 7 + 6), promesa: i === 0 ? 3_000_000 : 0, esperado: i === 2 ? 8_000_000 : 0,
    en_riesgo: i === 1 ? 12_500_000 : 0, n: 1,
  })),
  totales: { cartera_abierta: 53_500_000, promesas: 3_000_000, esperado: 8_000_000, en_riesgo_horizonte: 12_500_000,
    en_riesgo_sin_fecha: 30_000_000, fuera_horizonte: 0, control: 53_500_000 },
  detalle: [
    { cod_aux: '33333333', cliente: 'MINERA FICTICIA SUR SPA', folio: 7101, folios: '7101', monto: 30_000_000, fecha: '2026-10-28',
      fuente: 'historial', en_riesgo: true, dias_vencida: 96, donde: 'riesgo_sin_fecha', semana: null },
  ],
}

test('cobranza activa: a quién llamar, promesa, correo y flujo de caja', async ({ page, fake, conSesion, erroresJs }) => {
  fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Cobranza de Prueba' }, null)
  fake.rpcs.rpc_cxc_cartera = () => CARTERA
  fake.rpcs.rpc_cxc_cliente = () => ({ cliente: FICHA.cliente, documentos: [] })
  fake.rpcs.rpc_cobranza_hoy = () => HOY_COBRANZA
  fake.rpcs.rpc_cobranza_ficha = () => FICHA
  fake.rpcs.rpc_cobranza_registrar_promesa = () => ({ gestion_id: 'g1', promesa_id: 'p1', reemplazadas: 0 })
  fake.rpcs.rpc_cobranza_flujo_caja = () => FLUJO
  await conSesion()

  // 1. «Hoy en cobranza»: a quién llamar, promesas del día e incumplidas.
  await page.goto('/dashboard/finanzas/cobranza/')
  await expect(page.getByText('Hoy en cobranza')).toBeVisible()
  await expect(page.getByRole('heading', { name: /A quién llamar hoy \(1\)/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Promesas que vencen hoy \(1\)/ })).toBeVisible()
  await expect(page.getByText('SERVICIOS DE PRUEBA SPA')).toBeVisible()
  await expect(page.getByRole('heading', { name: /Promesas incumplidas \(1\)/ })).toBeVisible()
  await expect(page.getByText('61 días')).toBeVisible()
  await page.screenshot({ path: 'test-results/cobranza-hoy.png', fullPage: true })

  // 2. Promesa de pago: la RPC recibe cliente, monto, fecha y folios.
  await page.getByRole('button', { name: 'Promesa de pago de MINERA FICTICIA SUR SPA' }).click()
  const promesa = page.getByRole('dialog', { name: /Promesa de pago — MINERA FICTICIA SUR SPA/ })
  await expect(promesa).toBeVisible()
  await promesa.getByLabel('Monto prometido ($)').fill('20000000')
  await promesa.getByLabel('Fecha comprometida').fill(masDias(10))
  await promesa.getByLabel('WhatsApp').check()
  await promesa.getByRole('button', { name: 'Guardar promesa' }).click()
  await expect(promesa).toHaveCount(0)
  await expect.poll(() => fake.rpcLlamadas('rpc_cobranza_registrar_promesa').length).toBe(1)
  const cuerpo = fake.rpcLlamadas('rpc_cobranza_registrar_promesa')[0].cuerpo as Record<string, unknown>
  expect(cuerpo).toMatchObject({ p_cod_aux: '33333333', p_monto: 20_000_000, p_fecha: masDias(10), p_canal: 'whatsapp' })
  expect(cuerpo.p_folios).toEqual([7101, 7102]) // las vencidas, marcadas por defecto

  // 3. Preparar correo: borrador con los folios vencidos y el total; no se envía.
  await page.getByRole('button', { name: 'Preparar correo a MINERA FICTICIA SUR SPA' }).click()
  const correo = page.getByRole('dialog', { name: /Preparar correo — MINERA FICTICIA SUR SPA/ })
  await expect(correo).toBeVisible()
  await expect(correo.getByText('tesoreria@ficticia.invalid')).toBeVisible()
  const borrador = await correo.getByLabel('Borrador').inputValue()
  expect(borrador).toContain('Folio 7101')
  expect(borrador).toContain('Folio 7102')
  expect(borrador).not.toContain('7201') // la por vencer de otro cliente no va
  expect(borrador).toContain('$42.500.000')
  expect(borrador).toContain('Pillado Empresas')
  await expect(correo.getByRole('link', { name: 'Abrir en mi correo' })).toHaveAttribute('href', /^mailto:tesoreria%40ficticia\.invalid\?subject=/)
  await page.screenshot({ path: 'test-results/cobranza-correo.png' })
  await page.keyboard.press('Escape')
  await expect(correo).toHaveCount(0)

  // 4. Ficha 360 desde «a quién llamar».
  await page.getByRole('button', { name: 'MINERA FICTICIA SUR SPA', exact: true }).first().click()
  const ficha = page.getByRole('dialog', { name: 'MINERA FICTICIA SUR SPA' })
  await expect(ficha.getByText('128 días')).toBeVisible()
  await expect(ficha.getByText('paga más rápido')).toBeVisible()
  await expect(ficha.getByText('Recordatorios automáticos: apagados')).toBeVisible()
  await page.keyboard.press('Escape')

  // 5. Flujo de caja: 12 semanas, esperado vs en riesgo.
  await page.goto('/dashboard/finanzas/flujo-caja/')
  await expect(page.getByRole('heading', { name: 'Flujo de caja: cobros esperados' })).toBeVisible()
  await expect(page.getByText('En riesgo sin fecha')).toBeVisible()
  await page.getByRole('button', { name: 'Ver tabla' }).click()
  await expect(page.getByRole('row', { name: /^Semana del/ })).toHaveCount(12)
  // Semana 2: 12,5 MM en riesgo (y es también el total de esa semana).
  await expect(page.getByRole('row', { name: /^Semana del/ }).nth(1).getByRole('cell', { name: '$12.500.000' })).toHaveCount(2)
  await page.screenshot({ path: 'test-results/flujo-caja.png', fullPage: true })

  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('cobranza activa: sin permiso de finanzas no ve nada', async ({ page, fake, conSesion }) => {
  fake.comoPerfil({ rol: 'planificador', nombre_completo: 'Sin Permiso' }, null)
  const sinPermiso = () => { throw Object.assign(new Error('Sin permiso para ver finanzas.'), { code: '42501', status: 403 }) }
  fake.rpcs.rpc_cxc_cartera = sinPermiso
  fake.rpcs.rpc_cobranza_hoy = sinPermiso
  fake.rpcs.rpc_cobranza_flujo_caja = sinPermiso
  await conSesion()
  await page.goto('/dashboard/finanzas/flujo-caja/')
  await expect(page.getByText('No tiene permiso para ver el flujo de caja')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Cobros esperados por semana')).toHaveCount(0)
})
