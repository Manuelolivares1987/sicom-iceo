'use client'

// Detalle de un equipo en el mes (MIG769): de dónde sale su ingreso (líneas de
// factura Softland o estado de pago estimado) y su costo (líneas de OC con su
// CC). Si falta el valor del equipo, quien opera finanzas lo puede cargar aquí.

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/ui/modal'
import { Spinner } from '@/components/ui/spinner'
import { Input } from '@/components/ui/input'
import { buttonVariants } from '@/components/ui/button'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { useToast } from '@/contexts/toast-context'
import { fmtPesos } from '@/lib/services/estado-pago'
import { getDetalleEquipo, guardarValorEquipo } from '@/lib/services/resultado-cierre'
import type { EquipoResultado } from '@/lib/finanzas/resultado'

const fecha = (s: string) => s.slice(0, 10).split('-').reverse().join('-')

export function ResultadoEquipoDetalle({ mes, equipo, puedeOperar, congelado, onClose }: {
  mes: string; equipo: EquipoResultado; puedeOperar: boolean; congelado: boolean; onClose: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const [valor, setValor] = useState('')
  const [guardando, setGuardando] = useState(false)
  const { data, isLoading, error } = useQuery({
    queryKey: ['resultado-detalle', mes, equipo.activo_id],
    queryFn: () => getDetalleEquipo(mes, equipo.activo_id),
  })
  const nombre = equipo.patente ?? equipo.codigo ?? 'Equipo'
  const totalFact = (data?.facturas ?? []).reduce((s, f) => s + Number(f.total), 0)
  const totalCosto = (data?.costos ?? []).reduce((s, c) => s + Number(c.total), 0)

  async function guardar() {
    const v = Number(valor.replace(/\./g, '').replace(',', '.'))
    if (!(v > 0)) { toast.error('Escriba el valor de compra del equipo en pesos'); return }
    setGuardando(true)
    try {
      await guardarValorEquipo(equipo.activo_id, v)
      toast.success('Valor del equipo guardado')
      await qc.invalidateQueries({ queryKey: ['resultado'] })
      await qc.invalidateQueries({ queryKey: ['resultado-detalle', mes, equipo.activo_id] })
      setValor('')
    } catch (e) { toast.error((e as Error).message) } finally { setGuardando(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Detalle ${nombre}`} className="sm:max-w-3xl"
           description={`${equipo.contrato ?? 'Sin contrato'} · ${equipo.cliente ?? 'Sin cliente'} · ${equipo.faena ?? 'Sin faena'}`}>
      {isLoading && <div className="flex justify-center py-8"><Spinner /></div>}
      {error && <p className="text-sm text-red-700">No se pudo cargar: {(error as Error).message}</p>}
      {data && (
        <div className="space-y-5">
          <section aria-label="Facturas del equipo">
            <h3 className="text-sm font-semibold text-gray-900">Facturas Softland ({data.facturas.length})</h3>
            {data.facturas.length === 0 ? (
              <p className="text-sm text-gray-600">Ninguna línea de factura del mes trae esta patente.</p>
            ) : (
              <table className="mt-1 w-full text-sm">
                <thead className="text-left text-xs text-gray-600">
                  <tr><th scope="col" className="py-1">Folio</th><th scope="col">Fecha</th><th scope="col">Detalle</th><th scope="col" className="text-right">Monto</th></tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {data.facturas.map((f, i) => (
                    <tr key={`${f.tipo}-${f.folio}-${i}`}>
                      <td className="py-1 tabular-nums">{f.tipo === 'N' ? 'NC ' : ''}{f.folio}</td>
                      <td className="tabular-nums">{fecha(f.fecha)}</td>
                      <td className="text-gray-700">{f.detalle}</td>
                      <td className="text-right tabular-nums">{fmtPesos(f.total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr className="font-semibold"><td colSpan={3} className="py-1">Total facturado</td><td className="text-right tabular-nums">{fmtPesos(totalFact)}</td></tr></tfoot>
              </table>
            )}
          </section>

          {data.estado_pago.length > 0 && (
            <section aria-label="Estado de pago del equipo">
              <h3 className="text-sm font-semibold text-gray-900">Estado de pago aprobado</h3>
              <ul className="mt-1 divide-y divide-gray-100 text-sm">
                {data.estado_pago.map((l, i) => (
                  <li key={i} className="flex justify-between gap-2 py-1"><span className="text-gray-700">{l.glosa ?? l.concepto}</span><span className="tabular-nums">{fmtPesos(l.monto)}</span></li>
                ))}
              </ul>
              {equipo.ingreso_es_estimado && <p className="mt-1 text-xs text-amber-900">Sin factura todavía: el resultado usa este monto como estimado.</p>}
            </section>
          )}

          <section aria-label="Costos del equipo">
            <h3 className="text-sm font-semibold text-gray-900">Costos (OC aprobadas con el CC del equipo, {data.costos.length})</h3>
            {data.costos.length === 0 ? (
              <p className="text-sm text-gray-600">Sin OC con el centro de costo de este equipo en el mes.</p>
            ) : (
              <table className="mt-1 w-full text-sm">
                <thead className="text-left text-xs text-gray-600">
                  <tr><th scope="col" className="py-1">OC</th><th scope="col">Fecha</th><th scope="col">Detalle</th><th scope="col">Tipo</th><th scope="col" className="text-right">Monto</th></tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {data.costos.map((c, i) => (
                    <tr key={`${c.folio}-${i}`}>
                      <td className="py-1 tabular-nums">{c.folio}</td>
                      <td className="tabular-nums">{fecha(c.fecha)}</td>
                      <td className="text-gray-700">{c.descripcion}<span className="block text-xs text-gray-500">{c.proveedor}</span></td>
                      <td>{c.tipo === 'combustible' ? 'Combustible' : 'Mantención'}</td>
                      <td className="text-right tabular-nums">{fmtPesos(c.total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr className="font-semibold"><td colSpan={4} className="py-1">Total costo directo</td><td className="text-right tabular-nums">{fmtPesos(totalCosto)}</td></tr></tfoot>
              </table>
            )}
          </section>

          <section aria-label="Valor del equipo" className="rounded-lg border border-gray-200 p-3">
            <h3 className="text-sm font-semibold text-gray-900">Valor del equipo</h3>
            {data.equipo.valor_equipo
              ? <p className="text-sm text-gray-700">Valor de compra {fmtPesos(data.equipo.valor_equipo)}: con él se calcula la utilización $ y el payback.</p>
              : <p className="text-sm text-amber-900">Falta valor del equipo: sin él no hay utilización $ ni payback.</p>}
            {puedeOperar && !congelado && (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <div className="w-48">
                  <Input label="Valor de compra ($)" inputMode="numeric" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="85.000.000" />
                </div>
                <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'outline' })} disabled={guardando} onClick={() => void guardar()}>
                  Guardar valor
                </BotonNecesitaSenal>
              </div>
            )}
          </section>
        </div>
      )}
    </Modal>
  )
}
