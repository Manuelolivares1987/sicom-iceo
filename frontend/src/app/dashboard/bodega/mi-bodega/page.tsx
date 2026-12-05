'use client'

import { Suspense } from 'react'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { MiBodega } from '@/components/bodega/mi-bodega'

export default function MiBodegaPage() {
  useRequireAuth()
  return <Suspense fallback={null}><MiBodega /></Suspense>
}
