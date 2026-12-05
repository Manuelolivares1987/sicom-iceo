// ============================================================================
// Referencias del cliente (HES / OC / contrato) y UF del período — MIG768
// ----------------------------------------------------------------------------
// Espejo de fn_ep_referencias_faltan, de la división por HES de
// rpc_estado_pago_exportar y de fn_ep_fecha_uf. La base decide (y bloquea el
// archivo para Softland); esto sirve para avisar en pantalla al instante y
// para las pruebas. Si cambia una regla, cambian las dos.
// ============================================================================

export type TipoReferencia = 'OC' | 'HES' | 'CONTRATO'

/** Lo que exige un cliente (cod_aux de Softland). Sin regla cargada = no exige nada. */
export type ReglaReferencia = {
  oc: boolean
  hes: boolean
  contrato: boolean
  posicion: boolean
  factura_por_hes: boolean
  tipo_oc?: string
  tipo_hes?: string
  tipo_contrato?: string
  configurada?: boolean
}

export type Referencia = {
  id?: string
  tipo: TipoReferencia
  numero: string
  fecha: string | null
  posicion?: string | null
  patentes?: string[]
  origen?: 'cliente' | 'sicom'
  ingresado_nombre?: string | null
}

export const REGLA_VACIA: ReglaReferencia = { oc: false, hes: false, contrato: false, posicion: false, factura_por_hes: false }

export const NOMBRE_TIPO: Record<TipoReferencia, string> = { OC: 'Orden de compra (OC)', HES: 'HES', CONTRATO: 'N° de contrato del cliente' }

/** 'AB-CD 12' → 'ABCD12' (igual que fn_ep_norm_patente). */
export function normPatente(p: string | null | undefined): string | null {
  const s = (p ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return s || null
}

export const NUMERO_VALIDO = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$/

function ordenar(refs: Referencia[]): Referencia[] {
  const o: Record<TipoReferencia, number> = { OC: 0, HES: 1, CONTRATO: 2 }
  return refs.map((r, i) => ({ r, i })).sort((a, b) => o[a.r.tipo] - o[b.r.tipo] || a.i - b.i).map((x) => x.r)
}

/**
 * Lo que falta para poder exportar (mismo texto y orden que la base).
 * `patentesLineas`: patentes de las líneas del estado de pago.
 */
export function referenciasFaltan(regla: ReglaReferencia, refs: Referencia[], patentesLineas: (string | null)[]): string[] {
  const f: string[] = []
  const de = (t: TipoReferencia) => refs.filter((r) => r.tipo === t && r.numero.trim() !== '')
  if (regla.oc && de('OC').length === 0) f.push('Falta el N° de OC del cliente')
  if (regla.hes && de('HES').length === 0) f.push('Falta la HES del cliente')
  if (regla.contrato && de('CONTRATO').length === 0) f.push('Falta el N° de contrato del cliente')
  if (regla.posicion) {
    for (const r of [...de('OC'), ...de('HES')]) if (!r.posicion?.trim()) f.push(`${r.tipo} ${r.numero}: falta la posición`)
  }
  const hes = de('HES')
  if (regla.factura_por_hes && hes.length > 1) {
    for (const h of hes) if (!(h.patentes ?? []).length) f.push(`HES ${h.numero}: diga qué patentes cubre (una factura por HES)`)
    const pats = Array.from(new Set(patentesLineas.map(normPatente).filter((p): p is string => !!p))).sort()
    for (const p of pats) {
      const n = hes.filter((h) => (h.patentes ?? []).map(normPatente).includes(p)).length
      if (n === 0) f.push(`Patente ${p} sin HES`)
      else if (n > 1) f.push(`Patente ${p} está en ${n} HES`)
    }
  }
  return f
}

/** ¿El archivo sale dividido en una factura por HES? */
export function seDividePorHes(regla: ReglaReferencia, refs: Referencia[]): boolean {
  return regla.factura_por_hes && refs.filter((r) => r.tipo === 'HES').length > 1
}

/**
 * N° de factura (1..n) de una línea según su patente. Sin división, todo va
 * en la 1. Lo que no tiene patente (p. ej. un ajuste general) va en la 1.
 */
export function facturaDeLinea(regla: ReglaReferencia, refs: Referencia[], patente: string | null): number {
  if (!seDividePorHes(regla, refs)) return 1
  const p = normPatente(patente)
  if (!p) return 1
  const hes = refs.filter((r) => r.tipo === 'HES')
  const i = hes.findIndex((h) => (h.patentes ?? []).map(normPatente).includes(p))
  return i < 0 ? 1 : i + 1
}

/** Referencias que lleva la factura n: todas las OC y contratos, y la HES que le toca (o todas si no se divide). */
export function referenciasDeFactura(regla: ReglaReferencia, refs: Referencia[], factura: number): Referencia[] {
  const dividida = seDividePorHes(regla, refs)
  let nHes = 0
  return ordenar(refs).filter((r) => {
    if (r.tipo !== 'HES') return true
    nHes += 1
    return !dividida || nHes === factura
  })
}

/** Código de tipo (TpoDocRef) con que va cada referencia, según el cliente. */
export function codigoTipo(regla: ReglaReferencia, tipo: TipoReferencia): string {
  if (tipo === 'OC') return regla.tipo_oc ?? '801'
  if (tipo === 'HES') return regla.tipo_hes ?? 'HES'
  return regla.tipo_contrato ?? '803'
}

// ─── UF del período ─────────────────────────────────────────────────────────
export type ReglaUf = 'ultimo_dia' | 'primer_dia' | 'dia_generacion'

export const NOMBRE_REGLA_UF: Record<ReglaUf, string> = {
  ultimo_dia: 'UF del último día del mes',
  primer_dia: 'UF del primer día del mes',
  dia_generacion: 'UF del día en que se genera',
}

/** Fecha (YYYY-MM-DD) cuya UF se usa para el período '2026-11-01'. Igual que fn_ep_fecha_uf. */
export function fechaUfPeriodo(periodo: string, regla: ReglaUf | null | undefined, hoy: string): string {
  const [a, m] = [Number(periodo.slice(0, 4)), Number(periodo.slice(5, 7))]
  if (regla === 'primer_dia') return `${periodo.slice(0, 7)}-01`
  if (regla === 'dia_generacion') return hoy
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return `${periodo.slice(0, 7)}-${String(ultimo).padStart(2, '0')}`
}
