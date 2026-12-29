// Buscador por patente de la app de terreno del taller: reglas puras.
// Se digita la patente y salen TODAS las OT y OS del camión: abiertas,
// terminadas y anuladas, sin importar a quién estén asignadas.
import type { Tono } from '@/components/operaciones/ui'

export type EquipoBuscado = { id: string; patente: string; nombre: string | null; codigo: string | null }

export type OTDePatente = {
  id: string
  folio: string
  tipo: string
  estado: string
  fecha_programada: string | null
  fecha_termino: string | null
  created_at: string
  preparacion_ok_at: string | null
  archivado_at: string | null
  observaciones: string | null
  trabajo_realizado: string | null
  cuadrilla: string | null
  tecnico: { nombre: string } | null
  responsable: { nombre_completo: string } | null
  jornadas: { titulo: string | null; cuadrilla: string | null }[] | null
}

export type OSDePatente = {
  id: string
  folio: string
  ot_id: string
  titulo: string
  descripcion: string | null
  estado: string
  responsable: string | null
  quienes: string | null
  horas_estimadas: number | null
  horas_reales: number
  ncs: number
  created_at: string
  cerrada_at: string | null
  es_externo: boolean
  proveedor_externo: string | null
}

export type OTConOS = OTDePatente & { os: OSDePatente[] }
export type GrupoOT = 'abiertas' | 'terminadas' | 'anuladas'

export const ESTADO_OT: Record<string, { texto: string; tono: Tono; grupo: GrupoOT }> = {
  creada: { texto: 'Sin empezar', tono: 'gris', grupo: 'abiertas' },
  asignada: { texto: 'Asignada', tono: 'ambar', grupo: 'abiertas' },
  en_ejecucion: { texto: 'Trabajando', tono: 'verde', grupo: 'abiertas' },
  pausada: { texto: 'En pausa', tono: 'ambar', grupo: 'abiertas' },
  ejecutada_ok: { texto: 'Terminada', tono: 'verde', grupo: 'terminadas' },
  ejecutada_con_observaciones: { texto: 'Terminada con pendientes', tono: 'ambar', grupo: 'terminadas' },
  cerrada: { texto: 'Cerrada', tono: 'gris', grupo: 'terminadas' },
  no_ejecutada: { texto: 'No se hizo', tono: 'rojo', grupo: 'anuladas' },
  cancelada: { texto: 'Anulada', tono: 'rojo', grupo: 'anuladas' },
}

export const TIPO_OT: Record<string, string> = {
  preventivo: 'Preventiva', correctivo: 'Correctiva', inspeccion: 'Inspección',
  lubricacion: 'Lubricación', abastecimiento: 'Abastecimiento', inventario: 'Inventario',
  regularizacion: 'Regularización', verificacion_disponibilidad: 'Verificación',
  inspeccion_recepcion: 'Recepción',
}

export const TONO_OS: Record<string, Tono> = {
  abierta: 'ambar', en_ejecucion: 'verde', pausada: 'ambar', finalizada: 'gris', anulada: 'rojo',
}

/** «hhwb 44», «HHWB-44» y «hhwb44» son la misma patente. */
export function normalizarPatente(texto: string): string {
  return texto.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** Equipos cuya patente contiene lo digitado; primero las que parten igual. */
export function buscarEquipos(equipos: EquipoBuscado[], texto: string): EquipoBuscado[] {
  const q = normalizarPatente(texto)
  if (q.length < 2) return []
  const parte = (e: EquipoBuscado) => (normalizarPatente(e.patente).startsWith(q) ? 0 : 1)
  return equipos
    .filter((e) => normalizarPatente(e.patente).includes(q))
    .sort((a, b) => parte(a) - parte(b) || a.patente.localeCompare(b.patente))
}

/** Dónde queda el buscador de una patente; la usan las OT y OS para volver a él. */
export function rutaBuscador(patente: string): string {
  return `/m/taller/buscar?p=${encodeURIComponent(patente)}`
}

/** La patente digitada completa, o null si todavía falta o no existe. */
export function equipoExacto(equipos: EquipoBuscado[], texto: string): EquipoBuscado | null {
  const q = normalizarPatente(texto)
  return q ? equipos.find((e) => normalizarPatente(e.patente) === q) ?? null : null
}

/** Cuelga cada OS de su OT y reparte en abiertas, terminadas y anuladas. */
export function agruparOTs(ots: OTDePatente[], os: OSDePatente[]): Record<GrupoOT, OTConOS[]> {
  const res: Record<GrupoOT, OTConOS[]> = { abiertas: [], terminadas: [], anuladas: [] }
  const ordenadas = [...ots].sort((a, b) => b.created_at.localeCompare(a.created_at))
  for (const ot of ordenadas) {
    // Un estado que no conocemos se muestra como abierto: mejor a la vista que perdido.
    const grupo = ESTADO_OT[ot.estado]?.grupo ?? 'abiertas'
    res[grupo].push({ ...ot, os: os.filter((o) => o.ot_id === ot.id) })
  }
  return res
}

/** ¿Se puede abrir en la app para trabajar? Misma regla que v_taller_mecanico_ots. */
export function sePuedeTrabajar(ot: OTDePatente): boolean {
  return !!ot.preparacion_ok_at && ['asignada', 'en_ejecucion', 'pausada'].includes(ot.estado)
}

const unicos = (xs: (string | null | undefined)[]) =>
  Array.from(new Set(xs.map((x) => x?.trim()).filter((x): x is string => !!x)))

/** Qué trabajo es: el título del plan o la primera línea de las observaciones. */
export function tituloOT(ot: OTDePatente): string | null {
  const plan = unicos((ot.jornadas ?? []).map((j) => j.titulo)).join(' · ')
  if (plan) return plan
  return ot.observaciones?.split('\n').map((l) => l.trim()).find(Boolean) ?? null
}

/** Quién la hizo o la tiene: la cuadrilla del plan, el técnico o el responsable. */
export function quienesOT(ot: OTDePatente): string | null {
  const nombres = unicos([ot.cuadrilla, ...(ot.jornadas ?? []).map((j) => j.cuadrilla)].flatMap((c) => c?.split(',') ?? []))
  if (nombres.length > 0) return nombres.join(', ')
  return ot.tecnico?.nombre ?? ot.responsable?.nombre_completo ?? null
}
