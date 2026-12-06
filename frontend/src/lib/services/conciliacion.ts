import { supabase } from '@/lib/supabase'
import type { FilaCartola, EncabezadoCartola } from '@/lib/finanzas/cartola-parser'
import type { LineaExportada } from '@/lib/finanzas/formato-softland-provisional'

// ============================================================================
// Conciliación bancaria (MIG762)
// ----------------------------------------------------------------------------
// Todo pasa por RPC SECURITY DEFINER que verifican el permiso de finanzas:
// un 42501 es «no autorizado», no una bandeja vacía. Es dinero: nada de esto
// se guarda en el equipo ni se encola sin señal.
// ============================================================================

// 'softland' (MIG770): el depósito ya está registrado en Softland; se confirma
// como ya contabilizado y no sale en el archivo de carga.
export type Confianza = 'exacta' | 'alta' | 'media' | 'pista' | 'softland'
export type Destino = 'cxc' | 'proveedor' | 'cuenta'

export type LineaConciliacion = {
  destino: Destino
  cod_aux?: string | null
  tipo_doc?: string | null
  folio?: number | null
  proveedor_id?: string | null
  cuenta_contable?: string | null
  monto: number
  glosa?: string | null
  nombre?: string | null
  disponible?: number
  emision?: string | null
  vence?: string | null
  motor?: string | null
}

export type Sugerencia = {
  confianza: Confianza
  motor: string
  razon: string
  lineas: LineaConciliacion[]
  alternativas?: LineaConciliacion[][]
  cliente?: { cod_aux: string; nombre: string }
  regla_id?: string | null
  /** La regla en palabras (MIG770): «Folio en la glosa + mismo monto», «Ya registrado en Softland»… */
  regla_usada?: string | null
  /** Pago de Softland que ya registró el depósito (solo confianza 'softland'). */
  softland?: { cpb_ano: number; area_cod: string; cpb_num: string; ttd_cod: string; num_doc: number | null; fecha: string; pks: string[] }
}

export type MovimientoAbierto = {
  id: string
  fecha: string
  glosa: string
  rut: string | null
  num_doc: string | null
  cargo: number
  abono: number
  monto: number
  estado: 'pendiente' | 'sugerido'
  sugerencia: Sugerencia | null
}

export type MovimientoCerrado = {
  id: string
  fecha: string
  glosa: string
  rut: string | null
  cargo: number
  abono: number
  monto: number
  estado: 'conciliado' | 'ignorado'
  motivo_ignorado: string | null
  conciliado_at: string | null
  conciliado_por: string | null
  lineas: (LineaConciliacion & { exportado_at: string | null })[]
}

export type Tramo = { n: number; monto: number }

export type Bandeja = {
  puede_operar: boolean
  cartolas: {
    id: string; cuenta: string; cuenta_contable: string; numero: number | null; desde: string | null; hasta: string | null
    saldo_inicial: number | null; saldo_final: number | null; archivo_nombre: string | null
    n_movimientos: number; n_nuevos: number; subido_at: string; subido_por: string | null
  }[]
  resumen: {
    cuenta: string | null; cuenta_contable: string | null; saldo_cartola: number | null; fecha_saldo: string | null
    n_total: number; n_conciliados: number; n_ignorados: number; n_abiertos: number
    abonos: number; abonos_conciliados: number; cargos: number; cargos_conciliados: number
    antiguedad: { '0_7': Tramo; '8_30': Tramo; '31_60': Tramo; mas_60: Tramo }
    por_exportar: number
  }
  abiertos: MovimientoAbierto[]
  cerrados: MovimientoCerrado[]
  reglas: {
    id: string; nombre: string | null; tipo_patron: 'rut' | 'glosa' | 'contiene' | 'regex'; patron: string
    sentido: 'abono' | 'cargo' | 'ambos'; destino: Destino; cod_aux: string | null; cuenta_contable: string | null
    glosa_contable: string | null; origen: 'usuario' | 'aprendida'; veces_usada: number; ultima_vez: string | null
    nombre_destino: string | null
  }[]
}

export type DocumentoAbierto = {
  cod_aux: string; nombre: string; tipo_doc: string; folio: number
  emision: string | null; vence: string | null; saldo: number; disponible: number
}
export type Auxiliar = { cod_aux: string; rut: string | null; nombre: string | null; es_cliente: boolean | null }

export class SinPermisoFinanzas extends Error {}

function traducir(error: { code?: string; message: string }): never {
  if (error.code === '42501') throw new SinPermisoFinanzas(error.message)
  throw new Error(error.message)
}

async function rpc<T>(nombre: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(nombre, args)
  if (error) traducir(error)
  return data as T
}

export const getBandeja = () => rpc<Bandeja>('rpc_banco_bandeja')

export const cargarCartola = (
  cartola: EncabezadoCartola & { archivo_nombre: string; archivo_hash: string; cuenta: string },
  filas: FilaCartola[],
) => rpc<{ duplicada: boolean; cartola_id: string; filas: number; nuevos: number; repetidos?: number }>(
  'rpc_banco_cargar_cartola', { p_cartola: cartola, p_filas: filas })

