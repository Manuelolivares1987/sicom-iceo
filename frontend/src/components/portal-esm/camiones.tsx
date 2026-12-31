import type { CamionesEsm } from '@/lib/services/portal-esm'
import { camionesAdicionales, nombreTrimestre } from '@/lib/portal-esm-programa'

/** Camiones calibrados contra los que incluye el contrato, por faena y trimestre. */
export function CamionesEsmPanel({ filas }: { filas: CamionesEsm[] }) {
  if (filas.length === 0) return null
  return (
    <section aria-labelledby="camiones-esm" className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
      <h2 id="camiones-esm" className="px-4 py-4 text-lg font-bold text-slate-900">Camiones calibrados y contrato</h2>
      <ul className="divide-y divide-slate-200 border-t border-slate-200">
        {filas.map((f) => {
          const adicionales = camionesAdicionales(f)
          const cifras = [
            { nombre: 'Calibrados', valor: f.calibrados, color: 'text-slate-900' },
            { nombre: 'Contrato', valor: f.contrato, color: 'text-slate-900' },
            { nombre: 'Adicionales', valor: adicionales, color: adicionales > 0 ? 'text-orange-700' : 'text-slate-500' },
          ]
          return (
            <li key={`${f.faena}-${f.trimestre}`} className="px-4 py-3">
              <p className="text-base font-semibold text-slate-900">{f.faena}</p>
              <p className="text-sm text-slate-600">{nombreTrimestre(f.trimestre)}</p>
              <dl className="mt-2 grid grid-cols-3 gap-2">
                {cifras.map((c) => (
                  <div key={c.nombre} className="flex flex-col-reverse">
                    <dt className="text-sm text-slate-600">{c.nombre}</dt>
                    <dd className={`text-2xl font-bold tabular-nums ${c.color}`}>{c.valor}</dd>
                  </div>
                ))}
              </dl>
            </li>
          )
        })}
      </ul>
      <p className="border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
        Cada camión cuenta una vez por trimestre. Adicionales son los calibrados por sobre la cantidad que incluye el contrato.
      </p>
    </section>
  )
}
