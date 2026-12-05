'use client'

// ============================================================================
// Cierre del mes — MIG769
// ----------------------------------------------------------------------------
// Encima de Softland (que sigue siendo el libro oficial): una lista de 5
// ítems con su estado calculado desde los módulos de SICOM y la firma de quién
// los revisó. Abierto → En revisión → Cerrado. Quien prepara o firma NO
// aprueba: lo aprueba otra persona y en ese momento se congela la foto del
// resultado por equipo. Reabrir exige motivo y queda en la bitácora.
// Todo botón exige señal (control contable).
// ============================================================================

import { useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, CheckCircle2, CircleDashed, Lock, Send, ShieldCheck, Undo2, Unlock } from 'lucide-react'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Input } from '@/components/ui/input'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Button, buttonVariants } from '@/components/ui/button'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { useConfirm } from '@/contexts/confirm-context'
import { useToast } from '@/contexts/toast-context'
import { cn } from '@/lib/utils'
import { nombreMes } from '@/lib/services/estado-pago'
import {
  aprobarCierre, devolverCierre, enviarRevision, ESTADO_CIERRE, firmarItem, getCierre, ITEMS, quitarFirma, reabrirCierre,
  SinPermisoResultado, type EstadoCalculado, type FilaItem,
} from '@/lib/services/resultado-cierre'
import { hitosCierre } from '@/lib/finanzas/calendario-cierre'

function mesAnterior(): string {
  const d = new Date()
  d.setDate(1); d.setMonth(d.getMonth() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}
function hoyChile(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date())
}
const fechaHora = (s: string) => new Date(s).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' })
const fecha = (s: string) => s.slice(0, 10).split('-').reverse().join('-')

const CALC: Record<EstadoCalculado, { etiqueta: string; clase: string }> = {
  ok: { etiqueta: 'OK', clase: 'bg-green-100 text-green-900' },
  pendiente: { etiqueta: 'Pendiente', clase: 'bg-red-100 text-red-900' },
  revisar: { etiqueta: 'Revisar', clase: 'bg-amber-100 text-amber-900' },
  sin_datos: { etiqueta: 'Sin datos', clase: 'bg-gray-100 text-gray-800' },
}

const EVENTO: Record<string, string> = {
  firmado: 'firmó', firma_quitada: 'quitó la firma de', enviado: 'envió a revisión',
  aprobado: 'aprobó y cerró el mes', devuelto: 'devolvió a abierto', reabierto: 'reabrió el mes',
}

type Pedir = null | { tipo: 'firmar'; fila: FilaItem } | { tipo: 'devolver' } | { tipo: 'reabrir' }

