'use client'

// ============================================================================
// «Abra esta pantalla una vez con señal» (Ola 1 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// Sin señal y sin nada guardado de esa pantalla, React Query deja la consulta
// «en pausa» (sin datos, sin error): la pantalla quedaba en la ruedita para
// siempre o decía «no se pudo cargar». Ahora dice qué hacer.
//
//   const sinDatos = useSinDatosSinSenal(data !== undefined)
//   if (sinDatos) return <AbraConSenal />
//
// Mientras se lee lo guardado en el equipo (restaurando) NO se muestra: ahí
// todavía puede aparecer el dato.
// ============================================================================

import { useIsRestoring } from '@tanstack/react-query'
import { WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useEnLinea } from '@/hooks/use-senal'

export const TEXTO_ABRA_CON_SENAL = 'Abra esta pantalla una vez con señal'

/** true = sin señal, ya se leyó lo guardado y no hay datos de esta pantalla. */
export function useSinDatosSinSenal(hayDatos: boolean): boolean {
  const enLinea = useEnLinea()
  const restaurando = useIsRestoring()
  return !enLinea && !restaurando && !hayDatos
}

export function AbraConSenal({ que, className, compacto }: {
  /** Qué falta, p. ej. «esta orden de trabajo». */
  que?: string
  className?: string
  /** Versión de una línea, para una sección dentro de una pantalla. */
  compacto?: boolean
}) {
  if (compacto) {
    return (
      <p role="status" className={cn('flex items-center gap-1.5 text-sm text-amber-900', className)}>
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
        Sin señal{que ? ` · ${que}` : ''}: no hay datos guardados en este equipo.
      </p>
    )
  }
  return (
    <div role="status" className={cn('mx-auto my-10 max-w-md rounded-2xl border border-amber-300 bg-amber-50 p-6 text-center text-amber-900', className)}>
      <WifiOff className="mx-auto h-8 w-8" aria-hidden />
      <p className="mt-3 text-lg font-bold">{TEXTO_ABRA_CON_SENAL}</p>
      <p className="mt-1 text-sm">
        Sin señal{que ? ` no hay datos guardados de ${que}` : ' no hay datos guardados de esta pantalla'} en este equipo.
        Cuando la abra con señal, queda guardada para la próxima vez.
      </p>
    </div>
  )
}
