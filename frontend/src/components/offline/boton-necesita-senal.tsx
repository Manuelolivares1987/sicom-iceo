'use client'

// Botón para acciones que exigen señal (dinero, contable, sueldos, firmas
// legales o de liberación de Calidad, permisos). Sin señal queda deshabilitado
// y lo dice: «Necesita señal». Nunca un botón mudo.

import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useRequiereSenal } from '@/hooks/use-senal'

export function BotonNecesitaSenal({ children, disabled, className, title, ...resto }:
  ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  const { puede, motivo } = useRequiereSenal()
  return (
    <button
      type="button"
      {...resto}
      disabled={disabled || !puede}
      aria-disabled={disabled || !puede}
      title={!puede ? `${motivo}: esta acción no se puede dejar pendiente` : title}
      className={cn(className, !puede && 'cursor-not-allowed opacity-60')}
    >
      {puede ? children : (
        <span className="inline-flex items-center gap-1.5">
          <WifiOff className="h-4 w-4" aria-hidden /> {motivo}
        </span>
      )}
    </button>
  )
}
