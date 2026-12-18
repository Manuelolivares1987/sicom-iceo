// ============================================================================
// Recobro con respaldo (MIG782): valores de Softland cargados al camión y las
// fotos de cómo salió. Los precios los pone la base a partir del documento: la
// pantalla solo elige qué líneas se cobran.
// ============================================================================
import { supabase } from '@/lib/supabase'

export type LineaSoftland = {
  clave: string
  fuente: 'bodega' | 'oc'
  fecha: string
  numero: number | null
  /** Proveedor (OC) o glosa (bodega). */
  origen: string | null
  cod_prod: string
  descripcion: string
  cantidad: number
  precio_unit: number
  total: number
  aviso: string | null
  /** Folio del informe que ya la cobró. */
  ya_en: string | null
}

export type ValoresSoftland = {
  desde: string
  centros: string[]
  actualizado: string | null
  lineas: LineaSoftland[]
}

export type RespaldoSalida = {
  auditoria_id: string
  folio: string
  fecha: string
  generales: { descripcion: string; foto_url: string }[]
  hallazgos: Record<string, { resultado: string | null; observacion: string | null; foto_url: string | null }>
}

const SIN_MIGRACION = /PGRST202|could not find the function|does not exist/i

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    if (SIN_MIGRACION.test(`${error.code ?? ''} ${error.message}`)) {
      throw new Error('Los valores de Softland todavía no están habilitados en la base (falta aplicar MIG782).')
    }
    throw new Error(error.message)
  }
  return data as T
}

export async function getValoresSoftland(informeId: string, desde: string | null): Promise<ValoresSoftland> {
  const v = await rpc<ValoresSoftland>('rpc_recobro_softland', { p_informe_id: informeId, p_desde: desde })
  return {
    ...v,
    lineas: (v.lineas ?? []).map((l) => ({
      ...l, cantidad: Number(l.cantidad), precio_unit: Number(l.precio_unit), total: Number(l.total),
    })),
  }
}

export const agregarDesdeSoftland = (informeId: string, claves: string[]) =>
  rpc<number>('rpc_recobro_softland_agregar', { p_informe_id: informeId, p_claves: claves })

export const completarPrecios = (informeId: string) =>
  rpc<number>('rpc_recobro_completar_precios', { p_informe_id: informeId })

/** Informe de salida vigente cuando volvió el camión; null si salió sin él. */
export const getRespaldoSalida = (informeId: string) =>
  rpc<RespaldoSalida | null>('rpc_recobro_respaldo_salida', { p_informe_id: informeId })

/** Se puede marcar: no está cobrada en otro informe ni repetida en bodega. */
export const sePuedeCobrar = (l: LineaSoftland) => !l.ya_en

export const totalElegido = (lineas: LineaSoftland[], elegidas: ReadonlySet<string>) =>
  lineas.reduce((s, l) => (elegidas.has(l.clave) ? s + l.total : s), 0)
