import type { AvanceEsm, CumplimientoEsm } from '@/lib/services/portal-esm'

const pct = (n: number) => `${n.toLocaleString('es-CL', { maximumFractionDigits: 1 })} %`

function Barra({ titulo, valor, color }: { titulo: string; valor: number; color: string }) {
  return (
    <div>
      <p className="flex items-baseline justify-between text-sm text-slate-700">
        {titulo} <b className="text-lg tabular-nums text-slate-900">{pct(valor)}</b>
      </p>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, valor)}%` }} />
      </div>
    </div>
  )
}

function Grupo({ titulo, avance, unidad }: { titulo: string; avance: AvanceEsm; unidad: string }) {
  return (
    <div role="group" aria-label={titulo} className="space-y-2 rounded-lg bg-white p-3 ring-1 ring-slate-200">
      <p className="text-sm font-semibold text-slate-900">{titulo}</p>
      <Barra titulo="Realizado" valor={avance.pct_realizado} color="bg-blue-700" />
      {avance.pct_firmado != null && <Barra titulo="Firmado por ESM" valor={avance.pct_firmado} color="bg-green-700" />}
      <p className="text-xs text-slate-600">
        {avance.realizados} de {avance.comprometidos} {unidad}
        {avance.firmados != null && ` · ${avance.firmados} con firma`}
      </p>
    </div>
  )
}

/** % de cumplimiento del trimestre vigente de cada faena (MIG787), en instalaciones y camiones (MIG793). */
export function CumplimientoEsmPanel({ filas }: { filas: CumplimientoEsm[] }) {
  if (filas.length === 0) return null
  return (
    <section aria-labelledby="cumplimiento-esm" className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <h2 id="cumplimiento-esm" className="text-sm font-bold text-slate-900">Cumplimiento del trimestre</h2>
      <p className="text-xs text-slate-600">
        Avance a la fecha sobre lo que exige el contrato en todo el trimestre. Instalaciones: mantención y calibración. Camiones: calibración.
      </p>
      <ul className="mt-3 grid gap-3 lg:grid-cols-2">
        {filas.map((f) => {
          const unidad = f.unidad === 'actividades' ? 'actividades de la pauta' : 'servicios'
          return (
            <li key={f.faena} className="space-y-3 rounded-lg bg-slate-50 p-3">
              <p className="text-sm font-semibold text-slate-900">
                {f.faena} <span className="block text-xs font-normal text-slate-600">{f.trimestre}</span>
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {f.instalaciones && <Grupo titulo="Instalaciones" avance={f.instalaciones} unidad={unidad} />}
                {f.camiones && <Grupo titulo="Camiones" avance={f.camiones} unidad="calibraciones" />}
                {!f.instalaciones && !f.camiones && <Grupo titulo="Total" avance={f} unidad={unidad} />}
              </div>
              {f.instalaciones && f.camiones && (
                <p className="text-xs text-slate-600">
                  Total de la faena: <b className="text-slate-900">{pct(f.pct_realizado)}</b> realizado ({f.realizados} de {f.comprometidos})
                  {f.pct_firmado != null && <> · <b className="text-slate-900">{pct(f.pct_firmado)}</b> firmado</>}
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
