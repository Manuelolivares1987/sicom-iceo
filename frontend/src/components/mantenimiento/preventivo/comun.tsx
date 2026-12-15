'use client'

import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useActivosVisibles } from '@/hooks/use-permissions'
import { diasEntre, proyectarFlota, type DatosPreventivo, type RepuestoPrev, type RepuestoVisita, type SituacionEquipo, type UltimaVez } from '@/lib/proyeccion-preventiva'
import { getFlota, SIN_ZONA, ZONAS, type FiltroZona, type GrupoUrgencia } from '@/lib/flota-zona'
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

/** En bodega, sin stock, por confirmar… `null` si no es algo que se guarde en bodega. */
export function estadoRepuesto({ rep, estado, motivo }: RepuestoVisita): { texto: string; clase: string } | null {
  const stock = stockRepuesto(rep)
  if (estado === 'confirmar') return { texto: `Confirmar: ${motivo}`, clase: 'bg-amber-100 text-amber-800' }
  if (estado === 'comprado') return { texto: `Ya ${motivo}`, clase: 'bg-blue-100 text-blue-800' }
  if (rep.unidad === 'muestra' || rep.unidad === 'lote') return null
  if (stock >= rep.cantidad) return { texto: `En bodega: ${n1(stock)} ${rep.unidad}`, clase: 'bg-green-100 text-green-800' }
  return { texto: stock > 0 ? `Solo hay ${n1(stock)} ${rep.unidad}` : 'Sin stock', clase: 'bg-red-100 text-red-800' }
}
/** Lo que conviene saber además del estado: hay un equivalente, va según indicador. */
export function notasRepuesto(r: RepuestoVisita): string[] {
  const equivalente = Number(r.rep.stock_equivalente ?? 0)
  return [
    equivalente > 0 && stockRepuesto(r.rep) < r.rep.cantidad && `hay ${n1(equivalente)} de un equivalente`,
    r.estado === 'comprar' && r.motivo,
  ].filter((x): x is string => !!x)
}
export const stockRepuesto = (rep: RepuestoPrev) => Number(rep.stock_total ?? 0) * (Number(rep.contenido_envase) || 1)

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

/** La flota: zona, lugar y OT preventiva abierta. Sin restricción de ámbito. */
export function useFlota() {
  return useQuery({ queryKey: ['equipo-horas', 'flota'], queryFn: getFlota, staleTime: 5 * 60_000 })
}

export function SelectorZona({ zona, onZona, conteo }: {
  zona: FiltroZona; onZona: (z: FiltroZona) => void; conteo: Record<string, number>
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Zona">
      {(['todas', ...ZONAS, ...(conteo[SIN_ZONA] ? [SIN_ZONA] : [])] as FiltroZona[]).map((z) => (
        <button key={z} type="button" aria-pressed={zona === z} onClick={() => onZona(z)}
          className={`rounded-lg px-4 py-2 text-sm font-semibold ${zona === z
            ? 'bg-pillado-green-solid text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50'}`}>
          {z === 'todas' ? 'Ambas zonas' : z}{z !== 'todas' && <span className="opacity-80"> {conteo[z] ?? 0}</span>}
        </button>
      ))}
    </div>
  )
}

const FONDO_GRUPO: Record<GrupoUrgencia, string> = {
  Vencidas: 'bg-red-100 text-red-900', 'Próximas a vencer': 'bg-amber-100 text-amber-900', 'Resto de la flota': 'bg-gray-100 text-gray-900',
}

/** Título de grupo (vencidas, próximas, resto) y zona dentro de una tabla. */
export function FilaGrupo({ grupo, zona, n, columnas }: { grupo: GrupoUrgencia; zona: string; n: number; columnas: number }) {
  return (
    <tr className={`border-t ${FONDO_GRUPO[grupo]}`}>
      <th scope="colgroup" colSpan={columnas} className="px-3 py-2 text-left text-sm font-bold">
        {/* A la vista aunque la tabla se deslice en el teléfono. */}
        <span className="sticky left-3">{grupo} · {zona} <span className="font-normal">· {n} {n === 1 ? 'equipo' : 'equipos'}</span></span>
      </th>
    </tr>
  )
}

export function useProyeccion() {
  const qc = useQueryClient()
  const visibles = useActivosVisibles()
  const flotaQ = useFlota()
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
    const flota = flotaQ.data
    if (!datos.data || !ops.data || !reps.data || !flota) return null
    const equipos = datos.data.equipos
      .filter((e) => flota[e.activo_id] && (!visibles || visibles.has(e.activo_id)))
      .map((e) => ({ ...e, zona: flota[e.activo_id].zona, faena: flota[e.activo_id].lugar, ot_abierta: e.ot_abierta ?? flota[e.activo_id].ot }))
    return proyectarFlota({ ...datos.data, equipos }, ops.data, reps.data, hoy)
  }, [datos.data, ops.data, reps.data, flotaQ.data, visibles, hoy])

  return {
    proyecciones, hoy, datos: datos.data ?? null, puedeEditar: !!editor.data,
    error: (datos.error ?? ops.error ?? reps.error ?? flotaQ.error) as Error | null,
  }
}
