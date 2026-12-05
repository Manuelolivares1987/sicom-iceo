'use client'

// [Ola 1 offline 05-12-2026] Detalle de OT en una página FIJA (?id=…): el
// service worker la guarda una sola vez (clave sin parámetros) y la precarga
// del taller deja los datos de las OT abiertas en el equipo, así que la OT
// abre sin señal aunque nunca se haya abierto esa en particular.
import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { Spinner } from '@/components/ui/spinner'
import { DetalleOrdenTrabajo } from '@/components/ordenes-trabajo/detalle-ot'

function Contenido() {
  const id = useSearchParams()?.get('id') ?? undefined
  return <DetalleOrdenTrabajo id={id || undefined} />
}

export default function VerOrdenTrabajoPage() {
  return (
    <Suspense fallback={<div className="flex justify-center py-24"><Spinner size="lg" className="text-pillado-green-500" /></div>}>
      <Contenido />
    </Suspense>
  )
}
