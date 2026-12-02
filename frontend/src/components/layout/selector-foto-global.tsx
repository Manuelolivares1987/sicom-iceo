'use client'

// [02-12-2026] Pedido de Manuel: en toda la aplicación, cuando se pide una foto,
// también se puede adjuntar desde la galería (no tiene que ser del instante).
//
// Las pantallas usan <input type="file" capture="environment">, que abre directo
// la cámara. Quitar `capture` no sirve: en la app Android (Capacitor) un input
// sin `capture` abre solo el selector de archivos y se pierde la cámara. Por eso
// este componente intercepta el clic a cualquier input con `capture` y ofrece
// «Tomar foto» o «Elegir de la galería»; para la galería quita `capture` solo
// durante ese clic. Así no hay que tocar cada una de las ~40 pantallas.
//
// Excepción: un input con data-camara-directa="1" abre la cámara sin preguntar
// (cuando la pantalla ya tiene su propio botón de galería, o el ítem exige foto
// del instante).

import { useEffect, useRef, useState } from 'react'
import { Camera, Image as ImageIcon } from 'lucide-react'

const PASAR = 'sicomPasar'

export function SelectorFotoGlobal() {
  const [input, setInput] = useState<HTMLInputElement | null>(null)
  const primerBoton = useRef<HTMLButtonElement>(null)
  const dialogo = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const alClic = (e: MouseEvent) => {
      const el = e.target
      if (!(el instanceof HTMLInputElement) || el.type !== 'file') return
      // La marca se limpia siempre (en la galería el input va sin capture).
      if (el.dataset[PASAR] === '1') { delete el.dataset[PASAR]; return }
      if (!el.hasAttribute('capture')) return
      if (el.dataset.camaraDirecta === '1') return
      e.preventDefault()
      e.stopPropagation()
      setInput(el)
    }
    document.addEventListener('click', alClic, true)
    return () => document.removeEventListener('click', alClic, true)
  }, [])

  // <dialog> modal: queda sobre cualquier otro modal abierto (capa superior).
  useEffect(() => {
    const d = dialogo.current
    if (!d) return
    if (input && !d.open) { d.showModal(); primerBoton.current?.focus() }
    if (!input && d.open) d.close()
  }, [input])

  const abrir = (galeria: boolean) => {
    const el = input
    if (!el) return
    // Cerrar ya (no esperar al render): con el modal abierto el resto de la página queda inerte.
    dialogo.current?.close()
    setInput(null)
    const capture = el.getAttribute('capture')
    if (galeria) el.removeAttribute('capture')
    el.dataset[PASAR] = '1'
    el.click()
    // El selector ya leyó los atributos al abrirse: se deja como estaba.
    if (galeria && capture !== null) el.setAttribute('capture', capture)
  }

  const boton = 'flex min-h-14 w-full items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 text-base font-semibold text-gray-900 active:bg-gray-100'
  return (
    <dialog ref={dialogo} aria-label="Agregar foto" data-testid="selector-foto"
            onCancel={(e) => { e.preventDefault(); setInput(null) }}
            onClick={(e) => { if (e.target === e.currentTarget) setInput(null) }}
            className="m-0 mt-auto w-full max-w-none bg-transparent p-3 backdrop:bg-black/40 sm:m-auto sm:max-w-sm">
      <div className="space-y-2 rounded-2xl bg-gray-50 p-3 shadow-xl" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <p className="px-1 text-sm font-bold text-gray-700">Agregar foto</p>
        <button ref={primerBoton} type="button" className={boton} onClick={() => abrir(false)}>
          <Camera className="h-5 w-5 text-blue-600" aria-hidden="true" /> Tomar foto
        </button>
        <button type="button" className={boton} onClick={() => abrir(true)}>
          <ImageIcon className="h-5 w-5 text-emerald-600" aria-hidden="true" /> Elegir de la galería
        </button>
        <button type="button" onClick={() => setInput(null)}
                className="min-h-12 w-full rounded-xl text-sm font-semibold text-gray-600">Cancelar</button>
      </div>
    </dialog>
  )
}
