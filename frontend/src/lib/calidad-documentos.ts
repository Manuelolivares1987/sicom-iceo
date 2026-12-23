/**
 * Los papeles cargados en SICOM respaldan los puntos documentales de la
 * auditoría de calidad: no se fotografía de nuevo lo que ya está en el
 * Control Documental.
 */
import { supabase } from '@/lib/supabase'
import type { InformeSalida } from '@/lib/services/informe-salida'

export type PapelSicom = {
  id: string
  tipo: string
  tipo_otro: string | null
  numero_certificado: string | null
  entidad_certificadora: string | null
  fecha_vencimiento: string | null
  estado_real: 'vigente' | 'por_vencer' | 'vencido' | 'no_aplica' | 'sin_fecha'
  archivo_url: string | null
  bloqueante: boolean
}

type PuntoDocumental = {
  id: string
  categoria: string
  descripcion: string
  resultado: 'ok' | 'no_ok' | 'na' | 'pendiente'
  observacion: string | null
  foto_url: string | null
  referencia_cert_id: string | null
}

export type AvanceDocumental = { id: string; resultado: 'ok' | 'no_ok'; foto_url?: string }

/**
 * Punto del checklist V03 → tipo de papel. Quedan fuera, a propósito, los que
 * no tienen un papel equivalente: tacógrafo *operativo* (se prueba en el
 * equipo), fabricación del estanque y del sistema hidráulico, y lo que pide
 * cada cliente.
 */
const PAPEL_POR_PUNTO: Array<[RegExp, string]> = [
  [/^permiso de circulaci[oó]n/i, 'permiso_circulacion'],
  [/^soap\b/i, 'soap'],
  [/^revisi[oó]n t[eé]cnica/i, 'revision_tecnica'],
  [/^emisi[oó]n de gases/i, 'analisis_gases'],
  [/^padr[oó]n/i, 'padron'],
  [/^certificado de l[aá]minas/i, 'laminas_seguridad'],
  [/^certificado de cabina/i, 'cert_cabina'],
  [/^certificado de mantenci[oó]n/i, 'mantencion'],
]

export const esPdf = (url: string): boolean => /\.pdf($|[?#])/i.test(url)

/** El papel vigente de SICOM que corresponde al punto, si hay. */
export function papelDelPunto(
  punto: Pick<PuntoDocumental, 'categoria' | 'descripcion'>,
  papeles: PapelSicom[],
): PapelSicom | null {
  if (punto.categoria !== 'documentacion') return null
  const tipo = PAPEL_POR_PUNTO.find(([re]) => re.test(punto.descripcion.trim()))?.[1]
  return papeles.find((p) => p.tipo === tipo) ?? null
}

function resultadoSegunPapel(p: PapelSicom): 'ok' | 'no_ok' | null {
  if (p.estado_real === 'vencido') return 'no_ok'
  // Sin fecha leída no se sabe si rige: lo decide el auditor.
  if (p.estado_real === 'sin_fecha') return null
  return 'ok'
}

/**
 * Puntos que se completan con el papel de SICOM. Respeta lo que hizo el
 * auditor: no toca un punto con foto, con observación o marcado N/A, y solo
 * cambia un resultado ya puesto si lo había llenado el sistema (papel vinculado).
 */
export function avanceDesdePapeles(puntos: PuntoDocumental[], papeles: PapelSicom[]): AvanceDocumental[] {
  return puntos.flatMap((it) => {
    const papel = papelDelPunto(it, papeles)
    if (!papel?.archivo_url || it.foto_url || it.observacion || it.resultado === 'na') return []
    const segunPapel = resultadoSegunPapel(papel)
    if (!segunPapel) return []
    const loPusoElSistema = it.resultado === 'pendiente' || !!it.referencia_cert_id
    if (!loPusoElSistema && it.resultado !== segunPapel) return []
    return [{ id: it.id, resultado: segunPapel, foto_url: papel.archivo_url }]
  })
}

/** El papel que rige de cada tipo; los renovados y anulados no aparecen. */
export async function getPapelesSicom(activoId: string, cliente: Pick<typeof supabase, 'from'> = supabase): Promise<PapelSicom[]> {
  const { data, error } = await cliente
    .from('v_certificacion_actual')
    .select('id, tipo, tipo_otro, numero_certificado, entidad_certificadora, fecha_vencimiento, estado_real, archivo_url, bloqueante')
    .eq('activo_id', activoId)
    .order('fecha_vencimiento', { nullsFirst: false })
  if (error) throw error
  return (data ?? []) as PapelSicom[]
}

/** Informe con la documentación que rige, sin las versiones reemplazadas. */
export function conPapelesActuales(inf: InformeSalida, papeles: PapelSicom[]): InformeSalida {
  return {
    ...inf,
    documentos: papeles.map((p) => ({
      tipo: p.tipo_otro?.trim() || p.tipo,
      numero: p.numero_certificado,
      entidad: p.entidad_certificadora,
      vence: p.estado_real === 'no_aplica' || p.estado_real === 'sin_fecha' ? null : p.fecha_vencimiento,
      estado: p.estado_real,
      bloqueante: p.bloqueante,
    })),
  }
}
