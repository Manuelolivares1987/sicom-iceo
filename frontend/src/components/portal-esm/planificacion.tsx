'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { inputCls } from '@/components/portal-externo/acceso'
import { Spinner } from '@/components/ui/spinner'
import { labelMes } from '@/lib/portal-esm'
import { mesesPrograma } from '@/lib/portal-esm-programa'
import { cargarProgramaEsm } from '@/lib/services/portal-esm'
import { formatDate } from '@/lib/utils'
import { GanttEsm } from './gantt'
import { VisitasEsmPanel } from './visitas'
import { CamionesEsmPanel } from './camiones'

/** Planificación de solo lectura: visitas realizadas y carta Gantt del mes. */
export function PlanificacionEsm({ token }: { token: string }) {
  const [faena, setFaena] = useState('')
  const [mesSel, setMes] = useState<string | null>(null)
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['portal-esm', token, 'programa'], queryFn: () => cargarProgramaEsm(token), staleTime: 60_000, retry: false,
  })

  if (isLoading) return <div className="flex justify-center py-20"><Spinner className="h-7 w-7" /></div>
  if (!data) {
    return (
      <div role="alert" className="mx-auto max-w-sm rounded-xl bg-white px-6 py-8 text-center ring-1 ring-slate-200">
        <p className="text-sm font-semibold text-slate-900">No se pudo cargar la planificación</p>
        <button type="button" onClick={() => void refetch()} className="mt-4 min-h-11 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white">Reintentar</button>
      </div>
    )
  }

  const faenas = Array.from(new Set(data.servicios.map((s) => s.faena))).sort()
  const visibles = data.servicios.filter((s) => !faena || s.faena === faena)
  const mes = mesSel ?? data.hoy.slice(0, 7)
  return (
    <div className="space-y-6">
      <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:grid-cols-2">
        <label className="block text-xs font-medium text-slate-600">
          Faena
          <select value={faena} onChange={(e) => setFaena(e.target.value)} className={`${inputCls} mt-1 bg-white`}>
            <option value="">Todas</option>
            {faenas.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
        <label className="block text-xs font-medium text-slate-600">
          Mes de la carta Gantt
          <select value={mes} onChange={(e) => setMes(e.target.value)} className={`${inputCls} mt-1 bg-white`}>
            {mesesPrograma(data.servicios, data.desde, data.hoy).map((m) => <option key={m} value={m}>{labelMes(m)}</option>)}
          </select>
        </label>
      </div>
      <VisitasEsmPanel filas={data.visitas.filter((v) => !faena || v.faena === faena)} desde={formatDate(data.desde)} />
      <CamionesEsmPanel filas={data.camiones.filter((c) => !faena || c.faena === faena)} />
      <GanttEsm servicios={visibles} mes={mes} hoy={data.hoy} />
    </div>
  )
}
