// «Hoy en bodega» (05-12-2026): la bandeja de Gustavo y del jefe de taller.
//
// Junta en una sola lectura lo que bodega tiene que hacer hoy:
//   · Por entregar  → vales emitido/parcial (con lo que falta de cada uno).
//   · Por conseguir → repuestos que v_ot_recursos_estado (MIG749) marca como
//                     «bodega_consiguiendo»: sin código o sin stock.
//   · Viejos        → vales y aprobados sin vale de más de 30 días, para
//                     cerrarlos con motivo (rpc_bodega_cerrar_pendientes).
//
// Los filtros también se repiten en el cliente: la vista puede traer de más
// (y el Supabase simulado de las pruebas sólo entiende `eq`).
import { supabase } from '@/lib/supabase'
import type { BodegaTicket, BodegaTicketItem } from './bodega-tickets'
import type { OTRecursoEstado } from './ot-recursos'

export const DIAS_VIEJO = 30
export const DIAS_URGENTE = 3

/** Fila de v_ot_recursos_estado (MIG749). */
export type RecursoEstado = {
  recurso_id: string
  ot_id: string
  ot_folio: string | null
  activo_id: string | null
  patente: string | null
  descripcion: string | null
  cantidad: number
  unidad: string | null
  estado_sistema: OTRecursoEstado
  vale_folio: string | null
  vale_estado: string | null
  cantidad_entregada: number
  stock_bodega: number
  estado_simple: string
  nota_jefe: string | null
  pedido_at: string
}

/** Lo que hace falta del repuesto para decidir qué botón mostrar. */
type RecursoDetalle = {
  id: string
  producto_id: string | null
  producto_codigo: string | null
  producto_nombre: string | null
  stock_total: number | null
  ticket_id: string | null
  oc_item_id: string | null
  oc_numero: string | null
  oc_numero_externo: string | null
  oc_fecha_entrega: string | null
}

export type ValeAbierto = BodegaTicket & {
  dias: number
  /** Ítems del vale que todavía falta entregar. */
  pendientes: BodegaTicketItem[]
}

/** Qué tiene que hacer bodega con el repuesto. */
export type AccionConseguir =
  | 'vincular_recurso'   // sin código, todavía no está en un vale
  | 'vincular_item'      // sin código, ya está en un vale
  | 'pedir_compra_item'  // con código, sin stock, en un vale → avisar a compras
  | 'pedir_compra_oc'    // aprobado sin vale, con código → hacer la orden en Seguimiento
  | 'esperando_compra'   // ya está comprado: esperar que llegue
  | 'revisar'            // nada claro que hacer desde aquí

export type RecursoConseguir = RecursoEstado & {
  dias: number
  producto_id: string | null
  producto_codigo: string | null
  producto_nombre: string | null
  /** Ítem del vale donde va este repuesto (para vincular o mandar a compra). */
  ticket_item_id: string | null
  oc_numero: string | null
  oc_fecha_entrega: string | null
  accion: AccionConseguir
}

export type BodegaHoy = {
  porEntregar: ValeAbierto[]
  porConseguir: RecursoConseguir[]
  valesViejos: ValeAbierto[]
  recursosViejos: RecursoConseguir[]
}

export function diasDesde(fecha: string | null | undefined, ahora = Date.now()): number {
  if (!fecha) return 0
  return Math.max(0, Math.floor((ahora - new Date(fecha).getTime()) / 86_400_000))
}

/** Supabase arma `in.(...)` en la URL: de a trozos para no pasarse de largo. */
async function enTrozos<T>(ids: string[], leer: (trozo: string[]) => Promise<T[]>): Promise<T[]> {
  const unicos = Array.from(new Set(ids))
  const out: T[] = []
  for (let i = 0; i < unicos.length; i += 80) out.push(...await leer(unicos.slice(i, i + 80)))
  return out
}

function accionDe(r: RecursoEstado, d: RecursoDetalle | undefined, itemId: string | null): AccionConseguir {
  const productoId = d?.producto_id ?? null
  const enVale = r.estado_sistema === 'en_vale' || r.estado_sistema === 'recibido'
  if (r.estado_sistema === 'en_compra' || d?.oc_item_id) return 'esperando_compra'
  if (!productoId) {
    if (r.estado_sistema === 'aprobado' || r.estado_sistema === 'solicitado') return 'vincular_recurso'
    if (enVale && itemId && Number(r.cantidad_entregada) === 0) return 'vincular_item'
    return 'revisar'
  }
  if (enVale && itemId) return 'pedir_compra_item'
  if (r.estado_sistema === 'aprobado') return 'pedir_compra_oc'
  return 'revisar'
}

