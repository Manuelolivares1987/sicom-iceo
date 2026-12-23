// Lógica offline-first de la app del mecánico de taller.
// - Cache de OTs liberadas y de su checklist V03 (para operar sin internet).
// - Cola de cambios pendientes (resultado/observación/foto/cronómetro).
// - Overlay: aplica lo pendiente sobre la cache para que la UI refleje lo local.
// - Sync: sube fotos y aplica los cambios contra Supabase al reconectar.

import { iniciarOS, pausarOS, finalizarOS } from '@/lib/services/taller-os'
import { haySesionServidor } from '@/lib/supabase'
import { supabase } from '@/lib/supabase'
import { getChecklistV3OT, type ChecklistV3Item } from '@/lib/services/taller-plan-semanal'
import { actualizarItem, subirFotoItem } from '@/lib/services/checklist-v2'
import { yaExisteEnStorage } from '@/lib/image/evidencia'
import {
  rpcIniciarEjecucion, rpcPausarEjecucionOT, rpcReanudarEjecucionOT,
} from '@/lib/services/taller-plan-semanal'
import { getRecursosOT, solicitarRecurso, subirFotoRecurso, type OTRecurso } from '@/lib/services/ot-recursos'
import { getNotasOT, subirFotoNota, agregarNotaOT, type OTNota } from '@/lib/services/ot-notas'
import { marcarNcCorregida, subirFotoCorreccion } from '@/lib/services/nc-correccion'
import { tallerDB, newId, type TallerPending } from './taller-db'
import type { MedicionItem, RelojTaller } from '@/lib/services/taller-plan-semanal'

const FIRMA_BUCKET = 'calama-firmas'
// [05-12-2026] Ruta FIJA por firma (id del archivo en la cola): si la subida
// llegó y la respuesta se perdió, el reintento recibe «ya existe» y sigue.
async function subirFirmaMecanico(blob: Blob, nombreFijo: string): Promise<string> {
  const path = `taller-mecanico-firmas/${nombreFijo}.png`
  const { error } = await supabase.storage.from(FIRMA_BUCKET).upload(path, blob, { contentType: 'image/png', upsert: false })
  if (error && !yaExisteEnStorage(error)) throw error
  return supabase.storage.from(FIRMA_BUCKET).getPublicUrl(path).data.publicUrl
}

export type MecanicoOT = {
  ot_id: string
  ot_folio: string
  ot_tipo: string
  ot_estado: string
  ot_prioridad: string
  preparacion_ok_at: string | null
  fecha_programada: string | null
  activo_id: string | null
  activo_codigo: string | null
  activo_nombre: string | null
  activo_patente: string | null
  cuadrilla: string | null
  responsable_id: string | null
  responsable: string | null
  /** TRUE si la OT trae el nombre/cuenta del usuario autenticado (MIG193). */
  asignada_a_mi: boolean | null
  checklist_total: number | null
  checklist_completados: number | null
  tiempo_estimado_total_min: number | null
  /** [MIG496] Lo que comprometió el planificador (MIG493): total HH de la visita. */
  horas_planificadas: number | null
  /** [MIG496] Último día planificado de la OT: la fecha de entrega comprometida. */
  fecha_entrega_plan: string | null
  /**
   * [MIG541] El día VIGENTE del plan: la próxima jornada (o la última si todas
   * pasaron). Una OT replanificada agrupa acá, no en su fecha original.
   */
  fecha_grupo: string | null
  /** [MIG608] Título de la tarea programada (terreno, soldadura…), si viene de una. */
  tarea_titulo?: string | null
  /** [MIG624] El reloj de cada mecánico que está en la OT. */
  relojes?: RelojTaller[]
  /** [05-12-2026] Solo en el teléfono: «Terminé» apretado y todavía sin subir,
   *  o rechazado por el servidor (con el motivo en palabras simples). */
  cierre_local?: 'por_subir' | 'rechazado'
  cierre_motivo?: string | null
}

const isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine)

// ── OTs ─────────────────────────────────────────────────────────────────────
export async function fetchAndCacheOTs(): Promise<MecanicoOT[]> {
  const { data, error } = await supabase.from('v_taller_mecanico_ots').select('*')
  if (error) throw error
  const list = (data ?? []) as MecanicoOT[]
  await tallerDB().cache.put({ key: 'ots', value: list, updated_at: new Date().toISOString() })
  // [MIG745] Los puntos de retención quedan en el teléfono: sin señal el
  // mecánico igual sabe que la OT espera la firma de Calidad.
  void cachePuntosRetencion(list.map((o) => o.ot_id)).catch(() => undefined)
  return list
}

// ── Puntos de retención de Calidad (MIG745) ──────────────────────────────────
export interface PuntoRetencionCache { id: string; ot_id: string; estado: string; [k: string]: unknown }

export async function cachePuntosRetencion(otIds: string[]): Promise<void> {
  if (!otIds.length) return
  const { data, error } = await supabase.from('v_calidad_puntos_retencion').select('*').in('ot_id', otIds)
  if (error) throw error
  const ahora = new Date().toISOString()
  for (const id of otIds) {
    const filas = ((data ?? []) as PuntoRetencionCache[]).filter((p) => p.ot_id === id)
    await tallerDB().cache.put({ key: `puntos:${id}`, value: filas, updated_at: ahora })
  }
}

/** Con señal trae y guarda; sin señal (o si falla) devuelve lo guardado. */
export async function getPuntosRetencionOT(otId: string): Promise<{ filas: PuntoRetencionCache[]; guardado_at: string | null }> {
  if (isOnline()) {
    try {
      const { data, error } = await supabase.from('v_calidad_puntos_retencion').select('*').eq('ot_id', otId)
      if (error) throw error
      const filas = (data ?? []) as PuntoRetencionCache[]
      await tallerDB().cache.put({ key: `puntos:${otId}`, value: filas, updated_at: new Date().toISOString() })
      return { filas, guardado_at: null }
    } catch { /* cae a lo guardado */ }
  }
  const row = await tallerDB().cache.get(`puntos:${otId}`)
  return { filas: (row?.value as PuntoRetencionCache[]) ?? [], guardado_at: row?.updated_at ?? null }
}

