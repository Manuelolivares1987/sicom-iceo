import { supabase } from '@/lib/supabase'
import { NOTA_VERIFICADO, datosReapertura, ncPorCerrar, ncPorReabrir, type NcDeAuditoria } from '@/lib/calidad-avance'

/** NC que nacieron de las auditorías de Calidad de este equipo. */
export async function getNcDeAuditoria(activoId: string): Promise<NcDeAuditoria[]> {
  const { data, error } = await supabase
    .from('no_conformidades')
    .select('id, auditoria_item_id, email_notificada_at, resuelto, accion_correctiva, plan_ot_id')
    .eq('activo_id', activoId)
    .not('auditoria_item_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw error
  return (data ?? []) as NcDeAuditoria[]
}

/**
 * Deja las NC del taller igual que la auditoría: cierra las de puntos que pasaron
 * a OK y reabre las que Calidad había cerrado y volvieron a fallar. Lee los puntos
 * de la BD, no de la pantalla, para no decidir con una copia vieja.
 */
export async function sincronizarNc(auditoriaId: string, activoId: string): Promise<number> {
  const [puntos, ncs] = await Promise.all([
    supabase.from('auditoria_calidad_items').select('id, resultado').eq('auditoria_id', auditoriaId).limit(1000),
    getNcDeAuditoria(activoId),
  ])
  if (puntos.error) throw puntos.error
  const items = puntos.data ?? []

  const cerrar = ncPorCerrar(items, ncs)
  if (cerrar.length > 0) {
    const { error } = await supabase.rpc('rpc_calidad_nc_gestionar', {
      p_ids: cerrar, p_accion: 'cerrar', p_nota: NOTA_VERIFICADO,
    })
    if (error) throw error
  }

  const reabrir = new Set(ncPorReabrir(items, ncs))
  for (const nc of ncs.filter((n) => reabrir.has(n.id))) {
    let estadoOt: string | null = null
    if (nc.plan_ot_id) {
      const ot = await supabase.from('ordenes_trabajo').select('estado').eq('id', nc.plan_ot_id).maybeSingle()
      if (ot.error) throw ot.error
      estadoOt = ot.data?.estado ?? null
    }
    const { error } = await supabase.from('no_conformidades')
      .update(datosReapertura(nc, estadoOt)).eq('id', nc.id).eq('resuelto', true)
    if (error) throw error
  }
  return cerrar.length + reabrir.size
}

export type ResultadoAviso = { ok: boolean; nuevos: number; enSicom: boolean; error?: string }

/** Crea las NC de lo hallado y avisa por correo. SICOM recibe todo aunque el correo falle. */
export async function informarOperaciones(auditoriaId: string, informe = false): Promise<ResultadoAviso> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) return { ok: false, nuevos: 0, enSicom: false, error: 'Su sesión expiró: vuelva a entrar.' }
  try {
    // Barra final obligatoria: el sitio usa trailingSlash.
    const res = await fetch('/api/notificaciones/hallazgos-calidad/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(informe ? { auditoriaId, informe } : { auditoriaId }),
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
