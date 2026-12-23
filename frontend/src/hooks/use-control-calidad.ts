import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { MedicionNeumatico } from '@/lib/calidad-neumaticos'

// ============================================================================
// Control de Calidad — Gate 1 (chequeo cruzado), Gate 2 (auditoria), diferidos.
// Llama a los RPC de la MIG 125 y a las vistas v_*.
// ============================================================================

export type ChequeoCruzadoItem = {
  id: string
  orden: number
  categoria: string
  descripcion: string
  obligatorio: boolean
  requiere_foto: boolean
  resultado: 'ok' | 'no_ok' | 'na' | 'pendiente'
  observacion: string | null
  foto_url: string | null
}

export type AuditoriaItem = {
  id: string
  categoria: 'tecnica' | 'documentacion'
  orden: number
  descripcion: string
  obligatorio: boolean
  critico: boolean
  resultado: 'ok' | 'no_ok' | 'na' | 'pendiente'
  observacion: string | null
  foto_url: string | null
  referencia_cert_id: string | null
  /** Bloque del checklist V03 para agrupar en pantalla (MIG260). */
  bloque: string | null
  bloque_orden: number | null
  requiere_foto: boolean
  /** false = no corresponde al tipo de este equipo; se carga igual. MIG260. */
  aplica_tipo: boolean
  /** [MIG778] Mediciones digitadas (neumáticos: presión, banda, torque por posición). */
  mediciones?: MedicionNeumatico[] | null
}

// ── Queries ──────────────────────────────────────────────────────────────

/** Cola Gate 1. Por SoD se ocultan los chequeos cuyo ejecutor es el usuario. */
export function useChequeosCruzadosPendientes(excluirUserId?: string) {
  return useQuery({
    queryKey: ['cc-pendientes', excluirUserId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_chequeos_cruzados_pendientes')
        .select('*')
      if (error) throw error
      const rows = data ?? []
      return excluirUserId ? rows.filter((r: any) => r.ejecutor_id !== excluirUserId) : rows
    },
    staleTime: 15_000,
  })
}

export function useChequeoCruzadoItems(chequeoId?: string) {
  return useQuery({
    queryKey: ['cc-items', chequeoId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taller_chequeo_cruzado_items')
        .select('*')
        .eq('chequeo_id', chequeoId!)
        .order('orden')
      if (error) throw error
      return (data ?? []) as ChequeoCruzadoItem[]
    },
    enabled: !!chequeoId,
  })
}

export function useAuditoriasPendientes() {
  return useQuery({
    queryKey: ['aud-pendientes'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_auditorias_calidad_pendientes')
        .select('*')
      if (error) throw error
      return data ?? []
    },
    staleTime: 15_000,
  })
}

export function useAuditoriaItems(auditoriaId?: string) {
  return useQuery({
    queryKey: ['aud-items', auditoriaId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('auditoria_calidad_items')
        .select('*')
        .eq('auditoria_id', auditoriaId!)
        .order('categoria')
        .order('orden')
      if (error) throw error
      return (data ?? []) as AuditoriaItem[]
    },
    enabled: !!auditoriaId,
  })
}

export function useDiferidosActivo(activoId?: string) {
  return useQuery({
    queryKey: ['diferidos-activo', activoId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_items_diferidos_activo')
        .select('*')
        .eq('activo_id', activoId!)
        .order('plazo_fecha_limite', { nullsFirst: false })
      if (error) throw error
      return data ?? []
    },
    enabled: !!activoId,
  })
}

export function useKpiCalidadTaller() {
  return useQuery({
    queryKey: ['kpi-calidad-taller'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_kpi_calidad_taller')
        .select('*')
        .single()
      if (error) throw error
      return data
    },
    staleTime: 60_000,
  })
}

/** Equipos en mantención candidatos a auditar (Gate 2). */
/** [MIG747] ¿Este usuario inspecciona en terreno equipos de taller externo (Calama)? */
export function useCalidadPuedeTerreno() {
  return useQuery({
    queryKey: ['calidad-puede-terreno'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_calidad_puede_terreno', {})
      if (error) return false
      return data === true
    },
  })
}

