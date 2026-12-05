import { supabase } from '@/lib/supabase'
import { normalizarRutPersonal, rutPersonalValido } from '@/lib/services/prevencion-personal'

// ============================================================================
// Entrega de EPP con firma del trabajador (MIG687)
// ----------------------------------------------------------------------------
// Registro de prevención (DS 44 art. 13): qué se entregó, a quién, cuándo,
// por qué, si se instruyó el uso, y la firma de quien recibe. No descuenta
// stock de bodega.
// ============================================================================

export interface EppCatalogo {
  codigo: string
  nombre: string
  categoria: string
  requiere_talla: boolean
  vida_util_meses: number | null
  orden: number
  /** MIG750: ropa | calzado | guantes | respirador | arnes (define las opciones). */
  tipo_talla: string | null
  basico: boolean
}

/** Opciones fijas de talla por tipo (MIG750). «Otra» deja escribir. */
export const TALLAS: Record<string, string[]> = {
  ropa: ['XS', 'S', 'M', 'L', 'XL', 'XXL'],
  calzado: ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'],
  guantes: ['S', 'M', 'L', 'XL', 'XXL'],
  respirador: ['S', 'M', 'L'],
  arnes: ['M', 'L', 'XL', 'Universal'],
}

export function tipoTalla(c: Pick<EppCatalogo, 'tipo_talla' | 'requiere_talla'>): string | null {
  return c.requiere_talla ? (c.tipo_talla ?? 'otra') : null
}

export interface EppItemEntrega {
  epp_codigo: string
  nombre: string
  categoria: string
  cantidad: number
  talla: string | null
  proxima_reposicion: string | null
}

export interface EppEntrega {
  id: string
  personal_id: string
  faena_id: string
  faena_nombre: string
  fecha: string
  motivo: string
  instruccion_uso: boolean
  observacion: string | null
  firma_path: string
  trabajador_nombre: string
  trabajador_rut: string | null
  entregado_por: string
  entregado_por_nombre: string | null
  anulada: boolean
  anulada_motivo: string | null
  created_at: string
  items: EppItemEntrega[]
}

export interface PersonaEpp {
  id: string
  nombre: string
  rut: string
  faena_codigo: string | null
  cargo: string | null
  /** MIG750: faena donde trabaja (la entrega la toma de acá). */
  faena_id: string | null
  /** MIG750: tallas recordadas por tipo ({ ropa: 'L', calzado: '42' }). */
  tallas: Record<string, string>
  /** ¿Recibió EPP alguna vez? (para proponer «Ingreso / primera entrega»). */
  con_entregas: boolean
  /** Agregado en este teléfono sin señal: se da de alta al enviar la entrega. */
  pendiente_alta?: boolean
}

export interface TrabajadorNuevo {
  id: string
  nombre: string
  rut: string
  cargo: string | null
  faena_id: string
}

export interface FaenaEpp { id: string, nombre: string, codigo: string }

export const MOTIVO_EPP: Record<string, string> = {
  ingreso: 'Ingreso / primera entrega',
  reposicion: 'Reposición por vida útil',
  deterioro: 'Deterioro',
  perdida: 'Pérdida',
  cambio_talla: 'Cambio de talla',
  otro: 'Otro',
}

export async function getCatalogoEpp(): Promise<EppCatalogo[]> {
  const { data, error } = await supabase.from('prevencion_epp_catalogo')
    .select('codigo, nombre, categoria, requiere_talla, vida_util_meses, orden, tipo_talla, basico')
    .eq('activo', true).order('orden')
  if (error) throw error
  return (data ?? []) as EppCatalogo[]
}

/** Personal vigente del control documental (de todas las faenas). */
export async function getPersonasEpp(): Promise<PersonaEpp[]> {
  const [{ data, error }, { data: conEntregas }] = await Promise.all([
    supabase.from('prevencion_personal')
      .select('id, nombres, apellidos, rut, faena_codigo, cargo, faena_id, tallas')
      .eq('activo', true).order('nombres'),
    // Solo para proponer el motivo: si falla (permisos), se asume «reposición».
    supabase.from('prevencion_epp_entregas').select('personal_id').eq('anulada', false).limit(5000),
  ])
  if (error) throw error
  const recibieron = new Set((conEntregas ?? []).map((e: { personal_id: string }) => e.personal_id))
  return (data ?? []).map((p: any) => ({
    id: p.id,
    nombre: `${p.nombres} ${p.apellidos ?? ''}`.trim(),
    rut: p.rut,
    faena_codigo: p.faena_codigo,
    cargo: p.cargo,
    faena_id: p.faena_id ?? null,
    tallas: (p.tallas ?? {}) as Record<string, string>,
    con_entregas: conEntregas ? recibieron.has(p.id) : true,
  }))
}

/** Todas las faenas (para mostrar el nombre de la faena del trabajador). */
export async function getFaenasEpp(): Promise<FaenaEpp[]> {
  const { data, error } = await supabase.from('faenas').select('id, nombre, codigo').order('nombre')
  if (error) throw error
  return (data ?? []) as FaenaEpp[]
}

/** Revisa los datos de un trabajador nuevo ANTES de intentar guardarlo. */
export function problemasTrabajadorNuevo(t: { nombre: string, rut: string, faena_id: string }): string[] {
  const p: string[] = []
  const nombre = t.nombre.trim().replace(/\s+/g, ' ')
  if (nombre.length < 5 || !nombre.includes(' ')) p.push('Escriba nombre y apellido')
  if (!t.rut.trim()) p.push('Falta el RUT')
  else if (!rutPersonalValido(t.rut)) p.push('El RUT no es válido: revise el número y el dígito final')
  if (!t.faena_id) p.push('Elija la faena donde trabaja')
  return p
}

