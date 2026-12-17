'use client'

// ============================================================================
// Actualizaciones «como WhatsApp» (20-11-2026)
// ----------------------------------------------------------------------------
// El service worker ya no toma el control apenas llega una versión nueva
// (skipWaiting: false). La versión nueva se baja ENTERA en segundo plano y
// queda «esperando». Se aplica:
//   · al abrir la app (primeros segundos, antes de que nadie escriba nada), o
//   · al volver a una portada de terreno sin nada a medio llenar, o
//   · cuando la persona toca «Actualizar» en el aviso.
// El aviso nunca tapa botones: en terreno va arriba y solo en las portadas.
// Si la descarga se corta, la versión instalada sigue funcionando completa: nunca
// queda una mezcla de HTML nuevo con JS viejo (la causa de la ruedita eterna).
//
// Además: busca versiones nuevas cada 30 min con señal, y borra las cachés de
// terreno de versiones anteriores.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { X } from 'lucide-react'
import { estaEnLinea } from '@/lib/conectividad'
import { lugarAviso, puedeAplicarSola } from '@/lib/actualizacion'

const BUILD = process.env.NEXT_PUBLIC_BUILD_ID || ''
const ARRANQUE_MS = 4000
/** Si el cambio de versión no avisa en este plazo, se recarga igual: el botón nunca queda mudo. */
const RECARGA_MAX_MS = 6000

// Un selector de archivo cuenta igual: la cámara esconde la app y al volver la
// foto todavía no ha llegado.
const dialogoAbierto = () => !!document.querySelector('[role="dialog"], dialog[open], input[type="file"]')

async function limpiarCachesViejas() {
  try {
    const keys = await caches.keys()
    await Promise.all(keys
      // También las de antes de este cambio (enex-terreno-*): HTML de versiones
      // viejas que se servía con chunks que ya no existen.
      .filter((k) => (/^(terreno|dashboard)-(paginas|rsc)-/.test(k) && !k.endsWith(`-${BUILD}`)) || /^enex-terreno-(paginas|rsc)$/.test(k))
      .map((k) => caches.delete(k)))
  } catch { /* sin Cache Storage */ }
}

export function ActualizacionApp() {
  const pathname = usePathname() || '/'
  const [lista, setLista] = useState(false)
  const [aplicando, setAplicando] = useState(false)
  const inicio = useRef(Date.now())
  const enCurso = useRef(false)
  const escribio = useRef(false)
  const ruta = useRef(pathname)

  useEffect(() => { ruta.current = pathname; escribio.current = false }, [pathname])

  const aplicar = useCallback(async () => {
    if (enCurso.current) return
    enCurso.current = true
    setAplicando(true)
    const recargar = () => window.location.reload()
    const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined)
    // Sin nada esperando: otra pestaña ya aplicó la versión. Basta con recargar
    // (antes el botón no hacía nada: 16-12-2026, teléfono con 11 pestañas).
    if (!reg?.waiting) { recargar(); return }
    navigator.serviceWorker.addEventListener('controllerchange', recargar, { once: true })
    reg.waiting.postMessage({ type: 'SKIP_WAITING' })
    window.setTimeout(recargar, RECARGA_MAX_MS)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return
    let cancelado = false
    let intervalo: number | undefined
    const habiaVersion = !!navigator.serviceWorker.controller

    const revisar = (reg: ServiceWorkerRegistration) => {
      if (!reg.waiting || !navigator.serviceWorker.controller) return
      // Recién abierta: se aplica sin preguntar (es el «próximo arranque»).
      if (Date.now() - inicio.current < ARRANQUE_MS) void aplicar()
      else setLista(true)
    }

    // Otra pestaña aplicó la versión nueva: esta quedó con la anterior.
    const alCambiarVersion = () => { if (habiaVersion && !enCurso.current) setLista(true) }
    navigator.serviceWorker.addEventListener('controllerchange', alCambiarVersion)
    const alEscribir = () => { escribio.current = true }
    document.addEventListener('input', alEscribir, true)
    document.addEventListener('change', alEscribir, true)

    let buscar: (() => void) | undefined
    navigator.serviceWorker.getRegistration().then((reg) => {
      if (!reg || cancelado) return
      revisar(reg)
      reg.addEventListener('updatefound', () => {
        const nuevo = reg.installing
        nuevo?.addEventListener('statechange', () => { if (nuevo.state === 'installed') revisar(reg) })
      })
      buscar = () => { if (document.visibilityState === 'visible' && estaEnLinea()) void reg.update().catch(() => undefined) }
      intervalo = window.setInterval(buscar, 30 * 60_000)
      document.addEventListener('visibilitychange', buscar)
      if (!reg.waiting && !reg.installing) void limpiarCachesViejas()
    }).catch(() => undefined)

    return () => {
      cancelado = true
      if (intervalo) window.clearInterval(intervalo)
      if (buscar) document.removeEventListener('visibilitychange', buscar)
      navigator.serviceWorker.removeEventListener('controllerchange', alCambiarVersion)
      document.removeEventListener('input', alEscribir, true)
      document.removeEventListener('change', alEscribir, true)
    }
  }, [aplicar])

  // En Android «abrir la app» casi siempre es volver a ella, no arrancarla: sin
  // esto el aviso decía «se aplica sola» y no se aplicaba nunca.
  useEffect(() => {
    if (!lista) return
    const alVolver = () => {
      if (document.visibilityState !== 'visible') return
      if (puedeAplicarSola(ruta.current, { escribio: escribio.current, dialogoAbierto: dialogoAbierto() })) void aplicar()
    }
    document.addEventListener('visibilitychange', alVolver)
    return () => document.removeEventListener('visibilitychange', alVolver)
  }, [lista, aplicar])

  const lugar = lugarAviso(pathname)
  if (!lista || lugar === 'ninguno') return null
  const flotante = lugar === 'flotante'
  return (
    <div role="status" className={`${flotante ? 'fixed inset-x-0 bottom-0 z-50 shadow-lg' : ''} mx-auto flex max-w-[480px] items-center justify-between gap-2 bg-gray-900 px-4 py-2 text-sm text-white`}>
      <span className="min-w-0 flex-1">Hay una versión nueva lista.</span>
      <button type="button" onClick={() => void aplicar()} disabled={aplicando}
              className="min-h-11 shrink-0 rounded bg-green-700 px-3 font-semibold disabled:opacity-70">{aplicando ? 'Actualizando…' : 'Actualizar'}</button>
      {flotante && (
        <button type="button" onClick={() => setLista(false)} aria-label="Cerrar aviso de versión nueva"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-gray-300"><X className="h-5 w-5" aria-hidden="true" /></button>
      )}
    </div>
  )
}