const PR_ABIERTO = ['pendiente', 'solicitado', 'rechazado']
/** Puntos sin firmar de la OT según lo guardado en el teléfono. */
export async function puntosAbiertosGuardados(otId: string): Promise<PuntoRetencionCache[]> {
  const row = await tallerDB().cache.get(`puntos:${otId}`)
  return ((row?.value as PuntoRetencionCache[]) ?? []).filter((p) => PR_ABIERTO.includes(p.estado))
}

export async function getCachedOTs(): Promise<MecanicoOT[]> {
  const row = await tallerDB().cache.get('ots')
  return (row?.value as MecanicoOT[]) ?? []
}

export async function getOTs(): Promise<MecanicoOT[]> {
  let list: MecanicoOT[]
  if (isOnline()) { try { list = await fetchAndCacheOTs() } catch { list = await getCachedOTs() } }
  else list = await getCachedOTs()
  return conCierresLocales(list)
}

/**
 * [05-12-2026] «Terminé» apretado sin señal: la OT sigue en la lista como
 * «Terminada · por subir» (antes desaparecía y el mecánico no sabía si quedó).
 * Si el servidor rechazó el cierre, vuelve a verse con el motivo.
 */
async function conCierresLocales(list: MecanicoOT[]): Promise<MecanicoOT[]> {
  let cierres: TallerPending[] = []
  try {
    cierres = (await tallerDB().pending.where('kind').equals('timing').toArray())
      .filter((p) => p.accion === 'finalizar')
  } catch { return list }
  if (!cierres.length) return list
  const porOT = new Map(cierres.map((p) => [p.ot_id, p]))
  return list.map((o) => {
    const p = porOT.get(o.ot_id)
    if (!p) return o
    return p.rechazo
      ? { ...o, cierre_local: 'rechazado' as const, cierre_motivo: p.last_error }
      : { ...o, cierre_local: 'por_subir' as const, cierre_motivo: null }
  })
}

// ── Checklist ────────────────────────────────────────────────────────────────
async function fetchAndCacheChecklist(otId: string): Promise<ChecklistV3Item[]> {
  const items = await getChecklistV3OT(otId)
  await tallerDB().cache.put({ key: `checklist:${otId}`, value: items, updated_at: new Date().toISOString() })
  return items
}

async function getCachedChecklist(otId: string): Promise<ChecklistV3Item[]> {
  const row = await tallerDB().cache.get(`checklist:${otId}`)
  return (row?.value as ChecklistV3Item[]) ?? []
}

/** Checklist con lo pendiente aplicado encima (para la UI). */
export async function getChecklistMecanico(otId: string): Promise<ChecklistV3Item[]> {
  let base: ChecklistV3Item[]
  if (isOnline()) {
    try { base = await fetchAndCacheChecklist(otId) } catch { base = await getCachedChecklist(otId) }
  } else {
    base = await getCachedChecklist(otId)
  }

  const pend = (await tallerDB().pending.where('ot_id').equals(otId).toArray())
    .filter((p) => p.kind === 'item')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  if (pend.length === 0) return base

  // Acumular pendientes por ítem (en orden cronológico).
  const acc = new Map<string, {
    resultado?: string; observacion?: string | null; observado?: boolean; fotos_blob_ids?: string[]
    mediciones?: MedicionItem; valor_numerico?: number | null
    firmas_blob_ids?: { campo: string; blob_id: string }[]
  }>()
  for (const p of pend) {
    if (!p.instance_item_id) continue
    const cur = acc.get(p.instance_item_id) ?? {}
    if (p.resultado !== undefined) cur.resultado = p.resultado
    if (p.observacion !== undefined) cur.observacion = p.observacion
    if (p.observado !== undefined) cur.observado = p.observado
    // Fotos pendientes: nuevas (array) o legado (una sola).
    const nuevas = p.fotos_blob_ids?.length ? p.fotos_blob_ids : (p.foto_blob_id ? [p.foto_blob_id] : [])
    if (nuevas.length) cur.fotos_blob_ids = [...(cur.fotos_blob_ids ?? []), ...nuevas]
    if (p.mediciones !== undefined) cur.mediciones = p.mediciones
    if (p.valor_numerico !== undefined) cur.valor_numerico = p.valor_numerico
    if (p.firmas_blob_ids?.length) cur.firmas_blob_ids = [...(cur.firmas_blob_ids ?? []), ...p.firmas_blob_ids]
    acc.set(p.instance_item_id, cur)
  }

  return Promise.all(base.map(async (it) => {
    const a = acc.get(it.instance_item_id)
    if (!a) return it
    // Evidencias ya sincronizadas + las locales pendientes (object URLs).
    const fotos: string[] = it.foto_urls?.length ? [...it.foto_urls] : (it.foto_url ? [it.foto_url] : [])
    for (const bid of a.fotos_blob_ids ?? []) {
      const b = await tallerDB().blobs.get(bid)
      if (b) fotos.push(URL.createObjectURL(b.blob))
    }
    // [MIG496] Firmas pendientes de subir: mostrarlas ya firmadas (object URL).
    let mediciones = a.mediciones !== undefined ? a.mediciones : it.mediciones
    if (a.firmas_blob_ids?.length) {
      const cap: Record<string, unknown> = { ...((mediciones && !Array.isArray(mediciones) ? mediciones : {}) as object) }
      for (const f of a.firmas_blob_ids) {
        const b = await tallerDB().blobs.get(f.blob_id)
        if (b) cap[f.campo] = URL.createObjectURL(b.blob)
      }
      mediciones = cap as MedicionItem
    }
    return {
      ...it,
      resultado: (a.resultado as ChecklistV3Item['resultado']) ?? it.resultado,
      observacion: a.observacion !== undefined ? a.observacion : it.observacion,
      observado: a.observado !== undefined ? a.observado : it.observado,
      foto_url: fotos[0] ?? it.foto_url,
      foto_urls: fotos.length ? fotos : it.foto_urls,
      mediciones,
      valor_numerico: a.valor_numerico !== undefined ? a.valor_numerico : it.valor_numerico,
    }
  }))
}

// ── Recursos para reparar (MIG197) ──────────────────────────────────────────
async function fetchAndCacheRecursos(otId: string): Promise<OTRecurso[]> {
  const items = await getRecursosOT(otId)
  await tallerDB().cache.put({ key: `recursos:${otId}`, value: items, updated_at: new Date().toISOString() })
  return items
}