/** Error con el código de la base (la bandeja distingue señal de regla). */
function conCodigo(e: { message: string, code?: string }): Error {
  return Object.assign(new Error(e.message), { code: e.code })
}

/**
 * Alta del trabajador desde el formulario de EPP (MIG750). Si el RUT ya
 * existía devuelve esa persona (ya_existia = true).
 */
export async function agregarTrabajadorEpp(t: TrabajadorNuevo): Promise<PersonaEpp & { ya_existia: boolean }> {
  const { data, error } = await supabase.rpc('fn_prevencion_epp_agregar_trabajador', {
    p: { id: t.id, nombre: t.nombre.trim(), rut: normalizarRutPersonal(t.rut), cargo: t.cargo, faena_id: t.faena_id },
  })
  if (error) throw conCodigo(error)
  const r = data as { id: string, nombre: string, rut: string, cargo: string | null, faena_codigo: string | null,
                      faena_id: string | null, tallas: Record<string, string> | null, ya_existia: boolean }
  return { id: r.id, nombre: r.nombre, rut: r.rut, cargo: r.cargo, faena_codigo: r.faena_codigo, faena_id: r.faena_id,
           tallas: r.tallas ?? {}, con_entregas: r.ya_existia, ya_existia: r.ya_existia }
}

export async function getEntregasEpp(params: {
  desde?: string, hasta?: string, faenaId?: string | null, personalId?: string | null, soloMias?: boolean, limit?: number,
} = {}): Promise<EppEntrega[]> {
  let q = supabase.from('v_prevencion_epp_entregas').select('*')
    .order('fecha', { ascending: false }).order('created_at', { ascending: false })
  if (params.desde) q = q.gte('fecha', params.desde)
  if (params.hasta) q = q.lte('fecha', params.hasta)
  if (params.faenaId) q = q.eq('faena_id', params.faenaId)
  if (params.personalId) q = q.eq('personal_id', params.personalId)
  if (params.soloMias) {
    const { data: u } = await supabase.auth.getUser()
    if (u.user) q = q.eq('entregado_por', u.user.id)
  }
  const { data, error } = await q.limit(params.limit ?? 500)
  if (error) throw error
  return (data ?? []) as EppEntrega[]
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const bin = atob(dataUrl.split(',')[1] ?? '')
  const buf = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
  return new Blob([buf], { type: 'image/png' })
}

/**
 * Sube la firma al bucket privado de prevención y devuelve su ruta. La ruta
 * lleva el cliente_uuid de la entrega: un reintento cae en el MISMO archivo
 * (si ya estaba, se da por subido) y no quedan firmas huérfanas.
 */
export async function subirFirmaEpp(firma: string | Blob, faenaId: string, fecha: string, clienteUuid: string): Promise<string> {
  const [anio, mes] = fecha.split('-')
  const path = `${faenaId}/${anio}/${mes}/epp/${clienteUuid}-firma.png`
  const blob = typeof firma === 'string' ? dataUrlToBlob(firma) : firma
  const { error } = await supabase.storage.from('prevencion-evidencias')
    .upload(path, blob, { contentType: 'image/png', upsert: false })
  if (error && !/already exists|duplicate/i.test(error.message)) throw error
  return path
}

export async function registrarEntregaEpp(p: {
  cliente_uuid: string
  personal_id: string
  faena_id: string
  fecha: string
  motivo: string
  instruccion_uso: boolean
  observacion?: string | null
  firma_path: string
  items: { epp_codigo: string, cantidad: number, talla?: string | null }[]
}): Promise<string> {
  const { data, error } = await supabase.rpc('fn_prevencion_epp_registrar', { p })
  if (error) throw conCodigo(error)
  return data as string
}

// ── Estado del EPP por trabajador (MIG750) ─────────────────────────────────
export type EstadoEpp = 'al_dia' | 'por_vencer' | 'vencido' | 'nunca'

export interface EstadoEppFila {
  personal_id: string
  trabajador_nombre: string
  trabajador_rut: string | null
  cargo: string | null
  faena_codigo: string | null
  faena_id: string | null
  epp_codigo: string
  epp_nombre: string
  categoria: string
  orden: number
  basico: boolean
  consumible: boolean
  ultima_entrega: string | null
  vence: string | null
  estado: EstadoEpp
}

export async function getEstadoEpp(params: { faenaId?: string | null, faenaCodigo?: string | null } = {}): Promise<EstadoEppFila[]> {
  let q = supabase.from('v_epp_estado_trabajador').select('*').order('trabajador_nombre').order('orden')
  if (params.faenaId) q = q.eq('faena_id', params.faenaId)
  if (params.faenaCodigo) q = q.eq('faena_codigo', params.faenaCodigo)
  const { data, error } = await q.limit(5000)
  if (error) throw error
  return (data ?? []) as EstadoEppFila[]
}

export async function anularEntregaEpp(id: string, motivo: string) {
  const { error } = await supabase.from('prevencion_epp_entregas')
    .update({ anulada: true, anulada_motivo: motivo }).eq('id', id)
  if (error) throw error
}

export async function urlFirmaEpp(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('prevencion-evidencias').createSignedUrl(path, 3600)
  return data?.signedUrl ?? null
}
