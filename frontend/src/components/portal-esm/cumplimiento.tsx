import { Building2, Truck, type LucideIcon } from 'lucide-react'
import type { AvanceEsm, CumplimientoEsm } from '@/lib/services/portal-esm'

const pct = (n: number) => `${n.toLocaleString('es-CL', { maximumFractionDigits: 1 })} %`
const tope = (n: number) => Math.max(0, Math.min(100, n))

/** Barra única: lo firmado es parte de lo realizado, así que va dentro y no en otra barra. */
function Medidor({ avance }: { avance: AvanceEsm }) {
  const firmado = tope(avance.pct_firmado ?? 0)
  // Sin firma por actividad (Lubricantes) todo lo realizado va en un solo tono.
  const conFirma = avance.pct_firmado != null
  const resto = tope(avance.pct_realizado) - (conFirma ? firmado : 0)
  return (
    <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
      {conFirma && firmado > 0 && <div className="h-full bg-pillado-green-700" style={{ width: `${firmado}%` }} />}
      {resto > 0 && <div className={`h-full ${conFirma ? 'bg-pillado-green-300' : 'bg-pillado-green-500'}`} style={{ width: `${resto}%` }} />}
    </div>
  )
}

function Grupo({ titulo, Icono, avance, unidad }: { titulo: string; Icono?: LucideIcon; avance: AvanceEsm; unidad: string }) {
  return (
    <div role="group" aria-label={titulo} className="space-y-2.5">
      <div className="flex items-end justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          {Icono && (
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-pillado-green-50 text-pillado-green-700">
              <Icono className="h-5 w-5" aria-hidden="true" />
            </span>
          )}
          {titulo}
        </p>
        <p className="text-3xl font-bold leading-none tracking-tight text-slate-900">{pct(avance.pct_realizado)}</p>
      </div>
      <Medidor avance={avance} />
      <p className="text-xs text-slate-600">
        <b className="text-slate-900">{avance.realizados} de {avance.comprometidos}</b> {unidad}
        {avance.pct_firmado != null && <> · <b className="text-slate-900">{avance.firmados}</b> con su firma ({pct(avance.pct_firmado)})</>}
      </p>
    </div>
  )
}

function Leyenda({ color, texto }: { color: string; texto: string }) {
  return <li className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${color}`} aria-hidden="true" /> {texto}</li>
}

/** % de cumplimiento del trimestre vigente de cada faena (MIG787), en instalaciones y camiones (MIG793). */
export function CumplimientoEsmPanel({ filas }: { filas: CumplimientoEsm[] }) {
  if (filas.length === 0) return null
  return (
    <section aria-labelledby="cumplimiento-esm" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 id="cumplimiento-esm" className="text-lg font-bold text-slate-900">Cumplimiento del trimestre</h2>
          <p className="text-sm text-slate-600">Avance a la fecha sobre lo que exige el contrato en todo el trimestre.</p>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
          <Leyenda color="bg-pillado-green-700" texto="Realizado y firmado" />
          <Leyenda color="bg-pillado-green-300" texto="Realizado, falta firma" />
          {filas.some((f) => f.pct_firmado == null) && <Leyenda color="bg-pillado-green-500" texto="Realizado (Lubricantes, por actividad)" />}
          <Leyenda color="bg-slate-300" texto="Por realizar" />
        </ul>
      </div>
      <ul className="grid gap-4 lg:grid-cols-2">
        {filas.map((f) => {
          const unidad = f.unidad === 'actividades' ? 'actividades de la pauta' : 'servicios'
          return (
            <li key={f.faena} className="flex flex-col overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <h3 className="text-base font-bold leading-tight text-slate-900">{f.faena}</h3>
                <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">{f.trimestre}</span>
              </div>
              <div className="flex-1 space-y-6 px-5 py-5">
                {f.instalaciones && <Grupo titulo="Instalaciones" Icono={Building2} avance={f.instalaciones} unidad={unidad} />}
                {f.camiones && <Grupo titulo="Camiones" Icono={Truck} avance={f.camiones} unidad="calibraciones" />}
                {!f.instalaciones && !f.camiones && <Grupo titulo="Total" avance={f} unidad={unidad} />}
                {f.instalaciones && !f.camiones && <p className="text-xs text-slate-600">El contrato de esta faena no incluye camiones.</p>}
              </div>
              {f.instalaciones && f.camiones && (
                <p className="border-t border-slate-100 bg-slate-50 px-5 py-3 text-xs text-slate-600">
                  Total de la faena: <b className="text-slate-900">{pct(f.pct_realizado)}</b> realizado ({f.realizados} de {f.comprometidos})
                  {f.pct_firmado != null && <> · <b className="text-slate-900">{pct(f.pct_firmado)}</b> firmado</>}
                </p>
              )}
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-slate-600">
        Instalaciones: mantención y calibración. Camiones: calibración. No cuenta lo reprogramado por condiciones de la faena.
      </p>
    </section>
  )
}
