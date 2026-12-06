// Facturas de proveedores con el SII (MIG766): «vencen pronto», cruce en
// palabras y reclamo con motivo → queda en la cola para el agente del SII.
// Datos FICTICIOS (repositorio público: nada de proveedores, RUT ni montos reales).
import { test, expect, sinPantallaDeError } from './fixtures'

const horas = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString()

function dte(p: Record<string, unknown> & { id: string }): Record<string, unknown> & { id: string; plazo_vence: string } {
  return {
    rut_emisor: '99000001-K', razon_social: 'PROVEEDOR DEMO UNO SPA', tipo_dte: 33,
    fecha_emision: '2026-12-01', fecha_recepcion_sii: horas(-24 * 7), plazo_vence: horas(5),
    neto: 1_000_000, exento: 0, iva: 190_000, total: 1_190_000, referencias: [],
    estado: 'calza', estado_sii: null, accion: null, accion_motivo: null, decidido_at: null,
    cruce: null, cruce_estado: 'calza', cruce_razon: null, ultima_accion: null, ...p,
  }
}
const hechos = (p: Record<string, unknown>) => ({
  via: 'referencia', ref_oc: 99001, num_oc: 99001, oc_estado: 'AP', oc_neto: 1_000_000, oc_otro_proveedor: false,
  facturado_otras: 0, recibido_valor: 1_000_000, recepcion_sicom: null, oc_abiertas_proveedor: 0, base: 1_000_000, ...p,
})

