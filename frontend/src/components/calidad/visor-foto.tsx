'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react'

export type FotoInforme = { url: string; titulo: string }

const ESPERA_FOTOS_MS = 30_000

/** Antes de imprimir: baja las fotos diferidas para que no salgan en blanco. */
export async function cargarFotos(): Promise<void> {
  const todas = Array.from(document.querySelectorAll<HTMLImageElement>('img[data-foto-informe]')).map((img) => {
    img.loading = 'eager'
    return img.decode().catch(() => undefined)
  })
  await Promise.race([Promise.all(todas), new Promise((r) => setTimeout(r, ESPERA_FOTOS_MS))])
}

interface MiniaturaFotoProps {
  foto: FotoInforme
  onAbrir: (f: FotoInforme) => void
  /** Baja la foto recién al acercarse a ella (el cliente puede estar con datos). */
  diferida: boolean
  className: string
}

export function MiniaturaFoto({ foto, onAbrir, diferida, className }: MiniaturaFotoProps) {
  return (
    <button type="button" onClick={() => onAbrir(foto)} aria-label={`Ampliar foto: ${foto.titulo}`}
      className={`shrink-0 cursor-zoom-in overflow-hidden rounded border ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={foto.url} alt="" data-foto-informe loading={diferida ? 'lazy' : 'eager'} className="h-full w-full object-cover" />
    </button>
  )
}

interface VisorFotoProps {
  fotos: FotoInforme[]
  foto: FotoInforme | null
  onCambiar: (f: FotoInforme | null) => void
}

/** Foto a pantalla completa: acercar, pasar a la siguiente y cerrar. */
export function VisorFoto({ fotos, foto, onCambiar }: VisorFotoProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const [cerca, setCerca] = useState(false)
  const i = foto ? fotos.findIndex((f) => f.url === foto.url) : -1

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (foto && !d.open) d.showModal()
    if (!foto && d.open) d.close()
    setCerca(false)
  }, [foto])

  const mover = useCallback((paso: number) => {
    const f = fotos[i + paso]
    if (f) onCambiar(f)
  }, [fotos, i, onCambiar])

  const boton = 'flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/30 disabled:opacity-30'
  return (
    <dialog ref={ref} onClose={() => onCambiar(null)} aria-label="Foto ampliada"
      onKeyDown={(e) => { if (e.key === 'ArrowLeft') mover(-1); if (e.key === 'ArrowRight') mover(1) }}
      className="no-print m-0 h-dvh max-h-none w-screen max-w-none bg-black/95 p-0 text-white">
      {foto && (
        <div className="flex h-full flex-col">
          <div className="flex items-start gap-3 p-3">
            <p className="min-w-0 flex-1 text-sm">
              <span className="block font-semibold">{foto.titulo}</span>
              <span className="text-white/70">Foto {i + 1} de {fotos.length}</span>
            </p>
            <button type="button" className={boton} onClick={() => setCerca(!cerca)} aria-label={cerca ? 'Alejar' : 'Acercar'}>
              {cerca ? <ZoomOut className="h-5 w-5" /> : <ZoomIn className="h-5 w-5" />}
            </button>
            <button type="button" className={boton} onClick={() => onCambiar(null)} aria-label="Cerrar foto"><X className="h-5 w-5" /></button>
          </div>
          <div className={`min-h-0 flex-1 overflow-auto ${cerca ? '' : 'flex items-center justify-center'}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img key={foto.url} src={foto.url} alt={foto.titulo} onClick={() => setCerca(!cerca)}
              className={cerca ? 'w-[250%] max-w-none cursor-zoom-out' : 'max-h-full max-w-full cursor-zoom-in object-contain'} />
          </div>
          <div className="flex items-center justify-between p-3">
            <button type="button" className={boton} onClick={() => mover(-1)} disabled={i <= 0} aria-label="Foto anterior"><ChevronLeft className="h-6 w-6" /></button>
            <button type="button" className={boton} onClick={() => mover(1)} disabled={i >= fotos.length - 1} aria-label="Foto siguiente"><ChevronRight className="h-6 w-6" /></button>
          </div>
        </div>
      )}
    </dialog>
  )
}
