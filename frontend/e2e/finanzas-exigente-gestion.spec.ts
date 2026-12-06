// VERIFICACIÓN INDEPENDIENTE «exigente» de contabilidad/finanzas — cobranza,
// flujo de caja, facturas de proveedores (SII), resultado por equipo y cierre
// del mes. Bordes: servidor que falla, doble clic, validaciones. Datos INVENTADOS.
import { test, expect, sinPantallaDeError } from './fixtures'
import {
  comoFinanzas, contarPedidos, errorServidor, lento, masDias, montarCierre, montarCobranza, montarFlujoCaja, montarProveedores,
  montarResultado, TITULOS_CIERRE,
} from './finanzas-exigente-datos'

const CLIENTE = 'MINERA FICTICIA SUR SPA'

// ══ Cobranza ════════════════════════════════════════════════════════════════

test.describe('cobranza', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    montarCobranza(fake)
    await conSesion()
  })

  test('promesa: fecha pasada, monto cero o vacío no se guardan; letras no entran al monto', async ({ page, fake }) => {
    await page.goto('/dashboard/finanzas/cobranza/')
    await page.getByRole('button', { name: `Promesa de pago de ${CLIENTE}` }).click()
    const modal = page.getByRole('dialog', { name: `Promesa de pago — ${CLIENTE}` })
    const guardar = modal.getByRole('button', { name: 'Guardar promesa' })
    const monto = modal.getByLabel('Monto prometido ($)')
    const fecha = modal.getByLabel('Fecha comprometida')
    await expect(monto).toHaveValue('42500000') // suma de las vencidas, marcadas por defecto
    await fecha.fill(masDias(-1))
    await expect(guardar).toBeDisabled()
    await fecha.press('Enter') // ni con Enter (submit del formulario)
    await fecha.fill(masDias(5))
    await monto.fill('0')
    await expect(guardar).toBeDisabled()
    await monto.fill('')
    await expect(guardar).toBeDisabled()
    await monto.fill('12abc.5-00')
    await expect(monto).toHaveValue('12500')
    await expect(guardar).toBeEnabled()
    expect(fake.rpcLlamadas('rpc_cobranza_registrar_promesa')).toHaveLength(0)
  })

  test('error del servidor al registrar la promesa: lo dice, el modal sigue con lo escrito; doble clic al reintentar = una promesa',
    async ({ page, fake, erroresJs }) => {
      fake.rpcs.rpc_cobranza_registrar_promesa = errorServidor('Softland sin sincronizar (prueba)')
      await page.goto('/dashboard/finanzas/cobranza/')
      await page.getByRole('button', { name: `Promesa de pago de ${CLIENTE}` }).click()
      const modal = page.getByRole('dialog', { name: `Promesa de pago — ${CLIENTE}` })
      await modal.getByLabel('Monto prometido ($)').fill('20000000')
      await modal.getByLabel('Fecha comprometida').fill(masDias(10))
      await modal.getByLabel('Comentario (opcional)').fill('Confirma tesorería (prueba)')
      await modal.getByRole('button', { name: 'Guardar promesa' }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'No se pudo registrar la promesa: Softland sin sincronizar (prueba)' })).toBeVisible()
      await expect(modal).toBeVisible()
      await expect(modal.getByLabel('Monto prometido ($)')).toHaveValue('20000000')
      await expect(modal.getByLabel('Comentario (opcional)')).toHaveValue('Confirma tesorería (prueba)')

      fake.rpcs.rpc_cobranza_registrar_promesa = () => ({ gestion_id: 'g1', promesa_id: 'p1', reemplazadas: 0 })
      await lento(page, 'rpc_cobranza_registrar_promesa')
      const pedidos = contarPedidos(page, 'rpc_cobranza_registrar_promesa')
      await modal.getByRole('button', { name: 'Guardar promesa' }).dblclick()
      await expect(modal).toHaveCount(0)
      expect(pedidos.n).toBe(1)
      expect(fake.rpcLlamadas('rpc_cobranza_registrar_promesa').at(-1)!.cuerpo).toMatchObject({ p_monto: 20_000_000, p_fecha: masDias(10) })
      await sinPantallaDeError(page)
      expect(erroresJs).toEqual([])
    })

  test('gestión: sin texto no se guarda; doble clic = una gestión', async ({ page, fake, erroresJs }) => {
    await lento(page, 'rpc_cobranza_registrar_gestion')
    const pedidos = contarPedidos(page, 'rpc_cobranza_registrar_gestion')
    await page.goto('/dashboard/finanzas/cobranza/')
    await page.getByRole('button', { name: `Registrar gestión con ${CLIENTE}` }).click()
    const modal = page.getByRole('dialog', { name: `Registrar gestión — ${CLIENTE}` })
    const guardar = modal.getByRole('button', { name: 'Guardar gestión' })
    await expect(guardar).toBeDisabled()
    await modal.getByLabel('¿Qué pasó?').fill('    ')
    await expect(guardar).toBeDisabled()
    await modal.getByLabel('¿Qué pasó?').fill('Tesorería dice que paga el jueves (prueba)')
    await guardar.dblclick()
    await expect(page.getByText('Gestión registrada.')).toBeVisible()
    expect(pedidos.n).toBe(1)
    expect(fake.rpcLlamadas('rpc_cobranza_registrar_gestion')).toHaveLength(1)
    expect(erroresJs).toEqual([])
  })

  test('«Hoy en cobranza» falla (500): la cartera se sigue viendo y lo dice; la cartera falla: mensaje claro', async ({ page, fake, erroresJs }) => {
    fake.rpcs.rpc_cobranza_hoy = errorServidor('Hoy no disponible (prueba)')
    await page.goto('/dashboard/finanzas/cobranza/')
    await expect(page.getByText('No se pudo cargar «Hoy en cobranza»: Hoy no disponible (prueba)')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('heading', { name: 'Cobranza' })).toBeVisible()
    fake.rpcs.rpc_cxc_cartera = errorServidor('Cartera no disponible (prueba)')
    await page.reload()
    await expect(page.getByText('No se pudo cargar la cartera: Cartera no disponible (prueba)')).toBeVisible({ timeout: 20_000 })
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })
})