test('proveedores: vencen pronto, cruce en palabras y reclamo con motivo a la cola', async ({ page, fake, conSesion, erroresJs }) => {
  const bandeja = {
    ahora: new Date().toISOString(),
    puede_decidir: true,
    agente: { modo: 'simulacion', ambiente: 'certificacion', equipo: 'PC-OFICINA', version: '1.0',
      ultimo_latido: horas(-1), ultima_descarga: horas(-1), ultimo_error: null, stats: {} },
    kpi: { cerradas: 10, aceptadas_en_plazo: 4, reclamadas_en_plazo: 1, tacitas: 5, monto_en_riesgo: 12_500_000,
      monto_en_riesgo_diferencia: 4_000_000, abiertas: 4, sin_oc: 1, por_enviar: 0, solo_sii: 1, solo_sii_monto: 238_000, sin_xml: 1, softland_sin_rcv: 1 },
    softland_sin_rcv: [{ cod_aux: '99000004', ttd_cod: 'FC', num_doc: 3003, fecha: '2026-11-28', monto: 119_000, proveedor: 'PROVEEDOR CONTABLE DEMO' }],
    dtes: [
      dte({ id: 'd-1001', folio: 1001, plazo_vence: horas(4), cruce: hechos({ recepcion_sicom: { fecha: '2026-12-03' }, num_oc: 1234 }) }),
      dte({ id: 'd-1002', folio: 1002, plazo_vence: horas(30), estado: 'diferencia', cruce_estado: 'diferencia',
        neto: 540_000, iva: 102_600, total: 642_600, referencias: [{ tipo: '801', folio: '99002' }],
        cruce: hechos({ num_oc: 99002, ref_oc: 99002, oc_neto: 500_000, base: 540_000, recibido_valor: 500_000 }) }),
      dte({ id: 'd-1003', folio: 1003, razon_social: 'OTRO PROVEEDOR DEMO LTDA', rut_emisor: '99000002-7', plazo_vence: horas(24 * 6),
        estado: 'diferencia', cruce_estado: 'sin_oc', cruce: hechos({ via: null, ref_oc: null, num_oc: null, oc_abiertas_proveedor: 0, base: 300_000 }) }),
      dte({ id: 'd-0900', folio: 900, estado: 'tacita', plazo_vence: horas(-48), cruce: hechos({}) }),
      // Solo en el SII: está en el RCV, no llegó a Softland y no hay XML.
      dte({ id: 'd-2001', folio: 2001, razon_social: 'PROVEEDOR SOLO SII DEMO', rut_emisor: '99000003-5', plazo_vence: horas(24 * 5),
        tiene_xml: false, en_softland: false, total: 238_000,
        cruce: hechos({ via: 'monto', ref_oc: null, num_oc: 4321, oc_neto: 200_000, base: 200_000, recibido_valor: 200_000 }) }),
    ],
  }
  fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Administración' }, null)
  fake.rpcs.rpc_sii_bandeja = () => bandeja
  fake.rpcs.rpc_sii_decidir = (c) => {
    const d = bandeja.dtes.find((x) => x.id === c.p_dte_id)!
    Object.assign(d, {
      estado: c.p_accion === 'ACD' ? 'aceptar' : 'reclamar', accion: c.p_accion, accion_motivo: c.p_motivo,
      ultima_accion: { id: 'cola-1', accion: c.p_accion, estado: 'pendiente', motivo: c.p_motivo, solicitado_at: new Date().toISOString(),
        solicitado_por: 'Administración', cod_resp: null, glosa_resp: null, enviado_at: null },
    })
    bandeja.kpi.por_enviar = 1
    return { cola_id: 'cola-1', accion: c.p_accion, plazo_vence: d.plazo_vence }
  }
  await conSesion()

  await page.goto('/dashboard/finanzas/proveedores/')
  await expect(page.getByRole('heading', { name: 'Facturas de proveedores' })).toBeVisible()
  await expect(page.getByText(/Modo simulación/)).toBeVisible()

  // Vencen pronto: las dos con menos de 3 días, con el semáforo en rojo.
  const vencen = page.getByRole('region', { name: /Vencen pronto/ })
  await expect(vencen.getByRole('listitem')).toHaveCount(2)
  await expect(vencen.getByText(/Vence (hoy|mañana) a las/).first()).toBeVisible()
  await expect(vencen.getByText('Calza con OC 1234 y recepción del 03-12')).toBeVisible()
  await expect(vencen.getByText('Monto 8 % mayor que la OC 99002')).toBeVisible()

  // KPI y bandeja.
  await expect(page.getByText('40 %')).toBeVisible()
  await expect(page.getByText('$12,5 M')).toBeVisible()
  await expect(page.getByText('Sin OC', { exact: true })).toBeVisible()
  // Solo en el SII: entra igual, con plazo, aviso en palabras y su filtro.
  await expect(page.getByText('Solo en el SII: no llegó a Softland')).toBeVisible()
  await expect(page.getByText('Sin XML: pídela al proveedor o descárgala del SII')).toBeVisible()
  await expect(page.getByText(/Cruce aproximado, sin XML/)).toBeVisible()
  await expect(page.getByText('$0,2 M no llegaron a Softland · 1 sin XML')).toBeVisible()
  await page.getByRole('button', { name: /^Solo en el SII/ }).click()
  await expect(page.getByText('PROVEEDOR SOLO SII DEMO')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Aceptar factura 2001' })).toBeEnabled() // sin XML igual se decide
  await expect(page.getByRole('region', { name: 'Bandeja' }).getByText('PROVEEDOR DEMO UNO SPA')).toHaveCount(0)
  // Cruce inverso: en Softland pero no en el SII.
  await expect(page.getByRole('region', { name: /En Softland pero no en el SII/ }).getByText(/folio\s*3003/)).toBeVisible()
  await page.getByRole('button', { name: /^Por decidir/ }).click()
  await page.screenshot({ path: 'test-results/proveedores-movil.png', fullPage: true })

  // Reclamar la 1002 con motivo.
  await vencen.getByRole('button', { name: 'Reclamar factura 1002' }).click()
  const modal = page.getByRole('dialog', { name: 'Reclamar factura 1002' })
  await expect(modal).toBeVisible()
  await expect(modal.getByLabel(/Reclamo al contenido/)).toBeChecked()
  const motivo = modal.getByLabel(/Motivo/)
  await expect(motivo).toHaveValue('Monto 8 % mayor que la OC 99002') // sugerido desde el cruce
  await motivo.fill('corto')
  await expect(modal.getByRole('button', { name: 'Reclamar ante el SII' })).toBeDisabled()
  await motivo.fill('Monto 8 % mayor que la OC acordada')
  await modal.getByRole('button', { name: 'Reclamar ante el SII' }).click()

  const confirma = page.getByRole('dialog', { name: /¿Reclamar la factura 1002 ante el SII\?/ })
  await expect(confirma).toBeVisible()
  await expect(confirma.getByText(/acción legal/)).toBeVisible()
  await confirma.getByRole('button', { name: 'Reclamar', exact: true }).click()

  await expect.poll(() => fake.rpcLlamadas('rpc_sii_decidir').length).toBe(1)
  expect(fake.rpcLlamadas('rpc_sii_decidir')[0].cuerpo).toEqual({
    p_dte_id: 'd-1002', p_accion: 'RCD', p_motivo: 'Monto 8 % mayor que la OC acordada',
  })
  await expect(page.getByRole('region', { name: /Vencen pronto/ }).getByRole('listitem')).toHaveCount(1)
  // Ya no está «por decidir»: aparece en «Decididas» con quién la pidió.
  await page.getByRole('button', { name: /^Decididas/ }).click()
  await expect(page.getByText(/Reclamo al contenido por enviar al SII · pedido por Administración/)).toBeVisible()
  await expect(page.getByText('Motivo: Monto 8 % mayor que la OC acordada')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Deshacer decisión factura 1002' })).toBeVisible()

  await page.setViewportSize({ width: 1366, height: 900 })
  await page.screenshot({ path: 'test-results/proveedores-escritorio.png', fullPage: true })

  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})


test('proveedores: XML que no coincide con el SII y decisiones de la simulación por confirmar (MIG772)', async ({ page, fake, conSesion, erroresJs }) => {
  const enCola = (id: string) => ({ id, accion: 'ACD', estado: 'pendiente', motivo: null, solicitado_at: horas(-30),
    solicitado_por: 'Administración', cod_resp: null, glosa_resp: null, enviado_at: null, confirmado_at: null, por_confirmar: true })
  const bandeja = {
    ahora: new Date().toISOString(),
    puede_decidir: true,
    agente: { modo: 'real', ambiente: 'produccion', equipo: 'PC-OFICINA', version: '1.1', modo_real_desde: horas(-2),
      ultimo_latido: horas(-1), ultima_descarga: horas(-1), ultimo_error: null, stats: {} },
    kpi: { cerradas: 0, aceptadas_en_plazo: 0, reclamadas_en_plazo: 0, tacitas: 0, monto_en_riesgo: 0, monto_en_riesgo_diferencia: 0,
      abiertas: 1, sin_oc: 0, por_enviar: 2, por_confirmar: 2, xml_no_coincide: 1 },
    dtes: [
      dte({ id: 'd-3001', folio: 3001, tiene_xml: true, en_softland: true, xml_no_coincide: true, xml_total: 1_300_000, cruce: hechos({}) }),
      dte({ id: 'd-3002', folio: 3002, estado: 'aceptar', accion: 'ACD', cruce: hechos({}), ultima_accion: enCola('cola-a') }),
      dte({ id: 'd-3003', folio: 3003, estado: 'aceptar', accion: 'ACD', cruce: hechos({}), ultima_accion: enCola('cola-b') }),
    ],
  }
  fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Administración' }, null)
  fake.rpcs.rpc_sii_bandeja = () => bandeja
  fake.rpcs.rpc_sii_confirmar_envio = (c) => {
    const ids = c.p_ids as string[]
    for (const d of bandeja.dtes) {
      const a = d.ultima_accion as { id: string } | null
      if (a && ids.includes(a.id)) Object.assign(a, { por_confirmar: false, confirmado_at: new Date().toISOString() })
    }
    return { confirmadas: ids.length }
  }
  await conSesion()

  await page.goto('/dashboard/finanzas/proveedores/')
  await expect(page.getByRole('heading', { name: 'Facturas de proveedores' })).toBeVisible()
  // D: el XML trae otro total; manda el SII y se avisa.
  await expect(page.getByText('XML no coincide con el SII (el XML dice $1.300.000): se usan los montos del SII').first()).toBeVisible()

  // H: lo decidido en simulación no sale solo al activar el modo real.
  await expect(page.getByText(/2 decisiones tomadas en simulación/).first()).toBeVisible()
  await page.getByRole('button', { name: /^Decididas/ }).click()
  await expect(page.getByText(/decidida en simulación .* no se envía al SII hasta que alguien confirme el envío/)).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Confirmar envío factura 3002' })).toBeVisible()
  await page.getByRole('button', { name: 'Confirmar todas' }).click()
  const confirma = page.getByRole('dialog', { name: /¿Enviar al SII 2 decisiones tomadas en simulación\?/ })
  await expect(confirma).toBeVisible()
  await confirma.getByRole('button', { name: 'Confirmar envío' }).click()

  await expect.poll(() => fake.rpcLlamadas('rpc_sii_confirmar_envio').length).toBe(1)
  expect(fake.rpcLlamadas('rpc_sii_confirmar_envio')[0].cuerpo).toEqual({ p_ids: ['cola-a', 'cola-b'] })
  await expect(page.getByText(/decisiones tomadas en simulación/)).toHaveCount(0)
  await expect(page.getByText(/Aceptación por enviar al SII · pedido por Administración/)).toHaveCount(2)

  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
