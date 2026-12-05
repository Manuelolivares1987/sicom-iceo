// Resultado por equipo + cierre del mes (MIG769): la tabla por equipo, la línea
// «sin equipo» que hace cuadrar el total de Softland, el detalle de un equipo,
// y el cierre: quien prepara firma y NO puede aprobar; otra persona aprueba y
// el mes queda cerrado. Sin señal, firmar queda deshabilitado.
// Datos INVENTADOS (el repositorio es público: nada de clientes ni montos reales).
import { test, expect, sinPantallaDeError } from './fixtures'

const EQ_BASE = {
  tipo_equipo: 'aljibe', faena_id: 'f1', faena: 'Faena Demo', contrato_id: 'c1', contrato: 'CTR-PRUEBA',
  contrato_nombre: 'Arriendo de prueba', cliente: 'CLIENTE DEMO SPA', ingreso_estimado: 0, ingreso_es_estimado: false,
  valor_equipo: null, utilizacion_dinero: null, payback_anios: null, ingreso_anual: 0, margen_anual: 0,
}
const EQUIPOS = [
  { ...EQ_BASE, activo_id: 'act-1', patente: 'AAAA-11', codigo: 'EQ-01', ingreso_facturado: 900_000, ingreso: 900_000, n_facturas: 1,
    costo_mantencion: 250_000, costo_combustible: 150_000, costo_total: 400_000, margen: 500_000, margen_pct: 55.6,
    horas: 20, costo_hora: 20_000, dias_cobrables: 20, dias_disponibles: 31, utilizacion_tiempo: 64.5 },
  { ...EQ_BASE, activo_id: 'act-2', patente: 'BBBB-22', codigo: 'EQ-02', ingreso_facturado: 0, ingreso: 0, n_facturas: 0,
    costo_mantencion: 120_000, costo_combustible: 0, costo_total: 120_000, margen: -120_000, margen_pct: null,
    horas: 0, costo_hora: null, dias_cobrables: 0, dias_disponibles: 31, utilizacion_tiempo: 0,
    contrato_id: null, contrato: null, contrato_nombre: null, cliente: null },
]
const RESULTADO = {
  periodo: '2026-11-01', calculado_at: '2026-12-05T12:00:00Z', meses_ventana_anual: 11, equipos: EQUIPOS,
  ingresos: { total_softland: 1_200_000, equipos_tabla: 900_000, sin_equipo: 300_000, sin_patente: 300_000, patente_no_sicom: 0,
    estimado_no_facturado: 0, cobertura_pct: 75, sin_equipo_por_cliente: [{ cliente: 'OTRO CLIENTE DEMO', monto: 300_000 }] },
  costos: { total_softland: 1_000_000, equipos_tabla: 520_000, sin_equipo: 480_000,
    sin_equipo_por_area: [{ area: 'taller', monto: 480_000 }] },
  congelado: false, estado_cierre: 'abierto', puede_operar: true, sync: { cxc: null, oc: null },
}

