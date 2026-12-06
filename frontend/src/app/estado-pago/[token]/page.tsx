'use client'

// [MIG764] Estado de pago — página PÚBLICA, sin sesión.
// El cliente recibe el link, ve el detalle por patente (con los días contados
// y los descuentos) y lo APRUEBA u OBSERVA con su nombre y un comentario.
// Recién aprobado, Pillado lo factura en Softland. Pensada para el teléfono.
// [MIG768] Si el cliente exige referencias en la factura (OC, HES, contrato),
// al aprobar puede escribirlas aquí; si aún no tiene la HES aprueba igual y
// Pillado se la pide después (sin ella no se factura).

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { AlertTriangle, CheckCircle2, MessageSquareWarning, Plus } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LineasPorPatente, Totales } from '@/components/finanzas/estado-pago-lineas'
import { getEPPublico, nombreMes, responderEP, type EPPublico } from '@/lib/services/estado-pago'
import { NOMBRE_TIPO, referenciasFaltan, REGLA_VACIA, type Referencia, type TipoReferencia } from '@/lib/finanzas/referencias-cliente'

const MOTIVO: Record<string, string> = {
  no_existe: 'Este link no existe. Pida uno nuevo a Pillado Empresas.',
  revocado: 'Este link fue reemplazado o anulado. Pida el link vigente a Pillado Empresas.',
  vencido: 'Este link venció. Pida uno nuevo a Pillado Empresas.',
}

const hoyIso = () => new Date().toISOString().slice(0, 10)
const fechaCorta = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '')

