'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { OCForm } from '@/components/abastecimiento/oc-form'

// [MIG751] «Pedir reposición» desde las alertas de stock bajo llega con
// ?producto=<id>&cantidad=<n> y la OC parte con ese producto ya puesto.
function NuevaOCConPrefill() {
  const sp = useSearchParams()
  const productoId = sp.get('producto')
  const cantidad = Number(sp.get('cantidad'))
  return (
    <OCForm
      prefill={productoId ? { productoId, cantidad: Number.isFinite(cantidad) && cantidad > 0 ? cantidad : undefined } : undefined}
    />
  )
}

export default function NuevaOCPage() {
  return (
    <div className="p-6 max-w-4xl mx-auto">
      <Suspense fallback={<OCForm />}>
        <NuevaOCConPrefill />
      </Suspense>
    </div>
  )
}
