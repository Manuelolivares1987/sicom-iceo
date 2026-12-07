'use client'

/**
 * «Las OT del taller» — dentro de «Hoy en el taller» (07-12-2026).
 *
 * Manuel: «no tengo dónde ver las OT, como antiguamente las veía; si el jefe de
 * taller quiere ver sus OT o crear una OT, eso desapareció y es clave que las
 * vea de forma clara e intuitiva». Al ordenar el menú (05-12) la portada del
 * jefe quedó con tarjetas de pendientes pero sin la lista de OT ni el botón
 * para crear una; «Todas las OTs» vivía lejos, en otro grupo del menú.
 *
 * Aquí: UN botón grande «Crear OT», cuatro pestañas con palabras de taller
 * (Por hacer · Trabajando · Terminadas sin cerrar · Cerradas) con su número, un
 * buscador por patente, folio o mecánico, y cada fila abre la OT.
 */

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardList, Plus, Search } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { rutaDetalleOT } from '@/lib/rutas-ot'
import { usePermissions } from '@/hooks/use-permissions'
import { useToast } from '@/contexts/toast-context'
import { getContratoActivo } from '@/lib/services/contratos'
import { CrearOTModal } from '@/components/ot/crear-ot-modal'
import { ChipEstado, Seccion, type Tono } from './ui'

interface FilaOTTaller {
  id: string
  folio: string
  tipo: string
  estado: string
  prioridad: string | null
  fecha_programada: string | null
  updated_at: string
  activo: { patente: string | null; codigo: string | null; nombre: string | null } | null
  tecnico: { nombre: string } | null
  responsable: { nombre_completo: string } | null
}

type Pestana = 'por_hacer' | 'trabajando' | 'por_cerrar' | 'cerradas'

const PESTANAS: { key: Pestana; titulo: string; estados: string[]; vacio: string }[] = [
  { key: 'por_hacer', titulo: 'Por hacer', estados: ['creada', 'asignada'], vacio: 'No hay trabajos esperando empezar.' },
  { key: 'trabajando', titulo: 'Trabajando', estados: ['en_ejecucion', 'pausada'], vacio: 'Nadie tiene un trabajo empezado.' },
  { key: 'por_cerrar', titulo: 'Terminadas sin cerrar', estados: ['ejecutada_ok', 'ejecutada_con_observaciones'], vacio: 'No hay trabajos terminados sin cerrar.' },
  { key: 'cerradas', titulo: 'Cerradas (30 días)', estados: ['cerrada', 'no_ejecutada'], vacio: 'No se cerró ninguna OT en los últimos 30 días.' },
]
const ABIERTAS = PESTANAS.slice(0, 3).flatMap((p) => p.estados)

const ESTADO: Record<string, { texto: string; tono: Tono }> = {
  creada: { texto: 'Sin empezar', tono: 'gris' },
  asignada: { texto: 'Asignada', tono: 'ambar' },
  en_ejecucion: { texto: 'Trabajando', tono: 'verde' },
  pausada: { texto: 'En pausa', tono: 'ambar' },
  ejecutada_ok: { texto: 'Terminada', tono: 'verde' },
  ejecutada_con_observaciones: { texto: 'Terminada con pendientes', tono: 'ambar' },
  cerrada: { texto: 'Cerrada', tono: 'gris' },
  no_ejecutada: { texto: 'No se hizo', tono: 'rojo' },
}
const TIPO: Record<string, string> = {
  preventivo: 'Preventiva', correctivo: 'Correctiva', inspeccion: 'Inspección',
  lubricacion: 'Lubricación', abastecimiento: 'Abastecimiento', inventario: 'Inventario',
  regularizacion: 'Regularización',
}

const SELECT = `id, folio, tipo, estado, prioridad, fecha_programada, updated_at,
  activo:activos(patente, codigo, nombre),
  tecnico:taller_tecnicos(nombre),
  responsable:usuarios_perfil!ordenes_trabajo_responsable_id_fkey(nombre_completo)`

