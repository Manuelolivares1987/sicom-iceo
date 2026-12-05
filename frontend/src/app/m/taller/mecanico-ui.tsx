'use client'

/**
 * Piezas del teléfono del mecánico (05-12-2026).
 *
 * Quien las usa: mecánicos de Coquimbo con guantes, al sol, con mala señal y
 * muchas veces en la cuenta compartida del taller. Por eso: una acción obvia
 * por tarjeta, botones de 56 px o más, texto de 16 px y palabras de taller
 * («trabajo», «problema», «horas del camión»), nunca códigos.
 */

import Link from 'next/link'
import Image from 'next/image'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Clock, Loader2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { conRespaldo } from '@/lib/offline/terreno-cache'
import { ChipEstado, ESTADO_REPUESTO, type Tono } from '@/components/operaciones/ui'
import { cn } from '@/lib/utils'
import type { MecanicoOT } from '@/lib/offline/taller-mecanico-sync'

// ── Estado de cada repuesto (v_ot_recursos_estado, MIG749) ──────────────────
export type RepuestoEstado = {
  recurso_id: string
  ot_id: string
  ot_folio: string | null
  patente: string | null
  descripcion: string | null
  cantidad: number | null
  unidad: string | null
  estado_simple: string
  vale_folio: string | null
  nota_jefe: string | null
  pedido_at: string | null
}

async function getRepuestosEstado(otIds: string[]): Promise<RepuestoEstado[]> {
  if (otIds.length === 0) return []
  const { data, error } = await supabase
    .from('v_ot_recursos_estado')
    .select('recurso_id, ot_id, ot_folio, patente, descripcion, cantidad, unidad, estado_simple, vale_folio, nota_jefe, pedido_at')
    .in('ot_id', otIds)
    .order('pedido_at', { ascending: false })
    .limit(200)
  if (error) throw error
  return ((data ?? []) as RepuestoEstado[]).filter((r) => otIds.includes(r.ot_id))
}

/**
 * En qué va cada repuesto pedido para estas OTs. Guardado en el teléfono: sin
 * señal se ve lo último que se supo (y si nunca se supo, la lista queda vacía
 * y la pantalla usa el estado viejo del pedido).
 */
export function useRepuestosEstado(clave: string, otIds: string[]) {
  const ids = [...otIds].sort()
  return useQuery({
    queryKey: ['repuestos-estado', clave, ids.join(',')],
    queryFn: () => conRespaldo(`taller:repuestos:${clave}`, () => getRepuestosEstado(ids)),
    networkMode: 'always',
    enabled: ids.length > 0,
    staleTime: 60_000,
    retry: false,
  })
}

/** Orden de lo que importa: primero lo que está listo para ir a buscar. */
const ORDEN_REPUESTO: Record<string, number> = {
  listo_retirar: 0, esperando_jefe: 1, bodega_consiguiendo: 2, rechazado: 3, entregado: 4,
}

export function ordenarRepuestos(lista: RepuestoEstado[]) {
  return [...lista].sort((a, b) => (ORDEN_REPUESTO[a.estado_simple] ?? 9) - (ORDEN_REPUESTO[b.estado_simple] ?? 9))
}

export function ChipRepuesto({ estado }: { estado: string }) {
  const e = ESTADO_REPUESTO[estado]
  if (!e) return null
  return <ChipEstado tono={e.tono}><span aria-hidden="true">{e.emoji}</span> {e.texto}</ChipEstado>
}

/** Una fila de repuesto: qué es, cuánto y en qué va. Lo listo se destaca en verde. */
export function FilaRepuesto({ r, conPatente }: { r: RepuestoEstado; conPatente?: boolean }) {
  const listo = r.estado_simple === 'listo_retirar'
  return (
    <div className={cn('rounded-xl border-2 px-3 py-2.5',
      listo ? 'border-pillado-green-500 bg-pillado-green-50' : 'border-gray-200 bg-white')}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold text-pillado-ink">{r.descripcion ?? 'Repuesto'}</p>
          <p className="text-sm text-gray-600">
            {r.cantidad ?? '—'} {r.unidad ?? 'un'}
            {conPatente && r.patente ? ` · ${r.patente}` : ''}
            {listo && r.vale_folio ? ` · vale ${r.vale_folio}` : ''}
          </p>
        </div>
      </div>
      <div className="mt-1.5"><ChipRepuesto estado={r.estado_simple} /></div>
      {r.nota_jefe && <p className="mt-1 text-sm italic text-gray-600">Jefe: «{r.nota_jefe}»</p>}
    </div>
  )
}

