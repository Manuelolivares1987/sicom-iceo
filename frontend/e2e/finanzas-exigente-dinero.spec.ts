// VERIFICACIÓN INDEPENDIENTE «exigente» de contabilidad/finanzas — pantallas que
// mueven dinero hacia afuera: conciliación bancaria, estados de pago (y su
// página pública) y tarifas. No repite lo de finanzas-*.spec.ts: va a los
// bordes — servidor que falla, doble clic, montos y motivos inválidos, archivo
// para Softland parseado celda por celda y links públicos inválidos.
// Datos INVENTADOS (repositorio público).
import { readFile } from 'node:fs/promises'
import { test, expect, sinPantallaDeError } from './fixtures'
import {
  comoFinanzas, contarPedidos, errorServidor, lento, montarConciliacion, montarEstadosPago, montarPublico, montarTarifas,
  parsearCsv, CTR_T, EP_A, TOKEN,
} from './finanzas-exigente-datos'

// ══ Conciliación bancaria ═══════════════════════════════════════════════════

test.describe('conciliación bancaria', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    montarConciliacion(fake)
    await conSesion()
  })

  test('servidor con error al confirmar e ignorar: lo dice, el movimiento sigue y el motivo escrito no se pierde',
    async ({ page, fake, erroresJs }) => {
      fake.rpcs.rpc_banco_confirmar_lote = errorServidor('La base no respondió (prueba)')
      fake.rpcs.rpc_banco_ignorar = errorServidor('No se pudo ignorar (prueba)')
      await page.goto('/dashboard/finanzas/conciliacion/')
      const listos = page.getByRole('region', { name: /Listos para confirmar/ })
      await listos.getByRole('button', { name: /Confirmar todos/ }).click()
      await page.getByRole('button', { name: 'Sí, confirmar' }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'La base no respondió (prueba)' })).toBeVisible()
      await expect(listos.getByText(/DEPOSITO FACTURA 9001/)).toBeVisible()
      expect(fake.rpcLlamadas('rpc_banco_confirmar_lote')).toHaveLength(1)

      await page.getByRole('region', { name: /Sin pista/ }).getByRole('button', { name: 'Ignorar', exact: true }).click()
      const modal = page.getByRole('dialog', { name: 'Ignorar movimiento' })
      await modal.getByLabel('Motivo').fill('Traspaso entre cuentas propias (prueba)')
      await modal.getByRole('button', { name: 'Ignorar', exact: true }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'No se pudo ignorar (prueba)' })).toBeVisible()
      await expect(modal).toBeVisible()
      await expect(modal.getByLabel('Motivo')).toHaveValue('Traspaso entre cuentas propias (prueba)')
      await expect(modal.getByRole('button', { name: 'Ignorar', exact: true })).toBeEnabled()
      await sinPantallaDeError(page)
      expect(erroresJs).toEqual([])
    })

  test('la bandeja no carga (500): mensaje claro, sin pantalla rota', async ({ page, fake, erroresJs }) => {
    fake.rpcs.rpc_banco_bandeja = errorServidor('Servicio caído (prueba)')
    await page.goto('/dashboard/finanzas/conciliacion/')
    await expect(page.getByText('No se pudo cargar la conciliación: Servicio caído (prueba)')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: /Subir cartola/ })).toHaveCount(0)
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })

  test('doble clic en confirmar, confirmar en lote e ignorar: UNA sola llamada cada uno', async ({ page, fake, erroresJs }) => {
    await lento(page, 'rpc_banco_confirmar')
    await lento(page, 'rpc_banco_confirmar_lote')
    await lento(page, 'rpc_banco_ignorar')
    const uno = contarPedidos(page, 'rpc_banco_confirmar')
    const lote = contarPedidos(page, 'rpc_banco_confirmar_lote')
    const ign = contarPedidos(page, 'rpc_banco_ignorar')
    await page.goto('/dashboard/finanzas/conciliacion/')

    await page.getByRole('region', { name: /Revisar/ }).getByRole('button', { name: 'Confirmar', exact: true }).dblclick()
    await expect(page.getByText('Conciliación confirmada.')).toBeVisible()
    await expect(page.getByRole('region', { name: /Revisar/ }).getByText('Nada aquí.')).toBeVisible()

    await page.getByRole('region', { name: /Listos para confirmar/ }).getByRole('button', { name: /Confirmar todos/ }).dblclick()
    await page.getByRole('button', { name: 'Sí, confirmar' }).dblclick()
    await expect(page.getByText('1 conciliaciones confirmadas.')).toBeVisible()

    await page.getByRole('region', { name: /Sin pista/ }).getByRole('button', { name: 'Ignorar', exact: true }).click()
    const modal = page.getByRole('dialog', { name: 'Ignorar movimiento' })
    await modal.getByRole('button', { name: 'Movimiento duplicado' }).click()
    await modal.getByRole('button', { name: 'Ignorar', exact: true }).dblclick()
    await expect(page.getByText('1 movimiento(s) ignorado(s).')).toBeVisible()
    await expect(modal).toHaveCount(0)

    expect({ uno: uno.n, lote: lote.n, ignorar: ign.n }).toEqual({ uno: 1, lote: 1, ignorar: 1 })
    expect(fake.rpcLlamadas('rpc_banco_confirmar')).toHaveLength(1)
    expect(erroresJs).toEqual([])
  })

  test('validaciones: línea negativa o en cero no confirma aunque «cuadre», motivo corto no ignora, cartola ilegible no sube',
    async ({ page, fake }) => {
      await page.goto('/dashboard/finanzas/conciliacion/')
      // Conciliar a mano: 576.000 + (−100.000) = 476.000 «cuadra», pero una línea negativa no es válida.
      await page.getByRole('region', { name: /Revisar/ }).getByRole('button', { name: 'Cambiar' }).click()
      const conciliar = page.getByRole('dialog', { name: 'Conciliar movimiento' })
      await conciliar.getByRole('tab', { name: 'Cuenta contable' }).click()
      await conciliar.getByLabel('Cuenta contable').fill('4-2-01-05')
      await conciliar.getByRole('button', { name: 'Agregar' }).click()
      const montos = conciliar.getByLabel('Monto aplicado')
      await expect(montos).toHaveCount(2)
      await montos.nth(0).fill('576000')
      await montos.nth(1).fill('-100000')
      await expect(conciliar.getByText('Cuadra exacto con el movimiento.')).toBeVisible()
      await expect(conciliar.getByRole('alert')).toHaveText('Cada línea debe tener un monto mayor que cero.')
      await expect(conciliar.getByRole('button', { name: /Confirmar conciliación/ })).toBeDisabled()
      await montos.nth(0).fill('476000')
      await montos.nth(1).fill('0')
      await expect(conciliar.getByText('Cuadra exacto con el movimiento.')).toBeVisible()
      await expect(conciliar.getByRole('button', { name: /Confirmar conciliación/ })).toBeDisabled()
      // Quitando la línea en cero vuelve a ser válido.
      await conciliar.getByRole('button', { name: 'Quitar' }).nth(1).click()
      await expect(conciliar.getByRole('alert')).toHaveCount(0)
      await expect(conciliar.getByRole('button', { name: /Confirmar conciliación/ })).toBeEnabled()
      await page.keyboard.press('Escape')
      expect(fake.rpcLlamadas('rpc_banco_confirmar')).toHaveLength(0)

      // Ignorar sin motivo (o con 2 letras): no se puede.
      await page.getByRole('region', { name: /Sin pista/ }).getByRole('button', { name: 'Ignorar', exact: true }).click()
      const ignorar = page.getByRole('dialog', { name: 'Ignorar movimiento' })
      await expect(ignorar.getByRole('button', { name: 'Ignorar', exact: true })).toBeDisabled()
      await ignorar.getByLabel('Motivo').fill('  ab  ')
      await expect(ignorar.getByRole('button', { name: 'Ignorar', exact: true })).toBeDisabled()
      await ignorar.getByLabel('Motivo').press('Enter')
      await page.keyboard.press('Escape')
      expect(fake.rpcLlamadas('rpc_banco_ignorar')).toHaveLength(0)

      // Cartola que no es cartola: avisa y no sube nada.
      await page.locator('#archivo-cartola').setInputFiles({ name: 'cualquier-cosa.csv', mimeType: 'text/csv', buffer: Buffer.from('hola;mundo\r\n1;2\r\n', 'utf8') })
      await expect(page.getByRole('alert').filter({ hasText: /No se encontró la tabla de movimientos|no trae movimientos/ })).toBeVisible()
      await expect(page.getByRole('dialog', { name: 'Subir cartola' })).toHaveCount(0)
      // Cartola válida con la cuenta borrada: no deja subir.
      const csv = ['Fecha;Detalle;N° Documento;Cargo;Abono', '02-12-2026;DEPOSITO FICTICIO;;;1.000', '03-12-2026;CARGO FICTICIO;9;500;'].join('\r\n')
      await page.locator('#archivo-cartola').setInputFiles({ name: 'cartola.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') })
      const subir = page.getByRole('dialog', { name: 'Subir cartola' })
      await subir.getByLabel('Cuenta corriente').fill('   ')
      await expect(subir.getByRole('button', { name: /Subir y buscar coincidencias/ })).toBeDisabled()
      expect(fake.rpcLlamadas('rpc_banco_cargar_cartola')).toHaveLength(0)
    })

  test('archivo para Softland: un solo pedido con doble clic y el CSV cuadra (columnas, separador, comillas, montos)',
    async ({ page, fake, erroresJs }) => {
      await lento(page, 'rpc_banco_exportar')
      const pedidos = contarPedidos(page, 'rpc_banco_exportar')
      const descargas: string[] = []
      page.on('download', (d) => descargas.push(d.suggestedFilename()))
      await page.goto('/dashboard/finanzas/conciliacion/')
      await page.getByRole('button', { name: /Archivo para Softland \(3\)/ }).click()
      const descarga = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Sí, descargar' }).dblclick()
      const archivo = await descarga
      await expect(page.getByText('Archivo descargado: 3 línea(s).')).toBeVisible()
      expect(pedidos.n).toBe(1)
      expect(descargas).toHaveLength(1)
      expect(fake.rpcLlamadas('rpc_banco_exportar')[0].cuerpo).toMatchObject({ p_marcar: true, p_incluir_exportados: false })

      expect(archivo.suggestedFilename()).toMatch(/^softland-conciliacion-\d{4}-\d{2}-\d{2}-provisional\.csv$/)
      const bruto = await readFile((await archivo.path())!, 'utf8')
      expect(bruto.charCodeAt(0), 'BOM UTF-8 para que Excel lea las tildes').toBe(0xfeff)
      expect(bruto.endsWith('\r\n')).toBe(true)
      const [encabezado, ...filas] = parsearCsv(bruto.slice(1))
      expect(encabezado).toEqual(['Fecha', 'Cuenta banco', 'Cuenta corriente', 'Cargo/Abono', 'Tipo', 'Cod. auxiliar', 'RUT', 'Nombre',
        'Tipo documento', 'N° documento', 'Cuenta contable', 'Monto', 'Glosa', 'N° doc. banco'])
      expect(filas).toHaveLength(3)
      for (const f of filas) expect(f, `fila con ${encabezado.length} columnas: ${f.join('|')}`).toHaveLength(encabezado.length)
      const col = (n: string) => encabezado.indexOf(n)
      // Montos enteros (sin separador de miles ni decimales) y sumas por sentido = lo que dice la bandeja.
      for (const f of filas) expect(f[col('Monto')]).toMatch(/^\d+$/)
      const suma = (s: string) => filas.filter((f) => f[col('Cargo/Abono')] === s).reduce((a, f) => a + Number(f[col('Monto')]), 0)
      expect(suma('A')).toBe(1_666_000)
      expect(suma('C')).toBe(12_500)
      expect(filas[0].slice(0, 6)).toEqual(['02/12/2026', '1-1-01-02', 'CTA-PRUEBA', 'A', 'Cliente', '11111111'])
      expect(filas[0][col('Cuenta contable')]).toBe('1-1-04')
      expect(filas[0][col('N° documento')]).toBe('9001')
      // «;» y comillas dentro de un texto van entre comillas y vuelven intactos.
      expect(filas[1][col('Nombre')]).toBe('DISTRIBUIDORA "FICTICIA"; LTDA')
      expect(filas[1][col('Glosa')]).toBe('TRANSF; DISTRIBUIDORA · pago parcial')
      expect(bruto).toContain('"DISTRIBUIDORA ""FICTICIA""; LTDA"')
      expect(filas[2]).toEqual(['03/12/2026', '1-1-01-02', 'CTA-PRUEBA', 'C', 'Cuenta', '', '', '', '', '', '4-2-01-05', '12500', 'COMISION MANTENCION', '55'])
      expect(erroresJs).toEqual([])
    })
})

