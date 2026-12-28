'use client'

import { useId, useState } from 'react'
import { Download, FileArchive, FileText, Search } from 'lucide-react'
import { inputCls } from '@/components/portal-externo/acceso'
import { labelServicio } from '@/lib/enex-servicio'
import { filtrarServicios, FILTRO_VACIO, labelMes, mesDe, type FiltroEsm } from '@/lib/portal-esm'
import { registrarDescargaEsm, type ServicioEsm } from '@/lib/services/portal-esm'
import { urlDescarga } from '@/lib/services/portal-flota'
import { formatDate } from '@/lib/utils'

const unicos = (xs: string[]) => Array.from(new Set(xs))
const nombrePdf = (s: ServicioEsm) =>
  [s.numero, s.fecha, s.instalacion, labelServicio(s.tipo)].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, '-') + '.pdf'

export function FilaServicio({ s, token }: { s: ServicioEsm; token: string }) {
  const detalle = [s.numero, s.instalacion, s.fecha].filter(Boolean).join(' · ')
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-60">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
          {s.instalacion}
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${s.firmado ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'}`}>
            {s.firmado ? 'Firmado' : 'Falta su firma'}
          </span>
        </p>
        <p className="mt-0.5 text-xs text-slate-600">
          {[s.numero, labelServicio(s.tipo), s.faena, formatDate(s.fecha)].filter(Boolean).join(' · ')}
        </p>
        {(s.tecnico || s.firmado_por) && (
          <p className="text-xs text-slate-600">
            {[s.tecnico && `Realizado por ${s.tecnico}`, s.firmado_por && `Firmado por ${s.firmado_por}`].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
      {s.informe_url ? (
        <div className="flex gap-2">
          <a href={s.informe_url} target="_blank" rel="noreferrer" onClick={() => void registrarDescargaEsm(token, `Abrió ${detalle}`)}
             aria-label={`Ver informe de ${s.instalacion}, ${formatDate(s.fecha)}`}
             className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-pillado-green-solid px-3 text-xs font-semibold text-white hover:bg-pillado-green-solid-hover">
            <FileText className="h-4 w-4" aria-hidden="true" /> Ver
          </a>
          <a href={urlDescarga(s.informe_url, nombrePdf(s))} onClick={() => void registrarDescargaEsm(token, `Descargó ${detalle}`)}
             aria-label={`Descargar informe de ${s.instalacion}, ${formatDate(s.fecha)}`}
             className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <Download className="h-4 w-4" aria-hidden="true" /> Descargar
          </a>
        </div>
      ) : <span className="text-xs text-slate-600">Informe en preparación</span>}
    </li>
  )
}

/** ZIP de lo filtrado, una carpeta por faena y un índice para Excel. */
function BotonZip({ filas, nombre, token }: { filas: ServicioEsm[]; nombre: string; token: string }) {
  const [texto, setTexto] = useState<string | null>(null)
  const [bajando, setBajando] = useState(false)

  const bajar = async () => {
    setBajando(true); setTexto('Preparando…')
    try {
      const { descargarInformesZip } = await import('@/lib/enex/descargar-informes-zip')
      const r = await descargarInformesZip(
        filas.map((s) => ({
          numero_servicio: s.numero, fecha_ejecucion: s.fecha, faena: s.faena, instalacion: s.instalacion, patente: s.patente,
          tipo_servicio: s.tipo as 'calibracion', ot_numero: null, ejecutor: s.tecnico, cumplida: s.firmado,
          firma_tecnico_lista: true, informe_pdf_url: s.informe_url,
        })),
        nombre,
        (n, total) => setTexto(`Bajando ${n} de ${total}…`),
        (f) => (f.cumplida ? 'Firmado' : 'Falta su firma'),
      )
      setTexto(r.fallidos.length ? `No se pudieron bajar ${r.fallidos.length}: ${r.fallidos.join(', ')}` : `Listo: ${r.incluidos} ${r.incluidos === 1 ? 'informe' : 'informes'}.`)
      void registrarDescargaEsm(token, `ZIP con ${r.incluidos} informes`)
    } catch {
      setTexto('No se pudo armar el ZIP. Revise su conexión e intente de nuevo.')
    } finally { setBajando(false) }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      <span role="status" className="text-xs text-slate-600">{texto}</span>
      <button type="button" onClick={() => void bajar()} disabled={bajando || filas.length === 0}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
        <FileArchive className="h-4 w-4" aria-hidden="true" /> Descargar {filas.length} en ZIP
      </button>
    </div>
  )
}

export function InformesEsm({ servicios, token, filtro, onFiltro }: {
  servicios: ServicioEsm[]; token: string; filtro: FiltroEsm; onFiltro: (f: FiltroEsm) => void
}) {
  const uid = useId()
  const filas = filtrarServicios(servicios, filtro)
  const poner = (cambio: Partial<FiltroEsm>) => onFiltro({ ...filtro, ...cambio })

  const selector = (clave: 'faena' | 'mes' | 'tipo' | 'estado', etiqueta: string, opciones: [string, string][]) => (
    <div>
      <label htmlFor={`${uid}-${clave}`} className="mb-1 block text-xs font-medium text-slate-600">{etiqueta}</label>
      <select id={`${uid}-${clave}`} value={filtro[clave]} onChange={(e) => poner({ [clave]: e.target.value })} className={`${inputCls} bg-white`}>
        <option value="">{clave === 'faena' || clave === 'estado' ? 'Todas' : 'Todos'}</option>
        {opciones.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </div>
  )

  return (
    <section aria-label="Informes" className="space-y-4">
      <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:grid-cols-2 lg:grid-cols-4">
        {selector('faena', 'Faena', unicos(servicios.map((s) => s.faena)).sort().map((f) => [f, f]))}
        {selector('mes', 'Mes', unicos(servicios.map((s) => mesDe(s.fecha))).sort().reverse().map((m) => [m, labelMes(m)]))}
        {selector('tipo', 'Servicio', unicos(servicios.map((s) => s.tipo)).map((t) => [t, labelServicio(t)]))}
        {selector('estado', 'Firma', [['firmado', 'Firmados'], ['por_firmar', 'Falta su firma']])}
        <div className="relative sm:col-span-2 lg:col-span-4">
          <label htmlFor={`${uid}-texto`} className="sr-only">Buscar</label>
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" aria-hidden="true" />
          <input id={`${uid}-texto`} type="search" value={filtro.texto} onChange={(e) => poner({ texto: e.target.value })}
                 placeholder="Número, instalación, patente o persona" className={`${inputCls} pl-9`} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-700"><b>{filas.length}</b> {filas.length === 1 ? 'servicio' : 'servicios'}</p>
        <BotonZip filas={filas.filter((s) => s.informe_url)} token={token}
                  nombre={['Informes ESM', filtro.mes, filtro.faena].filter(Boolean).join(' ')} />
      </div>

      {filas.length === 0 ? (
        <div className="rounded-2xl bg-white px-4 py-10 text-center text-sm text-slate-600 ring-1 ring-slate-200">
          <p>Ningún servicio coincide con esos filtros.</p>
          <button type="button" onClick={() => onFiltro(FILTRO_VACIO)} className="mt-2 min-h-11 px-3 text-sm font-semibold text-pillado-green-700 underline">Quitar filtros</button>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
          {filas.map((s) => <FilaServicio key={s.id} s={s} token={token} />)}
        </ul>
      )}
    </section>
  )
}