function useOTsDelTaller(faenaId?: string) {
  return useQuery({
    queryKey: ['ots-del-taller', faenaId ?? null],
    queryFn: async () => {
      const hace30 = new Date(Date.now() - 30 * 86_400_000).toISOString()
      let abiertas = supabase.from('ordenes_trabajo').select(SELECT).in('estado', ABIERTAS)
      let cerradas = supabase.from('ordenes_trabajo').select(SELECT)
        .in('estado', ['cerrada', 'no_ejecutada']).gte('updated_at', hace30)
      if (faenaId) {
        abiertas = abiertas.eq('faena_id', faenaId)
        cerradas = cerradas.eq('faena_id', faenaId)
      }
      const [a, c] = await Promise.all([
        abiertas.order('fecha_programada', { ascending: true, nullsFirst: false }).limit(500),
        cerradas.order('updated_at', { ascending: false }).limit(200),
      ])
      if (a.error) throw a.error
      if (c.error) throw c.error
      // Sin repetir: una OT que cambió de estado entre las dos consultas sale una vez.
      const vistas = new Set<string>()
      return ([...(a.data ?? []), ...(c.data ?? [])] as unknown as FilaOTTaller[])
        .filter((o) => (vistas.has(o.id) ? false : (vistas.add(o.id), true)))
    },
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  })
}

const hoyISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })
const fechaCorta = (f: string | null) =>
  f ? new Date(`${f.slice(0, 10)}T12:00:00`).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }) : 'Sin fecha'

