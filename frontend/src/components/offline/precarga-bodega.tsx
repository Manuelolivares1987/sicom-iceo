'use client'

// ============================================================================
// Precarga de bodega para trabajar sin señal (Ola 2 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// El patio de Coquimbo no tiene señal pareja: la pantalla de «Cargar
// combustible» tiene que abrir aunque el bodeguero no la haya abierto antes en
// esta versión. Con señal, en un momento ocioso, se dejan guardadas:
//   · las páginas del grupo Bodega y sus JS, una vez por versión (el service
//     worker las guarda; regla /dashboard/ de next.config.js);
//   · lo que necesita la carga de combustible (estanques, flota, faenas,
//     patentes externas, OT y CECO), los vales abiertos con sus ítems y el
//     catálogo de productos SIN costos (para buscar al contar sin señal).
// «No topar la base»: una vez cada 30 min por persona, nunca con «ahorro de
// datos» ni sin señal; prefetch no pide lo que ya está fresco en la caché.
// Igual que PrecargaTaller (Ola 1).
// ============================================================================

import { useEffect } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useAuth } from '@/contexts/auth-context'
import { estaEnLinea, EVENTO_CONECTIVIDAD } from '@/lib/conectividad'
import { supabase } from '@/lib/supabase'
import { listarActivos, listarEstanquesActivos, listarFaenas } from '@/lib/services/combustible-cpp'
import { getVehiculosExternosAutorizados } from '@/lib/services/combustible'
import { listarCECO, listarOTsValidasSalida } from '@/lib/services/bodega-salida-fifo'
import { getTicketItems, getTickets } from '@/lib/services/bodega-tickets'
import { tocaPrecargar, CADA_MS } from '@/components/offline/precarga-taller'

export const ROLES_BODEGA = ['bodeguero', 'operador_abastecimiento']
export const PAGINAS_BODEGA = [
  '/dashboard/bodega/mi-bodega/',
  '/dashboard/combustible/salida/',
  '/dashboard/bodega/tickets/',
  '/dashboard/inventario/',
  '/dashboard/inventario/conteo/',
  '/dashboard/bodega/envios/',
  '/dashboard/bodega/ingreso/',
  '/dashboard/bodega/seguimiento-repuestos/',
]
export const TOPE_VALES = 40
const CLAVE_DATOS = 'sicom-precarga-bodega'
const CLAVE_PAGINAS = 'sicom-precarga-bodega-paginas'
const VERSION = process.env.NEXT_PUBLIC_BUILD_ID || 'dev'

async function precargarPaginas(): Promise<void> {
  if (localStorage.getItem(CLAVE_PAGINAS) === VERSION) return
  const vistos = new Set<string>()
  for (const ruta of PAGINAS_BODEGA) {
    if (!estaEnLinea()) return
    const r = await fetch(ruta, { credentials: 'same-origin', cache: 'no-store' }).catch(() => null)
    if (!r?.ok) continue
    const html = await r.text()
    for (const m of Array.from(html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css))"/g))) {
      if (vistos.has(m[1]) || !estaEnLinea()) continue
      vistos.add(m[1])
      await fetch(m[1], { credentials: 'same-origin' }).catch(() => undefined)
    }
  }
  localStorage.setItem(CLAVE_PAGINAS, VERSION)
}

const deResultado = <T,>(fn: () => Promise<{ data: T | null; error: unknown }>) => async () => {
  const { data, error } = await fn()
  if (error) throw error
  return (data ?? []) as T
}

/** Catálogo para buscar al contar sin señal: sin costos (nada de FIFO al disco). */
async function productosParaContar() {
  const { data, error } = await supabase.from('productos')
    .select('id, codigo, nombre, unidad_medida, codigo_barras, categoria')
    .order('nombre').limit(5000)
  if (error) throw error
  return data ?? []
}

export async function precargarDatosBodega(qc: QueryClient): Promise<void> {
  const fresco = { staleTime: CADA_MS }
  await Promise.all([
    qc.prefetchQuery({ queryKey: ['combustible', 'estanques-activos'], queryFn: deResultado(listarEstanquesActivos), ...fresco }),
    qc.prefetchQuery({ queryKey: ['combustible', 'activos'], queryFn: deResultado(listarActivos), ...fresco }),
    qc.prefetchQuery({ queryKey: ['combustible', 'faenas'], queryFn: deResultado(listarFaenas), ...fresco }),
    qc.prefetchQuery({ queryKey: ['combustible', 'externos-autorizados'], queryFn: getVehiculosExternosAutorizados, ...fresco }),
    qc.prefetchQuery({ queryKey: ['bodega-salida', 'ots-validas'], queryFn: deResultado(listarOTsValidasSalida), ...fresco }),
    qc.prefetchQuery({ queryKey: ['bodega-salida', 'cecos'], queryFn: deResultado(listarCECO), ...fresco }),
    qc.prefetchQuery({ queryKey: ['productos-conteo'], queryFn: productosParaContar, ...fresco }),
    qc.prefetchQuery({ queryKey: ['tickets', 'all'], queryFn: () => getTickets(), ...fresco }),
  ])
  // Los ítems de los vales abiertos (para entregarlos sin señal), con tope.
  const tickets = qc.getQueryData<Array<{ id: string; estado: string }>>(['tickets', 'all']) ?? []
  const abiertos = tickets.filter((t) => t.estado === 'emitido' || t.estado === 'parcial').slice(0, TOPE_VALES)
  for (const t of abiertos) {
    if (!estaEnLinea()) return
    await qc.prefetchQuery({ queryKey: ['ticket-items', t.id], queryFn: () => getTicketItems(t.id), ...fresco })
  }
}

export function PrecargaBodega() {
  const { perfil, loading } = useAuth()
  const qc = useQueryClient()

  useEffect(() => {
    if (loading || !perfil || typeof window === 'undefined') return
    if (!ROLES_BODEGA.includes(perfil.rol)) return

    let cancelado = false
    const correr = async () => {
      if (cancelado || !estaEnLinea()) return
      if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
      try {
        if ('serviceWorker' in navigator && navigator.serviceWorker.controller) await precargarPaginas()
      } catch { /* se reintenta en la próxima visita */ }
      let ultima: string | null = null
      try { ultima = localStorage.getItem(CLAVE_DATOS) } catch { /* sin storage */ }
      if (!tocaPrecargar(ultima, perfil.id)) return
      try {
        await precargarDatosBodega(qc)
        if (cancelado) return
        try { localStorage.setItem(CLAVE_DATOS, `${perfil.id}|${Date.now()}`) } catch { /* sin storage */ }
      } catch { /* sin señal a medias: se reintenta en 30 min o al volver */ }
    }

    const programar = () => {
      const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback
      if (ric) ric(() => { void correr() }, { timeout: 15_000 })
      else setTimeout(() => { void correr() }, 8_000)
    }
    const t = setTimeout(programar, 7_000)
    const cada = setInterval(programar, CADA_MS)
    const alVolver = (e: Event) => { if ((e as CustomEvent<{ enLinea: boolean }>).detail?.enLinea) programar() }
    window.addEventListener(EVENTO_CONECTIVIDAD, alVolver)
    return () => {
      cancelado = true
      clearTimeout(t)
      clearInterval(cada)
      window.removeEventListener(EVENTO_CONECTIVIDAD, alVolver)
    }
  }, [loading, perfil, qc])

  return null
}
