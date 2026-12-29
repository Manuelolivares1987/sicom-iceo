import { codigosDe, type RepuestoPrev } from './proyeccion-preventiva'

// Descripción de cada código tal como está en Softland. Ahí se anotan los
// códigos alternativos (Donaldson, Fleetguard, original…) y los «NO USAR = …».

/** Código Softland → descripción completa. */
export type DescripcionesSoftland = Record<string, string>
export type CodigoSoftland = { cod: string; descripcion: string | null; equivalente: boolean; noUsar: boolean }

type ConCodigos = Pick<RepuestoPrev, 'cod_softland' | 'cods_equivalentes'>

export const normalizarCodigo = (cod: string) => cod.trim().toUpperCase()

/** El código del repuesto y sus equivalentes, cada uno con lo que dice Softland. */
export function codigosSoftland(rep: ConCodigos, descripciones: DescripcionesSoftland): CodigoSoftland[] {
  const principal = rep.cod_softland ? normalizarCodigo(rep.cod_softland) : null
  return Array.from(new Set(codigosDe(rep).map(normalizarCodigo))).filter(Boolean).map((cod) => {
    const descripcion = descripciones[cod] ?? null
    return { cod, descripcion, equivalente: cod !== principal, noUsar: /^\s*NO USAR/i.test(descripcion ?? '') }
  })
}

/** Para una celda de Excel: el código propio primero y un equivalente por línea. `null` = no se pudieron leer. */
export function textoSoftland(rep: ConCodigos, descripciones: DescripcionesSoftland | null): string | null {
  const codigos = codigosSoftland(rep, descripciones ?? {})
  if (codigos.length && !descripciones) return 'No se pudo leer la descripción'
  return codigos
    .map((c) => `${c.equivalente ? `Equivalente ${c.cod}: ` : ''}${c.descripcion ?? 'sin descripción en Softland'}`)
    .join('\n') || null
}
