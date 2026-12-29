import { supabase } from '@/lib/supabase'
import { conRespaldo } from '@/lib/offline/terreno-cache'
import type { EquipoBuscado, OSDePatente, OTDePatente } from '@/lib/taller-buscador'

const SELECT_OT = `id, folio, tipo, estado, fecha_programada, fecha_termino, created_at,
  preparacion_ok_at, archivado_at, observaciones, trabajo_realizado, cuadrilla,
  tecnico:taller_tecnicos(nombre),
  responsable:usuarios_perfil!ordenes_trabajo_responsable_id_fkey(nombre_completo),
  jornadas:taller_plan_semanal_ots!taller_plan_semanal_ots_ot_id_fkey(titulo, cuadrilla)`

const SELECT_OS = `id, folio, ot_id, titulo, descripcion, estado, responsable, quienes,
  horas_estimadas, horas_reales, ncs, created_at, cerrada_at, es_externo, proveedor_externo`

/** Todas las patentes. Quedan guardadas: el buscador sugiere aunque no haya señal. */
export function getEquiposConPatente(): Promise<EquipoBuscado[]> {
  return conRespaldo('taller:patentes', async () => {
    const { data, error } = await supabase
      .from('activos').select('id, patente, nombre, codigo')
      .not('patente', 'is', null).order('patente')
    if (error) throw new Error(error.message)
    return (data ?? []) as EquipoBuscado[]
  })
}

type Consulta = { ots: OTDePatente[]; os: OSDePatente[]; consultado_at: string }
/** `guardado`: el servidor no contestó y esto es la copia del teléfono. */
export type HistorialPatente = Consulta & { guardado: boolean }

/**
 * TODAS las OT y OS de un camión, sin filtrar por estado, archivo ni persona.
 * Guarda la última consulta de cada patente para verla sin señal. Con señal débil
 * también puede salir la copia guardada: `guardado` lo dice, para no mostrar como
 * actual algo viejo.
 */
export async function getHistorialPatente(e: EquipoBuscado): Promise<HistorialPatente> {
  let recienTraido: Consulta | null = null
  const consulta = await conRespaldo<Consulta>(`taller:historial:${e.id}`, async () => {
    const [ots, os] = await Promise.all([
      supabase.from('ordenes_trabajo').select(SELECT_OT).eq('activo_id', e.id)
        .order('created_at', { ascending: false }),
      supabase.from('v_taller_os').select(SELECT_OS).eq('patente', e.patente)
        .order('created_at', { ascending: true }),
    ])
    if (ots.error) throw new Error(ots.error.message)
    if (os.error) throw new Error(os.error.message)
    recienTraido = {
      ots: (ots.data ?? []) as unknown as OTDePatente[],
      os: (os.data ?? []) as unknown as OSDePatente[],
      consultado_at: new Date().toISOString(),
    }
    return recienTraido
  })
  return { ...consulta, guardado: consulta !== recienTraido }
}
