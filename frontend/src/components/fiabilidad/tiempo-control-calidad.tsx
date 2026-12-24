'use client'

import { useMemo } from 'react'
import { tiemposEnEstado, type CeldaEstado } from '@/lib/fiabilidad/tiempo-en-estado'

type Equipo = { activo_id: string; patente: string; equipamiento?: string | null }

const dia = (f: string) => `${f.slice(8, 10)}-${f.slice(5, 7)}`
const dec = (n: number) => n.toFixed(1).replace('.', ',')

/** Tiempo que los equipos pasan en 'Q — Control de calidad' dentro del período. */
export function TiempoControlCalidad({ equipos, matriz }: { equipos: Equipo[]; matriz: CeldaEstado[] }) {
  const filas = useMemo(() => {
    const porId = new Map(equipos.map((e) => [e.activo_id, e]))
    return tiemposEnEstado(matriz, 'Q').flatMap((t) => {
      const equipo = porId.get(t.activo_id)
      return equipo ? [{ ...t, equipo }] : []
    })
  }, [equipos, matriz])

  const ultimoDia = matriz.reduce((u, c) => (c.fecha > u ? c.fecha : u), '')
  const dias = filas.reduce((s, f) => s + f.dias, 0)
  const pasos = filas.reduce((s, f) => s + f.pasos, 0)
  const datos: [string, string][] = [
    [`En control de calidad al ${dia(ultimoDia)}`, String(filas.filter((f) => f.enCursoDesde).length)],
    ['Promedio por revisión', pasos ? `${dec(dias / pasos)} d` : '—'],
    ['Revisiones', String(pasos)],
    ['Días-equipo', String(dias)],
  ]

  return (
    <section className="rounded-xl border bg-white p-4">
      <h2 className="text-sm font-semibold text-gray-700">Tiempo en control de calidad</h2>
      <p className="mb-3 text-[11px] text-gray-500">
        Días en estado Q dentro del período elegido. Cada racha de días seguidos es una revisión.
      </p>
      {filas.length === 0 ? (
        <p className="py-3 text-xs text-gray-500">
          Ningún equipo estuvo en control de calidad en este período. Se marca en Sugerencias de estado con «Q — Control de calidad».
        </p>
      ) : (
        <>
          <dl className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {datos.map(([etiqueta, valor]) => (
              <div key={etiqueta}>
                <dt className="text-[11px] text-gray-500">{etiqueta}</dt>
                <dd className="text-xl font-bold text-gray-800">{valor}</dd>
              </div>
            ))}
          </dl>
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-xs">
              <thead>
                <tr className="border-b bg-gray-50 text-left text-gray-500">
                  <th className="px-2 py-2">Patente</th>
                  <th className="px-2 py-2">Equipo</th>
                  <th className="px-2 py-2">Situación</th>
                  <th className="px-2 py-2 text-right">Días</th>
                  <th className="px-2 py-2 text-right">Revisiones</th>
                  <th className="px-2 py-2 text-right">Promedio (d)</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.activo_id} className="border-b">
                    <td className="px-2 py-1.5 font-mono font-semibold">{f.equipo.patente}</td>
                    <td className="px-2 py-1.5 text-gray-600">{f.equipo.equipamiento ?? '—'}</td>
                    <td className="px-2 py-1.5">
                      {f.enCursoDesde
                        ? <b className="text-pink-700">Desde el {dia(f.enCursoDesde)} ({f.diasEnCurso} d)</b>
                        : `Fuera de revisión al ${dia(ultimoDia)}`}
                    </td>
                    <td className="px-2 py-1.5 text-right">{f.dias}</td>
                    <td className="px-2 py-1.5 text-right">{f.pasos}</td>
                    <td className="px-2 py-1.5 text-right">{dec(f.promedio)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}