export default function CierrePage() {
  useRequireAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const confirmar = useConfirm()
  const [periodo, setPeriodo] = useState(mesAnterior)
  const [pedir, setPedir] = useState<Pedir>(null)
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const { data, isLoading, error } = useQuery({ queryKey: ['cierre', periodo], queryFn: () => getCierre(periodo) })

  async function hacer(fn: () => Promise<unknown>, ok: string) {
    setOcupado(true)
    try {
      await fn()
      toast.success(ok)
      setPedir(null); setTexto('')
      await qc.invalidateQueries({ queryKey: ['cierre'] })
      await qc.invalidateQueries({ queryKey: ['resultado'] })
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }

  if (isLoading) return <div className="flex justify-center py-16"><Spinner /></div>
  if (error instanceof SinPermisoResultado) {
    return <Card><CardContent className="py-10 text-center text-sm text-gray-700">No tiene permiso para ver el cierre del mes. Pídalo a administración.</CardContent></Card>
  }
  if (error || !data) {
    return <Card><CardContent className="py-10 text-center text-sm text-red-700">No se pudo cargar: {(error as Error)?.message}</CardContent></Card>
  }

  const abierto = data.estado === 'abierto'
  const firmados = data.items.filter((i) => i.firmado_at).length
  const hitos = hitosCierre(periodo, hoyChile())
  const est = ESTADO_CIERRE[data.estado]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Cierre del mes</h1>
          <p className="text-sm text-gray-600">Revisar, firmar y cerrar el mes en SICOM. Softland sigue siendo el libro oficial: aquí se certifica que todo cuadra con él.</p>
        </div>
        <div className="w-44">
          <Input label="Mes" type="month" value={periodo.slice(0, 7)} onChange={(e) => e.target.value && setPeriodo(`${e.target.value}-01`)} />
        </div>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-gray-600">{nombreMes(periodo)}</p>
            <p className="mt-0.5 flex items-center gap-2">
              <span className={cn('rounded-full px-2.5 py-0.5 text-sm font-semibold', est.clase)} data-testid="estado-cierre">{est.etiqueta}</span>
              <span className="text-sm text-gray-700">{firmados} de 5 ítems firmados</span>
            </p>
            {data.preparado_por && <p className="mt-1 text-xs text-gray-600">Preparó: {data.preparado_por}{data.enviado_at ? ` · ${fechaHora(data.enviado_at)}` : ''}</p>}
            {data.aprobado_por && <p className="text-xs text-gray-600">Aprobó: {data.aprobado_por}{data.cerrado_at ? ` · ${fechaHora(data.cerrado_at)}` : ''}</p>}
            {data.reaperturas > 0 && <p className="text-xs text-amber-900">Reabierto {data.reaperturas} vez/veces (ver bitácora)</p>}
          </div>
          {data.puede_operar && (
            <div className="flex flex-wrap gap-2">
              {abierto && (
                <BotonNecesitaSenal className={buttonVariants({ size: 'md' })} disabled={ocupado || firmados < 5}
                  onClick={async () => {
                    if (!(await confirmar({ titulo: '¿Enviar el cierre a revisión?', mensaje: 'Otra persona lo revisa y lo aprueba. Mientras tanto las firmas no se cambian.', confirmar: 'Sí, enviar' }))) return
                    void hacer(() => enviarRevision(periodo), 'Enviado a revisión')
                  }}>
                  <Send className="h-4 w-4" aria-hidden="true" /> Enviar a revisión
                </BotonNecesitaSenal>
              )}
              {data.estado === 'en_revision' && data.puede_aprobar && (
                <>
                  <BotonNecesitaSenal className={buttonVariants({ size: 'md' })} disabled={ocupado}
                    onClick={async () => {
                      if (!(await confirmar({ titulo: `¿Aprobar y cerrar ${nombreMes(periodo)}?`, mensaje: 'Se guarda la foto del resultado por equipo: desde ahora esas cifras no cambian, aunque Softland traiga algo nuevo. Para cambiarlas habrá que reabrir con motivo.', confirmar: 'Sí, aprobar y cerrar' }))) return
                      void hacer(() => aprobarCierre(periodo), 'Mes cerrado')
                    }}>
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Aprobar y cerrar
                  </BotonNecesitaSenal>
                  <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'outline' })} disabled={ocupado} onClick={() => setPedir({ tipo: 'devolver' })}>
                    <Undo2 className="h-4 w-4" aria-hidden="true" /> Devolver
                  </BotonNecesitaSenal>
                </>
              )}
              {data.estado === 'cerrado' && (
                <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'outline' })} disabled={ocupado} onClick={() => setPedir({ tipo: 'reabrir' })}>
                  <Unlock className="h-4 w-4" aria-hidden="true" /> Reabrir
                </BotonNecesitaSenal>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {data.estado === 'en_revision' && data.yo_prepare && (
        <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Usted preparó o firmó este cierre: lo aprueba otra persona con permiso de finanzas.
        </p>
      )}
      {data.estado === 'cerrado' && (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">
          <Lock className="h-4 w-4" aria-hidden="true" /> Mes cerrado. <Link href="/dashboard/gerencia/resultado" className="font-medium underline">Ver el resultado congelado</Link>
        </p>
      )}

      <Card>
        <CardContent className="p-0">
          <h2 className="px-4 pt-4 text-sm font-semibold text-gray-900">Lista del cierre</h2>
          <ol className="divide-y divide-gray-100">
            {data.items.map((f, i) => {
              const def = ITEMS[f.item]
              const calc = CALC[f.calculado.estado]
              return (
                <li key={f.item} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3" aria-label={def.titulo}>
                  <div className="flex min-w-0 flex-1 gap-3">
                    {f.firmado_at
                      ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-700" aria-hidden="true" />
                      : <CircleDashed className="mt-0.5 h-5 w-5 shrink-0 text-gray-400" aria-hidden="true" />}
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900">{i + 1}. {def.titulo}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm">
                        <span className={cn('rounded px-1.5 py-0.5 text-xs font-semibold', calc.clase)}>{calc.etiqueta}</span>
                        <span className="text-gray-700">{f.calculado.texto}</span>
                      </p>
                      <p className="text-xs text-gray-600">Se calcula desde <Link href={def.href} className="underline">{def.donde}</Link></p>
                      {f.firmado_at && (
                        <p className="mt-1 text-xs text-gray-700">
                          Firmado por <b>{f.firmado_por}</b> · {fechaHora(f.firmado_at)}{f.nota ? ` · «${f.nota}»` : ''}
                        </p>
                      )}
                    </div>
                  </div>
                  {data.puede_operar && abierto && (
                    f.firmado_at ? (
                      <BotonNecesitaSenal className={buttonVariants({ size: 'sm', variant: 'ghost' })} disabled={ocupado}
                        aria-label={`Quitar firma: ${def.titulo}`}
                        onClick={() => void hacer(() => quitarFirma(periodo, f.item), 'Firma quitada')}>
                        Quitar firma
                      </BotonNecesitaSenal>
                    ) : (
                      <BotonNecesitaSenal className={buttonVariants({ size: 'sm', variant: 'outline' })} disabled={ocupado}
                        aria-label={`Firmar: ${def.titulo}`}
                        onClick={() => { setTexto(''); setPedir({ tipo: 'firmar', fila: f }) }}>
                        Firmar
                      </BotonNecesitaSenal>
                    )
                  )}
                </li>
              )
            })}
          </ol>
        </CardContent>
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        <Card><CardContent>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900"><CalendarClock className="h-4 w-4" aria-hidden="true" /> Calendario Chile (aprox.)</h2>
          <ul className="mt-2 divide-y divide-gray-100 text-sm" aria-label="Fechas legales del cierre">
            {hitos.map((h) => (
              <li key={h.clave} className="flex items-start justify-between gap-2 py-2">
                <span>
                  <span className="font-medium text-gray-900">{h.titulo}</span>
                  <span className="block text-xs text-gray-600">{h.detalle}</span>
                </span>
                <span className={cn('whitespace-nowrap text-right text-sm tabular-nums',
                  h.estado === 'vencido' ? 'text-gray-500' : h.estado === 'pronto' ? 'font-semibold text-amber-900' : 'text-gray-800')}>
                  {fecha(h.fecha)}
                  <span className="block text-xs">{h.dias < 0 ? 'ya pasó' : h.dias === 0 ? 'hoy' : `en ${h.dias} día(s)`}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-gray-500">Recordatorio. Confirme feriados y plazos con su contador.</p>
        </CardContent></Card>

        <Card><CardContent>
          <h2 className="text-sm font-semibold text-gray-900">Bitácora</h2>
          {data.eventos.length === 0 ? <p className="mt-2 text-sm text-gray-600">Sin movimientos todavía.</p> : (
            <ul className="mt-2 max-h-72 divide-y divide-gray-100 overflow-y-auto text-sm" aria-label="Bitácora del cierre">
              {data.eventos.map((e, i) => (
                <li key={i} className="py-1.5">
                  <span className="font-medium text-gray-900">{e.actor ?? 'Sistema'}</span>{' '}
                  {EVENTO[e.evento] ?? e.evento}{e.item ? ` «${ITEMS[e.item as keyof typeof ITEMS]?.titulo ?? e.item}»` : ''}
                  {e.detalle && <span className="block text-xs text-gray-700">Motivo / nota: {e.detalle}</span>}
                  <span className="block text-xs text-gray-500">{fechaHora(e.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent></Card>
      </div>

      {pedir && (
        <Modal open onClose={() => setPedir(null)}
          title={pedir.tipo === 'firmar' ? `Firmar: ${ITEMS[pedir.fila.item].titulo}` : pedir.tipo === 'devolver' ? 'Devolver a abierto' : `Reabrir ${nombreMes(periodo)}`}
          description={pedir.tipo === 'firmar'
            ? (pedir.fila.calculado.estado === 'ok' ? 'El sistema lo ve OK. Puede agregar una nota.' : `El sistema no lo ve OK (${pedir.fila.calculado.texto}): explique por qué lo firma.`)
            : pedir.tipo === 'devolver' ? 'Vuelve a quien prepara para corregir. Escriba qué falta.'
            : 'Las firmas se borran y la foto actual queda guardada en la bitácora. Escriba el motivo.'}>
          <Input label={pedir.tipo === 'firmar' ? 'Nota' : 'Motivo'} value={texto} onChange={(e) => setTexto(e.target.value)}
                 placeholder={pedir.tipo === 'reabrir' ? 'Llegó una factura atrasada del mes' : ''} />
          <ModalFooter className="-mx-6 -mb-6 mt-4">
            <Button variant="ghost" onClick={() => setPedir(null)}>Volver</Button>
            <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: pedir.tipo === 'reabrir' ? 'danger' : 'primary' })} disabled={ocupado}
              onClick={() => {
                const t = texto.trim()
                if (pedir.tipo === 'firmar') {
                  if (pedir.fila.calculado.estado !== 'ok' && t.length < 5) { toast.error('Escriba una nota (mínimo 5 letras)'); return }
                  void hacer(() => firmarItem(periodo, pedir.fila.item, t || null), 'Ítem firmado')
                } else if (pedir.tipo === 'devolver') {
                  if (t.length < 5) { toast.error('Escriba el motivo'); return }
                  void hacer(() => devolverCierre(periodo, t), 'Devuelto a abierto')
                } else {
                  if (t.length < 10) { toast.error('Escriba el motivo (mínimo 10 letras)'); return }
                  void hacer(() => reabrirCierre(periodo, t), 'Mes reabierto')
                }
              }}>
              {pedir.tipo === 'firmar' ? 'Firmar' : pedir.tipo === 'devolver' ? 'Devolver' : 'Reabrir'}
            </BotonNecesitaSenal>
          </ModalFooter>
        </Modal>
      )}
    </div>
  )
}
