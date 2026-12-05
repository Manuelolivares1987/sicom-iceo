'use client'

// ============================================================================
// Pendientes del panel (Ola 0 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// Lo que está en este equipo esperando subir: la bandeja única (reintentar /
// descartar, con el motivo si el servidor no lo aceptó) y los contadores de
// las colas de las apps de terreno. Abre sin señal (todo es local).
// Hermana de /m/franke/pendientes, en versión panel.
// ============================================================================

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, CheckCircle2, Clock, CloudOff, CloudUpload, Database, RefreshCw } from 'lucide-react'
import { EncabezadoPillado, Seccion, ChipEstado } from '@/components/operaciones/ui'
import { EVENTO_CONECTIVIDAD } from '@/lib/conectividad'
import { haySesionServidor } from '@/lib/supabase'
import {
  listarBandeja, sincronizarBandeja, reintentarYa, descartar, EVENTO_BANDEJA, type OperacionBandeja,
} from '@/lib/offline/bandeja'
import { contarColasAntiguas, type ColaAntigua } from '@/lib/offline/colas-pendientes'
import { infoConsultasGuardadas } from '@/lib/offline/consultas-persistentes'
import { haceCuanto } from '@/components/offline/datos-de-hace'
import { useEnLinea } from '@/hooks/use-senal'

const hora = (iso?: string | number | null) =>
  (iso ? new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—')

export default function PendientesPanelPage() {
  const enLinea = useEnLinea()
  const [ops, setOps] = useState<OperacionBandeja[]>([])
  const [colas, setColas] = useState<ColaAntigua[]>([])
  const [guardado, setGuardado] = useState<{ guardado_at: number; consultas: number } | null>(null)
  const [revisado, setRevisado] = useState(false)
  const [subiendo, setSubiendo] = useState(false)
  const [confirmar, setConfirmar] = useState<string | null>(null)

  const refrescar = useCallback(async () => {
    const [o, c, g] = await Promise.all([listarBandeja(), contarColasAntiguas(), infoConsultasGuardadas()])
    setOps(o); setColas(c); setGuardado(g); setRevisado(true)
  }, [])

  useEffect(() => {
    void refrescar()
    const al = () => { void refrescar() }
    window.addEventListener(EVENTO_BANDEJA, al)
    window.addEventListener(EVENTO_CONECTIVIDAD, al)
    const t = setInterval(al, 10_000)
    return () => {
      window.removeEventListener(EVENTO_BANDEJA, al)
      window.removeEventListener(EVENTO_CONECTIVIDAD, al)
      clearInterval(t)
    }
  }, [refrescar])

  const subirAhora = async () => {
    setSubiendo(true)
    try { await sincronizarBandeja(true) } finally { setSubiendo(false); void refrescar() }
  }

  const vivas = ops.filter((o) => o.estado !== 'rechazada')
  const rechazadas = ops.filter((o) => o.estado === 'rechazada')
  const enColas = colas.reduce((a, c) => a + c.n, 0)
  const total = vivas.length + enColas
  const sesionOk = haySesionServidor()

  let estadoTxt = 'Con señal: lo pendiente se sube solo.'
  if (!enLinea) estadoTxt = 'Sin señal: se sube solo apenas vuelva.'
  else if (!sesionOk) estadoTxt = 'Hay señal, pero la sesión está por renovar: entre de nuevo para subir.'
  else if (total === 0) estadoTxt = 'Con señal y todo al día.'

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <EncabezadoPillado titulo="Pendientes" subtitulo="Lo que está en este equipo esperando subir" />

      <section className={`rounded-2xl border p-4 ${total === 0 && rechazadas.length === 0 ? 'border-pillado-green-200 bg-pillado-green-50' : 'border-amber-200 bg-amber-50'}`}>
        <div className="flex items-center gap-3">
          {!revisado ? <Clock className="h-8 w-8 text-gray-400" />
            : total === 0 ? <CheckCircle2 className="h-8 w-8 text-pillado-green-600" /> : <Clock className="h-8 w-8 text-amber-600" />}
          <div className="min-w-0 flex-1">
            <p className="text-lg font-bold text-gray-900">
              {!revisado ? 'Revisando…' : total === 0 ? 'Todo subido' : `${total} por subir`}
            </p>
            <p className="text-sm text-gray-600">{estadoTxt}</p>
          </div>
          {vivas.length > 0 && (
            <button type="button" onClick={() => void subirAhora()} disabled={!enLinea || !sesionOk || subiendo}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-pillado-green-500 px-4 text-sm font-bold text-white disabled:opacity-40">
              {enLinea ? <CloudUpload className={subiendo ? 'h-4 w-4 animate-pulse' : 'h-4 w-4'} /> : <CloudOff className="h-4 w-4" />}
              {subiendo ? 'Subiendo…' : 'Subir ahora'}
            </button>
          )}
        </div>
      </section>

      {rechazadas.length > 0 && (
        <Seccion titulo={`No aceptado por el sistema (${rechazadas.length})`}>
          <p className="mb-2 text-sm text-red-700">No es la señal: el sistema lo rechazó. Lea el motivo, descártelo y vuelva a hacerlo como corresponde (o avise a su jefatura).</p>
          <ListaOps ops={rechazadas} enLinea={enLinea} confirmar={confirmar} setConfirmar={setConfirmar} />
        </Seccion>
      )}

      <Seccion titulo="Guardado en este equipo">
        {vivas.length === 0
          ? <p className="text-sm text-gray-500">{revisado ? 'Nada esperando en la bandeja.' : 'Revisando…'}</p>
          : <ListaOps ops={vivas} enLinea={enLinea} confirmar={confirmar} setConfirmar={setConfirmar} />}
      </Seccion>

      <Seccion titulo="Apps de terreno en este equipo">
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
          {colas.map((c) => (
            <li key={c.nombre}>
              <Link href={c.href} className="flex min-h-[48px] items-center justify-between px-4 py-2 text-sm">
                <span className="font-medium text-gray-800">{c.nombre}</span>
                {c.n > 0 ? <ChipEstado tono="ambar">{c.n} por subir</ChipEstado> : <span className="text-gray-400">al día</span>}
              </Link>
            </li>
          ))}
        </ul>
      </Seccion>

      <section className="flex items-start gap-3 rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-700">
        <Database className="mt-0.5 h-5 w-5 shrink-0 text-gray-400" aria-hidden />
        <p>
          {guardado
            ? <>Datos del panel guardados {haceCuanto(guardado.guardado_at)} ({guardado.consultas} listas). Sin señal se ve eso. </>
            : <>Todavía no hay datos del panel guardados en este equipo: ábralo una vez con señal. </>}
          Nunca se guardan sueldos, bono, costos, presupuesto ni finanzas.
        </p>
      </section>
    </div>
  )
}

