import type { KeyboardEvent } from 'react'

/**
 * Props para que un contenedor clicable (un <div onClick> que no puede ser
 * <button> porque tiene otros botones dentro o rompería el diseño) también se
 * use con teclado: foco con Tab, Enter/Espacio lo activan (WCAG 2.1.1, 4.1.2).
 *
 *   <div onClick={abrir} {...accionTeclado(abrir)}>…</div>
 *
 * Si `fn` es undefined/false, no agrega nada (el contenedor no es interactivo).
 */
export function accionTeclado(
  fn: (() => void) | undefined | null | false,
  rol: 'button' | 'link' = 'button',
) {
  if (!fn) return {}
  return {
    role: rol,
    tabIndex: 0,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      // Solo si la tecla es sobre el contenedor mismo, no sobre un control hijo.
      if (e.target !== e.currentTarget) return
      if (e.key === 'Enter' || (rol === 'button' && e.key === ' ')) {
        e.preventDefault()
        fn()
      }
    },
  }
}

/** Clases de foco visible para contenedores clicables. */
export const FOCO_VISIBLE =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-2'
