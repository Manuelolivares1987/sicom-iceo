'use client'

import { Fragment, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, HelpCircle, PauseCircle, Search, Wrench } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { porUrgenciaYZona, type FiltroZona } from '@/lib/flota-zona'
import type { Proyeccion, SituacionEquipo } from '@/lib/proyeccion-preventiva'
import type { EquipoHoras } from '@/lib/services/horas-equipos'
import { FilaGrupo, SITUACION, fecha, n0, n1 } from './comun'

// Cuánto trabajó cada equipo (GPS) y cuánto le falta. Lo que falta, la fecha, el
// estado y el orden salen de la misma proyección que «Próximas mantenciones».

export type FilaHoras = EquipoHoras & { zona: string; proyeccion: Proyeccion | null; orden: number }
type Estado = SituacionEquipo | 'sin_programa'

const ICONO: Record<Estado, typeof Clock> = {
  vencida: AlertTriangle, proxima: Clock, al_dia: CheckCircle2, sin_base: HelpCircle, parado: PauseCircle, sin_programa: HelpCircle,
}
const ESTADOS = Object.keys(ICONO) as Estado[]
const estiloDe = (k: Estado) => (k === 'sin_programa' ? { label: 'Sin programa', clase: 'bg-gray-100 text-gray-600' } : SITUACION[k])
const estadoDe = (e: FilaHoras): Estado => e.proyeccion?.situacion ?? 'sin_programa'
const pautaDe = (e: FilaHoras) => e.proxima_pauta ?? (e.proyeccion
  ? `Servicio cada ${n0(e.proyeccion.equipo.intervalo)} h${e.proyeccion.equipo.ultima_horas ? '' : ' (primero)'}` : null)

export function TabHoras({ equipos: todos, zona, onAbrir }: {
  equipos: FilaHoras[]; zona: FiltroZona; onAbrir: (activoId: string) => void
}) {
  const [filtro, setFiltro] = useState<Estado | 'todos'>('todos')
  const [texto, setTexto] = useState('')
  const equipos = useMemo(() => todos.filter((e) => zona === 'todas' || e.zona === zona), [todos, zona])
  const conteo = useMemo(() => {
    const c: Partial<Record<Estado, number>> = {}
    for (const e of equipos) c[estadoDe(e)] = (c[estadoDe(e)] ?? 0) + 1
    return c
  }, [equipos])

  const filas = useMemo(() => {
    const q = texto.trim().toLowerCase()
    return equipos
      .filter((e) => filtro === 'todos' || estadoDe(e) === filtro)
      .filter((e) => !q || [e.patente, e.codigo, e.nombre, e.faena, pautaDe(e), e.ot_abierta]
        .some((v) => v?.toLowerCase().includes(q)))
      .sort((a, b) => a.orden === b.orden ? (a.patente ?? '').localeCompare(b.patente ?? '') : a.orden - b.orden)
  }, [equipos, filtro, texto])

  return (
    <div className="space-y-5">
      {/* Contadores = filtros */}
      <div className="flex flex-wrap gap-2">
        <Chip activo={filtro === 'todos'} onClick={() => setFiltro('todos')}
              label="Todos" n={equipos.length} clase="bg-gray-100 text-gray-800" />
        {ESTADOS.map((k) => (
          <Chip key={k} activo={filtro === k} onClick={() => setFiltro(k)}
                label={estiloDe(k).label} n={conteo[k] ?? 0} clase={estiloDe(k).clase} />
        ))}
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
          <Input className="pl-8" placeholder="Patente, faena, pauta…" value={texto}
                 onChange={(e) => setTexto(e.target.value)} />
        </div>
      </div>

        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-600">
                <tr>
                  <th className="px-3 py-2 text-left">Equipo</th>
                  <th className="px-3 py-2 text-right">Horómetro</th>
                  <th className="px-3 py-2 text-right">Ayer</th>
                  <th className="px-3 py-2 text-right">7 días</th>
                  <th className="px-3 py-2 text-right">30 días</th>
                  <th className="px-3 py-2 text-right">h/día</th>
                  <th className="px-3 py-2 text-left">Próximo preventivo</th>
                  <th className="px-3 py-2 text-right">Faltan</th>
                  <th className="px-3 py-2 text-left">Fecha estimada</th>
                  <th className="px-3 py-2 text-left">Estado</th>
                </tr>
              </thead>
              <tbody>
                {porUrgenciaYZona(filas, estadoDe, (e) => e.zona).map((g) => (<Fragment key={`${g.grupo}|${g.zona}`}>
                <FilaGrupo grupo={g.grupo} zona={g.zona} n={g.filas.length} columnas={10} />
                {g.filas.map((e) => {
                  const est = estiloDe(estadoDe(e))
                  const Icon = ICONO[estadoDe(e)]
                  const faltan = e.proyeccion?.horasFaltan
                  return (
                    <tr key={e.activo_id} className="cursor-pointer border-t hover:bg-gray-50"
                        onClick={() => onAbrir(e.activo_id)}>
                      <td className="px-3 py-1.5">
                        <div className="font-medium">{e.patente ?? e.codigo}</div>
                        <div className="text-xs text-gray-500">{e.faena ?? '—'}</div>
                      </td>
                      <td className="px-3 py-1.5 text-right">{n0(e.horometro)}</td>
                      <td className="px-3 py-1.5 text-right">{n1(e.horas_ayer)}</td>
                      <td className="px-3 py-1.5 text-right">{n1(e.horas_7d)}</td>
                      <td className="px-3 py-1.5 text-right">{n1(e.horas_30d)}</td>
                      <td className="px-3 py-1.5 text-right">{n1(e.horas_por_dia)}</td>
                      <td className="px-3 py-1.5">
                        <div>{pautaDe(e) ?? '—'}</div>
                        {e.ot_abierta && (
                          <div className="flex items-center gap-1 text-xs text-gray-500">
                            <Wrench className="h-3 w-3" /> {e.ot_abierta}
                          </div>
                        )}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-1.5 text-right font-medium ${(faltan ?? 1) <= 0 ? 'text-red-700' : ''}`}>
                        {faltan == null ? '—'
                          : Math.round(faltan) === 0 ? 'toca ahora'
                          : faltan < 0 ? `+${n0(-faltan)} h atraso`
                          : `${n0(faltan)} h`}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">{fecha(e.proyeccion?.vence)}</td>
                      <td className="px-3 py-1.5">
                        <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${est.clase}`}>
                          <Icon className="h-3 w-3" /> {est.label}
                        </span>
                      </td>
                    </tr>
                  )
                })}
                </Fragment>))}
                {filas.length === 0 && (
                  <tr><td colSpan={10} className="p-6 text-center text-sm text-gray-500">Sin equipos para este filtro.</td></tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
    </div>
  )
}

function Chip({ activo, onClick, label, n, clase }: {
  activo: boolean; onClick: () => void; label: string; n: number; clase: string
}) {
  return (
    <button type="button" aria-pressed={activo} onClick={onClick}
            className={`rounded-full px-3 py-1 text-sm font-medium ${clase} ${activo ? 'ring-2 ring-pillado-green-500' : ''}`}>
      {label} <span className="opacity-70">{n}</span>
    </button>
  )
}
