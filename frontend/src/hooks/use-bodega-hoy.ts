'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getBodegaHoy, cerrarPendientes } from '@/lib/services/bodega-hoy'
import { asignarProductoRecurso } from '@/lib/services/ot-recursos'
import { asignarProductoItem, enviarItemACompra } from '@/lib/services/bodega-tickets'

const CLAVE = ['bodega-hoy'] as const

/** Lo que bodega tiene que hacer hoy. Se refresca solo cada minuto. */
export function useBodegaHoy() {
  return useQuery({
    queryKey: CLAVE,
    queryFn: getBodegaHoy,
    staleTime: 15_000,
    refetchInterval: 60_000,
  })
}

function useRefrescar() {
  const qc = useQueryClient()
  return () => {
    qc.invalidateQueries({ queryKey: CLAVE })
    // Las otras pantallas de bodega leen lo mismo: que no muestren lo viejo.
    qc.invalidateQueries({ queryKey: ['tickets'] })
    qc.invalidateQueries({ queryKey: ['ticket-items'] })
    qc.invalidateQueries({ queryKey: ['seguimiento-repuestos'] })
  }
}

export function useCerrarPendientes() {
  const refrescar = useRefrescar()
  return useMutation({ mutationFn: cerrarPendientes, onSuccess: refrescar })
}

/** Decir qué producto del catálogo es: en el pedido o, si ya está en un vale, en el ítem del vale. */
export function useVincularProducto() {
  const refrescar = useRefrescar()
  return useMutation({
    mutationFn: async (p: { recursoId: string; ticketItemId: string | null; productoId: string; enVale: boolean }) =>
      p.enVale && p.ticketItemId
        ? asignarProductoItem(p.ticketItemId, p.productoId)
        : asignarProductoRecurso(p.recursoId, p.productoId),
    onSuccess: refrescar,
  })
}

/** No hay stock: el ítem del vale va a compra y avisa a adquisiciones (MIG218). */
export function usePedirCompra() {
  const refrescar = useRefrescar()
  return useMutation({
    mutationFn: (p: { ticketItemId: string; nota?: string | null }) => enviarItemACompra(p.ticketItemId, p.nota ?? null),
    onSuccess: refrescar,
  })
}
