'use client'

// Enlaces viejos y favoritos (/dashboard/ordenes-trabajo/<id>/) siguen
// funcionando: muestran el mismo detalle. Los enlaces del taller apuntan ahora
// a la página fija /dashboard/ordenes-trabajo/ver/?id=…, que abre sin señal.
import { useParams } from 'next/navigation'
import { DetalleOrdenTrabajo } from '@/components/ordenes-trabajo/detalle-ot'

export default function OrdenTrabajoDetailPage() {
  const params = useParams()
  return <DetalleOrdenTrabajo id={params?.id as string | undefined} />
}