// ══ Flujo de caja ═══════════════════════════════════════════════════════════

test.describe('flujo de caja', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    await conSesion()
  })

  test('flujo feliz: la tabla semana a semana suma lo prometido + esperado + en riesgo, y cambiar el horizonte vuelve a pedir',
    async ({ page, fake, erroresJs }) => {
      montarFlujoCaja(fake)
      await page.goto('/dashboard/finanzas/flujo-caja/')
      await page.getByRole('button', { name: 'Ver tabla' }).click()
      const filas = page.getByRole('row', { name: /^Semana del/ })
      await expect(filas).toHaveCount(12)
      const pesos = (s: string) => Number(s.replace(/[^\d-]/g, ''))
      let total = 0
      for (let i = 0; i < 12; i++) {
        const celdas = (await filas.nth(i).getByRole('cell').allInnerTexts()).map(pesos)
        expect(celdas[0] + celdas[1] + celdas[2], `semana ${i + 1}`).toBe(celdas[3])
        total += celdas[3]
      }
      expect(total).toBe(3_000_000 + 8_000_000 + 12_500_000)
      await page.getByLabel('Horizonte').selectOption('8')
      await expect.poll(() => fake.rpcLlamadas('rpc_cobranza_flujo_caja').map((l) => (l.cuerpo as { p_semanas: number }).p_semanas)).toContain(8)
      expect(erroresJs).toEqual([])
    })

  test('error del servidor (500): mensaje claro y sin errores de JavaScript', async ({ page, fake, erroresJs }) => {
    fake.rpcs.rpc_cobranza_flujo_caja = errorServidor('Proyección no disponible (prueba)')
    await page.goto('/dashboard/finanzas/flujo-caja/')
    await expect(page.getByText('No se pudo cargar el flujo de caja: Proyección no disponible (prueba)')).toBeVisible({ timeout: 20_000 })
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })
})

// ══ Facturas de proveedores (SII) ═══════════════════════════════════════════

