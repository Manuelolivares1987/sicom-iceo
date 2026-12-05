import { supabase } from '@/lib/supabase'
import type {
  OrdenTrabajo,
  TipoOT,
  EstadoOT,
  Prioridad,
} from '@/types/database'
import type { Database } from '@/types/database'

// ── Filters ──────────────────────────────────────────────────────────

export interface OTFilters {
  tipo?: TipoOT
  estado?: EstadoOT
  faena_id?: string
  responsable_id?: string
  fecha_desde?: string
  fecha_hasta?: string
  prioridad?: Prioridad
  /**
   * Una OT cancelada no es trabajo: se descartó. Por defecto no aparece en
   * ninguna lista —se colaba en el panel de mantenimiento y en el plan, y quien
   * mira no tiene cómo saber que ese folio ya no va—. Se ven pidiendo
   * explícitamente el estado «cancelada», o con esta bandera.
   */
  incluir_canceladas?: boolean
}

// ── Select strings ───────────────────────────────────────────────────

const OT_LIST_SELECT = `
  *,
  activo:activos(id, patente, codigo, nombre, tipo),
  faena:faenas(id, codigo, nombre),
  responsable:usuarios_perfil!ordenes_trabajo_responsable_id_fkey(id, nombre_completo, cargo),
  tecnico:taller_tecnicos(id, nombre, especialidad)
`

const OT_DETAIL_SELECT = `
  *,
  activo:activos(*, modelo:modelos(*, marca:marcas(*))),
  faena:faenas(*),
  responsable:usuarios_perfil!ordenes_trabajo_responsable_id_fkey(id, nombre_completo, cargo, email),
  tecnico:taller_tecnicos(id, nombre, especialidad)
`

// ── CRUD ─────────────────────────────────────────────────────────────

export async function getOrdenesTrabajo(filters?: OTFilters) {
  let query = supabase
    .from('ordenes_trabajo')
    .select(OT_LIST_SELECT)

  if (filters?.tipo) query = query.eq('tipo', filters.tipo)
  if (filters?.estado) {
    query = query.eq('estado', filters.estado)
  } else if (!filters?.incluir_canceladas) {
    // Quien filtra por «cancelada» a propósito sí las ve: el filtro explícito
    // manda sobre el default.
    query = query.neq('estado', 'cancelada')
  }
  if (filters?.faena_id) query = query.eq('faena_id', filters.faena_id)
  if (filters?.responsable_id) query = query.eq('responsable_id', filters.responsable_id)
  if (filters?.prioridad) query = query.eq('prioridad', filters.prioridad)
  if (filters?.fecha_desde) query = query.gte('fecha_programada', filters.fecha_desde)
  if (filters?.fecha_hasta) query = query.lte('fecha_programada', filters.fecha_hasta)

  // Las más recientes primero (created_at es timestamp; fecha_programada es
  // sólo fecha y no diferencia OTs creadas el mismo día).
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('fecha_programada', { ascending: false })

  return { data: data as OrdenTrabajo[] | null, error }
}

export async function getOrdenTrabajoById(id: string) {
  const { data, error } = await supabase
    .from('ordenes_trabajo')
    .select(OT_DETAIL_SELECT)
    .eq('id', id)
    .single()

  return { data: data as OrdenTrabajo | null, error }
}

/**
 * [Ola 1 offline 05-12-2026] Las OT abiertas (con el mismo detalle que
 * getOrdenTrabajoById) en UNA consulta con tope, para dejarlas en el equipo y
 * que abran sin señal. Con `responsableId`, solo las de esa persona.
 */
export async function getOTsAbiertasParaPrecarga(opts: { responsableId?: string | null; limite?: number } = {}) {
  let q = supabase
    .from('ordenes_trabajo')
    .select(OT_DETAIL_SELECT)
    .in('estado', ['creada', 'asignada', 'en_ejecucion', 'pausada', 'ejecutada_ok', 'ejecutada_con_observaciones'])
  if (opts.responsableId) q = q.eq('responsable_id', opts.responsableId)
  const { data, error } = await q
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(opts.limite ?? 30, 1), 30))
  if (error) throw error
  return (data ?? []) as unknown as OrdenTrabajo[]
}

export interface CreateOTParams {
  tipo: TipoOT
  contrato_id: string
  faena_id: string
  activo_id: string
  prioridad?: Prioridad
  fecha_programada?: string
  responsable_id?: string
  tecnico_id?: string
  plan_mantenimiento_id?: string | null
  usuario_id?: string
}

