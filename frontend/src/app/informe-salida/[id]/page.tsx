'use client'

// ============================================================================
// Informe de Salida a Arriendo (MIG263) — imprimible, formato papel Pillado.
// Es el documento que acompaña al equipo cuando sale a arriendo: qué se revisó,
// con qué resultado, con la FOTO de cada punto que la exige y de cada hallazgo,
// más los pendientes diferidos y los documentos con su vencimiento.
// ============================================================================

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { getInformeSalida, type InformeSalida } from '@/lib/services/informe-salida'
import { conPapelesActuales, getPapelesSicom } from '@/lib/calidad-documentos'
import { admiteVersionCliente, versionCliente } from '@/lib/informe-salida-cliente'
import { InformeVista } from '@/components/calidad/informe-salida-vista'

export default function InformeSalidaPage() {
  const params = useParams()
  const id = params?.id as string
  const [sesionOk, setSesionOk] = useState<boolean | null>(null)
  const [inf, setInf] = useState<InformeSalida | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Versión cliente (?version=cliente): sin las observaciones internas de Pillado.
  const [paraCliente, setParaCliente] = useState(false)
  useEffect(() => {
    setParaCliente(new URLSearchParams(window.location.search).get('version') === 'cliente')
  }, [])
  const cambiarVersion = (cliente: boolean) => {
    const url = new URL(window.location.href)
    if (cliente) url.searchParams.set('version', 'cliente')
    else url.searchParams.delete('version')
    window.history.replaceState(null, '', url)
    setParaCliente(cliente)
  }

  useEffect(() => {
    let cancel = false
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!cancel) setSesionOk(!!session)
    })
    return () => { cancel = true }
  }, [])

  useEffect(() => {
    if (!id || sesionOk !== true) return
    getInformeSalida(id)
      .then(async (r) => conPapelesActuales(r, await getPapelesSicom(r.equipo.id)))
      .then(setInf)
      .catch((e) => setError(e.message))
  }, [id, sesionOk])

  if (sesionOk === false) {
    return <div className="p-10 text-center text-sm text-gray-500">
      Inicia sesión para ver el informe de salida.
    </div>
  }
  if (error) return <div className="p-10 text-center text-sm text-red-600">{error}</div>
  if (!inf) return <div className="p-10 text-center text-sm text-gray-400">Cargando informe…</div>

  const puedeCliente = admiteVersionCliente(inf)
  const esCliente = paraCliente && puedeCliente
  return <InformeVista inf={esCliente ? versionCliente(inf) : inf} esCliente={esCliente}
                       puedeCliente={puedeCliente} onVersion={cambiarVersion} />
}