export function useEquiposParaAuditar() {
  return useQuery({
    queryKey: ['equipos-para-auditar'],
    queryFn: async () => {
      // Auditar: equipos en mantención/fuera de servicio/tránsito, y también
      // (primera instancia) los que están comercialmente 'disponible'.
      const { data, error } = await supabase
        .from('activos')
        .select('id, codigo, patente, nombre, estado, estado_comercial, operacion')
        // [MIG747] Los de Calama (taller externo) siempre: su supervisor los
        // revisa al salir del taller externo y Calidad firma a distancia.
        .or('estado.in.(en_mantenimiento,fuera_servicio,en_transito),estado_comercial.eq.disponible,operacion.eq.Calama')
        .order('patente')
      if (error) throw error
      return data ?? []
    },
    staleTime: 30_000,
  })
}

// ── Mutations ────────────────────────────────────────────────────────────

export function useResolverChequeoCruzado() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (args: {
      chequeo_id: string
      resultado: 'aprobado' | 'aprobado_con_obs' | 'rechazado'
      items: Array<{ id: string; resultado: string; observacion?: string | null; foto_url?: string | null }>
      avance_verificado?: number | null
      observaciones?: string | null
      firma_url?: string | null
      evidencias?: unknown[]
    }) => {
      const { data, error } = await supabase.rpc('fn_resolver_chequeo_cruzado', {
        p_chequeo_id: args.chequeo_id,
        p_resultado: args.resultado,
        p_items: args.items,
        p_avance_verificado: args.avance_verificado ?? null,
        p_observaciones: args.observaciones ?? null,
        p_firma_url: args.firma_url ?? null,
        p_evidencias: args.evidencias ?? [],
      })
      if (error) throw error
      return data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cc-pendientes'] })
      qc.invalidateQueries({ queryKey: ['kpi-calidad-taller'] })
    },
  })
}

export function useIniciarAuditoria() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (args: { activo_id: string; ot_id?: string | null }) => {
      const { data, error } = await supabase.rpc('fn_iniciar_auditoria_calidad', {
        p_activo_id: args.activo_id,
        p_ot_id: args.ot_id ?? null,
      })
      if (error) throw error
      return data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['aud-pendientes'] })
      qc.invalidateQueries({ queryKey: ['equipos-para-auditar'] })
    },
  })
}

export type AvanceItemPatch = {
  id: string
  resultado?: string
  observacion?: string | null
  foto_url?: string | null
  mediciones?: MedicionNeumatico[]
}

/**
 * Refleja en la lista cacheada lo que el RPC acaba de grabar, con el MISMO
 * criterio que `rpc_guardar_avance_auditoria`: solo pisa los campos que
 * viajaron en el patch (allá es un COALESCE por columna). Un patch que trae
 * únicamente la foto no puede borrar la observación ya guardada.
 */
export function aplicarAvanceEnItems(
  items: AuditoriaItem[],
  patches: AvanceItemPatch[],
): AuditoriaItem[] {
  if (patches.length === 0) return items
  return items.map((it) => {
    const p = patches.find((x) => x.id === it.id)
    if (!p) return it
    return {
      ...it,
      resultado: (p.resultado ?? it.resultado) as AuditoriaItem['resultado'],
      observacion: p.observacion !== undefined ? p.observacion : it.observacion,
      foto_url: p.foto_url !== undefined ? p.foto_url : it.foto_url,
      mediciones: p.mediciones !== undefined ? p.mediciones : it.mediciones,
    }
  })
}

/**
 * Guardado parcial (MIG260). Antes los 188 ítems vivían solo en la memoria del
 * navegador hasta apretar Aprobar: una recarga borraba horas de trabajo.
 */
