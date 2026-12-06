'use client'

// ============================================================================
// Acciones de cobranza (MIG763): registrar gestión, promesa de pago y preparar
// correo. Registrar exige señal (es dinero: no se encola). «Preparar correo» NO
// envía nada: arma el borrador con la plantilla Pillado para copiarlo o abrirlo
// en el correo del usuario (mailto:).
// ============================================================================

import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Mail, ExternalLink } from 'lucide-react'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { useToast } from '@/contexts/toast-context'
import { useConfirm } from '@/contexts/confirm-context'
import { useAuth } from '@/contexts/auth-context'
import { fmtClp } from '@/lib/costos-operacion'
import type { DocumentoCxc } from '@/lib/services/cxc'
import {
  armarCorreoCobranza, getFicha360, registrarGestion, registrarPromesa, hoyChile, sumarDias,
  ETIQUETA_GESTION, type TipoGestion,
} from '@/lib/services/cobranza'

export type AccionCobranza = { tipo: 'gestion' | 'promesa' | 'correo'; codAux: string; cliente: string }

const CLASE_PRIMARIO =
  'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg bg-pillado-green-600 px-6 text-base font-medium text-white hover:bg-pillado-green-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-2 disabled:opacity-50'

const CANALES: Exclude<TipoGestion, 'promesa'>[] = ['llamada', 'correo', 'whatsapp', 'nota']

/**
 * [E2E exigente] Un doble clic mandaba DOS veces la promesa o la gestión: `isPending`
 * recién deshabilita el botón en el render siguiente y el segundo clic llega antes.
 * Este candado se cierra en el mismo clic y se abre cuando el servidor contesta.
 */
export function useUnaVez() {
  const ocupado = useRef(false)
  return (enviar: (fin: { onSettled: () => void }) => void) => {
    if (ocupado.current) return
    ocupado.current = true
    enviar({ onSettled: () => { ocupado.current = false } })
  }
}

/** Invalida todo lo de cobranza tras registrar (la caché dura 5 min). */
function useRefrescarCobranza() {
  const qc = useQueryClient()
  return (codAux: string) => {
    void qc.invalidateQueries({ queryKey: ['cobranza-hoy'] })
    void qc.invalidateQueries({ queryKey: ['cobranza-ficha', codAux] })
    void qc.invalidateQueries({ queryKey: ['cobranza-flujo-caja'] })
  }
}

