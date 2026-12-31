'use client'

import { useState } from 'react'
import { inputCls } from '@/components/portal-externo/acceso'
import { labelMes } from '@/lib/portal-esm'
import { mesesPrograma } from '@/lib/portal-esm-programa'
import type { CitaEsm, DatosProgramaEsm } from '@/lib/services/portal-esm'
import { formatDate } from '@/lib/utils'
import { AgendaEsm } from './agenda'
import { GanttEsm } from './gantt'
import { VisitasEsmPanel } from './visitas'

/** Planificación de solo lectura: visitas realizadas, carta Gantt del mes y próximos servicios. */
export function PlanificacionEsm({ data, agenda }: { data: DatosProgramaEsm; agenda: CitaEsm[] }) {
  const [faena, setFaena] = useState('')
  const [mesSel, setMes] = useState<string | null>(null)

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
      <GanttEsm servicios={visibles} mes={mes} hoy={data.hoy} />
      <section aria-labelledby="agenda-esm" className="space-y-3">
        <h2 id="agenda-esm" className="text-lg font-bold text-slate-900">Próximos servicios</h2>
        <AgendaEsm agenda={agenda.filter((a) => !faena || a.faena === faena)} />
      </section>
    </div>
  )
}
