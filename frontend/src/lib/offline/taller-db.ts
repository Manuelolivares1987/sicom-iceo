// IndexedDB (Dexie) para la app del mecánico de taller offline.
// Base local 'sicom-taller-terreno': cache de OTs + checklist, cola de cambios
// pendientes (resultados/observaciones/fotos/cronómetro) y blobs de fotos.

import Dexie, { type Table } from 'dexie'

/** Cache genérico clave→valor (lista de OTs por mecánico, checklist por OT). */
export type TallerCacheRow = { key: string; value: unknown; updated_at: string }

/** Foto tomada offline, pendiente de subir. */
export type TallerBlob = { blob_id: string; blob: Blob; mime: string }

/** Cambio pendiente de sincronizar. */
import type { MedicionItem } from '@/lib/services/taller-plan-semanal'
import { uuidV4 } from '@/lib/uuid'

export type TallerPending = {
  local_id: string
  client_uuid: string
  ot_id: string
  kind: 'item' | 'timing' | 'recurso' | 'nota' | 'medidores' | 'os' | 'correccion'
  /** [MIG790] kind='correccion': NC de Calidad corregida (foto en fotos_blob_ids, texto en comentario). */
  nc_id?: string
  /** [22-11-2026] kind='os': reloj de una Orden de Servicio (ot_id = «os:<id>»). */
  os_id?: string
  os_accion?: 'iniciar' | 'pausar' | 'finalizar'
  /** [22-11-2026] kind='medidores': lo anotado sin señal (horómetro/km/cuenta litros). */
  horometro?: number | null
  kilometraje?: number | null
  cuenta_litros?: number | null
  // kind = 'item' (marcar resultado / observación / foto de una tarea)
  instance_item_id?: string
  instance_id?: string
  resultado?: 'ok' | 'no_ok' | 'na'
  observacion?: string | null
  foto_blob_id?: string | null
  mediciones?: MedicionItem                          // neumáticos (MIG203) o captura (MIG444)
  valor_numerico?: number | null                     // ítems de captura numérica (MIG444)
  /** [MIG496] Firmas del ítem B11.07: al sincronizar se suben y su URL se
   *  escribe en mediciones bajo el campo indicado (firma_operador_url / firma_taller_url). */
  firmas_blob_ids?: { campo: string; blob_id: string }[]
  // kind = 'timing' (cronómetro de jornada)
  accion?: 'iniciar' | 'pausar' | 'finalizar'
  tecnico_id?: string | null        // quién apretó el reloj (MIG448)
  user_id?: string
  observaciones?: string | null
  con_observaciones?: boolean
  /** [MIG472] Por qué se cierra con tareas obligatorias sin hacer. */
  motivo_pendientes?: string | null
  /** [MIG672] Por qué se pausa (código de MOTIVOS_PAUSA). */
  motivo_tipo?: string | null
  /** [MIG673] kind='item': OK con observación. */
  observado?: boolean
  firma_blob_id?: string | null   // firma del técnico para finalizar
  /** [05-12-2026] Se apretó «Terminé» sin señal (el jefe se entera si el servidor lo rechaza). */
  encolado_sin_senal?: boolean
  /** [05-12-2026] El servidor rechazó el cierre: queda guardado (firma incluida)
   *  y NO se reintenta solo — p.ej. si faltaba Calidad, cerraría la OT sola apenas
   *  Calidad firmara. El mecánico lo reintenta o lo descarta. */
  rechazo?: 'calidad' | 'pendientes' | 'otro' | null
  // kind = 'recurso' (repuesto/material solicitado para reparar, MIG197)
  producto_id?: string | null
  producto_nombre?: string | null  // solo para mostrar en la UI offline
  descripcion?: string | null
  unidad?: string | null
  cantidad?: number
  comentario?: string | null
  solicitado_nombre?: string | null
  fotos_blob_ids?: string[]        // fotos del repuesto/nota pendientes de subir
  // kind = 'nota' (nota con foto del operador como anexo, MIG249)
  nota_texto?: string | null
  nota_autor?: string | null
  /** [22-11-2026] Fotos/firmas YA subidas (blob_id → URL). Si el paso siguiente
   *  falla, el reintento reutiliza la URL en vez de volver a subir el archivo
   *  (un cierre trabado llegó a subir la misma firma 1.340 veces en un día). */
  subidas?: Record<string, string>
  // control
  sync_status: 'pending' | 'error'
  retries: number
  last_error: string | null
  created_at: string
}

/** Cambio pendiente del PLAN del jefe de taller (Kanban offline, MIG fase 2). */
export type TallerPlanPending = {
  local_id: string
  kind: 'timing' | 'mover' | 'asignar' | 'editar'
  plan_ot_id: string | null
  ot_id: string | null
  // kind = 'timing' (play/pausa/finalizar de una jornada desde el Kanban)
  accion?: 'iniciar' | 'pausar' | 'reanudar' | 'finalizar'
  ejecucion_id?: string | null      // real o 'offline:<local_id del iniciar>'
  avance_final?: number | null
  observacion?: string | null
  // kind = 'mover'
  fecha_destino?: string | null
  // kind = 'asignar' / 'editar'
  responsable_id?: string | null
  responsable_nombre?: string | null
  tecnico_id?: string | null
  cuadrilla?: string | null
  horas?: number | null
  avance_objetivo?: number | null
  observaciones?: string | null
  // común (control de cambios)
  motivo?: string | null
  /** [22-11-2026] Fotos/firmas YA subidas (blob_id → URL). Si el paso siguiente
   *  falla, el reintento reutiliza la URL en vez de volver a subir el archivo
   *  (un cierre trabado llegó a subir la misma firma 1.340 veces en un día). */
  subidas?: Record<string, string>
  // control
  sync_status: 'pending' | 'error'
  retries: number
  last_error: string | null
  created_at: string
}

class TallerTerrenoDB extends Dexie {
  cache!: Table<TallerCacheRow, string>
  pending!: Table<TallerPending, string>
  pendingPlan!: Table<TallerPlanPending, string>
  blobs!: Table<TallerBlob, string>

  constructor() {
    super('sicom-taller-terreno')
    this.version(1).stores({
      cache:   'key, updated_at',
      pending: 'local_id, ot_id, kind, instance_item_id, sync_status, created_at',
      blobs:   'blob_id',
    })
    // v2: cola separada para el Kanban del jefe (no mezclar con la del mecánico,
    // cuyo sync interpreta los kinds de la tabla `pending`).
    this.version(2).stores({
      cache:       'key, updated_at',
      pending:     'local_id, ot_id, kind, instance_item_id, sync_status, created_at',
      pendingPlan: 'local_id, plan_ot_id, ot_id, kind, sync_status, created_at',
      blobs:       'blob_id',
    })
  }
}

let _db: TallerTerrenoDB | null = null

export function tallerDB(): TallerTerrenoDB {
  if (typeof window === 'undefined') throw new Error('tallerDB() solo en cliente')
  if (!_db) _db = new TallerTerrenoDB()
  return _db
}

export async function clearTallerDB(): Promise<void> {
  if (typeof window === 'undefined') return
  if (_db) { await _db.delete(); _db = null }
  else { try { await Dexie.delete('sicom-taller-terreno') } catch { /* noop */ } }
}

export function newId(): string {
  return uuidV4()
}