export function OTsDelTaller() {
  const qc = useQueryClient()
  const toast = useToast()
  const { canCreate, faenaExclusiva } = usePermissions()
  const faena = faenaExclusiva()
  const puedeCrear = canCreate('ordenes_trabajo')
  const { data, isLoading, error } = useOTsDelTaller(faena?.id)
  const [pestana, setPestana] = useState<Pestana>('por_hacer')
  const [busca, setBusca] = useState('')
  const [crear, setCrear] = useState(false)

  // El contrato activo hace falta al crear: se pide de antemano para que el
  // formulario nunca guarde sin contrato.
  const { data: contratoId } = useQuery({
    queryKey: ['contrato-activo-id'],
    queryFn: async () => (await getContratoActivo()).data?.id ?? '',
    enabled: puedeCrear,
    staleTime: 10 * 60_000,
  })

  const conteo = useMemo(() => {
    const c: Record<Pestana, number> = { por_hacer: 0, trabajando: 0, por_cerrar: 0, cerradas: 0 }
    for (const o of data ?? []) {
      const p = PESTANAS.find((x) => x.estados.includes(o.estado))
      if (p) c[p.key]++
    }
    return c
  }, [data])

  const s = busca.trim().toLowerCase()
  // Con algo escrito se busca en TODAS las pestañas: quien busca una patente
  // no sabe (ni tiene por qué saber) en qué estado está su OT.
  const filas = (data ?? []).filter((o) => {
    if (!s) return PESTANAS.find((p) => p.key === pestana)!.estados.includes(o.estado)
    return [o.folio, o.activo?.patente, o.activo?.codigo, o.activo?.nombre, o.tecnico?.nombre, o.responsable?.nombre_completo]
      .some((v) => v?.toLowerCase().includes(s))
  })
  const actual = PESTANAS.find((p) => p.key === pestana)!
  const hoy = hoyISO()

  return (
    <div id="ots">
      <Seccion titulo="Las OT del taller"
        derecha={
          <Link href="/dashboard/ordenes-trabajo" className="text-sm font-semibold text-pillado-green-700 underline">
            Ver todas con filtros
          </Link>
        }>
        <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {puedeCrear && (
              <button type="button" onClick={() => setCrear(true)}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-pillado-green-solid px-5 text-base font-semibold text-white hover:bg-pillado-green-solid-hover">
                <Plus className="h-5 w-5" aria-hidden="true" /> Crear OT
              </button>
            )}
            <label className="relative flex-1">
              <span className="sr-only">Buscar OT por patente, folio o mecánico</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
              <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar por patente, folio o mecánico"
                className="min-h-[48px] w-full rounded-xl border border-gray-300 pl-10 pr-3 text-base focus:border-pillado-green-600 focus:outline-none focus:ring-2 focus:ring-pillado-green-200" />
            </label>
          </div>

          {!s && (
            <div role="tablist" aria-label="Estado de las OT" className="flex gap-2 overflow-x-auto pb-1">
              {PESTANAS.map((p) => (
                <button key={p.key} type="button" role="tab" aria-selected={pestana === p.key}
                  onClick={() => setPestana(p.key)}
                  className={cn('flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-semibold',
                    pestana === p.key
                      ? 'border-pillado-green-solid bg-pillado-green-solid text-white'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50')}>
                  {p.titulo}
                  <span className={cn('rounded-full px-2 py-0.5 text-xs',
                    pestana === p.key ? 'bg-white/25 text-white' : 'bg-gray-100 text-gray-700')}>
                    {isLoading ? '…' : conteo[p.key]}
                  </span>
                </button>
              ))}
            </div>
          )}
          {s && (
            <p className="text-sm text-gray-600">
              {filas.length} OT encontrada{filas.length === 1 ? '' : 's'} para «{busca.trim()}» en todos los estados.
            </p>
          )}

          {error && !data && (
            <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              No se pudieron cargar las OT: {(error as Error).message}
            </p>
          )}

          <div className="divide-y rounded-xl border border-gray-100">
            {isLoading && <p className="p-4 text-sm text-gray-600">Cargando las OT…</p>}
            {!isLoading && filas.length === 0 && (
              <p className="flex items-center gap-2 p-4 text-sm text-gray-600">
                <ClipboardList className="h-4 w-4" aria-hidden="true" />
                {s ? 'Ninguna OT coincide con la búsqueda.' : actual.vacio}
              </p>
            )}
            {filas.slice(0, 100).map((o) => {
              const est = ESTADO[o.estado] ?? { texto: o.estado, tono: 'gris' as Tono }
              const abierta = ABIERTAS.includes(o.estado)
              const atrasada = abierta && !!o.fecha_programada && o.fecha_programada.slice(0, 10) < hoy
                && !['ejecutada_ok', 'ejecutada_con_observaciones'].includes(o.estado)
              const quien = o.tecnico?.nombre ?? o.responsable?.nombre_completo
              return (
                <Link key={o.id} href={rutaDetalleOT(o.id)}
                  className="flex min-h-[60px] items-center gap-3 px-3 py-2 hover:bg-gray-50">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-base font-semibold text-pillado-ink">
                      {o.activo?.patente ?? o.activo?.codigo ?? 'Sin equipo'} · {o.folio}
                    </div>
                    <div className="truncate text-sm text-gray-600">
                      {TIPO[o.tipo] ?? o.tipo} · {quien ?? 'Sin mecánico asignado'} · {fechaCorta(o.fecha_programada)}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <ChipEstado tono={est.tono}>{est.texto}</ChipEstado>
                    {atrasada && <ChipEstado tono="rojo">Atrasada</ChipEstado>}
                  </div>
                </Link>
              )
            })}
          </div>
          {filas.length > 100 && (
            <p className="text-sm text-gray-600">
              Se muestran 100 de {filas.length}. Busque por patente o abra «Ver todas con filtros».
            </p>
          )}
        </div>
      </Seccion>

      {puedeCrear && (
        <CrearOTModal
          open={crear}
          onClose={() => setCrear(false)}
          onCreated={() => {
            setCrear(false)
            toast.success('OT creada. Ya aparece en «Por hacer».')
            setPestana('por_hacer')
            setBusca('')
            qc.invalidateQueries({ queryKey: ['ots-del-taller'] })
            qc.invalidateQueries({ queryKey: ['taller-hoy'] })
          }}
          contratoId={contratoId ?? ''}
          faenaId={faena?.id}
        />
      )}
    </div>
  )
}
