'use client'

// ============================================================================
// Resultado por equipo / contrato / cliente / faena — MIG769
// ----------------------------------------------------------------------------
// Ingreso facturado en Softland por patente − costo directo (OC con el CC del
// equipo) = margen. Lo que no se liga a un equipo va en «sin equipo», para que
// todo cuadre con el total de Softland del mes. Un mes cerrado muestra la foto
// del cierre. Softland es la contabilidad oficial: esto es control de gestión.
// ============================================================================

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowDown, ArrowUp, FileSpreadsheet, Lock } from 'lucide-react'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { useToast } from '@/contexts/toast-context'
import { cn } from '@/lib/utils'
import { fmtPesos, nombreMes } from '@/lib/services/estado-pago'
import { getResultadoMes, SinPermisoResultado } from '@/lib/services/resultado-cierre'
import {
  agrupar, cuadrar, ordenar, semaforoMargen,
  type CampoOrden, type Dimension, type EquipoResultado, type Semaforo,
} from '@/lib/finanzas/resultado'
import { ResultadoEquipoDetalle } from '@/components/finanzas/resultado-equipo-detalle'

function mesAnterior(): string {
  const d = new Date()
  d.setDate(1); d.setMonth(d.getMonth() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

const pct = (n: number | null | undefined) => (n == null ? '—' : `${Number(n).toLocaleString('es-CL', { maximumFractionDigits: 1 })} %`)

const SEMAFORO: Record<Semaforo, { clase: string; texto: string }> = {
  verde: { clase: 'bg-green-600', texto: 'Margen sano (25 % o más)' },
  amarillo: { clase: 'bg-amber-400', texto: 'Margen bajo (menos de 25 %)' },
  rojo: { clase: 'bg-red-600', texto: 'Pérdida' },
  gris: { clase: 'bg-gray-300', texto: 'Sin ingreso en el mes' },
}

function Punto({ s }: { s: Semaforo }) {
  return (
    <span className="inline-flex items-center" title={SEMAFORO[s].texto}>
      <span className={cn('h-3 w-3 rounded-full', SEMAFORO[s].clase)} aria-hidden="true" />
      <span className="sr-only">{SEMAFORO[s].texto}</span>
    </span>
  )
}

const VISTAS: { id: Dimension; etiqueta: string }[] = [
  { id: 'equipo', etiqueta: 'Por equipo' }, { id: 'contrato', etiqueta: 'Por contrato' },
  { id: 'cliente', etiqueta: 'Por cliente' }, { id: 'faena', etiqueta: 'Por faena' },
]

export default function ResultadoPage() {
  useRequireAuth()
  const toast = useToast()
  const [mes, setMes] = useState(mesAnterior)
  const [vista, setVista] = useState<Dimension>('equipo')
  const [orden, setOrden] = useState<{ campo: CampoOrden; asc: boolean }>({ campo: 'margen', asc: false })
  const [abierto, setAbierto] = useState<EquipoResultado | null>(null)
  const [exportando, setExportando] = useState(false)
  const { data, isLoading, error } = useQuery({ queryKey: ['resultado', mes], queryFn: () => getResultadoMes(mes) })

  const c = useMemo(() => (data ? cuadrar(data.equipos, data) : null), [data])
  const filas = useMemo(() => {
    if (!data) return []
    const base = vista === 'equipo' ? data.equipos : agrupar(data.equipos, vista)
    return ordenar(base as (EquipoResultado & Record<string, unknown>)[], orden.campo, orden.asc)
  }, [data, vista, orden])

  function ordenarPor(campo: CampoOrden) {
    setOrden((o) => (o.campo === campo ? { campo, asc: !o.asc } : { campo, asc: campo === 'costo_hora' }))
  }

  async function exportar() {
    if (!data) return
    setExportando(true)
    try {
      const { excelResultado } = await import('@/lib/export/resultado-excel')
      const buf = await excelResultado(mes, data.equipos, data, data.congelado)
      const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
      const a = document.createElement('a')
      a.href = url; a.download = `resultado-por-equipo-${mes.slice(0, 7)}.xlsx`; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast.success('Excel descargado')
    } catch (e) { toast.error((e as Error).message) } finally { setExportando(false) }
  }

  const th = (campo: CampoOrden, children: string, className?: string) => {
    const activo = orden.campo === campo
    return (
      <th key={campo} scope="col" className={cn('px-3 py-2 text-right', className)}
          aria-sort={activo ? (orden.asc ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => ordenarPor(campo)} className="inline-flex items-center gap-1 font-medium hover:text-gray-900">
          {children}
          {activo && (orden.asc ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : <ArrowDown className="h-3 w-3" aria-hidden="true" />)}
        </button>
      </th>
    )
  }

  if (isLoading) return <div className="flex justify-center py-16"><Spinner /></div>
  if (error instanceof SinPermisoResultado) {
    return <Card><CardContent className="py-10 text-center text-sm text-gray-700">No tiene permiso para ver el resultado por equipo. Pídalo a administración.</CardContent></Card>
  }
  if (error || !data || !c) {
    return <Card><CardContent className="py-10 text-center text-sm text-red-700">No se pudo cargar: {(error as Error)?.message}</CardContent></Card>
  }

  const columnaNombre = VISTAS.find((v) => v.id === vista)!.etiqueta.replace('Por ', '')

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Resultado por equipo</h1>
          <p className="text-sm text-gray-600">Ingreso facturado en Softland − costo directo de cada equipo. Softland es la contabilidad oficial; esto la cruza con la operación.</p>
        </div>
        <div className="flex items-end gap-2">
          <div className="w-44">
            <Input label="Mes" type="month" value={mes.slice(0, 7)} onChange={(e) => e.target.value && setMes(`${e.target.value}-01`)} />
          </div>
          <Button variant="outline" onClick={() => void exportar()} disabled={exportando || data.equipos.length === 0}>
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" /> Exportar Excel
          </Button>
        </div>
      </div>

      {data.congelado ? (
        <p className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900" role="status">
          <Lock className="h-4 w-4" aria-hidden="true" /> {nombreMes(mes)} está cerrado: se muestra la foto tomada al aprobar el cierre{data.cerrado_at ? ` (${data.cerrado_at.slice(0, 10).split('-').reverse().join('-')})` : ''}.
        </p>
      ) : (
        <p className="text-xs text-gray-600" role="status">
          Mes abierto: cifras en vivo. <Link className="font-medium text-pillado-green-700 underline" href="/dashboard/finanzas/cierre">Ir al cierre del mes</Link>
        </p>
      )}

      <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Resumen del mes">
        <li className="rounded-lg border border-gray-200 bg-white p-3">
          <p className="text-xs text-gray-600">Facturado Softland</p>
          <p className="text-lg font-bold tabular-nums text-gray-900">{fmtPesos(c.ingreso_total)}</p>
        </li>
        <li className="rounded-lg border border-gray-200 bg-white p-3">
          <p className="text-xs text-gray-600">Costos Softland (OC)</p>
          <p className="text-lg font-bold tabular-nums text-gray-900">{fmtPesos(c.costo_total)}</p>
        </li>
        <li className="rounded-lg border border-gray-200 bg-white p-3">
          <p className="text-xs text-gray-600">Margen del mes</p>
          <p className={cn('text-lg font-bold tabular-nums', c.margen_total < 0 ? 'text-red-700' : 'text-gray-900')}>{fmtPesos(c.margen_total)}</p>
        </li>
        <li className="rounded-lg border border-gray-200 bg-white p-3">
          <p className="text-xs text-gray-600">Cobertura</p>
          <p className="text-lg font-bold tabular-nums text-gray-900" data-testid="cobertura">{pct(c.cobertura_pct)}</p>
          <p className="text-xs text-gray-600">del ingreso ligado a equipo</p>
        </li>
      </ul>

      {(!c.ingreso_cuadra || !c.costo_cuadra) && (
        <p role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" /> Los equipos más «sin equipo» no suman el total de Softland. Avise a administración.
        </p>
      )}

      <div role="group" aria-label="Ver resultado" className="inline-flex flex-wrap gap-1 rounded-lg bg-gray-100 p-1">
        {VISTAS.map((v) => (
          <button key={v.id} type="button" aria-pressed={vista === v.id} onClick={() => setVista(v.id)}
                  className={cn('min-h-[40px] rounded-md px-3 text-sm font-medium',
                    vista === v.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-700 hover:text-gray-900')}>
            {v.etiqueta}
          </button>
        ))}
      </div>

      {data.equipos.length === 0 ? (
        <Card><CardContent>
          <EmptyState icon={FileSpreadsheet} title={`Sin facturas ni costos por equipo en ${nombreMes(mes)}`}
            description="Llegan con la sincronización diaria de Softland." />
        </CardContent></Card>
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <caption className="sr-only">Resultado {columnaNombre.toLowerCase()} de {nombreMes(mes)}</caption>
              <thead className="border-b border-gray-200 bg-gray-50 text-xs text-gray-600">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left">{columnaNombre}</th>
                  {th('ingreso', 'Ingreso')}
                  {th('costo_total', 'Costo directo')}
                  {th('margen', 'Margen')}
                  {th('margen_pct', 'Margen %')}
                  {th('costo_hora', 'Costo/h', 'hidden md:table-cell')}
                  {th('utilizacion_tiempo', 'Utilización', 'hidden md:table-cell')}
                  {vista === 'equipo' && <th scope="col" className="hidden px-3 py-2 text-right lg:table-cell">Utilización $</th>}
                  {vista === 'equipo' && <th scope="col" className="px-3 py-2"><span className="sr-only">Detalle</span></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filas.map((f) => {
                  const e = f as EquipoResultado & { clave?: string; nombre?: string; equipos?: number; ingreso_estimado: number }
                  const esEquipo = vista === 'equipo'
                  const titulo = esEquipo ? (e.patente ?? e.codigo ?? '—') : e.nombre
                  return (
                    <tr key={esEquipo ? e.activo_id : e.clave} className="hover:bg-gray-50">
                      <th scope="row" className="px-3 py-2 text-left font-normal">
                        <span className="flex items-center gap-2">
                          <Punto s={semaforoMargen(Number(e.ingreso), Number(e.margen))} />
                          <span className="font-medium text-gray-900">{titulo}</span>
                        </span>
                        <span className="block text-xs text-gray-600">
                          {esEquipo ? [e.cliente, e.contrato, e.faena].filter(Boolean).join(' · ') || 'Sin contrato' : `${e.equipos} equipo(s)`}
                        </span>
                      </th>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {fmtPesos(e.ingreso)}
                        {esEquipo && e.ingreso_es_estimado && <span className="block text-xs font-medium text-amber-800">estimado (estado de pago)</span>}
                        {!esEquipo && e.ingreso_estimado > 0 && <span className="block text-xs text-amber-800">{fmtPesos(e.ingreso_estimado)} estimado</span>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtPesos(e.costo_total)}</td>
                      <td className={cn('px-3 py-2 text-right font-semibold tabular-nums', Number(e.margen) < 0 ? 'text-red-700' : 'text-gray-900')}>{fmtPesos(e.margen)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{pct(e.margen_pct)}</td>
                      <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{e.costo_hora == null ? '—' : fmtPesos(e.costo_hora)}</td>
                      <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">
                        {pct(e.utilizacion_tiempo)}
                        <span className="block text-xs text-gray-500">{e.dias_cobrables}/{e.dias_disponibles} días</span>
                      </td>
                      {esEquipo && (
                        <td className="hidden px-3 py-2 text-right tabular-nums lg:table-cell">
                          {e.valor_equipo ? pct(e.utilizacion_dinero) : <span className="text-xs text-gray-500">falta valor del equipo</span>}
                          {e.payback_anios != null && <span className="block text-xs text-gray-500">payback {e.payback_anios} años</span>}
                        </td>
                      )}
                      {esEquipo && (
                        <td className="px-3 py-2 text-right">
                          <Button size="sm" variant="outline" onClick={() => setAbierto(e)} aria-label={`Ver detalle ${titulo}`}>Ver</Button>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
              <tfoot className="border-t-2 border-gray-200 text-sm">
                <tr className="bg-gray-50">
                  <th scope="row" className="px-3 py-2 text-left font-medium text-gray-800">
                    Sin equipo
                    <span className="block text-xs font-normal text-gray-600">Facturas sin patente de SICOM y costos de taller, oficina y otros CC</span>
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums" data-testid="sin-equipo-ingreso">{fmtPesos(c.ingreso_sin_equipo)}</td>
                  <td className="px-3 py-2 text-right tabular-nums" data-testid="sin-equipo-costo">{fmtPesos(c.costo_sin_equipo)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtPesos(c.ingreso_sin_equipo - c.costo_sin_equipo)}</td>
                  <td colSpan={vista === 'equipo' ? 5 : 3} />
                </tr>
                <tr className="font-semibold">
                  <th scope="row" className="px-3 py-2 text-left">Total Softland del mes</th>
                  <td className="px-3 py-2 text-right tabular-nums" data-testid="total-ingreso">{fmtPesos(c.ingreso_total)}</td>
                  <td className="px-3 py-2 text-right tabular-nums" data-testid="total-costo">{fmtPesos(c.costo_total)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtPesos(c.margen_total)}</td>
                  <td colSpan={vista === 'equipo' ? 5 : 3} className="px-3 py-2 text-left text-xs font-normal text-gray-600">
                    {c.ingreso_cuadra && c.costo_cuadra ? 'Cuadra con Softland' : 'No cuadra'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <Card><CardContent>
          <h2 className="text-sm font-semibold text-gray-900">Ingresos sin equipo por cliente</h2>
          <p className="text-xs text-gray-600">Líneas de factura sin patente (venta de combustible, servicios) o con una patente que no está en SICOM. Escribir la patente en el detalle de la factura las liga al equipo.</p>
          <ul className="mt-2 divide-y divide-gray-100 text-sm">
            {data.ingresos.sin_equipo_por_cliente.slice(0, 8).map((x) => (
              <li key={x.cliente} className="flex justify-between gap-2 py-1"><span className="truncate text-gray-800">{x.cliente}</span><span className="tabular-nums">{fmtPesos(x.monto)}</span></li>
            ))}
            {data.ingresos.sin_equipo_por_cliente.length === 0 && <li className="py-1 text-gray-600">Ninguno.</li>}
          </ul>
        </CardContent></Card>
        <Card><CardContent>
          <h2 className="text-sm font-semibold text-gray-900">Costos sin equipo por área</h2>
          <p className="text-xs text-gray-600">OC con centro de costo de taller, operación, oficina o sin CC. Aún no se reparten entre equipos.</p>
          <ul className="mt-2 divide-y divide-gray-100 text-sm">
            {data.costos.sin_equipo_por_area.map((x) => (
              <li key={x.area} className="flex justify-between gap-2 py-1"><span className="text-gray-800">{x.area.replace(/_/g, ' ')}</span><span className="tabular-nums">{fmtPesos(x.monto)}</span></li>
            ))}
            {data.costos.sin_equipo_por_area.length === 0 && <li className="py-1 text-gray-600">Ninguno.</li>}
          </ul>
        </CardContent></Card>
      </div>

      {data.ingresos.estimado_no_facturado > 0 && (
        <p className="text-xs text-amber-900">
          {fmtPesos(data.ingresos.estimado_no_facturado)} vienen de estados de pago aprobados aún sin factura: se muestran como «estimado» y no entran al total de Softland.
        </p>
      )}

      {abierto && (
        <ResultadoEquipoDetalle mes={mes} equipo={abierto} puedeOperar={data.puede_operar} congelado={data.congelado} onClose={() => setAbierto(null)} />
      )}
    </div>
  )
}
