'use client'

// ============================================================================
// «Mi equipo» — EPP al día por trabajador (MIG750)
// ----------------------------------------------------------------------------
// Semáforo por persona, para que el jefe de taller vea de un vistazo a quién
// le falta o se le vence el EPP:
//   · rojo:     le falta algo básico (nunca lo recibió) o algo está vencido
//   · amarillo: algo se vence en 30 días o menos
//   · verde:    todo al día
// Lo desechable de vida corta (tapones, guantes, filtros, bloqueador: ≤ 1 mes)
// no pinta el semáforo: se repone según desgaste.
// Pensado para usarse también en el inicio del jefe de taller:
//   <EppMiEquipo faenaCodigo="COQUIMBO" titulo="Mi equipo" />
// ============================================================================

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, HardHat } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getEstadoEpp, type EstadoEppFila } from '@/lib/services/prevencion-epp'

type Color = 'rojo' | 'amarillo' | 'verde'

export interface PersonaSemaforo {
  personal_id: string
  nombre: string
  cargo: string | null
  faena_codigo: string | null
  color: Color
  /** Lo que hay que hacer, en palabras simples. */
  pendientes: { nombre: string, detalle: string, color: Color }[]
}

const fmt = (s: string) => new Date(s + 'T12:00:00').toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })

/** Agrupa las filas de v_epp_estado_trabajador en un semáforo por persona. */
export function semaforoPorPersona(filas: EstadoEppFila[]): PersonaSemaforo[] {
  const m = new Map<string, PersonaSemaforo>()
  for (const f of filas) {
    let p = m.get(f.personal_id)
    if (!p) {
      p = { personal_id: f.personal_id, nombre: f.trabajador_nombre, cargo: f.cargo, faena_codigo: f.faena_codigo, color: 'verde', pendientes: [] }
      m.set(f.personal_id, p)
    }
    if (f.consumible) continue
    if (f.estado === 'nunca') p.pendientes.push({ nombre: f.epp_nombre, detalle: 'nunca recibió', color: 'rojo' })
    else if (f.estado === 'vencido') p.pendientes.push({ nombre: f.epp_nombre, detalle: `venció el ${fmt(f.vence!)}`, color: 'rojo' })
    else if (f.estado === 'por_vencer') p.pendientes.push({ nombre: f.epp_nombre, detalle: `vence el ${fmt(f.vence!)}`, color: 'amarillo' })
  }
  const orden: Record<Color, number> = { rojo: 0, amarillo: 1, verde: 2 }
  return Array.from(m.values()).map((p) => ({
    ...p,
    color: (p.pendientes.some((x) => x.color === 'rojo') ? 'rojo' : p.pendientes.length ? 'amarillo' : 'verde') as Color,
  })).sort((a, b) => orden[a.color] - orden[b.color] || a.nombre.localeCompare(b.nombre))
}

const PUNTO: Record<Color, string> = {
  rojo: 'bg-red-500',
  amarillo: 'bg-amber-400',
  verde: 'bg-pillado-green-500',
}
const TEXTO: Record<Color, string> = {
  rojo: 'Le falta EPP',
  amarillo: 'Por vencer',
  verde: 'Al día',
}

export function EppMiEquipo({ faenaId, faenaCodigo, titulo = 'Mi equipo · EPP', className }: {
  faenaId?: string | null
  /** Grupo del control documental ('COQUIMBO', 'ROMERAL', 'CALAMA'…). */
  faenaCodigo?: string | null
  titulo?: string
  className?: string
}) {
  const [abierto, setAbierto] = useState<string | null>(null)
  const { data, isLoading, error } = useQuery({
    queryKey: ['epp-estado', faenaId ?? null, faenaCodigo ?? null],
    queryFn: () => getEstadoEpp({ faenaId, faenaCodigo }),
  })
  const personas = useMemo(() => semaforoPorPersona(data ?? []), [data])
  const n = { rojo: 0, amarillo: 0, verde: 0 }
  for (const p of personas) n[p.color]++

  return (
    <section className={cn('rounded-xl border border-gray-200 bg-white p-4 shadow-sm', className)}>
      <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
        <HardHat className="h-5 w-5 text-pillado-orange-500" /> {titulo}
      </h2>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {(['rojo', 'amarillo', 'verde'] as Color[]).map((c) => (
          <div key={c} className="rounded-xl bg-gray-50 p-3 text-center">
            <p className="text-2xl font-bold text-gray-900">{n[c]}</p>
            <p className="flex items-center justify-center gap-1.5 text-sm text-gray-600">
              <span className={cn('h-3 w-3 rounded-full', PUNTO[c])} /> {TEXTO[c]}
            </p>
          </div>
        ))}
      </div>

      {isLoading ? (
        <p className="py-4 text-center text-sm text-gray-500">Cargando…</p>
      ) : error ? (
        <p className="py-4 text-center text-sm text-gray-500">No se pudo cargar el estado del EPP.</p>
      ) : !personas.length ? (
        <p className="py-4 text-center text-sm text-gray-500">Sin trabajadores en esta faena.</p>
      ) : (
        <ul className="mt-3 divide-y divide-gray-100">
          {personas.map((p) => {
            const open = abierto === p.personal_id
            return (
              <li key={p.personal_id}>
                <button type="button" onClick={() => setAbierto(open ? null : p.personal_id)} aria-expanded={open}
                        disabled={!p.pendientes.length}
                        className="flex min-h-[52px] w-full items-center gap-3 py-2 text-left">
                  <span className={cn('h-4 w-4 shrink-0 rounded-full', PUNTO[p.color])} aria-label={TEXTO[p.color]} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold text-gray-900">{p.nombre}</span>
                    <span className="block truncate text-sm text-gray-500">
                      {p.pendientes.length ? p.pendientes.map((x) => x.nombre).join(', ') : 'Todo al día'}
                    </span>
                  </span>
                  {p.pendientes.length > 0 && <ChevronDown className={cn('h-5 w-5 shrink-0 text-gray-400 transition-transform', open && 'rotate-180')} />}
                </button>
                {open && (
                  <ul className="mb-2 ml-7 space-y-1 text-sm">
                    {p.pendientes.map((x) => (
                      <li key={x.nombre} className="flex items-center gap-2">
                        <span className={cn('h-2.5 w-2.5 rounded-full', PUNTO[x.color])} />
                        <span className="text-gray-800">{x.nombre}: <span className="text-gray-600">{x.detalle}</span></span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