/** Recursos de la OT con los pendientes de sincronizar encima (para la UI). */
export async function getRecursosMecanico(otId: string): Promise<OTRecurso[]> {
  let base: OTRecurso[]
  if (isOnline()) {
    try { base = await fetchAndCacheRecursos(otId) } catch { base = await getCachedRecursos(otId) }
  } else {
    base = await getCachedRecursos(otId)
  }
  const pend = (await tallerDB().pending.where('ot_id').equals(otId).toArray())
    .filter((p) => p.kind === 'recurso')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  const locales: OTRecurso[] = await Promise.all(pend.map(async (p) => {
    // Fotos aún no subidas: mostrar las locales como object URLs.
    const fotos: string[] = []
    for (const bid of p.fotos_blob_ids ?? []) {
      const b = await tallerDB().blobs.get(bid)
      if (b) fotos.push(URL.createObjectURL(b.blob))
    }
    return {
      id: p.client_uuid, client_uuid: p.client_uuid, ot_id: otId,
      instance_item_id: p.instance_item_id ?? null,
      producto_id: p.producto_id ?? null,
      descripcion: p.descripcion ?? p.producto_nombre ?? null,
      unidad: p.unidad ?? null,
      cantidad: p.cantidad ?? 0, cantidad_aprobada: null,
      comentario: p.comentario ?? null, fotos: fotos.length ? fotos : null, estado: 'solicitado',
      solicitado_por: null, solicitado_nombre: p.solicitado_nombre ?? null,
      agregado_por_jefe: false, validado_por: null, validado_at: null,
      nota_jefe: null, ticket_id: null, created_at: p.created_at,
      producto_codigo: null, producto_nombre: p.producto_nombre ?? null,
      stock_total: null, validado_por_nombre: null, ticket_folio: null, ticket_estado: null,
      oc_id: null, oc_item_id: null, oc_numero: null, oc_numero_externo: null, oc_estado: null,
      oc_fecha_entrega: null, oc_proveedor: null, oc_cantidad_recibida: null,
    }
  }))
  // Evitar duplicados cuando la solicitud ya llegó al servidor (mismo client_uuid).
  const enServer = new Set(base.map((r) => r.client_uuid).filter(Boolean))
  return [...base, ...locales.filter((l) => !enServer.has(l.client_uuid))]
}

async function getCachedRecursos(otId: string): Promise<OTRecurso[]> {
  const row = await tallerDB().cache.get(`recursos:${otId}`)
  return (row?.value as OTRecurso[]) ?? []
}

export async function queueRecurso(params: {
  otId: string
  productoId?: string | null
  productoNombre?: string | null
  descripcion?: string | null
  unidad?: string | null
  cantidad: number
  comentario?: string | null
  solicitadoNombre?: string | null
  fotos?: (File | Blob)[]
  instanceItemId?: string | null
}): Promise<void> {
  const db = tallerDB()
  const fotosIds: string[] = []
  for (const f of params.fotos ?? []) {
    const bid = newId()
    await db.blobs.put({ blob_id: bid, blob: f, mime: (f as File).type || 'image/jpeg' })
    fotosIds.push(bid)
  }
  const row: TallerPending = {
    local_id: newId(), client_uuid: newId(), ot_id: params.otId, kind: 'recurso',
    instance_item_id: params.instanceItemId ?? undefined,
    producto_id: params.productoId ?? null,
    producto_nombre: params.productoNombre ?? null,
    descripcion: params.descripcion ?? null,
    unidad: params.unidad ?? null,
    cantidad: params.cantidad,
    comentario: params.comentario ?? null,
    solicitado_nombre: params.solicitadoNombre ?? null,
    fotos_blob_ids: fotosIds.length ? fotosIds : undefined,
    sync_status: 'pending', retries: 0, last_error: null, created_at: new Date().toISOString(),
  }
  await db.pending.put(row)
  if (isOnline()) {
    try { await syncTallerPending() } catch { /* queda en cola */ }
    const after = await db.pending.get(row.local_id)
    if (after?.sync_status === 'error') {
      throw new Error(after.last_error ?? 'El servidor rechazó la solicitud')
    }
  }
}

// ── Notas con foto (anexo del operador, MIG249) ─────────────────────────────
async function fetchAndCacheNotas(otId: string): Promise<OTNota[]> {
  const items = await getNotasOT(otId)
  await tallerDB().cache.put({ key: `notas:${otId}`, value: items, updated_at: new Date().toISOString() })
  return items
}

async function getCachedNotas(otId: string): Promise<OTNota[]> {
  const row = await tallerDB().cache.get(`notas:${otId}`)
  return (row?.value as OTNota[]) ?? []
}

/** Notas de la OT con las pendientes de sincronizar encima (para la UI). */
export async function getNotasMecanico(otId: string): Promise<OTNota[]> {
  let base: OTNota[]
  if (isOnline()) {
    try { base = await fetchAndCacheNotas(otId) } catch { base = await getCachedNotas(otId) }
  } else {
    base = await getCachedNotas(otId)
  }
  const pend = (await tallerDB().pending.where('ot_id').equals(otId).toArray())
    .filter((p) => p.kind === 'nota')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  const locales: OTNota[] = await Promise.all(pend.map(async (p) => {
    const fotos: string[] = []
    for (const bid of p.fotos_blob_ids ?? []) {
      const b = await tallerDB().blobs.get(bid)
      if (b) fotos.push(URL.createObjectURL(b.blob))
    }
    return {
      id: p.client_uuid, ot_id: otId, texto: p.nota_texto ?? '',
      fotos, autor: p.nota_autor ?? null, origen: 'operador',
      created_at: p.created_at, client_uuid: p.client_uuid,
      nc_id: null,  // una nota que aún no sincroniza no puede tener NC
    }
  }))
  // Evitar duplicados cuando la nota ya llegó al servidor (mismo client_uuid).
  const enServer = new Set(base.map((n) => n.client_uuid).filter(Boolean))
  return [...locales.filter((l) => !enServer.has(l.client_uuid)).reverse(), ...base]
}

