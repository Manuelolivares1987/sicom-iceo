'use client'

// Lo que Softland tiene cargado al camión, para pasarlo al recobro con su precio
// real (MIG782). Nada viene marcado: qué se le cobra al cliente lo decide una
// persona; la base avisa lo que es mantención, lo repetido y lo ya cobrado.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { getValoresSoftland, sePuedeCobrar, totalElegido } from '@/lib/services/recobro-softland'

const clp = (n: number) => '$' + Math.round(n || 0).toLocaleString('es-CL')
const dia = (s: string) => s.slice(0, 10).split('-').reverse().join('-')

export function ValoresSoftlandPanel({ informeId, ocupado, onCerrar, onAgregar }: {
  informeId: string
  ocupado: boolean
  onCerrar: () => void
  onAgregar: (claves: string[]) => void
}) {
  const [desde, setDesde] = useState<string | null>(null)
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set())
  const [ocultarMantencion, setOcultarMantencion] = useState(true)
  const { data, isLoading, error } = useQuery({
    queryKey: ['recobro-softland', informeId, desde],
    queryFn: () => getValoresSoftland(informeId, desde),
    staleTime: 0, retry: false,
  })

  const lineas = data?.lineas ?? []
  const conAviso = lineas.filter((l) => l.aviso).length
  const visibles = ocultarMantencion ? lineas.filter((l) => !l.aviso) : lineas
  const elegidas = new Set(visibles.filter((l) => sel.has(l.clave)).map((l) => l.clave))

  const marcar = (clave: string) => setSel((s) => {
    const n = new Set(s)
    if (!n.delete(clave)) n.add(clave)
    return n
  })

  return (
    <div className="space-y-2 rounded-lg border border-violet-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-violet-900">Valores de Softland cargados al camión</p>
        <button type="button" className="text-xs text-gray-500 underline" onClick={onCerrar}>Cerrar</button>
      </div>
      <p className="text-xs text-gray-500">
        Marca solo lo que corresponde al daño del cliente. El precio queda con su documento de respaldo.
      </p>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="flex items-center gap-1">Desde
          <input type="date" className="rounded border px-2 py-1" value={desde ?? data?.desde ?? ''}
                 onChange={(e) => { if (e.target.value) setDesde(e.target.value) }} />
        </label>
        {conAviso > 0 && (
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={ocultarMantencion} onChange={(e) => setOcultarMantencion(e.target.checked)} />
            Ocultar mantención y repetidos ({conAviso})
          </label>
        )}
        {data && <span className="text-gray-500">Centro de costo: {data.centros.join(', ') || 'sin asignar'}</span>}
      </div>

      {error && <p className="text-sm text-red-600">{error instanceof Error ? error.message : 'No se pudo leer Softland'}</p>}
      {isLoading && <p className="text-sm text-gray-400">Leyendo Softland…</p>}
      {data && data.centros.length === 0 && (
        <p className="text-sm text-amber-800">Este camión no tiene centro de costo de Softland asociado: no hay valores que traer.</p>
      )}
      {data && data.centros.length > 0 && visibles.length === 0 && (
        <p className="text-sm text-gray-500">No hay compras ni salidas de bodega desde el {dia(data.desde)}. Prueba con una fecha anterior.</p>
      )}

      {visibles.length > 0 && (
        <div className="max-h-[28rem] overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-gray-500">
                <th className="py-1.5 pr-2"><span className="sr-only">Elegir</span></th>
                <th className="py-1.5 pr-2">Fecha</th>
                <th className="py-1.5 pr-2">Documento</th>
                <th className="py-1.5 pr-2">Qué es</th>
                <th className="py-1.5 pr-2 text-right">Cant.</th>
                <th className="py-1.5 pr-2 text-right">P. unitario</th>
                <th className="py-1.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((l) => (
                <tr key={l.clave} className={`border-b align-top last:border-0 ${l.ya_en ? 'opacity-60' : ''}`}>
                  <td className="py-1.5 pr-2">
                    <input type="checkbox" aria-label={`Cobrar ${l.descripcion}`} disabled={!sePuedeCobrar(l) || ocupado}
                           checked={elegidas.has(l.clave)} onChange={() => marcar(l.clave)} />
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-xs">{dia(l.fecha)}</td>
                  <td className="py-1.5 pr-2 text-xs text-gray-600">
                    {l.fuente === 'oc' ? 'OC' : 'Salida'} {l.numero ?? ''}{l.origen ? ` · ${l.origen}` : ''}
                  </td>
                  <td className="py-1.5 pr-2">{l.descripcion}
                    {l.aviso && <span className="block text-xs text-amber-800">{l.aviso}</span>}
                    {l.ya_en && <span className="block text-xs text-gray-600">Ya está en {l.ya_en}</span>}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right">{l.cantidad.toLocaleString('es-CL')}</td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right">{clp(l.precio_unit)}</td>
                  <td className="whitespace-nowrap py-1.5 text-right">{clp(l.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={ocupado || elegidas.size === 0} onClick={() => onAgregar(Array.from(elegidas))}>
          Agregar {elegidas.size || ''} al recobro
        </Button>
        {elegidas.size > 0 && <span className="text-sm text-gray-700">{clp(totalElegido(lineas, elegidas))} neto</span>}
      </div>
    </div>
  )
}
