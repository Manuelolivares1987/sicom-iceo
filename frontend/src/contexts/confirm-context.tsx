'use client'

/**
 * Confirmación con diálogo propio en vez de window.confirm() (05-12-2026).
 *
 * El confirm() nativo bloquea el hilo, no respeta el estilo, en algunos
 * navegadores de terreno (WebView de la app) no aparece y no se puede
 * leer bien con lector de pantalla. Este reemplazo devuelve una promesa:
 *
 *   const confirmar = useConfirm()
 *   if (!(await confirmar({ titulo: '¿Anular el ticket?', confirmar: 'Anular', peligro: true }))) return
 *
 * Fuera de React (o sin proveedor) cae a window.confirm para no romper nada.
 */

import * as React from 'react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

export interface OpcionesConfirmar {
  /** Pregunta corta, en palabras de taller. */
  titulo: string
  /** Detalle opcional bajo el título. */
  mensaje?: string
  /** Texto del botón que confirma (por defecto «Sí, continuar»). */
  confirmar?: string
  /** Texto del botón que cancela (por defecto «No, volver»). */
  cancelar?: string
  /** Acción destructiva: botón rojo. */
  peligro?: boolean
}

type Confirmar = (o: OpcionesConfirmar | string) => Promise<boolean>

const ConfirmContext = React.createContext<Confirmar | null>(null)

function normalizar(o: OpcionesConfirmar | string): OpcionesConfirmar {
  return typeof o === 'string' ? { titulo: o } : o
}

const respaldo: Confirmar = async (o) => {
  const { titulo, mensaje } = normalizar(o)
  return typeof window !== 'undefined' ? window.confirm(mensaje ? `${titulo}\n\n${mensaje}` : titulo) : false
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [pendiente, setPendiente] = React.useState<(OpcionesConfirmar & { resolver: (v: boolean) => void }) | null>(null)

  const confirmar = React.useCallback<Confirmar>((o) => new Promise<boolean>((resolve) => {
    setPendiente((previo) => {
      // Si quedaba uno abierto (doble clic), se responde «no» al anterior.
      previo?.resolver(false)
      return { ...normalizar(o), resolver: resolve }
    })
  }), [])

  const responder = (v: boolean) => {
    setPendiente((p) => { p?.resolver(v); return null })
  }

  return (
    <ConfirmContext.Provider value={confirmar}>
      {children}
      <ConfirmDialog
        open={pendiente != null}
        title={pendiente?.titulo ?? ''}
        message={pendiente?.mensaje ?? ''}
        confirmLabel={pendiente?.confirmar ?? 'Sí, continuar'}
        cancelLabel={pendiente?.cancelar ?? 'No, volver'}
        variant={pendiente?.peligro ? 'danger' : 'primary'}
        onConfirm={() => responder(true)}
        onCancel={() => responder(false)}
      />
    </ConfirmContext.Provider>
  )
}

/** Devuelve `confirmar(opciones) => Promise<boolean>`. */
export function useConfirm(): Confirmar {
  return React.useContext(ConfirmContext) ?? respaldo
}
