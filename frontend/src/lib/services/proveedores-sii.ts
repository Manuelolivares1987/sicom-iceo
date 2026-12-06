import { supabase } from '@/lib/supabase'
import type { AccionSii, HechosCruce } from '@/lib/finanzas-proveedores'

// ============================================================================
// Facturas de proveedores con el SII (MIG766)
// ----------------------------------------------------------------------------
// Las facturas las sube el agente local database/scripts/sii-sync.ps1 (el
// certificado digital nunca sale del PC de la oficina). Aquí solo se leen y
// se DECIDE: aceptar o reclamar queda en una cola que el agente envía al SII.
// La autorización vive en la base: ver = finanzas/view, decidir = finanzas/approve.
// ============================================================================

export type EstadoDte = 'por_revisar' | 'calza' | 'diferencia' | 'aceptar' | 'reclamar' | 'enviado' | 'tacita'

export type AccionCola = {
  id: string
  accion: string
  estado: 'pendiente' | 'enviado' | 'error'
  motivo: string | null
  solicitado_at: string
  solicitado_por: string | null
  cod_resp: number | null
  glosa_resp: string | null
  enviado_at: string | null
  /** Persona que confirmó el envío de una decisión tomada en simulación. MIG772. */
  confirmado_at?: string | null
  /** Decidida mientras el agente estaba en simulación: no sale al SII hasta que alguien la confirme. MIG772. */
  por_confirmar?: boolean
}

export type DteRecibido = {
  id: string
  rut_emisor: string
  razon_social: string | null
  tipo_dte: number
  folio: number
  fecha_emision: string | null
  fecha_recepcion_sii: string | null
  plazo_vence: string | null
  neto: number
  exento: number
  iva: number
  total: number
  referencias: { tipo: string; folio: string; fecha?: string }[]
  estado: EstadoDte
  estado_sii: string | null
  accion: string | null
  accion_motivo: string | null
  decidido_at: string | null
  cruce: HechosCruce | null
  cruce_estado: 'calza' | 'diferencia' | 'sin_oc' | null
  cruce_razon: string | null
  ultima_accion: AccionCola | null
  /** Trae el XML (o sus referencias). Sin XML el cruce es aproximado. MIG767. */
  tiene_xml?: boolean
  /** true registrada en Softland · false solo en el SII · null sin datos de Softland. MIG767. */
  en_softland?: boolean | null
  /** El XML trae otro total que el RCV del SII (manda el SII). MIG772. */
  xml_no_coincide?: boolean
  xml_total?: number | null
}

export type AgenteSii = {
  modo: 'simulacion' | 'real'
  ambiente: string | null
  equipo: string | null
  version: string | null
  ultimo_latido: string | null
  ultima_descarga: string | null
  ultimo_error: string | null
  /** Desde cuándo el agente envía de verdad al SII (null = simulación). MIG772. */
  modo_real_desde?: string | null
  stats: Record<string, unknown>
}

export type BandejaSii = {
  ahora: string
  puede_decidir: boolean
  agente: AgenteSii | null
  kpi: {
    cerradas: number
    aceptadas_en_plazo: number
    reclamadas_en_plazo: number
    tacitas: number
    monto_en_riesgo: number
    monto_en_riesgo_diferencia: number
    abiertas: number
    sin_oc: number
    por_enviar: number
    solo_sii?: number
    solo_sii_monto?: number
    sin_xml?: number
    softland_sin_rcv?: number
    por_confirmar?: number
    xml_no_coincide?: number
  }
  /** Cruce inverso: en Softland pero no en el RCV del SII (MIG767). */
  softland_sin_rcv?: { cod_aux: string; ttd_cod: string; num_doc: number; fecha: string | null; monto: number; proveedor: string | null }[]
  softland_al?: string | null
  dtes: DteRecibido[]
}

export class SinPermisoProveedores extends Error {}

function traducir(error: { code?: string; message: string }): never {
  if (error.code === '42501') throw new SinPermisoProveedores(error.message)
  throw new Error(error.message)
}

export async function getBandejaSii(dias = 90): Promise<BandejaSii> {
  const { data, error } = await supabase.rpc('rpc_sii_bandeja', { p_dias: dias })
  if (error) traducir(error)
  return data as BandejaSii
}

export async function decidirSii(dteId: string, accion: AccionSii, motivo: string | null) {
  const { data, error } = await supabase.rpc('rpc_sii_decidir', { p_dte_id: dteId, p_accion: accion, p_motivo: motivo })
  if (error) traducir(error)
  return data as { cola_id: string; accion: AccionSii; plazo_vence: string }
}

export async function cancelarSii(colaId: string) {
  const { error } = await supabase.rpc('rpc_sii_cancelar', { p_cola_id: colaId })
  if (error) traducir(error)
}

/** Habilita el envío al SII de decisiones tomadas mientras el agente estaba en simulación (MIG772). */
export async function confirmarEnvioSii(colaIds: string[]) {
  const { data, error } = await supabase.rpc('rpc_sii_confirmar_envio', { p_ids: colaIds })
  if (error) traducir(error)
  return data as { confirmadas: number }
}
