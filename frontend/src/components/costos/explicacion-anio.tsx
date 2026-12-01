'use client'

import { useQuery } from '@tanstack/react-query'
import { MessageSquareText } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { fmtMM, fmtPct } from '@/lib/costos-operacion'
import { fechaCorta, getExplicacionAnio, type Cambio } from '@/lib/costos-explicacion'
import type { FuenteCosto } from '@/lib/services/costos-operacion'

const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre']

const Variacion = ({ v }: { v: number | null }) => v == null ? <span className="text-gray-400">—</span> : (
  <span className={`font-medium ${v > 0 ? 'text-red-700' : 'text-green-700'}`}>{v > 0 ? '▲' : '▼'} {fmtPct(Math.abs(v))}</span>
)
const Dif = ({ v }: { v: number }) => (
  <span className={`font-medium ${v > 0 ? 'text-red-700' : 'text-green-700'}`}>{v > 0 ? '+' : '−'}{fmtMM(Math.abs(v))}</span>
)

function TablaCambios({ titulo, filas, anio }: { titulo: string; filas: Cambio[]; anio: number }) {
  if (!filas.length) return null
  return (
    <div className="overflow-x-auto">
      <h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">{titulo}</h4>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-gray-500">
          <th scope="col" className="py-1 pr-2 font-medium" />
          <th scope="col" className="px-2 py-1 text-right font-medium">{anio - 1}</th>
          <th scope="col" className="px-2 py-1 text-right font-medium">{anio}</th>
          <th scope="col" className="py-1 pl-2 text-right font-medium">Diferencia</th>
        </tr></thead>
        <tbody>
          {filas.map((c) => (
            <tr key={c.clave} className="border-t border-gray-100">
              <td className="py-1 pr-2">{c.nombre}</td>
              <td className="whitespace-nowrap px-2 py-1 text-right">{fmtMM(c.anterior)}</td>
              <td className="whitespace-nowrap px-2 py-1 text-right">{fmtMM(c.actual)}</td>
              <td className="whitespace-nowrap py-1 pl-2 text-right"><Dif v={c.dif} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * «¿Por qué cambió la variación del año?» (Manuel 01-12-2026): la misma
 * explicación que va en el correo del informe (lib/costos-explicacion.ts).
 */
export function ExplicacionAnio({ conAdmin, fuente }: { conAdmin: boolean; fuente: FuenteCosto }) {
  const { data: e, isLoading, error } = useQuery({
    queryKey: ['costos-explicacion', fuente, conAdmin],
    queryFn: () => getExplicacionAnio(conAdmin, fuente),
    staleTime: 30 * 60_000,
    retry: (n, err) => err?.name !== 'CostosNoAutorizadoError' && n < 2,
  })
  if (error) return null
  const nm = e?.mesCerrado ? MESES_LARGOS[Number(e.mesCerrado.slice(5, 7)) - 1] : null

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageSquareText className="h-5 w-5 text-pillado-green-600" aria-hidden="true" />
          ¿Por qué cambió la variación del año?
        </CardTitle>
        <p className="text-xs text-gray-500">Se calcula sola con los datos de hoy y sale también en el correo del informe.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <div className="flex justify-center py-6"><Spinner /></div>}
        {e && (
          <>
            <ul className="list-disc space-y-1 pl-5 text-sm text-gray-800">
              {e.conclusiones.map((c) => <li key={c}>{c}</li>)}
            </ul>
            <div className="grid gap-5 lg:grid-cols-3">
              <div className="overflow-x-auto">
                <h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">Acumulado del año a cada fecha</h4>
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-gray-500">
                    <th scope="col" className="py-1 pr-2 font-medium">Al</th>
                    <th scope="col" className="px-2 py-1 text-right font-medium">{e.anio}</th>
                    <th scope="col" className="px-2 py-1 text-right font-medium">{e.anio - 1}</th>
                    <th scope="col" className="py-1 pl-2 text-right font-medium">Variación</th>
                  </tr></thead>
                  <tbody>
                    {e.evolucion.map((f, i) => (
                      <tr key={f.corte} className={`border-t border-gray-100 ${i === e.evolucion.length - 1 ? 'font-semibold' : ''}`}>
                        <td className="py-1 pr-2">{fechaCorta(f.corte)}</td>
                        <td className="whitespace-nowrap px-2 py-1 text-right">{fmtMM(f.actual)}</td>
                        <td className="whitespace-nowrap px-2 py-1 text-right">{fmtMM(f.anterior)}</td>
                        <td className="whitespace-nowrap py-1 pl-2 text-right"><Variacion v={f.pct} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {nm && <TablaCambios titulo={`Proveedores que más cambiaron · ${nm}`} filas={e.proveedores} anio={e.anio} />}
              {nm && <TablaCambios titulo={`Familias que más cambiaron · ${nm}`} filas={e.familias} anio={e.anio} />}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
