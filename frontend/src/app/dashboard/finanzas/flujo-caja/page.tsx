'use client'

// ============================================================================
// Flujo de caja proyectado — cobros (MIG763)
// ----------------------------------------------------------------------------
// ¿Cuánta plata entra cada semana? Cada factura abierta se espera en
// emisión + los días REALES que ese cliente tarda en pagar (o en la fecha de su
// promesa de pago, si la hay). Lo vencido sin promesa se muestra aparte como
// «en riesgo»: en su semana esperada si aún cae en el horizonte, o «sin fecha»
// si ya pasó incluso la costumbre del cliente. La suma cuadra con la cartera.
// ============================================================================

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, ArrowLeft, CalendarRange, Database, HandCoins, TrendingUp } from 'lucide-react'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { fmtClp, fmtMM } from '@/lib/costos-operacion'
import { SinPermisoFinanzas } from '@/lib/services/cxc'
import { getFlujoCaja, type LineaFlujo } from '@/lib/services/cobranza'

// Paleta validada (skill dataviz, misma que Cobranza): azul = lo esperado,
// aqua = prometido, naranjo = en riesgo (slots 1-3: pasan CVD en todos los pares).
const AZUL = '#257de0'
const AQUA = '#00b894'
const NARANJO = '#f47230'

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const diaMes = (s: string) => `${Number(s.slice(8, 10))} ${MESES[Number(s.slice(5, 7)) - 1]}`
const fecha = (s: string | null | undefined) =>
  s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: '2-digit' }) : '—'

const FUENTE: Record<LineaFlujo['fuente'], string> = {
  promesa: 'Promesa de pago',
  historial: 'Costumbre del cliente',
  plazo: 'Plazo Softland',
  vencimiento: 'Vencimiento',
  supuesto_30: 'Supuesto 30 días',
}

