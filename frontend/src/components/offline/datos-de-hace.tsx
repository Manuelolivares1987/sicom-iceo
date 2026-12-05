'use client'

// «Sin señal · datos de hace X»: va junto a cualquier lista o tarjeta del panel
// para que nadie decida con un dato viejo creyendo que es de ahora.
// Con señal no pinta nada. Se le da la hora del dato (dataUpdatedAt de React
// Query) o el queryKey y la busca solo.

import { useEffect, useState } from 'react'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import { WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useEnLinea } from '@/hooks/use-senal'

export function haceCuanto(ms: number, ahora = Date.now()): string {
  const s = Math.max(0, Math.round((ahora - ms) / 1000))
  if (s < 60) return 'hace un momento'
  const m = Math.round(s / 60)
  if (m < 60) return `hace ${m} min`
  const h = Math.round(m / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.round(h / 24)
  return `hace ${d} día${d === 1 ? '' : 's'}`
}

export function DatosDeHace({ actualizado, queryKey, className }: {
  actualizado?: number | string | Date | null; queryKey?: QueryKey; className?: string
}) {
  const enLinea = useEnLinea()
  const qc = useQueryClient()
  const [, tic] = useState(0)
  useEffect(() => { const t = setInterval(() => tic((n) => n + 1), 60_000); return () => clearInterval(t) }, [])
  if (enLinea) return null

  let ms: number | null = null
  if (actualizado != null) ms = new Date(actualizado).getTime()
  else if (queryKey) ms = qc.getQueryState(queryKey)?.dataUpdatedAt || null

  return (
    <span role="status" className={cn('inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900', className)}>
      <WifiOff className="h-3.5 w-3.5" aria-hidden />
      Sin señal{ms ? ` · datos de ${haceCuanto(ms)}` : ' · sin datos guardados'}
    </span>
  )
}
