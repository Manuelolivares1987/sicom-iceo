import type { VisitasEsm } from '@/lib/services/portal-esm'

/** Cantidad de visitas realizadas por faena y el total. */
export function VisitasEsmPanel({ filas, desde }: { filas: VisitasEsm[]; desde: string }) {
  const total = filas.reduce((n, f) => n + f.visitas, 0)
  return (
    <section aria-labelledby="visitas-esm" className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
      <h2 id="visitas-esm" className="px-4 py-4 text-lg font-bold text-slate-900">Visitas realizadas</h2>
      <dl className="divide-y divide-slate-100 border-t border-slate-100">
        {filas.map((f) => (
          <div key={f.faena} className="flex items-baseline justify-between gap-4 px-4 py-3">
            <dt className="text-base text-slate-800">{f.faena}</dt>
            <dd className="text-2xl font-bold tabular-nums text-slate-900">{f.visitas}</dd>
          </div>
        ))}
        {filas.length !== 1 && (
          <div className="flex items-baseline justify-between gap-4 bg-pillado-green-50 px-4 py-3">
            <dt className="text-base font-bold text-slate-900">Total</dt>
            <dd className="text-3xl font-bold tabular-nums text-pillado-green-800">{total}</dd>
          </div>
        )}
      </dl>
      <p className="border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
        Desde el {desde}. Una visita es un día de trabajo en una faena, aunque ese día se hagan varios servicios.
      </p>
    </section>
  )
}