export async function queueNota(params: {
  otId: string
  texto: string
  autor?: string | null
  fotos?: (File | Blob)[]
}): Promise<void> {
  const db = tallerDB()
  const fotosIds: string[] = []
  for (const f of params.fotos ?? []) {
    const bid = newId()
    await db.blobs.put({ blob_id: bid, blob: f, mime: (f as File).type || 'image/jpeg' })
    fotosIds.push(bid)
  }
  const row: TallerPending = {
    local_id: newId(), client_uuid: newId(), ot_id: params.otId, kind: 'nota',
    nota_texto: params.texto, nota_autor: params.autor ?? null,
    fotos_blob_ids: fotosIds.length ? fotosIds : undefined,
    sync_status: 'pending', retries: 0, last_error: null, created_at: new Date().toISOString(),
  }
  await db.pending.put(row)
  if (isOnline()) {
    try { await syncTallerPending() } catch { /* queda en cola */ }
    const after = await db.pending.get(row.local_id)
    if (after?.sync_status === 'error') {
      throw new Error(after.last_error ?? 'El servidor rechazó la nota')
    }
  }
}

// ── Encolar cambios ──────────────────────────────────────────────────────────
// [22-11-2026] Medidores SIN señal. El checklist se abre solo con medidores
// anotados (MIG496); antes, sin señal no se podían guardar y el mecánico que
// llegaba a una visita sin cobertura quedaba con la OT entera bloqueada.
// [22-11-2026] Orden de Servicio sin señal: empezar / parar / terminar quedan en
// la cola (antes eran botones apagados sin señal). ot_id = «os:<id>» agrupa los
// cambios de esa OS (y la cola de una OS se detiene en su primer fallo).
export async function queueOS(p: {
  osId: string; accion: 'iniciar' | 'pausar' | 'finalizar'
  tecnicoId: string | null; motivoTipo?: string | null; texto?: string | null
}): Promise<void> {
  const db = tallerDB()
  const row: TallerPending = {
    local_id: newId(), client_uuid: newId(), ot_id: `os:${p.osId}`, kind: 'os',
    os_id: p.osId, os_accion: p.accion, tecnico_id: p.tecnicoId,
    motivo_tipo: p.motivoTipo ?? null, observaciones: p.texto ?? null,
    sync_status: 'pending', retries: 0, last_error: null, created_at: new Date().toISOString(),
  }
  await db.pending.put(row)
  if (isOnline()) {
    try { await syncTallerPending() } catch { /* queda en cola */ }
    const after = await db.pending.get(row.local_id)
    if (after?.sync_status === 'error') throw new Error(after.last_error ?? 'El servidor rechazó la acción')
  }
}

/** [MIG790] El mecánico corrigió una NC de Calidad: foto y comentario, con o sin señal. */
export async function queueCorreccion(p: {
  otId: string; ncId: string; foto: File | Blob; nota?: string | null; nombre?: string | null
}): Promise<void> {
  const db = tallerDB()
  // Una sola por NC: si había un intento anterior, manda este.
  const previas = (await db.pending.where('ot_id').equals(p.otId).toArray())
    .filter((x) => x.kind === 'correccion' && x.nc_id === p.ncId)
  for (const x of previas) await quitarCorreccion(x)
  const blobId = newId()
  await db.blobs.put({ blob_id: blobId, blob: p.foto, mime: (p.foto as File).type || 'image/jpeg' })
  const row: TallerPending = {
    local_id: newId(), client_uuid: newId(), ot_id: p.otId, kind: 'correccion', nc_id: p.ncId,
    comentario: p.nota ?? null, solicitado_nombre: p.nombre ?? null, fotos_blob_ids: [blobId],
    sync_status: 'pending', retries: 0, last_error: null, created_at: new Date().toISOString(),
  }
  await db.pending.put(row)
  if (!isOnline()) return
  try { await syncTallerPending() } catch { /* queda en cola */ }
  const despues = await db.pending.get(row.local_id)
  if (despues?.sync_status !== 'error') return
  // El servidor la rechazó: se muestra el motivo y el formulario queda para reintentar.
  await quitarCorreccion(despues)
  throw new Error(despues.last_error ?? 'El servidor rechazó la corrección')
}

async function quitarCorreccion(p: TallerPending): Promise<void> {
  const db = tallerDB()
  for (const bid of p.fotos_blob_ids ?? []) await db.blobs.delete(bid)
  await db.pending.delete(p.local_id)
}

/** NC corregidas que siguen en el teléfono; `error` = por qué el sistema no la aceptó. */
export async function correccionesEnTelefono(otId: string): Promise<{ ncId: string; error: string | null }[]> {
  return (await tallerDB().pending.where('ot_id').equals(otId).toArray())
    .flatMap((p) => (p.kind === 'correccion' && p.nc_id
      ? [{ ncId: p.nc_id, error: p.sync_status === 'error' ? (p.last_error ?? 'El sistema no la aceptó') : null }] : []))
}

export async function queueMedidores(otId: string, v: { horometro: number | null; kilometraje: number | null; cuentaLitros?: number | null }): Promise<void> {
  const db = tallerDB()
  // Uno solo por OT: el último que se anotó manda.
  const previos = (await db.pending.where('ot_id').equals(otId).toArray()).filter((p) => p.kind === 'medidores')
  for (const p of previos) await db.pending.delete(p.local_id)
  await db.pending.put({
    local_id: newId(), client_uuid: newId(), ot_id: otId, kind: 'medidores',
    horometro: v.horometro, kilometraje: v.kilometraje, cuenta_litros: v.cuentaLitros ?? null,
    sync_status: 'pending', retries: 0, last_error: null,
    // Conserva su lugar en la cola: el servidor los necesita antes que las tareas.
    created_at: previos[0]?.created_at ?? new Date().toISOString(),
  } as TallerPending)
  if (isOnline()) { try { await syncTallerPending() } catch { /* queda en cola */ } }
}

/** Medidores anotados en el teléfono que todavía no suben (o null). */
export async function getMedidoresLocales(otId: string): Promise<TallerPending | null> {
  try {
    const rows = (await tallerDB().pending.where('ot_id').equals(otId).toArray()).filter((p) => p.kind === 'medidores')
    return rows[rows.length - 1] ?? null
  } catch { return null }
}

