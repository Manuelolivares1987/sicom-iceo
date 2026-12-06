// Conciliación bancaria (MIG762): subir cartola, ver sugerencias, confirmar,
// descargar el archivo para Softland y, sin señal, no poder confirmar.
// Datos INVENTADOS (el repositorio es público: nada de clientes ni montos reales).
import { readFile } from 'node:fs/promises'
import { test, expect, sinPantallaDeError } from './fixtures'

const CSV = [
  'Fecha;Detalle;N° Documento;Cargo;Abono',
  '02-12-2026;DEPOSITO FACTURA 9001;;;1.190.000',
  '03-12-2026;0111111111 TRANSF DISTRIBUIDORA DEMO;;;476.000',
  '03-12-2026;COMISION MANTENCION;55;12.500;',
].join('\r\n')

type Mov = Record<string, unknown> & { id: string; monto: number }

function estadoInicial() {
  return {
    abiertos: [] as Mov[],
    cerrados: [] as Mov[],
    cartolas: [] as Record<string, unknown>[],
    porExportar: 0,
  }
}

function bandeja(s: ReturnType<typeof estadoInicial>) {
  const abonos = [...s.abiertos, ...s.cerrados].reduce((a, m) => a + Math.max(0, m.monto), 0)
  const conc = s.cerrados.reduce((a, m) => a + Math.max(0, m.monto), 0)
  return {
    puede_operar: true,
    cartolas: s.cartolas,
    resumen: {
      cuenta: s.cartolas.length ? 'CTA-PRUEBA' : null, cuenta_contable: '1-1-01-02',
      saldo_cartola: s.cartolas.length ? 9_000_000 : null, fecha_saldo: s.cartolas.length ? '2026-12-03' : null,
      n_total: s.abiertos.length + s.cerrados.length, n_conciliados: s.cerrados.length, n_ignorados: 0,
      n_abiertos: s.abiertos.length, abonos, abonos_conciliados: conc, cargos: 12_500, cargos_conciliados: 0,
      antiguedad: { '0_7': { n: s.abiertos.length, monto: 0 }, '8_30': { n: 0, monto: 0 }, '31_60': { n: 0, monto: 0 }, mas_60: { n: 0, monto: 0 } },
      por_exportar: s.porExportar,
    },
    abiertos: s.abiertos,
    cerrados: s.cerrados,
    reglas: [],
  }
}

