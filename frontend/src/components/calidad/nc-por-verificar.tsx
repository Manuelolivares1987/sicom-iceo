'use client'

import { useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, CheckCircle2, ImageOff, Undo2 } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { cn, errorMessage } from '@/lib/utils'
import { severidadLabel } from '@/lib/calidad-severidad'
import { agruparPorEquipo, getNcPorVerificar, verificarNc, type NcPorVerificar } from '@/lib/services/nc-correccion'

export const QK_POR_VERIFICAR = ['calidad-nc-por-verificar'] as const

export function useNcPorVerificar() {
  return useQuery({ queryKey: QK_POR_VERIFICAR, queryFn: getNcPorVerificar, staleTime: 0, refetchInterval: 60_000 })
}

const cuando = (iso: string | null) => iso
  ? new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

function Foto({ url, titulo }: { url: string | null; titulo: string }) {
  return (
    <figure className="min-w-0 flex-1">
      <figcaption className="mb-1 text-xs font-semibold text-gray-600">{titulo}</figcaption>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={titulo} loading="lazy" className="h-40 w-full rounded-lg border object-cover sm:h-52" />
        </a>
      ) : (
        <div className="flex h-40 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-gray-500 sm:h-52">
          <ImageOff className="h-6 w-6" /> El taller no dejó foto
        </div>
      )}
    </figure>
  )
}

function Tarjeta({ nc, puedeVerificar, onListo }: {
  nc: NcPorVerificar; puedeVerificar: boolean; onListo: (texto: string) => void
}) {
  const [devolviendo, setDevolviendo] = useState(false)
  const [nota, setNota] = useState('')
  const [foto, setFoto] = useState<File | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fotoRef = useRef<HTMLInputElement | null>(null)

  const resolver = async (ok: boolean) => {
    setGuardando(true); setError(null)
    try {
      await verificarNc({ ncId: nc.id, ok, nota: ok ? null : nota, foto })
      onListo(ok
        ? `${nc.patente}: verificada. ${nc.auditoria_abierta ? 'El punto quedó OK en la auditoría.' : 'La NC quedó cerrada.'}`
        : `${nc.patente}: devuelta al taller. Se avisó al jefe de taller y al planificador.`)
    } catch (e) {
      setError(errorMessage(e, 'No se pudo guardar.'))
      setGuardando(false)
    }
  }

  const registro = [nc.corregida_por, cuando(nc.corregida_at), nc.ot_folio].filter(Boolean).join(' · ')
  return (
    <li className="space-y-3 rounded-lg border bg-white p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-gray-900">{nc.descripcion}</p>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold',
          nc.severidad === 'critica' ? 'bg-red-600 text-white' : 'bg-gray-100 text-gray-700')}>
          {severidadLabel(nc.severidad)}
        </span>
      </div>

      <div className="flex gap-3">
        <Foto url={nc.foto_antes} titulo="Lo que informó" />
        <Foto url={nc.foto_despues} titulo="Cómo quedó" />
      </div>

      <div className="rounded-md bg-gray-50 px-3 py-2 text-sm">
        <div className="text-gray-900">{nc.correccion_nota || nc.accion_correctiva || 'El taller no dejó comentario.'}</div>
        <div className="mt-0.5 text-xs text-gray-600">{registro}</div>
      </div>
      {nc.calidad_devoluciones > 0 && nc.calidad_devolucion_nota && (
        <p className="text-xs text-amber-800">Antes la devolvió: «{nc.calidad_devolucion_nota}»</p>
      )}

      {puedeVerificar && (
        <>
          {devolviendo && (
            <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2} autoFocus
              aria-label="Qué falta por corregir" placeholder="¿Qué falta por corregir?"
              className="w-full rounded-md border px-3 py-2 text-sm" />
          )}
          <input ref={fotoRef} type="file" accept="image/*" className="hidden"
            onChange={(e) => { setFoto(e.target.files?.[0] ?? null); e.target.value = '' }} />
          <div className="flex flex-wrap items-center gap-2">
            {devolviendo ? (
              <>
                <button type="button" disabled={guardando || nota.trim().length < 5} onClick={() => resolver(false)}
                  className="rounded bg-red-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                  {guardando ? 'Enviando…' : 'Devolver al taller'}
                </button>
                <button type="button" disabled={guardando} onClick={() => setDevolviendo(false)}
                  className="rounded px-3 py-2.5 text-sm text-gray-700">Cancelar</button>
              </>
            ) : (
              <>
                <button type="button" disabled={guardando} onClick={() => resolver(true)}
                  className="flex items-center gap-1 rounded bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                  <CheckCircle2 className="h-4 w-4" /> {guardando ? 'Guardando…' : 'Quedó bien'}
                </button>
                <button type="button" disabled={guardando} onClick={() => setDevolviendo(true)}
                  className="flex items-center gap-1 rounded border border-red-300 px-4 py-2.5 text-sm font-semibold text-red-700 disabled:opacity-50">
                  <Undo2 className="h-4 w-4" /> Sigue mal
                </button>
              </>
            )}
            <button type="button" disabled={guardando} onClick={() => fotoRef.current?.click()}
              className="ml-auto flex items-center gap-1 rounded border px-3 py-2.5 text-sm text-gray-700">
              <Camera className="h-4 w-4" /> {foto ? 'Foto lista' : 'Agregar foto'}
            </button>
          </div>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </>
      )}
    </li>
  )
}

/** Solo lo que Calidad informó y el taller ya corrigió, con su registro. */
export function NcPorVerificar({ puedeVerificar }: { puedeVerificar: boolean }) {
  const qc = useQueryClient()
  const { data = [], isLoading, error } = useNcPorVerificar()
  const [aviso, setAviso] = useState<string | null>(null)
  const equipos = useMemo(() => agruparPorEquipo(data), [data])

  const listo = (texto: string) => {
    setAviso(texto)
    for (const queryKey of [QK_POR_VERIFICAR, ['aud-items'], ['aud-pendientes'], ['nc-auditoria'], ['nc-recepcion'],
      ['calidad-nc-equipos'], ['calidad-nc-abiertas']]) qc.invalidateQueries({ queryKey })
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Lo que usted informó y el taller ya corrigió. Revíselo en el equipo y diga si quedó bien.
      </p>
      {aviso && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm font-medium text-green-800">{aviso}</p>}
      {isLoading && <Spinner className="h-5 w-5" />}
      {error && <p className="text-sm text-red-700">No se pudo cargar: {errorMessage(error)}</p>}
      {!isLoading && !error && equipos.length === 0 && (
        <p className="rounded-lg border py-8 text-center text-sm text-muted-foreground">
          Nada por verificar. Cuando el taller corrija algo, aparecerá aquí y le avisará la campanita.
        </p>
      )}
      {equipos.map((e) => (
        <section key={e.activoId} className="space-y-2">
          <h2 className="text-base font-bold">
            {e.patente} <span className="text-sm font-normal text-muted-foreground">· {e.ncs.length} por verificar</span>
          </h2>
          <ul className="space-y-3">
            {e.ncs.map((nc) => <Tarjeta key={nc.id} nc={nc} puedeVerificar={puedeVerificar} onListo={listo} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}