export async function queueItem(params: {
  otId: string
  instanceItemId: string
  instanceId: string
  resultado?: 'ok' | 'no_ok' | 'na'
  observacion?: string | null
  /** [MIG673] OK con observación. */
  observado?: boolean
  files?: (File | Blob)[]
  file?: File | null   // compat: una sola foto
  mediciones?: MedicionItem
  /** [MIG444] Ítems de captura numérica, como el próximo horómetro de pauta. */
  valor_numerico?: number | null
  /** [MIG496] Firmas del cierre de recepción (B11.07): se suben al sincronizar
   *  y la URL queda en mediciones bajo el campo indicado. */
  firmas?: { campo: 'firma_operador_url' | 'firma_taller_url'; blob: Blob }[]
}): Promise<void> {
  const db = tallerDB()
  const files = params.files ?? (params.file ? [params.file] : [])
  const fotosIds: string[] = []
  for (const f of files) {
    const bid = newId()
    await db.blobs.put({ blob_id: bid, blob: f, mime: (f as File).type || 'image/jpeg' })
    fotosIds.push(bid)
  }
  const firmasIds: { campo: string; blob_id: string }[] = []
  for (const f of params.firmas ?? []) {
    const bid = newId()
    await db.blobs.put({ blob_id: bid, blob: f.blob, mime: 'image/png' })
    firmasIds.push({ campo: f.campo, blob_id: bid })
  }
  const row: TallerPending = {
    local_id: newId(), client_uuid: newId(), ot_id: params.otId, kind: 'item',
    instance_item_id: params.instanceItemId, instance_id: params.instanceId,
    resultado: params.resultado,
    observacion: params.observacion,
    observado: params.observado,
    fotos_blob_ids: fotosIds.length ? fotosIds : undefined,
    firmas_blob_ids: firmasIds.length ? firmasIds : undefined,
    mediciones: params.mediciones,
    valor_numerico: params.valor_numerico,
    sync_status: 'pending', retries: 0, last_error: null, created_at: new Date().toISOString(),
  }
  await db.pending.put(row)
  if (isOnline()) { try { await syncTallerPending() } catch { /* queda en cola */ } }
}

/**
 * [MIG624] Cada mecánico tiene su reloj. Sin señal, el teléfono adelanta lo que
 * hará el servidor: su reloj corre o se pausa, y la OT queda pausada sólo
 * cuando ya no trabaja nadie. Sin persona (no eligió nombre) pausar es de todos.
 */
function relojOptimista(o: MecanicoOT, accion: 'iniciar' | 'pausar', tecnicoId: string | null): MecanicoOT {
  const nuevo: RelojTaller['estado'] = accion === 'iniciar' ? 'en_ejecucion' : 'pausada'
  let relojes = [...(o.relojes ?? [])]
  if (!tecnicoId) {
    relojes = relojes.map((r) => ({ ...r, estado: nuevo }))
  } else if (relojes.some((r) => r.tecnico_id === tecnicoId)) {
    relojes = relojes.map((r) => (r.tecnico_id === tecnicoId ? { ...r, estado: nuevo } : r))
  } else if (accion === 'iniciar') {
    relojes.push({ ejecucion_id: `offline:${tecnicoId}`, tecnico_id: tecnicoId, tecnico: 'Yo', estado: nuevo, segundos: 0 })
  }
  const alguienTrabaja = relojes.some((r) => r.estado === 'en_ejecucion')
  return { ...o, relojes, ot_estado: alguienTrabaja ? 'en_ejecucion' : 'pausada' }
}

export async function queueTiming(
  otId: string, accion: 'iniciar' | 'pausar' | 'finalizar', userId: string,
  opts?: {
    observaciones?: string | null; conObservaciones?: boolean; firma?: File | Blob | null
    tecnicoId?: string | null
    /** [MIG472] Por qué se cierra con tareas obligatorias sin hacer. */
    motivoPendientes?: string | null
    /** [MIG672] Código del motivo de pausa. */
    motivoTipo?: string | null
  },
): Promise<void> {
  const db = tallerDB()
  if (accion === 'finalizar') {
    const abiertos = await puntosAbiertosGuardados(otId)
    if (abiertos.length) {
      throw new Error(`PUNTO DE RETENCIÓN: falta la firma de Calidad en ${abiertos.map((p) => String(p.nombre ?? p.plantilla_codigo)).join(', ')}. Pide la inspección y espera la firma.`)
    }
    // Un cierre anterior que el servidor rechazó queda reemplazado por este
    // (con su firma nueva): nunca dos «Terminé» de la misma OT en la cola.
    const viejos = (await db.pending.where('ot_id').equals(otId).toArray())
      .filter((p) => p.kind === 'timing' && p.accion === 'finalizar')
    for (const v of viejos) await descartarPendiente(v.local_id)
  }
  let firmaBlobId: string | null = null
  if (opts?.firma) {
    firmaBlobId = newId()
    await db.blobs.put({ blob_id: firmaBlobId, blob: opts.firma, mime: 'image/png' })
  }
  const row: TallerPending = {
    local_id: newId(), client_uuid: newId(), ot_id: otId, kind: 'timing',
    accion, user_id: userId, observaciones: opts?.observaciones ?? null,
    tecnico_id: opts?.tecnicoId ?? null,
    con_observaciones: opts?.conObservaciones ?? false, firma_blob_id: firmaBlobId,
    motivo_pendientes: opts?.motivoPendientes ?? null,
    motivo_tipo: opts?.motivoTipo ?? null,
    encolado_sin_senal: accion === 'finalizar' ? !isOnline() : undefined,
    sync_status: 'pending', retries: 0, last_error: null, created_at: new Date().toISOString(),
  }
  await db.pending.put(row)

  // Optimista: reflejar el cambio de reloj en la cache local de OTs. El cierre
  // no se toca acá: getOTs la muestra «Terminada · por subir» mientras esté en cola.
  if (accion !== 'finalizar') {
    const cacheRow = await tallerDB().cache.get('ots')
    if (cacheRow) {
      const list = ((cacheRow.value as MecanicoOT[]) ?? []).map((o) => (o.ot_id === otId
        ? relojOptimista(o, accion, opts?.tecnicoId ?? null)
        : o))
      await tallerDB().cache.put({ key: 'ots', value: list, updated_at: new Date().toISOString() })
    }
  }

  if (isOnline()) {
    try { await syncTallerPending() } catch { /* queda en cola */ }
    // Si el servidor rechazó ESTA acción (p.ej. permiso/estado inválido),
    // avisar al mecánico en vez de fallar en silencio. La acción queda en
    // cola y se reintenta en el próximo sync.
    const after = await db.pending.get(row.local_id)
    if (after?.sync_status === 'error') {
      await fetchAndCacheOTs().catch(() => undefined) // deshacer el optimismo local
      // Cierre rechazado con señal: el mecánico lo ve en el acto (el modal
      // conserva su firma), así que no queda además en la cola.
      if (after.rechazo) await descartarPendiente(after.local_id)
      const e = new Error(after.last_error ?? 'El servidor rechazó la acción')
      if (after.rechazo === 'pendientes') e.name = 'PENDIENTES'
      throw e
    }
  }
}

