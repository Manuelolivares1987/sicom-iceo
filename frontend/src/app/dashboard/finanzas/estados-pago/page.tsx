'use client'

// ============================================================================
// Estados de pago (prefactura) — MIG764
// ----------------------------------------------------------------------------
// El mes de cada contrato se calcula solo (tarifa × días del estado diario,
// menos la indisponibilidad según contrato, más combustible y recobros). Se
// lee de arriba hacia abajo:
//   1. Elegir el mes y «Generar mes».
//   2. Revisar cada contrato (detalle por patente y día) y enviar el link.
//   3. Lo aprobado por el cliente sale en el archivo para Softland.
//   4. Cuando Softland factura, «Cruzar con Softland» marca facturado y
//      muestra diferencias.
// Dinero: todo botón exige señal.
// ============================================================================

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileDown, FileSpreadsheet, GitCompareArrows, Link2, Play, Receipt } from 'lucide-react'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { Button, buttonVariants } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { useConfirm } from '@/contexts/confirm-context'
import { useToast } from '@/contexts/toast-context'
import { EstadoEPBadge, ESTADO_EP } from '@/components/finanzas/estado-pago-lineas'
import { EstadoPagoDetalle } from '@/components/finanzas/estado-pago-detalle'
import {
  conciliarEP, exportarEP, fmtPesos, generarEP, generarMesEP, getEstadosPago, nombreMes, SinPermisoEstadoPago,
  type Conciliacion, type EstadoEP,
} from '@/lib/services/estado-pago'
import { armarArchivoEstadoPago, descargarCsv, NOMBRE_FORMATO, nombreArchivoEstadoPago } from '@/lib/finanzas/formato-softland-estado-pago'

