// Qué equipos son flota para Mantenimiento preventivo, de qué zona son y dónde
// están. El lugar es el del planificador (ubicacion_actual): la faena de la ficha
// (faena_id) quedó atrasada en muchos equipos. El GPS corrige si está en taller.
// Fuera: bombas y equipos menores, camiones de otros (es_externo) y lo que está
// en venta o vendido, que ya no cuenta como flota operable (MIG585).
import { supabase } from '@/lib/supabase'

const TIPOS_VEHICULO = ['camion_cisterna', 'camion', 'camioneta', 'lubrimovil']
const COMERCIAL_FUERA = ['en_venta', 'vendido']
export const ZONAS = ['Calama', 'Coquimbo'] as const
export const SIN_ZONA = 'Sin zona'
export type FiltroZona = 'todas' | (typeof ZONAS)[number] | typeof SIN_ZONA

export type FichaFlota = {
  id: string; tipo: string | null; operacion: string | null
  es_externo: boolean | null; estado_comercial: string | null
}
export type UbicacionFlota = {
  ubicacion_actual: string | null; cliente_actual: string | null
  gps: { latitud: number | string | null; longitud: number | string | null; ts_gps: string | null } | null
}
export type EnFlota = { zona: string; lugar: string; ot: string | null }

export const esFlota = (f: FichaFlota) =>
  TIPOS_VEHICULO.includes(f.tipo ?? '') && !f.es_externo && !COMERCIAL_FUERA.includes(f.estado_comercial ?? '')

export const zonaDe = (operacion: string | null): string =>
  ZONAS.find((z) => z === operacion) ?? SIN_ZONA

const TALLERES = [
  { nombre: 'Taller Coquimbo', lat: -29.9755, lng: -71.2655 },
  { nombre: 'Taller Calama', lat: -22.503, lng: -68.931 },
]
const RADIO_TALLER_KM = 1
const GPS_VIGENTE_MS = 48 * 3_600_000
const KM_POR_GRADO = 111.32

/** Dónde está el equipo: taller si el GPS lo ve ahí; si no, lo que dice el planificador. */
export function lugarDe(u: UbicacionFlota, ahora = Date.now()): string {
  const cliente = u.cliente_actual && !/^sin contrato$/i.test(u.cliente_actual.trim()) ? u.cliente_actual.trim() : null
  const conCliente = (lugar: string) => (cliente && cliente !== lugar ? `${lugar} · ${cliente}` : lugar)
  const ficha = u.ubicacion_actual?.trim() || null
  const { latitud, longitud, ts_gps } = u.gps ?? {}
  if (latitud != null && longitud != null && ts_gps && ahora - Date.parse(ts_gps) < GPS_VIGENTE_MS) {
    const taller = TALLERES.find((t) => Math.hypot(
      (Number(latitud) - t.lat) * KM_POR_GRADO,
      (Number(longitud) - t.lng) * KM_POR_GRADO * Math.cos((t.lat * Math.PI) / 180)) <= RADIO_TALLER_KM)
    if (taller) return conCliente(taller.nombre)
    if (ficha && /^taller/i.test(ficha)) return conCliente('Fuera del taller según GPS')
  }
  return conCliente(ficha ?? 'Sin ubicación')
}

const OT_ABIERTA = ['creada', 'asignada', 'en_ejecucion', 'pausada'] as const

/** La flota con su zona, lugar y OT preventiva abierta. El que no está acá no es flota. */
export async function getFlota(): Promise<Record<string, EnFlota>> {
  const [activos, ots] = await Promise.all([
    supabase.from('activos')
      .select('id, tipo, operacion, es_externo, estado_comercial, ubicacion_actual, cliente_actual, gps_estado_actual(latitud, longitud, ts_gps)')
      .in('tipo', TIPOS_VEHICULO),
    supabase.from('ordenes_trabajo').select('activo_id, folio')
      .not('plan_mantenimiento_id', 'is', null).in('estado', [...OT_ABIERTA])
      .order('fecha_programada', { ascending: true }),
  ])
  if (activos.error) throw new Error(activos.error.message)
  if (ots.error) throw new Error(ots.error.message)
  // Si hay varias abiertas queda la programada más tarde, que es la vigente.
  const ot = new Map((ots.data ?? []).map((o) => [o.activo_id as string, o.folio as string]))
  type Fila = FichaFlota & Omit<UbicacionFlota, 'gps'> & { gps_estado_actual: UbicacionFlota['gps'] | UbicacionFlota['gps'][] }
  return Object.fromEntries(((activos.data ?? []) as unknown as Fila[]).filter(esFlota).map((f) => {
    const gps = [f.gps_estado_actual].flat()[0] ?? null
    return [f.id, { zona: zonaDe(f.operacion), lugar: lugarDe({ ...f, gps }), ot: ot.get(f.id) ?? null }]
  }))
}

const GRUPOS = [
  { grupo: 'Vencidas', es: (s: string | null | undefined) => s === 'vencida' },
  { grupo: 'Próximas a vencer', es: (s: string | null | undefined) => s === 'proxima' },
  { grupo: 'Resto de la flota', es: (s: string | null | undefined) => s !== 'vencida' && s !== 'proxima' },
] as const
export type GrupoUrgencia = (typeof GRUPOS)[number]['grupo']

/** Todo lo vencido, lo próximo y el resto, en ese orden; cada grupo separado por zona. */
export function porUrgenciaYZona<T>(
  filas: T[], situacion: (f: T) => string | null | undefined, zona: (f: T) => string | null | undefined,
): { grupo: GrupoUrgencia; zona: string; filas: T[] }[] {
  return GRUPOS.flatMap(({ grupo, es }) =>
    porZona(filas.filter((f) => es(situacion(f))), zona).map((g) => ({ grupo, ...g })))
}

/** Filas separadas por zona, sin perder el orden que traen. */
export function porZona<T>(filas: T[], zona: (f: T) => string | null | undefined): { zona: string; filas: T[] }[] {
  return [...ZONAS, SIN_ZONA]
    .map((z) => ({ zona: z as string, filas: filas.filter((f) => (zona(f) ?? SIN_ZONA) === z) }))
    .filter((g) => g.filas.length > 0)
}