// ── Sync ─────────────────────────────────────────────────────────────────────
// Solo la red caída/lenta es «pendiente». Un error sin código (los que arma esta
// misma app: «el servidor no guardó», «quedan tareas obligatorias», «revisa el
// medidor») es un aviso que el mecánico TIENE que ver.
function esFallaDeRed(e: unknown): boolean {
  const x = e as { message?: string; code?: string | number; status?: number }
  const m = String(x?.message ?? e ?? '')
  const c = String(x?.code ?? x?.status ?? '')
  return /^5\d\d$/.test(c) || c.startsWith('PGRST3') || c === '401'
    || /failed to fetch|fetch failed|networkerror|network|timeout|tiempo de espera|abort|load failed|conexi|jwt|token/i.test(m)
}

// Sube un archivo del pendiente UNA sola vez: la URL queda anotada en el
// pendiente antes de seguir, así un reintento no vuelve a mandarlo.
async function subirUnaVez(p: TallerPending, blobId: string, subir: () => Promise<string>): Promise<string> {
  const ya = p.subidas?.[blobId]
  if (ya) return ya
  const url = await subir()
  p.subidas = { ...(p.subidas ?? {}), [blobId]: url }
  await tallerDB().pending.update(p.local_id, { subidas: p.subidas })
  return url
}

// [22-11-2026] Una sola subida a la vez (como Franke). Antes la pantalla, la
// lista y cada acción llamaban a esto por su cuenta y dos vueltas simultáneas
// subían la misma foto dos veces. Lo que pide subir mientras otra vuelta corre
// recibe esa misma vuelta y, al terminar, se hace una más.
let syncEnCurso: Promise<{ ok: number; failed: number }> | null = null
let syncOtraVuelta = false
export function syncTallerPending(): Promise<{ ok: number; failed: number }> {
  if (syncEnCurso) { syncOtraVuelta = true; return syncEnCurso }
  syncEnCurso = (async () => {
    let r = await syncTallerPendingUnaVuelta()
    while (syncOtraVuelta) {
      syncOtraVuelta = false
      const r2 = await syncTallerPendingUnaVuelta()
      r = { ok: r.ok + r2.ok, failed: r2.failed }
    }
    return r
  })().finally(() => { syncEnCurso = null })
  return syncEnCurso
}

