'use client'

import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { planDeCompras, type LineaCompra, type Urgencia, type UsoRepuesto } from '@/lib/compras-preventivas'
import type { FiltroZona } from '@/lib/flota-zona'
import { MARGEN_DIAS, type DatosPreventivo, type Proyeccion } from '@/lib/proyeccion-preventiva'
import { CodigosSoftland, useDescripcionesSoftland } from './descripcion-softland'
import { exportarCompras } from './excel-compras'
import { fecha, n1, pesos, textoCompra, usePreciosPreventivo } from './comun'

// Todos los repuestos de las mantenciones que vienen, contra el stock, y antes
// de cuándo hay que pedir cada uno.

const GRUPOS: [Urgencia, string, string][] = [
  ['ya', 'Pedir ya', 'text-red-700'],
  ['semana', 'Pedir esta semana', 'text-amber-800'],
  ['mes', 'Pedir este mes', 'text-gray-900'],
  ['despues', 'Pedir más adelante', 'text-gray-700'],
]
const SIN_PROVEEDOR = 'Sin compra anterior'
const HORIZONTES = [30, 60, 90, 180]
const proveedorDe = (l: LineaCompra) => l.ultimaCompra?.proveedor ?? SIN_PROVEEDOR

export function TabComprasPreventivas({ proyecciones, zona, datos, hoy }: {
  proyecciones: Proyeccion[]; zona: FiltroZona; datos: DatosPreventivo; hoy: string
}) {
  const toast = useToast()
  const [horizonte, setHorizonte] = useState(60)
  const [proveedor, setProveedor] = useState('')
  const [exportando, setExportando] = useState(false)
  const { data: valores } = usePreciosPreventivo()
  const precios = valores?.ve === true
  const { leer: leerDescripciones } = useDescripcionesSoftland()
  const compras = useMemo(() => valores?.compras ?? [], [valores])

  const plan = useMemo(() => planDeCompras(proyecciones, compras, hoy, horizonte,
    (p) => zona === 'todas' || p.equipo.zona === zona), [proyecciones, compras, hoy, horizonte, zona])
  const pedir = plan.lineas.filter((l) => l.comprar > 0)
  const cubiertas = plan.lineas.filter((l) => l.comprar === 0)
  const proveedores = Array.from(new Set(pedir.map(proveedorDe))).sort()
  // Al acortar el período el proveedor elegido puede quedar sin líneas.
  const filtro = proveedores.includes(proveedor) ? proveedor : ''
  const visibles = filtro ? pedir.filter((l) => proveedorDe(l) === filtro) : pedir
  const total = visibles.reduce((s, l) => s + (l.costo ?? 0), 0)
  const sinPrecio = visibles.filter((l) => l.costo == null).length

  const exportar = async () => {
    setExportando(true)
    try {
      await exportarCompras({
        plan, hoy, horizonte, precios, zona, descripciones: await leerDescripciones(),
        proyecciones: proyecciones.filter((p) => zona === 'todas' || p.equipo.zona === zona),
      })
    }
    catch (e) { toast.error((e as Error).message) } finally { setExportando(false) }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-gray-600">Mantenciones de los próximos</span>
        {HORIZONTES.map((d) => (
          <button key={d} type="button" aria-pressed={horizonte === d} onClick={() => setHorizonte(d)}
            className={`rounded px-2.5 py-1 text-sm font-medium ${horizonte === d ? 'bg-pillado-green-solid text-white' : 'bg-gray-100 text-gray-700'}`}>
            {d} días
          </button>
        ))}
        {precios && (
          <select aria-label="Proveedor" value={filtro} onChange={(e) => setProveedor(e.target.value)} className="max-w-full rounded border px-2 py-1.5 text-sm">
            <option value="">Todos los proveedores</option>
            {proveedores.map((x) => <option key={x}>{x}</option>)}
          </select>
        )}
        <Button size="sm" variant="outline" className="ml-auto" loading={exportando} onClick={exportar}>
          <Download className="h-4 w-4" aria-hidden /> Excel
        </Button>
      </div>

      <p className="text-sm text-gray-700">
        <b>{visibles.length}</b> repuestos por pedir para <b>{plan.visitas}</b> mantenciones{zona !== 'todas' && <> de <b>{zona}</b></>}
        {precios && total > 0 && <> · <b>{pesos(total)}</b> neto a la última compra{sinPrecio > 0 && ` (${sinPrecio} sin precio conocido)`}</>}
      </p>

      {GRUPOS.map(([u, titulo, clase]) => {
        const ls = visibles.filter((l) => l.urgencia === u)
        if (!ls.length) return null
        return (
          <section key={u}>
            <h2 className={`mb-1 text-sm font-semibold ${clase}`}>{titulo} · {ls.length}</h2>
            <TablaCompras lineas={ls} precios={precios} />
          </section>
        )
      })}
      {visibles.length === 0 && <p className="py-10 text-center text-sm text-gray-500">No falta comprar nada para este período.</p>}

      {plan.porConfirmar.length > 0 && (
        <details className="rounded-lg border border-amber-200 bg-amber-50 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-amber-900">
            Confirmar antes de comprar · {plan.porConfirmar.length}
          </summary>
          <p className="mt-1 text-xs text-amber-900">
            No están en la lista de arriba: falta saber si el camión lo lleva, su N° de parte o cuándo se cambió por última vez.
          </p>
          <ul className="mt-2 divide-y divide-amber-200 text-xs text-gray-800">
            {plan.porConfirmar.map((x) => (
              <li key={x.clave} className="py-1.5">
                <b>{x.rep.descripcion}</b>{x.rep.n_parte && <span className="font-mono"> {x.rep.n_parte}</span>} — {x.motivo}
                <CodigosSoftland rep={x.rep} />
                <span className="block text-gray-600">{textoEquipos(x.usos)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {cubiertas.length > 0 && (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-semibold text-green-800">Alcanza con lo que hay en bodega · {cubiertas.length}</summary>
          <ul className="mt-2 divide-y text-xs text-gray-700">
            {cubiertas.map((l) => (
              <li key={l.clave} className="py-1.5">
                {l.rep.descripcion} — se usan {n1(l.necesita)} {l.rep.unidad}, hay {n1(l.stock - l.paraOtros)} · {textoEquipos(l.usos)}
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-xs text-gray-500">
        «Pedir antes de» = fecha de la mantención menos los días de entrega del repuesto y {MARGEN_DIAS} de holgura. Los días de entrega
        parten en 7 (lubricantes), 15 (repuestos ya comprados) o 30 (nunca comprados) y se ajustan en «Programa por modelo».
        Compras y salidas de bodega de Softland al {fecha(datos.softland_al)}.
      </p>
    </div>
  )
}

function textoEquipos(usos: UsoRepuesto[]) {
  const m = new Map<string, number>()
  for (const u of usos) m.set(u.patente, (m.get(u.patente) ?? 0) + 1)
  return Array.from(m, ([p, n]) => (n > 1 ? `${p} ×${n}` : p)).join(', ')
}

function TablaCompras({ lineas, precios }: { lineas: LineaCompra[]; precios: boolean }) {
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-600">
            <tr>
              <th className="px-3 py-2">Repuesto</th>
              <th className="px-3 py-2 text-right">Se necesita</th>
              <th className="px-3 py-2 text-right">En bodega</th>
              <th className="px-3 py-2 text-right">Comprar</th>
              <th className="px-3 py-2">Pedir antes de</th>
              <th className="px-3 py-2">Para</th>
              {precios && <th className="px-3 py-2">Última compra</th>}
            </tr>
          </thead>
          <tbody className="divide-y">
            {lineas.map((l) => (
              <tr key={l.clave} className="align-top">
                <td className="min-w-[14rem] px-3 py-2">
                  <div className="text-gray-900">{l.rep.descripcion}</div>
                  {l.rep.n_parte && <div className="font-mono text-xs text-gray-500">{l.rep.n_parte}</div>}
                  {!l.rep.n_parte && !l.rep.cod_softland && <div className="font-mono text-xs text-gray-500">sin código</div>}
                  <CodigosSoftland rep={l.rep} />
                  {l.rep.nota && <div className="text-xs text-amber-700">{l.rep.nota}</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{n1(l.necesita)} {l.rep.unidad}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                  {l.rep.producto_id ? `${n1(l.stock)} ${l.rep.unidad}` : <span className="text-xs text-gray-500">sin ficha</span>}
                  {l.paraOtros > 0 && <div className="text-xs text-gray-500">{n1(l.paraOtros)} {l.rep.unidad} para otros camiones</div>}
                  {Number(l.rep.stock_equivalente ?? 0) > 0 && <div className="text-xs text-gray-500">+{n1(l.rep.stock_equivalente)} equivalente</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{textoCompra(l.rep, l.comprar)}</td>
                <td className="whitespace-nowrap px-3 py-2">{l.urgencia === 'ya' ? <span className="font-semibold text-red-700">Ya</span> : fecha(l.pedirAntes)}
                  {l.paraVencida && <div className="text-xs text-red-700">mantención vencida</div>}</td>
                <td className="min-w-[10rem] max-w-xs px-3 py-2 text-xs text-gray-600">{textoEquipos(l.usos)}</td>
                {precios && (
                  <td className="px-3 py-2 text-xs text-gray-600">
                    {l.ultimaCompra
                      ? <>{l.ultimaCompra.proveedor}<div>{pesos(l.ultimaCompra.precio)} c/u · {fecha(l.ultimaCompra.fecha)}</div></>
                      : SIN_PROVEEDOR}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  )
}
