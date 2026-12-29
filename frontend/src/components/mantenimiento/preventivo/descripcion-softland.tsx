'use client'

import { useQuery } from '@tanstack/react-query'
import { codigosSoftland, type DescripcionesSoftland } from '@/lib/descripciones-softland'
import type { RepuestoPrev } from '@/lib/proyeccion-preventiva'
import { getDescripcionesSoftland } from '@/lib/services/programa-servicio'

const SIN_DESCRIPCIONES: DescripcionesSoftland = {}

// Bajo «programa-repuestos»: guardar repuestos también vuelve a leer esto. Sin
// «softland» en la clave, que no se guarda sin señal: aquí no hay costos.
export function useDescripcionesSoftland() {
  const q = useQuery({
    queryKey: ['programa-repuestos', 'descripciones'], queryFn: getDescripcionesSoftland, staleTime: 30 * 60_000,
  })
  return {
    descripciones: q.data ?? SIN_DESCRIPCIONES, lista: !!q.data, fallo: q.isError && !q.data,
    /** Para descargar: espera la lectura si aún no llega; `null` si no se pudo. */
    leer: async () => q.data ?? (await q.refetch()).data ?? null,
  }
}

/** Cada código Softland del repuesto con su descripción completa. No es dato crítico: si no carga, queda el código. */
export function CodigosSoftland({ rep, className = '', enEdicion = false }: {
  rep: Pick<RepuestoPrev, 'cod_softland' | 'cods_equivalentes'>; className?: string
  /** Un código recién escrito aún no se ha buscado en Softland: no se dice que falta. */
  enEdicion?: boolean
}) {
  const { descripciones, lista, fallo } = useDescripcionesSoftland()
  const codigos = codigosSoftland(rep, descripciones)
  if (!codigos.length) return null
  return (
    <ul className={`space-y-0.5 text-xs text-gray-600 ${className}`}>
      {codigos.map((c) => (
        <li key={c.cod} className={`break-words ${c.noUsar ? 'text-amber-800' : ''}`}>
          {c.equivalente && 'Equivalente '}
          <span className="font-mono text-gray-500">{c.cod}</span>
          {c.descripcion && <> · {c.descripcion}</>}
          {!c.descripcion && lista && !enEdicion && <span className="text-gray-500"> · sin descripción en Softland</span>}
          {fallo && <span className="text-gray-500"> · no se pudo leer la descripción</span>}
        </li>
      ))}
    </ul>
  )
}
