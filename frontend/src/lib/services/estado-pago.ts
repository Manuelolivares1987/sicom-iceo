import { supabase } from '@/lib/supabase'

// ============================================================================
// Tarifas y estados de pago (MIG764)
// ----------------------------------------------------------------------------
// Todo pasa por RPC: la base calcula (fn_ep_construir) y autoriza
// (fn_tarifas_puede_* / fn_estado_pago_puede_*). Un 42501 se traduce a «sin
// permiso», no a una lista vacía. El link del cliente usa solo
// rpc_estado_pago_publico / rpc_estado_pago_responder (anon, con token).
// ============================================================================

export class SinPermisoEstadoPago extends Error {}

function traducir(error: { code?: string; message: string }): never {
  if (error.code === '42501') throw new SinPermisoEstadoPago(error.message)
  throw new Error(error.message)
}

async function rpc<T>(nombre: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(nombre, args)
  if (error) traducir(error)
  return data as T
}

// ─── Tarifas ────────────────────────────────────────────────────────────────
export type Modalidad = 'mensual' | 'diaria' | 'horaria'
export type Moneda = 'CLP' | 'UF'

export type CondicionContrato = {
  cod_aux: string | null
  descuenta_indisponibilidad: boolean
  umbral_horas: number
  modo_umbral: 'total' | 'exceso'
  codigos_indisponible: string[]
  codigos_facturables: string[]
  prorratea: boolean
  base_dias: 'calendario' | '30'
  incluye_combustible: boolean
  alias_combustible: string | null
  incluye_recobros: boolean
  contacto_nombre: string | null
  contacto_email: string | null
  notas: string | null
  actualizado_at?: string
}

export type ContratoTarifas = {
  id: string; codigo: string; nombre: string; cliente: string | null; estado: string
  n_activos: number; condicion: CondicionContrato | null
}

export type Tarifa = {
  id: string; contrato_id: string; activo_id: string | null; patente: string | null; codigo: string | null
  modalidad: Modalidad; valor: number; moneda: Moneda
  minimo_horas_mes: number | null; horas_incluidas_mes: number | null; valor_hora_extra: number | null; tope_monto: number | null
  vigente_desde: string; vigente_hasta: string | null; motivo: string | null
  creado_por: string | null; created_at: string; cerrado_por: string | null; cerrado_at: string | null; vigente: boolean
}

export type PanelTarifas = {
  puede_editar: boolean
  contratos: ContratoTarifas[]
  tarifas: Tarifa[]
  activos: { id: string; patente: string; codigo: string; contrato_id: string | null }[]
  sin_tarifa: { activo_id: string; patente: string; codigo: string; contrato_id: string; contrato: string }[]
  clientes_softland: { cod_aux: string; nombre: string | null; rut: string | null }[]
}

export type TarifaNueva = {
  contrato_id: string; activo_id: string | null; modalidad: Modalidad; valor: number; moneda: Moneda
  minimo_horas_mes?: number | null; horas_incluidas_mes?: number | null; valor_hora_extra?: number | null
  tope_monto?: number | null; vigente_desde: string; motivo?: string | null
}

export type FilaImportacion = {
  contrato: string; patente?: string; modalidad: string; valor: number; moneda?: string
  minimo_horas_mes?: number | null; horas_incluidas_mes?: number | null; valor_hora_extra?: number | null
  tope_monto?: number | null; vigente_desde: string; motivo?: string
}

export const getPanelTarifas = () => rpc<PanelTarifas>('rpc_tarifas_panel')
export const guardarTarifa = (t: TarifaNueva) => rpc<{ id: string }>('rpc_tarifa_guardar', { p: t })
export const cerrarTarifa = (id: string, hasta: string, motivo?: string) =>
  rpc<{ ok: boolean }>('rpc_tarifa_cerrar', { p_id: id, p_hasta: hasta, p_motivo: motivo ?? null })
export const guardarCondicion = (contratoId: string, c: Partial<CondicionContrato>) =>
  rpc<{ ok: boolean }>('rpc_contrato_condicion_guardar', { p_contrato_id: contratoId, p: c })
export const importarTarifas = (filas: FilaImportacion[], aplicar: boolean) =>
  rpc<{ importadas: number; validas?: number; vista_previa?: boolean; errores: { fila: number; motivo: string }[] }>(
    'rpc_tarifas_importar', { p_filas: filas, p_aplicar: aplicar })