// ══ Estados de pago ═════════════════════════════════════════════════════════

test.describe('estados de pago', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    await conSesion()
  })

  test('error del servidor al crear el link y al anular: lo dice y el motivo escrito se conserva', async ({ page, fake, erroresJs }) => {
    montarEstadosPago(fake)
    fake.rpcs.rpc_estado_pago_enviar = errorServidor('No se pudo crear el link (prueba)')
    fake.rpcs.rpc_estado_pago_anular = errorServidor('No se pudo anular (prueba)')
    await page.goto('/dashboard/finanzas/estados-pago/')
    await page.getByRole('button', { name: 'Ver estado de pago CTR-FICT-A' }).click()
    const detalle = page.getByRole('dialog', { name: /CTR-FICT-A/ })
    await detalle.getByRole('button', { name: /Enviar al cliente/ }).click()
    await page.getByRole('button', { name: 'Sí, crear link' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'No se pudo crear el link (prueba)' })).toBeVisible()
    await expect(detalle.getByLabel('Link del estado de pago')).toHaveCount(0)

    await detalle.getByRole('button', { name: /^Anular$/ }).click()
    const anular = detalle.getByRole('group', { name: 'Anular estado de pago' })
    await anular.getByLabel('Motivo (queda en el historial)').fill('Contrato terminado anticipadamente (prueba)')
    await anular.getByRole('button', { name: 'Anular', exact: true }).click()
    await page.getByRole('button', { name: 'Sí, anular' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'No se pudo anular (prueba)' })).toBeVisible()
    await expect(anular.getByLabel('Motivo (queda en el historial)')).toHaveValue('Contrato terminado anticipadamente (prueba)')
    expect(fake.rpcLlamadas('rpc_estado_pago_anular')).toHaveLength(1)
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })

  test('la lista no carga (500): mensaje claro y ningún botón de dinero', async ({ page, fake, erroresJs }) => {
    fake.rpcs.rpc_estado_pago_lista = errorServidor('Base en mantención (prueba)')
    await page.goto('/dashboard/finanzas/estados-pago/')
    await expect(page.getByText('No se pudo cargar: Base en mantención (prueba)')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: /^Generar|Archivo para Softland/ })).toHaveCount(0)
    expect(fake.rpcLlamadas('rpc_estado_pago_fuga')).toHaveLength(0)
    expect(erroresJs).toEqual([])
  })

  test('doble clic en «crear link» y en «Generar mes»: UNA llamada', async ({ page, fake, erroresJs }) => {
    montarEstadosPago(fake)
    await lento(page, 'rpc_estado_pago_enviar')
    await lento(page, 'rpc_estado_pago_generar_mes')
    const enviar = contarPedidos(page, 'rpc_estado_pago_enviar')
    const generar = contarPedidos(page, 'rpc_estado_pago_generar_mes')
    await page.goto('/dashboard/finanzas/estados-pago/')
    await page.getByRole('button', { name: 'Ver estado de pago CTR-FICT-A' }).click()
    const detalle = page.getByRole('dialog', { name: /CTR-FICT-A/ })
    await detalle.getByRole('button', { name: /Enviar al cliente/ }).dblclick()
    await page.getByRole('button', { name: 'Sí, crear link' }).dblclick()
    await expect(detalle.getByLabel('Link del estado de pago')).toHaveValue(new RegExp(`/estado-pago/${TOKEN}/$`))
    await detalle.getByRole('button', { name: 'Cerrar' }).first().click()
    await expect(detalle).toHaveCount(0)

    await page.getByRole('button', { name: /^Generar (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)/ }).dblclick()
    await expect(page.getByText(/1 estado\(s\) de pago generados/)).toBeVisible()
    expect({ enviar: enviar.n, generar: generar.n }).toEqual({ enviar: 1, generar: 1 })
    expect(erroresJs).toEqual([])
  })

  test('validaciones: ajuste con monto inválido o sin motivo, anular sin motivo y UF ilegible no llegan al servidor',
    async ({ page, fake }) => {
      montarEstadosPago(fake)
      await page.goto('/dashboard/finanzas/estados-pago/')
      await page.getByRole('button', { name: 'Ver estado de pago CTR-FICT-A' }).click()
      const detalle = page.getByRole('dialog', { name: /CTR-FICT-A/ })
      await detalle.getByRole('button', { name: /Ajuste/ }).click()
      const ajuste = detalle.getByRole('group', { name: 'Ajuste manual' })
      const montoAj = ajuste.getByLabel('Monto neto ($)')
      for (const malo of ['abc', '-5000', '0', '']) {
        await montoAj.fill(malo)
        await ajuste.getByRole('button', { name: 'Agregar ajuste' }).click()
        await expect(page.getByRole('alert').filter({ hasText: 'Escriba el monto' }).last()).toBeVisible()
      }
      await montoAj.fill('50.000')
      await ajuste.getByLabel('Motivo (lo verá el cliente)').fill('  ab ')
      await ajuste.getByRole('button', { name: 'Agregar ajuste' }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'Escriba el motivo (lo verá el cliente)' })).toBeVisible()
      expect(fake.rpcLlamadas('rpc_estado_pago_ajuste')).toHaveLength(0)
      // Con todo bien, el descuento viaja NEGATIVO y con el motivo.
      await ajuste.getByLabel('Motivo (lo verá el cliente)').fill('Descuento acordado por demora (prueba)')
      await ajuste.getByRole('button', { name: 'Agregar ajuste' }).click()
      await expect(page.getByText('Ajuste agregado')).toBeVisible()
      expect(fake.rpcLlamadas('rpc_estado_pago_ajuste')[0].cuerpo).toMatchObject({ p_id: EP_A, p_monto: -50_000, p_motivo: 'Descuento acordado por demora (prueba)' })

      // Anular: el botón no se habilita con menos de 5 letras.
      await detalle.getByRole('button', { name: /^Anular$/ }).click()
      const anular = detalle.getByRole('group', { name: 'Anular estado de pago' })
      await anular.getByLabel('Motivo (queda en el historial)').fill('   abcd   ')
      await expect(anular.getByRole('button', { name: 'Anular', exact: true })).toBeDisabled()
      expect(fake.rpcLlamadas('rpc_estado_pago_anular')).toHaveLength(0)
      await detalle.getByRole('button', { name: 'Cerrar' }).first().click()

      // Sin UF oficial: se pide a mano; texto ilegible no genera.
      let intentos = 0
      fake.rpcs.rpc_estado_pago_generar_mes = (a) => {
        intentos++
        if (a.p_valor_uf == null) throw { code: 'P0001', message: 'Sin UF oficial para el 30-11-2026 (prueba).' }
        return { generados: 1, saltados: [] }
      }
      await page.getByRole('button', { name: /^Generar (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)/ }).click()
      const uf = page.getByRole('dialog', { name: 'Falta la UF oficial' })
      await uf.getByLabel('Valor UF ($)').fill('no sé')
      await uf.getByRole('button', { name: 'Generar' }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'Escriba el valor de la UF' })).toBeVisible()
      await uf.getByLabel('Valor UF ($)').fill('999')
      await uf.getByRole('button', { name: 'Generar' }).click()
      expect(intentos).toBe(1)
      await uf.getByLabel('Valor UF ($)').fill('39.876,54')
      await uf.getByRole('button', { name: 'Generar' }).click()
      await expect(page.getByText(/1 estado\(s\) de pago generados/)).toBeVisible()
      expect(intentos).toBe(2)
      expect(fake.rpcLlamadas('rpc_estado_pago_generar_mes')[1].cuerpo).toMatchObject({ p_valor_uf: 39876.54 })
    })

  test('HES faltante: de dos aprobados sale SOLO el que tiene su HES, y el archivo no lo trae', async ({ page, fake, erroresJs }) => {
    montarEstadosPago(fake, { estadoA: 'aprobado', hesB: false })
    await page.goto('/dashboard/finanzas/estados-pago/')
    await expect(page.getByText('1 aprobado(s) esperan la HES/OC del cliente: no salen en el archivo para Softland hasta agregarla.')).toBeVisible()
    await page.getByRole('button', { name: /Archivo para Softland \(1\)/ }).click()
    const descarga = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Sí, descargar' }).click()
    const contenido = await readFile((await (await descarga).path())!, 'utf8')
    expect((fake.rpcLlamadas('rpc_estado_pago_exportar')[0].cuerpo as { p_ids: string[] }).p_ids).toEqual([EP_A])
    const [, ...filas] = parsearCsv(contenido.slice(1))
    expect(filas).toHaveLength(1)
    expect(contenido).toContain('CTR-FICT-A')
    expect(contenido).not.toContain('ZZZZ-22')
    expect(erroresJs).toEqual([])
  })

  test('archivo para Softland del estado de pago: doble clic = un pedido; IVA, totales, factura 1 de 2 y referencias cuadran',
    async ({ page, fake, erroresJs }) => {
      montarEstadosPago(fake) // A borrador, B aprobado con HES → sale B (dividido en 2 facturas por HES)
      await lento(page, 'rpc_estado_pago_exportar')
      const pedidos = contarPedidos(page, 'rpc_estado_pago_exportar')
      await page.goto('/dashboard/finanzas/estados-pago/')
      await page.getByRole('button', { name: /Archivo para Softland \(1\)/ }).click()
      const descarga = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Sí, descargar' }).dblclick()
      const archivo = await descarga
      await expect(page.getByText('Archivo con 2 fila(s) descargado')).toBeVisible()
      expect(pedidos.n).toBe(1)
      expect(archivo.suggestedFilename()).toMatch(/^softland-estados-pago-\d{4}-\d{2}-\d{4}-\d{2}-\d{2}-provisional\.csv$/)
      const bruto = await readFile((await archivo.path())!, 'utf8')
      expect(bruto.charCodeAt(0)).toBe(0xfeff)
      const [enc, ...filas] = parsearCsv(bruto.slice(1))
      const refs = [1, 2, 3, 4].flatMap((i) => [`Ref${i} tipo`, `Ref${i} folio`, `Ref${i} fecha`, `Ref${i} posición`])
      expect(enc).toEqual(['RUT cliente', 'Cod. auxiliar', 'Cliente', 'Fecha', 'Glosa', 'CECO', 'Neto', 'IVA 19%', 'Total', 'Factura', ...refs, 'Más referencias'])
      expect(filas).toHaveLength(2)
      const c = (n: string) => enc.indexOf(n)
      for (const f of filas) {
        expect(f).toHaveLength(enc.length)
        const [neto, iva, total] = [Number(f[c('Neto')]), Number(f[c('IVA 19%')]), Number(f[c('Total')])]
        expect(iva, 'IVA = 19 % del neto').toBe(Math.round(neto * 0.19))
        expect(neto + iva, 'neto + IVA = total').toBe(total)
        expect(f[c('Cliente')]).toBe('CLIENTE "FICTICIO"; SPA')
        expect(f[c('Fecha')]).toBe('06/12/2026')
        expect(f[c('Ref1 tipo')]).toBe('802')
      }
      // Las dos facturas suman exactamente el estado de pago aprobado (3.332.000 = 2.800.000 + 532.000).
      expect(filas.reduce((a, f) => a + Number(f[c('Total')]), 0)).toBe(3_332_000)
      expect(filas.reduce((a, f) => a + Number(f[c('Neto')]), 0)).toBe(2_800_000)
      expect(filas.map((f) => f[c('Factura')])).toEqual(['1 de 2', '2 de 2'])
      expect(filas.map((f) => [f[c('Ref1 folio')], f[c('Ref1 fecha')], f[c('Ref1 posición')]])).toEqual([['1000001', '02/12/2026', '10'], ['1000002', '03/12/2026', '']])
      expect(filas.map((f) => f[c('CECO')])).toEqual(['EQ-91', 'EQ-92'])
      expect(erroresJs).toEqual([])
    })
})