test.describe('facturas de proveedores', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    montarProveedores(fake)
    await conSesion()
  })

  test('reclamo: motivo vacío o corto no deja; error del servidor conserva el motivo; doble clic al confirmar = un reclamo',
    async ({ page, fake, erroresJs }) => {
      fake.rpcs.rpc_sii_decidir = errorServidor('La cola del SII no responde (prueba)')
      await page.goto('/dashboard/finanzas/proveedores/')
      await page.getByRole('button', { name: 'Reclamar factura 1002' }).first().click()
      const modal = page.getByRole('dialog', { name: 'Reclamar factura 1002' })
      const motivo = modal.getByLabel(/Motivo/)
      const reclamar = modal.getByRole('button', { name: 'Reclamar ante el SII' })
      await motivo.fill('')
      await expect(reclamar).toBeDisabled()
      await motivo.fill('   corto   ')
      await expect(reclamar).toBeDisabled()
      await motivo.fill('Monto mayor que la OC acordada (prueba)')
      await reclamar.click()
      await page.getByRole('dialog', { name: /¿Reclamar la factura 1002 ante el SII\?/ }).getByRole('button', { name: 'Reclamar', exact: true }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'La cola del SII no responde (prueba)' })).toBeVisible()
      await expect(modal).toBeVisible()
      await expect(motivo).toHaveValue('Monto mayor que la OC acordada (prueba)')

      fake.rpcs.rpc_sii_decidir = (c) => ({ cola_id: 'cola-1', accion: c.p_accion, plazo_vence: null })
      await lento(page, 'rpc_sii_decidir')
      const pedidos = contarPedidos(page, 'rpc_sii_decidir')
      await reclamar.click()
      await page.getByRole('dialog', { name: /¿Reclamar la factura 1002 ante el SII\?/ }).getByRole('button', { name: 'Reclamar', exact: true }).dblclick()
      await expect(page.getByText('Factura 1002: reclamo en la cola para el SII.')).toBeVisible()
      expect(pedidos.n).toBe(1)
      expect(fake.rpcLlamadas('rpc_sii_decidir').at(-1)!.cuerpo).toEqual({ p_dte_id: 'd-1002', p_accion: 'RCD', p_motivo: 'Monto mayor que la OC acordada (prueba)' })
      await sinPantallaDeError(page)
      expect(erroresJs).toEqual([])
    })

  test('aceptar: doble clic en «Aceptar ante el SII» y en la confirmación = UNA aceptación', async ({ page, fake, erroresJs }) => {
    await lento(page, 'rpc_sii_decidir')
    const pedidos = contarPedidos(page, 'rpc_sii_decidir')
    await page.goto('/dashboard/finanzas/proveedores/')
    await page.getByRole('button', { name: 'Aceptar factura 1002' }).first().click()
    const modal = page.getByRole('dialog', { name: 'Aceptar factura 1002' })
    await modal.getByRole('button', { name: /Aceptar ante el SII/ }).dblclick()
    await page.getByRole('button', { name: 'Aceptar factura', exact: true }).dblclick()
    await expect(page.getByText('Factura 1002: aceptación en la cola para el SII.')).toBeVisible()
    expect(pedidos.n).toBe(1)
    expect(fake.rpcLlamadas('rpc_sii_decidir')[0].cuerpo).toMatchObject({ p_dte_id: 'd-1002', p_accion: 'ACD' })
    expect(erroresJs).toEqual([])
  })

  test('la bandeja no carga (500): mensaje claro', async ({ page, fake, erroresJs }) => {
    fake.rpcs.rpc_sii_bandeja = errorServidor('RCV no disponible (prueba)')
    await page.goto('/dashboard/finanzas/proveedores/')
    await expect(page.getByText('No se pudieron cargar las facturas: RCV no disponible (prueba)')).toBeVisible({ timeout: 20_000 })
    expect(erroresJs).toEqual([])
  })
})

// ══ Resultado por equipo ════════════════════════════════════════════════════

test.describe('resultado por equipo', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    montarResultado(fake)
    await conSesion()
  })

  test('valor del equipo: inválido no se guarda; error conserva lo escrito; doble clic = un guardado', async ({ page, fake, erroresJs }) => {
    await page.goto('/dashboard/gerencia/resultado/')
    await page.getByRole('button', { name: 'Ver detalle RRRR-11' }).click()
    const detalle = page.getByRole('dialog', { name: 'Detalle RRRR-11' })
    const valor = detalle.getByLabel('Valor de compra ($)')
    for (const malo of ['', 'mucho', '0', '-5.000.000']) {
      await valor.fill(malo)
      await detalle.getByRole('button', { name: 'Guardar valor' }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'Escriba el valor de compra del equipo en pesos' }).last()).toBeVisible()
    }
    expect(fake.rpcLlamadas('rpc_resultado_valor_equipo')).toHaveLength(0)

    fake.rpcs.rpc_resultado_valor_equipo = errorServidor('No se pudo guardar el valor (prueba)')
    await valor.fill('85.000.000')
    await detalle.getByRole('button', { name: 'Guardar valor' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'No se pudo guardar el valor (prueba)' })).toBeVisible()
    await expect(valor).toHaveValue('85.000.000')

    fake.rpcs.rpc_resultado_valor_equipo = () => ({ ok: true })
    await lento(page, 'rpc_resultado_valor_equipo')
    const pedidos = contarPedidos(page, 'rpc_resultado_valor_equipo')
    await detalle.getByRole('button', { name: 'Guardar valor' }).dblclick()
    await expect(page.getByText('Valor del equipo guardado')).toBeVisible()
    expect(pedidos.n).toBe(1)
    expect(fake.rpcLlamadas('rpc_resultado_valor_equipo').at(-1)!.cuerpo).toEqual({ p_activo_id: 'act-9', p_valor: 85_000_000 })
    expect(erroresJs).toEqual([])
  })

  test('el resultado no carga (500): mensaje claro', async ({ page, fake, erroresJs }) => {
    fake.rpcs.rpc_resultado_mes = errorServidor('Cálculo no disponible (prueba)')
    await page.goto('/dashboard/gerencia/resultado/')
    await expect(page.getByText('No se pudo cargar: Cálculo no disponible (prueba)')).toBeVisible({ timeout: 20_000 })
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })
})

