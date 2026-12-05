// ============================================================================
// Resultado por equipo / contrato / cliente / faena (MIG769)
// ----------------------------------------------------------------------------
// La base calcula cada equipo (fn_resultado_mes_calcular). Aquí van las reglas
// que la pantalla aplica encima, puras y con pruebas: agrupar, ordenar, el
// semáforo y la cuadratura con el total de Softland.
// Las fórmulas son espejo de la SQL: si cambian allá, cambian aquí.
// ============================================================================

export type EquipoResultado = {
  activo_id: string
  patente: string | null
  codigo: string | null
  tipo_equipo: string | null
  faena_id: string | null
  faena: string | null
  contrato_id: string | null
  contrato: string | null
  contrato_nombre: string | null
  cliente: string | null
  ingreso_facturado: number
  ingreso_estimado: number
  ingreso: number
  ingreso_es_estimado: boolean
  n_facturas: number
  costo_mantencion: number
  costo_combustible: number
  costo_total: number
  margen: number
  margen_pct: number | null
  horas: number
  costo_hora: number | null
  dias_cobrables: number
  dias_disponibles: number
  utilizacion_tiempo: number | null
  valor_equipo: number | null
  ingreso_anual: number
  margen_anual: number
  utilizacion_dinero: number | null
  payback_anios: number | null
}

export type TotalesResultado = {
  ingresos: {
    total_softland: number
    equipos_tabla: number
    sin_equipo: number
    sin_patente: number
    patente_no_sicom: number
    estimado_no_facturado: number
    cobertura_pct: number | null
    sin_equipo_por_cliente: { cliente: string; monto: number }[]
  }
  costos: {
    total_softland: number
    equipos_tabla: number
    sin_equipo: number
    sin_equipo_por_area: { area: string; monto: number }[]
  }
}

const r1 = (n: number) => Math.round(n * 10) / 10

/** Margen % sobre el ingreso; sin ingreso positivo no hay porcentaje. */
export function margenPct(ingreso: number, costo: number): number | null {
  return ingreso > 0 ? r1(((ingreso - costo) * 100) / ingreso) : null
}

/** Utilización de tiempo: días cobrables (A/C) ÷ días disponibles (sin S/V). */
export function utilizacionTiempo(cobrables: number, disponibles: number): number | null {
  return disponibles > 0 ? r1((cobrables * 100) / disponibles) : null
}

/** Utilización $: ingreso anual ÷ valor del equipo. Sin valor → null («falta valor del equipo»). */
export function utilizacionDinero(ingresoAnual: number, valorEquipo: number | null): number | null {
  return valorEquipo && valorEquipo > 0 ? r1((ingresoAnual * 100) / valorEquipo) : null
}

/** Años para recuperar el equipo con el margen anual. Sin margen positivo no se recupera. */
export function paybackAnios(valorEquipo: number | null, margenAnual: number): number | null {
  return valorEquipo && valorEquipo > 0 && margenAnual > 0 ? r1(valorEquipo / margenAnual) : null
}

export type Semaforo = 'verde' | 'amarillo' | 'rojo' | 'gris'

/** Verde ≥ 25 %, amarillo 0-25 %, rojo pérdida; gris sin ingreso (no se puede juzgar). */
export function semaforoMargen(ingreso: number, margen: number): Semaforo {
  if (ingreso <= 0) return margen < 0 ? 'rojo' : 'gris'
  const p = (margen * 100) / ingreso
  if (p < 0) return 'rojo'
  if (p < 25) return 'amarillo'
  return 'verde'
}

export type Dimension = 'equipo' | 'contrato' | 'cliente' | 'faena'

export type Grupo = {
  clave: string
  nombre: string
  equipos: number
  ingreso: number
  ingreso_estimado: number
  costo_total: number
  costo_combustible: number
  costo_mantencion: number
  margen: number
  margen_pct: number | null
  horas: number
  costo_hora: number | null
  dias_cobrables: number
  dias_disponibles: number
  utilizacion_tiempo: number | null
}

const SIN: Record<Exclude<Dimension, 'equipo'>, string> = {
  contrato: 'Sin contrato', cliente: 'Sin cliente', faena: 'Sin faena',
}

