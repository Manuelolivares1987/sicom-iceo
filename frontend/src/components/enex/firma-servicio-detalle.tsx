'use client'

// Lo que ve quien firma un servicio ENEX: datos, trabajo realizado, fotos del
// antes y después y requerimientos. Lo usan el link de un servicio (MIG276) y
// el link de firma del día (MIG740), para que muestren exactamente lo mismo.

import { Camera, ClipboardList, MessageSquareWarning } from 'lucide-react'
import type { EnexFirmaDatos } from '@/lib/services/enex'
import { labelServicio } from '@/lib/enex-servicio'

export const RESULTADO: Record<string, { txt: string; cls: string }> = {
  ok: { txt: 'Conforme', cls: 'bg-green-100 text-green-700' },
  no_ok: { txt: 'No conforme', cls: 'bg-red-100 text-red-700' },
  na: { txt: 'No aplica', cls: 'bg-gray-100 text-gray-500' },
  si: { txt: 'Sí', cls: 'bg-green-100 text-green-700' },
  no: { txt: 'No', cls: 'bg-red-100 text-red-700' },
}

export function fechaCL(iso?: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}-${m}-${y}`
}

export function ServicioFirmaDetalle({ d }: { d: EnexFirmaDatos }) {
  const esTecnico = d.tipo === 'tecnico'
  const acts = d.actividades ?? []
  const conFotos = acts.filter((a) => (a.fotos_antes?.length ?? 0) + (a.fotos_despues?.length ?? 0) > 0)
  const noOk = acts.filter((a) => a.resultado === 'no_ok' || a.resultado === 'no')
  const ds = d.datos_servicio ?? {}
  const reqs = d.requerimientos ?? []
  return (
    <>
      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <p className={`text-[11px] font-semibold uppercase tracking-wide ${
          esTecnico ? 'text-emerald-700' : 'text-blue-700'}`}>
          {esTecnico ? 'Firma del técnico ejecutor — Pillado' : 'Recepción conforme — ENEX / ESM'}
        </p>
        <h1 className="mt-0.5 text-lg font-bold leading-tight text-gray-900">{d.instalacion}</h1>
        <p className="text-sm text-gray-500">
          {d.faena} · {labelServicio(d.tipo_servicio)} · {fechaCL(d.fecha)}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-gray-600">
          {ds['DS.HORA_INI'] && <div><span className="text-gray-400">Hora inicio:</span> <b>{ds['DS.HORA_INI']}</b></div>}
          {ds['DS.HORA_FIN'] && <div><span className="text-gray-400">Hora término:</span> <b>{ds['DS.HORA_FIN']}</b></div>}
          {d.tecnico && <div className="col-span-2"><span className="text-gray-400">Técnico:</span> <b>{d.tecnico}</b></div>}
          {ds['DS.RUT_TEC'] && <div className="col-span-2"><span className="text-gray-400">Ejecutores:</span> {ds['DS.RUT_TEC']}</div>}
          {ds['DS.MOTIVO'] && <div className="col-span-2"><span className="text-gray-400">Motivo:</span> {ds['DS.MOTIVO']}</div>}
        </div>
      </div>

      {/* Lo que se hizo */}
      <div className="mt-3 rounded-xl border border-gray-200 bg-white p-4">
        <h2 className="flex items-center gap-1.5 text-sm font-bold text-gray-800">
          <ClipboardList className="h-4 w-4 text-blue-700" /> Trabajo realizado ({acts.length})
        </h2>
        <ul className="mt-2 space-y-1.5">
          {acts.map((a, i) => {
            const r = a.resultado ? RESULTADO[a.resultado] : null
            const na = a.fotos_antes?.length ?? 0, nd = a.fotos_despues?.length ?? 0
            return (
              <li key={i} className="flex items-start gap-2 border-b border-gray-100 pb-1.5 text-xs">
                <span className="font-mono text-[10px] text-gray-400">{a.codigo}</span>
                <span className="flex-1 text-gray-700">
                  {a.descripcion}
                  {a.observacion && <span className="block text-[11px] italic text-gray-500">{a.observacion}</span>}
                  {na + nd > 0 && (
                    <span className="mt-0.5 flex items-center gap-1 text-[10px] text-gray-400">
                      <Camera className="h-3 w-3" /> {na} antes · {nd} después
                    </span>
                  )}
                </span>
                {r && <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${r.cls}`}>{r.txt}</span>}
              </li>
            )
          })}
        </ul>
        {noOk.length > 0 && (
          <p className="mt-2 rounded bg-red-50 p-2 text-[11px] text-red-800">
            <b>{noOk.length} hallazgo(s) no conforme(s):</b>{' '}
            {noOk.map((a) => a.descripcion).join(' · ')}
          </p>
        )}
        {d.observacion && (
          <p className="mt-2 text-[11px] text-gray-600"><span className="text-gray-400">Observación:</span> {d.observacion}</p>
        )}
      </div>

      {/* Evidencia */}
      {conFotos.length > 0 && (
        <div className="mt-3 rounded-xl border border-gray-200 bg-white p-4">
          <h2 className="text-sm font-bold text-gray-800">Evidencia — antes y después</h2>
          {conFotos.map((a, i) => (
            <div key={i} className="mt-3">
              <p className="text-[11px] font-semibold text-gray-700">{a.codigo} · {a.descripcion}</p>
              <div className="mt-1 grid grid-cols-2 gap-2">
                {([['Antes', a.fotos_antes ?? []], ['Después', a.fotos_despues ?? []]] as const).map(([tag, fotos]) => (
                  <div key={tag}>
                    <p className={`rounded px-1.5 py-0.5 text-center text-[10px] font-bold ${
                      tag === 'Antes' ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800'}`}>
                      {tag} ({fotos.length})
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {fotos.length === 0
                        ? <span className="py-2 text-[10px] italic text-gray-400">sin fotos</span>
                        : fotos.map((u, k) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={k} src={u} alt={`${tag} ${k + 1}`}
                               onClick={() => window.open(u, '_blank')}
                               className="h-16 w-16 cursor-zoom-in rounded border object-cover" />
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {(d.evidencia_urls?.length ?? 0) > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-gray-700">Registro complementario</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {(d.evidencia_urls ?? []).map((u, k) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={k} src={u} alt={`evidencia ${k + 1}`} onClick={() => window.open(u, '_blank')}
                       className="h-16 w-16 cursor-zoom-in rounded border object-cover" />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* [MIG287] Lo que hay que resolver y no se hace en terreno. Va pegado a la
          firma a propósito: es parte de lo que el mandante está recibiendo. */}
      {reqs.length > 0 && (
        <div className="mt-3 rounded-xl border-2 border-amber-300 bg-amber-50/60 p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-amber-900">
            <MessageSquareWarning className="h-4 w-4" /> Comentarios y requerimientos ({reqs.length})
          </h2>
          <p className="mt-0.5 text-[11px] text-amber-800">
            Detectado durante el servicio y fuera del alcance de esta visita.
          </p>
          <ul className="mt-2 space-y-2">
            {reqs.map((r, i) => (
              <li key={r.id ?? i} className="rounded-lg border border-amber-200 bg-white p-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    r.tipo === 'requerimiento'
                      ? r.prioridad === 'alta' ? 'bg-red-100 text-red-800'
                        : r.prioridad === 'media' ? 'bg-amber-100 text-amber-800'
                        : 'bg-gray-100 text-gray-600'
                      : 'bg-gray-100 text-gray-600'}`}>
                    {r.tipo === 'requerimiento' ? `Requerimiento · ${r.prioridad}` : 'Comentario'}
                  </span>
                  {r.item_codigo && (
                    <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] text-gray-500">
                      Ítem {r.item_codigo}
                    </span>
                  )}
                  {r.plazo && (
                    <span className="text-[10px] font-semibold text-red-700">
                      antes del {fechaCL(r.plazo)}
                    </span>
                  )}
                </div>
                {r.titulo && <p className="mt-1 text-sm font-semibold text-gray-800">{r.titulo}</p>}
                <p className="mt-0.5 whitespace-pre-wrap text-xs text-gray-700">{r.descripcion}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

    </>
  )
}