test('conciliación: sube la cartola, sugiere, confirma, descarga el archivo para Softland y sin señal no confirma',
  async ({ page, fake, conSesion, modoAvion, erroresJs }) => {
    const s = estadoInicial()
    fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Administración' }, null)
    fake.rpcs.rpc_banco_bandeja = () => bandeja(s)
    fake.rpcs.rpc_banco_cargar_cartola = (args) => {
      const filas = args.p_filas as { fecha: string; glosa: string; monto: number }[]
      const cartola = args.p_cartola as { cuenta: string; archivo_hash: string }
      if (filas.length !== 3 || cartola.cuenta !== 'CTA-PRUEBA' || !/^[0-9a-f]{64}$/.test(cartola.archivo_hash)) {
        throw { code: 'P0001', message: `carga inesperada: ${JSON.stringify(args)}` }
      }
      s.cartolas = [{ id: 'c1', cuenta: 'CTA-PRUEBA', cuenta_contable: '1-1-01-02', numero: null, desde: '2026-12-02', hasta: '2026-12-03',
        saldo_inicial: null, saldo_final: null, archivo_nombre: 'cartola-prueba.csv', n_movimientos: 3, n_nuevos: 3,
        subido_at: '2026-12-05T12:00:00Z', subido_por: 'Administración' }]
      s.abiertos = [
        { id: 'm1', fecha: '2026-12-02', glosa: filas[0].glosa, rut: null, num_doc: null, cargo: 0, abono: 1_190_000, monto: 1_190_000, estado: 'sugerido',
          sugerencia: { confianza: 'exacta', motor: 'folio', regla_usada: 'Folio en la glosa + mismo monto', razon: 'Folio 9001 en la glosa y mismo monto (MINERA EJEMPLO NORTE SPA)',
            lineas: [{ destino: 'cxc', cod_aux: '11111111', tipo_doc: 'V1', folio: 9001, monto: 1_190_000, nombre: 'MINERA EJEMPLO NORTE SPA' }] } },
        { id: 'm2', fecha: '2026-12-03', glosa: filas[1].glosa, rut: '111111111', num_doc: null, cargo: 0, abono: 476_000, monto: 476_000, estado: 'sugerido',
          sugerencia: { confianza: 'alta', motor: 'monto', razon: 'Mismo monto que factura 9002 de DISTRIBUIDORA DEMO LTDA, vence 2 días después',
            lineas: [{ destino: 'cxc', cod_aux: '22222222', tipo_doc: 'V1', folio: 9002, monto: 476_000, nombre: 'DISTRIBUIDORA DEMO LTDA' }] } },
        { id: 'm3', fecha: '2026-12-03', glosa: filas[2].glosa, rut: null, num_doc: '55', cargo: 12_500, abono: 0, monto: -12_500, estado: 'pendiente', sugerencia: null },
        // MIG770: el depósito ya está contabilizado en Softland (no se propone factura abierta).
        { id: 'm4', fecha: '2026-12-03', glosa: '0333333333 TRANSF ARRIENDOS DEMO', rut: '333333333', num_doc: null, cargo: 0, abono: 2_000_000, monto: 2_000_000, estado: 'sugerido',
          sugerencia: { confianza: 'softland', motor: 'softland', regla_usada: 'Ya registrado en Softland',
            razon: 'Softland ya registró este depósito: TE 3122026 del 03-12-2026 por $2.000.000 (ARRIENDOS DEMO SPA), aplicado a la factura 9010. Confírmelo como ya contabilizado.',
            softland: { cpb_ano: 2026, area_cod: 'A1', cpb_num: 'X1', ttd_cod: 'TE', num_doc: 3122026, fecha: '2026-12-03', pks: ['2026/A1/X1/1'] },
            lineas: [{ destino: 'cxc', cod_aux: '33333333', tipo_doc: 'V1', folio: 9010, monto: 2_000_000, nombre: 'ARRIENDOS DEMO SPA' }] } },
      ]
      return { duplicada: false, cartola_id: 'c1', filas: 3, nuevos: 3, repetidos: 0 }
    }
    fake.rpcs.rpc_banco_confirmar_lote = (args) => {
      const ids = args.p_ids as string[]
      const listos = s.abiertos.filter((m) => ids.includes(m.id))
      s.abiertos = s.abiertos.filter((m) => !ids.includes(m.id))
      s.cerrados.push(...listos.map((m) => ({ ...m, estado: 'conciliado', motivo_ignorado: null, conciliado_at: '2026-12-05T12:05:00Z',
        conciliado_por: 'Administración', lineas: ((m.sugerencia as { lineas: unknown[] }).lineas).map((l) => ({ ...(l as object), exportado_at: null })) })))
      s.porExportar += listos.length
      return { confirmados: listos.length, saltados: [] }
    }
    fake.rpcs.rpc_banco_confirmar_softland = (args) => {
      const ids = args.p_ids as string[]
      const marcados = s.abiertos.filter((m) => ids.includes(m.id) && (m.sugerencia as { confianza: string }).confianza === 'softland')
      s.abiertos = s.abiertos.filter((m) => !marcados.includes(m))
      // Ya contabilizado: no suma «por exportar».
      s.cerrados.push(...marcados.map((m) => ({ ...m, estado: 'conciliado', motivo_ignorado: null, conciliado_at: '2026-12-05T12:06:00Z',
        conciliado_por: 'Administración', lineas: ((m.sugerencia as { lineas: unknown[] }).lineas).map((l) => ({ ...(l as object), exportado_at: null, motor: 'softland' })) })))
      return { confirmados: marcados.length, saltados: [] }
    }
    fake.rpcs.rpc_banco_exportar = () => {
      const filas = s.cerrados.filter((m) => m.id !== 'm4').map((m) => ({
        id: `l-${m.id}`, fecha: m.fecha, cuenta_banco: '1-1-01-02', cuenta_corriente: 'CTA-PRUEBA', sentido: 'abono', destino: 'cxc',
        cod_aux: '11111111', rut: '11.111.111-1', nombre: 'MINERA EJEMPLO NORTE SPA', tipo_doc: 'V1', folio: 9001,
        cuenta_contable: null, monto: m.monto, glosa: m.glosa, glosa_linea: null, doc_banco: null,
      }))
      s.porExportar = 0
      return { filas, n: filas.length }
    }
    await conSesion()

    await page.goto('/dashboard/finanzas/conciliacion/')
    await expect(page.getByRole('heading', { name: 'Conciliación bancaria' })).toBeVisible()
    await expect(page.getByText(/Suba la cartola de Santander/)).toBeVisible()

    // 1. Subir la cartola (CSV inventado): vista previa leída en el navegador.
    await page.locator('#archivo-cartola').setInputFiles({ name: 'cartola-prueba.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV, 'utf8') })
    const previa = page.getByRole('dialog', { name: 'Subir cartola' })
    await expect(previa).toBeVisible()
    await expect(previa.getByText(/3 movimientos: 2 abonos/)).toBeVisible()
    await previa.getByLabel('Cuenta corriente').fill('CTA-PRUEBA')
    await previa.getByRole('button', { name: /Subir y buscar coincidencias/ }).click()
    await expect(page.getByText('3 movimientos leídos: 3 nuevos.')).toBeVisible()

    // 2. Las 3 columnas con la razón en palabras.
    const listos = page.getByRole('region', { name: /Listos para confirmar/ })
    const revisar = page.getByRole('region', { name: /Revisar/ })
    const sinPista = page.getByRole('region', { name: /Sin pista/ })
    await expect(listos.getByText('Folio 9001 en la glosa y mismo monto (MINERA EJEMPLO NORTE SPA)')).toBeVisible()
    await expect(revisar.getByText(/Mismo monto que factura 9002 de DISTRIBUIDORA DEMO LTDA, vence 2 días después/)).toBeVisible()
    await expect(sinPista.getByText('COMISION MANTENCION')).toBeVisible()
    await expect(listos.getByText('Regla: Folio en la glosa + mismo monto')).toBeVisible()
    const yaSoftland = page.getByRole('region', { name: /Ya en Softland/ })
    await expect(yaSoftland.getByText('Ya en Softland', { exact: true })).toBeVisible()
    await expect(yaSoftland.getByText(/Softland ya registró este depósito: TE 3122026/)).toBeVisible()
    // Lo ya contabilizado no se cuela entre los exactos ni en revisar.
    await expect(listos.getByText(/ARRIENDOS DEMO/)).toHaveCount(0)
    await expect(revisar.getByText(/ARRIENDOS DEMO/)).toHaveCount(0)
    await page.screenshot({ path: 'test-results/conciliacion-bandeja.png', fullPage: true })

    // 3. Confirmar los exactos en lote (con diálogo, es dinero).
    await listos.getByRole('button', { name: /Confirmar todos/ }).click()
    await page.getByRole('button', { name: 'Sí, confirmar' }).click()
    await expect(page.getByText('1 conciliaciones confirmadas.')).toBeVisible()
    await expect(listos.getByText('Nada aquí.')).toBeVisible()
    expect(fake.rpcLlamadas('rpc_banco_confirmar_lote')).toHaveLength(1)
    expect((fake.rpcLlamadas('rpc_banco_confirmar_lote')[0].cuerpo as { p_ids: string[] }).p_ids).toEqual(['m1'])

    // 3b. «Ya en Softland»: se marca como contabilizado (con diálogo) y no suma al archivo.
    await yaSoftland.getByRole('button', { name: /Marcar todos/ }).click()
    await page.getByRole('button', { name: 'Sí, marcar' }).click()
    await expect(page.getByText('1 depósito(s) marcados como ya contabilizados en Softland.')).toBeVisible()
    await expect(page.getByRole('region', { name: /Ya en Softland/ })).toHaveCount(0)
    expect((fake.rpcLlamadas('rpc_banco_confirmar_softland')[0].cuerpo as { p_ids: string[] }).p_ids).toEqual(['m4'])

    // 4. Archivo para Softland: se descarga el CSV (formato provisional).
    await page.getByRole('button', { name: /Archivo para Softland \(1\)/ }).click()
    const descarga = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Sí, descargar' }).click()
    const archivo = await descarga
    expect(archivo.suggestedFilename()).toMatch(/^softland-conciliacion-\d{4}-\d{2}-\d{2}-provisional\.csv$/)
    const contenido = await readFile((await archivo.path())!, 'utf8')
    expect(contenido).toContain('Fecha;Cuenta banco;Cuenta corriente')
    expect(contenido).toContain('02/12/2026;1-1-01-02;CTA-PRUEBA;A;Cliente;11111111')
    expect(contenido).toContain(';V1;9001;')
    expect((fake.rpcLlamadas('rpc_banco_exportar')[0].cuerpo as { p_marcar: boolean }).p_marcar).toBe(true)

    // 5. Sin señal: confirmar queda deshabilitado y lo dice.
    await modoAvion(true)
    const confirmarSinSenal = revisar.getByRole('button', { name: /Necesita señal/ })
    await expect(confirmarSinSenal).toBeVisible()
    await expect(confirmarSinSenal).toBeDisabled()
    await expect(page.getByRole('button', { name: /Necesita señal/ }).first()).toBeDisabled()
    await modoAvion(false)

    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })

test('conciliación: sin permiso de finanzas no ve nada', async ({ page, fake, conSesion }) => {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Jefe de Taller' }, null)
  fake.rpcs.rpc_banco_bandeja = () => { throw { code: '42501', message: 'Sin permiso para ver finanzas.', status: 403 } }
  await conSesion()
  await page.goto('/dashboard/finanzas/conciliacion/')
  await expect(page.getByText(/No tiene permiso para ver la conciliación bancaria/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Subir cartola/ })).toHaveCount(0)
})
