import { supabase } from '@/lib/supabase'
import { subirEvidencia } from '@/lib/image/evidencia'

// ============================================================================
// [MIG790] Calidad informa → el taller corrige → Calidad verifica
// ----------------------------------------------------------------------------
// Las NC de una auditoría no nacen de un checklist: la foto y el comentario de
// la corrección se guardan en la NC misma, y con eso Calidad la verifica.
// ============================================================================

export type CorreccionNc = {
  id: string
  correccion_at: string | null
  correccion_nombre: string | null
  correccion_nota: string | null
  correccion_foto_url: string | null
  calidad_verificada_at: string | null
  calidad_devoluciones: number
  calidad_devolucion_nota: string | null
}

const CAMPOS = 'id, correccion_at, correccion_nombre, correccion_nota, correccion_foto_url, '
  + 'calidad_verificada_at, calidad_devoluciones, calidad_devolucion_nota'

/** Estado de corrección de las NC que vienen de Calidad (las demás no salen). */
export async function getCorrecciones(ncIds: string[]): Promise<CorreccionNc[]> {
  if (ncIds.length === 0) return []
  const { data, error } = await supabase.from('no_conformidades')
    .select(CAMPOS).in('id', ncIds).not('auditoria_item_id', 'is', null)
  if (error) throw error
  return (data ?? []) as unknown as CorreccionNc[]
}

/** NC de Calidad sin resolver de un equipo, para mostrar su estado en la bandeja del jefe. */
export async function getCorreccionesAbiertas(): Promise<CorreccionNc[]> {
  const { data, error } = await supabase.from('no_conformidades')
    .select(CAMPOS).eq('origen', 'auditoria_calidad').eq('resuelto', false)
    .not('auditoria_item_id', 'is', null).limit(1000)
  if (error) throw error
  return (data ?? []) as unknown as CorreccionNc[]
}

export async function subirFotoCorreccion(ncId: string, foto: File | Blob): Promise<string> {
  return subirEvidencia('evidencias-verificacion', `nc/${ncId}/correccion`, foto)
}

export async function marcarNcCorregida(p: {
  ncId: string; fotoUrl: string; nota?: string | null; nombre?: string | null
}): Promise<void> {
  const { error } = await supabase.rpc('rpc_nc_marcar_corregida', {
    p_nc_id: p.ncId, p_foto_url: p.fotoUrl, p_nota: p.nota ?? null, p_nombre: p.nombre ?? null,
  })
  if (error) throw error
}

export type NcPorVerificar = {
  id: string
  activo_id: string
  patente: string
  equipo: string | null
  descripcion: string
  severidad: string
  foto_antes: string | null
  informada_at: string
  corregida_at: string | null
  corregida_por: string | null
  correccion_nota: string | null
  foto_despues: string | null
  accion_correctiva: string | null
  ot_id: string | null
  ot_folio: string | null
  calidad_devoluciones: number
  calidad_devolucion_nota: string | null
  auditoria_id: string
  auditoria_abierta: boolean
}

export async function getNcPorVerificar(): Promise<NcPorVerificar[]> {
  const { data, error } = await supabase.from('v_calidad_nc_por_verificar')
    .select('*').order('corregida_at', { ascending: true }).limit(1000)
  if (error) throw error
  return (data ?? []) as NcPorVerificar[]
}

export async function verificarNc(p: {
  ncId: string; ok: boolean; nota?: string | null; foto?: File | null
}): Promise<void> {
  const fotoUrl = p.foto
    ? await subirEvidencia('evidencias-verificacion', `nc/${p.ncId}/verificacion`, p.foto) : null
  const { error } = await supabase.rpc('rpc_calidad_verificar_nc', {
    p_nc_id: p.ncId, p_ok: p.ok, p_nota: p.nota?.trim() || null, p_foto_url: fotoUrl,
  })
  if (error) throw error
}

export type EquipoPorVerificar = { activoId: string; patente: string; equipo: string | null; ncs: NcPorVerificar[] }

/** Un bloque por equipo; dentro, lo crítico primero. */
export function agruparPorEquipo(ncs: NcPorVerificar[]): EquipoPorVerificar[] {
  const orden = ['critica', 'alta', 'media', 'baja']
  const grupos = new Map<string, EquipoPorVerificar>()
  for (const nc of ncs) {
    const g = grupos.get(nc.activo_id)
    grupos.set(nc.activo_id, g
      ? { ...g, ncs: [...g.ncs, nc] }
      : { activoId: nc.activo_id, patente: nc.patente, equipo: nc.equipo, ncs: [nc] })
  }
  return Array.from(grupos.values()).map((g) => ({
    ...g, ncs: [...g.ncs].sort((a, b) => orden.indexOf(a.severidad) - orden.indexOf(b.severidad)),
  }))
}
