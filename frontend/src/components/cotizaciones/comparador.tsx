'use client'

// Comparador lado a lado de las cotizaciones elegidas: condiciones comerciales
// (precio llevado a pesos con el dólar/UF que indique el usuario) y ficha
// técnica. Marca el menor valor y la diferencia de cada una contra él.
import { useMemo, useState } from 'react'
import { Download, ExternalLink, FileText, Trophy, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { clavesFicha, enPesos, estaVencida, etiquetaFicha } from '@/lib/cotizaciones/clasificar'
import { fmtFecha, fmtMonto, type CotizArchivo, type CotizOferta } from './tipos'

const leer = (k: string, d: number) => {
  try { const v = Number(localStorage.getItem(k)); return v > 0 ? v : d } catch { return d }
}
const guardar = (k: string, v: number) => { try { localStorage.setItem(k, String(v)) } catch { /* sin almacenamiento */ } }

type Props = {
  ofertas: CotizOferta[]
  archivos: Map<string, CotizArchivo>
  onQuitar: (id: string) => void
  onCerrar: () => void
  onVerArchivo: (a: CotizArchivo) => void
}

export function Comparador({ ofertas, archivos, onQuitar, onCerrar, onVerArchivo }: Props) {
  const [dolar, setDolar] = useState(() => leer('cotiz-dolar', 950))
  const [uf, setUf] = useState(() => leer('cotiz-uf', 39500))
  const [soloDiferencias, setSoloDiferencias] = useState(false)

  const pesos = useMemo(() => ofertas.map((o) => enPesos(o.valor_unitario, o.moneda, dolar, uf)), [ofertas, dolar, uf])
  const conPrecio = pesos.filter((p): p is number => p != null && p > 0)
  const menor = conPrecio.length ? Math.min(...conPrecio) : null
  const claves = clavesFicha(ofertas.map((o) => o.ficha))
  const distintas = (k: string) => new Set(ofertas.map((o) => (o.ficha?.[k] ?? '').trim().toLowerCase())).size > 1
  const filasTecnicas = soloDiferencias ? claves.filter(distintas) : claves
  const hayUsd = ofertas.some((o) => o.moneda === 'USD')
  const hayUf = ofertas.some((o) => o.moneda === 'UF')

  const filasComerciales: { etiqueta: string; valor: (o: CotizOferta, i: number) => React.ReactNode; texto: (o: CotizOferta, i: number) => string }[] = [
    { etiqueta: 'Proveedor', valor: (o) => o.proveedor, texto: (o) => o.proveedor },
    { etiqueta: 'Configuración', valor: (o) => o.configuracion ?? '—', texto: (o) => o.configuracion ?? '' },
    { etiqueta: 'N° cotización', valor: (o) => o.numero ?? '—', texto: (o) => o.numero ?? '' },
    { etiqueta: 'Fecha', valor: (o) => fmtFecha(o.fecha, o.fecha_texto), texto: (o) => fmtFecha(o.fecha, o.fecha_texto) },
    {
      etiqueta: 'Válida hasta',
      valor: (o) => {
        const v = estaVencida(o.valida_hasta)
        return <span className={v ? 'text-red-700' : ''}>{o.valida_hasta ?? '—'}{v && !/vencid/i.test(o.valida_hasta ?? '') ? ' · vencida' : ''}</span>
      },
      texto: (o) => o.valida_hasta ?? '',
    },
    { etiqueta: 'Valor neto unitario', valor: (o) => <b>{fmtMonto(o.valor_unitario, o.moneda)}</b>, texto: (o) => fmtMonto(o.valor_unitario, o.moneda) },
    {
      etiqueta: 'En pesos (aprox.)',
      valor: (_o, i) => {
        const p = pesos[i]
        if (p == null) return '—'
        const dif = menor && p > menor ? ((p - menor) / menor) * 100 : 0
        return (
          <span className="inline-flex flex-wrap items-center gap-1">
            <b>{fmtMonto(p, 'CLP')}</b>
            {menor != null && p === menor && conPrecio.length > 1 && (
              <span className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1.5 text-[11px] font-semibold text-emerald-800"><Trophy className="h-3 w-3" aria-hidden="true" /> Menor</span>
            )}
            {dif > 0 && <span className="rounded bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800">+{dif.toLocaleString('es-CL', { maximumFractionDigits: 1 })}%</span>}
          </span>
        )
      },
      texto: (_o, i) => (pesos[i] == null ? '' : String(Math.round(pesos[i] as number))),
    },
    { etiqueta: 'Cantidad cotizada', valor: (o) => o.cantidad ?? '—', texto: (o) => String(o.cantidad ?? '') },
    { etiqueta: 'Total neto', valor: (o) => fmtMonto(o.total, o.moneda), texto: (o) => fmtMonto(o.total, o.moneda) },
    { etiqueta: 'Plazo de entrega', valor: (o) => o.plazo_entrega ?? '—', texto: (o) => o.plazo_entrega ?? '' },
    { etiqueta: 'Observaciones', valor: (o) => o.observaciones ?? '—', texto: (o) => o.observaciones ?? '' },
  ]

  async function exportar() {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Comparación')
    ws.addRow(['Comparación de cotizaciones'])
    ws.addRow([`Dólar ${dolar.toLocaleString('es-CL')} · UF ${uf.toLocaleString('es-CL')} · valores netos sin IVA · ${new Date().toLocaleDateString('es-CL')}`])
    ws.addRow([])
    ws.addRow(['', ...ofertas.map((o) => o.marca_modelo)]).font = { bold: true }
    ws.addRow(['CONDICIONES COMERCIALES']).font = { bold: true }
    for (const f of filasComerciales) ws.addRow([f.etiqueta, ...ofertas.map((o, i) => f.texto(o, i))])
    if (filasTecnicas.length) {
      ws.addRow([])
      ws.addRow(['FICHA TÉCNICA']).font = { bold: true }
      for (const k of filasTecnicas) ws.addRow([etiquetaFicha(k), ...ofertas.map((o) => o.ficha?.[k] ?? '')])
    }
    ws.getRow(1).font = { bold: true, size: 14 }
    ws.columns.forEach((c, i) => { c.width = i === 0 ? 28 : 34; c.alignment = { wrapText: true, vertical: 'top' } })
    const buf = await wb.xlsx.writeBuffer()
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `Comparacion_cotizaciones_${new Date().toISOString().slice(0, 10)}.xlsx`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {hayUsd && (
          <label className="text-xs text-gray-600">Dólar ($)
            <input type="number" inputMode="decimal" min={1} value={dolar}
                   onChange={(e) => { const v = Number(e.target.value); setDolar(v); guardar('cotiz-dolar', v) }}
                   className="mt-0.5 block w-28 rounded-md border border-gray-300 px-2 py-1.5 text-sm" />
          </label>
        )}
        {hayUf && (
          <label className="text-xs text-gray-600">UF ($)
            <input type="number" inputMode="decimal" min={1} value={uf}
                   onChange={(e) => { const v = Number(e.target.value); setUf(v); guardar('cotiz-uf', v) }}
                   className="mt-0.5 block w-28 rounded-md border border-gray-300 px-2 py-1.5 text-sm" />
          </label>
        )}
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={soloDiferencias} onChange={(e) => setSoloDiferencias(e.target.checked)} className="h-4 w-4" />
          Mostrar solo lo que cambia
        </label>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void exportar()}><Download className="mr-1 h-4 w-4" aria-hidden="true" /> Descargar Excel</Button>
          <Button variant="outline" size="sm" onClick={onCerrar}>Volver a la lista</Button>
        </div>
      </div>
      {hayUsd && <p className="text-xs text-gray-500">Los valores en USD se pagan en pesos al dólar del día de facturación: el valor en pesos es una referencia con el dólar que indique arriba.</p>}

      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr className="bg-gray-50 align-top">
              <th scope="col" className="sticky left-0 z-10 w-44 min-w-[11rem] bg-gray-50 px-3 py-2 text-left text-xs font-semibold uppercase text-gray-500">Cotización</th>
              {ofertas.map((o) => {
                const cot = o.archivo_id ? archivos.get(o.archivo_id) : undefined
                const ficha = o.ficha_archivo_id ? archivos.get(o.ficha_archivo_id) : undefined
                return (
                  <th key={o.id} scope="col" className="min-w-[15rem] border-l border-gray-200 px-3 py-2 text-left">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-medium uppercase text-gray-500">{o.categoria}</p>
                        <p className="font-semibold text-gray-900">{o.marca_modelo}</p>
                      </div>
                      <button type="button" aria-label={`Quitar ${o.marca_modelo} de la comparación`} onClick={() => onQuitar(o.id)}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-700">
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {cot && <button type="button" onClick={() => onVerArchivo(cot)} className="inline-flex items-center gap-1 rounded border border-gray-300 px-1.5 py-0.5 text-[11px] font-medium text-gray-700 hover:bg-gray-100"><FileText className="h-3 w-3" aria-hidden="true" /> Cotización</button>}
                      {ficha && ficha.id !== cot?.id && <button type="button" onClick={() => onVerArchivo(ficha)} className="inline-flex items-center gap-1 rounded border border-gray-300 px-1.5 py-0.5 text-[11px] font-medium text-gray-700 hover:bg-gray-100"><ExternalLink className="h-3 w-3" aria-hidden="true" /> Ficha técnica</button>}
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            <tr><th colSpan={ofertas.length + 1} scope="colgroup" className="bg-purple-50 px-3 py-1.5 text-left text-xs font-bold uppercase tracking-wide text-purple-800">Condiciones comerciales</th></tr>
            {filasComerciales.map((f) => (
              <tr key={f.etiqueta} className="border-t border-gray-100 align-top">
                <th scope="row" className="sticky left-0 bg-white px-3 py-2 text-left text-xs font-medium text-gray-600">{f.etiqueta}</th>
                {ofertas.map((o, i) => <td key={o.id} className="border-l border-gray-100 px-3 py-2 text-gray-800">{f.valor(o, i)}</td>)}
              </tr>
            ))}
            <tr><th colSpan={ofertas.length + 1} scope="colgroup" className="bg-purple-50 px-3 py-1.5 text-left text-xs font-bold uppercase tracking-wide text-purple-800">Ficha técnica</th></tr>
            {filasTecnicas.length === 0 && (
              <tr><td colSpan={ofertas.length + 1} className="px-3 py-3 text-sm text-gray-500">
                {claves.length ? 'Todas las fichas dicen lo mismo en los datos cargados.' : 'Estas cotizaciones todavía no tienen datos técnicos cargados.'}
              </td></tr>
            )}
            {filasTecnicas.map((k) => {
              const difiere = distintas(k)
              return (
                <tr key={k} className="border-t border-gray-100 align-top">
                  <th scope="row" className="sticky left-0 bg-white px-3 py-2 text-left text-xs font-medium text-gray-600">{etiquetaFicha(k)}</th>
                  {ofertas.map((o) => (
                    <td key={o.id} className={`border-l border-gray-100 px-3 py-2 ${difiere ? 'text-gray-900' : 'text-gray-500'}`}>
                      {o.ficha?.[k] || <span className="text-gray-400">sin dato</span>}
                    </td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500">«Sin dato» = el documento del proveedor no lo indica: pedirlo antes de comparar en una licitación.</p>
    </div>
  )
}