// ══ Página pública del estado de pago ══════════════════════════════════════

test.describe('estado de pago: página pública', () => {
  for (const [motivo, texto] of [
    ['no_existe', 'Este link no existe. Pida uno nuevo a Pillado Empresas.'],
    ['vencido', 'Este link venció. Pida uno nuevo a Pillado Empresas.'],
    ['revocado', 'Este link fue reemplazado o anulado. Pida el link vigente a Pillado Empresas.'],
  ] as const) {
    test(`link ${motivo}: mensaje correcto y ningún dato`, async ({ page, fake, erroresJs }) => {
      fake.rpcs.rpc_estado_pago_publico = () => ({ ok: false, motivo })
      await page.goto(`/estado-pago/${TOKEN}/`)
      await expect(page.getByText(texto)).toBeVisible()
      await expect(page.getByText(/\$\s?\d/)).toHaveCount(0)
      await expect(page.getByRole('heading')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Aprobar|Observar/ })).toHaveCount(0)
      expect(fake.rpcLlamadas('rpc_estado_pago_responder')).toHaveLength(0)
      expect(erroresJs).toEqual([])
    })
  }

  test('token con forma inválida y servidor caído: no muestra datos ni se rompe', async ({ page, fake, erroresJs }) => {
    montarPublico(fake)
    await page.goto('/estado-pago/abc%27%3B--/')
    await expect(page.getByText('Este link no existe. Pida uno nuevo a Pillado Empresas.')).toBeVisible()
    fake.rpcs.rpc_estado_pago_publico = errorServidor('Servicio no disponible (prueba)')
    await page.goto(`/estado-pago/${TOKEN}/`)
    await expect(page.getByText('Servicio no disponible (prueba)')).toBeVisible()
    await expect(page.getByText(/\$\s?\d/)).toHaveCount(0)
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })

  for (const estado of ['aprobado', 'observado'] as const) {
    test(`ya respondido (${estado}): muestra la respuesta y no deja responder de nuevo`, async ({ page, fake }) => {
      const s = montarPublico(fake, estado)
      s.respuesta = { nombre: 'Encargada Ficticia', comentario: estado === 'observado' ? 'Faltan 2 días de taller' : null }
      await page.goto(`/estado-pago/${TOKEN}/`)
      await expect(page.getByRole('status').filter({ hasText: estado === 'aprobado' ? 'Estado de pago aprobado' : 'Estado de pago observado' })).toBeVisible()
      await expect(page.getByText(/Por Encargada Ficticia/)).toBeVisible()
      await expect(page.getByRole('button', { name: /^(Aprobar|Observar)$/ })).toHaveCount(0)
      await expect(page.getByRole('region', { name: 'Su respuesta' })).toHaveCount(0)
      expect(fake.rpcLlamadas('rpc_estado_pago_responder')).toHaveLength(0)
    })
  }

  test('validaciones: observar sin comentario y nombre corto no envían; error del servidor conserva lo escrito; doble clic = un envío',
    async ({ page, fake, erroresJs }) => {
      const s = montarPublico(fake)
      await page.goto(`/estado-pago/${TOKEN}/`)
      await page.getByRole('button', { name: 'Observar' }).click()
      await page.getByLabel('Su nombre y cargo').fill('Jo')
      await page.getByRole('button', { name: 'Enviar observación' }).click()
      await expect(page.getByRole('region', { name: 'Su respuesta' }).getByRole('alert')).toHaveText('Escriba su nombre y cargo')
      await page.getByLabel('Su nombre y cargo').fill('Encargada Ficticia, administradora')
      await page.getByLabel('¿Qué hay que corregir?').fill('   ')
      await page.getByRole('button', { name: 'Enviar observación' }).click()
      await expect(page.getByRole('region', { name: 'Su respuesta' }).getByRole('alert')).toHaveText('Escriba qué hay que corregir')
      expect(fake.rpcLlamadas('rpc_estado_pago_responder')).toHaveLength(0)

      const bueno = fake.rpcs.rpc_estado_pago_responder
      fake.rpcs.rpc_estado_pago_responder = errorServidor('No pudimos guardar su respuesta (prueba)')
      await page.getByLabel('¿Qué hay que corregir?').fill('Faltan 2 días de taller en ZZZZ-11')
      await page.getByRole('button', { name: 'Enviar observación' }).click()
      await expect(page.getByRole('region', { name: 'Su respuesta' }).getByRole('alert')).toHaveText('No pudimos guardar su respuesta (prueba)')
      await expect(page.getByLabel('Su nombre y cargo')).toHaveValue('Encargada Ficticia, administradora')
      await expect(page.getByLabel('¿Qué hay que corregir?')).toHaveValue('Faltan 2 días de taller en ZZZZ-11')

      fake.rpcs.rpc_estado_pago_responder = bueno
      await lento(page, 'rpc_estado_pago_responder')
      const envios = contarPedidos(page, 'rpc_estado_pago_responder')
      await page.getByRole('button', { name: 'Enviar observación' }).dblclick()
      await expect(page.getByRole('status').filter({ hasText: 'Estado de pago observado' })).toBeVisible()
      expect(envios.n).toBe(1)
      expect(s.respuesta).toEqual({ nombre: 'Encargada Ficticia, administradora', comentario: 'Faltan 2 días de taller en ZZZZ-11' })
      expect(erroresJs).toEqual([])
    })

  test('sin señal: aprobar no se envía, lo dice en palabras y no pierde el nombre; con señal se aprueba una vez',
    async ({ page, fake, modoAvion, erroresJs }) => {
      montarPublico(fake)
      await page.goto(`/estado-pago/${TOKEN}/`)
      await expect(page.getByRole('heading', { name: 'CLIENTE FICTICIO SPA' })).toBeVisible()
      await page.getByRole('button', { name: 'Aprobar' }).click()
      await page.getByLabel('Su nombre y cargo').fill('Encargada Ficticia')
      await modoAvion(true)
      await page.getByRole('button', { name: 'Confirmar aprobación' }).click()
      await expect(page.getByRole('region', { name: 'Su respuesta' }).getByRole('alert')).toHaveText('Sin conexión: su respuesta no se envió. Revise su señal o internet e intente de nuevo.')
      await expect(page.getByLabel('Su nombre y cargo')).toHaveValue('Encargada Ficticia')
      expect(fake.rpcLlamadas('rpc_estado_pago_responder')).toHaveLength(0)
      await modoAvion(false)
      await page.getByRole('button', { name: 'Confirmar aprobación' }).click()
      await expect(page.getByRole('status').filter({ hasText: 'Estado de pago aprobado' })).toBeVisible()
      expect(fake.rpcLlamadas('rpc_estado_pago_responder')).toHaveLength(1)
      expect(erroresJs).toEqual([])
    })
})

