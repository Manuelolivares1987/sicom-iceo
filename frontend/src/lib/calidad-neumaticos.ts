/**
 * [MIG778] Mediciones de neumáticos en la auditoría de calidad.
 *
 * Los ítems B02.27 a B02.32 del Check-List V03 piden, por posición,
 * «presion / banda (mm) / torque». Antes el inspector solo podía marcar
 * OK / NO OK; ahora digita los tres valores de cada neumático y quedan en
 * `auditoria_calidad_items.mediciones`.
 */

export type MedicionNeumatico = {
  pos: number
  presion_psi: number | null
  banda_mm: number | null
  torque_nm: number | null
}

export type CampoMedicion = 'presion_psi' | 'banda_mm' | 'torque_nm'

export const CAMPOS_NEUMATICO: Array<{ campo: CampoMedicion; label: string; unidad: string; max: number }> = [
  { campo: 'presion_psi', label: 'Presión', unidad: 'PSI', max: 200 },
  { campo: 'banda_mm', label: 'Banda', unidad: 'mm', max: 40 },
  { campo: 'torque_nm', label: 'Torque', unidad: 'N·m', max: 2000 },
]

/** Profundidad mínima de banda en minería (umbral del checklist V02, B2.10). */
export const UMBRAL_BANDA_MM = 5

/**
 * Posiciones que cubre un ítem: «Neumatico Pos.1 …» → [1];
 * «Neumaticos Pos.3-4 …» → [3, 4]. Devuelve null si el ítem no es de
 * neumáticos (p. ej. «Sistema neumatico / acumulador de aire»).
 */
export function posicionesNeumatico(descripcion: string): number[] | null {
  const m = /^\s*neum[aá]ticos?\s+pos\.?\s*(\d+)(?:\s*-\s*(\d+))?/i.exec(descripcion ?? '')
  if (!m) return null
  const desde = Number(m[1])
  const hasta = m[2] ? Number(m[2]) : desde
  if (!(hasta >= desde) || hasta - desde > 3) return [desde]
  return Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i)
}

/** «12,5» o «12.5» → 12.5; vacío o no numérico → null. Sin negativos. */
export function parseMedida(txt: string): number | null {
  const t = (txt ?? '').trim().replace(',', '.')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Una fila por posición, conservando lo ya guardado. */
export function medicionesDe(posiciones: number[], guardadas?: MedicionNeumatico[] | null): MedicionNeumatico[] {
  return posiciones.map((pos) => {
    const g = guardadas?.find((x) => x.pos === pos)
    return {
      pos,
      presion_psi: g?.presion_psi ?? null,
      banda_mm: g?.banda_mm ?? null,
      torque_nm: g?.torque_nm ?? null,
    }
  })
}

/** Posiciones cuya banda está bajo el umbral de minería. */
export function bandaBajoUmbral(meds: MedicionNeumatico[] | null | undefined): number[] {
  return (meds ?? []).filter((m) => m.banda_mm != null && m.banda_mm < UMBRAL_BANDA_MM).map((m) => m.pos)
}

/** Valores fuera de rango razonable (dedo que se resbala: 1100 PSI). */
export function fueraDeRango(meds: MedicionNeumatico[] | null | undefined): string[] {
  const out: string[] = []
  for (const m of meds ?? []) {
    for (const c of CAMPOS_NEUMATICO) {
      const v = m[c.campo]
      if (v != null && v > c.max) out.push(`Pos.${m.pos} ${c.label.toLowerCase()} ${fmt(v)} ${c.unidad}`)
    }
  }
  return out
}

export function fmt(n: number | null | undefined): string {
  return n == null ? '—' : n.toLocaleString('es-CL', { maximumFractionDigits: 1 })
}

/** Texto para el informe: «Pos.3: 110 PSI · 12,5 mm · 650 N·m». */
export function resumenMediciones(meds: MedicionNeumatico[] | null | undefined): string[] {
  return (meds ?? [])
    .filter((m) => m.presion_psi != null || m.banda_mm != null || m.torque_nm != null)
    .map((m) => `Pos.${m.pos}: ${CAMPOS_NEUMATICO.map((c) => `${fmt(m[c.campo])} ${c.unidad}`).join(' · ')}`)
}