function mesAnterior(): string {
  const d = new Date()
  d.setDate(1); d.setMonth(d.getMonth() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

const ORDEN: EstadoEP[] = ['borrador', 'observado', 'enviado', 'aprobado', 'facturado']

export default function EstadosPagoPage() {
  useRequireAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const confirmar = useConfirm()
  const [periodo, setPeriodo] = useState(mesAnterior)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [pedirUf, setPedirUf] = useState<null | { contratoId: string | null }>(null)
  const [uf, setUf] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [cruce, setCruce] = useState<Conciliacion | null>(null)
  const { data, isLoading, error } = useQuery({ queryKey: ['estados-pago', periodo], queryFn: () => getEstadosPago(periodo) })

  const porEstado = useMemo(() => {
    const m: Partial<Record<EstadoEP, { n: number; total: number }>> = {}
    for (const e of data?.estados ?? []) {
      const x = (m[e.estado] ??= { n: 0, total: 0 }); x.n += 1; x.total += Number(e.total)
    }
    return m
  }, [data])
  const aprobados = (data?.estados ?? []).filter((e) => e.estado === 'aprobado')

  async function refrescar() { await qc.invalidateQueries({ queryKey: ['estados-pago'] }) }

  async function generar(contratoId: string | null, valorUf: number | null) {
    setOcupado(true)
    try {
      if (contratoId) {
        const r = await generarEP(contratoId, periodo, valorUf)
        toast.success('Estado de pago generado'); setAbierto(r.id)
      } else {
        const r = await generarMesEP(periodo, valorUf)
        toast.success(`${r.generados} estado(s) de pago generados${r.saltados.length ? `; ${r.saltados.length} sin tocar (ya enviados o aprobados)` : ''}`)
        for (const s of r.saltados) toast.info(`${s.contrato}: ${s.motivo}`)
      }
      await refrescar()
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false); setPedirUf(null) }
  }

  function pedirGenerar(contratoId: string | null) {
    if (data?.hay_tarifas_uf) { setPedirUf({ contratoId }); return }
    void generar(contratoId, null)
  }

  async function exportar() {
    if (!(await confirmar({
      titulo: `¿Descargar el archivo para Softland (${aprobados.length})?`,
      mensaje: `Solo los aprobados por el cliente. Columnas en ${NOMBRE_FORMATO}: se cargan en Softland para emitir la factura.`,
      confirmar: 'Sí, descargar',
    }))) return
    setOcupado(true)
    try {
      const r = await exportarEP(aprobados.map((e) => e.id))
      descargarCsv(nombreArchivoEstadoPago(periodo), armarArchivoEstadoPago(r.filas))
      toast.success(`Archivo con ${r.filas.length} fila(s) descargado`)
      await refrescar()
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }

  async function cruzar() {
    setOcupado(true)
    try {
      const r = await conciliarEP(periodo, !!data?.puede_gestionar)
      setCruce(r)
      if (r.marcados) toast.success(`${r.marcados} marcado(s) como facturados`)
      await refrescar()
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }

  if (isLoading) return <div className="flex justify-center py-16"><Spinner /></div>
  if (error instanceof SinPermisoEstadoPago) {
    return <Card><CardContent className="py-10 text-center text-sm text-gray-700">No tiene permiso para ver los estados de pago. Pídalo a administración.</CardContent></Card>
  }
  if (error || !data) {
    return <Card><CardContent className="py-10 text-center text-sm text-red-700">No se pudo cargar: {(error as Error)?.message}</CardContent></Card>
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Estados de pago</h1>
          <p className="text-sm text-gray-600">Prefactura mensual por contrato y patente. El cliente la aprueba por link; recién ahí se factura en Softland.</p>
        </div>
        <div className="w-44">
          <Input label="Mes" type="month" value={periodo.slice(0, 7)} onChange={(e) => e.target.value && setPeriodo(`${e.target.value}-01`)} />
        </div>
      </div>

      {data.puede_gestionar && (
        <div className="flex flex-wrap gap-2">
          <BotonNecesitaSenal className={buttonVariants({ size: 'md' })} disabled={ocupado} onClick={() => pedirGenerar(null)}>
            <Play className="h-4 w-4" aria-hidden="true" /> Generar {nombreMes(periodo)}
          </BotonNecesitaSenal>
          <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'outline' })} disabled={ocupado || aprobados.length === 0} onClick={() => void exportar()}>
            <FileDown className="h-4 w-4" aria-hidden="true" /> Archivo para Softland ({aprobados.length})
          </BotonNecesitaSenal>
          <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'ghost' })} disabled={ocupado} onClick={() => void cruzar()}>
            <GitCompareArrows className="h-4 w-4" aria-hidden="true" /> Cruzar con Softland
          </BotonNecesitaSenal>
        </div>
      )}

      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="Resumen por estado">
        {ORDEN.map((e) => (
          <li key={e} className="rounded-lg border border-gray-200 bg-white p-3">
            <EstadoEPBadge estado={e} />
            <p className="mt-1 text-lg font-bold tabular-nums text-gray-900">{porEstado[e]?.n ?? 0}</p>
            <p className="text-xs tabular-nums text-gray-600">{fmtPesos(porEstado[e]?.total ?? 0)}</p>
          </li>
        ))}
      </ul>

      {data.estados.length === 0 && data.sin_generar.length === 0 && (
        <Card><CardContent>
          <EmptyState icon={Receipt} title="No hay contratos con tarifa para este mes"
            description="Comercial carga las tarifas por contrato y patente en Comercial → Tarifas de arriendo." />
        </CardContent></Card>
      )}

      {data.estados.length > 0 && (
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <caption className="sr-only">Estados de pago de {nombreMes(periodo)}</caption>
              <thead className="border-b border-gray-200 bg-gray-50 text-left text-xs text-gray-600">
                <tr>
                  <th scope="col" className="px-3 py-2">Contrato</th>
                  <th scope="col" className="hidden px-3 py-2 sm:table-cell">Patentes</th>
                  <th scope="col" className="px-3 py-2 text-right">Total</th>
                  <th scope="col" className="px-3 py-2">Estado</th>
                  <th scope="col" className="px-3 py-2"><span className="sr-only">Abrir</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.estados.map((e) => (
                  <tr key={e.id} className="hover:bg-gray-50">
                    <td className="px-3 py-2">
                      <p className="font-medium text-gray-900">{e.contrato}</p>
                      <p className="text-xs text-gray-600">{e.cliente}</p>
                      {e.n_avisos > 0 && <p className="text-xs font-medium text-amber-800">{e.n_avisos} aviso(s) por revisar</p>}
                    </td>
                    <td className="hidden px-3 py-2 tabular-nums text-gray-700 sm:table-cell">{e.n_patentes}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">{fmtPesos(e.total)}</td>
                    <td className="px-3 py-2">
                      <EstadoEPBadge estado={e.estado} />
                      {e.estado === 'enviado' && <p className="mt-0.5 text-xs text-gray-600">{e.visto_veces ? `Visto ${e.visto_veces} vez/veces` : 'Aún no lo abre'}</p>}
                      {e.estado === 'facturado' && e.folios_softland && <p className="mt-0.5 text-xs text-gray-600">Folio {e.folios_softland.join(', ')}</p>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button size="sm" variant="outline" onClick={() => setAbierto(e.id)} aria-label={`Ver estado de pago ${e.contrato}`}>Ver</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {data.sin_generar.length > 0 && (
        <Card>
          <CardContent>
            <h2 className="text-sm font-semibold text-gray-900">Con tarifa y sin estado de pago en {nombreMes(periodo)}</h2>
            <ul className="mt-2 divide-y divide-gray-100">
              {data.sin_generar.map((c) => (
                <li key={c.contrato_id} className="flex items-center justify-between gap-2 py-2">
                  <span className="text-sm text-gray-800"><b>{c.contrato}</b> · {c.cliente}</span>
                  {data.puede_gestionar && (
                    <BotonNecesitaSenal className={buttonVariants({ size: 'sm', variant: 'outline' })} disabled={ocupado}
                      aria-label={`Generar ${c.contrato}`} onClick={() => pedirGenerar(c.contrato_id)}>
                      Generar
                    </BotonNecesitaSenal>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <p className="flex items-center gap-1.5 text-xs text-gray-600">
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> {ESTADO_EP.enviado.ayuda}. <FileSpreadsheet className="ml-2 h-3.5 w-3.5" aria-hidden="true" /> SICOM no emite facturas: el archivo se carga en Softland.
      </p>

      {abierto && <EstadoPagoDetalle id={abierto} onClose={() => setAbierto(null)} />}

      {pedirUf && (
        <Modal open onClose={() => setPedirUf(null)} title="Valor de la UF" description="Hay tarifas en UF este mes: se convierten a pesos con este valor.">
          <Input label="Valor UF ($)" inputMode="decimal" value={uf} onChange={(e) => setUf(e.target.value)} placeholder="39876,54"
                 helperText="Use el valor del día que acuerda el contrato (normalmente el último día del mes)." />
          <ModalFooter className="-mx-6 -mb-6 mt-4">
            <Button variant="ghost" onClick={() => setPedirUf(null)}>Volver</Button>
            <BotonNecesitaSenal className={buttonVariants({ size: 'md' })} disabled={ocupado}
              onClick={() => {
                const v = Number(uf.replace(/\./g, '').replace(',', '.'))
                if (!(v > 1000)) { toast.error('Escriba el valor de la UF'); return }
                void generar(pedirUf.contratoId, v)
              }}>
              Generar
            </BotonNecesitaSenal>
          </ModalFooter>
        </Modal>
      )}

      {cruce && (
        <Modal open onClose={() => setCruce(null)} title="Cruce con Softland" className="sm:max-w-2xl"
               description={`Facturas emitidas entre ${cruce.desde.split('-').reverse().join('-')} y ${cruce.hasta.split('-').reverse().join('-')}.`}>
          <div className="space-y-4">
            <section aria-label="Estados de pago aprobados">
              <h3 className="text-sm font-semibold text-gray-900">Estados de pago aprobados</h3>
              {cruce.estados.length === 0 && <p className="text-sm text-gray-600">No hay aprobados en el mes.</p>}
              <ul className="mt-1 divide-y divide-gray-100">
                {cruce.estados.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span><b>{e.contrato}</b> · {fmtPesos(e.total)}</span>
                    <span className={e.resultado === 'ok' ? 'text-green-800' : 'font-semibold text-amber-900'}>
                      {e.resultado === 'ok' && `Facturado OK (folio ${e.folios?.join(', ')})`}
                      {e.resultado === 'sin_factura' && 'Sin factura todavía'}
                      {e.resultado === 'de_menos' && `Facturado de menos: ${fmtPesos(e.diferencia)} (folio ${e.folios?.join(', ')})`}
                      {e.resultado === 'de_mas' && `Facturado de más: +${fmtPesos(e.diferencia)} (folio ${e.folios?.join(', ')})`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
            <section aria-label="Facturas sin estado de pago">
              <h3 className="text-sm font-semibold text-gray-900">Facturas sin estado de pago</h3>
              {cruce.facturas_sin_estado.length === 0 && <p className="text-sm text-gray-600">Ninguna.</p>}
              <ul className="mt-1 divide-y divide-gray-100">
                {cruce.facturas_sin_estado.map((f) => (
                  <li key={f.folio} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                    <span>Folio <b>{f.folio}</b> · {f.cliente ?? f.cod_aux}{f.patentes.length ? ` · ${f.patentes.join(', ')}` : ''}</span>
                    <span className="tabular-nums">{fmtPesos(f.monto)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </Modal>
      )}
    </div>
  )
}