test('resultado por equipo: tabla, «sin equipo» cuadra el total, detalle del equipo y vistas agrupadas',
  async ({ page, fake, conSesion, erroresJs }) => {
    fake.comoPerfil({ rol: 'gerencia', nombre_completo: 'Gerencia Demo' }, null)
    fake.rpcs.rpc_resultado_mes = () => RESULTADO
    fake.rpcs.rpc_resultado_equipo_detalle = () => ({
      equipo: { activo_id: 'act-1', patente: 'AAAA-11', codigo: 'EQ-01', valor_equipo: null },
      facturas: [
        { tipo: 'F', folio: 9001, fecha: '2026-11-30', cliente: 'CLIENTE DEMO SPA', detalle: 'ARRIENDO CAMION ALJIBE - AAAA-11', total: 1_000_000 },
        { tipo: 'N', folio: 9002, fecha: '2026-11-30', cliente: 'CLIENTE DEMO SPA', detalle: 'NC DESCUENTO AAAA-11', total: -100_000 },
      ],
      estado_pago: [],
      costos: [
        { fecha: '2026-11-15', folio: 7001, proveedor: 'PROVEEDOR DEMO', codigo: 'CLUPETPET001', descripcion: 'PETROLEO DIESEL', cc: 'EQ-01', total: 150_000, tipo: 'combustible' },
        { fecha: '2026-11-16', folio: 7002, proveedor: 'PROVEEDOR DEMO', codigo: 'REPFIL0001', descripcion: 'FILTRO DE ACEITE', cc: 'EQ-01', total: 250_000, tipo: 'mantencion' },
      ],
    })
    await conSesion()
    // Escritorio: la tabla completa (costo/h, utilización, utilización $) se ve desde 1024 px.
    await page.setViewportSize({ width: 1366, height: 900 })
    await page.goto('/dashboard/gerencia/resultado/')
    await expect(page.getByRole('heading', { name: 'Resultado por equipo' })).toBeVisible()

    const tabla = page.getByRole('table', { name: /Resultado equipo de/ })
    await expect(tabla.getByRole('rowheader', { name: /AAAA-11/ })).toBeVisible()
    await expect(tabla.getByRole('rowheader', { name: /BBBB-22/ })).toBeVisible()
    await expect(page.getByTestId('cobertura')).toHaveText('75 %')
    // La línea «sin equipo» hace cuadrar: 900.000 + 300.000 = 1.200.000 y 520.000 + 480.000 = 1.000.000.
    await expect(page.getByTestId('sin-equipo-ingreso')).toHaveText('$300.000')
    await expect(page.getByTestId('total-ingreso')).toHaveText('$1.200.000')
    await expect(page.getByTestId('sin-equipo-costo')).toHaveText('$480.000')
    await expect(page.getByTestId('total-costo')).toHaveText('$1.000.000')
    await expect(tabla.getByText('Cuadra con Softland')).toBeVisible()
    await expect(tabla.getByText('falta valor del equipo').first()).toBeVisible()

    // Ordenar por margen: de menor a mayor deja la pérdida arriba.
    await tabla.getByRole('button', { name: 'Margen', exact: true }).click()
    await expect(tabla.getByRole('columnheader', { name: 'Margen', exact: true })).toHaveAttribute('aria-sort', 'ascending')
    await expect(tabla.getByRole('rowheader').first()).toContainText('BBBB-22')

    // Detalle del equipo: facturas (con la nota de crédito) y costos.
    await page.getByRole('button', { name: 'Ver detalle AAAA-11' }).click()
    const detalle = page.getByRole('dialog', { name: 'Detalle AAAA-11' })
    await expect(detalle.getByText('ARRIENDO CAMION ALJIBE - AAAA-11')).toBeVisible()
    await expect(detalle.getByText('NC 9002')).toBeVisible()
    await expect(detalle.getByRole('region', { name: 'Facturas del equipo' }).getByText('$900.000')).toBeVisible()
    await expect(detalle.getByRole('region', { name: 'Costos del equipo' }).getByText('$400.000')).toBeVisible()
    await expect(detalle.getByText(/Falta valor del equipo/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(detalle).toHaveCount(0)

    // Por contrato: el equipo sin contrato queda en su propia fila.
    await page.getByRole('button', { name: 'Por contrato' }).click()
    const porContrato = page.getByRole('table', { name: /Resultado contrato de/ })
    await expect(porContrato.getByRole('rowheader', { name: /CTR-PRUEBA/ })).toBeVisible()
    await expect(porContrato.getByRole('rowheader', { name: /Sin contrato/ })).toBeVisible()
    await page.screenshot({ path: 'test-results/resultado-por-equipo.png', fullPage: true })

    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })

const ITEMS = ['cartola_conciliada', 'rcv_cuadrado', 'estados_pago_facturados', 'recobros_emitidos', 'costos_revisados'] as const
const TITULOS = ['Cartola del banco conciliada', 'Compras del SII (RCV) cuadradas con Softland', 'Estados de pago del mes facturados',
  'Recobros a clientes emitidos', 'Costos del mes revisados']

test('cierre del mes: quien prepara firma y no puede aprobar; otra persona aprueba y queda cerrado',
  async ({ page, fake, conSesion, modoAvion, erroresJs }) => {
    const NOMBRES = { prep: 'Preparadora Demo', rev: 'Revisor Demo' }
    const s = {
      yo: 'prep' as 'prep' | 'rev', estado: 'abierto' as 'abierto' | 'en_revision' | 'cerrado', preparado: null as null | 'prep' | 'rev',
      firmas: {} as Record<string, { por: 'prep' | 'rev'; nota: string | null }>, eventos: [] as { evento: string; item: string | null; detalle: string | null; actor: string; at: string }[],
    }
    const calculado = (item: string) => item === 'costos_revisados'
      ? { estado: 'ok', texto: 'Todas las líneas de OC del mes tienen precio y centro de costo' }
      : { estado: 'pendiente', texto: '2 de 10 movimiento(s) sin conciliar' }
    const evento = (e: string, item: string | null = null, detalle: string | null = null) =>
      s.eventos.unshift({ evento: e, item, detalle, actor: NOMBRES[s.yo], at: '2026-12-05T15:00:00Z' })
    const firmantes = () => Object.values(s.firmas).map((f) => f.por)

    fake.comoPerfil({ rol: 'administrador', nombre_completo: NOMBRES.prep }, null)
    fake.rpcs.rpc_cierre_mes = (a) => ({
      periodo: a.p_periodo, estado: s.estado, preparado_por: s.preparado ? NOMBRES[s.preparado] : null,
      enviado_at: s.preparado ? '2026-12-05T15:00:00Z' : null, aprobado_por: s.estado === 'cerrado' ? NOMBRES.rev : null,
      cerrado_at: s.estado === 'cerrado' ? '2026-12-05T16:00:00Z' : null, reaperturas: 0, puede_operar: true,
      yo_prepare: s.preparado === s.yo || firmantes().includes(s.yo),
      puede_aprobar: s.estado === 'en_revision' && s.preparado !== s.yo && !firmantes().includes(s.yo),
      items: ITEMS.map((item) => ({ item, calculado: calculado(item), firmado_por: s.firmas[item] ? NOMBRES[s.firmas[item].por] : null,
        firmado_at: s.firmas[item] ? '2026-12-05T14:00:00Z' : null, nota: s.firmas[item]?.nota ?? null, firmado_por_mi: s.firmas[item]?.por === s.yo })),
      eventos: s.eventos, meses: [],
    })
    fake.rpcs.rpc_cierre_firmar_item = (a) => {
      const item = String(a.p_item)
      if (s.estado !== 'abierto') throw { code: '55000', message: 'El mes está en revisión: las firmas no se cambian.' }
      if (calculado(item).estado !== 'ok' && !(a.p_nota && String(a.p_nota).length >= 5)) throw { code: '22023', message: 'Escriba una nota.' }
      s.firmas[item] = { por: s.yo, nota: (a.p_nota as string | null) ?? null }; evento('firmado', item, (a.p_nota as string | null) ?? null)
      return { ok: true }
    }
    fake.rpcs.rpc_cierre_enviar_revision = () => {
      if (Object.keys(s.firmas).length < 5) throw { code: '22023', message: 'Faltan ítems por firmar.' }
      s.estado = 'en_revision'; s.preparado = s.yo; evento('enviado'); return { ok: true }
    }
    fake.rpcs.rpc_cierre_aprobar = () => {
      if (s.preparado === s.yo || firmantes().includes(s.yo)) throw { code: '42501', message: 'Usted preparó este cierre: lo aprueba otra persona.' }
      s.estado = 'cerrado'; evento('aprobado'); return { ok: true, estado: 'cerrado' }
    }
    await conSesion()
    await page.goto('/dashboard/finanzas/cierre/')
    await expect(page.getByRole('heading', { name: 'Cierre del mes' })).toBeVisible()
    await expect(page.getByTestId('estado-cierre')).toHaveText('Abierto')
    await expect(page.getByRole('heading', { name: /Calendario Chile/ })).toBeVisible()
    await expect(page.getByRole('list', { name: 'Fechas legales del cierre' }).getByText('F29 (IVA y PPM)')).toBeVisible()
    await expect(page.getByRole('button', { name: /Enviar a revisión/ })).toBeDisabled()

    // 1. La preparadora firma los 5 ítems (los que no están OK exigen nota).
    for (const [i, titulo] of TITULOS.entries()) {
      await page.getByRole('button', { name: `Firmar: ${titulo}` }).click()
      const dialogo = page.getByRole('dialog', { name: `Firmar: ${titulo}` })
      if (i < 4) {
        await dialogo.getByRole('button', { name: 'Firmar', exact: true }).click()
        await expect(page.getByText('Escriba una nota (mínimo 5 letras)').first()).toBeVisible()
        await dialogo.getByLabel('Nota').fill('Diferencias explicadas en planilla de respaldo')
      }
      await dialogo.getByRole('button', { name: 'Firmar', exact: true }).click()
      await expect(dialogo).toHaveCount(0)
      await expect(page.getByRole('listitem', { name: titulo }).getByText(`Firmado por ${NOMBRES.prep}`, { exact: false })).toBeVisible()
    }
    expect(fake.rpcLlamadas('rpc_cierre_firmar_item')).toHaveLength(5)

    // 2. Envía a revisión y NO puede aprobar su propio cierre.
    await page.getByRole('button', { name: /Enviar a revisión/ }).click()
    await page.getByRole('button', { name: 'Sí, enviar' }).click()
    await expect(page.getByTestId('estado-cierre')).toHaveText('En revisión')
    await expect(page.getByText('Usted preparó o firmó este cierre: lo aprueba otra persona con permiso de finanzas.')).toBeVisible()
    await expect(page.getByRole('button', { name: /Aprobar y cerrar/ })).toHaveCount(0)
    expect(fake.rpcLlamadas('rpc_cierre_aprobar')).toHaveLength(0)

    // 3. Otra persona entra y aprueba: queda cerrado.
    s.yo = 'rev'
    fake.comoPerfil({ rol: 'gerencia', nombre_completo: NOMBRES.rev }, null)
    await page.reload()
    await expect(page.getByTestId('estado-cierre')).toHaveText('En revisión')
    await expect(page.getByText(/Usted preparó o firmó este cierre/)).toHaveCount(0)
    // Sin señal no se aprueba.
    await modoAvion(true)
    await expect(page.getByRole('button', { name: /Necesita señal/ }).first()).toBeDisabled()
    await modoAvion(false)
    await page.getByRole('button', { name: /Aprobar y cerrar/ }).click()
    await page.getByRole('button', { name: 'Sí, aprobar y cerrar' }).click()
    await expect(page.getByTestId('estado-cierre')).toHaveText('Cerrado')
    await expect(page.getByText(`Aprobó: ${NOMBRES.rev}`, { exact: false })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Ver el resultado congelado' })).toBeVisible()
    await expect(page.getByRole('list', { name: 'Bitácora del cierre' }).getByText('aprobó y cerró el mes', { exact: false })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Firmar:/ })).toHaveCount(0)
    await page.screenshot({ path: 'test-results/cierre-mes.png', fullPage: true })

    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })

test('sin permiso no se ve ni el resultado ni el cierre', async ({ page, fake, conSesion }) => {
  fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Bodega' }, null)
  fake.rpcs.rpc_resultado_mes = () => { throw { code: '42501', message: 'Sin permiso para ver el resultado y el cierre.', status: 403 } }
  fake.rpcs.rpc_cierre_mes = () => { throw { code: '42501', message: 'Sin permiso para ver el resultado y el cierre.', status: 403 } }
  await conSesion()
  await page.goto('/dashboard/gerencia/resultado/')
  await expect(page.getByText(/No tiene permiso para ver el resultado por equipo/)).toBeVisible()
  await page.goto('/dashboard/finanzas/cierre/')
  await expect(page.getByText(/No tiene permiso para ver el cierre del mes/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Firmar:/ })).toHaveCount(0)
})