function Canal({ valor, onChange }: { valor: Exclude<TipoGestion, 'promesa'>; onChange: (v: Exclude<TipoGestion, 'promesa'>) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 block text-sm font-medium text-gray-700">¿Cómo fue el contacto?</legend>
      <div className="flex flex-wrap gap-2">
        {CANALES.map((c) => (
          <label key={c} className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${valor === c ? 'border-pillado-green-600 bg-pillado-green-50 font-medium text-pillado-green-800' : 'border-gray-300 text-gray-700'}`}>
            <input type="radio" name="canal" value={c} checked={valor === c} onChange={() => onChange(c)} className="h-4 w-4 accent-pillado-green-600" />
            {ETIQUETA_GESTION[c]}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function RegistrarGestionModal({ codAux, cliente, onClose }: { codAux: string; cliente: string; onClose: () => void }) {
  const toast = useToast()
  const refrescar = useRefrescarCobranza()
  const [tipo, setTipo] = useState<Exclude<TipoGestion, 'promesa'>>('llamada')
  const [texto, setTexto] = useState('')
  const [folio, setFolio] = useState('')
  const m = useMutation({
    mutationFn: () => registrarGestion({ codAux, tipo, texto: texto.trim(), folio: folio ? Number(folio) : null }),
    onSuccess: () => { toast.success('Gestión registrada.'); refrescar(codAux); onClose() },
    onError: (e: Error) => toast.error(`No se pudo registrar: ${e.message}`),
  })
  const unaVez = useUnaVez()
  const textoId = 'gestion-texto'
  return (
    <Modal open onClose={onClose} title={`Registrar gestión — ${cliente}`} className="sm:max-w-lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (texto.trim()) unaVez((fin) => m.mutate(undefined, fin)) }}>
        <Canal valor={tipo} onChange={setTipo} />
        <div>
          <label htmlFor={textoId} className="mb-1.5 block text-sm font-medium text-gray-700">¿Qué pasó?</label>
          <textarea id={textoId} required value={texto} onChange={(e) => setTexto(e.target.value)} rows={4} maxLength={2000}
                    placeholder="Ej.: habló con tesorería, la factura está en revisión, llamar el jueves"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-pillado-green-600 focus:outline-none focus:ring-2 focus:ring-pillado-green-600/40" />
        </div>
        <Input label="Folio de la factura (opcional)" inputMode="numeric" value={folio}
               onChange={(e) => setFolio(e.target.value.replace(/\D/g, ''))} />
        <ModalFooter className="-mx-6 -mb-6 mt-6">
          <Button type="button" variant="ghost" size="lg" onClick={onClose}>Cancelar</Button>
          <BotonNecesitaSenal type="submit" disabled={!texto.trim() || m.isPending} className={CLASE_PRIMARIO}>
            {m.isPending ? 'Guardando…' : 'Guardar gestión'}
          </BotonNecesitaSenal>
        </ModalFooter>
      </form>
    </Modal>
  )
}

export function PromesaModal({ codAux, cliente, documentos, promesaVigente, onClose }: {
  codAux: string
  cliente: string
  documentos: Pick<DocumentoCxc, 'folio' | 'saldo' | 'vence' | 'estado' | 'dias_vencida'>[]
  promesaVigente?: { monto: number; fecha: string } | null
  onClose: () => void
}) {
  const toast = useToast()
  const confirmar = useConfirm()
  const refrescar = useRefrescarCobranza()
  const abiertas = useMemo(() => documentos.filter((d) => d.saldo > 0)
    .sort((a, b) => (a.vence ?? '').localeCompare(b.vence ?? '')), [documentos])
  const [sel, setSel] = useState<number[]>(() => abiertas.filter((d) => d.estado === 'vencida').map((d) => d.folio))
  const sugerido = abiertas.filter((d) => sel.includes(d.folio)).reduce((s, d) => s + d.saldo, 0)
  const [monto, setMonto] = useState<string>(sugerido ? String(Math.round(sugerido)) : '')
  const hoy = hoyChile()
  const [fecha, setFecha] = useState(sumarDias(hoy, 7))
  const [canal, setCanal] = useState<Exclude<TipoGestion, 'promesa'>>('llamada')
  const [texto, setTexto] = useState('')

  const toggle = (folio: number) => {
    const nuevo = sel.includes(folio) ? sel.filter((f) => f !== folio) : [...sel, folio]
    setSel(nuevo)
    const s = abiertas.filter((d) => nuevo.includes(d.folio)).reduce((acc, d) => acc + d.saldo, 0)
    setMonto(s ? String(Math.round(s)) : '')
  }

  const m = useMutation({
    mutationFn: () => registrarPromesa({ codAux, monto: Number(monto), fecha, canal, texto: texto.trim() || undefined, folios: sel }),
    onSuccess: () => { toast.success('Promesa registrada. Se marcará cumplida sola cuando Softland muestre el pago.'); refrescar(codAux); onClose() },
    onError: (e: Error) => toast.error(`No se pudo registrar la promesa: ${e.message}`),
  })

  const unaVez = useUnaVez()
  const montoNum = Number(monto)
  const valido = montoNum > 0 && fecha >= hoy

  const guardar = async () => {
    if (!valido) return
    if (promesaVigente && !(await confirmar({
      titulo: '¿Reemplazar la promesa anterior?',
      mensaje: `Ya prometió ${fmtClp(promesaVigente.monto)} para el ${promesaVigente.fecha.split('-').reverse().join('-')}. La nueva la reemplaza.`,
      confirmar: 'Sí, reemplazar',
    }))) return
    unaVez((fin) => m.mutate(undefined, fin))
  }

  return (
    <Modal open onClose={onClose} title={`Promesa de pago — ${cliente}`} className="sm:max-w-lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void guardar() }}>
        {abiertas.length > 0 && (
          <fieldset>
            <legend className="mb-1.5 block text-sm font-medium text-gray-700">¿Qué facturas cubre?</legend>
            <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-gray-200 p-2">
              {abiertas.map((d) => (
                <li key={d.folio}>
                  <label className="flex min-h-[40px] cursor-pointer items-center gap-3 rounded px-2 text-sm hover:bg-gray-50">
                    <input type="checkbox" checked={sel.includes(d.folio)} onChange={() => toggle(d.folio)} className="h-4 w-4 accent-pillado-green-600" />
                    <span className="font-mono text-xs">Folio {d.folio}</span>
                    <span className="ml-auto tabular-nums">{fmtClp(d.saldo)}</span>
                    <span className={`w-20 text-right text-xs ${d.estado === 'vencida' ? 'text-red-700' : 'text-gray-500'}`}>
                      {d.estado === 'vencida' ? `${d.dias_vencida} d venc.` : 'por vencer'}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-gray-500">Si no marca ninguna, la promesa cubre las facturas más antiguas.</p>
          </fieldset>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Monto prometido ($)" inputMode="numeric" required value={monto}
                 onChange={(e) => setMonto(e.target.value.replace(/\D/g, ''))}
                 helperText={montoNum > 0 ? fmtClp(montoNum) : undefined} />
          <Input label="Fecha comprometida" type="date" required min={hoy} max={sumarDias(hoy, 180)} value={fecha}
                 onChange={(e) => setFecha(e.target.value)} />
        </div>
        <Canal valor={canal} onChange={setCanal} />
        <Input label="Comentario (opcional)" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={500}
               placeholder="Ej.: confirma tesorería, pago por transferencia" />
        <ModalFooter className="-mx-6 -mb-6 mt-6">
          <Button type="button" variant="ghost" size="lg" onClick={onClose}>Cancelar</Button>
          <BotonNecesitaSenal type="submit" disabled={!valido || m.isPending} className={CLASE_PRIMARIO}>
            {m.isPending ? 'Guardando…' : 'Guardar promesa'}
          </BotonNecesitaSenal>
        </ModalFooter>
      </form>
    </Modal>
  )
}

export function PrepararCorreoModal({ codAux, cliente, documentos, onClose }: {
  codAux: string
  cliente: string
  documentos: DocumentoCxc[]
  onClose: () => void
}) {
  const toast = useToast()
  const { perfil } = useAuth()
  const refrescar = useRefrescarCobranza()
  const ficha = useQuery({ queryKey: ['cobranza-ficha', codAux], queryFn: () => getFicha360(codAux), meta: { sensible: true } })
  const correos = useMemo(() => ficha.data?.contactos?.correos ?? [], [ficha.data])
  const borrador = useMemo(() => armarCorreoCobranza({
    cliente, documentos: documentos.filter((d) => d.cod_aux === codAux), correos,
    firmante: perfil?.nombre_completo ?? null,
  }), [cliente, codAux, documentos, correos, perfil?.nombre_completo])

  const copiar = async (conFormato: boolean) => {
    try {
      if (conFormato && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([borrador.html], { type: 'text/html' }),
          'text/plain': new Blob([borrador.texto], { type: 'text/plain' }),
        })])
      } else {
        await navigator.clipboard.writeText(`${borrador.asunto}\n\n${borrador.texto}`)
      }
      toast.success(conFormato ? 'Copiado con formato: péguelo en Outlook o Gmail.' : 'Texto copiado.')
    } catch {
      toast.error('El navegador no dejó copiar. Seleccione el texto y cópielo a mano.')
    }
  }

  const marcar = useMutation({
    mutationFn: () => registrarGestion({
      codAux, tipo: 'correo',
      texto: `Correo de cobranza enviado (${borrador.porVencer ? 'por vencer' : 'vencidas'}): folios ${borrador.folios.join(', ')} · total ${fmtClp(borrador.total)}${correos.length ? ` · a ${correos.join(', ')}` : ''}.`,
    }),
    onSuccess: () => { toast.success('Quedó registrado en la bitácora del cliente.'); refrescar(codAux); onClose() },
    onError: (e: Error) => toast.error(`No se pudo registrar: ${e.message}`),
  })

  const unaVez = useUnaVez()
  const textoId = 'correo-borrador'
  return (
    <Modal open onClose={onClose} title={`Preparar correo — ${cliente}`} className="sm:max-w-2xl">
      <div className="space-y-3">
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          SICOM no envía este correo: cópielo o ábralo en su correo, revíselo y envíelo usted.
        </p>
        {ficha.isLoading ? <div className="flex justify-center py-2"><Spinner /></div> : (
          <p className="text-sm text-gray-700">
            <span className="font-medium">Para: </span>
            {correos.length ? correos.join(', ') : <span className="text-red-700">sin correo — agregue un contacto en la ficha del cliente</span>}
          </p>
        )}
        <p className="text-sm text-gray-700"><span className="font-medium">Asunto: </span>{borrador.asunto}</p>
        {borrador.folios.length === 0 ? (
          <p className="text-sm text-gray-600">El cliente no tiene facturas abiertas.</p>
        ) : (
          <div>
            <label htmlFor={textoId} className="mb-1 block text-sm font-medium text-gray-700">Borrador</label>
            <textarea id={textoId} readOnly value={borrador.texto} rows={14}
                      className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 font-mono text-xs leading-relaxed" />
          </div>
        )}
      </div>
      <ModalFooter className="-mx-6 -mb-6 mt-6 flex-wrap">
        <Button type="button" variant="ghost" onClick={() => void copiar(false)} disabled={!borrador.folios.length}>
          <Copy className="h-4 w-4" aria-hidden="true" /> Copiar texto
        </Button>
        <Button type="button" variant="outline" onClick={() => void copiar(true)} disabled={!borrador.folios.length}>
          <Copy className="h-4 w-4" aria-hidden="true" /> Copiar con formato
        </Button>
        <a href={borrador.folios.length ? borrador.mailto : undefined} aria-disabled={!borrador.folios.length}
           className="inline-flex h-10 items-center gap-2 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-800 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600">
          <ExternalLink className="h-4 w-4" aria-hidden="true" /> Abrir en mi correo
        </a>
        <BotonNecesitaSenal onClick={() => unaVez((fin) => marcar.mutate(undefined, fin))} disabled={!borrador.folios.length || marcar.isPending}
                            className="inline-flex h-10 items-center gap-2 rounded-lg bg-pillado-green-600 px-4 text-sm font-medium text-white hover:bg-pillado-green-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-2">
          <Mail className="h-4 w-4" aria-hidden="true" /> Ya lo envié: registrar
        </BotonNecesitaSenal>
      </ModalFooter>
    </Modal>
  )
}
