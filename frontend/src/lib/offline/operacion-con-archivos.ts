// ============================================================================
// Acción del panel con fotos/firma que, sin señal, se encola (Ola 2, 05-12-2026)
// ----------------------------------------------------------------------------
// Igual que useMutacionEncolable, pero la acción lleva archivos (fotos del
// medidor, patente, firma). Los archivos viajan como Blob en la bandeja y se
// suben ANTES del registro, a una ruta fija armada con el client_uuid:
//   · reintentar = misma ruta; si ya estaba arriba (409) se da por subida;
//   · el RPC recibe p_client_uuid y trata el repetido como «ya estaba».
// Con señal se intenta directo; si se cae la red a medias (fotos subidas, RPC
// no), va a la bandeja con el MISMO client_uuid y termina sola. Un rechazo del
// servidor (regla de negocio) NO se encola: sale como error en el formulario.
// En la cola, el mismo rechazo queda «no aceptado» en Pendientes con su motivo.
// ============================================================================

import { encolar, esFallaDeRed, registrarTipo, sincronizarBandeja } from '@/lib/offline/bandeja'
import { estaEnLinea } from '@/lib/conectividad'
import { supabase } from '@/lib/supabase'
import { uuidV4 } from '@/lib/uuid'

/** Sube el blob `clave` (una sola vez por acción) y devuelve su URL. Sin blob → null. */
export type SubirBlob = (clave: string, subir: (b: Blob) => Promise<string>) => Promise<string | null>
export type EjecutarConArchivos<V, R> = (vars: V, clientUuid: string, subirBlob: SubirBlob) => Promise<R>

export type ResultadoConArchivos<R> =
  | { estado: 'subido'; resultado: R; clientUuid: string }
  | { estado: 'en-cola'; clientUuid: string }

/** Registra el manejador de la cola (idempotente). Importado por registrar-tipos-panel. */
export function definirOperacionConArchivos<V extends object, R>(tipo: string, ejecutar: EjecutarConArchivos<V, R>) {
  registrarTipo(tipo, async (op, subirBlob) => { await ejecutar(op.payload as unknown as V, op.id, subirBlob) })
  return { tipo, ejecutar }
}

export async function ejecutarOEncolar<V extends object, R>(o: {
  tipo: string
  ejecutar: EjecutarConArchivos<V, R>
  resumen: string
  vars: V
  blobs?: Record<string, Blob | null | undefined>
}): Promise<ResultadoConArchivos<R>> {
  const clientUuid = uuidV4()
  const blobs: Record<string, Blob> = {}
  for (const [k, b] of Object.entries(o.blobs ?? {})) if (b) blobs[k] = b

  const aLaCola = async (): Promise<ResultadoConArchivos<R>> => {
    definirOperacionConArchivos(o.tipo, o.ejecutar)
    await encolar({ id: clientUuid, tipo: o.tipo, resumen: o.resumen, payload: o.vars as unknown as Record<string, unknown>, blobs })
    void sincronizarBandeja()
    return { estado: 'en-cola', clientUuid }
  }
  if (!estaEnLinea()) return aLaCola()

  const subidas: Record<string, string> = {}
  const subirBlob: SubirBlob = async (clave, subir) => {
    if (subidas[clave]) return subidas[clave]
    const b = blobs[clave]
    if (!b) return null
    subidas[clave] = await subir(b)
    return subidas[clave]
  }
  try {
    return { estado: 'subido', resultado: await o.ejecutar(o.vars, clientUuid, subirBlob), clientUuid }
  } catch (e) {
    if (esFallaDeRed(e)) return aLaCola()
    throw e
  }
}

/** ¿Storage dijo que el archivo ya estaba? (409 / «already exists») */
export function esArchivoRepetido(e: unknown): boolean {
  const o = e as { statusCode?: unknown; status?: unknown; message?: unknown; error?: unknown } | null
  return String(o?.statusCode ?? o?.status ?? '') === '409'
    || /already exists|duplicate/i.test(`${o?.message ?? ''} ${o?.error ?? ''}`)
}

export function extensionDe(b: Blob): string {
  return b.type === 'image/png' ? 'png' : b.type === 'image/webp' ? 'webp' : 'jpg'
}

/** Sube a una ruta fija (sin pisar). Si ya estaba, es la misma: se usa. Devuelve la URL pública. */
export async function subirArchivoFijo(bucket: string, path: string, blob: Blob): Promise<string> {
  const { error } = await supabase.storage.from(bucket)
    .upload(path, blob, { cacheControl: '3600', upsert: false, contentType: blob.type || 'image/jpeg' })
  if (error && !esArchivoRepetido(error)) throw error
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
}

/** data:image/png;base64,… → Blob (firmas del SignaturePad). */
export function dataUrlABlob(dataUrl: string): Blob {
  const [cab, base64 = ''] = dataUrl.split(',')
  const tipo = /data:([^;]+)/.exec(cab)?.[1] ?? 'image/png'
  const bin = atob(base64)
  const buf = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
  return new Blob([buf], { type: tipo })
}