async function syncTallerPendingUnaVuelta(): Promise<{ ok: number; failed: number }> {
  // [20-11-2026] Sin sesión válida no se sube: el servidor lo rechazaría como anónimo.
  if (!haySesionServidor()) return { ok: 0, failed: 0 }
  if (!isOnline()) return { ok: 0, failed: 0 }
  const db = tallerDB()
  const items = (await db.pending.toArray()).sort((a, b) => a.created_at.localeCompare(b.created_at))
  let ok = 0, failed = 0
  // [22-11-2026] Si un cambio de una OT falla, los siguientes de ESA OT esperan
  // a la próxima vuelta (en orden). Antes seguía: un NO OK que falló se
  // reaplicaba después encima del OK, y el «finalizar» cerraba la OT con fotos
  // todavía en el teléfono, que después ya no se podían guardar.
  const otsTrabadas = new Set<string>()
  for (const p of items) {
    if (otsTrabadas.has(p.ot_id)) continue
    // Cierre rechazado: espera a que el mecánico lo reintente o lo descarte.
    // No traba lo demás de la OT (el retrabajo y sus fotos tienen que subir).
    if (p.rechazo) continue
    try {
      if (p.kind === 'item') {
        // Fotos pendientes: nuevas (array) o legado (una sola).
        const blobIds = p.fotos_blob_ids?.length ? p.fotos_blob_ids : (p.foto_blob_id ? [p.foto_blob_id] : [])
        const nuevasUrls: string[] = []
        if (blobIds.length && p.instance_id && p.instance_item_id) {
          for (const bid of blobIds) {
            const b = await db.blobs.get(bid)
            // Antes una foto que ya no estaba en el teléfono se saltaba en
            // silencio: el resultado subía y la foto se perdía sin aviso.
            if (!b) throw new Error('La foto ya no está guardada en el teléfono: vuelve a tomarla y descarta este pendiente.')
            nuevasUrls.push(await subirUnaVez(p, bid, () => subirFotoItem(p.instance_id!, p.instance_item_id!, b.blob, bid)))
          }
        }
        // [MIG496] Firmas del cierre de recepción: subir y anotar la URL en
        // mediciones bajo su campo (firma_operador_url / firma_taller_url).
        let mediciones = p.mediciones
        // [22-11-2026] El overlay local deja «blob:…» en firmas aún no subidas;
        // si se reenvían, pisan la URL real que subió otro pendiente.
        if (mediciones && !Array.isArray(mediciones) && typeof mediciones === 'object') {
          const limpio: Record<string, unknown> = {}
          for (const [k, v] of Object.entries(mediciones as Record<string, unknown>)) {
            if (!(typeof v === 'string' && v.startsWith('blob:'))) limpio[k] = v
          }
          mediciones = limpio as MedicionItem
        }
        if (p.firmas_blob_ids?.length) {
          const cap: Record<string, unknown> = { ...((mediciones && !Array.isArray(mediciones) ? mediciones : {}) as object) }
          for (const f of p.firmas_blob_ids) {
            const b = await db.blobs.get(f.blob_id)
            if (b) cap[f.campo] = await subirUnaVez(p, f.blob_id, () => subirFirmaMecanico(b.blob, f.blob_id))
          }
          mediciones = cap as MedicionItem
        }
        if (nuevasUrls.length && p.instance_item_id) {
          // Anexar a las evidencias que ya tenga el ítem (no pisar las previas).
          const { data: cur, error: errCur } = await supabase
            .from('checklist_v2_instance_item').select('foto_urls').eq('id', p.instance_item_id).single()
          // [22-11-2026] Sin esto, una lectura cortada dejaba prev=[] y la
          // escritura borraba las fotos que el ítem ya tenía en el servidor.
          if (errCur) throw errCur
          const prev = ((cur?.foto_urls as string[] | null) ?? []).filter(Boolean)
          const merged = [...prev, ...nuevasUrls.filter((u) => !prev.includes(u))]
          await actualizarItem(p.instance_item_id, {
            resultado: p.resultado, observacion: p.observacion ?? undefined, observado: p.observado,
            foto_urls: merged, foto_url: merged[0], mediciones,
            valor_numerico: p.valor_numerico,
          })
        } else {
          await actualizarItem(p.instance_item_id!, {
            resultado: p.resultado, observacion: p.observacion ?? undefined, observado: p.observado, mediciones,
            valor_numerico: p.valor_numerico,
          })
        }
        for (const bid of blobIds) await db.blobs.delete(bid)
        for (const f of p.firmas_blob_ids ?? []) await db.blobs.delete(f.blob_id)
      } else if (p.kind === 'recurso') {
        // Subir primero las fotos del repuesto (si las hay)
        const fotosUrls: string[] = []
        for (const bid of p.fotos_blob_ids ?? []) {
          const b = await db.blobs.get(bid)
          if (b) fotosUrls.push(await subirUnaVez(p, bid, () => subirFotoRecurso(p.ot_id, b.blob)))
        }
        await solicitarRecurso({
          otId: p.ot_id, cantidad: p.cantidad ?? 0,
          productoId: p.producto_id, descripcion: p.descripcion,
          unidad: p.unidad, comentario: p.comentario,
          solicitadoNombre: p.solicitado_nombre,
          clientUuid: p.client_uuid,   // idempotente: reintentos no duplican
          fotos: fotosUrls.length ? fotosUrls : null,
          instanceItemId: p.instance_item_id ?? null,
        })
        for (const bid of p.fotos_blob_ids ?? []) await db.blobs.delete(bid)
      } else if (p.kind === 'os') {
        if (p.os_accion === 'iniciar') {
          if (!p.tecnico_id) throw new Error('Falta elegir quién trabaja (tu nombre) para empezar la OS.')
          await iniciarOS(p.os_id!, p.tecnico_id)
        } else if (p.os_accion === 'pausar') {
          if (!p.tecnico_id) throw new Error('Falta elegir quién trabaja (tu nombre) para parar la OS.')
          await pausarOS(p.os_id!, p.tecnico_id, p.observaciones ?? null, p.motivo_tipo ?? null)
        } else {
          await finalizarOS(p.os_id!, p.observaciones ?? null)
        }
      } else if (p.kind === 'correccion') {
        const bid = p.fotos_blob_ids?.[0]
        const b = bid ? await db.blobs.get(bid) : null
        const url = bid ? (p.subidas?.[bid] ?? (b ? await subirUnaVez(p, bid, () => subirFotoCorreccion(p.nc_id!, b.blob)) : null)) : null
        if (!url) throw new Error('Se perdió la foto de la corrección en este teléfono: tómela de nuevo.')
        await marcarNcCorregida({ ncId: p.nc_id!, fotoUrl: url, nota: p.comentario, nombre: p.solicitado_nombre })
        if (bid) await db.blobs.delete(bid)
      } else if (p.kind === 'medidores') {
        const { data, error } = await supabase.rpc('rpc_taller_registrar_medidores', {
          p_ot_id: p.ot_id, p_horometro: p.horometro ?? null, p_kilometraje: p.kilometraje ?? null,
          p_confirmado: false, p_cuenta_litros: p.cuenta_litros ?? null,
        })
        if (error) throw error
        const r = data as { requiere_confirmacion?: boolean; motivo?: string } | null
        // El número no calza con el historial del equipo: que lo revise la
        // persona (queda a la vista en «todavía en este teléfono»).
        if (r?.requiere_confirmacion) throw new Error(`Medidores: ${r.motivo ?? 'revisa el número'}. Vuelve a anotarlos con señal.`)
      } else if (p.kind === 'nota') {
        // Subir las fotos de la nota, luego insertarla (idempotente por client_uuid).
        const fotosUrls: string[] = []
        for (const bid of p.fotos_blob_ids ?? []) {
          const b = await db.blobs.get(bid)
          if (b) fotosUrls.push(await subirUnaVez(p, bid, () => subirFotoNota(p.ot_id, b.blob)))
        }
        await agregarNotaOT({
          otId: p.ot_id, texto: p.nota_texto ?? '',
          autor: p.nota_autor, fotos: fotosUrls, clientUuid: p.client_uuid,
        })
        for (const bid of p.fotos_blob_ids ?? []) await db.blobs.delete(bid)
      } else if (p.accion === 'finalizar') {
        // Finalizar requiere firma del técnico → setea firma y transiciona vía RPC.
        let firmaUrl: string | null = null
        if (p.firma_blob_id) {
          const b = await db.blobs.get(p.firma_blob_id)
          if (b) firmaUrl = await subirUnaVez(p, p.firma_blob_id, () => subirFirmaMecanico(b.blob, p.firma_blob_id!))
        }
        const { data: fin, error } = await supabase.rpc('rpc_taller_finalizar_mecanico', {
          p_ot_id: p.ot_id, p_firma_tecnico_url: firmaUrl,
          p_con_observaciones: p.con_observaciones ?? false, p_observaciones: p.observaciones ?? null,
          p_motivo_pendientes: p.motivo_pendientes ?? null,
        })
        if (error) throw error
        // [MIG472] Quedan tareas obligatorias sin hacer. NO es un error del
        // sistema: es una decisión que le falta al mecánico. Si esto se tratara
        // como éxito, la OT no se cerraría y nadie se enteraría — el peor final
        // posible para una cola offline.
        const r = fin as { requiere_motivo_pendientes?: boolean; motivo?: string } | null
        if (r?.requiere_motivo_pendientes) {
          const e = new Error(r.motivo ?? 'Quedan tareas obligatorias sin hacer.')
          e.name = 'PENDIENTES'
          throw e
        }
        if (p.firma_blob_id) await db.blobs.delete(p.firma_blob_id)
      } else if (p.accion === 'iniciar') {
        // Hasta MIG449 esto llamaba a la transición de estado y NO medía nada:
        // había 5 ejecuciones en todo el sistema, la última de julio. Sin reloj
        // no hay días que medir ni tiempo que repartir, que es la mitad del bono.
        //
        // Primero se intenta reanudar —si el mecánico pausó y vuelve, es la
        // misma ejecución— y sólo si no había ninguna abierta se arranca una.
        const r = await rpcReanudarEjecucionOT(p.ot_id, p.tecnico_id ?? null)
        if (r?.sin_ejecucion) {
          await rpcIniciarEjecucion(p.ot_id, null, p.tecnico_id ?? null)
        }
      } else {
        await rpcPausarEjecucionOT(p.ot_id, p.observaciones ?? null, p.tecnico_id ?? null, p.motivo_tipo ?? null)
      }
      await db.pending.delete(p.local_id)
      ok++
    } catch (e) {
      const msg = (e as Error).message ?? ''
      // Acción de cronómetro que ya no aplica porque la OT cambió de estado en
      // el servidor (p.ej. quedó "pausar" en cola y la OT ya está finalizada):
      // descartarla — reintentarla jamás va a funcionar y su error se le
      // mostraba al mecánico en cada acción nueva.
      // [MIG745] Finalizar rechazado por un punto de retención sin firmar: se
      // descarta (si quedara en cola, cerraría la OT sola con la firma vieja
      // apenas Calidad firme, y trabaría las fotos y tareas del retrabajo). La
      // OT vuelve a su lista y el aviso se le muestra al mecánico.
      //
      // [05-12-2026] Ya no se borra: se perdía la firma y, si el cierre se había
      // hecho sin señal, nadie se enteraba. Cualquier rechazo del cierre queda
      // «rechazado» con el motivo en palabras simples (NO se reintenta solo) y,
      // si se apretó sin señal, el jefe recibe una nota en la OT (misma cola).
      if (p.kind === 'timing' && p.accion === 'finalizar' && !esFallaDeRed(e)
          && !/transici[oó]n inv[aá]lida/i.test(msg)) {
        const rechazo = tipoRechazo(e)
        const motivo = motivoSimple(msg, rechazo)
        await db.pending.update(p.local_id, {
          sync_status: 'error', rechazo, retries: (p.retries || 0) + 1, last_error: motivo,
        })
        if (p.encolado_sin_senal) {
          await db.pending.put({
            local_id: newId(), client_uuid: newId(), ot_id: p.ot_id, kind: 'nota',
            nota_texto: `Problema: no se pudo cerrar el trabajo desde el teléfono. ${motivo} La firma y las fotos siguen guardadas en el teléfono.`,
            nota_autor: null,
            sync_status: 'pending', retries: 0, last_error: null, created_at: new Date().toISOString(),
          })
          syncOtraVuelta = true
        }
        await fetchAndCacheOTs().catch(() => undefined)
        failed++
        continue
      }
      if (p.kind === 'timing' && /transici[oó]n inv[aá]lida/i.test(msg)) {
        if (p.firma_blob_id) await db.blobs.delete(p.firma_blob_id)
        await db.pending.delete(p.local_id)
        continue
      }
      failed++
      // [MIG790] Una corrección rechazada no depende de nada más de la OT: el
      // checklist y el cierre tienen que seguir subiendo.
      if (p.kind !== 'correccion' || esFallaDeRed(e)) otsTrabadas.add(p.ot_id)
      // Señal que se cae: sigue «pendiente» (sube sola). Solo un rechazo real
      // queda como error a la vista del mecánico.
      await db.pending.update(p.local_id, {
        sync_status: esFallaDeRed(e) ? 'pending' : 'error',
        retries: (p.retries || 0) + 1, last_error: msg,
      })
    }
  }
  return { ok, failed }
}

