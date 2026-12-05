'use client'

// ============================================================================
// Franja global del panel: «Sin señal · N pendientes» (Ola 0 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// Vive en el shell del dashboard. Escucha la conectividad real y la bandeja:
//   · sin señal → franja ámbar «Sin señal · se ve lo último cargado», con los
//     pendientes y un enlace a /dashboard/pendientes/.
//   · con señal y algo esperando → «N por subir» (se sube sola).
//   · con señal y nada pendiente → no pinta nada (un aviso permanente de «todo
//     bien» es ruido y se deja de mirar).
// También sube la bandeja al volver la señal (o la app al frente) y, si subió
// algo, pide de nuevo los datos que están en pantalla.
// ============================================================================

import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CloudUpload, WifiOff } from 'lucide-react'
import { estaEnLinea, EVENTO_CONECTIVIDAD } from '@/lib/conectividad'
import { contarBandeja, sincronizarBandeja, EVENTO_BANDEJA } from '@/lib/offline/bandeja'
import { useEnLinea } from '@/hooks/use-senal'

export const RUTA_PENDIENTES = '/dashboard/pendientes/'
const CLAVE_PRECARGA = 'sicom-precarga-panel'
const VERSION = process.env.NEXT_PUBLIC_BUILD_ID || 'dev'

/** «Pendientes» tiene que abrir sin señal aunque nunca se haya abierto: con
 *  señal se pide una vez por versión (página + sus JS) y el service worker la
 *  guarda (regla /dashboard/ de next.config.js). Igual que PrecargaTerreno. */
async function precargarPendientes(): Promise<void> {
  try {
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller || !estaEnLinea()) return
    if (localStorage.getItem(CLAVE_PRECARGA) === VERSION) return
    const r = await fetch(RUTA_PENDIENTES, { credentials: 'same-origin', cache: 'no-store' })
    if (!r.ok) return
    const html = await r.text()
    const recursos = Array.from(html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css))"/g)).map((m) => m[1])
    for (const u of Array.from(new Set(recursos))) {
      if (!estaEnLinea()) return
      await fetch(u, { credentials: 'same-origin' }).catch(() => undefined)
    }
    localStorage.setItem(CLAVE_PRECARGA, VERSION)
  } catch { /* se reintenta en la próxima visita con señal */ }
}

export function EstadoConexion() {
  const enLinea = useEnLinea()
  const qc = useQueryClient()
  const [porSubir, setPorSubir] = useState(0)
  const [rechazadas, setRechazadas] = useState(0)

  const contar = useCallback(async () => {
    const vivas = await contarBandeja({ sinRechazadas: true })
    const todas = await contarBandeja()
    setPorSubir(vivas)
    setRechazadas(Math.max(0, todas - vivas))
  }, [])

  const subir = useCallback(async () => {
    try {
      const ok = await sincronizarBandeja()
      if (ok > 0) void qc.invalidateQueries({ refetchType: 'active' })
    } catch { /* se reintenta en el próximo disparo */ }
    void contar()
  }, [qc, contar])

  useEffect(() => {
    void contar()
    const alBandeja = () => { void contar() }
    const alConectividad = (e: Event) => {
      if ((e as CustomEvent<{ enLinea: boolean }>).detail?.enLinea) void subir()
    }
    const alVolver = () => { if (document.visibilityState === 'visible') void subir() }
    window.addEventListener(EVENTO_BANDEJA, alBandeja)
    window.addEventListener(EVENTO_CONECTIVIDAD, alConectividad)
    document.addEventListener('visibilitychange', alVolver)
    const cada2min = setInterval(() => { void subir() }, 120_000)
    void subir()
    // Que no compita con la pantalla que se está abriendo.
    const tPrecarga = setTimeout(() => { void precargarPendientes() }, 8_000)
    return () => {
      window.removeEventListener(EVENTO_BANDEJA, alBandeja)
      window.removeEventListener(EVENTO_CONECTIVIDAD, alConectividad)
      document.removeEventListener('visibilitychange', alVolver)
      clearInterval(cada2min)
      clearTimeout(tPrecarga)
    }
  }, [contar, subir])

  if (enLinea && porSubir === 0 && rechazadas === 0) return null

  const pendientesTxt = porSubir === 0 ? 'nada pendiente'
    : `${porSubir} pendiente${porSubir === 1 ? '' : 's'}`

  if (!enLinea) {
    return (
      <div role="status" aria-live="polite" data-testid="estado-conexion"
        className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 sm:px-6">
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
        <span className="font-bold">Sin señal · {pendientesTxt}</span>
        <span className="text-xs text-amber-800">Se ve lo último cargado. Lo que haga se guarda y se sube solo.</span>
        <a href={RUTA_PENDIENTES} className="ml-auto rounded-lg border border-amber-400 bg-white px-3 py-1 text-xs font-bold text-amber-900 hover:bg-amber-100">
          Ver pendientes
        </a>
      </div>
    )
  }

  return (
    <div role="status" aria-live="polite" data-testid="estado-conexion"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-pillado-green-200 bg-pillado-green-50 px-4 py-2 text-sm text-pillado-green-800 sm:px-6">
      {porSubir > 0
        ? <><CloudUpload className="h-4 w-4 shrink-0 animate-pulse" aria-hidden /><span className="font-bold">{porSubir} por subir</span><span className="text-xs">Se está subiendo solo.</span></>
        : null}
      {rechazadas > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {rechazadas} no aceptado{rechazadas === 1 ? '' : 's'}
        </span>
      )}
      <a href={RUTA_PENDIENTES} className="ml-auto rounded-lg border border-pillado-green-300 bg-white px-3 py-1 text-xs font-bold hover:bg-pillado-green-100">
        Ver pendientes
      </a>
    </div>
  )
}