// ─── Estados de pago ────────────────────────────────────────────────────────
export type EstadoEP = 'borrador' | 'enviado' | 'aprobado' | 'observado' | 'facturado' | 'anulado'

export type EstadoPagoResumen = {
  id: string; contrato_id: string; contrato: string; contrato_nombre: string; cliente: string | null; cod_aux: string | null
  estado: EstadoEP; neto: number; iva: number; total: number; n_avisos: number; n_patentes: number
  enviado_at: string | null; token_vence: string | null; visto_veces: number
  respondido_at: string | null; respuesta_nombre: string | null
  exportado_at: string | null; folios_softland: number[] | null; facturado_monto: number | null
  version: number; generado_at: string
}

export type ListaEstadosPago = {
  puede_gestionar: boolean
  periodo: string
  estados: EstadoPagoResumen[]
  sin_generar: { contrato_id: string; contrato: string; cliente: string | null }[]
  hay_tarifas_uf: boolean
}

export type LineaEP = {
  id: string; activo_id: string | null; patente: string | null; ceco: string | null
  concepto: string; glosa: string; cantidad: number; unidad: string; precio_unitario: number; monto: number
  motivo: string | null; automatica: boolean; orden: number
  origen: {
    dias_codigo?: Record<string, number>; fechas_indisponibles?: string[]; dias_facturables?: number
    dias_indisponibles?: number; horas?: number; modalidad?: string; moneda?: string; valor_origen?: number
    valor_uf?: number | null; regla?: string; desde?: string; hasta?: string; sin_precio?: boolean; folio?: string
    [k: string]: unknown
  }
}

export type DetalleEP = {
  id: string; contrato_id: string; contrato: string; contrato_nombre: string; cliente: string | null
  cod_aux: string | null; rut: string | null; periodo: string; estado: EstadoEP; valor_uf: number | null
  neto: number; iva: number; total: number; avisos: string[]; version: number; generado_at: string
  enviado_at: string | null; token_vence: string | null; visto_veces: number; visto_at: string | null
  respuesta_nombre: string | null; respuesta_comentario: string | null; respondido_at: string | null
  aprobado_por_nombre: string | null; aprobado_at: string | null; exportado_at: string | null
  folios_softland: number[] | null; facturado_monto: number | null; anulado_motivo: string | null
  link_activo: boolean; contacto_nombre: string | null; contacto_email: string | null; puede_gestionar: boolean
  lineas: LineaEP[]
  eventos: { evento: string; detalle: string | null; actor: string | null; at: string }[]
}

export type FilaExportada = {
  estado_pago_id: string; cod_aux: string; rut: string | null; cliente: string | null; fecha: string; periodo: string
  contrato: string; patente: string | null; ceco: string | null; glosa: string; neto: number; iva: number; total: number
}

export type Conciliacion = {
  marcados: number; desde: string; hasta: string
  estados: { id: string; contrato: string; cliente: string | null; estado: EstadoEP; total: number; facturado: number | null
             folios: number[] | null; diferencia: number; resultado: 'ok' | 'de_menos' | 'de_mas' | 'sin_factura' }[]
  facturas_sin_estado: { cod_aux: string; cliente: string | null; folio: number; monto: number; emision: string; patentes: string[] }[]
}

export const getEstadosPago = (periodo: string) => rpc<ListaEstadosPago>('rpc_estado_pago_lista', { p_periodo: periodo })
export const getDetalleEP = (id: string) => rpc<DetalleEP>('rpc_estado_pago_detalle', { p_id: id })
export const generarEP = (contratoId: string, periodo: string, valorUf: number | null) =>
  rpc<{ id: string }>('rpc_estado_pago_generar', { p_contrato_id: contratoId, p_periodo: periodo, p_valor_uf: valorUf })
export const generarMesEP = (periodo: string, valorUf: number | null) =>
  rpc<{ generados: number; saltados: { contrato: string; motivo: string }[] }>(
    'rpc_estado_pago_generar_mes', { p_periodo: periodo, p_valor_uf: valorUf })
export const agregarAjusteEP = (id: string, monto: number, motivo: string, activoId: string | null, glosa: string | null) =>
  rpc<{ ok: boolean }>('rpc_estado_pago_ajuste', { p_id: id, p_monto: monto, p_motivo: motivo, p_activo_id: activoId, p_glosa: glosa })
