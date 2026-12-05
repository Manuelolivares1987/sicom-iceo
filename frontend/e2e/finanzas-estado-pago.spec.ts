// Estado de pago (MIG764): generar el mes, ver la línea de descuento por
// indisponibilidad, enviar el link, el cliente aprueba en la página pública y
// sale el archivo para Softland. Sin señal no se genera.
// Datos INVENTADOS (el repositorio es público: nada de clientes ni montos reales).
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { test, expect, sinPantallaDeError } from './fixtures'
import type { FakeSupabase } from './fake-supabase'

const TOKEN = 'a'.repeat(64)
const EP_ID = '33333333-3333-4333-8333-333333333333'
const CTR_ID = '44444444-4444-4444-8444-444444444444'

const LINEAS = [
  { id: 'l1', activo_id: 'act-1', patente: 'AAAA-11', ceco: 'EQ-01', concepto: 'arriendo', glosa: 'Arriendo mensual · 28 días A, 2 días M',
    cantidad: 1, unidad: 'mes', precio_unitario: 3_000_000, monto: 3_000_000, motivo: null, automatica: true, orden: 1,
    origen: { dias_codigo: { A: 28, M: 2 }, fechas_indisponibles: ['2026-11-10', '2026-11-11'], desde: '2026-11-01', hasta: '2026-11-30' } },
  { id: 'l2', activo_id: 'act-1', patente: 'AAAA-11', ceco: 'EQ-01', concepto: 'indisponibilidad',
    glosa: 'Indisponibilidad: 2 día(s) M/T/F descontados (el contrato descuenta desde 24 h)',
    cantidad: 2, unidad: 'día', precio_unitario: 100_000, monto: -200_000, motivo: null, automatica: true, orden: 2,
    origen: { dias_codigo: { A: 28, M: 2 }, fechas_indisponibles: ['2026-11-10', '2026-11-11'] } },
]

function estadoInicial() {
  return { ep: null as null | { estado: string; visto: number; respuesta: null | { nombre: string; at: string } } }
}

