'use client'

// [MIG790] Orden de trabajo de emergencia (pedido de ESM). Se abre desde el
// botón «Emergencia (OT)» de /m/enex —cualquier día, aunque no haya nada
// programado— y desde «Cambio de programa». Funciona sin señal: se anota en el
// teléfono y viaja por la cola. Va fuera del KPI del contrato y se cobra aparte.

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ChevronRight, Loader2, Siren, X } from 'lucide-react'
import { useToast } from '@/contexts/toast-context'
import { getPuntosOffline } from '@/lib/offline/enex-offline'
import { crearOtEmergencia } from '@/lib/offline/enex-ot'
import { TIPO_INSTALACION_LABEL } from '@/lib/services/enex'
import { faenasDe, faltantesOt, pautaOtDe, puntosParaOt } from '@/lib/enex-ot'

const OTRO_LUGAR = '__otro__'

/** Botón grande de la pantalla principal: abre el formulario. */
export function BotonOtEmergencia({ onAbrir }: { onAbrir: () => void }) {
  return (
    <button type="button" onClick={onAbrir} data-testid="boton-ot-emergencia"
            className="flex min-h-12 w-full items-center gap-2 rounded-xl border-2 border-red-300 bg-red-50 p-2.5 text-left active:bg-red-100">
      <Siren className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
      <span className="flex-1">
        <span className="block text-sm font-bold text-red-900">Emergencia (OT)</span>
        <span className="block text-[11px] text-red-800">ESM pidió subir de urgencia: cualquier día, aunque no haya nada programado</span>
      </span>
      <ChevronRight className="h-4 w-4 text-red-500" aria-hidden="true" />
    </button>
  )
}

export function OtEmergencia({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const qc = useQueryClient()
  const { data: puntos = [], isLoading } = useQuery({
    queryKey: ['enex-puntos-terreno'], queryFn: getPuntosOffline, networkMode: 'always', staleTime: 5 * 60_000,
  })
  const posibles = useMemo(() => puntosParaOt(puntos), [puntos])
  const faenas = useMemo(() => faenasDe(posibles), [posibles])
  const [faenaElegida, setFaena] = useState('')
  const faenaId = faenaElegida || (faenas.length === 1 ? faenas[0].id : '')
  const [puntoId, setPuntoId] = useState('')
  const [lugarNuevo, setLugarNuevo] = useState('')
  const [solicitante, setSolicitante] = useState('')
  const [pedido, setPedido] = useState('')
  const [intentado, setIntentado] = useState(false)
  const [creando, setCreando] = useState(false)

  const deFaena = posibles.filter((p) => p.faena_id === faenaId)
  const otroLugar = puntoId === OTRO_LUGAR
  const datos = { faenaId, instalacionId: otroLugar ? '' : puntoId, lugarNuevo: otroLugar ? lugarNuevo : '', solicitante, pedido }
  const falta = faltantesOt(datos)
  const sinPauta = !isLoading && puntos.length > 0 && !pautaOtDe(puntos)

  async function crear() {
    if (falta.length) { setIntentado(true); toast.error(`Falta: ${falta.join(', ')}`); return }
    setCreando(true)
    try {
      const id = await crearOtEmergencia(puntos, datos)
      for (const k of [['enex-terreno'], ['enex-pending-count'], ['enex-bandeja']]) qc.invalidateQueries({ queryKey: k })
      router.push(`/m/enex/servicio/?id=${id}`)
    } catch (e) { toast.error((e as Error).message); setCreando(false) }
  }

  const campo = 'mt-1 min-h-11 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm'
  return (
    <div role="dialog" aria-modal="true" aria-label="Orden de trabajo de emergencia" data-testid="ot-emergencia"
         className="fixed inset-0 z-[60] overflow-y-auto bg-gray-50">
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-white p-3">
        <Siren className="h-5 w-5 text-red-600" aria-hidden="true" />
        <div className="flex-1">
          <p className="text-sm font-bold">Orden de trabajo de emergencia</p>
          <p className="text-[11px] text-gray-500">Fuera del programa del contrato: se cobra aparte</p>
        </div>
        <button type="button" onClick={onClose} className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-gray-500" aria-label="Cerrar">
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-3 p-3 pb-20">
        {isLoading && <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>}
        {!isLoading && posibles.length === 0 && (
          <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">No hay puntos descargados en el teléfono. Abre la app con señal una vez.</p>
        )}
        {sinPauta && (
          <p className="flex items-start gap-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Falta descargar la pauta de la OT: abre la app con señal una vez.
          </p>
        )}

        <section className="rounded-xl border border-gray-200 bg-white p-3">
          <label htmlFor="ot-faena" className="text-xs font-semibold text-gray-700">Faena</label>
          <select id="ot-faena" value={faenaId} onChange={(e) => { setFaena(e.target.value); setPuntoId('') }} className={campo}>
            <option value="">Elige la faena…</option>
            {faenas.map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>)}
          </select>
          <label htmlFor="ot-punto" className="mt-3 block text-xs font-semibold text-gray-700">Punto o instalación</label>
          <select id="ot-punto" value={puntoId} onChange={(e) => setPuntoId(e.target.value)} disabled={!faenaId} className={`${campo} disabled:opacity-50`}>
            <option value="">Elige el punto…</option>
            {deFaena.map((p) => (
              <option key={p.instalacion_id} value={p.instalacion_id}>{p.instalacion} ({TIPO_INSTALACION_LABEL[p.instalacion_tipo] ?? p.instalacion_tipo})</option>
            ))}
            <option value={OTRO_LUGAR}>Otro lugar (no está en la lista)</option>
          </select>
          {otroLugar && (
            <input value={lugarNuevo} onChange={(e) => setLugarNuevo(e.target.value)} aria-label="Lugar de la emergencia"
                   placeholder="Ej. EDS gasolina camionetas" className={campo} />
          )}
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-3">
          <label htmlFor="ot-solicitante" className="text-xs font-semibold text-gray-700">¿Quién la pidió? (nombre y cargo en ESM)</label>
          <input id="ot-solicitante" value={solicitante} onChange={(e) => setSolicitante(e.target.value)}
                 placeholder="Ej. Juan Pérez, supervisor ESM" className={campo} />
          <label htmlFor="ot-pedido" className="mt-3 block text-xs font-semibold text-gray-700">¿Qué pidió?</label>
          <textarea id="ot-pedido" value={pedido} onChange={(e) => setPedido(e.target.value)} rows={3}
                    placeholder="Ej. Revisar surtidor de gasolina que no despacha" className={campo} />
        </section>

        <p className="text-[11px] text-gray-600">
          Después anotas qué encontraste, qué hiciste, cómo quedó el equipo, las fotos del antes y del después, y la firma de ESM.
        </p>
        {intentado && falta.length > 0 && <p className="text-xs font-semibold text-red-700" role="alert">Falta: {falta.join(', ')}</p>}
        <button type="button" onClick={crear} disabled={creando}
                className="flex min-h-12 w-full items-center justify-center gap-1 rounded-xl bg-red-600 text-sm font-bold text-white disabled:opacity-50">
          {creando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <>Crear OT y empezar <ChevronRight className="h-4 w-4" aria-hidden="true" /></>}
        </button>
      </div>
    </div>
  )
}
