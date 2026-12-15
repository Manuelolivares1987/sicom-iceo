'use client'

import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useActivosVisibles } from '@/hooks/use-permissions'
import { diasEntre, proyectarFlota, type DatosPreventivo, type RepuestoPrev, type SituacionEquipo, type UltimaVez } from '@/lib/proyeccion-preventiva'
import { getDatosPreventivo, getOperaciones, getRepuestos, puedeEditarPrograma } from '@/lib/services/programa-servicio'

// [MIG779] Lo que comparten las pestañas de Mantenimiento preventivo: los datos
// ya proyectados y cómo se escriben fechas, cantidades y fuentes.

const NUM1 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 })
const NUM0 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 })
export const n1 = (v: number | null | undefined) => (v == null ? '—' : NUM1.format(v))
export const n0 = (v: number | null | undefined) => (v == null ? '—' : NUM0.format(v))
export const pesos = (v: number) => `$${NUM0.format(v)}`
export const fecha = (iso: string | null | undefined) => iso
  ? new Date(iso.slice(0, 10) + 'T12:00:00').toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: '2-digit' })
  : '—'
export const hoyISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })

export function enDias(iso: string, hoy: string) {
  const d = diasEntre(hoy, iso)
  if (d === 0) return 'hoy'
  const abs = Math.abs(d)
  const texto = abs < 60 ? `${abs} día${abs === 1 ? '' : 's'}` : `${Math.round(abs / 30.4)} meses`
  return d < 0 ? `hace ${texto}` : `en ${texto}`
}

export const SITUACION: Record<SituacionEquipo, { label: string; clase: string }> = {
  vencida:  { label: 'Vencidas',         clase: 'bg-red-100 text-red-800' },
  proxima:  { label: 'Próximos 30 días', clase: 'bg-amber-100 text-amber-800' },
  al_dia:   { label: 'Al día',           clase: 'bg-green-100 text-green-800' },
  sin_base: { label: 'Faltan datos',     clase: 'bg-purple-100 text-purple-800' },
  parado:   { label: 'Detenidos',        clase: 'bg-gray-100 text-gray-700' },
}

const FUENTE: Record<UltimaVez['fuente'], string> = {
  registro: 'anotado a mano', bodega: 'salida de bodega', compra: 'orden de compra', ot: 'OT cerrada',
  mantencion: 'última mantención', fabrica: 'de fábrica', sin_registro: '',
}
export function textoUltimaVez(u: UltimaVez) {
  if (u.fuente === 'sin_registro') return 'Sin registro de cuándo se hizo'
  if (u.fuente === 'fabrica') return 'Primera vez (desde fábrica)'
  const detalle = u.fuente === 'ot' && u.detalle ? u.detalle : FUENTE[u.fuente]
  return `Última vez: ${fecha(u.fecha)}${u.horas != null ? ` · ${n0(u.horas)} h` : ''} (${detalle})`
}

/** «2 envases de 19 L» o «3 un». */
export function textoCompra(r: RepuestoPrev, comprar: number) {
  const envase = Number(r.contenido_envase) || 1
  return envase > 1 ? `${n0(comprar)} envase${comprar === 1 ? '' : 's'} de ${n0(envase)} ${r.unidad}` : `${n1(comprar)} ${r.unidad}`
}

// La proyección se guarda en el equipo para verla sin señal; los precios no
// deben quedar en disco, así que van en otra consulta («precio» la excluye).
const CLAVE_PRECIOS = ['preventivo-precios']
type Precios = { compras: DatosPreventivo['compras']; ve: boolean }
const preciosDe = (d: DatosPreventivo): Precios => ({ compras: d.compras, ve: d.ve_precios === true })

export function usePreciosPreventivo() {
  return useQuery({
    queryKey: CLAVE_PRECIOS, staleTime: 5 * 60_000,
    queryFn: async () => preciosDe(await getDatosPreventivo()),
  })
}

export function useProyeccion() {
  const qc = useQueryClient()
  const visibles = useActivosVisibles()
  const opciones = { staleTime: 5 * 60_000 }
  // Clave bajo «equipo-horas»: corregir un horómetro o registrar una mantención
  // ya invalida esa raíz, y con eso se recalcula la proyección.
  const datos = useQuery({
    queryKey: ['equipo-horas', 'preventivo'], ...opciones,
    queryFn: async () => {
      const d = await getDatosPreventivo()
      qc.setQueryData(CLAVE_PRECIOS, preciosDe(d))
      return { ...d, compras: [], ve_precios: undefined }
    },
  })
  const ops = useQuery({ queryKey: ['programa-operaciones'], queryFn: getOperaciones, ...opciones })
  const reps = useQuery({ queryKey: ['programa-repuestos'], queryFn: getRepuestos, ...opciones })
  const editor = useQuery({ queryKey: ['programa-puede-editar'], queryFn: puedeEditarPrograma, staleTime: 30 * 60_000 })
  const hoy = hoyISO()

  const proyecciones = useMemo(() => {
    if (!datos.data || !ops.data || !reps.data) return null
    const equipos = visibles ? datos.data.equipos.filter((e) => visibles.has(e.activo_id)) : datos.data.equipos
    return proyectarFlota({ ...datos.data, equipos }, ops.data, reps.data, hoy)
  }, [datos.data, ops.data, reps.data, visibles, hoy])

  return {
    proyecciones, hoy, datos: datos.data ?? null, puedeEditar: !!editor.data,
    error: (datos.error ?? ops.error ?? reps.error) as Error | null,
  }
}