export async function createOrdenTrabajo(params: CreateOTParams) {
  const { data, error } = await supabase.rpc('rpc_crear_ot', {
    p_tipo: params.tipo,
    p_contrato_id: params.contrato_id,
    p_faena_id: params.faena_id,
    p_activo_id: params.activo_id,
    p_prioridad: params.prioridad || 'normal',
    p_fecha_programada: params.fecha_programada || null,
    p_responsable_id: params.responsable_id || null,
    p_plan_mantenimiento_id: params.plan_mantenimiento_id ?? null,
    p_usuario_id: params.usuario_id || null,
    p_tecnico_id: params.tecnico_id || null,
  })

  return { data, error }
}

export async function updateOrdenTrabajo(
  id: string,
  data: Database['public']['Tables']['ordenes_trabajo']['Update']
) {
  const { data: updated, error } = await supabase
    .from('ordenes_trabajo')
    .update(data)
    .eq('id', id)
    .select(OT_DETAIL_SELECT)
    .single()

  return { data: updated as OrdenTrabajo | null, error }
}

// ── State transitions (via RPC) ─────────────────────────────────────

export async function iniciarOT(id: string, userId: string) {
  const { data, error } = await supabase.rpc('rpc_transicion_ot', {
    p_ot_id: id,
    p_nuevo_estado: 'en_ejecucion',
    p_usuario_id: userId,
  })

  return { data, error }
}

export async function pausarOT(id: string, userId: string, motivo?: string) {
  const { data, error } = await supabase.rpc('rpc_transicion_ot', {
    p_ot_id: id,
    p_nuevo_estado: 'pausada',
    p_usuario_id: userId,
    p_observaciones: motivo ?? null,
  })

  return { data, error }
}

export async function finalizarOT(id: string, userId: string, observaciones?: string) {
  const { data, error } = await supabase.rpc('rpc_transicion_ot', {
    p_ot_id: id,
    p_nuevo_estado: 'ejecutada_ok',
    p_usuario_id: userId,
    p_observaciones: observaciones ?? null,
  })

  return { data, error }
}

export async function noEjecutarOT(
  id: string,
  userId: string,
  causa: string,
  detalle?: string
) {
  const { data, error } = await supabase.rpc('rpc_transicion_ot', {
    p_ot_id: id,
    p_nuevo_estado: 'no_ejecutada',
    p_usuario_id: userId,
    p_causa_no_ejecucion: causa,
    p_detalle_no_ejecucion: detalle ?? null,
  })

  return { data, error }
}

export async function cerrarOTSupervisor(id: string, supervisorId: string, observaciones?: string) {
  const { data, error } = await supabase.rpc('rpc_cerrar_ot_supervisor', {
    p_ot_id: id,
    p_supervisor_id: supervisorId,
    p_observaciones: observaciones ?? null,
  })

  return { data, error }
}

// ── Checklist ────────────────────────────────────────────────────────

export async function getChecklistOT(otId: string) {
  const { data, error } = await supabase
    .from('checklist_ot')
    .select('*')
    .eq('ot_id', otId)
    .order('orden')

  return { data, error }
}

export async function updateChecklistItem(
  id: string,
  data: {
    resultado?: 'ok' | 'no_ok' | 'na' | null
    observacion?: string | null
    foto_url?: string | null
    completado_por?: string
  }
) {
  // Validate OT is not in terminal state
  const { data: item } = await supabase
    .from('checklist_ot')
    .select('ot_id')
    .eq('id', id)
    .single()

  if (item) {
    const { data: ot } = await supabase
      .from('ordenes_trabajo')
      .select('estado')
      .eq('id', item.ot_id)
      .single()

    if (ot && ['ejecutada_ok', 'ejecutada_con_observaciones', 'no_ejecutada', 'cancelada'].includes(ot.estado)) {
      return { data: null, error: { message: 'No se puede modificar el checklist de una OT cerrada.' } }
    }
  }

  const updatePayload: Record<string, unknown> = {}

  if (data.resultado !== undefined) {
    updatePayload.resultado = data.resultado
    // Set timestamp when a resultado is selected (ok, no_ok, na)
    updatePayload.completado_en = data.resultado ? new Date().toISOString() : null
  }
  if (data.observacion !== undefined) updatePayload.observacion = data.observacion
  if (data.foto_url !== undefined) updatePayload.foto_url = data.foto_url
  if (data.completado_por !== undefined) updatePayload.completado_por = data.completado_por

  const { data: updated, error } = await supabase
    .from('checklist_ot')
    .update(updatePayload)
    .eq('id', id)
    .select()
    .single()

  return { data: updated, error }
}

// ── Evidencias ───────────────────────────────────────────────────────