function ListaOps({ ops, enLinea, confirmar, setConfirmar }: {
  ops: OperacionBandeja[]; enLinea: boolean; confirmar: string | null; setConfirmar: (id: string | null) => void
}) {
  return (
    <ul className="space-y-2">
      {ops.map((o) => (
        <li key={o.id} className={`rounded-xl border p-3 ${o.estado === 'rechazada' ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white'}`}>
          <div className="flex items-start gap-2">
            {o.estado === 'rechazada'
              ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden />
              : <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-gray-900">{o.resumen}</p>
              <p className="break-words text-xs text-gray-500">
                Guardado {hora(o.creado_at)}
                {o.estado === 'rechazada'
                  ? ` · No se aceptó: ${o.error ?? ''}`
                  : o.intentos > 0 ? ` · ${o.intentos} intento(s); vuelve a probar ${hora(o.proximo_at)}` : ''}
              </p>
            </div>
          </div>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => void reintentarYa(o.id)} disabled={!enLinea}
              className="flex min-h-[40px] items-center gap-1 rounded-lg border px-3 text-xs font-semibold text-gray-700 disabled:opacity-40">
              <RefreshCw className="h-3.5 w-3.5" /> Reintentar
            </button>
            {confirmar === o.id ? (
              <button type="button" onClick={() => { void descartar(o.id); setConfirmar(null) }}
                className="min-h-[40px] rounded-lg bg-red-600 px-3 text-xs font-bold text-white">Sí, borrar del equipo</button>
            ) : (
              <button type="button" onClick={() => setConfirmar(o.id)}
                className="min-h-[40px] rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-700">Descartar</button>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
