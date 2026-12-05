'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { X } from 'lucide-react'

export interface ModalProps {
  open: boolean
  onClose: () => void
  children: React.ReactNode
  className?: string
  title?: string
  description?: string
  closeOnOverlay?: boolean
}

/** Elementos que pueden recibir foco con Tab dentro del diálogo. */
const ENFOCABLES = [
  'a[href]', 'area[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])', 'textarea:not([disabled])', 'iframe', 'audio[controls]', 'video[controls]',
  '[contenteditable]:not([contenteditable="false"])', '[tabindex]:not([tabindex="-1"])',
].join(',')

export function elementosEnfocables(raiz: HTMLElement): HTMLElement[] {
  return Array.from(raiz.querySelectorAll<HTMLElement>(ENFOCABLES))
    .filter((el) => !el.hasAttribute('inert') && el.getClientRects().length > 0)
}

/**
 * Diálogo modal accesible (WCAG 2.2: 2.1.2, 2.4.3, 2.4.7, 4.1.2).
 * - Foco inicial: el primer campo/botón del cuerpo (o el panel si no hay).
 * - Tab y Shift+Tab quedan dentro del diálogo (trampa de foco).
 * - Escape cierra; al cerrar el foco vuelve al botón que lo abrió.
 * - ids únicos con useId (puede haber más de un modal montado).
 */
function Modal({
  open,
  onClose,
  children,
  className,
  title,
  description,
  closeOnOverlay = true,
}: ModalProps) {
  const [mounted, setMounted] = React.useState(false)
  const panelRef = React.useRef<HTMLDivElement>(null)
  const cuerpoRef = React.useRef<HTMLDivElement>(null)
  // onClose suele ser una flecha nueva en cada render: se guarda en ref para que
  // el efecto de foco no se reinicie (y robe el foco) en cada tecla.
  const onCloseRef = React.useRef(onClose)
  onCloseRef.current = onClose
  const uid = React.useId()
  const tituloId = `${uid}-titulo`
  const descripcionId = `${uid}-descripcion`

  React.useEffect(() => {
    setMounted(true)
  }, [])

  React.useEffect(() => {
    if (!open || !mounted) return
    const previo = document.activeElement as HTMLElement | null
    const panel = panelRef.current

    // Foco inicial: lo marcado con autofocus/data-autofocus; si no, el panel
    // mismo (así el lector anuncia el título y en el teléfono no salta el
    // teclado sin que el mecánico lo pida). El siguiente Tab va al 1er control.
    const t = window.setTimeout(() => {
      if (!panel || panel.contains(document.activeElement)) return
      const auto = panel.querySelector<HTMLElement>('[autofocus],[data-autofocus]')
      ;(auto ?? panel).focus({ preventScroll: true })
    }, 0)

    const onKey = (e: KeyboardEvent) => {
      if (!panel) return
      // Con modales apilados, solo el de más arriba responde.
      const dialogos = document.querySelectorAll('[data-sicom-modal]')
      if (dialogos[dialogos.length - 1] !== panel) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const lista = elementosEnfocables(panel)
      if (lista.length === 0) { e.preventDefault(); panel.focus(); return }
      const primero = lista[0]
      const ultimo = lista[lista.length - 1]
      const activo = document.activeElement
      if (activo === panel && !e.shiftKey) {
        e.preventDefault(); (elementosEnfocables(cuerpoRef.current ?? panel)[0] ?? primero).focus()
      } else if (e.shiftKey && (activo === primero || activo === panel || !panel.contains(activo))) {
        e.preventDefault(); ultimo.focus()
      } else if (!e.shiftKey && (activo === ultimo || !panel.contains(activo))) {
        e.preventDefault(); primero.focus()
      }
    }

    document.addEventListener('keydown', onKey)
    const overflowPrevio = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    return () => {
      window.clearTimeout(t)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflowPrevio
      // Devolver el foco a quien abrió el diálogo, si sigue en la página.
      if (previo && typeof previo.focus === 'function' && document.contains(previo)) {
        previo.focus({ preventScroll: true })
      }
    }
  }, [open, mounted])

  if (!mounted || !open) return null

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? tituloId : undefined}
      aria-describedby={description ? descripcionId : undefined}
    >
      {/* Overlay */}
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-sm transition-opacity motion-reduce:transition-none"
        onClick={closeOnOverlay ? onClose : undefined}
        aria-hidden="true"
      />

      {/* Content */}
      <div
        ref={panelRef}
        data-sicom-modal=""
        tabIndex={-1}
        className={cn(
          'relative z-10 flex max-h-[100dvh] w-full flex-col bg-white shadow-xl focus:outline-none',
          'sm:max-h-[90dvh] sm:max-w-lg sm:rounded-xl sm:border sm:border-gray-100',
          // Full-screen on mobile, dialog on desktop
          'h-full sm:h-auto',
          className
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-6 py-4">
          <div className="min-w-0">
            {title && (
              <h2 id={tituloId} className="text-lg font-semibold text-gray-900">
                {title}
              </h2>
            )}
            {description && (
              <p id={descripcionId} className="mt-1 text-sm text-gray-600">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-2 motion-reduce:transition-none"
            aria-label="Cerrar"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div ref={cuerpoRef} className="flex-1 overflow-y-auto p-6">{children}</div>
      </div>
    </div>,
    document.body
  )
}

export interface ModalFooterProps extends React.HTMLAttributes<HTMLDivElement> {}

const ModalFooter = React.forwardRef<HTMLDivElement, ModalFooterProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'flex items-center justify-end gap-3 border-t border-gray-100 px-6 py-4',
        className
      )}
      {...props}
    />
  )
)
ModalFooter.displayName = 'ModalFooter'

export { Modal, ModalFooter }
