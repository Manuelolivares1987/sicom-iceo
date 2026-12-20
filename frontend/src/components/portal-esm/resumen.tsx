'use client'

import { labelServicio } from '@/lib/enex-servicio'
import { contarPor, labelDia, labelMes, mesDe, type ConteoEsm, type FiltroEsm } from '@/lib/portal-esm'
import type { DatosPortalEsm } from '@/lib/services/portal-esm'
import { CumplimientoEsmPanel } from './cumplimiento'
import { FilaServicio } from './informes'

function Cifra({ valor, titulo, bajada, onClick }: { valor: number; titulo: string; bajada: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-xl bg-white p-4 text-left shadow-sm ring-1 ring-slate-200 hover:ring-slate-400">
      <span className="block text-2xl font-bold tabular-nums text-slate-900">{valor}</span>{' '}
      <span className="block text-sm font-semibold text-slate-800">{titulo}</span>{' '}
      <span className="block text-xs text-slate-600">{bajada}</span>
    </button>
  )
}

function TablaConteo({ titulo, filas, etiqueta, onFila }: {
  titulo: string; filas: ConteoEsm[]; etiqueta: (clave: string) => string; onFila: (clave: string) => void
}) {
  return (
    <div className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <table className="w-full text-sm">
        <caption className="px-4 py-3 text-left text-sm font-bold text-slate-900">{titulo}</caption>
        <thead className="border-y border-slate-200 bg-slate-50 text-xs text-slate-600">
          <tr>
            <th scope="col" className="px-4 py-2 text-left font-semibold"><span className="sr-only">{titulo}</span></th>
            <th scope="col" className="px-2 py-2 text-right font-semibold">Realizados</th>
            <th scope="col" className="px-2 py-2 text-right font-semibold">Firmados</th>
            <th scope="col" className="px-4 py-2 text-right font-semibold">Falta firma</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {filas.map((f) => (
            <tr key={f.clave}>
              <th scope="row" className="px-4 py-1 text-left font-medium">
                <button type="button" onClick={() => onFila(f.clave)} className="min-h-11 text-left text-blue-800 underline-offset-2 hover:underline">{etiqueta(f.clave)}</button>
              </th>
              <td className="px-2 py-1 text-right">{f.total}</td>
              <td className="px-2 py-1 text-right">{f.firmados}</td>
              <td className="px-4 py-1 text-right">{f.porFirmar}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ResumenEsm({ datos, token, onInformes, onAgenda }: {
  datos: DatosPortalEsm; token: string; onInformes: (filtro: Partial<FiltroEsm>) => void; onAgenda: () => void
}) {
  const { servicios, agenda } = datos
  const porFirmar = servicios.filter((s) => !s.firmado).length
  const proximo = agenda[0]
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Cifra valor={servicios.length} titulo="Realizados" bajada="Todos los servicios" onClick={() => onInformes({})} />
        <Cifra valor={servicios.length - porFirmar} titulo="Firmados" bajada="Cerrados con su firma" onClick={() => onInformes({ estado: 'firmado' })} />
        <Cifra valor={porFirmar} titulo="Falta su firma" bajada="Realizados, por cerrar" onClick={() => onInformes({ estado: 'por_firmar' })} />
        <Cifra valor={agenda.length} titulo="Programados" bajada="Desde hoy en adelante" onClick={onAgenda} />
      </div>

      <CumplimientoEsmPanel filas={datos.cumplimiento ?? []} />

      {proximo && (
        <p className="rounded-xl bg-blue-50 px-4 py-3 text-sm text-blue-950 ring-1 ring-blue-200">
          <b>Próximo servicio:</b> {labelDia(proximo.fecha)} · {labelServicio(proximo.tipo)} en {proximo.instalacion}, {proximo.faena}.
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <TablaConteo titulo="Por faena" filas={contarPor(servicios, (s) => s.faena).sort((a, b) => a.clave.localeCompare(b.clave))}
                     etiqueta={(f) => f} onFila={(faena) => onInformes({ faena })} />
        <TablaConteo titulo="Por mes" filas={contarPor(servicios, (s) => mesDe(s.fecha)).sort((a, b) => b.clave.localeCompare(a.clave))}
                     etiqueta={labelMes} onFila={(mes) => onInformes({ mes })} />
      </div>

      <section className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
        <h2 className="px-4 py-3 text-sm font-bold text-slate-900">Últimos servicios</h2>
        {servicios.length === 0
          ? <p className="px-4 pb-5 text-sm text-slate-600">Todavía no hay servicios realizados.</p>
          : <ul className="divide-y divide-slate-100 border-t border-slate-100">{servicios.slice(0, 5).map((s) => <FilaServicio key={s.id} s={s} token={token} />)}</ul>}
      </section>
    </div>
  )
}
