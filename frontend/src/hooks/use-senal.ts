'use client'

// ============================================================================
// ¿Hay señal? (Ola 0 offline del panel, 05-12-2026)
// ----------------------------------------------------------------------------
// La fuente es lib/conectividad (sondeo real a Supabase), no navigator.onLine:
// el Wi-Fi con portal cautivo o la antena sin datos dicen «online» y no llegan.
//
// Decisión de Manuel: en el panel «ver todo + operar». Lo operacional se encola
// sin señal (useMutacionEncolable). Lo de dinero, contable, sueldos, firmas
// legales/liberación de Calidad y permisos EXIGE señal: useRequiereSenal()
// deshabilita el botón y dice «Necesita señal».
// ============================================================================

import { useEffect, useState } from 'react'
import { estaEnLinea, EVENTO_CONECTIVIDAD } from '@/lib/conectividad'

export const TEXTO_NECESITA_SENAL = 'Necesita señal'

/** true/false según la conectividad real; se actualiza sola. */
export function useEnLinea(): boolean {
  // En el servidor y el primer render: «con señal» (no hay desfase de hidratación).
  const [enLinea, setEnLinea] = useState(true)
  useEffect(() => {
    setEnLinea(estaEnLinea())
    const al = (e: Event) => setEnLinea(!!(e as CustomEvent<{ enLinea: boolean }>).detail?.enLinea)
    const off = () => setEnLinea(false)
    window.addEventListener(EVENTO_CONECTIVIDAD, al)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener(EVENTO_CONECTIVIDAD, al)
      window.removeEventListener('offline', off)
    }
  }, [])
  return enLinea
}

/**
 * Para acciones que NO se pueden encolar (aprobar compras/presupuesto/recobro,
 * cierres contables/Softland, sueldos/bono, firmas legales o de liberación de
 * Calidad, permisos/usuarios).
 */
export function useRequiereSenal(): { puede: boolean; motivo: string | null } {
  const enLinea = useEnLinea()
  return { puede: enLinea, motivo: enLinea ? null : TEXTO_NECESITA_SENAL }
}
