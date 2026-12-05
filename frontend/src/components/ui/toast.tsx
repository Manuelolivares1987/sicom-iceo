'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'
import { X, CheckCircle, AlertCircle, AlertTriangle, Info } from 'lucide-react'

export type ToastVariant = 'success' | 'error' | 'warning' | 'info'

export interface ToastData {
  id: string
  message: string
  variant: ToastVariant
  /** ms antes de cerrarse solo; null = queda fijo hasta cerrarlo. */
  duration?: number | null
}

const variantConfig: Record<
  ToastVariant,
  { icon: React.ElementType; bg: string; border: string; text: string; progress: string }
> = {
  success: {
    icon: CheckCircle,
    bg: 'bg-green-50',
    border: 'border-green-200',
    text: 'text-green-800',
    progress: 'bg-green-600',
  },
  error: {
    icon: AlertCircle,
    bg: 'bg-red-50',
    border: 'border-red-200',
    text: 'text-red-800',
    progress: 'bg-red-600',
  },
  warning: {
    icon: AlertTriangle,
    bg: 'bg-orange-50',
    border: 'border-orange-200',
    text: 'text-orange-900',
    progress: 'bg-orange-600',
  },
  info: {
    icon: Info,
    bg: 'bg-blue-50',
    border: 'border-blue-200',
    text: 'text-blue-800',
    progress: 'bg-blue-600',
  },
}

interface ToastProps {
  toast: ToastData
  onDismiss: (id: string) => void
}

/**
 * Duración por defecto: error y aviso = 8 s; resto = 5 s. El tiempo se pausa
 * con el foco dentro (WCAG 2.2.1). No se dejan fijos: en el
 * teléfono el aviso queda sobre la barra de acciones de abajo y taparía el
 * botón principal («Cerrar pauta», «Visto bueno»…) hasta que lo cierren a mano.
 * `duration: null` lo deja fijo cuando de verdad haga falta.
 */
function duracionDe(t: ToastData): number | null {
  if (t.duration !== undefined) return t.duration
  if (t.variant === 'error' || t.variant === 'warning') return 8000
  return 5000
}

function Toast({ toast, onDismiss }: ToastProps) {
  const config = variantConfig[toast.variant]
  const Icon = config.icon
  const duration = duracionDe(toast)
  const [exiting, setExiting] = React.useState(false)
  // Pausa mientras el foco está dentro (WCAG 2.2.1).
  const [pausado, setPausado] = React.useState(false)
  const restanteRef = React.useRef(duration ?? 0)
  const inicioRef = React.useRef(0)

  const cerrar = React.useCallback(() => {
    setExiting(true)
    setTimeout(() => onDismiss(toast.id), 300)
  }, [onDismiss, toast.id])

  React.useEffect(() => {
    if (duration == null || pausado || exiting) return
    inicioRef.current = Date.now()
    const timer = setTimeout(cerrar, restanteRef.current)
    return () => {
      clearTimeout(timer)
      restanteRef.current = Math.max(0, restanteRef.current - (Date.now() - inicioRef.current))
    }
  }, [duration, pausado, exiting, cerrar])

  const esError = toast.variant === 'error'

  return (
    <div
      className={cn(
        'pointer-events-auto relative w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border shadow-lg transition-all duration-300 motion-reduce:transition-none motion-reduce:animate-none',
        config.bg,
        config.border,
        exiting
          ? 'translate-x-full opacity-0 motion-reduce:translate-x-0'
          : 'translate-x-0 opacity-100 animate-in slide-in-from-right-full'
      )}
      // Errores interrumpen (alert); éxito/info/aviso se anuncian sin cortar (status).
      role={esError ? 'alert' : 'status'}
      aria-live={esError ? 'assertive' : 'polite'}
      aria-atomic="true"
      // Pausa solo con el foco dentro (teclado / lector). No se pausa al pasar
      // el mouse: un toque o un clic que cae sobre el aviso (que en el teléfono
      // queda encima de la barra de acciones) lo dejaba pegado tapando el botón
      // principal. Para leerlo con calma: 8 s y la X para cerrarlo.
      onFocus={() => setPausado(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPausado(false) }}
    >
      <div className="flex items-start gap-2 py-2 pl-4 pr-1">
        <Icon className={cn('mt-2.5 h-5 w-5 shrink-0', config.text)} aria-hidden="true" />
        <p className={cn('flex-1 py-2 text-sm font-medium', config.text)}>
          {toast.message}
        </p>
        <button
          type="button"
          onClick={cerrar}
          className={cn(
            'flex h-11 w-11 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current motion-reduce:transition-none',
            config.text
          )}
          aria-label="Cerrar aviso"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Barra de tiempo (solo si se cierra solo) */}
      {duration != null && (
        <div className="h-1 w-full bg-black/5 motion-reduce:hidden" aria-hidden="true">
          <div
            className={cn('h-full', config.progress)}
            style={{
              animation: `toast-progress ${duration}ms linear forwards`,
              animationPlayState: pausado ? 'paused' : 'running',
            }}
          />
        </div>
      )}

      <style jsx>{`
        @keyframes toast-progress {
          from {
            width: 100%;
          }
          to {
            width: 0%;
          }
        }
      `}</style>
    </div>
  )
}

interface ToastContainerProps {
  toasts: ToastData[]
  onDismiss: (id: string) => void
}

function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex flex-col gap-2">
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  )
}

export { Toast, ToastContainer }
