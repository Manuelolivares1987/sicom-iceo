import { supabase } from '@/lib/supabase'
import { NOTA_VERIFICADO, ncPorCerrar, type NcDeAuditoria } from '@/lib/calidad-avance'

/** NC que nacieron de las auditorías de Calidad de este equipo. */
export async function getNcDeAuditoria(activoId: string): Promise<NcDeAuditoria[]> {
  const { data, error } = await supabase
    .from('no_conformidades')
    .select('id, auditoria_item_id, email_notificada_at, resuelto, accion_correctiva')
    .eq('activo_id', activoId)
    .not('auditoria_item_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw error
  return (data ?? []) as NcDeAuditoria[]
}

/** Cierra las NC cuyo punto el auditor ya verificó OK, para que el taller no las siga viendo. */
export async function cerrarNcVerificadas(
  activoId: string, items: Array<{ id: string; resultado: string }>,
): Promise<number> {
  const ids = ncPorCerrar(items, await getNcDeAuditoria(activoId))
  if (ids.length === 0) return 0
  const { error } = await supabase.rpc('rpc_calidad_nc_gestionar', {
    p_ids: ids, p_accion: 'cerrar', p_nota: NOTA_VERIFICADO,
  })
  if (error) throw error
  return ids.length
}

export type ResultadoAviso = { ok: boolean; nuevos: number; enSicom: boolean; error?: string }

/** Crea las NC de lo hallado y avisa por correo. SICOM recibe todo aunque el correo falle. */
export async function informarOperaciones(auditoriaId: string): Promise<ResultadoAviso> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) return { ok: false, nuevos: 0, enSicom: false, error: 'Su sesión expiró: vuelva a entrar.' }
  try {
    // Barra final obligatoria: el sitio usa trailingSlash.
    const res = await fetch('/api/notificaciones/hallazgos-calidad/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ auditoriaId }),
    })
    const j = await res.json().catch(() => ({}))
    return {
      ok: res.ok, nuevos: Number(j.nuevos ?? 0), enSicom: Boolean(j.enSicom),
      error: res.ok ? undefined : (j.error ?? `Error ${res.status}`),
    }
  } catch {
    return { ok: false, nuevos: 0, enSicom: false, error: 'Sin conexión: el aviso no se envió. Inténtelo de nuevo con señal.' }
  }
}