export const quitarAjusteEP = (lineaId: string) => rpc<{ ok: boolean }>('rpc_estado_pago_ajuste_quitar', { p_linea_id: lineaId })
export const enviarEP = (id: string, dias = 15) => rpc<{ token: string; vence: string }>('rpc_estado_pago_enviar', { p_id: id, p_dias: dias })
export const retirarEP = (id: string) => rpc<{ ok: boolean }>('rpc_estado_pago_retirar', { p_id: id })
export const anularEP = (id: string, motivo: string) => rpc<{ ok: boolean }>('rpc_estado_pago_anular', { p_id: id, p_motivo: motivo })
export const exportarEP = (ids: string[], fecha?: string) =>
  rpc<{ filas: FilaExportada[] }>('rpc_estado_pago_exportar', { p_ids: ids, p_fecha: fecha ?? null })
export const conciliarEP = (periodo: string, marcar: boolean) =>
  rpc<Conciliacion>('rpc_estado_pago_conciliar', { p_periodo: periodo, p_marcar: marcar })

// ─── Link público (sin sesión) ──────────────────────────────────────────────
export type EPPublico = {
  ok: boolean; motivo?: 'no_existe' | 'revocado' | 'vencido'
  estado?: EstadoEP; periodo?: string; cliente?: string | null; contrato?: string; contrato_nombre?: string
  valor_uf?: number | null; neto?: number; iva?: number; total?: number; vence?: string | null
  respuesta?: { estado: EstadoEP; nombre: string | null; comentario: string | null; at: string } | null
  lineas?: { patente: string | null; concepto: string; glosa: string; cantidad: number; unidad: string; precio_unitario: number
             monto: number; motivo: string | null; desde: string | null; hasta: string | null
             dias_codigo: Record<string, number> | null; fechas_indisponibles: string[] | null }[]
}

export async function getEPPublico(token: string): Promise<EPPublico> {
  const { data, error } = await supabase.rpc('rpc_estado_pago_publico', { p_token: token })
  if (error) throw new Error(error.message)
  return data as EPPublico
}

export async function responderEP(token: string, accion: 'aprobar' | 'observar', nombre: string, comentario: string | null) {
  const { data, error } = await supabase.rpc('rpc_estado_pago_responder', {
    p_token: token, p_accion: accion, p_nombre: nombre, p_comentario: comentario,
  })
  if (error) throw new Error(error.message)
  return data as { ok: boolean; estado: EstadoEP }
}

// ─── Formato ────────────────────────────────────────────────────────────────
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** '2026-11-01' → 'noviembre 2026' */
export function nombreMes(periodo: string): string {
  return `${MESES[Number(periodo.slice(5, 7)) - 1]} ${periodo.slice(0, 4)}`
}

export const fmtPesos = (n: number | null | undefined) =>
  n == null ? '—' : `${n < 0 ? '-' : ''}$${Math.abs(Math.round(Number(n))).toLocaleString('es-CL')}`

export function linkEstadoPago(token: string, origen = typeof window !== 'undefined' ? window.location.origin : ''): string {
  return `${origen}/estado-pago/${token}/`
}

/** Correo para que lo envíe una persona desde su Outlook (SICOM no manda correos de cobro). */
export function mailtoEstadoPago(o: { email: string | null; contacto: string | null; cliente: string | null; periodo: string
                                       total: number; link: string; vence: string }): string {
  const mes = nombreMes(o.periodo)
  const asunto = `Estado de pago ${mes} — Pillado Empresas`
  const cuerpo = [
    `Estimado(a) ${o.contacto || ''}`.trim() + ',',
    '',
    `Junto con saludar, le enviamos el estado de pago de ${mes}${o.cliente ? ` de ${o.cliente}` : ''}, con el detalle por patente y día.`,
    `Total (IVA incluido): ${fmtPesos(o.total)}.`,
    '',
    'Puede revisarlo, aprobarlo u observarlo aquí:',
    o.link,
    '',
    `El link está vigente hasta el ${new Date(o.vence).toLocaleDateString('es-CL')}. Una vez aprobado, emitimos la factura.`,
    '',
    'Saludos cordiales,',
    'Pillado Empresas',
  ].join('\n')
  return `mailto:${encodeURIComponent(o.email ?? '')}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`
}
