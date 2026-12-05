import { supabase } from '@/lib/supabase'
import type { EquipoResultado, TotalesResultado } from '@/lib/finanzas/resultado'

// ============================================================================
// Resultado por equipo y cierre del mes (MIG769)
// ----------------------------------------------------------------------------
// Todo por RPC: la base calcula y autoriza (fn_resultado_puede_ver /
// fn_cierre_puede_operar). Un 42501 se traduce a «sin permiso», no a una
// lista vacía. Softland es la contabilidad oficial: aquí solo se lee y se cruza.
// ============================================================================

export class SinPermisoResultado extends Error {}

function traducir(error: { code?: string; message: string }): never {
  if (error.code === '42501') throw new SinPermisoResultado(error.message)
  throw new Error(error.message)
}

async function rpc<T>(nombre: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(nombre, args)
  if (error) traducir(error)
  return data as T
}

export type ResultadoMes = TotalesResultado & {
  periodo: string
  calculado_at: string
  meses_ventana_anual: number
  equipos: EquipoResultado[]
  congelado: boolean
  cerrado_at?: string | null
  estado_cierre?: 'abierto' | 'en_revision' | 'cerrado'
  puede_operar: boolean
  sync: { cxc: string | null; oc: string | null }
}

export type DetalleEquipo = {
  equipo: { activo_id: string; patente: string | null; codigo: string | null; valor_equipo: number | null }
  facturas: { tipo: string; folio: number; fecha: string; cliente: string | null; detalle: string | null; total: number }[]
  estado_pago: { estado: string; concepto: string; glosa: string | null; monto: number }[]
  costos: { fecha: string; folio: number | null; proveedor: string | null; codigo: string | null; descripcion: string | null
    cc: string | null; total: number; tipo: 'combustible' | 'mantencion' }[]
}

export const getResultadoMes = (mes: string) => rpc<ResultadoMes>('rpc_resultado_mes', { p_mes: mes })
export const getDetalleEquipo = (mes: string, activoId: string) =>
  rpc<DetalleEquipo>('rpc_resultado_equipo_detalle', { p_mes: mes, p_activo_id: activoId })
export const guardarValorEquipo = (activoId: string, valor: number | null) =>
  rpc<{ ok: true }>('rpc_resultado_valor_equipo', { p_activo_id: activoId, p_valor: valor })

// ─── Cierre ─────────────────────────────────────────────────────────────────
export type EstadoCierre = 'abierto' | 'en_revision' | 'cerrado'
export type ItemCierre = 'cartola_conciliada' | 'rcv_cuadrado' | 'estados_pago_facturados' | 'recobros_emitidos' | 'costos_revisados'
export type EstadoCalculado = 'ok' | 'pendiente' | 'sin_datos' | 'revisar'

export type FilaItem = {
  item: ItemCierre
  calculado: { estado: EstadoCalculado; texto: string }
  firmado_por: string | null
  firmado_at: string | null
  nota: string | null
  firmado_por_mi: boolean | null
}

export type PanelCierre = {
  periodo: string
  estado: EstadoCierre
  preparado_por: string | null
  enviado_at: string | null
  aprobado_por: string | null
  cerrado_at: string | null
  reaperturas: number
  puede_operar: boolean
  yo_prepare: boolean | null
  puede_aprobar: boolean | null
  items: FilaItem[]
  eventos: { evento: string; item: string | null; detalle: string | null; actor: string | null; at: string }[]
  meses: { periodo: string; estado: EstadoCierre }[]
}

export const ITEMS: Record<ItemCierre, { titulo: string; donde: string; href: string }> = {
  cartola_conciliada: { titulo: 'Cartola del banco conciliada', donde: 'Conciliación bancaria', href: '/dashboard/finanzas/conciliacion' },
  rcv_cuadrado: { titulo: 'Compras del SII (RCV) cuadradas con Softland', donde: 'Facturas proveedores', href: '/dashboard/finanzas/proveedores' },
  estados_pago_facturados: { titulo: 'Estados de pago del mes facturados', donde: 'Estados de pago', href: '/dashboard/finanzas/estados-pago' },
  recobros_emitidos: { titulo: 'Recobros a clientes emitidos', donde: 'Recepciones y recobros', href: '/dashboard/flota/recepcion' },
  costos_revisados: { titulo: 'Costos del mes revisados', donde: 'Costos de operación', href: '/dashboard/gerencia/costos' },
}

export const ESTADO_CIERRE: Record<EstadoCierre, { etiqueta: string; clase: string }> = {
  abierto: { etiqueta: 'Abierto', clase: 'bg-gray-100 text-gray-800' },
  en_revision: { etiqueta: 'En revisión', clase: 'bg-amber-100 text-amber-900' },
  cerrado: { etiqueta: 'Cerrado', clase: 'bg-green-100 text-green-900' },
}

export const getCierre = (periodo: string) => rpc<PanelCierre>('rpc_cierre_mes', { p_periodo: periodo })
export const firmarItem = (periodo: string, item: ItemCierre, nota: string | null) =>
  rpc('rpc_cierre_firmar_item', { p_periodo: periodo, p_item: item, p_nota: nota })
export const quitarFirma = (periodo: string, item: ItemCierre) => rpc('rpc_cierre_quitar_firma', { p_periodo: periodo, p_item: item })
export const enviarRevision = (periodo: string) => rpc('rpc_cierre_enviar_revision', { p_periodo: periodo })
export const aprobarCierre = (periodo: string) => rpc('rpc_cierre_aprobar', { p_periodo: periodo })
export const devolverCierre = (periodo: string, motivo: string) => rpc('rpc_cierre_devolver', { p_periodo: periodo, p_motivo: motivo })
export const reabrirCierre = (periodo: string, motivo: string) => rpc('rpc_cierre_reabrir', { p_periodo: periodo, p_motivo: motivo })