export default function FlujoCajaPage() {
  useRequireAuth()
  const [semanas, setSemanas] = useState(12)
  const [verTabla, setVerTabla] = useState(false)
  const [filtro, setFiltro] = useState<'todo' | 'riesgo' | 'promesa'>('todo')
  const { data, isLoading, error } = useQuery({
    queryKey: ['cobranza-flujo-caja', semanas], queryFn: () => getFlujoCaja(semanas), meta: { sensible: true },
  })

  const filas = useMemo(() => (data?.semanas ?? []).map((s) => ({
    ...s, etiqueta: diaMes(s.inicio), total: s.promesa + s.esperado + s.en_riesgo,
  })), [data])
  const detalle = useMemo(() => (data?.detalle ?? []).filter((l) =>
    filtro === 'todo' || (filtro === 'riesgo' ? l.en_riesgo : l.fuente === 'promesa')), [data, filtro])

  if (isLoading) return <div className="flex justify-center py-16"><Spinner /></div>
  if (error instanceof SinPermisoFinanzas) {
    return <Card><CardContent className="py-10 text-center text-sm text-gray-600">No tiene permiso para ver el flujo de caja. Pídalo a administración.</CardContent></Card>
  }
  if (error || !data) {
    return <Card><CardContent className="py-10 text-center text-sm text-red-700">No se pudo cargar el flujo de caja: {(error as Error)?.message ?? 'sin datos'}</CardContent></Card>
  }

  const t = data.totales
  const esperadoHorizonte = t.promesas + t.esperado

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <Link href="/dashboard/finanzas/cobranza" className="inline-flex items-center gap-1 text-xs text-gray-600 hover:underline">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Cobranza
          </Link>
          <h1 className="text-xl font-bold text-gray-900">Flujo de caja: cobros esperados</h1>
          <p className="text-sm text-gray-500">Semana a semana, según cómo paga de verdad cada cliente y sus promesas de pago.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm text-gray-700">
            <span className="mr-2">Horizonte</span>
            <select value={semanas} onChange={(e) => setSemanas(Number(e.target.value))}
                    className="min-h-[40px] rounded-lg border border-gray-300 px-2 text-sm">
              <option value={8}>8 semanas</option><option value={10}>10 semanas</option><option value={12}>12 semanas</option>
            </select>
          </label>
          <p className="inline-flex items-center gap-1 text-xs text-gray-500">
            <Database className="h-3.5 w-3.5" aria-hidden="true" />
            Softland al {data.sincronizado_at ? new Date(data.sincronizado_at).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tarjeta titulo={`Esperado en ${data.semanas_n} semanas`} valor={esperadoHorizonte} Icono={TrendingUp}
                 detalle={`${fmtMM(t.promesas)} prometido + ${fmtMM(t.esperado)} por costumbre`} clase="border-blue-200 bg-blue-50 text-blue-900" />
        <Tarjeta titulo="En riesgo dentro del horizonte" valor={t.en_riesgo_horizonte} Icono={AlertTriangle}
                 detalle="Vencido sin promesa, aún dentro de su costumbre" clase="border-orange-200 bg-orange-50 text-orange-900" />
        <Tarjeta titulo="En riesgo sin fecha" valor={t.en_riesgo_sin_fecha} Icono={AlertTriangle}
                 detalle="Vencido sin promesa y ya pasó lo que el cliente suele tardar" clase="border-red-200 bg-red-50 text-red-900" />
        <Tarjeta titulo="Cartera abierta" valor={t.cartera_abierta} Icono={CalendarRange}
                 detalle={t.fuera_horizonte > 0 ? `${fmtMM(t.fuera_horizonte)} se espera después del horizonte` : 'Todo se espera dentro del horizonte'}
                 clase="border-gray-200 bg-gray-50 text-gray-900" />
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Cobros esperados por semana</CardTitle>
          <button type="button" onClick={() => setVerTabla((v) => !v)} className="text-xs font-medium text-blue-700 hover:underline">
            {verTabla ? 'Ver gráfico' : 'Ver tabla'}
          </button>
        </CardHeader>
        <CardContent>
          {verTabla ? (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabla de cobros por semana">
              <table className="w-full min-w-[560px] text-sm">
                <caption className="sr-only">Cobros esperados por semana</caption>
                <thead><tr className="text-left text-xs text-gray-500">
                  <th scope="col" className="py-1">Semana</th><th scope="col" className="text-right">Prometido</th>
                  <th scope="col" className="text-right">Esperado</th><th scope="col" className="text-right">En riesgo</th>
                  <th scope="col" className="text-right">Total</th></tr></thead>
                <tbody>
                  {filas.map((s) => (
                    <tr key={s.inicio} className="border-t border-gray-100">
                      <th scope="row" className="py-1 text-left font-normal">Semana del {diaMes(s.inicio)} al {diaMes(s.fin)}</th>
                      <td className="text-right tabular-nums">{fmtClp(s.promesa)}</td>
                      <td className="text-right tabular-nums">{fmtClp(s.esperado)}</td>
                      <td className="text-right tabular-nums text-orange-800">{fmtClp(s.en_riesgo)}</td>
                      <td className="text-right font-medium tabular-nums">{fmtClp(s.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="h-72" role="img" aria-label={`Cobros esperados en ${filas.length} semanas: prometido, esperado por costumbre y en riesgo. Use «Ver tabla» para los valores.`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={filas} barCategoryGap="20%">
                  <CartesianGrid vertical={false} stroke="#eeeeee" />
                  <XAxis dataKey="etiqueta" tick={{ fontSize: 11, fill: '#666666' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(v: number) => `${Math.round(v / 1e6)}`} tick={{ fontSize: 11, fill: '#666666' }} axisLine={false} tickLine={false} width={36}
                         label={{ value: 'MM$', angle: -90, position: 'insideLeft', fontSize: 11, fill: '#666666' }} />
                  <Tooltip cursor={{ fill: 'rgba(0,0,0,0.04)' }} formatter={(v: number, n: string) => [fmtClp(v), n]}
                           labelFormatter={(l: string) => `Semana del ${l}`} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="promesa" name="Prometido" stackId="a" fill={AQUA} stroke="#ffffff" strokeWidth={2} />
                  <Bar dataKey="esperado" name="Esperado (costumbre)" stackId="a" fill={AZUL} stroke="#ffffff" strokeWidth={2} />
                  <Bar dataKey="en_riesgo" name="En riesgo" stackId="a" fill={NARANJO} stroke="#ffffff" strokeWidth={2} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-base">Detalle por factura</CardTitle>
          <div className="flex gap-1 rounded-lg bg-gray-100 p-1" role="group" aria-label="Filtrar detalle">
            {([['todo', 'Todo'], ['riesgo', 'En riesgo'], ['promesa', 'Con promesa']] as const).map(([v, l]) => (
              <button key={v} type="button" onClick={() => setFiltro(v)} aria-pressed={filtro === v}
                      className={`rounded-md px-3 py-1.5 text-sm font-medium ${filtro === v ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600'}`}>{l}</button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto" tabIndex={0} role="region" aria-label="Detalle de facturas">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500">
                <th scope="col" className="py-2">Cliente</th><th scope="col">Folio</th><th scope="col">Se espera</th>
                <th scope="col">Según</th><th scope="col" className="text-right">Monto</th><th scope="col" className="pl-4">Situación</th>
              </tr>
            </thead>
            <tbody>
              {detalle.slice(0, 300).map((l, i) => (
                <tr key={`${l.cod_aux}-${l.folio ?? 'p'}-${i}`} className="border-t border-gray-100">
                  <td className="py-2">{l.cliente}</td>
                  <td className="font-mono text-xs">{l.folio ?? l.folios ?? '—'}</td>
                  <td className="whitespace-nowrap">{l.donde === 'riesgo_sin_fecha' ? <span className="text-red-700">sin fecha (era {fecha(l.fecha)})</span> : fecha(l.fecha)}</td>
                  <td className="text-xs text-gray-600">{l.fuente === 'promesa' && <HandCoins className="mr-1 inline h-3.5 w-3.5 text-green-700" aria-hidden="true" />}{FUENTE[l.fuente]}</td>
                  <td className="text-right tabular-nums">{fmtClp(l.monto)}</td>
                  <td className="pl-4 text-xs">
                    {l.en_riesgo ? <span className="font-medium text-orange-800">En riesgo · {l.dias_vencida} d vencida</span>
                      : l.donde === 'fuera_horizonte' ? <span className="text-gray-500">Después del horizonte</span>
                      : <span className="text-gray-700">Esperado</span>}
                  </td>
                </tr>
              ))}
              {!detalle.length && <tr><td colSpan={6} className="py-6 text-center text-gray-500">Sin resultados.</td></tr>}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <p className="text-xs text-gray-500">
        Cómo se calcula: cada factura abierta se espera en su emisión + los días promedio que el cliente tardó en pagar sus facturas 2026
        (con al menos 2 pagadas); si no hay historial, emisión + plazo de Softland, o el vencimiento. Con promesa de pago vigente, manda la
        promesa. Una factura al día que ya pasó su fecha esperada se cuenta esta semana. En riesgo = vencida sin promesa. Total de control:
        {' '}{fmtClp(t.control)} = cartera abierta {fmtClp(t.cartera_abierta)}.
      </p>
    </div>
  )
}

function Tarjeta({ titulo, valor, detalle, Icono, clase }: { titulo: string; valor: number; detalle: string; Icono: typeof TrendingUp; clase: string }) {
  return (
    <div className={`rounded-xl border p-4 ${clase}`}>
      <p className="flex items-center gap-1.5 text-sm font-medium"><Icono className="h-4 w-4" aria-hidden="true" />{titulo}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{fmtMM(valor)}</p>
      <p className="mt-0.5 text-xs opacity-80">{detalle}</p>
    </div>
  )
}