export function useGuardarAvanceAuditoria() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (args: {
      auditoria_id: string
      items: AvanceItemPatch[]
    }) => {
      const { data, error } = await supabase.rpc('rpc_guardar_avance_auditoria', {
        p_auditoria_id: args.auditoria_id,
        p_items: args.items,
      })
      if (error) throw error
      return data as { guardados: number; marcados: number; total: number }
    },
    onSuccess: (_data, args) => {
      // El caché de ítems dura 5 min (staleTime global): al volver a la
      // auditoría dentro de esa ventana react-query devolvía la copia ANTERIOR
      // al autoguardado y el comentario recién escrito se veía en blanco. Se
      // escribe lo guardado en el caché en vez de invalidar y refetchear 188
      // filas en cada pausa de tecleo.
      qc.setQueryData(['aud-items', args.auditoria_id], (prev?: AuditoriaItem[]) =>
        prev && aplicarAvanceEnItems(prev, args.items))
      qc.invalidateQueries({ queryKey: ['aud-pendientes'] })
    },
  })
}

export function useResolverAuditoria() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (args: {
      auditoria_id: string
      resultado: 'aprobado' | 'aprobado_con_observaciones' | 'rechazado'
      items: Array<{ id: string; resultado: string; observacion?: string | null; foto_url?: string | null }>
      motivo_rechazo?: string | null
      observaciones?: string | null
      firma_url?: string | null
      evidencias?: unknown[]
      dias_vigencia?: number
    }) => {
      const { data, error } = await supabase.rpc('fn_resolver_auditoria_calidad', {
        p_auditoria_id: args.auditoria_id,
        p_resultado: args.resultado,
        p_items: args.items,
        p_motivo_rechazo: args.motivo_rechazo ?? null,
        p_observaciones: args.observaciones ?? null,
        p_firma_url: args.firma_url ?? null,
        p_evidencias: args.evidencias ?? [],
        p_dias_vigencia: args.dias_vigencia ?? 3,
      })
      if (error) throw error
      return data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['informes-salida'] })
      qc.invalidateQueries({ queryKey: ['nc-auditoria'] })
      qc.invalidateQueries({ queryKey: ['aud-pendientes'] })
      qc.invalidateQueries({ queryKey: ['kpi-calidad-taller'] })
      qc.invalidateQueries({ queryKey: ['flota-vehicular'] })
    },
  })
}

export function useDiferirItem() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (args: {
      activo_id: string
      descripcion: string
      sistema?: string | null
      severidad?: 'baja' | 'media' | 'alta' | 'critica'
      es_seguridad?: boolean
      motivo?: string | null
      origen_tipo?: string
      origen_ot_id?: string | null
      origen_auditoria_id?: string | null
      origen_chequeo_id?: string | null
    }) => {
      const { data, error } = await supabase.rpc('fn_diferir_item', {
        p_activo_id: args.activo_id,
        p_descripcion: args.descripcion,
        p_sistema: args.sistema ?? null,
        p_severidad: args.severidad ?? 'media',
        p_es_seguridad: args.es_seguridad ?? false,
        p_motivo: args.motivo ?? null,
        p_origen_tipo: args.origen_tipo ?? 'manual',
        p_origen_ot_id: args.origen_ot_id ?? null,
        p_origen_auditoria_id: args.origen_auditoria_id ?? null,
        p_origen_chequeo_id: args.origen_chequeo_id ?? null,
      })
      if (error) throw error
      return data
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['diferidos-activo', vars.activo_id] })
      qc.invalidateQueries({ queryKey: ['kpi-calidad-taller'] })
    },
  })
}

export function useGenerarOtPendientes() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (activo_id: string) => {
      const { data, error } = await supabase.rpc('fn_generar_ot_pendientes', { p_activo_id: activo_id })
      if (error) throw error
      return data
    },
    onSuccess: (_d, activo_id) => {
      qc.invalidateQueries({ queryKey: ['diferidos-activo', activo_id] })
      qc.invalidateQueries({ queryKey: ['ordenes-trabajo'] })
    },
  })
}