// ── Indicador de envío: UNA línea ───────────────────────────────────────────
export function EstadoEnvio({ online, pendientes, enviando, onEnviar }: {
  online: boolean; pendientes: number; enviando: boolean; onEnviar: () => void
}) {
  if (pendientes > 0) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-amber-300 bg-amber-50 px-3 py-2">
        <span className="flex-1 text-base font-semibold text-amber-900">
          ⏳ {pendientes} {pendientes === 1 ? 'cosa esperando' : 'cosas esperando'} señal — no borres la app
        </span>
        {online && (
          <button type="button" onClick={onEnviar} disabled={enviando}
                  className="flex min-h-[48px] items-center gap-1.5 rounded-xl border-2 border-amber-400 bg-white px-4 text-base font-semibold text-amber-900 disabled:opacity-50">
            {enviando && <Loader2 className="h-4 w-4 animate-spin" />}
            {enviando ? 'Enviando…' : 'Enviar ahora'}
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="flex min-h-[48px] items-center gap-2 rounded-2xl border border-pillado-green-200 bg-pillado-green-50 px-3 py-2 text-base font-semibold text-pillado-green-800">
      <CheckCircle2 className="h-5 w-5 shrink-0" />
      <span>✓ Todo enviado{!online && <span className="font-normal"> · sin señal: igual puedes trabajar</span>}</span>
    </div>
  )
}

// ── ¿Quién eres? ────────────────────────────────────────────────────────────
function iniciales(nombre: string) {
  const p = nombre.trim().split(/\s+/)
  return ((p[0]?.[0] ?? '') + (p[1]?.[0] ?? '')).toUpperCase() || '?'
}

export function QuienEres({ nombres, conteo, actual, onElegir, onVolver, onSalir }: {
  nombres: string[]
  conteo: Record<string, number>
  actual?: string
  onElegir: (n: string) => void
  onVolver?: () => void
  onSalir?: () => void
}) {
  return (
    <div className="min-h-screen space-y-4 bg-gray-50 p-4">
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center gap-3 px-4 py-4">
          <Image src="/images/logo_pillado_empresas.png" alt="Pillado Empresas" width={132} height={52}
                 className="h-10 w-auto shrink-0" priority />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold leading-tight text-pillado-ink">¿Quién eres?</h1>
            <p className="text-base text-gray-600">Toca tu nombre. El teléfono lo recuerda.</p>
          </div>
        </div>
        <div className="flex h-1.5">
          <div className="flex-[3] bg-pillado-green-500" />
          <div className="flex-1 bg-pillado-orange-500" />
        </div>
      </div>

      <div className="space-y-2.5">
        {nombres.map((n) => {
          const c = conteo[n] ?? 0
          const elegido = actual === n
          return (
            <button key={n} type="button" onClick={() => onElegir(n)}
                    className={cn('flex min-h-[72px] w-full items-center gap-3 rounded-2xl border-2 bg-white px-4 py-3 text-left shadow-sm active:scale-[0.99] motion-reduce:transform-none',
                      elegido ? 'border-pillado-green-500' : 'border-gray-200')}>
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-pillado-green-solid text-lg font-bold text-white">
                {iniciales(n)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xl font-semibold text-pillado-ink">{n}</span>
                <span className="block text-sm text-gray-600">
                  {c === 0 ? 'Sin trabajo para hoy' : `${c} trabajo${c === 1 ? '' : 's'} para hoy`}
                </span>
              </span>
            </button>
          )
        })}
      </div>

      <div className="flex items-center justify-between gap-3 pt-2">
        {onVolver ? (
          <button type="button" onClick={onVolver} className="min-h-[48px] px-2 text-base font-medium text-gray-700 underline">
            Volver
          </button>
        ) : <span />}
        {onSalir && (
          <button type="button" onClick={onSalir} className="min-h-[48px] px-2 text-base text-gray-500 underline">
            Cerrar sesión
          </button>
        )}
      </div>
    </div>
  )
}

// ── Tarjeta de un trabajo ───────────────────────────────────────────────────
const QUE_HACER: Record<string, string> = {
  preventivo: 'Mantención preventiva',
  correctivo: 'Reparación',
  inspeccion: 'Revisión',
  predictivo: 'Revisión',
  recepcion: 'Recepción del camión',
  entrega: 'Entrega del camión',
}

export function queHacer(o: MecanicoOT): string {
  if (o.tarea_titulo) return o.tarea_titulo
  const t = QUE_HACER[o.ot_tipo]
  if (t) return t
  const s = (o.ot_tipo ?? '').replace(/_/g, ' ').trim()
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Trabajo'
}

export function estadoTrabajo(estado: string): { texto: string; tono: Tono } {
  if (estado === 'en_ejecucion') return { texto: 'Trabajando', tono: 'ambar' }
  if (estado === 'pausada') return { texto: 'En pausa', tono: 'naranjo' }
  return { texto: 'Por empezar', tono: 'gris' }
}

export function TarjetaTrabajo({ o, diasAtraso }: { o: MecanicoOT; diasAtraso: number }) {
  // [05-12-2026] «Terminé» sin señal: la tarjeta lo dice (antes desaparecía).
  const e = o.cierre_local === 'por_subir' ? { texto: 'Terminada · por subir', tono: 'verde' as Tono }
    : o.cierre_local === 'rechazado' ? { texto: 'No se pudo cerrar', tono: 'rojo' as Tono }
    : estadoTrabajo(o.ot_estado)
  const total = o.checklist_total ?? 0
  const hechos = o.checklist_completados ?? 0
  return (
    <Link href={`/m/taller/ot/${o.ot_id}`}
          className="block rounded-2xl border-2 border-gray-200 bg-white p-4 shadow-sm active:scale-[0.99] motion-reduce:transform-none">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-2xl font-bold leading-tight text-pillado-ink">{o.activo_patente ?? o.activo_codigo ?? '—'}</p>
          {o.activo_nombre && <p className="text-base text-gray-600">{o.activo_nombre}</p>}
        </div>
        <ChipEstado tono={e.tono}>{e.texto}</ChipEstado>
      </div>
      <p className="mt-2 text-lg font-semibold text-pillado-ink">{queHacer(o)}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-600">
        {total > 0 && <span>{hechos} de {total} tareas</span>}
        {(o.tiempo_estimado_total_min ?? 0) > 0 && (
          <span className="flex items-center gap-1"><Clock className="h-4 w-4" />
            {Math.round(((o.tiempo_estimado_total_min ?? 0) / 60) * 10) / 10} h</span>
        )}
        <span className="font-mono">{o.ot_folio}</span>
      </div>
      {o.cierre_local === 'rechazado' && o.cierre_motivo && (
        <p className="mt-2 text-sm font-medium text-red-700">{o.cierre_motivo}</p>
      )}
      {diasAtraso > 0 && o.cierre_local !== 'por_subir' && (
        <div className="mt-2"><ChipEstado tono="rojo">Atrasado {diasAtraso} día{diasAtraso === 1 ? '' : 's'}</ChipEstado></div>
      )}
      {total > 0 && (
        <div className="mt-2 h-2 w-full rounded-full bg-gray-100">
          <div className="h-2 rounded-full bg-pillado-green-500"
               style={{ width: `${Math.min(100, Math.round((hechos / total) * 100))}%` }} />
        </div>
      )}
      <span className="mt-3 flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-pillado-green-600 text-[17px] font-semibold text-white">
        Abrir
      </span>
    </Link>
  )
}
