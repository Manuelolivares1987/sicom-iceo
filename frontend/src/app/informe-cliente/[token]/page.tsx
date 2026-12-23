'use client'

// Informe de salida para el cliente: página PÚBLICA, se abre con el enlace.

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { InformeVista } from '@/components/calidad/informe-salida-vista'
import type { InformeSalida } from '@/lib/services/informe-salida'

export default function InformeClientePage() {
  const token = useParams()?.token as string
  const [inf, setInf] = useState<InformeSalida | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    setError(null)
    try {
      const r = await fetch(`/api/calidad/enlace-informe/?t=${encodeURIComponent(token)}`)
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? 'No se pudo cargar el informe.')
      setInf(j as InformeSalida)
    } catch (e) {
      setError(e instanceof TypeError ? 'Sin conexión. Revise su internet e intente de nuevo.' : (e as Error).message)
    }
  }, [token])

  useEffect(() => { if (token) void cargar() }, [token, cargar])

  if (error) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <p className="text-sm text-gray-700">{error}</p>
        <button type="button" onClick={cargar} className="mt-4 rounded bg-gray-900 px-4 py-2 text-sm font-semibold text-white">Reintentar</button>
      </div>
    )
  }
  if (!inf) return <div className="p-10 text-center text-sm text-gray-600">Cargando informe…</div>
  return <InformeVista inf={inf} esCliente puedeCliente={false} esEnlace />
}
