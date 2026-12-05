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
// [MIG768] La UF se toma sola (oficial, carga diaria); solo si falta se pide a
// mano. Lo aprobado sin la HES/OC que exige el cliente NO sale en el archivo.
// Abajo, «Posible ingreso no cobrado»: horas GPS vs lo cobrado por patente.
// ============================================================================

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, FileDown, FileSpreadsheet, GitCompareArrows, Link2, Play, Receipt, TrendingDown } from 'lucide-react'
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
  conciliarEP, esSinUfOficial, exportarEP, fmtPesos, generarEP, generarMesEP, getEstadosPago, getFugaEP, nombreMes,
  SinPermisoEstadoPago, type AlertaFuga, type Conciliacion, type EstadoEP,
} from '@/lib/services/estado-pago'
import { ETIQUETA_FUGA } from '@/lib/finanzas/fuga-ingresos'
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
  const fuga = useQuery({ queryKey: ['estados-pago', 'fuga', periodo], queryFn: () => getFugaEP(periodo), enabled: !!data })

  const porEstado = useMemo(() => {
    const m: Partial<Record<EstadoEP, { n: number; total: number }>> = {}
    for (const e of data?.estados ?? []) {
      const x = (m[e.estado] ??= { n: 0, total: 0 }); x.n += 1; x.total += Number(e.total)
    }
    return m
  }, [data])
  const aprobados = (data?.estados ?? []).filter((e) => e.estado === 'aprobado')
  const listos = aprobados.filter((e) => !(e.referencias_faltan ?? []).length)
  const esperanRef = aprobados.length - listos.length

  async function refrescar() { await qc.invalidateQueries({ queryKey: ['estados-pago'] }) }

  // La UF la pone la base (oficial del día que fija el contrato). Solo si aún no está cargada se pide a mano.
  async function generar(contratoId: string | null, valorUf: number | null) {
    setOcupado(true)
    let faltaUf = false
    try {
      if (contratoId) {
        const r = await generarEP(contratoId, periodo, valorUf)
        toast.success('Estado de pago generado'); setAbierto(r.id)
      } else {
        const r = await generarMesEP(periodo, valorUf)
        toast.success(`${r.generados} estado(s) de pago generados${r.saltados.length ? `; ${r.saltados.length} sin tocar` : ''}`)
        for (const s of r.saltados) toast.info(`${s.contrato}: ${s.motivo}`)
        faltaUf = valorUf == null && r.saltados.some((s) => esSinUfOficial(s.motivo))
      }
      await refrescar()
    } catch (e) {
      const msg = (e as Error).message
      faltaUf = valorUf == null && esSinUfOficial(msg)
      if (!faltaUf) toast.error(msg)
    } finally {
      setOcupado(false)
      setPedirUf(faltaUf ? { contratoId } : null)
    }
  }

  function pedirGenerar(contratoId: string | null) {
    void generar(contratoId, null)
  }

  async function exportar() {
    if (!(await confirmar({
      titulo: `¿Descargar el archivo para Softland (${listos.length})?`,
      mensaje: `Solo los aprobados por el cliente. Columnas en ${NOMBRE_FORMATO}: se cargan en Softland para emitir la factura.`,
      confirmar: 'Sí, descargar',
    }))) return
    setOcupado(true)
    try {
      const r = await exportarEP(listos.map((e) => e.id))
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
          <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'outline' })} disabled={ocupado || listos.length === 0} onClick={() => void exportar()}>
            <FileDown className="h-4 w-4" aria-hidden="true" /> Archivo para Softland ({listos.length})
          </BotonNecesitaSenal>
          <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'ghost' })} disabled={ocupado} onClick={() => void cruzar()}>
            <GitCompareArrows className="h-4 w-4" aria-hidden="true" /> Cruzar con Softland
          </BotonNecesitaSenal>
        </div>
      )}

      {esperanRef > 0 && (
        <p role="status" className="flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {esperanRef} aprobado(s) esperan la HES/OC del cliente: no salen en el archivo para Softland hasta agregarla.
        </p>
      )}
      {data.hay_tarifas_uf && data.uf_fin_mes && (
        <p className="text-xs text-gray-600">
          UF del {data.uf_fin_mes.fecha.split('-').reverse().join('-')}: {data.uf_fin_mes.valor != null
            ? <><b>${Number(data.uf_fin_mes.valor).toLocaleString('es-CL', { minimumFractionDigits: 2 })}</b> (oficial, se carga sola cada día)</>
            : 'aún no publicada; se cargará sola'}.
        </p>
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
                      {(e.referencias_faltan ?? []).length > 0 && (
                        <p className="text-xs font-semibold text-red-800" title={(e.referencias_faltan ?? []).join('; ')}>
                          {(e.referencias_faltan ?? []).some((f) => /HES/.test(f)) ? 'Falta HES' : 'Falta referencia'} del cliente
                        </p>
                      )}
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

      <FugaIngresos alertas={fuga.data?.alertas ?? []} cargando={fuga.isLoading} onAbrir={setAbierto} />

      <p className="flex items-center gap-1.5 text-xs text-gray-600">
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> {ESTADO_EP.enviado.ayuda}. <FileSpreadsheet className="ml-2 h-3.5 w-3.5" aria-hidden="true" /> SICOM no emite facturas: el archivo se carga en Softland.
      </p>

      {abierto && <EstadoPagoDetalle id={abierto} onClose={() => setAbierto(null)} />}

      {pedirUf && (
        <Modal open onClose={() => setPedirUf(null)} title="Falta la UF oficial"
               description="Todavía no está cargada la UF del día que fija el contrato (se carga sola cada mañana). Puede esperar o escribirla a mano.">
          <Input label="Valor UF ($)" inputMode="decimal" value={uf} onChange={(e) => setUf(e.target.value)} placeholder="39876,54"
                 helperText="Queda marcada «a mano» en el estado de pago; luego puede volver a la oficial." />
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

function FugaIngresos({ alertas, cargando, onAbrir }: { alertas: AlertaFuga[]; cargando: boolean; onAbrir: (id: string) => void }) {
  const noCobrado = alertas.filter((a) => a.sentido === 'no_cobrado').reduce((t, a) => t + Number(a.monto_estimado ?? 0), 0)
  return (
    <Card>
      <CardContent>
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <TrendingDown className="h-4 w-4" aria-hidden="true" /> Posible ingreso no cobrado
        </h2>
        <p className="text-xs text-gray-600">Horas del GPS contra lo cobrado, por patente. Revise cada caso: puede corresponder un ajuste o regenerar.</p>
        {cargando && <div className="py-3"><Spinner /></div>}
        {!cargando && alertas.length === 0 && <p className="mt-2 text-sm text-green-800">Sin diferencias entre el GPS y lo cobrado este mes.</p>}
        {alertas.length > 0 && (
          <>
            {noCobrado > 0 && <p className="mt-2 text-sm text-gray-900">Estimado sin cobrar: <b className="tabular-nums">{fmtPesos(noCobrado)}</b> neto.</p>}
            <ul className="mt-2 divide-y divide-gray-100" aria-label="Diferencias GPS vs cobrado">
              {alertas.map((a, i) => (
                <li key={`${a.estado_pago_id}-${a.patente}-${a.tipo}-${i}`} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
                  <div>
                    <p className="text-gray-900"><span className="font-mono font-semibold">{a.patente ?? a.codigo}</span> · {a.contrato} ·{' '}
                      <span className={a.sentido === 'cobrado_de_mas' ? 'font-semibold text-amber-900' : 'font-semibold text-red-800'}>{ETIQUETA_FUGA[a.tipo] ?? a.tipo}</span></p>
                    <p className="text-xs text-gray-600">{a.detalle}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {a.monto_estimado != null && <span className="tabular-nums text-gray-900">{a.monto_estimado > 0 ? '+' : ''}{fmtPesos(a.monto_estimado)}</span>}
                    <Button size="sm" variant="outline" onClick={() => onAbrir(a.estado_pago_id)} aria-label={`Revisar ${a.patente ?? a.codigo} en ${a.contrato}`}>Revisar</Button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  )
}