test('estado de pago: genera, descuenta la indisponibilidad, envía el link, el cliente aprueba y sale el archivo para Softland',
  async ({ page, fake, conSesion, modoAvion, erroresJs }) => {
    const s = estadoInicial()
    fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Administración' }, null)
    const resumen = () => ({
      id: EP_ID, contrato_id: CTR_ID, contrato: 'CTR-PRUEBA', contrato_nombre: 'Arriendo de prueba', cliente: 'CLIENTE DEMO SPA',
      cod_aux: '11111111', estado: s.ep!.estado, neto: 2_800_000, iva: 532_000, total: 3_332_000, n_avisos: 0, n_patentes: 1,
      enviado_at: null, token_vence: null, visto_veces: s.ep!.visto, respondido_at: null, respuesta_nombre: null,
      exportado_at: null, folios_softland: null, facturado_monto: null, version: 1, generado_at: '2026-12-05T12:00:00Z',
    })
    fake.rpcs.rpc_estado_pago_lista = () => ({
      puede_gestionar: true, periodo: '2026-11-01', hay_tarifas_uf: false,
      estados: s.ep ? [resumen()] : [],
      sin_generar: s.ep ? [] : [{ contrato_id: CTR_ID, contrato: 'CTR-PRUEBA', cliente: 'CLIENTE DEMO SPA' }],
    })
    fake.rpcs.rpc_estado_pago_generar_mes = () => { s.ep = { estado: 'borrador', visto: 0, respuesta: null }; return { generados: 1, saltados: [] } }
    fake.rpcs.rpc_estado_pago_detalle = () => ({
      ...resumen(), rut: '11.111.111-1', periodo: '2026-11-01', valor_uf: null, avisos: [], visto_at: null,
      respuesta_comentario: null, aprobado_por_nombre: s.ep!.respuesta?.nombre ?? null, aprobado_at: s.ep!.respuesta?.at ?? null,
      anulado_motivo: null, link_activo: s.ep!.estado === 'enviado', contacto_nombre: 'Encargada de prueba',
      contacto_email: 'aprobaciones@ejemplo.test', puede_gestionar: true, lineas: LINEAS,
      eventos: [{ evento: 'generado', detalle: null, actor: 'Administración', at: '2026-12-05T12:00:00Z' }],
    })
    fake.rpcs.rpc_estado_pago_enviar = () => { s.ep!.estado = 'enviado'; return { token: TOKEN, vence: '2026-12-20T12:00:00Z' } }
    fake.rpcs.rpc_estado_pago_publico = (args) => {
      if (args.p_token !== TOKEN || !s.ep) return { ok: false, motivo: 'no_existe' }
      s.ep.visto += 1
      return {
        ok: true, estado: s.ep.estado, periodo: '2026-11-01', cliente: 'CLIENTE DEMO SPA', contrato: 'CTR-PRUEBA',
        contrato_nombre: 'Arriendo de prueba', valor_uf: null, neto: 2_800_000, iva: 532_000, total: 3_332_000, vence: '2026-12-20T12:00:00Z',
        respuesta: s.ep.respuesta ? { estado: s.ep.estado, nombre: s.ep.respuesta.nombre, comentario: null, at: s.ep.respuesta.at } : null,
        lineas: LINEAS.map((l) => ({ patente: l.patente, concepto: l.concepto, glosa: l.glosa, cantidad: l.cantidad, unidad: l.unidad,
          precio_unitario: l.precio_unitario, monto: l.monto, motivo: null, desde: null, hasta: null,
          dias_codigo: l.origen.dias_codigo, fechas_indisponibles: l.origen.fechas_indisponibles })),
      }
    }
    fake.rpcs.rpc_estado_pago_responder = (args) => {
      if (args.p_token !== TOKEN || s.ep?.estado !== 'enviado') throw { code: '22023', message: 'Este link ya no admite respuesta.' }
      s.ep.estado = args.p_accion === 'aprobar' ? 'aprobado' : 'observado'
      s.ep.respuesta = { nombre: String(args.p_nombre), at: '2026-12-06T10:00:00Z' }
      return { ok: true, estado: s.ep.estado }
    }
    fake.rpcs.rpc_estado_pago_exportar = (args) => {
      if (JSON.stringify(args.p_ids) !== JSON.stringify([EP_ID])) throw { code: '22023', message: 'ids inesperados' }
      return { filas: [{ estado_pago_id: EP_ID, cod_aux: '11111111', rut: '11.111.111-1', cliente: 'CLIENTE DEMO SPA', fecha: '2026-12-06',
        periodo: '2026-11-01', contrato: 'CTR-PRUEBA', patente: 'AAAA-11', ceco: 'EQ-01', glosa: 'Arriendo 11-2026 AAAA-11 CTR-PRUEBA',
        neto: 2_800_000, iva: 532_000, total: 3_332_000 }] }
    }
    await conSesion()

    await page.goto('/dashboard/finanzas/estados-pago/')
    await expect(page.getByRole('heading', { name: 'Estados de pago' })).toBeVisible()
    await expect(page.getByText(/Con tarifa y sin estado de pago/)).toBeVisible()

    // 1. Generar el mes.
    await page.getByRole('button', { name: /^Generar (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)/ }).click()
    await expect(page.getByText(/1 estado\(s\) de pago generados/)).toBeVisible()
    await expect(page.getByRole('cell', { name: /CTR-PRUEBA/ }).first()).toBeVisible()

    // 2. Detalle: días contados y la línea de descuento aparte.
    await page.getByRole('button', { name: 'Ver estado de pago CTR-PRUEBA' }).click()
    const detalle = page.getByRole('dialog', { name: /CTR-PRUEBA/ })
    const patente = detalle.getByRole('region', { name: 'Patente AAAA-11' })
    await expect(patente.getByText('Días del mes: 28 días A, 2 días M')).toBeVisible()
    await expect(patente.getByText(/Indisponibilidad: 2 día\(s\) M\/T\/F descontados \(el contrato descuenta desde 24 h\)/)).toBeVisible()
    await expect(patente.getByText('-$200.000')).toBeVisible()
    await expect(detalle.getByText('$3.332.000')).toBeVisible()
    await page.screenshot({ path: 'test-results/estado-pago-detalle.png', fullPage: true })

    // 3. Enviar: link para copiar o abrir el correo (SICOM no manda el correo).
    await detalle.getByRole('button', { name: /Enviar al cliente/ }).click()
    await page.getByRole('button', { name: 'Sí, crear link' }).click()
    const link = detalle.getByLabel('Link del estado de pago')
    await expect(link).toHaveValue(new RegExp(`/estado-pago/${TOKEN}/$`))
    await expect(detalle.getByRole('link', { name: /Abrir correo/ })).toHaveAttribute('href', /^mailto:aprobaciones%40ejemplo\.test\?subject=/)
    expect(fake.rpcLlamadas('rpc_estado_pago_enviar')).toHaveLength(1)

    // 4. El cliente abre el link (página pública) y aprueba.
    await page.goto(`/estado-pago/${TOKEN}/`)
    await expect(page.getByRole('heading', { name: 'CLIENTE DEMO SPA' })).toBeVisible()
    await expect(page.getByText(/Indisponibilidad: 2 día\(s\)/)).toBeVisible()
    await expect(page.getByText('$3.332.000')).toBeVisible()
    await page.getByRole('button', { name: 'Aprobar' }).click()
    await page.getByLabel('Su nombre y cargo').fill('Encargada de prueba, administradora de contrato')
    await page.getByRole('button', { name: 'Confirmar aprobación' }).click()
    await expect(page.getByText('Estado de pago aprobado')).toBeVisible()
    await expect(page.getByText(/Por Encargada de prueba, administradora de contrato/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Aprobar' })).toHaveCount(0)
    expect((fake.rpcLlamadas('rpc_estado_pago_responder')[0].cuerpo as { p_accion: string }).p_accion).toBe('aprobar')
    await page.screenshot({ path: 'test-results/estado-pago-publico.png', fullPage: true })

    // 5. Aprobado → archivo para Softland.
    await page.goto('/dashboard/finanzas/estados-pago/')
    await page.getByRole('button', { name: /Archivo para Softland \(1\)/ }).click()
    const descarga = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Sí, descargar' }).click()
    const archivo = await descarga
    expect(archivo.suggestedFilename()).toMatch(/^softland-estados-pago-\d{4}-\d{2}-\d{4}-\d{2}-\d{2}-provisional\.csv$/)
    const contenido = await readFile((await archivo.path())!, 'utf8')
    expect(contenido).toContain('RUT cliente;Cod. auxiliar;Cliente;Fecha;Glosa;CECO;Neto;IVA 19%;Total')
    expect(contenido).toContain('11.111.111-1;11111111;CLIENTE DEMO SPA;06/12/2026;Arriendo 11-2026 AAAA-11 CTR-PRUEBA;EQ-01;2800000;532000;3332000')

    // 6. Sin señal: generar queda deshabilitado y lo dice.
    await modoAvion(true)
    await expect(page.getByRole('button', { name: /Necesita señal/ }).first()).toBeDisabled()
    await modoAvion(false)

    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })

test('estado de pago: el link falso no muestra nada y sin permiso no se ve la lista', async ({ page, fake, conSesion }) => {
  fake.rpcs.rpc_estado_pago_publico = () => ({ ok: false, motivo: 'no_existe' })
  await page.goto(`/estado-pago/${'0'.repeat(64)}/`)
  await expect(page.getByText(/Este link no existe/)).toBeVisible()

  fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Bodega' }, null)
  fake.rpcs.rpc_estado_pago_lista = () => { throw { code: '42501', message: 'Sin permiso para ver los estados de pago.', status: 403 } }
  await conSesion()
  await page.goto('/dashboard/finanzas/estados-pago/')
  await expect(page.getByText(/No tiene permiso para ver los estados de pago/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Generar/ })).toHaveCount(0)
})

// [MIG768] El cliente exige HES en la factura. (A) La escribe al aprobar en el
// link y sale en el archivo con su código. (B) Aprueba sin HES: el archivo NO
// sale hasta que Comercial la agrega en el detalle. Más la lista «Posible
// ingreso no cobrado» (horas GPS vs cobrado). Datos INVENTADOS.
type RefFake = { id: string; tipo: string; numero: string; fecha: string; origen: string }

function montarHes(fake: FakeSupabase) {
  const s = { estado: 'enviado', refs: [] as RefFake[] }
  const regla = { oc: false, hes: true, contrato: false, posicion: false, factura_por_hes: false,
                  tipo_oc: '801', tipo_hes: '802', tipo_contrato: '803', configurada: true }
  const faltan = () => (s.refs.some((r) => r.tipo === 'HES') ? [] : ['Falta la HES del cliente'])
  fake.comoPerfil({ rol: 'administrador', nombre_completo: 'Administración' }, null)
  const resumen = () => ({
    id: EP_ID, contrato_id: CTR_ID, contrato: 'CTR-PRUEBA', contrato_nombre: 'Arriendo de prueba', cliente: 'MINERA DEMO SPA',
    cod_aux: '22222222', estado: s.estado, neto: 2_800_000, iva: 532_000, total: 3_332_000, n_avisos: 0, n_patentes: 1,
    enviado_at: null, token_vence: null, visto_veces: 1, respondido_at: null, respuesta_nombre: null, exportado_at: null,
    folios_softland: null, facturado_monto: null, version: 1, generado_at: '2026-12-05T12:00:00Z', valor_uf: 40_000,
    valor_uf_fuente: 'oficial', referencias_faltan: faltan(),
  })
  fake.rpcs.rpc_estado_pago_lista = () => ({
    puede_gestionar: true, periodo: '2026-11-01', hay_tarifas_uf: true, uf_fin_mes: { fecha: '2026-11-30', valor: 40_000 },
    estados: [resumen()], sin_generar: [],
  })
  fake.rpcs.rpc_estado_pago_fuga = () => ({ periodo: '2026-11-01', tolerancia_horas: 1, alertas: [{
    estado_pago_id: EP_ID, contrato: 'CTR-PRUEBA', estado: s.estado, patente: 'AAAA-11', codigo: 'EQ-01', tipo: 'horas_extra_sin_cobrar',
    sentido: 'no_cobrado', horas: 20, dias: null, monto_estimado: 400_000,
    detalle: 'GPS 300.0 h en el mes; incluidas 186.7 h; cobradas 93.3 h extra' }] })
  fake.rpcs.rpc_estado_pago_detalle = () => ({
    ...resumen(), rut: '22.222.222-2', periodo: '2026-11-01', avisos: [], visto_at: null, respuesta_comentario: null,
    aprobado_por_nombre: 'Jefa de prueba', aprobado_at: '2026-12-06T10:00:00Z', anulado_motivo: null, link_activo: false,
    contacto_nombre: null, contacto_email: null, puede_gestionar: true, lineas: LINEAS,
    valor_uf_fecha: '2026-11-30', valor_uf_motivo: null, regla_uf: 'ultimo_dia', uf_oficial: { fecha: '2026-11-30', valor: 40_000 },
    regla_referencia: regla, referencias: s.refs, referencias_faltan: faltan(), eventos: [],
  })
  fake.rpcs.rpc_estado_pago_publico = (args) => {
    if (args.p_token !== TOKEN) return { ok: false, motivo: 'no_existe' }
    return {
      ok: true, estado: s.estado, periodo: '2026-11-01', cliente: 'MINERA DEMO SPA', contrato: 'CTR-PRUEBA', contrato_nombre: 'Arriendo de prueba',
      valor_uf: 40_000, valor_uf_fecha: '2026-11-30', neto: 2_800_000, iva: 532_000, total: 3_332_000, vence: '2026-12-20T12:00:00Z',
      pide: { oc: false, hes: true, contrato: false, posicion: false, factura_por_hes: false },
      referencias: s.refs.map(({ tipo, numero, fecha }) => ({ tipo, numero, fecha, posicion: null, patentes: [] })),
      respuesta: s.estado === 'aprobado' ? { estado: 'aprobado', nombre: 'Jefa de prueba', comentario: null, at: '2026-12-06T10:00:00Z' } : null,
      lineas: LINEAS.map((l) => ({ patente: l.patente, concepto: l.concepto, glosa: l.glosa, cantidad: l.cantidad, unidad: l.unidad,
        precio_unitario: l.precio_unitario, monto: l.monto, motivo: null, desde: null, hasta: null,
        dias_codigo: l.origen.dias_codigo, fechas_indisponibles: l.origen.fechas_indisponibles })),
    }
  }
  fake.rpcs.rpc_estado_pago_responder = (args) => {
    if (args.p_token !== TOKEN || s.estado !== 'enviado') throw { code: '22023', message: 'Este link ya no admite respuesta.' }
    for (const r of (args.p_referencias as { tipo: string; numero: string; fecha: string }[] | undefined) ?? []) {
      s.refs.push({ id: `r${s.refs.length + 1}`, ...r, origen: 'cliente' })
    }
    s.estado = 'aprobado'
    return { ok: true, estado: 'aprobado', referencias: s.refs.length }
  }
  fake.rpcs.rpc_estado_pago_referencia_guardar = (args) => {
    const p = args.p as { tipo: string; numero: string; fecha: string }
    s.refs.push({ id: `r${s.refs.length + 1}`, tipo: p.tipo, numero: p.numero, fecha: p.fecha, origen: 'sicom' })
    return { ok: true, id: 'r', faltan: faltan() }
  }
  fake.rpcs.rpc_estado_pago_exportar = () => {
    if (faltan().length) throw { code: '22023', message: 'CTR-PRUEBA: Falta la HES del cliente. Agréguelo en el estado de pago antes de exportar.' }
    return { filas: [{ estado_pago_id: EP_ID, cod_aux: '22222222', rut: '22.222.222-2', cliente: 'MINERA DEMO SPA', fecha: '2026-12-06',
      periodo: '2026-11-01', contrato: 'CTR-PRUEBA', patente: 'AAAA-11', ceco: 'EQ-01', glosa: 'Arriendo 11-2026 AAAA-11 CTR-PRUEBA',
      neto: 2_800_000, iva: 532_000, total: 3_332_000, factura: 1, n_facturas: 1,
      referencias: s.refs.map((r) => ({ tipo: r.tipo, codigo: '802', numero: r.numero, fecha: r.fecha, posicion: null })) }] }
  }
  return s
}

async function descargarArchivo(page: Page) {
  await page.getByRole('button', { name: /Archivo para Softland \(1\)/ }).click()
  const descarga = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Sí, descargar' }).click()
  return readFile((await (await descarga).path())!, 'utf8')
}

test('estado de pago: el cliente escribe su HES al aprobar y sale en el archivo para Softland con su código',
  async ({ page, fake, conSesion, erroresJs }) => {
    const s = montarHes(fake)
    await page.goto(`/estado-pago/${TOKEN}/`)
    await expect(page.getByRole('heading', { name: 'MINERA DEMO SPA' })).toBeVisible()
    await page.getByRole('button', { name: 'Aprobar' }).click()
    await expect(page.getByRole('group', { name: 'Datos para la factura' })).toBeVisible()
    await expect(page.getByText(/Para facturar faltará: Falta la HES del cliente/)).toBeVisible()
    await page.getByLabel('N° de HES', { exact: true }).fill('1000001')
    await page.getByLabel('Fecha de HES', { exact: true }).fill('2026-12-02')
    await expect(page.getByText(/Para facturar faltará/)).toHaveCount(0)
    await page.getByLabel('Su nombre y cargo').fill('Jefa de prueba, administradora de contrato')
    await page.getByRole('button', { name: 'Confirmar aprobación' }).click()
    await expect(page.getByText('Estado de pago aprobado')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Referencias para la factura' }).getByText('1000001')).toBeVisible()
    const cuerpo = fake.rpcLlamadas('rpc_estado_pago_responder')[0].cuerpo as { p_referencias: unknown[] }
    expect(cuerpo.p_referencias).toEqual([{ tipo: 'HES', numero: '1000001', fecha: '2026-12-02', posicion: null, patentes: [] }])
    expect(s.refs).toHaveLength(1)

    await conSesion()
    await page.goto('/dashboard/finanzas/estados-pago/')
    await expect(page.getByRole('heading', { name: 'Estados de pago' })).toBeVisible()
    await expect(page.getByText(/esperan la HES\/OC del cliente/)).toHaveCount(0)
    // Posible ingreso no cobrado (horas GPS vs cobrado).
    const fuga = page.getByRole('list', { name: 'Diferencias GPS vs cobrado' })
    await expect(fuga.getByText('Horas extra sin cobrar')).toBeVisible()
    await expect(fuga.getByText('+$400.000')).toBeVisible()
    const contenido = await descargarArchivo(page)
    expect(contenido).toContain('Total;Factura;Ref1 tipo;Ref1 folio;Ref1 fecha;Ref1 posición')
    expect(contenido).toContain('2800000;532000;3332000;1 de 1;802;1000001;02/12/2026;')
    expect(erroresJs).toEqual([])
  })

test('estado de pago: aprobado sin HES no sale en el archivo hasta que Comercial la agrega', async ({ page, fake, conSesion, erroresJs }) => {
  const s = montarHes(fake)
  // El cliente aprueba sin la HES (aún no la tiene).
  await page.goto(`/estado-pago/${TOKEN}/`)
  await page.getByRole('button', { name: 'Aprobar' }).click()
  await page.getByLabel('Su nombre y cargo').fill('Jefa de prueba')
  await page.getByRole('button', { name: 'Confirmar aprobación' }).click()
  await expect(page.getByText('Estado de pago aprobado')).toBeVisible()
  expect(s.refs).toHaveLength(0)

  await conSesion()
  await page.goto('/dashboard/finanzas/estados-pago/')
  await expect(page.getByText('1 aprobado(s) esperan la HES/OC del cliente: no salen en el archivo para Softland hasta agregarla.')).toBeVisible()
  await expect(page.getByText('Falta HES del cliente')).toBeVisible()
  await expect(page.getByRole('button', { name: /Archivo para Softland \(0\)/ })).toBeDisabled()
  expect(fake.rpcLlamadas('rpc_estado_pago_exportar')).toHaveLength(0)

  // Comercial la agrega en el detalle.
  await page.getByRole('button', { name: 'Ver estado de pago CTR-PRUEBA' }).click()
  const detalle = page.getByRole('dialog', { name: /CTR-PRUEBA/ })
  const refs = detalle.getByRole('region', { name: 'Referencias del cliente' })
  await expect(refs.getByRole('alert')).toContainText('No sale en el archivo para Softland')
  await expect(refs.getByRole('alert')).toContainText('Falta la HES del cliente')
  await expect(detalle.getByRole('region', { name: 'Valor de la UF' })).toContainText('oficial, carga automática')
  await refs.getByRole('button', { name: 'Agregar HES / OC' }).click()
  await refs.getByLabel('Número', { exact: true }).fill('1000001')
  await refs.getByLabel('Fecha', { exact: true }).fill('2026-12-02')
  await refs.getByRole('button', { name: 'Guardar' }).click()
  await expect(refs.getByText('Referencias completas')).toBeVisible()
  expect((fake.rpcLlamadas('rpc_estado_pago_referencia_guardar')[0].cuerpo as { p: { numero: string } }).p.numero).toBe('1000001')
  await detalle.getByRole('button', { name: 'Cerrar' }).first().click()

  const contenido = await descargarArchivo(page)
  expect(contenido).toContain(';802;1000001;02/12/2026;')
  expect(erroresJs).toEqual([])
})