export async function getBodegaHoy(): Promise<BodegaHoy> {
  const ahora = Date.now()

  // ── Vales abiertos, el más antiguo primero ──────────────────────────────
  const { data: tks, error: e1 } = await supabase
    .from('v_bodega_ticket').select('*')
    .in('estado', ['emitido', 'parcial'])
    .order('created_at', { ascending: true })
    .limit(500)
  if (e1) throw e1
  const vales = ((tks ?? []) as BodegaTicket[])
    .filter((t) => t.estado === 'emitido' || t.estado === 'parcial')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  const idsVales = new Set(vales.map((t) => t.id))

  const items = await enTrozos(Array.from(idsVales), async (trozo) => {
    const { data, error } = await supabase.from('v_bodega_ticket_items').select('*').in('ticket_id', trozo)
    if (error) throw error
    return (data ?? []) as BodegaTicketItem[]
  })
  const pendientesPorVale = new Map<string, BodegaTicketItem[]>()
  for (const i of items) {
    if (!idsVales.has(i.ticket_id) || Number(i.pendiente) <= 0) continue
    const l = pendientesPorVale.get(i.ticket_id) ?? []
    l.push(i)
    pendientesPorVale.set(i.ticket_id, l)
  }
  const abiertos: ValeAbierto[] = vales.map((t) => ({
    ...t, dias: diasDesde(t.created_at, ahora), pendientes: pendientesPorVale.get(t.id) ?? [],
  }))
  const porEntregar = abiertos.filter((v) => v.dias <= DIAS_VIEJO)
  const valesViejos = abiertos.filter((v) => v.dias > DIAS_VIEJO)
  const foliosViejos = new Set(valesViejos.map((v) => v.folio))

  // ── Repuestos que bodega está consiguiendo (MIG749) ─────────────────────
  const { data: rs, error: e2 } = await supabase
    .from('v_ot_recursos_estado').select('*')
    .eq('estado_simple', 'bodega_consiguiendo')
    .order('pedido_at', { ascending: true })
    .limit(1000)
  if (e2) throw e2
  const recursos = ((rs ?? []) as RecursoEstado[]).filter((r) => r.estado_simple === 'bodega_consiguiendo')
  const ids = recursos.map((r) => r.recurso_id)

  const detalles = await enTrozos(ids, async (trozo) => {
    const { data, error } = await supabase.from('v_ot_recursos')
      .select('id, producto_id, producto_codigo, producto_nombre, stock_total, ticket_id, oc_item_id, oc_numero, oc_numero_externo, oc_fecha_entrega')
      .in('id', trozo)
    if (error) throw error
    return (data ?? []) as RecursoDetalle[]
  })
  const detPorId = new Map(detalles.map((d) => [d.id, d]))

  const itemsRecurso = await enTrozos(ids, async (trozo) => {
    const { data, error } = await supabase.from('bodega_ticket_items')
      .select('id, recurso_id, ticket_id, created_at').in('recurso_id', trozo)
    if (error) throw error
    return (data ?? []) as { id: string; recurso_id: string | null; ticket_id: string; created_at: string }[]
  })
  // El ítem más reciente del recurso, del vale que tiene puesto.
  const itemPorRecurso = new Map<string, string>()
  for (const i of [...itemsRecurso].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))) {
    if (!i.recurso_id) continue
    const d = detPorId.get(i.recurso_id)
    if (d?.ticket_id && d.ticket_id !== i.ticket_id) continue
    itemPorRecurso.set(i.recurso_id, i.id)
  }

  const conAccion: RecursoConseguir[] = recursos.map((r) => {
    const d = detPorId.get(r.recurso_id)
    const itemId = itemPorRecurso.get(r.recurso_id) ?? null
    return {
      ...r,
      dias: diasDesde(r.pedido_at, ahora),
      producto_id: d?.producto_id ?? null,
      producto_codigo: d?.producto_codigo ?? null,
      producto_nombre: d?.producto_nombre ?? null,
      ticket_item_id: itemId,
      oc_numero: d?.oc_numero_externo ?? d?.oc_numero ?? null,
      oc_fecha_entrega: d?.oc_fecha_entrega ?? null,
      accion: accionDe(r, d, itemId),
    }
  })

  // Aprobado y sin vale por más de 30 días: se fue al cajón de los viejos.
  const esViejoSinVale = (r: RecursoConseguir) =>
    r.estado_sistema === 'aprobado' && !r.vale_folio && r.dias > DIAS_VIEJO
  const recursosViejos = conAccion.filter(esViejoSinVale)
  // Lo de un vale viejo se cierra con el vale: no se muestra dos veces.
  const porConseguir = conAccion.filter((r) => !esViejoSinVale(r) && !(r.vale_folio && foliosViejos.has(r.vale_folio)))

  return { porEntregar, porConseguir, valesViejos, recursosViejos }
}

export async function cerrarPendientes(params: { ticketIds: string[]; recursoIds: string[]; motivo: string }) {
  const { data, error } = await supabase.rpc('rpc_bodega_cerrar_pendientes', {
    p_ticket_ids: params.ticketIds, p_recurso_ids: params.recursoIds, p_motivo: params.motivo.trim(),
  })
  if (error) throw error
  return data as { vales: number; repuestos: number }
}
