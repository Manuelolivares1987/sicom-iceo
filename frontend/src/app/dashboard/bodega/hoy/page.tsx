'use client'

import { useRequireAuth } from '@/hooks/use-require-auth'
import { HoyEnBodega } from '@/components/bodega/hoy-en-bodega'

export default function BodegaHoyPage() {
  useRequireAuth()
  return <HoyEnBodega />
}