export const volverASugerir = () => rpc<{ revisados: number }>('rpc_banco_sugerir')

export const confirmar = (movimientoId: string, lineas: LineaConciliacion[], aprender = true) =>
  rpc<{ grupo: string }>('rpc_banco_confirmar', {
    p_movimiento_id: movimientoId,
    // Solo lo que la base necesita (sin nombre/disponible/vence de la vista).
    p_lineas: lineas.map(({ destino, cod_aux, tipo_doc, folio, proveedor_id, cuenta_contable, monto, glosa }) =>
      ({ destino, cod_aux: cod_aux ?? null, tipo_doc: tipo_doc ?? null, folio: folio ?? null,
         proveedor_id: proveedor_id ?? null, cuenta_contable: cuenta_contable ?? null, monto, glosa: glosa ?? null })),
    p_aprender: aprender,
  })

export const confirmarLote = (ids: string[]) =>
  rpc<{ confirmados: number; saltados: { id: string; motivo: string }[] }>('rpc_banco_confirmar_lote', { p_ids: ids })

/** «Ya registrado en Softland»: concilia sin pasar por el archivo de carga. */
export const confirmarSoftland = (ids: string[]) =>
  rpc<{ confirmados: number; saltados: { id: string; motivo: string }[] }>('rpc_banco_confirmar_softland', { p_ids: ids })

export const deshacer = (movimientoId: string, motivo?: string) =>
  rpc<{ ya_exportado: boolean }>('rpc_banco_deshacer', { p_movimiento_id: movimientoId, p_motivo: motivo ?? null })

export const ignorar = (ids: string[], motivo: string) =>
  rpc<{ ignorados: number }>('rpc_banco_ignorar', { p_ids: ids, p_motivo: motivo })

export const buscar = (texto: string, monto?: number) =>
  rpc<{ documentos: DocumentoAbierto[]; auxiliares: Auxiliar[] }>('rpc_banco_buscar', { p_texto: texto, p_monto: monto ?? null })

export const guardarRegla = (regla: {
  nombre?: string; tipo_patron: 'rut' | 'glosa' | 'contiene' | 'regex'; patron: string
  sentido: 'abono' | 'cargo' | 'ambos'; destino: Destino; cod_aux?: string | null; cuenta_contable?: string | null; glosa_contable?: string | null
}) => rpc<{ id: string }>('rpc_banco_regla_guardar', { p_regla: regla })

export const desactivarRegla = (id: string) => rpc<{ ok: boolean }>('rpc_banco_regla_desactivar', { p_id: id })

export const exportar = (opts: { desde?: string | null; hasta?: string | null; incluirExportados?: boolean; marcar?: boolean } = {}) =>
  rpc<{ filas: LineaExportada[]; n: number }>('rpc_banco_exportar', {
    p_desde: opts.desde ?? null, p_hasta: opts.hasta ?? null,
    p_incluir_exportados: opts.incluirExportados ?? false, p_marcar: opts.marcar ?? true,
  })

// ── Bandeja: las 3 columnas mentales ───────────────────────────────────────

export type Columna = 'listos' | 'ya_softland' | 'revisar' | 'sin_pista'

/**
 * «Listos» = solo coincidencias EXACTAS (un único candidato); «Ya en Softland» =
 * el depósito ya está contabilizado allá; «Revisar» = sugerencias; el resto sin pista.
 */
export function columnaDe(m: Pick<MovimientoAbierto, 'estado' | 'sugerencia'>): Columna {
  const c = m.sugerencia?.confianza
  if (m.estado === 'sugerido' && c === 'exacta') return 'listos'
  if (m.estado === 'sugerido' && c === 'softland') return 'ya_softland'
  if (m.estado === 'sugerido' && (c === 'alta' || c === 'media')) return 'revisar'
  return 'sin_pista'
}

export function agrupar<T extends Pick<MovimientoAbierto, 'estado' | 'sugerencia'>>(lista: T[]): Record<Columna, T[]> {
  const r: Record<Columna, T[]> = { listos: [], ya_softland: [], revisar: [], sin_pista: [] }
  for (const m of lista) r[columnaDe(m)].push(m)
  return r
}

/** Porcentaje conciliado (por cantidad, sin contar lo ignorado). */
export function pctConciliado(r: Pick<Bandeja['resumen'], 'n_total' | 'n_conciliados' | 'n_ignorados'>): number {
  const base = r.n_total - r.n_ignorados
  return base > 0 ? Math.round((r.n_conciliados / base) * 1000) / 10 : 0
}

/** Suma de las líneas que el usuario armó vs el monto del movimiento. */
export function diferencia(monto: number, lineas: Pick<LineaConciliacion, 'monto'>[]): number {
  const suma = lineas.reduce((a, l) => a + (Number(l.monto) || 0), 0)
  return Math.round((Math.abs(monto) - suma) * 100) / 100
}
