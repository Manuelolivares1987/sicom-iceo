'use client'

// ============================================================================
// Ficha 360 del cliente (MIG763): cómo paga (DSO, días reales de pago y su
// tendencia), qué se ha hecho (gestiones), qué prometió (promesas y si cumplió),
// a quién escribirle (contactos de Softland + extra) y la escalera de
// recordatorios (configurable, APAGADA hasta que el dueño la apruebe).
// ============================================================================

import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownRight, ArrowRight, ArrowUpRight, BellOff, HandCoins, Mail, MessageSquarePlus, Trash2, UserPlus } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { Input } from '@/components/ui/input'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { useToast } from '@/contexts/toast-context'
import { useConfirm } from '@/contexts/confirm-context'
import { fmtClp } from '@/lib/costos-operacion'
import {
  getFicha360, guardarContacto, desactivarContacto, guardarEscalera, anularPromesa, proximosRecordatorios, hoyChile,
  ETIQUETA_GESTION, ETIQUETA_PROMESA, type ContactoExtra, type EstadoPromesa, type Ficha360 as TFicha,
} from '@/lib/services/cobranza'
import { useUnaVez, type AccionCobranza } from './cobranza-acciones'

const fecha = (s: string | null | undefined) =>
  s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: '2-digit' }) : '—'
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const mesCorto = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1]}-${m.slice(2, 4)}`

const TONO_PROMESA: Record<EstadoPromesa, string> = {
  pendiente: 'bg-amber-50 text-amber-800 ring-amber-600/30',
  cumplida: 'bg-green-50 text-green-800 ring-green-600/30',
  incumplida: 'bg-red-50 text-red-800 ring-red-600/30',
  reemplazada: 'bg-gray-50 text-gray-600 ring-gray-400/30',
  anulada: 'bg-gray-50 text-gray-600 ring-gray-400/30',
}

const BOTON = 'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-1'

function Dato({ titulo, valor, detalle }: { titulo: string; valor: ReactNode; detalle?: string }) {
  return (
    <div className="rounded-lg bg-gray-50 p-2">
      <p className="text-xs text-gray-500">{titulo}</p>
      <p className="mt-0.5 font-semibold tabular-nums text-gray-900">{valor}</p>
      {detalle && <p className="text-[11px] text-gray-500">{detalle}</p>}
    </div>
  )
}

function Tendencia({ t }: { t: TFicha['dias_pago']['tendencia'] }) {
  if (t === 'mejora') return <span className="inline-flex items-center gap-0.5 text-green-700"><ArrowDownRight className="h-4 w-4" aria-hidden="true" />paga más rápido</span>
  if (t === 'empeora') return <span className="inline-flex items-center gap-0.5 text-red-700"><ArrowUpRight className="h-4 w-4" aria-hidden="true" />paga más lento</span>
  if (t === 'estable') return <span className="inline-flex items-center gap-0.5 text-gray-700"><ArrowRight className="h-4 w-4" aria-hidden="true" />estable</span>
  return <span className="text-gray-500">sin datos suficientes</span>
}

export function Ficha360({ codAux, cliente, onAccion }: { codAux: string; cliente: string; onAccion: (a: AccionCobranza) => void }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['cobranza-ficha', codAux], queryFn: () => getFicha360(codAux), meta: { sensible: true },
  })
  if (isLoading) return <div className="flex justify-center py-4"><Spinner /></div>
  if (error) return <p className="text-sm text-red-700">No se pudo cargar la ficha 360: {(error as Error).message}</p>
  if (!data) return null
  const dp = data.dias_pago
  const puede = data.puede_gestionar

  return (
    <div className="space-y-4">
      {puede && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Acciones de cobranza">
          <BotonNecesitaSenal onClick={() => onAccion({ tipo: 'gestion', codAux, cliente })} className={`${BOTON} border-gray-300 text-gray-800 hover:bg-gray-50`}>
            <MessageSquarePlus className="h-4 w-4" aria-hidden="true" /> Registrar gestión
          </BotonNecesitaSenal>
          <BotonNecesitaSenal onClick={() => onAccion({ tipo: 'promesa', codAux, cliente })} className={`${BOTON} border-pillado-green-600 text-pillado-green-700 hover:bg-pillado-green-50`}>
            <HandCoins className="h-4 w-4" aria-hidden="true" /> Promesa de pago
          </BotonNecesitaSenal>
          <button type="button" onClick={() => onAccion({ tipo: 'correo', codAux, cliente })} className={`${BOTON} border-gray-300 text-gray-800 hover:bg-gray-50`}>
            <Mail className="h-4 w-4" aria-hidden="true" /> Preparar correo
          </button>
        </div>
      )}

      <section aria-labelledby="f360-pago" className="space-y-2">
        <h3 id="f360-pago" className="text-sm font-semibold text-gray-900">Cómo paga</h3>
        <div className="grid gap-2 text-sm sm:grid-cols-4">
          <Dato titulo="DSO del cliente" valor={data.dso?.dso != null ? `${data.dso.dso} días` : '—'} detalle="Su deuda ÷ lo facturado en 90 días × 90" />
          <Dato titulo="Días reales de pago" valor={dp?.promedio != null ? `${Math.round(dp.promedio)} días` : '—'} detalle={`${dp?.n ?? 0} facturas pagadas en 2026`} />
          <Dato titulo="Últimos 90 días" valor={dp?.ult90 != null ? `${Math.round(dp.ult90)} días` : '—'} detalle={dp?.prev90 != null ? `antes: ${Math.round(dp.prev90)} días` : undefined} />
          <Dato titulo="Tendencia" valor={<Tendencia t={dp?.tendencia ?? 'sin_datos'} />} />
        </div>
        {(data.dso_serie?.length ?? 0) > 0 && (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="DSO del cliente por mes">
            <table className="w-full min-w-[520px] text-xs">
              <caption className="sr-only">DSO del cliente al cierre de cada mes</caption>
              <thead><tr className="text-gray-500"><th scope="row" className="py-1 text-left font-medium">Mes</th>
                {data.dso_serie.map((p) => <th key={p.fecha} scope="col" className="text-right font-medium">{mesCorto(p.mes ?? p.fecha)}</th>)}</tr></thead>
              <tbody><tr><th scope="row" className="py-1 text-left font-medium text-gray-600">DSO</th>
                {data.dso_serie.map((p) => <td key={p.fecha} className="text-right tabular-nums">{p.dso ?? '—'}</td>)}</tr></tbody>
            </table>
          </div>
        )}
      </section>

      <Promesas data={data} codAux={codAux} />
      <Gestiones data={data} />
      <Contactos data={data} codAux={codAux} />
      <Recordatorios data={data} codAux={codAux} />
    </div>
  )
}

function Promesas({ data, codAux }: { data: TFicha; codAux: string }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [anulando, setAnulando] = useState<string | null>(null)
  const [motivo, setMotivo] = useState('')
  const unaVez = useUnaVez()
  const m = useMutation({
    mutationFn: (id: string) => anularPromesa(id, motivo.trim()),
    onSuccess: () => {
      toast.success('Promesa anulada.'); setAnulando(null); setMotivo('')
      void qc.invalidateQueries({ queryKey: ['cobranza-ficha', codAux] })
      void qc.invalidateQueries({ queryKey: ['cobranza-hoy'] })
      void qc.invalidateQueries({ queryKey: ['cobranza-flujo-caja'] })
    },
    onError: (e: Error) => toast.error(`No se pudo anular: ${e.message}`),
  })
  return (
    <section aria-labelledby="f360-promesas" className="space-y-2">
      <h3 id="f360-promesas" className="text-sm font-semibold text-gray-900">Promesas de pago ({data.promesas.length})</h3>
      {data.promesas.length === 0 ? <p className="text-sm text-gray-500">Sin promesas registradas.</p> : (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          {data.promesas.map((p) => (
            <li key={p.id} className="p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONO_PROMESA[p.estado]}`}>
                  {ETIQUETA_PROMESA[p.estado]}{p.estado === 'cumplida' && p.cumplida_tarde ? ' con atraso' : ''}
                </span>
                <span className="tabular-nums">{fmtClp(p.monto)} para el {fecha(p.fecha_comprometida)}</span>
                {p.folios?.length ? <span className="text-xs text-gray-500">folios {p.folios.join(', ')}</span> : null}
                <span className="ml-auto text-xs text-gray-500">{p.quien} · {fecha(p.created_at)}</span>
              </div>
              {p.pagado_detectado > 0 && p.estado !== 'cumplida' && (
                <p className="mt-0.5 text-xs text-gray-600">Softland muestra {fmtClp(p.pagado_detectado)} pagados desde la promesa.</p>
              )}
              {p.estado === 'pendiente' && data.puede_gestionar && (anulando === p.id ? (
                <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (motivo.trim().length >= 3) unaVez((fin) => m.mutate(p.id, fin)) }}>
                  <div className="min-w-[14rem] flex-1"><Input label="¿Por qué se anula?" value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus /></div>
                  <BotonNecesitaSenal type="submit" disabled={motivo.trim().length < 3 || m.isPending} className={`${BOTON} border-red-300 text-red-700 hover:bg-red-50`}>Anular promesa</BotonNecesitaSenal>
                  <button type="button" onClick={() => setAnulando(null)} className={`${BOTON} border-gray-300 text-gray-700`}>Volver</button>
                </form>
              ) : (
                <button type="button" onClick={() => setAnulando(p.id)} className="mt-1 text-xs text-gray-600 underline">Anular</button>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Gestiones({ data }: { data: TFicha }) {
  return (
    <section aria-labelledby="f360-gestiones" className="space-y-2">
      <h3 id="f360-gestiones" className="text-sm font-semibold text-gray-900">Bitácora de cobranza ({data.gestiones.length})</h3>
      {data.gestiones.length === 0 ? <p className="text-sm text-gray-500">Sin gestiones todavía.</p> : (
        <ol className="max-h-64 space-y-2 overflow-y-auto border-l-2 border-gray-200 pl-3">
          {data.gestiones.map((g) => (
            <li key={g.id} className="text-sm">
              <p className="text-xs text-gray-500">
                <span className="font-medium text-gray-700">{ETIQUETA_GESTION[g.tipo] ?? g.tipo}</span>
                {' · '}{new Date(g.fecha).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                {' · '}{g.quien}{g.contacto ? ` con ${g.contacto}` : ''}{g.folio ? ` · folio ${g.folio}` : ''}
              </p>
              <p className={g.automatica ? 'text-gray-600 italic' : 'text-gray-900'}>{g.texto}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function Contactos({ data, codAux }: { data: TFicha; codAux: string }) {
  const toast = useToast()
  const confirmar = useConfirm()
  const qc = useQueryClient()
  const [abierto, setAbierto] = useState(false)
  const [f, setF] = useState<{ nombre: string; correo: string; telefono: string; rol: ContactoExtra['rol'] }>({ nombre: '', correo: '', telefono: '', rol: 'pagos' })
  const refrescar = () => {
    void qc.invalidateQueries({ queryKey: ['cobranza-ficha', codAux] })
    void qc.invalidateQueries({ queryKey: ['cobranza-hoy'] })
  }
  const unaVez = useUnaVez()
  const guardar = useMutation({
    mutationFn: () => guardarContacto({ codAux, ...f }),
    onSuccess: () => { toast.success('Contacto guardado.'); setAbierto(false); setF({ nombre: '', correo: '', telefono: '', rol: 'pagos' }); refrescar() },
    onError: (e: Error) => toast.error(`No se pudo guardar: ${e.message}`),
  })
  const quitar = useMutation({
    mutationFn: (id: string) => desactivarContacto(id),
    onSuccess: () => { toast.success('Contacto quitado.'); refrescar() },
    onError: (e: Error) => toast.error(`No se pudo quitar: ${e.message}`),
  })
  const c = data.cliente
  return (
    <section aria-labelledby="f360-contactos" className="space-y-2">
      <h3 id="f360-contactos" className="text-sm font-semibold text-gray-900">Contactos de pago</h3>
      <p className="text-xs text-gray-600">
        Softland: {c?.email || c?.email_dte || 'sin correo'}{c?.telefono ? ` · Tel. ${c.telefono}` : ''}{c?.dia_plazo ? ` · Plazo ${c.dia_plazo} días` : ''}
      </p>
      {data.contactos_extra.length > 0 && (
        <ul className="space-y-1">
          {data.contactos_extra.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{k.nombre}</span>
              <span className="text-xs text-gray-500">({k.rol})</span>
              {k.correo && <span className="text-gray-700">{k.correo}</span>}
              {k.telefono && <span className="text-gray-700">{k.telefono}</span>}
              {data.puede_gestionar && (
                <button type="button" aria-label={`Quitar contacto ${k.nombre}`} className="ml-auto rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-red-700"
                        onClick={async () => { if (await confirmar({ titulo: `¿Quitar a ${k.nombre}?`, confirmar: 'Quitar', peligro: true })) quitar.mutate(k.id) }}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.puede_gestionar && (abierto ? (
        <form className="grid gap-2 rounded-lg border border-gray-200 p-3 sm:grid-cols-2"
              onSubmit={(e) => { e.preventDefault(); if (f.nombre.trim() && (f.correo.trim() || f.telefono.trim())) unaVez((fin) => guardar.mutate(undefined, fin)) }}>
          <Input label="Nombre" required value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} autoFocus />
          <div>
            <label htmlFor="contacto-rol" className="mb-1.5 block text-sm font-medium text-gray-700">Rol</label>
            <select id="contacto-rol" value={f.rol} onChange={(e) => setF({ ...f, rol: e.target.value as ContactoExtra['rol'] })}
                    className="min-h-[44px] w-full rounded-lg border border-gray-300 px-3 text-sm">
              <option value="pagos">Pagos / tesorería</option><option value="contabilidad">Contabilidad</option>
              <option value="gerencia">Gerencia</option><option value="otro">Otro</option>
            </select>
          </div>
          <Input label="Correo" type="email" value={f.correo} onChange={(e) => setF({ ...f, correo: e.target.value })} />
          <Input label="Teléfono" type="tel" value={f.telefono} onChange={(e) => setF({ ...f, telefono: e.target.value })} />
          <div className="flex gap-2 sm:col-span-2">
            <BotonNecesitaSenal type="submit" disabled={!f.nombre.trim() || !(f.correo.trim() || f.telefono.trim()) || guardar.isPending}
                                className={`${BOTON} border-pillado-green-600 bg-pillado-green-600 text-white hover:bg-pillado-green-700`}>Guardar contacto</BotonNecesitaSenal>
            <button type="button" onClick={() => setAbierto(false)} className={`${BOTON} border-gray-300 text-gray-700`}>Cancelar</button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setAbierto(true)} className={`${BOTON} border-gray-300 text-gray-800 hover:bg-gray-50`}>
          <UserPlus className="h-4 w-4" aria-hidden="true" /> Agregar contacto
        </button>
      ))}
    </section>
  )
}

function Recordatorios({ data, codAux }: { data: TFicha; codAux: string }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [texto, setTexto] = useState((data.recordatorio?.escalera ?? [-3, 1, 15, 30]).join(', '))
  const escalera = texto.split(/[,\s]+/).map((s) => Number(s)).filter((n) => Number.isInteger(n) && n >= -30 && n <= 120)
  const unaVez = useUnaVez()
  const m = useMutation({
    mutationFn: () => guardarEscalera(codAux, escalera),
    onSuccess: () => { toast.success('Escalera guardada (apagada).'); void qc.invalidateQueries({ queryKey: ['cobranza-ficha', codAux] }) },
    onError: (e: Error) => toast.error(`No se pudo guardar: ${e.message}`),
  })
  const prox = proximosRecordatorios(escalera, data.abiertas, hoyChile()).slice(0, 4)
  return (
    <section aria-labelledby="f360-record" className="space-y-2 rounded-lg border border-dashed border-gray-300 p-3">
      <h3 id="f360-record" className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
        <BellOff className="h-4 w-4 text-gray-500" aria-hidden="true" /> Recordatorios automáticos: apagados
      </h3>
      <p className="text-xs text-gray-600">
        SICOM no envía correos a clientes. La escalera queda lista para cuando el dueño apruebe activarla
        (días respecto del vencimiento: negativo = antes, positivo = después).
      </p>
      {data.puede_gestionar && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (escalera.length) unaVez((fin) => m.mutate(undefined, fin)) }}>
          <div className="w-56"><Input label="Escalera (días)" value={texto} onChange={(e) => setTexto(e.target.value)} helperText="Ej.: -3, 1, 15, 30" /></div>
          <BotonNecesitaSenal type="submit" disabled={!escalera.length || m.isPending} className={`${BOTON} mb-6 border-gray-300 text-gray-800 hover:bg-gray-50`}>Guardar escalera</BotonNecesitaSenal>
        </form>
      )}
      {prox.length > 0 && (
        <p className="text-xs text-gray-500">
          Vista previa (no se envía): {prox.map((p) => `folio ${p.folio} el ${fecha(p.fecha)} (${p.dia > 0 ? '+' : ''}${p.dia})`).join(' · ')}
        </p>
      )}
    </section>
  )
}