// [E2E exigente] Sin señal el cliente veía «TypeError: Failed to fetch». Se dice en palabras y
// se aclara que su respuesta NO quedó registrada (lo escrito se conserva para reintentar).
function mensajeError(e: unknown): string {
  const m = (e as Error)?.message ?? ''
  const sinRed = (typeof navigator !== 'undefined' && navigator.onLine === false) || /failed to fetch|networkerror|load failed|network request failed/i.test(m)
  return sinRed ? 'Sin conexión: su respuesta no se envió. Revise su señal o internet e intente de nuevo.' : m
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
  const [refs, setRefs] = useState<Referencia[]>([])

  const cargar = useCallback(async () => {
    try { setD(await getEPPublico(token)) } catch (e) { setError((e as Error).message) }
  }, [token])
  useEffect(() => { if (token) void cargar() }, [token, cargar])
  // Filas del formulario según lo que pide el cliente (una vez cargado).
  useEffect(() => {
    if (!d?.pide) return
    const filas: Referencia[] = []
    if (d.pide.oc) filas.push({ tipo: 'OC', numero: '', fecha: hoyIso(), posicion: '' })
    if (d.pide.hes) filas.push({ tipo: 'HES', numero: '', fecha: hoyIso(), posicion: '', patentes: [] })
    if (d.pide.contrato) filas.push({ tipo: 'CONTRATO', numero: '', fecha: hoyIso() })
    setRefs((r) => (r.length ? r : filas))
  }, [d?.pide])

  async function responder() {
    if (!modo) return
    if (nombre.trim().length < 3) { setError('Escriba su nombre y cargo'); return }
    if (modo === 'observar' && comentario.trim().length < 5) { setError('Escriba qué hay que corregir'); return }
    setEnviando(true); setError(null)
    try {
      await responderEP(token, modo, nombre.trim(), comentario.trim() || null, modo === 'aprobar' ? refs : [])
      await cargar()
    } catch (e) { setError(mensajeError(e)) } finally { setEnviando(false) }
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

      {(d.referencias ?? []).length > 0 && (
        <section aria-label="Referencias para la factura" className="mt-3 rounded-lg border border-gray-200 bg-white p-3 text-sm">
          <h2 className="font-semibold text-gray-900">Referencias para la factura</h2>
          <ul className="mt-1 text-gray-700">
            {d.referencias!.map((r) => (
              <li key={`${r.tipo}-${r.numero}`}>{r.tipo === 'CONTRATO' ? 'Contrato' : r.tipo} <b>{r.numero}</b> del {fechaCorta(r.fecha)}
                {r.posicion ? ` · posición ${r.posicion}` : ''}{r.patentes?.length ? ` · ${r.patentes.join(', ')}` : ''}</li>
            ))}
          </ul>
        </section>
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
              {modo === 'aprobar' && d.pide && refs.length > 0 && (
                <ReferenciasCliente pide={d.pide} refs={refs} onChange={setRefs}
                  patentes={Array.from(new Set((d.lineas ?? []).map((l) => l.patente).filter((p): p is string => !!p)))} />
              )}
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

function ReferenciasCliente({ pide, refs, onChange, patentes }: {
  pide: NonNullable<EPPublico['pide']>; refs: Referencia[]; onChange: (r: Referencia[]) => void; patentes: string[]
}) {
  const set = (i: number, cambio: Partial<Referencia>) => onChange(refs.map((r, j) => (j === i ? { ...r, ...cambio } : r)))
  const nHes = (i: number) => refs.slice(0, i + 1).filter((r) => r.tipo === 'HES').length
  const titulo = (r: Referencia, i: number) => (r.tipo === 'HES' && pide.factura_por_hes ? `HES ${nHes(i)}` : r.tipo === 'CONTRATO' ? 'contrato' : r.tipo)
  const faltan = referenciasFaltan({ ...REGLA_VACIA, ...pide }, refs, patentes)
  return (
    <fieldset className="space-y-3 rounded-lg border border-gray-300 p-3">
      <legend className="px-1 text-sm font-semibold text-gray-900">Datos para la factura</legend>
      <p className="text-xs text-gray-600">
        Su empresa pide estos datos en la factura. Si aún no los tiene, puede aprobar igual: se los pediremos antes de facturar.
      </p>
      {refs.map((r, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-3">
          <Input label={`N° de ${titulo(r, i)}`} value={r.numero} onChange={(e) => set(i, { numero: e.target.value })}
                 helperText={i === refs.findIndex((x) => x.tipo === r.tipo) ? NOMBRE_TIPO[r.tipo as TipoReferencia] : undefined} />
          <Input label={`Fecha de ${titulo(r, i)}`} type="date" value={r.fecha ?? ''} onChange={(e) => set(i, { fecha: e.target.value || null })} />
          {pide.posicion && r.tipo !== 'CONTRATO' && (
            <Input label={`Posición de ${titulo(r, i)}`} value={r.posicion ?? ''} onChange={(e) => set(i, { posicion: e.target.value })} />
          )}
          {r.tipo === 'HES' && pide.factura_por_hes && patentes.length > 1 && (
            <div className="sm:col-span-3">
              <p className="text-xs font-medium text-gray-700">Patentes que cubre la {titulo(r, i)}</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {patentes.map((p) => (
                  <label key={p} className="flex min-h-[44px] items-center gap-1.5 rounded border border-gray-300 px-2 text-sm">
                    <input type="checkbox" className="h-5 w-5 accent-pillado-green-600"
                           aria-label={`${p} en ${titulo(r, i)}`}
                           checked={(r.patentes ?? []).includes(p)}
                           onChange={(e) => set(i, { patentes: e.target.checked ? [...(r.patentes ?? []), p] : (r.patentes ?? []).filter((x) => x !== p) })} />
                    <span className="font-mono">{p}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      ))}
      {pide.hes && pide.factura_por_hes && (
        <Button size="sm" variant="outline" onClick={() => onChange([...refs, { tipo: 'HES', numero: '', fecha: hoyIso(), posicion: '', patentes: [] }])}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Otra HES (una factura por cada HES)
        </Button>
      )}
      {faltan.length > 0 && (
        <p className="text-xs text-amber-900">Para facturar faltará: {faltan.join('; ')}.</p>
      )}
    </fieldset>
  )
}