function claveDe(e: EquipoResultado, d: Exclude<Dimension, 'equipo'>): [string, string] {
  if (d === 'contrato') return e.contrato_id ? [e.contrato_id, e.contrato ?? e.contrato_nombre ?? e.contrato_id] : ['', SIN.contrato]
  if (d === 'faena') return e.faena_id ? [e.faena_id, e.faena ?? e.faena_id] : ['', SIN.faena]
  const c = (e.cliente ?? '').trim()
  return c ? [c.toUpperCase(), c] : ['', SIN.cliente]
}

/** Suma los equipos por contrato, cliente o faena y recalcula margen, costo/h y utilización. */
export function agrupar(equipos: EquipoResultado[], d: Exclude<Dimension, 'equipo'>): Grupo[] {
  const m = new Map<string, Grupo>()
  for (const e of equipos) {
    const [clave, nombre] = claveDe(e, d)
    const g = m.get(clave) ?? {
      clave, nombre, equipos: 0, ingreso: 0, ingreso_estimado: 0, costo_total: 0, costo_combustible: 0, costo_mantencion: 0,
      margen: 0, margen_pct: null, horas: 0, costo_hora: null, dias_cobrables: 0, dias_disponibles: 0, utilizacion_tiempo: null,
    }
    g.equipos += 1
    g.ingreso += Number(e.ingreso)
    if (e.ingreso_es_estimado) g.ingreso_estimado += Number(e.ingreso)
    g.costo_total += Number(e.costo_total)
    g.costo_combustible += Number(e.costo_combustible)
    g.costo_mantencion += Number(e.costo_mantencion)
    g.horas += Number(e.horas)
    g.dias_cobrables += Number(e.dias_cobrables)
    g.dias_disponibles += Number(e.dias_disponibles)
    m.set(clave, g)
  }
  return Array.from(m.values()).map((g) => ({
    ...g,
    margen: g.ingreso - g.costo_total,
    margen_pct: margenPct(g.ingreso, g.costo_total),
    costo_hora: g.horas >= 1 ? Math.round(g.costo_total / g.horas) : null,
    utilizacion_tiempo: utilizacionTiempo(g.dias_cobrables, g.dias_disponibles),
  })).sort((a, b) => b.margen - a.margen)
}

export type Cuadratura = {
  ingreso_equipos: number
  ingreso_sin_equipo: number
  ingreso_total: number
  ingreso_cuadra: boolean
  costo_equipos: number
  costo_sin_equipo: number
  costo_total: number
  costo_cuadra: boolean
  margen_total: number
  cobertura_pct: number | null
}

/**
 * Equipos (solo lo FACTURADO, no lo estimado) + «sin equipo» = total Softland.
 * Si no cuadra al peso, algo se perdió en el camino y la pantalla lo avisa.
 */
export function cuadrar(equipos: EquipoResultado[], t: TotalesResultado): Cuadratura {
  const ingEq = equipos.reduce((s, e) => s + Number(e.ingreso_facturado), 0)
  const cosEq = equipos.reduce((s, e) => s + Number(e.costo_total), 0)
  const ingTot = Number(t.ingresos.total_softland)
  const cosTot = Number(t.costos.total_softland)
  const ingSin = Number(t.ingresos.sin_equipo)
  const cosSin = Number(t.costos.sin_equipo)
  return {
    ingreso_equipos: ingEq,
    ingreso_sin_equipo: ingSin,
    ingreso_total: ingTot,
    ingreso_cuadra: Math.abs(ingEq + ingSin - ingTot) < 1,
    costo_equipos: cosEq,
    costo_sin_equipo: cosSin,
    costo_total: cosTot,
    costo_cuadra: Math.abs(cosEq + cosSin - cosTot) < 1,
    margen_total: ingTot - cosTot,
    cobertura_pct: ingTot !== 0 ? r1((ingEq * 100) / ingTot) : null,
  }
}

export type CampoOrden = 'margen' | 'margen_pct' | 'costo_hora' | 'utilizacion_tiempo' | 'ingreso' | 'costo_total'

/** Ordena con los vacíos (null) siempre al final, en cualquier sentido. */
export function ordenar<T extends Partial<Record<CampoOrden, number | null>>>(filas: T[], campo: CampoOrden, asc: boolean): T[] {
  return [...filas].sort((a, b) => {
    const x = a[campo], y = b[campo]
    if (x == null && y == null) return 0
    if (x == null) return 1
    if (y == null) return -1
    return asc ? Number(x) - Number(y) : Number(y) - Number(x)
  })
}
