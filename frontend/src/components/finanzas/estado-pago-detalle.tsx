'use client'

// Detalle de un estado de pago (MIG764): líneas por patente con los días
// contados, avisos, ajustes con motivo, enviar el link al cliente (copiar o
// abrir el correo ya escrito — SICOM no envía correos de cobro), retirar,
// anular y el historial. Todo lo que toca dinero exige señal.
// [MIG768] Referencias del cliente (HES/OC: sin ellas no sale el archivo) y la
// UF usada (oficial automática o a mano con motivo).

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Copy, History, Link2, Mail, MessageSquareWarning, Plus, RefreshCw, Trash2, Undo2, XCircle } from 'lucide-react'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { useConfirm } from '@/contexts/confirm-context'
import { useToast } from '@/contexts/toast-context'
import { cn } from '@/lib/utils'
import { EstadoEPBadge, LineasPorPatente, Totales, type LineaVista } from './estado-pago-lineas'
import { ReferenciasEP, UfEP } from './estado-pago-referencias'
import {
  agregarAjusteEP, anularEP, enviarEP, fmtPesos, generarEP, getDetalleEP, linkEstadoPago, mailtoEstadoPago,
  nombreMes, quitarAjusteEP, retirarEP, type DetalleEP,
} from '@/lib/services/estado-pago'

const EVENTO: Record<string, string> = {
  generado: 'Generado', regenerado: 'Regenerado', ajuste: 'Ajuste', ajuste_quitado: 'Ajuste quitado', enviado: 'Enviado al cliente',
  visto: 'El cliente lo abrió', aprobado: 'Aprobado por el cliente', observado: 'Observado por el cliente', retirado: 'Retirado',
  anulado: 'Anulado', exportado: 'Archivo para Softland', facturado: 'Facturado en Softland',
  uf_cambiada: 'UF cambiada', referencia: 'Referencia agregada', referencia_quitada: 'Referencia quitada',
}

