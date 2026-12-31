import { ChevronDown } from 'lucide-react'
import { camionesAdicionales, estadoPunto, nombreTrimestre, type EstadoPunto } from '@/lib/portal-esm-programa'
import type { AvanceContratoEsm, DatosProgramaEsm } from '@/lib/services/portal-esm'
import { formatDate } from '@/lib/utils'
import { pct } from './cumplimiento'

const ESTADO: Record<EstadoPunto['clase'], { texto: string; color: string }> = {
  firmado: { texto: 'Realizado y firmado', color: 'bg-pillado-green-700 text-white' },
  realizado: { texto: 'Realizado, falta firma', color: 'bg-pillado-green-100 text-pillado-green-900' },
  planificado: { texto: 'Planificado', color: 'bg-white text-slate-800 ring-1 ring-inset ring-slate-400' },
  pendiente: { texto: 'Pendiente', color: 'bg-pillado-orange-100 text-pillado-orange-900' },
}

function Servicio({ nombre, e }: { nombre: string; e: EstadoPunto }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <dt className="text-sm text-slate-700">{nombre}</dt>
      <dd className={`rounded-full px-2.5 py-1 text-xs font-semibold ${ESTADO[e.clase].color}`}>
        {ESTADO[e.clase].texto}{e.fecha && ` · ${formatDate(e.fecha)}`}
      </dd>
    </div>
  )
}

function Dato({ titulo, valor }: { titulo: string; valor: string }) {
  return <div><dt className="text-sm text-slate-600">{titulo}</dt><dd className="text-base font-semibold text-slate-900">{valor}</dd></div>
}

function FaenaContrato({ a, datos, abierta }: { a: AvanceContratoEsm; datos: DatosProgramaEsm; abierta: boolean }) {
  const puntos = datos.puntos.filter((p) => p.faena === a.faena)
  const lugares = datos.lugares.filter((l) => l.faena === a.faena && l.inicio === a.inicio)
  const adicionales = camionesAdicionales(a)
  return (
    <details open={abierta} className="group overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-base font-bold leading-tight text-slate-900">{a.faena}</span>
          <span className="block text-sm text-slate-600">{nombreTrimestre(a.inicio)}</span>
        </span>
        <span className="text-xl font-bold text-pillado-green-800">{pct(a.pct_realizado)}</span>
        <ChevronDown className="h-5 w-5 shrink-0 text-slate-500 group-open:rotate-180" aria-hidden="true" />
      </summary>
      <dl className="grid grid-cols-2 gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3">
        <Dato titulo={puntos.length ? 'Instalaciones' : 'Lugares con pauta'} valor={String(puntos.length || lugares.length)} />
        <Dato titulo="Camiones por trimestre" valor={a.camiones ? String(a.camiones.comprometidos) : 'No incluye'} />
        <Dato titulo="Frecuencia" valor="Trimestral" />
        {a.vigencia && <Dato titulo="Vigente hasta" valor={formatDate(a.vigencia)} />}
      </dl>
      {a.camiones && (
        <div className="space-y-2 border-t border-slate-200 px-4 py-4">
          <h3 className="text-sm font-bold text-slate-900">Camiones calibrados: {a.patentes.length} de {a.camiones.comprometidos}</h3>
          {a.patentes.length > 0 && (
            <ul aria-label={`Camiones calibrados en ${a.faena}`} className="flex flex-wrap gap-2">
              {a.patentes.map((p) => <li key={p} className="rounded-lg bg-pillado-green-50 px-2.5 py-1.5 text-sm font-semibold text-pillado-green-900">{p}</li>)}
            </ul>
          )}
          <p className="text-sm text-slate-600">{adicionales > 0 ? `${adicionales} por sobre el contrato.` : 'Sin camiones adicionales.'}</p>
        </div>
      )}
      <ul aria-label={`Puntos de ${a.faena}`} className="divide-y divide-slate-100 border-t border-slate-200">
        {puntos.map((p) => (
          <li key={p.instalacion} className="space-y-2 px-4 py-3">
            <h3 className="text-sm font-bold text-slate-900">{p.instalacion}</h3>
            <dl className="space-y-1.5">
              <Servicio nombre="Mantención" e={estadoPunto(datos.servicios, p, 'mantencion', a.inicio, datos.hoy)} />
              <Servicio nombre="Calibración" e={estadoPunto(datos.servicios, p, 'calibracion', a.inicio, datos.hoy)} />
            </dl>
          </li>
        ))}
        {lugares.map((l) => (
          <li key={l.lugar} className="space-y-1 px-4 py-3 text-sm">
            <h3 className="font-bold text-slate-900">{l.lugar}</h3>
            <p className="text-slate-700">
              {l.hechas} de {l.total} {l.total === 1 ? 'actividad' : 'actividades'}{l.reprogramadas > 0 && ` · ${l.reprogramadas} ${l.reprogramadas === 1 ? 'reprogramada' : 'reprogramadas'} por condiciones de la faena`}
            </p>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** Lo que incluye el contrato en cada faena y cómo va cada punto en el trimestre. */
export function ContratoEsm({ datos, filas }: { datos: DatosProgramaEsm; filas: AvanceContratoEsm[] }) {
  return (
    <section aria-labelledby="contrato-esm" className="space-y-3">
      <div>
        <h2 id="contrato-esm" className="text-lg font-bold text-slate-900">Puntos del contrato</h2>
        <p className="text-sm text-slate-600">Qué incluye cada faena y en qué estado va. Toque una faena para ver el detalle.</p>
      </div>
      {filas.map((a, k) => <FaenaContrato key={`${a.faena}-${a.inicio}`} a={a} datos={datos} abierta={k === 0} />)}
    </section>
  )
}
