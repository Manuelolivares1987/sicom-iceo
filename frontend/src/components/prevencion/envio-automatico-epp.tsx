'use client'

// ============================================================================
// Entregas de EPP guardadas en el teléfono: se envían SOLAS (MIG750)
// ----------------------------------------------------------------------------
// Como las inspecciones APR: al abrir, al volver la señal, al volver a la app
// y cada 60 s. Nadie tiene que acordarse de apretar nada.
// ============================================================================

import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Clock, X } from 'lucide-react'
import { EVENTO_CONECTIVIDAD } from '@/lib/conectividad'
import { EVENTO_BANDEJA } from '@/lib/offline/bandeja'
import {
  descartarEntregaEpp, entregasEppEnTelefono, sincronizarBandeja,
} from '@/lib/offline/epp-entrega-offline'

type Local = Awaited<ReturnType<typeof entregasEppEnTelefono>>[number]

export function EnvioAutomaticoEpp() {
  const qc = useQueryClient()
  useEffect(() => {
    // forzar = no esperar la pausa entre reintentos (la señal recién volvió).
    const correr = (forzar = false) => {
      void sincronizarBandeja(forzar).then((n) => {
        if (n > 0) {
          void qc.invalidateQueries({ queryKey: ['epp-entregas'] })
          void qc.invalidateQueries({ queryKey: ['epp-estado'] })
        }
      }).catch(() => undefined)
    }
    const alConectar = (e: Event) => { if ((e as CustomEvent<{ enLinea: boolean }>).detail?.enLinea) correr(true) }
    const alOnline = () => correr(true)
    const alVolver = () => { if (document.visibilityState === 'visible') correr(true) }
    correr(true)
    const t = setInterval(() => correr(false), 60_000)
    window.addEventListener(EVENTO_CONECTIVIDAD, alConectar)
    window.addEventListener('online', alOnline)
    document.addEventListener('visibilitychange', alVolver)
    return () => {
      clearInterval(t)
      window.removeEventListener(EVENTO_CONECTIVIDAD, alConectar)
      window.removeEventListener('online', alOnline)
      document.removeEventListener('visibilitychange', alVolver)
    }
  }, [qc])
  return null
}

/** Lista de entregas que siguen en el teléfono (se actualiza sola). */
export function useEntregasEppEnTelefono() {
  const [lista, setLista] = useState<Local[]>([])
  const leer = useCallback(async () => {
    try { setLista(await entregasEppEnTelefono()) } catch { setLista([]) }
  }, [])
  useEffect(() => {
    void leer()
    const al = () => { void leer() }
    window.addEventListener(EVENTO_BANDEJA, al)
    return () => window.removeEventListener(EVENTO_BANDEJA, al)
  }, [leer])
  return lista
}

/** Tarjeta «Guardadas en el teléfono» (no aparece si no hay ninguna). */
export function EntregasEppEnTelefono() {
  const lista = useEntregasEppEnTelefono()
  if (!lista.length) return null
  return (
    <section className="rounded-xl border border-pillado-orange-200 bg-pillado-orange-50 p-4">
      <p className="flex items-center gap-2 text-base font-bold text-gray-900">
        <Clock className="h-5 w-5 text-pillado-orange-500" />
        {lista.length === 1 ? '1 entrega guardada en el teléfono' : `${lista.length} entregas guardadas en el teléfono`}
      </p>
      <p className="mt-1 text-sm text-gray-700">Se envían solas cuando haya señal. No cierre sesión.</p>
      <ul className="mt-3 space-y-2">
        {lista.map((e) => (
          <li key={e.cliente_uuid} className="rounded-xl bg-white px-3 py-2.5 text-sm">
            <div className="flex items-start gap-2">
              <span aria-hidden className="pt-0.5">⏳</span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-gray-900">{e.trabajador_nombre}</p>
                <p className="truncate text-gray-600">{e.fecha} · {e.elementos}</p>
                {e.estado === 'rechazada' && (
                  <p className="mt-1 font-medium text-red-700">No se aceptó: {e.error}</p>
                )}
              </div>
              {e.estado === 'rechazada' && (
                <button type="button" onClick={() => { void descartarEntregaEpp(e.cliente_uuid) }}
                        className="grid h-12 w-12 shrink-0 place-items-center rounded-xl text-gray-500 hover:bg-gray-100"
                        aria-label="Quitar del teléfono">
                  <X className="h-5 w-5" />
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