export function EstadoPagoDetalle({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const confirmar = useConfirm()
  const { data: d, isLoading, error } = useQuery({ queryKey: ['estado-pago', id], queryFn: () => getDetalleEP(id) })
  const [link, setLink] = useState<{ url: string; vence: string } | null>(null)
  const [ajuste, setAjuste] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [anular, setAnular] = useState<string | null>(null)

  async function refrescar() {
    await Promise.all([qc.invalidateQueries({ queryKey: ['estado-pago', id] }), qc.invalidateQueries({ queryKey: ['estados-pago'] })])
  }
  /** true si salió bien: quien llama solo cierra su formulario entonces (si falla, no se pierde lo escrito). */
  async function correr(fn: () => Promise<unknown>, ok: string): Promise<boolean> {
    setOcupado(true)
    try { await fn(); toast.success(ok); await refrescar(); return true } catch (e) { toast.error((e as Error).message); return false } finally { setOcupado(false) }
  }

  async function enviar(d: DetalleEP) {
    const reemplaza = d.estado === 'enviado'
    if (!(await confirmar({
      titulo: reemplaza ? '¿Generar un link nuevo?' : '¿Enviar al cliente?',
      mensaje: reemplaza ? 'El link anterior deja de funcionar.' : `Se crea un link para que el cliente revise y apruebe ${fmtPesos(d.total)}.`,
      confirmar: reemplaza ? 'Sí, link nuevo' : 'Sí, crear link',
    }))) return
    setOcupado(true)
    try {
      const r = await enviarEP(d.id)
      setLink({ url: linkEstadoPago(r.token), vence: r.vence })
      toast.success('Link creado. Cópielo o ábralo en su correo.')
      await refrescar()
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }

  async function copiar() {
    if (!link) return
    try { await navigator.clipboard.writeText(link.url); toast.success('Link copiado') } catch { toast.warning('No se pudo copiar; selecciónelo a mano') }
  }

  return (
    <Modal open onClose={onClose} title={d ? `${d.contrato} · ${nombreMes(d.periodo)}` : 'Estado de pago'}
           description={d ? d.cliente ?? undefined : undefined} className="sm:max-w-3xl">
      {isLoading && <div className="flex justify-center py-10"><Spinner /></div>}
      {error && <p className="text-sm text-red-700">{(error as Error).message}</p>}
      {d && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <EstadoEPBadge estado={d.estado} />
            <span className="text-xs text-gray-600">Versión {d.version} · generado {new Date(d.generado_at).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}</span>
            {d.cod_aux ? <span className="text-xs text-gray-600">· Softland {d.cod_aux}{d.rut ? ` (${d.rut})` : ''}</span> : null}
          </div>

          {d.estado === 'observado' && d.respuesta_comentario && (
            <div role="status" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <MessageSquareWarning className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p><b>{d.respuesta_nombre}</b> observó: «{d.respuesta_comentario}». Corrija (ajuste o regenerar) y vuelva a enviar.</p>
            </div>
          )}
          {d.estado === 'aprobado' && (
            <p role="status" className="rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-900">
              Aprobado por <b>{d.aprobado_por_nombre}</b> el {d.aprobado_at ? new Date(d.aprobado_at).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : ''}.
              {(d.referencias_faltan ?? []).length > 0 ? ' Falta la referencia del cliente (abajo): sin ella no sale en el archivo para Softland.'
                : d.exportado_at ? ' Ya salió en el archivo para Softland.' : ' Falta exportarlo al archivo para Softland.'}
            </p>
          )}
          {d.estado === 'facturado' && (
            <p role="status" className="rounded-lg border border-pillado-green-300 bg-pillado-green-50 p-3 text-sm text-pillado-green-900">
              Factura(s) {d.folios_softland?.join(', ')} por {fmtPesos(d.facturado_monto)}
              {d.facturado_monto != null && Math.abs(d.facturado_monto - d.total) > 2 ? ` — diferencia ${fmtPesos(d.facturado_monto - d.total)}` : ''}.
            </p>
          )}

          {d.avisos.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-900"><AlertTriangle className="h-4 w-4" aria-hidden="true" /> Revise antes de enviar</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-amber-900">
                {d.avisos.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </div>
          )}

          <LineasPorPatente
            lineas={d.lineas.map<LineaVista>((l) => ({
              ...l, dias_codigo: l.origen?.dias_codigo ?? null, fechas_indisponibles: l.origen?.fechas_indisponibles ?? null,
            }))}
            accion={(l) => d.puede_gestionar && !l.automatica && (d.estado === 'borrador' || d.estado === 'observado') ? (
              <BotonNecesitaSenal aria-label={`Quitar ajuste ${l.motivo ?? ''}`} disabled={ocupado}
                className="rounded p-1 text-gray-500 hover:bg-red-50 hover:text-red-700"
                onClick={async () => {
                  if (await confirmar({ titulo: '¿Quitar este ajuste?', mensaje: `${l.glosa}: ${l.motivo}`, peligro: true, confirmar: 'Sí, quitar' })) {
                    void correr(() => quitarAjusteEP(l.id!), 'Ajuste quitado')
                  }
                }}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </BotonNecesitaSenal>
            ) : null}
          />
          {d.lineas.length === 0 && <p className="text-sm text-gray-600">Sin líneas.</p>}

          <Totales neto={d.neto} iva={d.iva} total={d.total} />
          <UfEP d={d} onCambio={refrescar} />
          <ReferenciasEP d={d} onCambio={refrescar} />

          {ajuste && <FormAjuste d={d} onListo={async () => { setAjuste(false); await refrescar() }} onCancelar={() => setAjuste(false)} />}

          {anular !== null && (
            <fieldset className="space-y-2 rounded-lg border border-red-300 bg-red-50 p-3">
              <legend className="px-1 text-sm font-semibold text-red-900">Anular estado de pago</legend>
              <Input label="Motivo (queda en el historial)" value={anular} onChange={(e) => setAnular(e.target.value)} />
              <div className="flex gap-2">
                <BotonNecesitaSenal className={buttonVariants({ size: 'sm', variant: 'danger' })} disabled={ocupado || anular.trim().length < 5}
                  onClick={async () => {
                    if (await confirmar({ titulo: '¿Anular el estado de pago?', mensaje: 'Queda sin efecto; puede generar uno nuevo para el mes.', peligro: true, confirmar: 'Sí, anular' })) {
                      if (await correr(() => anularEP(d.id, anular.trim()), 'Anulado')) setAnular(null)
                    }
                  }}>Anular</BotonNecesitaSenal>
                <Button size="sm" variant="ghost" onClick={() => setAnular(null)}>Volver</Button>
              </div>
            </fieldset>
          )}

          {link && (
            <div className="space-y-2 rounded-lg border border-blue-300 bg-blue-50 p-3">
              <p className="text-sm font-semibold text-blue-900">Link para el cliente (vigente hasta {new Date(link.vence).toLocaleDateString('es-CL')})</p>
              <input readOnly value={link.url} aria-label="Link del estado de pago" onFocus={(e) => e.currentTarget.select()}
                     className="w-full rounded border border-blue-300 bg-white px-2 py-2 font-mono text-xs text-gray-900" />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={copiar}><Copy className="h-4 w-4" aria-hidden="true" /> Copiar link</Button>
                <a className={buttonVariants({ size: 'sm', variant: 'outline' })}
                   href={mailtoEstadoPago({ email: d.contacto_email, contacto: d.contacto_nombre, cliente: d.cliente, periodo: d.periodo,
                                            total: d.total, link: link.url, vence: link.vence })}>
                  <Mail className="h-4 w-4" aria-hidden="true" /> Abrir correo
                </a>
              </div>
              <p className="text-xs text-blue-900">Por seguridad el link se muestra solo ahora. Si lo pierde, genere uno nuevo (el anterior deja de servir).</p>
            </div>
          )}

          <details className="rounded-lg border border-gray-200 p-3">
            <summary className="flex cursor-pointer items-center gap-1.5 text-sm font-medium text-gray-800"><History className="h-4 w-4" aria-hidden="true" /> Historial</summary>
            <ol className="mt-2 space-y-1 text-xs text-gray-700">
              {d.eventos.map((e, i) => (
                <li key={i}><span className="tabular-nums text-gray-500">{new Date(e.at).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}</span>
                  {' · '}<b>{EVENTO[e.evento] ?? e.evento}</b>{e.detalle ? ` · ${e.detalle}` : ''}{e.actor ? ` · ${e.actor}` : ''}</li>
              ))}
            </ol>
          </details>
        </div>
      )}
      {d?.puede_gestionar && (
        <ModalFooter className="-mx-6 -mb-6 mt-4 flex-wrap justify-start">
          {(d.estado === 'borrador' || d.estado === 'observado') && (
            <>
              <BotonNecesitaSenal className={buttonVariants({ size: 'md' })} disabled={ocupado} onClick={() => void enviar(d)}>
                <Link2 className="h-4 w-4" aria-hidden="true" /> Enviar al cliente
              </BotonNecesitaSenal>
              <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'outline' })} disabled={ocupado} onClick={() => setAjuste(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Ajuste
              </BotonNecesitaSenal>
              <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'ghost' })} disabled={ocupado}
                onClick={async () => {
                  if (await confirmar({ titulo: '¿Recalcular con los datos de hoy?', mensaje: 'Se rehacen las líneas automáticas; los ajustes manuales se conservan.', confirmar: 'Sí, recalcular' })) {
                    void correr(() => generarEP(d.contrato_id, d.periodo, null), 'Recalculado')
                  }
                }}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" /> Recalcular
              </BotonNecesitaSenal>
            </>
          )}
          {d.estado === 'enviado' && (
            <>
              <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'outline' })} disabled={ocupado} onClick={() => void enviar(d)}>
                <Link2 className="h-4 w-4" aria-hidden="true" /> Link nuevo
              </BotonNecesitaSenal>
              <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'ghost' })} disabled={ocupado}
                onClick={async () => {
                  if (await confirmar({ titulo: '¿Retirar el envío?', mensaje: 'Vuelve a borrador y el link deja de funcionar.', confirmar: 'Sí, retirar' })) {
                    void correr(() => retirarEP(d.id), 'Retirado: volvió a borrador')
                  }
                }}>
                <Undo2 className="h-4 w-4" aria-hidden="true" /> Retirar
              </BotonNecesitaSenal>
            </>
          )}
          {d.estado !== 'facturado' && d.estado !== 'anulado' && (
            <BotonNecesitaSenal className={cn(buttonVariants({ size: 'md', variant: 'ghost' }), 'text-red-700 hover:bg-red-50')} disabled={ocupado}
              onClick={() => setAnular('')}>
              <XCircle className="h-4 w-4" aria-hidden="true" /> Anular
            </BotonNecesitaSenal>
          )}
        </ModalFooter>
      )}
    </Modal>
  )
}

