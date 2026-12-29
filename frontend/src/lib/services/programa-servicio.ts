// ============================================================================
// [MIG647, MIG779] Programa de mantenimiento por modelo
// ----------------------------------------------------------------------------
// Qué se le hace a cada modelo, cada cuántos servicios o meses, y con qué
// repuestos. El cuándo y el qué de cada equipo se calculan en
// lib/proyeccion-preventiva.ts con lo que devuelve rpc_preventivo_datos.
// ============================================================================

import { supabase } from '@/lib/supabase'
import type { DescripcionesSoftland } from '@/lib/descripciones-softland'
import type { DatosPreventivo, OperacionPrev, RepuestoPrev } from '@/lib/proyeccion-preventiva'

export type AccionOperacion = 'sustituir' | 'lubricar' | 'ajustar' | 'inspeccionar' | 'otro'

export type ProgramaModelo = {
  modelo_id: string
  intervalo_horas: number
  meses_max: number | null
  fuente: string | null
  notas: string | null
  modelo: { nombre: string; marca: { nombre: string } | null } | null
}

export type Operacion = OperacionPrev & { accion: AccionOperacion }
export type Repuesto = RepuestoPrev

export type RepuestoInput = {
  n_parte: string | null
  descripcion: string
  cantidad: number
  unidad: string
  producto_id?: string | null
} & Partial<Pick<Repuesto, 'cod_softland' | 'cods_equivalentes' | 'condicion' | 'solo_patentes' | 'confirmar_aplica'
  | 'confirmar_parte' | 'segun_indicador' | 'dias_entrega' | 'contenido_envase' | 'nota'>>

/** ¿Toca esta operación en el servicio N° n? */
export const tocaEnServicio = (op: Pick<Operacion, 'cada_servicios'>, n: number) =>
  op.cada_servicios != null && n > 0 && n % op.cada_servicios === 0

/** «3 servicios o 12 meses» */
export const cadencia = (op: Pick<Operacion, 'cada_servicios' | 'cada_meses'>) => [
  op.cada_servicios && `${op.cada_servicios} servicio${op.cada_servicios > 1 ? 's' : ''}`,
  op.cada_meses && `${op.cada_meses} meses`,
].filter(Boolean).join(' o ')

export async function getProgramas(): Promise<ProgramaModelo[]> {
  const { data, error } = await supabase
    .from('programa_servicio')
    .select('modelo_id, intervalo_horas, meses_max, fuente, notas, modelo:modelos(nombre, marca:marcas(nombre))')
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as ProgramaModelo[]
}

export async function getModelos(): Promise<{ id: string; nombre: string; marca: string | null }[]> {
  const { data, error } = await supabase
    .from('modelos').select('id, nombre, marca:marcas(nombre)').order('nombre')
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as { id: string; nombre: string; marca: { nombre: string } | null }[])
    .map((m) => ({ id: m.id, nombre: m.nombre, marca: m.marca?.nombre ?? null }))
}

export async function getOperaciones(): Promise<Operacion[]> {
  const { data, error } = await supabase
    .from('programa_servicio_operacion')
    .select('id, modelo_id, orden, operacion, accion, cada_servicios, cada_meses, sistema, nota')
    .eq('activo', true)
    .order('cada_servicios').order('orden')
  if (error) throw new Error(error.message)
  return (data ?? []) as Operacion[]
}

export async function getRepuestos(): Promise<Repuesto[]> {
  const { data, error } = await supabase.from('v_programa_repuesto').select('*').order('orden')
  if (error) throw new Error(error.message)
  return (data ?? []) as Repuesto[]
}

/** Lo que dice Softland de cada código del programa y de sus equivalentes. */
export async function getDescripcionesSoftland(): Promise<DescripcionesSoftland> {
  const { data, error } = await supabase.rpc('rpc_preventivo_descripciones')
  if (error) throw new Error(error.message)
  return (data ?? {}) as DescripcionesSoftland
}

/** Equipos, últimos cambios por patente, OT cerradas, registros y última compra: una sola lectura. */
export async function getDatosPreventivo(): Promise<DatosPreventivo> {
  const { data, error } = await supabase.rpc('rpc_preventivo_datos')
  if (error) throw new Error(error.message)
  return data as DatosPreventivo
}

export async function registrarOperacionHecha(p: {
  activoId: string; operacionId: string; fecha: string; horas: number | null; nota: string | null
}) {
  const { error } = await supabase.rpc('rpc_preventiva_operacion_registrar', {
    p_activo_id: p.activoId, p_operacion_id: p.operacionId, p_fecha: p.fecha, p_horas: p.horas, p_nota: p.nota,
  })
  if (error) throw new Error(error.message)
}

export async function anularOperacionHecha(id: string) {
  const { error } = await supabase.rpc('rpc_preventiva_operacion_anular', { p_id: id })
  if (error) throw new Error(error.message)
}

export async function puedeEditarPrograma(): Promise<boolean> {
  const { data, error } = await supabase.rpc('fn_programa_servicio_puede_editar')
  if (error) return false
  return !!data
}

export async function guardarOperacion(p: {
  id: string | null; modeloId: string; operacion: string; accion: AccionOperacion
  cada: number | null; meses: number | null; nota: string | null; orden: number | null
}) {
  const { data, error } = await supabase.rpc('rpc_programa_operacion_guardar', {
    p_id: p.id, p_modelo_id: p.modeloId, p_operacion: p.operacion, p_accion: p.accion,
    p_cada: p.cada, p_meses: p.meses, p_nota: p.nota, p_orden: p.orden,
  })
  if (error) throw new Error(error.message)
  return data as string
}

export async function quitarOperacion(id: string) {
  const { error } = await supabase.rpc('rpc_programa_operacion_quitar', { p_id: id })
  if (error) throw new Error(error.message)
}

export async function fijarIntervalo(modeloId: string, horas: number, mesesMax: number) {
  const { error } = await supabase.rpc('rpc_programa_intervalo', {
    p_modelo_id: modeloId, p_horas: horas, p_meses_max: mesesMax,
  })
  if (error) throw new Error(error.message)
}

export async function guardarRepuestos(operacionId: string, items: RepuestoInput[]) {
  const { data, error } = await supabase.rpc('rpc_programa_repuestos_guardar', {
    p_operacion_id: operacionId, p_items: items,
  })
  if (error) throw new Error(error.message)
  return data as number
}

/**
 * Lo pegado desde Excel: una fila por repuesto, columnas separadas por TAB
 * (o «;»): N° parte | Descripción | Cantidad | Unidad. La primera fila se
 * descarta si parece encabezado (sin cantidad numérica).
 */
export function parsearRepuestosPegados(texto: string): RepuestoInput[] {
  const filas: RepuestoInput[] = []
  for (const linea of texto.split(/\r?\n/)) {
    if (!linea.trim()) continue
    const c = linea.split(linea.includes('\t') ? '\t' : ';').map((s) => s.trim())
    const [np, desc, cant, unidad] = c
    const n = Number((cant ?? '').replace(/\./g, '').replace(',', '.'))
    if (!desc || !Number.isFinite(n) || n <= 0) continue
    filas.push({ n_parte: np || null, descripcion: desc, cantidad: n, unidad: unidad || 'un' })
  }
  return filas
}