export async function addEvidenciaOT(
  otId: string,
  file: File,
  tipo: string,
  descripcion?: string
) {
  // Validate OT is not in terminal state
  const { data: ot } = await supabase
    .from('ordenes_trabajo')
    .select('estado')
    .eq('id', otId)
    .single()

  if (ot && ['ejecutada_ok', 'ejecutada_con_observaciones', 'no_ejecutada', 'cancelada'].includes(ot.estado)) {
    return { data: null, error: { message: 'No se puede agregar evidencia a una OT cerrada.' } }
  }

  const fileExt = file.name.split('.').pop()
  // [05-12-2026] El bucket «evidencias-ot» nunca existió (subir daba «Bucket not found»).
  // La evidencia va al bucket «documentos», carpeta propia (mismas políticas que Calidad).
  const filePath = `ot-evidencias/${otId}/${Date.now()}.${fileExt}`

  const { error: uploadError } = await supabase.storage
    .from('documentos')
    .upload(filePath, file)

  if (uploadError) {
    return { data: null, error: uploadError }
  }

  const { data: { publicUrl } } = supabase.storage
    .from('documentos')
    .getPublicUrl(filePath)

  const { data: { user } } = await supabase.auth.getUser()

  try {
    const { data, error } = await supabase
      .from('evidencias_ot')
      .insert({
        ot_id: otId,
        tipo,
        archivo_url: publicUrl,
        descripcion: descripcion ?? null,
        created_by: user?.id ?? null,
      })
      .select()
      .single()

    if (error) {
      // Cleanup uploaded file if DB insert fails
      await supabase.storage.from('documentos').remove([filePath])
      return { data: null, error }
    }

    return { data, error: null }
  } catch (err) {
    // Cleanup uploaded file on unexpected error
    await supabase.storage.from('documentos').remove([filePath])
    return { data: null, error: err }
  }
}

export async function getEvidenciasOT(otId: string) {
  const { data, error } = await supabase
    .from('evidencias_ot')
    .select('*')
    .eq('ot_id', otId)
    .order('created_at', { ascending: false })

  return { data, error }
}

// ── Materiales ───────────────────────────────────────────────────────

export async function getMaterialesOT(otId: string) {
  const { data, error } = await supabase
    .from('movimientos_inventario')
    .select('*, producto:productos(*)')
    .eq('ot_id', otId)
    .order('created_at', { ascending: false })

  return { data, error }
}

// ── Historial ────────────────────────────────────────────────────────

export async function getHistorialOT(otId: string) {
  const { data, error } = await supabase
    .from('historial_estado_ot')
    .select('*')
    .eq('ot_id', otId)
    .order('created_at', { ascending: true })

  return { data, error }
}

// ── Stats ────────────────────────────────────────────────────────────

export async function getOTsStats(faenaId?: string) {
  let query = supabase
    .from('ordenes_trabajo')
    .select('estado')

  if (faenaId) {
    query = query.eq('faena_id', faenaId)
  }

  const { data, error } = await query

  if (error || !data) {
    return { data: null, error }
  }

  const stats: Record<EstadoOT, number> = {
    creada: 0,
    asignada: 0,
    en_ejecucion: 0,
    pausada: 0,
    ejecutada_ok: 0,
    ejecutada_con_observaciones: 0,
    no_ejecutada: 0,
    cancelada: 0,
    cerrada: 0,
  }

  for (const row of data) {
    const estado = row.estado as EstadoOT
    if (estado in stats) {
      stats[estado]++
    }
  }

  return { data: stats, error: null }
}

// ── Aliases (used by hooks) ─────────────────────────────────────────

export const addEvidencia = addEvidenciaOT

// ── [MIG446/447] Trabajo hecho por un tercero ───────────────────────────────
//
// El campo `equipo_externo` del plan nunca fue esto: era una nota de ubicación
// donde la gente escribía patentes, faenas y hasta nombres de mecánicos propios.
// Esto sí es una declaración, con proveedor y motivo, y la autoriza otra persona.

export async function declararTrabajoExterno(
  otId: string, externo: boolean, proveedor?: string | null, motivo?: string | null,
) {
  const { data, error } = await supabase.rpc('rpc_taller_declarar_externo', {
    p_ot_id: otId, p_externo: externo,
    p_proveedor: proveedor ?? null, p_motivo: motivo ?? null,
  })
  if (error) throw error
  return data as { success: boolean; folio: string; externo: boolean }
}

export async function autorizarTrabajoExterno(otId: string) {
  const { data, error } = await supabase.rpc('rpc_taller_autorizar_externo', { p_ot_id: otId })
  if (error) throw error
  return data as { success: boolean; folio: string }
}