// ══ Tarifas de arriendo ═════════════════════════════════════════════════════

test.describe('tarifas de arriendo', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    montarTarifas(fake)
    await conSesion()
  })

  async function abrirNuevaTarifa(page: import('@playwright/test').Page) {
    await page.goto('/dashboard/comercial/tarifas/')
    await page.getByLabel('Contrato').selectOption(CTR_T)
    await page.getByRole('button', { name: 'Nueva tarifa' }).click()
    return page.getByRole('dialog', { name: 'Nueva tarifa · CTR-TARIFA' })
  }

  test('validaciones de monto: vacío, letras, cero o negativo no se guardan', async ({ page, fake }) => {
    const modal = await abrirNuevaTarifa(page)
    for (const malo of ['', 'abc', '0', '-150000']) {
      await modal.getByLabel(/^Valor mensual/).fill(malo)
      await modal.getByRole('button', { name: 'Guardar tarifa' }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'Escriba el valor de la tarifa' }).last()).toBeVisible()
    }
    expect(fake.rpcLlamadas('rpc_tarifa_guardar')).toHaveLength(0)
  })

  test('error del servidor: lo dice y el modal conserva lo escrito; doble clic al reintentar = una tarifa', async ({ page, fake, erroresJs }) => {
    fake.rpcs.rpc_tarifa_guardar = errorServidor('Ya existe una tarifa desde esa fecha (prueba)')
    const modal = await abrirNuevaTarifa(page)
    await modal.getByLabel(/^Valor mensual/).fill('3.500.000')
    await modal.getByLabel('Motivo / referencia').fill('Reajuste IPC (prueba)')
    await modal.getByRole('button', { name: 'Guardar tarifa' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Ya existe una tarifa desde esa fecha (prueba)' })).toBeVisible()
    await expect(modal.getByLabel(/^Valor mensual/)).toHaveValue('3.500.000')
    await expect(modal.getByLabel('Motivo / referencia')).toHaveValue('Reajuste IPC (prueba)')

    fake.rpcs.rpc_tarifa_guardar = () => ({ id: 't-nueva' })
    await lento(page, 'rpc_tarifa_guardar')
    const pedidos = contarPedidos(page, 'rpc_tarifa_guardar')
    await modal.getByRole('button', { name: 'Guardar tarifa' }).dblclick()
    await expect(page.getByText('Tarifa guardada')).toBeVisible()
    await expect(modal).toHaveCount(0)
    expect(pedidos.n).toBe(1)
    expect((fake.rpcLlamadas('rpc_tarifa_guardar').at(-1)!.cuerpo as { p: Record<string, unknown> }).p)
      .toMatchObject({ contrato_id: CTR_T, valor: 3_500_000, moneda: 'CLP', modalidad: 'mensual', motivo: 'Reajuste IPC (prueba)' })
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })

  test('terminar con fecha anterior al inicio: el rechazo se ve y la fecha escrita queda para corregir', async ({ page, fake }) => {
    await page.goto('/dashboard/comercial/tarifas/')
    await page.getByLabel('Contrato').selectOption(CTR_T)
    await page.getByRole('button', { name: 'Terminar' }).click()
    await page.getByLabel('Último día').fill('2026-05-01')
    await page.getByRole('button', { name: 'Terminar' }).click()
    await page.getByRole('button', { name: 'Sí, terminar' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'La fecha de término no puede ser anterior al inicio (01-06-2026).' })).toBeVisible()
    await expect(page.getByLabel('Último día')).toHaveValue('2026-05-01')
    expect(fake.rpcLlamadas('rpc_tarifa_cerrar')).toHaveLength(1)
  })

  test('el panel no carga (500): mensaje claro', async ({ page, fake, erroresJs }) => {
    fake.rpcs.rpc_tarifas_panel = errorServidor('Sin conexión con la base (prueba)')
    await page.goto('/dashboard/comercial/tarifas/')
    await expect(page.getByText('No se pudo cargar: Sin conexión con la base (prueba)')).toBeVisible({ timeout: 20_000 })
    expect(fake.rpcLlamadas('rpc_reglas_referencia_lista')).toHaveLength(0)
    expect(erroresJs).toEqual([])
  })
})
