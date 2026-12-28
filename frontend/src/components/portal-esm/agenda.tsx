'use client'

import { labelServicio } from '@/lib/enex-servicio'
import { agendaPorDia, labelDia } from '@/lib/portal-esm'
import type { CitaEsm } from '@/lib/services/portal-esm'

export function AgendaEsm({ agenda }: { agenda: CitaEsm[] }) {
  if (agenda.length === 0) {
    return (
      <p className="rounded-2xl bg-white px-4 py-12 text-center text-sm text-slate-600 ring-1 ring-slate-200">
        Por ahora no hay servicios programados. Aparecen aquí apenas se agendan.
      </p>
    )
  }
  return (
    <div className="space-y-4">
      {agendaPorDia(agenda).map(({ fecha, items }) => (
        <section key={fecha} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
          <h2 className="border-l-4 border-pillado-orange-500 bg-pillado-ink px-4 py-2.5 text-sm font-bold text-white">{labelDia(fecha)}</h2>
          <ul className="divide-y divide-slate-100">
            {items.map((a) => (
              <li key={a.id} className="px-4 py-3">
                <p className="text-sm font-semibold text-slate-900">{a.instalacion}{a.patente && !a.instalacion.includes(a.patente) && ` · ${a.patente}`}</p>
                <p className="text-xs text-slate-600">{labelServicio(a.tipo)} · {a.faena}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="text-xs text-slate-600">Las fechas pueden cambiar por permisos o condiciones de la faena.</p>
    </div>
  )
}
