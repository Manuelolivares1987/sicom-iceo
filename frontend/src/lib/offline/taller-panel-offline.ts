// ============================================================================
// Taller desde el panel, sin señal (Ola 1 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// Lo operacional y ADITIVO del detalle de OT se encola en la bandeja y se sube
// solo (useMutacionEncolable). Son los mismos RPC que usa la app de terreno
// /m/taller, todos idempotentes:
//   · panel-ot-nota      → rpc_ot_nota_agregar(p_client_uuid)        (MIG249)
//   · panel-ot-recurso   → rpc_ot_recurso_solicitar(p_client_uuid)   (MIG199/509)
//   · panel-ot-medidores → rpc_taller_registrar_medidores: deja el número en
//     el checklist (UPDATE a un valor); repetirlo da lo mismo.
// Cerrar/validar la OT, firmas de Calidad, aprobar repuestos (vale/compra) y
// reprogramar el plan NO van acá: exigen señal (useRequiereSenal).
// ============================================================================

import { definirOperacionPanel } from '@/hooks/use-mutacion-encolable'
import { agregarNotaOT } from '@/lib/services/ot-notas'
import { solicitarRecurso } from '@/lib/services/ot-recursos'
import { supabase } from '@/lib/supabase'

export type NotaPanel = { otId: string; folio: string; texto: string; autor: string | null }
export type RecursoPanel = {
  otId: string; folio: string; descripcion: string; cantidad: number
  unidad: string | null; comentario: string | null; solicitadoNombre: string | null
}
export type MedidoresPanel = { otId: string; folio: string; horometro: number | null; kilometraje: number | null }

export const opNotaPanel = definirOperacionPanel<NotaPanel, unknown>('panel-ot-nota', (v, clientUuid) =>
  agregarNotaOT({ otId: v.otId, texto: v.texto, autor: v.autor, fotos: [], clientUuid }))

export const opRecursoPanel = definirOperacionPanel<RecursoPanel, unknown>('panel-ot-recurso', (v, clientUuid) =>
  solicitarRecurso({
    otId: v.otId, cantidad: v.cantidad, descripcion: v.descripcion, unidad: v.unidad,
    comentario: v.comentario, solicitadoNombre: v.solicitadoNombre, clientUuid,
  }))

export const opMedidoresPanel = definirOperacionPanel<MedidoresPanel, unknown>('panel-ot-medidores', async (v) => {
  const { data, error } = await supabase.rpc('rpc_taller_registrar_medidores', {
    p_ot_id: v.otId, p_horometro: v.horometro, p_kilometraje: v.kilometraje, p_confirmado: false,
  })
  if (error) throw error
  const r = data as { requiere_confirmacion?: boolean; motivo?: string } | null
  // El número no calza con el historial del equipo: no se fuerza. Con código
  // de regla (P0001) la bandeja lo deja «no aceptado» a la vista, no reintenta.
  if (r?.requiere_confirmacion) {
    throw Object.assign(new Error(`Medidores de ${v.folio}: ${r.motivo ?? 'revise el número'}`), { code: 'P0001' })
  }
  return data
})
