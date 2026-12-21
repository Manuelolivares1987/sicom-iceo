'use client'

// Arma solo el PDF de los servicios que ESM ya firmó (21-12-2026). Al firmar,
// la base borra el PDF anterior y ESM, que firma desde un enlace sin sesión, no
// puede generarlo. Basta con que alguien de la oficina abra el panel ENEX: aquí
// se arman de a uno, en segundo plano, y el portal ESM los muestra.

import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileCheck2 } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { getFirmadosSinPdf } from '@/lib/services/enex'
import { siguienteFirmadoSinPdf } from '@/lib/enex/pdf-firmados-cola'

const cargarPdf = () => import('@/components/enex/pdf-informe-enex')

export function PdfFirmadosAuto() {
  const qc = useQueryClient()
  const intentados = useRef(new Set<string>())
  const ocupado = useRef(false)
  const [actual, setActual] = useState<string | null>(null)
  const [listos, setListos] = useState(0)
  const [fallidos, setFallidos] = useState<string[]>([])

  const { data: pendientes = [], refetch } = useQuery({
    queryKey: ['enex-firmados-sin-pdf'],
    queryFn: () => getFirmadosSinPdf(),
    refetchInterval: 120_000,
    staleTime: 30_000,
  })

  useEffect(() => {
    if (ocupado.current) return
    const sig = siguienteFirmadoSinPdf(pendientes, intentados.current)
    if (!sig) return
    ocupado.current = true
    intentados.current.add(sig.ejecucion_id)
    const nombre = sig.numero_servicio ?? sig.instalacion
    setActual(nombre)
    void (async () => {
      try {
        await (await cargarPdf()).generarYGuardarInformeEnex(sig.ejecucion_id)
        setListos((n) => n + 1)
        void qc.invalidateQueries({ queryKey: ['enex-informes'] })
      } catch {
        setFallidos((f) => [...f, nombre])
      } finally {
        ocupado.current = false
        setActual(null)
        void refetch()
      }
    })()
  }, [pendientes, qc, refetch])

  if (!actual && !listos && !fallidos.length) return null
  return (
    <div role="status" data-testid="pdf-firmados-auto"
         className="flex flex-wrap items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-900">
      {actual ? <Spinner className="h-3.5 w-3.5" /> : <FileCheck2 className="h-4 w-4" aria-hidden="true" />}
      {actual
        ? <span>Armando el PDF firmado de <b>{actual}</b>…</span>
        : <span>{listos} {listos === 1 ? 'PDF firmado listo' : 'PDF firmados listos'}: ya se ven en el portal ESM.</span>}
      {fallidos.length > 0 && (
        <span className="text-red-800">No se pudo armar: {fallidos.join(', ')}. Use el botón PDF del servicio.</span>
      )}
    </div>
  )
}
