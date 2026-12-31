'use client'

import { Fragment, useEffect, useRef } from 'react'
import { labelServicio } from '@/lib/enex-servicio'
import { labelDia, labelMes } from '@/lib/portal-esm'
import { diasDelMes, filasGantt, type MarcaGantt } from '@/lib/portal-esm-programa'
import type { ProgramaEsm } from '@/lib/services/portal-esm'

const ESTADO: Record<MarcaGantt['clase'], { texto: string; color: string }> = {
  firmado: { texto: 'Realizado y firmado', color: 'bg-pillado-green-700 text-white' },
  por_firmar: { texto: 'Realizado, falta firma', color: 'bg-pillado-green-200 text-pillado-green-900 ring-1 ring-inset ring-pillado-green-600' },
  programado: { texto: 'Planificado', color: 'bg-white text-slate-900 ring-2 ring-inset ring-slate-600' },
  por_reprogramar: { texto: 'Por reprogramar', color: 'bg-pillado-orange-100 text-pillado-orange-900 ring-1 ring-inset ring-pillado-orange-600' },
  justificado: { texto: 'Justificado con ESM', color: 'bg-slate-200 text-slate-700' },
  sin_registro: { texto: 'Planificado, sin registro de ejecución', color: 'bg-slate-600 text-white' },
  movido: { texto: 'Fecha planificada; se hizo otro día', color: 'border border-dashed border-slate-500 bg-white text-slate-600' },
}
const LETRA: Record<string, string> = { calibracion: 'C', mantencion: 'M', obra_civil: 'O', ot_emergencia: 'E' }

export function GanttEsm({ servicios, mes, hoy }: { servicios: ProgramaEsm[]; mes: string; hoy: string }) {
  const caja = useRef<HTMLDivElement>(null)
  const dias = diasDelMes(mes)
  const filas = filasGantt(servicios, mes)
  const clases = new Set(filas.flatMap((f) => Array.from(f.dias.values()).flat().map((m) => m.clase)))
  const tipos = new Set(filas.flatMap((f) => Array.from(f.dias.values()).flat().map((m) => m.s.tipo)))

  // En el teléfono abre en el día de hoy, no en el 1.
  useEffect(() => {
    const c = caja.current
    const col = c?.querySelector<HTMLElement>('[data-hoy]')
    if (c) c.scrollLeft = col ? Math.max(0, col.offsetLeft - c.clientWidth / 2) : 0
  }, [mes, filas.length])

  return (
    <section aria-labelledby="gantt-esm" className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="space-y-2 px-4 py-4">
        <h2 id="gantt-esm" className="text-lg font-bold text-slate-900">Carta Gantt · {labelMes(mes)}</h2>
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-700">
          {(Object.keys(ESTADO) as MarcaGantt['clase'][]).filter((c) => clases.has(c)).map((c) => (
            <li key={c} className="flex items-center gap-1.5"><span className={`h-4 w-4 rounded ${ESTADO[c].color}`} aria-hidden="true" /> {ESTADO[c].texto}</li>
          ))}
          {Object.keys(LETRA).filter((t) => tipos.has(t)).map((t) => <li key={t}><b>{LETRA[t]}</b> {labelServicio(t)}</li>)}
        </ul>
      </div>
      {filas.length === 0 ? (
        <p className="border-t border-slate-100 px-4 py-10 text-center text-sm text-slate-600">No hay servicios planificados ni realizados en este mes.</p>
      ) : (
        <div ref={caja} tabIndex={0} role="region" aria-label="Carta Gantt, se desplaza hacia el lado" className="relative overflow-x-auto border-t border-slate-200">
          <table className="border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 z-10 w-[88px] min-w-[88px] border-b border-r border-slate-200 bg-slate-50 px-1.5 py-2 text-left text-[11px] font-semibold text-slate-700 sm:w-60 sm:min-w-60 sm:px-3 sm:text-xs">Instalación</th>
                {dias.map((d) => (
                  <th key={d.fecha} scope="col" data-hoy={d.fecha === hoy || undefined} aria-label={labelDia(d.fecha)}
                      className={`w-[17px] min-w-[17px] border-b sm:w-7 sm:min-w-7 border-slate-200 py-1 text-center text-[11px] font-medium sm:text-xs ${d.fecha === hoy ? 'bg-pillado-orange-500 text-pillado-ink' : d.finde ? 'bg-slate-200 text-slate-600' : 'bg-slate-50 text-slate-700'}`}>
                    <span className="block text-[10px] leading-tight">{d.letra}</span>{d.dia}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filas.map((f, k) => (
                <Fragment key={`${f.faena}|${f.instalacion}`}>
                  {f.faena !== filas[k - 1]?.faena && (
                    <tr>
                      <th scope="colgroup" colSpan={dias.length + 1} className="bg-pillado-ink py-1.5 text-left font-semibold text-white">
                        <span className="sticky left-0 px-3">{f.faena}</span>
                      </th>
                    </tr>
                  )}
                  <tr>
                    <th scope="row" className="sticky left-0 z-10 w-[88px] min-w-[88px] border-b border-r border-slate-200 bg-white px-1.5 py-1.5 text-left text-[11px] leading-tight font-medium text-slate-900 sm:w-60 sm:min-w-60 sm:px-3 sm:text-xs">{f.instalacion}</th>
                    {dias.map((d) => (
                      <td key={d.fecha} className={`border-b border-slate-100 px-px py-0.5 align-middle sm:px-0.5 ${d.fecha === hoy ? 'bg-pillado-orange-50' : d.finde ? 'bg-slate-100' : ''}`}>
                        {(f.dias.get(d.fecha) ?? []).map((m) => {
                          const texto = [labelServicio(m.s.tipo), ESTADO[m.clase].texto,
                            m.clase === 'movido' && m.s.fecha_real && labelDia(m.s.fecha_real)].filter(Boolean).join(' · ')
                          return (
                            <span key={`${m.s.id}-${m.clase}`} title={texto} className={`mb-0.5 flex h-6 w-[15px] items-center sm:w-6 justify-center rounded text-[11px] font-bold last:mb-0 ${ESTADO[m.clase].color}`}>
                              <span aria-hidden="true">{LETRA[m.s.tipo] ?? 'M'}</span><span className="sr-only">{texto}</span>
                            </span>
                          )
                        })}
                      </td>
                    ))}
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-600">Las fechas pueden cambiar por permisos o condiciones de la faena.</p>
    </section>
  )
}
