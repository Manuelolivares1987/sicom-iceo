import { Building2, Droplets, Truck, type LucideIcon } from 'lucide-react'
import { avanceGeneral, camionesAdicionales, nombreTrimestre, type TotalAvance } from '@/lib/portal-esm-programa'
import type { AvanceContratoEsm, AvanceEsm } from '@/lib/services/portal-esm'

export const pct = (n: number) => `${n.toLocaleString('es-CL', { maximumFractionDigits: 1 })} %`
const tope = (n: number) => Math.max(0, Math.min(100, n))

function Barra({ valor, clara }: { valor: number; clara?: boolean }) {
  return (
    <div className={`h-2.5 overflow-hidden rounded-full ${clara ? 'bg-white/20' : 'bg-slate-200'}`} aria-hidden="true">
      <div className={`h-full rounded-full ${clara ? 'bg-pillado-green-400' : 'bg-pillado-green-600'}`} style={{ width: `${tope(valor)}%` }} />
    </div>
  )
}

/** Trimestre actual o anterior; aparece solo cuando hay un anterior que mostrar. */
export function SelectorPeriodo({ avance, anterior, onCambio }: { avance: AvanceContratoEsm[]; anterior: boolean; onCambio: (v: boolean) => void }) {
  if (new Set(avance.map((a) => a.faena)).size === avance.length) return null
  return (
    <div role="group" aria-label="Trimestre" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200 p-1 sm:w-80">
      {([[false, 'Actual'], [true, 'Anterior']] as const).map(([v, texto]) => (
        <button key={texto} type="button" aria-pressed={anterior === v} onClick={() => onCambio(v)}
                className={`min-h-11 rounded-lg text-sm font-semibold ${anterior === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-700'}`}>
          Trimestre {texto.toLowerCase()}
        </button>
      ))}
    </div>
  )
}

function Parte({ titulo, Icono, t, unidad = '' }: { titulo: string; Icono: LucideIcon; t: TotalAvance; unidad?: string }) {
  return (
    <div role="group" aria-label={titulo} className="space-y-2">
      <p className="flex items-center gap-2 text-sm text-slate-200"><Icono className="h-4 w-4" aria-hidden="true" /> {titulo}</p>
      <p className="text-2xl font-bold leading-none">{pct(t.pct)}</p>
      <Barra valor={t.pct} clara />
      <p className="text-sm text-slate-300">{t.hechos} de {t.exigidos}{unidad}</p>
    </div>
  )
}

/** Avance de todo el contrato: combustibles (camiones e instalaciones) y lubricantes. */
export function AvanceGeneralEsm({ filas }: { filas: AvanceContratoEsm[] }) {
  const { camiones, instalaciones, combustibles, lubricantes } = avanceGeneral(filas)
  if (!combustibles && !lubricantes) return null
  return (
    <section aria-labelledby="avance-esm" className="rounded-2xl bg-pillado-ink p-5 text-white shadow-sm sm:p-6">
      <h2 id="avance-esm" className="text-base font-bold">Avance del contrato en el trimestre</h2>
      {combustibles && (
        <div role="group" aria-label="Combustibles" className="mt-4">
          <p className="text-sm text-slate-200">Combustibles</p>
          <p className="mt-1 text-5xl font-bold leading-none tracking-tight">{pct(combustibles.pct)}</p>
          <p className="mt-2 text-sm text-slate-300">{combustibles.hechos} de {combustibles.exigidos} tareas que exige el contrato</p>
          <div className="mt-5 grid grid-cols-2 gap-5">
            {camiones && <Parte titulo="Camiones" Icono={Truck} t={camiones} />}
            {instalaciones && <Parte titulo="Instalaciones" Icono={Building2} t={instalaciones} />}
          </div>
        </div>
      )}
      {lubricantes && (
        <div className="mt-5 border-t border-white/15 pt-5"><Parte titulo="Lubricantes · Lomas Bayas" Icono={Droplets} t={lubricantes} unidad=" actividades de la pauta" /></div>
      )}
    </section>
  )
}

function Linea({ titulo, avance, detalle }: { titulo: string; avance: AvanceEsm; detalle: string }) {
  return (
    <div role="group" aria-label={titulo} className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-slate-800">{titulo}</p>
        <p className="text-lg font-bold tabular-nums text-slate-900">{pct(avance.pct_realizado)}</p>
      </div>
      <Barra valor={avance.pct_realizado} />
      <p className="text-sm text-slate-600">{detalle}</p>
    </div>
  )
}

/** Avance de cada faena en su trimestre: total arriba, camiones e instalaciones abajo. */
export function AvanceFaenasEsm({ filas }: { filas: AvanceContratoEsm[] }) {
  if (filas.length === 0) return null
  return (
    <section aria-labelledby="faenas-esm" className="space-y-3">
      <h2 id="faenas-esm" className="text-lg font-bold text-slate-900">Avance por faena</h2>
      <ul className="grid gap-4 lg:grid-cols-2">
        {filas.map((f) => {
          const adicionales = camionesAdicionales(f)
          const unidad = f.unidad === 'actividades' ? 'actividades de la pauta' : 'tareas'
          return (
            <li key={f.faena} className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold leading-tight text-slate-900">{f.faena}</h3>
                  <p className="mt-1 text-sm text-slate-600">{nombreTrimestre(f.inicio)}</p>
                </div>
                <p className="shrink-0 text-3xl font-bold leading-none tracking-tight text-pillado-green-800">{pct(f.pct_realizado)}</p>
              </div>
              <div className="mt-5 space-y-4 border-t border-slate-100 pt-4">
                {f.camiones && (
                  <Linea titulo="Camiones" avance={f.camiones}
                         detalle={`${f.patentes.length} calibrados · ${f.camiones.comprometidos} por contrato · ${adicionales} ${adicionales === 1 ? 'adicional' : 'adicionales'}`} />
                )}
                {f.instalaciones && <Linea titulo="Instalaciones" avance={f.instalaciones} detalle={`${f.instalaciones.realizados} de ${f.instalaciones.comprometidos} ${unidad}`} />}
              </div>
            </li>
          )
        })}
      </ul>
      <p className="text-sm text-slate-600">
        Combustibles usa la fórmula del contrato: tareas ejecutadas sobre tareas exigidas en el trimestre. Cada mantención y cada calibración es una tarea. Cada camión
        cuenta una vez; los adicionales superan la cantidad del contrato y no suben el avance. Lubricantes: actividades realizadas de la pauta. No cuenta lo reprogramado por condiciones de la faena.
      </p>
    </section>
  )
}
