'use client'

import { labelServicio } from '@/lib/enex-servicio'
import { labelDia, labelMes, mesDe } from '@/lib/portal-esm'
import { resumirSubidas, subidas, type EstadoSubida, type SubidaEsm } from '@/lib/portal-esm-programa'
import type { ProgramaEsm } from '@/lib/services/portal-esm'

const ESTADO: Record<EstadoSubida, { texto: string; color: string }> = {
  en_fecha: { texto: 'Ejecutada en su fecha', color: 'bg-pillado-green-100 text-pillado-green-900' },
  otro_dia: { texto: 'Se hizo otro día', color: 'bg-sky-100 text-sky-900' },
  por_reprogramar: { texto: 'Por reprogramar', color: 'bg-pillado-orange-100 text-pillado-orange-900' },
  sin_registro: { texto: 'Sin registro', color: 'bg-slate-200 text-slate-900' },
  por_venir: { texto: 'Por venir', color: 'bg-white text-slate-700 ring-1 ring-inset ring-slate-400' },
  fuera_de_plan: { texto: 'Ejecutada en un día no programado', color: 'bg-pillado-green-100 text-pillado-green-900' },
}

function Detalle({ s }: { s: SubidaEsm }) {
  return (
    <li className="px-4 py-3">
      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
        {labelDia(s.fecha)} · {s.faena}
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ESTADO[s.estado].color}`}>{ESTADO[s.estado].texto}</span>
      </p>
      <ul className="mt-1 text-xs text-slate-600">
        {s.servicios.map((x) => (
          <li key={x.id}>
            {labelServicio(x.tipo)} · {x.instalacion}
            {x.fecha_real ? ` · ${x.numero ?? 'Realizado'}${x.fecha_real !== s.fecha ? `, hecho el ${labelDia(x.fecha_real).toLowerCase()}` : ''}`
              : x.estado === 'por_reprogramar' ? ' · por reprogramar'
              : x.estado === 'justificado' ? ' · justificado con ESM'
              : s.estado === 'por_venir' ? '' : ' · sin registro'}
          </li>
        ))}
      </ul>
    </li>
  )
}

/** Subidas (días en faena) planificadas contra las que tienen informe o firma. */
export function SubidasEsm({ servicios, hoy, desde }: { servicios: ProgramaEsm[]; hoy: string; desde: string }) {
  const lista = subidas(servicios, hoy)
  const faenas = Array.from(new Set(lista.map((s) => s.faena))).sort()
  const filas = faenas.map((f) => resumirSubidas(lista.filter((s) => s.faena === f), f))
  const total = resumirSubidas(lista, 'Total')
  const meses = Array.from(new Set(lista.map((s) => mesDe(s.fecha)))).sort().reverse()
  const columnas: [keyof typeof total, string][] = [
    ['planificadas', 'Planificadas a la fecha'], ['enFecha', 'Ejecutadas en su fecha'], ['otroDia', 'Hechas otro día'], ['porReprogramar', 'Por reprogramar'],
    ['sinRegistro', 'Sin registro'], ['fueraDePlan', 'En días no programados'], ['ejecutadas', 'Total días ejecutados'], ['porVenir', 'Por venir'],
  ]
  return (
    <section aria-labelledby="subidas-esm" className="space-y-4">
      <div>
        <h2 id="subidas-esm" className="text-lg font-bold text-slate-900">Subidas planificadas y ejecutadas</h2>
        <p className="text-sm text-slate-600">Una subida es un día de trabajo en una faena, con uno o más servicios. Desde el {desde}.</p>
      </div>
      <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
        <dl className="grid grid-cols-3 divide-x divide-slate-100 text-center">
          {([['Planificadas a la fecha', total.planificadas, ''], ['Ejecutadas', total.enFecha + total.otroDia, total.otroDia > 0 ? `${total.otroDia} en otro día` : ''],
            ['Sin registro', total.sinRegistro, total.porReprogramar > 0 ? `y ${total.porReprogramar} por reprogramar` : '']] as const).map(([t, v, nota]) => (
            <div key={t} className="flex flex-col-reverse justify-end px-2 py-4">
              <dt className="mt-1 text-xs font-semibold text-slate-700">{t}{nota && <span className="block font-normal text-slate-600">{nota}</span>}</dt>
              <dd className="text-3xl font-bold leading-none text-slate-900">{v}</dd>
            </div>
          ))}
        </dl>
        <div tabIndex={0} role="region" aria-label="Subidas por faena, se desplaza hacia el lado" className="overflow-x-auto border-t border-slate-200">
          <table className="w-full min-w-[46rem] text-sm">
            <caption className="sr-only">Subidas por faena</caption>
            <thead className="bg-slate-50 text-xs text-slate-600">
              <tr>
                <th scope="col" className="sticky left-0 bg-slate-50 px-4 py-2 text-left font-semibold">Faena</th>
                {columnas.map(([k, t]) => <th key={k} scope="col" className="px-2 py-2 text-right align-bottom font-semibold">{t}</th>)}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {(filas.length > 1 ? [...filas, total] : filas).map((f) => (
                <tr key={f.faena} className={f === total ? 'bg-slate-50 font-bold' : ''}>
                  <th scope="row" className={`sticky left-0 border-t border-slate-100 px-4 py-2.5 text-left ${f === total ? 'bg-slate-50 font-bold' : 'bg-white font-medium'}`}>{f.faena}</th>
                  {columnas.map(([k]) => <td key={k} className="border-t border-slate-100 px-2 py-2.5 text-right">{f[k]}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-1 border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          <p><b>Planificadas:</b> días con servicios en el programa de Pillado, según su fecha vigente. Si un servicio se reprogramó, cuenta en la fecha nueva.</p>
          <p><b>Ejecutadas:</b> días con al menos un servicio con informe o con su firma. Total días ejecutados = en su fecha + en días no programados; esto último incluye los días en que se recuperó algo pendiente.</p>
          <p><b>Sin registro:</b> la fecha pasó y no hay informe ni firma. No significa por sí solo que no se haya subido.</p>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-bold text-slate-900">Detalle por mes</h3>
        {meses.map((m) => {
          const delMes = lista.filter((s) => mesDe(s.fecha) === m)
          return (
            <details key={m} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
              <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold text-slate-900">
                {labelMes(m)} <span className="font-normal text-slate-600">· {delMes.length} {delMes.length === 1 ? 'día' : 'días'}</span>
              </summary>
              <ul className="divide-y divide-slate-100 border-t border-slate-100">{delMes.map((s) => <Detalle key={`${s.faena}|${s.fecha}`} s={s} />)}</ul>
            </details>
          )
        })}
      </div>
    </section>
  )
}
