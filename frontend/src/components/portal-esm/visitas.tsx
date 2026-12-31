import type { VisitasEsm } from '@/lib/services/portal-esm'

const suma = (valores: number[]) => valores.reduce((n, v) => n + v, 0)

/** Visitas realizadas y camiones que pide el contrato, por faena y en total. */
export function VisitasEsmPanel({ filas, desde }: { filas: VisitasEsm[]; desde: string }) {
  const celda = 'px-2 py-3 text-right font-bold tabular-nums'
  return (
    <section aria-labelledby="visitas-esm" className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
      <h2 id="visitas-esm" className="px-4 py-4 text-lg font-bold text-slate-900">Visitas realizadas</h2>
      <table className="w-full border-t border-slate-100">
        <thead className="bg-slate-50 text-sm text-slate-600">
          <tr>
            <th scope="col" className="px-4 py-2 text-left font-medium">Faena</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">Visitas</th>
            <th scope="col" className="w-28 py-2 pl-2 pr-4 text-right font-medium">Camiones del contrato</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {filas.map((f) => (
            <tr key={f.faena}>
              <th scope="row" className="px-4 py-3 text-left text-base font-normal text-slate-800">{f.faena}</th>
              <td className={`${celda} text-2xl text-slate-900`}>{f.visitas}</td>
              <td className={`${celda} pr-4 text-lg text-slate-700`}>
                {f.camiones ?? <span className="text-sm font-normal text-slate-600">No aplica</span>}
              </td>
            </tr>
          ))}
        </tbody>
        {filas.length !== 1 && (
          <tfoot className="bg-pillado-green-50">
            <tr>
              <th scope="row" className="px-4 py-3 text-left text-base font-bold text-slate-900">Total</th>
              <td className={`${celda} text-3xl text-pillado-green-800`}>{suma(filas.map((f) => f.visitas))}</td>
              <td className={`${celda} pr-4 text-xl text-slate-900`}>{suma(filas.map((f) => f.camiones ?? 0))}</td>
            </tr>
          </tfoot>
        )}
      </table>
      <div className="space-y-1 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
        <p>Visitas desde el {desde}. Una visita es un día de trabajo en una faena, aunque ese día se hagan varios servicios.</p>
        <p>Camiones: los que el contrato incluye en el servicio de calibración.</p>
      </div>
    </section>
  )
}