function FormAjuste({ d, onListo, onCancelar }: { d: DetalleEP; onListo: () => Promise<void>; onCancelar: () => void }) {
  const toast = useToast()
  const [tipo, setTipo] = useState<'descuento' | 'cargo'>('descuento')
  const [monto, setMonto] = useState('')
  const [motivo, setMotivo] = useState('')
  const [activo, setActivo] = useState('')
  const [guardando, setGuardando] = useState(false)
  const patentes = Array.from(new Map(d.lineas.filter((l) => l.activo_id).map((l) => [l.activo_id!, l.patente ?? ''])).entries())
  const valor = Number(monto.replace(/\./g, '').replace(',', '.'))

  async function guardar() {
    if (!(valor > 0)) { toast.error('Escriba el monto'); return }
    if (motivo.trim().length < 5) { toast.error('Escriba el motivo (lo verá el cliente)'); return }
    setGuardando(true)
    try {
      await agregarAjusteEP(d.id, tipo === 'descuento' ? -valor : valor, motivo.trim(), activo || null,
                            tipo === 'descuento' ? 'Descuento' : 'Cargo adicional')
      toast.success('Ajuste agregado')
      await onListo()
    } catch (e) { toast.error((e as Error).message) } finally { setGuardando(false) }
  }

  return (
    <fieldset className="space-y-3 rounded-lg border border-gray-300 p-3">
      <legend className="px-1 text-sm font-semibold text-gray-900">Ajuste manual</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        <Select label="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value as 'descuento' | 'cargo')}
                options={[{ value: 'descuento', label: 'Descuento (resta)' }, { value: 'cargo', label: 'Cargo (suma)' }]} />
        <Input label="Monto neto ($)" inputMode="numeric" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="50000" />
        <Select label="Patente" value={activo} onChange={(e) => setActivo(e.target.value)}
                options={[{ value: '', label: 'General (sin patente)' }, ...patentes.map(([id, p]) => ({ value: id, label: p }))]} />
      </div>
      <Input label="Motivo (lo verá el cliente)" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: descuento acordado por demora en la entrega" />
      <div className="flex gap-2">
        <BotonNecesitaSenal className={buttonVariants({ size: 'sm' })} disabled={guardando} onClick={() => void guardar()}>Agregar ajuste</BotonNecesitaSenal>
        <Button size="sm" variant="ghost" onClick={onCancelar}>Cancelar</Button>
      </div>
    </fieldset>
  )
}
