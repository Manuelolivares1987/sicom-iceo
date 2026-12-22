// [MIG790] Orden de trabajo de emergencia ENEX — lógica pura (se prueba sin
// Supabase). ESM pide subir de urgencia (p. ej. Lomas Bayas, EDS de gasolina):
// el supervisor la crea en terreno, cualquier día y sin señal. Va FUERA del KPI
// y del avance del contrato y se cobra aparte.

/** Lo mínimo de un punto de terreno que necesita el formulario. */
export type PuntoOt = {
  instalacion_id: string
  instalacion: string
  instalacion_tipo: string
  es_comodin: boolean
  faena_id: string
  faena: string
  pauta_ot_id?: string | null
}

/** Lo que escribe el supervisor al crear la OT. */
export type DatosOt = {
  faenaId: string
  /** Punto elegido de la lista; vacío si el lugar se escribe a mano. */
  instalacionId: string
  /** Lugar escrito a mano cuando no está en la lista. */
  lugarNuevo: string
  solicitante: string
  pedido: string
}

export const MIN_SOLICITANTE = 3
export const MIN_PEDIDO = 5
export const MIN_LUGAR = 3

/** Códigos de la pauta PAUTA-OT-EMERGENCIA que se llenan desde el formulario. */
export const CODIGO_SOLICITANTE = 'DS.SOLICITANTE'
export const CODIGO_PEDIDO = 'DS.MOTIVO'

/** Puntos donde se puede abrir una OT: todos menos los camiones «por asignar» y la obra civil. */
export function puntosParaOt<T extends PuntoOt>(puntos: T[]): T[] {
  return puntos
    .filter((p) => !p.es_comodin && p.instalacion_tipo !== 'obra_civil')
    .sort((a, b) => a.faena.localeCompare(b.faena) || a.instalacion.localeCompare(b.instalacion))
}

/** Faenas con puntos descargados en el teléfono, sin repetir. */
export function faenasDe(puntos: PuntoOt[]): { id: string; nombre: string }[] {
  const m = new Map<string, string>()
  for (const p of puntos) if (!m.has(p.faena_id)) m.set(p.faena_id, p.faena)
  return Array.from(m, ([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre))
}

/** La pauta de la OT es una sola para todos los tipos de punto. */
export function pautaOtDe(puntos: PuntoOt[]): string | null {
  return puntos.find((p) => p.pauta_ot_id)?.pauta_ot_id ?? null
}

/** Qué falta para crear la OT, en palabras simples (vacío = se puede crear). */
export function faltantesOt(d: DatosOt): string[] {
  const falta: string[] = []
  if (!d.faenaId) falta.push('la faena')
  if (!d.instalacionId && d.lugarNuevo.trim().length < MIN_LUGAR) falta.push('el punto o el lugar')
  if (d.solicitante.trim().length < MIN_SOLICITANTE) falta.push('quién la pidió en ESM')
  if (d.pedido.trim().length < MIN_PEDIDO) falta.push('qué pidió ESM')
  return falta
}

/** Motivo que queda en la programación (y que ve el planificador en la Gantt). */
export function motivoOt(solicitante: string, pedido: string): string {
  return `OT emergencia · pedida por ${solicitante.trim()}: ${pedido.trim()}`
}

type ItemPauta = { id: string; codigo: string | null; descripcion: string; bloque_orden: number; obligatorio: boolean }

/**
 * Datos de la OT (bloque 0, obligatorios) que siguen en blanco. En la OT no
 * hay pauta larga: quién pidió, qué pidió, qué se encontró y cómo quedó el
 * equipo son el informe, así que sin ellos no se cierra.
 */
export function datosOtVacios<T extends ItemPauta>(items: T[], textoDe: (id: string) => string | undefined): T[] {
  return items.filter((it) => it.bloque_orden === 0 && it.obligatorio && !(textoDe(it.id) ?? '').trim())
}