function tipoRechazo(e: unknown): 'calidad' | 'pendientes' | 'otro' {
  const msg = (e as Error)?.message ?? ''
  if (/PUNTO DE RETENCI/i.test(msg)) return 'calidad'
  if ((e as Error)?.name === 'PENDIENTES') return 'pendientes'
  return 'otro'
}

/** El motivo del rechazo como lo diría el jefe, sin códigos. */
function motivoSimple(msg: string, rechazo: 'calidad' | 'pendientes' | 'otro'): string {
  if (rechazo === 'calidad') {
    const m = /firma de Calidad en:?\s*(.+)$/i.exec(msg)
    return `Falta la firma de Calidad${m ? ` en: ${m[1].replace(/\.\s*$/, '')}` : ''}. Cuando Calidad firme, toca «Reintentar el cierre».`
  }
  if (rechazo === 'pendientes') return `${msg.replace(/\.\s*$/, '')}. Abre el trabajo y vuelve a tocar «3. Terminé» explicando por qué.`
  return `El sistema no aceptó el cierre: ${msg}`
}

/** [05-12-2026] El mecánico vuelve a mandar un cierre rechazado (p.ej. Calidad ya firmó). */
export async function reintentarPendiente(localId: string): Promise<void> {
  await tallerDB().pending.update(localId, { rechazo: null, sync_status: 'pending', last_error: null })
  if (isOnline()) { try { await syncTallerPending() } catch { /* queda en cola */ } }
}

export async function getPendingCount(): Promise<number> {
  return tallerDB().pending.count()
}

/** Lo que falta subir de una OT, con el último error de cada cambio. */
export async function getPendientesOT(otId: string): Promise<TallerPending[]> {
  const rows = await tallerDB().pending.where('ot_id').equals(otId).toArray()
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at))
}

/** Descarta un cambio que no va a poder subir nunca (y sus fotos locales). */
export async function descartarPendiente(localId: string): Promise<void> {
  const db = tallerDB()
  const p = await db.pending.get(localId)
  if (!p) return
  const blobs = [
    ...(p.fotos_blob_ids ?? []), p.foto_blob_id, p.firma_blob_id,
    ...(p.firmas_blob_ids ?? []).map((f) => f.blob_id),
  ].filter((x): x is string => !!x)
  for (const bid of blobs) await db.blobs.delete(bid)
  await db.pending.delete(localId)
}

/** Pre-cachea la lista y el checklist de cada OT para operar sin internet. */
export async function prepareTallerOffline(otIds: string[]): Promise<number> {
  await fetchAndCacheOTs().catch(() => undefined)
  let n = 0
  for (const id of otIds) {
    try { await fetchAndCacheChecklist(id); n++ } catch { /* sigue con las demás */ }
  }
  return n
}
