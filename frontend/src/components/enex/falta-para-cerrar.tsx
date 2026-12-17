'use client'

// Lista de todo lo que falta para cerrar el servicio, sobre los botones de abajo.
// Plegada es una línea; al tocar «Cerrar» con algo pendiente se abre sola.

import { AlertTriangle, ChevronDown, ChevronRight, ChevronUp } from 'lucide-react'
import type { FaltanteCierre } from '@/lib/enex-cierre'

export function FaltaParaCerrar({ faltantes, abierto, onAbrir, onIr, para = 'cerrar' }: {
  faltantes: FaltanteCierre[]
  abierto: boolean
  onAbrir: (v: boolean) => void
  onIr: (f: FaltanteCierre) => void
  para?: string
}) {
  if (faltantes.length === 0) return null
  const n = faltantes.length
  const Flecha = abierto ? ChevronDown : ChevronUp
  return (
    <div className="mb-2" data-testid="falta-para-cerrar">
      <button type="button" onClick={() => onAbrir(!abierto)} aria-expanded={abierto} aria-controls="lista-falta-para-cerrar"
              className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-amber-400 bg-amber-50 px-3 text-left text-sm font-semibold text-amber-900">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="flex-1" role="status">{n === 1 ? `Falta 1 cosa para ${para}` : `Faltan ${n} cosas para ${para}`}</span>
        <Flecha className="h-4 w-4 shrink-0" aria-hidden="true" />
      </button>
      {abierto && (
        <div id="lista-falta-para-cerrar">
          <ul className="mt-1 max-h-[40vh] divide-y divide-gray-200 overflow-y-auto rounded-lg border border-gray-300 bg-white">
            {faltantes.map((f) => (
              <li key={`${f.codigo}:${f.itemId ?? ''}`}>
                <button type="button" onClick={() => onIr(f)}
                        className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-900">
                  <span className="flex-1">{f.texto}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-gray-600">Toca cada punto para ir a él. Si no puedes completarlo ahora, usa «Guardar avance».</p>
        </div>
      )}
    </div>
  )
}
