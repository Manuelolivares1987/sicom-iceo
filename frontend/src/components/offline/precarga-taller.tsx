'use client'

// ============================================================================
// Precarga del taller para abrir OT sin señal (Ola 1 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// Una OT se abre sin señal solo si su detalle ya está en el equipo. Con señal,
// en un momento ocioso, se dejan guardadas:
//   · la página fija del detalle (/dashboard/ordenes-trabajo/ver/) y sus JS,
//     una vez por versión (el service worker la guarda 30 días);
//   · el detalle de las OT abiertas (las del usuario si es mecánico; las del
//     taller si planifica), en UNA consulta con tope de 30, y sus notas en otra.
// «No topar la base»: como mucho una vez cada 30 minutos por persona, nunca
// con «ahorro de datos» ni sin señal, y no pisa un dato más nuevo de la caché.
// ============================================================================

import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/contexts/auth-context'
import { estaEnLinea, EVENTO_CONECTIVIDAD } from '@/lib/conectividad'
import { getOTsAbiertasParaPrecarga } from '@/lib/services/ordenes-trabajo'
import { getNotasOTs, type OTNota } from '@/lib/services/ot-notas'
import { RUTA_VER_OT } from '@/lib/rutas-ot'

const ROLES_PLANIFICAN = ['jefe_mantenimiento', 'supervisor', 'planificador', 'administrador', 'subgerente_operaciones']
const ROLES_MECANICO = ['tecnico_mantenimiento', 'operador_taller']
export const CADA_MS = 30 * 60 * 1000
export const TOPE_OT = 30
const CLAVE_DATOS = 'sicom-precarga-taller'
const CLAVE_PAGINA = 'sicom-precarga-taller-pagina'
const VERSION = process.env.NEXT_PUBLIC_BUILD_ID || 'dev'

/** ¿Toca precargar? (una vez cada 30 min por persona) */
export function tocaPrecargar(ultima: string | null, usuario: string, ahora = Date.now()): boolean {
  if (!ultima) return true
  const [u, t] = ultima.split('|')
  return u !== usuario || !(Number(t) > 0) || ahora - Number(t) >= CADA_MS
}

async function precargarPagina(): Promise<void> {
  if (localStorage.getItem(CLAVE_PAGINA) === VERSION) return
  const r = await fetch(RUTA_VER_OT, { credentials: 'same-origin', cache: 'no-store' })
  if (!r.ok) return
  const html = await r.text()
  const recursos = Array.from(html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css))"/g)).map((m) => m[1])
  for (const u of Array.from(new Set(recursos))) {
    if (!estaEnLinea()) return
    await fetch(u, { credentials: 'same-origin' }).catch(() => undefined)
  }
  localStorage.setItem(CLAVE_PAGINA, VERSION)
}

export function PrecargaTaller() {
  const { perfil, loading } = useAuth()
  const qc = useQueryClient()

  useEffect(() => {
    if (loading || !perfil || typeof window === 'undefined') return
    const planifica = ROLES_PLANIFICAN.includes(perfil.rol)
    if (!planifica && !ROLES_MECANICO.includes(perfil.rol)) return

    let cancelado = false
    const correr = async () => {
      if (cancelado || !estaEnLinea()) return
      if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
      try {
        if ('serviceWorker' in navigator && navigator.serviceWorker.controller) await precargarPagina()
      } catch { /* se reintenta en la próxima visita */ }

      let ultima: string | null = null
      try { ultima = localStorage.getItem(CLAVE_DATOS) } catch { /* sin storage */ }
      if (!tocaPrecargar(ultima, perfil.id)) return
      try {
        const ots = await getOTsAbiertasParaPrecarga({ responsableId: planifica ? null : perfil.id, limite: TOPE_OT })
        if (cancelado) return
        const ahora = Date.now()
        for (const ot of ots) {
          const id = (ot as { id: string }).id
          const st = qc.getQueryState(['orden-trabajo', id])
          // Lo abierto hace poco manda (puede traer un cambio recién hecho).
          if (st?.data && st.dataUpdatedAt > ahora - CADA_MS) continue
          qc.setQueryData(['orden-trabajo', id], ot)
        }
        const ids = ots.map((o) => (o as { id: string }).id)
        if (ids.length) {
          const notas = await getNotasOTs(ids)
          if (cancelado) return
          const porOt = new Map<string, OTNota[]>()
          for (const n of notas) porOt.set(n.ot_id, [...(porOt.get(n.ot_id) ?? []), n])
          for (const id of ids) {
            if (qc.getQueryState(['ot-notas', id])?.data !== undefined) continue
            qc.setQueryData(['ot-notas', id], porOt.get(id) ?? [])
          }
        }
        try { localStorage.setItem(CLAVE_DATOS, `${perfil.id}|${Date.now()}`) } catch { /* sin storage */ }
      } catch { /* sin señal a medias: se reintenta en 30 min o al volver */ }
    }

    const programar = () => {
      const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback
      if (ric) ric(() => { void correr() }, { timeout: 15_000 })
      else setTimeout(() => { void correr() }, 8_000)
    }
    // Que no compita con la pantalla que se está abriendo.
    const t = setTimeout(programar, 6_000)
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
