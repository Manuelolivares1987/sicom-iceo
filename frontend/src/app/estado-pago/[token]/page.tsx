'use client'

// [MIG764] Estado de pago — página PÚBLICA, sin sesión.
// El cliente recibe el link, ve el detalle por patente (con los días contados
// y los descuentos) y lo APRUEBA u OBSERVA con su nombre y un comentario.
// Recién aprobado, Pillado lo factura en Softland. Pensada para el teléfono.

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { AlertTriangle, CheckCircle2, MessageSquareWarning } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LineasPorPatente, Totales } from '@/components/finanzas/estado-pago-lineas'
import { getEPPublico, nombreMes, responderEP, type EPPublico } from '@/lib/services/estado-pago'

const MOTIVO: Record<string, string> = {
  no_existe: 'Este link no existe. Pida uno nuevo a Pillado Empresas.',
  revocado: 'Este link fue reemplazado o anulado. Pida el link vigente a Pillado Empresas.',
  vencido: 'Este link venció. Pida uno nuevo a Pillado Empresas.',
}

const fechaHora = (s: string) => new Date(s).toLocaleString('es-CL', { dateStyle: 'long', timeStyle: 'short' })

function Marca() {
  return (
    <div className="flex items-center justify-between gap-3 border-b-4 border-pillado-green-600 pb-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/images/logo_empresa_2.png" alt="Pillado Empresas" className="h-10 object-contain" />
      <span className="text-right text-xs font-semibold uppercase tracking-wide text-pillado-green-700">Estado de pago</span>
    </div>
  )
}

export default function EstadoPagoPublicoPage() {
  const params = useParams()
  const token = params?.token as string
  const [d, setD] = useState<EPPublico | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [modo, setModo] = useState<null | 'aprobar' | 'observar'>(null)
  const [nombre, setNombre] = useState('')
  const [comentario, setComentario] = useState('')
  const [enviando, setEnviando] = useState(false)

  const cargar = useCallback(async () => {
    try { setD(await getEPPublico(token)) } catch (e) { setError((e as Error).message) }
  }, [token])
  useEffect(() => { if (token) void cargar() }, [token, cargar])

  async function responder() {
    if (!modo) return
    if (nombre.trim().length < 3) { setError('Escriba su nombre y cargo'); return }
    if (modo === 'observar' && comentario.trim().length < 5) { setError('Escriba qué hay que corregir'); return }
    setEnviando(true); setError(null)
    try {
      await responderEP(token, modo, nombre.trim(), comentario.trim() || null)
      await cargar()
    } catch (e) { setError((e as Error).message) } finally { setEnviando(false) }
  }

  if (!d && !error) return <div className="flex justify-center py-20"><Spinner /></div>

  if (!d || !d.ok) {
    return (
      <main className="mx-auto max-w-md px-4 py-10">
        <Marca />
        <div className="mt-10 text-center">
          <AlertTriangle className="mx-auto h-10 w-10 text-amber-600" aria-hidden="true" />
          <p className="mt-3 text-sm text-gray-800">{d?.motivo ? MOTIVO[d.motivo] : error ?? 'El link no es válido.'}</p>
        </div>
      </main>
    )
  }

  const respondido = d.respuesta && (d.estado === 'aprobado' || d.estado === 'observado' || d.estado === 'facturado')
  const abierto = d.estado === 'enviado'

  return (
    <main className="mx-auto max-w-2xl px-3 py-5">
      <Marca />
      <header className="mt-4">
        <h1 className="text-xl font-bold leading-tight text-gray-900">{d.cliente}</h1>
        <p className="text-sm text-gray-700">Arriendo de equipos · <b>{nombreMes(d.periodo!)}</b> · contrato {d.contrato}</p>
        {abierto && (
          <p className="mt-2 text-sm text-gray-700">
            Revise el detalle por patente. Si está conforme, apruébelo; si hay algo que corregir, obsérvelo con un comentario.
            Con su aprobación emitimos la factura.
          </p>
        )}
      </header>

      {respondido && d.respuesta && (
        <div role="status" className={`mt-4 flex gap-2 rounded-xl border-2 p-4 text-sm ${d.estado === 'observado' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-green-300 bg-green-50 text-green-900'}`}>
          {d.estado === 'observado'
            ? <MessageSquareWarning className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />}
          <div>
            <p className="font-semibold">{d.estado === 'observado' ? 'Estado de pago observado' : 'Estado de pago aprobado'}</p>
            <p>Por {d.respuesta.nombre} el {fechaHora(d.respuesta.at)}.</p>
            {d.respuesta.comentario && <p className="mt-1">«{d.respuesta.comentario}»</p>}
            {d.estado === 'observado' && <p className="mt-1">Pillado Empresas revisará su comentario y le enviará un link nuevo.</p>}
          </div>
        </div>
      )}

      <div className="mt-4">
        <LineasPorPatente lineas={(d.lineas ?? []).map((l) => ({ ...l }))} />
      </div>
      <div className="mt-3">
        <Totales neto={d.neto ?? 0} iva={d.iva ?? 0} total={d.total ?? 0} valorUf={d.valor_uf} />
      </div>

      {abierto && (
        <section aria-label="Su respuesta" className="mt-4 rounded-xl border-2 border-pillado-green-300 bg-white p-4">
          {!modo && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Button size="lg" onClick={() => { setModo('aprobar'); setError(null) }}>
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> Aprobar
              </Button>
              <Button size="lg" variant="outline" onClick={() => { setModo('observar'); setError(null) }}>
                <MessageSquareWarning className="h-5 w-5" aria-hidden="true" /> Observar
              </Button>
            </div>
          )}
          {modo && (
            <div className="space-y-3">
              <h2 className="text-base font-bold text-gray-900">{modo === 'aprobar' ? 'Aprobar estado de pago' : 'Observar estado de pago'}</h2>
              <Input label="Su nombre y cargo" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="name"
                     placeholder="Ej.: Juana Pérez, administradora de contrato" />
              <div>
                <label htmlFor="comentario-ep" className="mb-1.5 block text-sm font-medium text-gray-700">
                  {modo === 'aprobar' ? 'Comentario (opcional)' : '¿Qué hay que corregir?'}
                </label>
                <textarea id="comentario-ep" rows={3} value={comentario} onChange={(e) => setComentario(e.target.value)}
                          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-pillado-green-600 focus:outline-none focus:ring-2 focus:ring-pillado-green-600/40" />
              </div>
              {modo === 'aprobar' && (
                <p className="text-xs text-gray-600">Al aprobar declara conforme el detalle y el total de {nombreMes(d.periodo!)}.</p>
              )}
              {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
              <div className="flex flex-wrap gap-2">
                <Button size="lg" loading={enviando} variant={modo === 'aprobar' ? 'primary' : 'secondary'} onClick={() => void responder()}>
                  {modo === 'aprobar' ? 'Confirmar aprobación' : 'Enviar observación'}
                </Button>
                <Button size="lg" variant="ghost" onClick={() => setModo(null)}>Volver</Button>
              </div>
            </div>
          )}
          {d.vence && <p className="mt-3 text-xs text-gray-500">Link vigente hasta el {new Date(d.vence).toLocaleDateString('es-CL')}.</p>}
        </section>
      )}

      <footer className="mt-6 text-center text-xs text-gray-500">Pillado Empresas · Este documento no es una factura.</footer>
    </main>
  )
}
