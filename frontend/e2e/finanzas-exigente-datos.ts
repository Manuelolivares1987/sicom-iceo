// Datos y ayudas de las pruebas «exigentes» de contabilidad/finanzas.
// Todo INVENTADO (repositorio público): clientes, RUT, folios y montos de mentira.
// Cada «montar…» deja al Supabase simulado contestando lo que la pantalla
// necesita y devuelve el estado para que la prueba lo revise o lo cambie.
import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'

/** Marca que va dentro de los datos financieros: si aparece en IndexedDB, se guardó algo que no debía. */
export const MARCA = 'MARCA-FINANZAS-5521'

export const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date())
export const masDias = (n: number) => {
  const d = new Date(`${HOY}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10)
}

/** Error del servidor como lo devuelve PostgREST (lo lanza el handler del simulador). */
export const errorServidor = (message = 'Error interno del servidor (prueba)') => () => {
  throw { code: 'XX000', message, status: 500 }
}
export const sinPermiso = (message = 'Sin permiso (prueba).') => () => { throw { code: '42501', message, status: 403 } }

/**
 * La respuesta de esa RPC tarda `ms` (latencia de red simulada, no una espera
 * de la prueba): deja ver si un doble clic alcanza a mandar dos pedidos.
 */
export async function lento(page: Page, rpc: string, ms = 700) {
  await page.route(`**/rest/v1/rpc/${rpc}`, async (route) => {
    await new Promise((r) => setTimeout(r, ms))
    await route.fallback()
  })
}

/** Cuenta los pedidos a esa RPC en el momento en que el navegador los emite (antes de cualquier latencia). */
export function contarPedidos(page: Page, rpc: string): { n: number } {
  const c = { n: 0 }
  page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === `/rest/v1/rpc/${rpc}`) c.n++ })
  return c
}

/** Usuario de finanzas (administrador, sin faena: ve todo el panel). */
export function comoFinanzas(fake: FakeSupabase, nombre = 'Finanzas de Prueba') {
  fake.comoPerfil({ rol: 'administrador', nombre_completo: nombre }, null)
}

// ── CSV para Softland ──────────────────────────────────────────────────────

/** Parser CSV estricto (RFC 4180 con «;»): comillas dobles, «""» y saltos dentro de comillas. */
export function parsearCsv(texto: string, sep = ';'): string[][] {
  const filas: string[][] = []
  let fila: string[] = []
  let celda = ''
  let comillas = false
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { celda += '"'; i++ } else if (c === '"') comillas = false
      else celda += c
    } else if (c === '"') comillas = true
    else if (c === sep) { fila.push(celda); celda = '' }
    else if (c === '\r' && texto[i + 1] === '\n') { fila.push(celda); filas.push(fila); fila = []; celda = ''; i++ }
    else if (c === '\n') throw new Error(`salto de línea sin \\r en la posición ${i}`)
    else celda += c
  }
  if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila) }
  return filas
}

// ── Accesibilidad ──────────────────────────────────────────────────────────

const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
type Violacion = { id: string; impact: string; help: string; nodes: Array<{ html: string }> }

/** axe-core WCAG 2.1 A/AA sobre `alcance`: «serious» y «critical» hacen fallar. */
export async function sinViolacionesGraves(page: Page, nombre: string, alcance = 'body') {
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ content: AXE })
  const v = await page.evaluate(async (sel) => {
    const w = window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<{ violations: unknown[] }> } }
    const r = await w.axe.run(sel, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
    return r.violations
  }, alcance) as Violacion[]
  for (const x of v) {
    console.log(`[a11y] ${nombre} ${x.impact} ${x.id} (${x.nodes.length}) — ${x.help} :: ${x.nodes.slice(0, 2).map((n) => n.html.slice(0, 140)).join(' | ')}`)
  }
  expect(v.filter((x) => x.impact === 'critical' || x.impact === 'serious').map((x) => `${nombre} → ${x.id}: ${x.help} (${x.nodes.length})`)).toEqual([])
}

// ── Pantalla del teléfono ─────────────────────────────────────────────────

/** Sin scroll horizontal: el documento no es más ancho que la pantalla. */
export async function sinScrollHorizontal(page: Page) {
  const m = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth, cliente: document.documentElement.clientWidth,
    culpables: Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
      .slice(0, 5).map((el) => `${el.tagName.toLowerCase()}.${(el.className || '').toString().slice(0, 60)}`),
  }))
  expect(m.scroll, `scrollWidth ${m.scroll} > clientWidth ${m.cliente}; se salen: ${m.culpables.join(' | ')}`).toBeLessThanOrEqual(m.cliente)
}

/** Cada botón de la lista mide al menos 44 px de alto (tamaño de dedo). */
export async function botonesDeDedo(page: Page, botones: import('@playwright/test').Locator) {
  const n = await botones.count()
  expect(n, 'hay botones que medir').toBeGreaterThan(0)
  const chicos: string[] = []
  for (let i = 0; i < n; i++) {
    const b = botones.nth(i)
    if (!(await b.isVisible())) continue
    const caja = await b.boundingBox()
    if (caja && caja.height < 44) chicos.push(`${(await b.innerText()).trim() || (await b.getAttribute('aria-label'))} (${Math.round(caja.height)} px)`)
  }
  expect(chicos, 'botones de menos de 44 px').toEqual([])
}

// ── IndexedDB «sicom-consultas» ───────────────────────────────────────────

export async function guardadoConsultas(page: Page): Promise<{ guardado_at: number; claves: string[]; json: string } | null> {
  return page.evaluate(async () => {
    const dbs = await indexedDB.databases()
    if (!dbs.some((d) => d.name === 'sicom-consultas')) return null
    return new Promise((ok) => {
      const r = indexedDB.open('sicom-consultas')
      r.onerror = () => ok(null)
      r.onsuccess = () => {
        const db = r.result
        if (!db.objectStoreNames.contains('clientes')) { db.close(); ok(null); return }
        const g = db.transaction('clientes').objectStore('clientes').getAll()
        g.onsuccess = () => {
          db.close()
          const filas = g.result as Array<{ guardado_at: number; cliente: { clientState: { queries: Array<{ queryKey: unknown }> } } }>
          ok({
            guardado_at: Math.max(0, ...filas.map((f) => f.guardado_at)),
            claves: filas.flatMap((f) => f.cliente.clientState.queries.map((q) => JSON.stringify(q.queryKey))),
            json: JSON.stringify(filas),
          })
        }
        g.onerror = () => { db.close(); ok(null) }
      }
    })
  })
}

// ── Conciliación bancaria ─────────────────────────────────────────────────

type Mov = Record<string, unknown> & { id: string; monto: number }

export function montarConciliacion(fake: FakeSupabase) {
  const s = {
    abiertos: [
      { id: 'm1', fecha: '2026-12-02', glosa: `DEPOSITO FACTURA 9001 ${MARCA}`, rut: null, num_doc: null, cargo: 0, abono: 1_190_000, monto: 1_190_000, estado: 'sugerido',
        sugerencia: { confianza: 'exacta', motor: 'folio', razon: 'Folio 9001 en la glosa y mismo monto (MINERA FICTICIA NORTE SPA)',
          lineas: [{ destino: 'cxc', cod_aux: '11111111', tipo_doc: 'V1', folio: 9001, monto: 1_190_000, nombre: 'MINERA FICTICIA NORTE SPA' }] } },
      { id: 'm2', fecha: '2026-12-03', glosa: '0111111111 TRANSF DISTRIBUIDORA FICTICIA', rut: '111111111', num_doc: null, cargo: 0, abono: 476_000, monto: 476_000, estado: 'sugerido',
        sugerencia: { confianza: 'alta', motor: 'monto', razon: 'Mismo monto que factura 9002 de DISTRIBUIDORA FICTICIA LTDA',
          cliente: { cod_aux: '22222222', nombre: 'DISTRIBUIDORA FICTICIA LTDA' },
          lineas: [{ destino: 'cxc', cod_aux: '22222222', tipo_doc: 'V1', folio: 9002, monto: 476_000, nombre: 'DISTRIBUIDORA FICTICIA LTDA' }] } },
      { id: 'm3', fecha: '2026-12-03', glosa: 'COMISION MANTENCION', rut: null, num_doc: '55', cargo: 12_500, abono: 0, monto: -12_500, estado: 'pendiente', sugerencia: null },
    ] as Mov[],
    cerrados: [] as Mov[],
    porExportar: 3,
  }
  const bandeja = () => ({
    puede_operar: true,
    cartolas: [{ id: 'c1', cuenta: 'CTA-PRUEBA', cuenta_contable: '1-1-01-02', numero: 7, desde: '2026-12-01', hasta: '2026-12-03',
      saldo_inicial: null, saldo_final: 9_000_000, archivo_nombre: 'cartola-prueba.csv', n_movimientos: 3, n_nuevos: 3,
      subido_at: '2026-12-04T12:00:00Z', subido_por: 'Finanzas de Prueba' }],
    resumen: {
      cuenta: 'CTA-PRUEBA', cuenta_contable: '1-1-01-02', saldo_cartola: 9_000_000, fecha_saldo: '2026-12-03',
      n_total: s.abiertos.length + s.cerrados.length, n_conciliados: s.cerrados.length, n_ignorados: 0, n_abiertos: s.abiertos.length,
      abonos: 1_666_000, abonos_conciliados: 0, cargos: 12_500, cargos_conciliados: 0,
      antiguedad: { '0_7': { n: s.abiertos.length, monto: 0 }, '8_30': { n: 0, monto: 0 }, '31_60': { n: 0, monto: 0 }, mas_60: { n: 0, monto: 0 } },
      por_exportar: s.porExportar,
    },
    abiertos: s.abiertos, cerrados: s.cerrados, reglas: [],
  })
  fake.rpcs.rpc_banco_bandeja = () => bandeja()
  const cerrar = (ids: string[]) => {
    const listos = s.abiertos.filter((m) => ids.includes(m.id))
    s.abiertos = s.abiertos.filter((m) => !ids.includes(m.id))
    s.cerrados.push(...listos.map((m) => ({ ...m, estado: 'conciliado', motivo_ignorado: null, conciliado_at: '2026-12-05T12:00:00Z', conciliado_por: 'Finanzas de Prueba', lineas: [] })))
    return listos.length
  }
  fake.rpcs.rpc_banco_confirmar_lote = (a) => ({ confirmados: cerrar(a.p_ids as string[]), saltados: [] })
  fake.rpcs.rpc_banco_confirmar = (a) => { cerrar([String(a.p_movimiento_id)]); return { grupo: 'g1' } }
  fake.rpcs.rpc_banco_ignorar = (a) => ({ ignorados: cerrar(a.p_ids as string[]) })
  fake.rpcs.rpc_banco_buscar = () => ({
    documentos: [{ cod_aux: '22222222', nombre: 'DISTRIBUIDORA FICTICIA LTDA', tipo_doc: 'V1', folio: 9002, emision: '2026-11-03', vence: '2026-12-03', saldo: 476_000, disponible: 476_000 }],
    auxiliares: [],
  })
  // Tres líneas: dos abonos a clientes y un cargo a cuenta, con una glosa que trae «;» y comillas (debe ir entre comillas).
  fake.rpcs.rpc_banco_exportar = () => {
    const filas = [
      { id: 'l1', fecha: '2026-12-02', cuenta_banco: '1-1-01-02', cuenta_corriente: 'CTA-PRUEBA', sentido: 'abono', destino: 'cxc', cod_aux: '11111111',
        rut: '11.111.111-1', nombre: 'MINERA FICTICIA NORTE SPA', tipo_doc: 'V1', folio: 9001, cuenta_contable: null, monto: 1_190_000,
        glosa: 'DEPOSITO FACTURA 9001', glosa_linea: null, doc_banco: null },
      { id: 'l2', fecha: '2026-12-03', cuenta_banco: '1-1-01-02', cuenta_corriente: 'CTA-PRUEBA', sentido: 'abono', destino: 'cxc', cod_aux: '22222222',
        rut: '22.222.222-2', nombre: 'DISTRIBUIDORA "FICTICIA"; LTDA', tipo_doc: 'V1', folio: 9002, cuenta_contable: null, monto: 476_000.4,
        glosa: 'TRANSF; DISTRIBUIDORA', glosa_linea: 'pago parcial', doc_banco: null },
      { id: 'l3', fecha: '2026-12-03', cuenta_banco: '1-1-01-02', cuenta_corriente: 'CTA-PRUEBA', sentido: 'cargo', destino: 'cuenta', cod_aux: null,
        rut: null, nombre: null, tipo_doc: null, folio: null, cuenta_contable: '4-2-01-05', monto: 12_500, glosa: 'COMISION MANTENCION', glosa_linea: null, doc_banco: '55' },
    ]
    s.porExportar = 0
    return { filas, n: filas.length }
  }
  return s
}

// ── Estados de pago ───────────────────────────────────────────────────────

export const TOKEN = 'b'.repeat(64)
export const EP_A = '55555555-5555-4555-8555-555555555555'
export const EP_B = '66666666-6666-4666-8666-666666666666'
const CTR = '77777777-7777-4777-8777-777777777777'

export const LINEAS_EP = [
  { id: 'l1', activo_id: 'act-1', patente: 'ZZZZ-11', ceco: 'EQ-91', concepto: 'arriendo', glosa: 'Arriendo mensual · 28 días A, 2 días M',
    cantidad: 1, unidad: 'mes', precio_unitario: 3_000_000, monto: 3_000_000, motivo: null, automatica: true, orden: 1,
    origen: { dias_codigo: { A: 28, M: 2 }, fechas_indisponibles: ['2026-11-10', '2026-11-11'] } },
  { id: 'l2', activo_id: 'act-1', patente: 'ZZZZ-11', ceco: 'EQ-91', concepto: 'indisponibilidad', glosa: 'Indisponibilidad: 2 día(s) descontados',
    cantidad: 2, unidad: 'día', precio_unitario: 100_000, monto: -200_000, motivo: null, automatica: true, orden: 2,
    origen: { dias_codigo: { A: 28, M: 2 }, fechas_indisponibles: ['2026-11-10', '2026-11-11'] } },
]

type EstadoEP = 'borrador' | 'enviado' | 'aprobado' | 'observado' | 'facturado' | 'anulado'

/** Dos estados de pago: A (borrador, se trabaja) y B (aprobado). `hesB=false` → B aprobado SIN la HES que exige el cliente. */
export function montarEstadosPago(fake: FakeSupabase, opts: { estadoA?: EstadoEP; hesB?: boolean } = {}) {
  const s = { estadoA: opts.estadoA ?? 'borrador' as EstadoEP, hesB: opts.hesB ?? true, anulado: false }
  const resumen = (id: string) => {
    const a = id === EP_A
    return {
      id, contrato_id: CTR, contrato: a ? 'CTR-FICT-A' : 'CTR-FICT-B', contrato_nombre: 'Arriendo de prueba', cliente: `CLIENTE FICTICIO SPA ${MARCA}`,
      cod_aux: '33333333', estado: a ? s.estadoA : 'aprobado', neto: 2_800_000, iva: 532_000, total: 3_332_000, n_avisos: 0, n_patentes: 1,
      enviado_at: null, token_vence: null, visto_veces: 0, respondido_at: null, respuesta_nombre: null, exportado_at: null,
      folios_softland: null, facturado_monto: null, version: 1, generado_at: '2026-12-05T12:00:00Z',
      referencias_faltan: !a && !s.hesB ? ['Falta la HES del cliente'] : [],
    }
  }
  fake.rpcs.rpc_estado_pago_lista = () => ({
    puede_gestionar: true, periodo: '2026-11-01', hay_tarifas_uf: false,
    estados: [resumen(EP_A), resumen(EP_B)], sin_generar: [{ contrato_id: '88888888-8888-4888-8888-888888888888', contrato: 'CTR-FICT-C', cliente: 'OTRO CLIENTE FICTICIO' }],
  })
  fake.rpcs.rpc_estado_pago_fuga = () => ({ periodo: '2026-11-01', tolerancia_horas: 1, alertas: [] })
  fake.rpcs.rpc_estado_pago_detalle = (a) => ({
    ...resumen(String(a.p_id)), rut: '33.333.333-3', periodo: '2026-11-01', valor_uf: null, avisos: [], visto_at: null,
    respuesta_comentario: null, aprobado_por_nombre: null, aprobado_at: null, anulado_motivo: null, link_activo: false,
    contacto_nombre: 'Encargada Ficticia', contacto_email: 'aprobaciones@ficticio.invalid', puede_gestionar: true, lineas: LINEAS_EP,
    regla_referencia: { oc: false, hes: false, contrato: false, posicion: false, factura_por_hes: false, tipo_oc: '801', tipo_hes: '802', tipo_contrato: '803', configurada: false },
    referencias: [], referencias_faltan: [], eventos: [],
  })
  fake.rpcs.rpc_estado_pago_generar_mes = () => ({ generados: 1, saltados: [] })
  fake.rpcs.rpc_estado_pago_generar = () => ({ id: EP_A })
  fake.rpcs.rpc_estado_pago_enviar = () => { s.estadoA = 'enviado'; return { token: TOKEN, vence: '2026-12-20T12:00:00Z' } }
  fake.rpcs.rpc_estado_pago_ajuste = () => ({ ok: true })
  fake.rpcs.rpc_estado_pago_anular = () => { s.anulado = true; return { ok: true } }
  // Como la base: un id que aún espera su HES no se exporta. El aprobado B (factura por HES) sale en DOS filas
  // (1 de 2 y 2 de 2), con un cliente cuyo nombre trae «;» y comillas; el A, en una.
  fake.rpcs.rpc_estado_pago_exportar = (a) => {
    const ids = a.p_ids as string[]
    const filas: Record<string, unknown>[] = []
    for (const id of ids) {
      const r = resumen(id)
      if (r.estado !== 'aprobado') throw { code: '22023', message: `${r.contrato} no está aprobado.` }
      if (r.referencias_faltan.length) throw { code: '22023', message: `${r.contrato}: Falta la HES del cliente.` }
      const base = { estado_pago_id: id, cod_aux: '33333333', rut: '33.333.333-3', cliente: 'CLIENTE "FICTICIO"; SPA', fecha: '2026-12-06',
        periodo: '2026-11-01', contrato: r.contrato }
      if (id === EP_B) {
        filas.push(
          { ...base, patente: 'ZZZZ-11', ceco: 'EQ-91', glosa: 'Arriendo 11-2026 ZZZZ-11', neto: 1_800_000, iva: 342_000, total: 2_142_000, factura: 1, n_facturas: 2,
            referencias: [{ tipo: 'HES', codigo: '802', numero: '1000001', fecha: '2026-12-02', posicion: '10' }] },
          { ...base, patente: 'ZZZZ-22', ceco: 'EQ-92', glosa: 'Arriendo 11-2026 ZZZZ-22', neto: 1_000_000, iva: 190_000, total: 1_190_000, factura: 2, n_facturas: 2,
            referencias: [{ tipo: 'HES', codigo: '802', numero: '1000002', fecha: '2026-12-03', posicion: null }] })
      } else {
        filas.push({ ...base, patente: 'ZZZZ-11', ceco: 'EQ-91', glosa: 'Arriendo 11-2026 CTR-FICT-A', neto: 2_800_000, iva: 532_000, total: 3_332_000,
          factura: 1, n_facturas: 1, referencias: [] })
      }
    }
    return { filas }
  }
  return s
}

/** Página pública del estado de pago (sin sesión). */
export function montarPublico(fake: FakeSupabase, estado: EstadoEP = 'enviado') {
  const s = { estado, respuesta: null as null | { nombre: string; comentario: string | null } }
  fake.rpcs.rpc_estado_pago_publico = (a) => {
    if (a.p_token !== TOKEN) return { ok: false, motivo: 'no_existe' }
    return {
      ok: true, estado: s.estado, periodo: '2026-11-01', cliente: `CLIENTE FICTICIO SPA`, contrato: 'CTR-FICT-A', contrato_nombre: 'Arriendo de prueba',
      valor_uf: null, neto: 2_800_000, iva: 532_000, total: 3_332_000, vence: '2026-12-20T12:00:00Z',
      respuesta: s.respuesta ? { estado: s.estado, nombre: s.respuesta.nombre, comentario: s.respuesta.comentario, at: '2026-12-06T10:00:00Z' } : null,
      lineas: LINEAS_EP.map((l) => ({ patente: l.patente, concepto: l.concepto, glosa: l.glosa, cantidad: l.cantidad, unidad: l.unidad,
        precio_unitario: l.precio_unitario, monto: l.monto, motivo: null, desde: null, hasta: null,
        dias_codigo: l.origen.dias_codigo, fechas_indisponibles: l.origen.fechas_indisponibles })),
    }
  }
  fake.rpcs.rpc_estado_pago_responder = (a) => {
    if (a.p_token !== TOKEN || s.estado !== 'enviado') throw { code: '22023', message: 'Este link ya no admite respuesta.' }
    s.estado = a.p_accion === 'aprobar' ? 'aprobado' : 'observado'
    s.respuesta = { nombre: String(a.p_nombre), comentario: (a.p_comentario as string | null) ?? null }
    return { ok: true, estado: s.estado }
  }
  return s
}

// ── Tarifas ───────────────────────────────────────────────────────────────

export const CTR_T = '99999999-9999-4999-8999-999999999999'
export function montarTarifas(fake: FakeSupabase) {
  fake.rpcs.rpc_tarifas_panel = () => ({
    puede_editar: true,
    contratos: [{ id: CTR_T, codigo: 'CTR-TARIFA', nombre: 'Arriendo de prueba', cliente: `CLIENTE TARIFA FICTICIO ${MARCA}`, estado: 'activo', n_activos: 2,
      condicion: { cod_aux: '44444444', descuenta_indisponibilidad: true, umbral_horas: 24, modo_umbral: 'total', codigos_indisponible: ['M', 'T', 'F'],
        codigos_facturables: ['A'], prorratea: true, base_dias: 'calendario', incluye_combustible: false, alias_combustible: null, incluye_recobros: false,
        contacto_nombre: 'Contacto Ficticio', contacto_email: 'contacto@ficticio.invalid', notas: null, regla_uf: 'ultimo_dia' } }],
    tarifas: [{ id: 't1', contrato_id: CTR_T, activo_id: 'a1', patente: 'TTTT-11', codigo: 'EQ-T1', modalidad: 'mensual', valor: 3_000_000, moneda: 'CLP',
      minimo_horas_mes: null, horas_incluidas_mes: null, valor_hora_extra: null, tope_monto: null, vigente_desde: '2026-06-01', vigente_hasta: null,
      motivo: 'Anexo ficticio', creado_por: 'Comercial Ficticio', created_at: '2026-06-01T12:00:00Z', cerrado_por: null, cerrado_at: null, vigente: true }],
    activos: [{ id: 'a1', patente: 'TTTT-11', codigo: 'EQ-T1', contrato_id: CTR_T }, { id: 'a2', patente: 'TTTT-22', codigo: 'EQ-T2', contrato_id: CTR_T }],
    sin_tarifa: [{ activo_id: 'a2', patente: 'TTTT-22', codigo: 'EQ-T2', contrato_id: CTR_T, contrato: 'CTR-TARIFA' }],
    clientes_softland: [{ cod_aux: '44444444', nombre: 'CLIENTE TARIFA FICTICIO', rut: '44.444.444-4' }],
  })
  fake.rpcs.rpc_reglas_referencia_lista = () => ({ puede_editar: true, reglas: [] })
  fake.rpcs.rpc_tarifa_guardar = () => ({ id: 't-nueva' })
  fake.rpcs.rpc_tarifa_cerrar = (a) => {
    if (String(a.p_hasta) < '2026-06-01') throw { code: '22023', message: 'La fecha de término no puede ser anterior al inicio (01-06-2026).' }
    return { ok: true }
  }
}

// ── Cobranza y flujo de caja ──────────────────────────────────────────────

const DOCS = [
  { cod_aux: '33333333', rut: '33.333.333-3', cliente: `MINERA FICTICIA SUR SPA`, tipo: 'V1', folio: 7101, emision: '2026-08-01',
    vence: '2026-08-31', monto: 30_000_000, notas_credito: 0, pagado: 0, saldo: 30_000_000, ultimo_pago: null, n_pagos: 0,
    estado: 'vencida', dias_vencida: 96, dias_pago: null, dias_atraso: null, patentes: ['ZZZZ-11'] },
  { cod_aux: '33333333', rut: '33.333.333-3', cliente: 'MINERA FICTICIA SUR SPA', tipo: 'V1', folio: 7102, emision: '2026-09-15',
    vence: '2026-10-15', monto: 12_500_000, notas_credito: 0, pagado: 0, saldo: 12_500_000, ultimo_pago: null, n_pagos: 0,
    estado: 'vencida', dias_vencida: 51, dias_pago: null, dias_atraso: null, patentes: [] },
]

export function montarCobranza(fake: FakeSupabase) {
  fake.rpcs.rpc_cxc_cartera = () => ({
    sincronizado_at: '2026-12-05T10:00:00Z',
    resumen: { facturado: 200_000_000, pagado: 157_500_000, por_vencer: 0, vencido: 42_500_000, n_por_vencer: 0, n_vencido: 2, n_pagada: 20,
      tramos: { '1_30': 0, '31_60': 12_500_000, '61_90': 0, mas_90: 30_000_000 }, credito_a_favor: 0 },
    mensual: [{ mes: '2026-11', facturado: 50_000_000, cobrado: 42_000_000, pendiente: 8_000_000 }],
    clientes: [{ cod_aux: '33333333', rut: '33.333.333-3', cliente: `MINERA FICTICIA SUR SPA`, deuda: 42_500_000, vencido: 42_500_000,
      abiertas: 2, facturas: 8, facturado: 120_000_000, dias_pago_prom: 88, dias_atraso_prom: 58, pagadas_con_dato: 6, max_dias_vencida: 96 }],
    documentos: DOCS, marca: MARCA,
  })
  fake.rpcs.rpc_cxc_cliente = () => ({ cliente: { cod_aux: '33333333', rut: '33.333.333-3', nombre: 'MINERA FICTICIA SUR SPA' }, documentos: DOCS.map((d) => ({ ...d, equipos: [], movimientos: [] })) })
  fake.rpcs.rpc_cobranza_hoy = () => ({
    hoy: HOY, sincronizado_at: '2026-12-05T10:00:00Z',
    llamar_hoy: [{ cod_aux: '33333333', cliente: 'MINERA FICTICIA SUR SPA', rut: '33.333.333-3', deuda: 42_500_000, vencido: 42_500_000,
      n_vencidas: 2, max_dias: 96, puntaje: 1, contactos: { correos: ['tesoreria@ficticia.invalid'], telefono: '+56 2 0000 0000' },
      ultima_gestion: null, promesa: null }],
    promesas_hoy: [], promesas_incumplidas: [], promesas_pendientes: [], sin_correo: [],
    resumen: { deuda: 42_500_000, vencido: 42_500_000, clientes_vencidos: 1, dso: 61, dias_pago: 47.3,
      promesas_pendientes_monto: 0, gestiones_hoy: 0, recordatorios_activos: 0 },
    marca: MARCA,
  })
  fake.rpcs.rpc_cobranza_ficha = () => ({
    cliente: { cod_aux: '33333333', rut: '33.333.333-3', nombre: 'MINERA FICTICIA SUR SPA', email: 'tesoreria@ficticia.invalid', email_dte: null, telefono: null, dia_plazo: 30 },
    contactos: { correos: ['tesoreria@ficticia.invalid'], telefono: '+56 2 0000 0000' }, contactos_extra: [],
    cartera: { deuda: 42_500_000, vencido: 42_500_000, por_vencer: 0, abiertas: 2, facturado: 120_000_000, max_dias_vencida: 96 },
    abiertas: DOCS, dso: { fecha: HOY, cxc: 42_500_000, ventas: 30_000_000, dias_ventana: 90, dso: 128 },
    dso_serie: [{ fecha: '2026-11-30', mes: '2026-11', cxc: 1, ventas: 1, dias_ventana: 90, dso: 120 }],
    dias_pago: { promedio: 88, n: 6, ult90: 80, n_ult90: 2, prev90: 95, tendencia: 'mejora' },
    gestiones: [], promesas: [], recordatorio: { activo: false, escalera: [-3, 1, 15, 30], configurado: false }, puede_gestionar: true,
  })
  fake.rpcs.rpc_cobranza_registrar_promesa = () => ({ gestion_id: 'g1', promesa_id: 'p1', reemplazadas: 0 })
  fake.rpcs.rpc_cobranza_registrar_gestion = () => ({ gestion_id: 'g2' })
}

export function montarFlujoCaja(fake: FakeSupabase) {
  fake.rpcs.rpc_cobranza_flujo_caja = () => ({
    hoy: HOY, desde: HOY, hasta: masDias(83), semanas_n: 12, sincronizado_at: '2026-12-05T10:00:00Z',
    semanas: Array.from({ length: 12 }, (_, i) => ({ inicio: masDias(i * 7), fin: masDias(i * 7 + 6),
      promesa: i === 0 ? 3_000_000 : 0, esperado: i === 2 ? 8_000_000 : 0, en_riesgo: i === 1 ? 12_500_000 : 0, n: 1 })),
    totales: { cartera_abierta: 53_500_000, promesas: 3_000_000, esperado: 8_000_000, en_riesgo_horizonte: 12_500_000,
      en_riesgo_sin_fecha: 30_000_000, fuera_horizonte: 0, control: 53_500_000 },
    detalle: [{ cod_aux: '33333333', cliente: `MINERA FICTICIA SUR SPA ${MARCA}`, folio: 7101, folios: '7101', monto: 30_000_000, fecha: '2026-10-28',
      fuente: 'historial', en_riesgo: true, dias_vencida: 96, donde: 'riesgo_sin_fecha', semana: null }],
  })
}

// ── Facturas de proveedores (SII) ─────────────────────────────────────────

const horas = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString()
export function montarProveedores(fake: FakeSupabase) {
  const dte = (p: Record<string, unknown>) => ({
    rut_emisor: '99000001-K', razon_social: `PROVEEDOR FICTICIO UNO SPA`, tipo_dte: 33, fecha_emision: '2026-12-01',
    fecha_recepcion_sii: horas(-24 * 6), plazo_vence: horas(30), neto: 540_000, exento: 0, iva: 102_600, total: 642_600,
    referencias: [{ tipo: '801', folio: '99002' }], estado: 'diferencia', estado_sii: null, accion: null, accion_motivo: null, decidido_at: null,
    cruce: { via: 'referencia', ref_oc: 99002, num_oc: 99002, oc_estado: 'AP', oc_neto: 500_000, oc_otro_proveedor: false, facturado_otras: 0,
      recibido_valor: 500_000, recepcion_sicom: null, oc_abiertas_proveedor: 0, base: 540_000 },
    cruce_estado: 'diferencia', cruce_razon: null, ultima_accion: null, ...p,
  })
  const bandeja = {
    ahora: new Date().toISOString(), puede_decidir: true,
    agente: { modo: 'produccion', ambiente: 'certificacion', equipo: 'PC-FICTICIO', version: '1.0', ultimo_latido: horas(-1), ultima_descarga: horas(-1), ultimo_error: null, stats: {} },
    kpi: { cerradas: 10, aceptadas_en_plazo: 4, reclamadas_en_plazo: 1, tacitas: 5, monto_en_riesgo: 642_600, monto_en_riesgo_diferencia: 642_600,
      abiertas: 1, sin_oc: 0, por_enviar: 0, solo_sii: 0, solo_sii_monto: 0, sin_xml: 0, softland_sin_rcv: 0 },
    softland_sin_rcv: [], marca: MARCA,
    dtes: [dte({ id: 'd-1002', folio: 1002 })],
  }
  fake.rpcs.rpc_sii_bandeja = () => bandeja
  fake.rpcs.rpc_sii_decidir = (c) => ({ cola_id: 'cola-1', accion: c.p_accion, plazo_vence: horas(30) })
  return bandeja
}

// ── Resultado por equipo y cierre ─────────────────────────────────────────

export function montarResultado(fake: FakeSupabase) {
  const eq = { tipo_equipo: 'aljibe', faena_id: 'f1', faena: 'Faena Ficticia', contrato_id: 'c1', contrato: 'CTR-FICT', contrato_nombre: 'Arriendo',
    cliente: `CLIENTE FICTICIO ${MARCA}`, ingreso_estimado: 0, ingreso_es_estimado: false, valor_equipo: null, utilizacion_dinero: null, payback_anios: null,
    ingreso_anual: 0, margen_anual: 0, activo_id: 'act-9', patente: 'RRRR-11', codigo: 'EQ-R1', ingreso_facturado: 900_000, ingreso: 900_000, n_facturas: 1,
    costo_mantencion: 250_000, costo_combustible: 150_000, costo_total: 400_000, margen: 500_000, margen_pct: 55.6, horas: 20, costo_hora: 20_000,
    dias_cobrables: 20, dias_disponibles: 31, utilizacion_tiempo: 64.5 }
  fake.rpcs.rpc_resultado_mes = () => ({
    periodo: '2026-11-01', calculado_at: '2026-12-05T12:00:00Z', meses_ventana_anual: 11, equipos: [eq],
    ingresos: { total_softland: 900_000, equipos_tabla: 900_000, sin_equipo: 0, sin_patente: 0, patente_no_sicom: 0, estimado_no_facturado: 0, cobertura_pct: 100, sin_equipo_por_cliente: [] },
    costos: { total_softland: 400_000, equipos_tabla: 400_000, sin_equipo: 0, sin_equipo_por_area: [] },
    congelado: false, estado_cierre: 'abierto', puede_operar: true, sync: { cxc: null, oc: null },
  })
  fake.rpcs.rpc_resultado_equipo_detalle = () => ({
    equipo: { activo_id: 'act-9', patente: 'RRRR-11', codigo: 'EQ-R1', valor_equipo: null },
    facturas: [{ tipo: 'F', folio: 9101, fecha: '2026-11-30', cliente: 'CLIENTE FICTICIO', detalle: 'ARRIENDO RRRR-11', total: 900_000 }],
    estado_pago: [],
    costos: [{ fecha: '2026-11-15', folio: 7101, proveedor: 'PROVEEDOR FICTICIO', codigo: 'X1', descripcion: 'FILTRO', cc: 'EQ-R1', total: 400_000, tipo: 'mantencion' }],
  })
  fake.rpcs.rpc_resultado_valor_equipo = () => ({ ok: true })
}

const ITEMS = ['cartola_conciliada', 'rcv_cuadrado', 'estados_pago_facturados', 'recobros_emitidos', 'costos_revisados'] as const
export const TITULOS_CIERRE = ['Cartola del banco conciliada', 'Compras del SII (RCV) cuadradas con Softland', 'Estados de pago del mes facturados',
  'Recobros a clientes emitidos', 'Costos del mes revisados']

/** Cierre del mes. `estado`: abierto (nada firmado) o en_revision (preparó otra persona: yo apruebo). */
export function montarCierre(fake: FakeSupabase, estado: 'abierto' | 'en_revision' = 'abierto') {
  const s = { estado: estado as string, firmados: new Set<string>(estado === 'en_revision' ? ITEMS : []) }
  fake.rpcs.rpc_cierre_mes = (a) => ({
    periodo: a.p_periodo, estado: s.estado, preparado_por: s.estado === 'en_revision' ? 'Otra Persona Ficticia' : null,
    enviado_at: null, aprobado_por: s.estado === 'cerrado' ? 'Finanzas de Prueba' : null, cerrado_at: null, reaperturas: 0, puede_operar: true,
    yo_prepare: false, puede_aprobar: s.estado === 'en_revision',
    items: ITEMS.map((item) => ({ item, calculado: item === 'costos_revisados' ? { estado: 'ok', texto: 'Todo con centro de costo' } : { estado: 'pendiente', texto: `2 de 10 sin cuadrar ${MARCA}` },
      firmado_por: s.firmados.has(item) ? 'Otra Persona Ficticia' : null, firmado_at: s.firmados.has(item) ? '2026-12-05T14:00:00Z' : null,
      nota: null, firmado_por_mi: false })),
    eventos: [], meses: [],
  })
  fake.rpcs.rpc_cierre_firmar_item = (a) => { s.firmados.add(String(a.p_item)); return { ok: true } }
  fake.rpcs.rpc_cierre_aprobar = () => { s.estado = 'cerrado'; return { ok: true, estado: 'cerrado' } }
  fake.rpcs.rpc_cierre_reabrir = () => ({ ok: true })
  fake.rpcs.rpc_cierre_devolver = () => ({ ok: true })
  return s
}