// ══ Cierre del mes ══════════════════════════════════════════════════════════

test.describe('cierre del mes', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    await conSesion()
  })

  test('firmar sin nota (ítem no OK) no llega al servidor; error al firmar conserva la nota; doble clic = una firma',
    async ({ page, fake, erroresJs }) => {
      montarCierre(fake)
      await page.goto('/dashboard/finanzas/cierre/')
      const titulo = TITULOS_CIERRE[0]
      await page.getByRole('button', { name: `Firmar: ${titulo}` }).click()
      const dialogo = page.getByRole('dialog', { name: `Firmar: ${titulo}` })
      for (const malo of ['', '  abc  ']) {
        await dialogo.getByLabel('Nota').fill(malo)
        await dialogo.getByRole('button', { name: 'Firmar', exact: true }).click()
        await expect(page.getByRole('alert').filter({ hasText: 'Escriba una nota (mínimo 5 letras)' }).last()).toBeVisible()
      }
      expect(fake.rpcLlamadas('rpc_cierre_firmar_item')).toHaveLength(0)

      const bueno = fake.rpcs.rpc_cierre_firmar_item
      fake.rpcs.rpc_cierre_firmar_item = errorServidor('El mes ya está en revisión (prueba)')
      await dialogo.getByLabel('Nota').fill('Diferencias explicadas en la planilla (prueba)')
      await dialogo.getByRole('button', { name: 'Firmar', exact: true }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'El mes ya está en revisión (prueba)' })).toBeVisible()
      await expect(dialogo.getByLabel('Nota')).toHaveValue('Diferencias explicadas en la planilla (prueba)')

      fake.rpcs.rpc_cierre_firmar_item = bueno
      await lento(page, 'rpc_cierre_firmar_item')
      const pedidos = contarPedidos(page, 'rpc_cierre_firmar_item')
      await dialogo.getByRole('button', { name: 'Firmar', exact: true }).dblclick()
      await expect(dialogo).toHaveCount(0)
      expect(pedidos.n).toBe(1)
      expect(fake.rpcLlamadas('rpc_cierre_firmar_item').at(-1)!.cuerpo).toMatchObject({ p_item: 'cartola_conciliada', p_nota: 'Diferencias explicadas en la planilla (prueba)' })
      await sinPantallaDeError(page)
      expect(erroresJs).toEqual([])
    })

  test('aprobar y cerrar: doble clic = una aprobación; reabrir con motivo corto no llega al servidor', async ({ page, fake, erroresJs }) => {
    montarCierre(fake, 'en_revision')
    await lento(page, 'rpc_cierre_aprobar')
    const pedidos = contarPedidos(page, 'rpc_cierre_aprobar')
    await page.goto('/dashboard/finanzas/cierre/')
    await expect(page.getByTestId('estado-cierre')).toHaveText('En revisión')
    await page.getByRole('button', { name: /Aprobar y cerrar/ }).dblclick()
    await page.getByRole('button', { name: 'Sí, aprobar y cerrar' }).dblclick()
    await expect(page.getByTestId('estado-cierre')).toHaveText('Cerrado')
    expect(pedidos.n).toBe(1)

    await page.getByRole('button', { name: /Reabrir/ }).click()
    const reabrir = page.getByRole('dialog', { name: /^Reabrir/ })
    await reabrir.getByLabel('Motivo').fill('tarde')
    await reabrir.getByRole('button', { name: 'Reabrir', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Escriba el motivo (mínimo 10 letras)' })).toBeVisible()
    expect(fake.rpcLlamadas('rpc_cierre_reabrir')).toHaveLength(0)
    await expect(reabrir.getByLabel('Motivo')).toHaveValue('tarde')
    expect(erroresJs).toEqual([])
  })

  test('el cierre no carga (500): mensaje claro', async ({ page, fake, erroresJs }) => {
    fake.rpcs.rpc_cierre_mes = errorServidor('Cierre no disponible (prueba)')
    await page.goto('/dashboard/finanzas/cierre/')
    await expect(page.getByText('No se pudo cargar: Cierre no disponible (prueba)')).toBeVisible({ timeout: 20_000 })
    expect(erroresJs).toEqual([])
  })
})
