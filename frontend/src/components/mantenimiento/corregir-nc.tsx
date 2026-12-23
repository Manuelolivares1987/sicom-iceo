'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, CheckCircle2, Clock } from 'lucide-react'
import { errorMessage } from '@/lib/utils'
import { correccionesEnTelefono, queueCorreccion } from '@/lib/offline/taller-mecanico-sync'
import { getCorreccionesAbiertas, type CorreccionNc } from '@/lib/services/nc-correccion'

/** NC de Calidad en el teléfono del mecánico: foto de cómo quedó y «Corregida». */
export function CorregirNc({ ncId, otId, correccion, onCambio }: {
  ncId: string; otId: string; correccion: CorreccionNc; onCambio: () => void
}) {
  const qc = useQueryClient()
  const [foto, setFoto] = useState<File | null>(null)
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement | null>(null)
  const { data: guardadas = [] } = useQuery({
    queryKey: ['mec-pending', 'correcciones', otId],
    queryFn: () => correccionesEnTelefono(otId),
    networkMode: 'always', staleTime: 0, refetchInterval: 4000,
  })
  const vista = useMemo(() => (foto ? URL.createObjectURL(foto) : null), [foto])
  useEffect(() => () => { if (vista) URL.revokeObjectURL(vista) }, [vista])

  const enviar = async () => {
    if (!foto) return
    setEnviando(true); setError(null)
    try {
      await queueCorreccion({ otId, ncId, foto, nota: nota.trim() || null, nombre: localStorage.getItem('taller-mecanico') })
      setFoto(null); setNota('')
      onCambio()
    } catch (e) {
      setError(errorMessage(e, 'No se pudo guardar.'))
    } finally {
      setEnviando(false)
      qc.invalidateQueries({ queryKey: ['mec-pending'] })
    }
  }

  if (correccion.calidad_verificada_at) {
    return <p className="mt-2 flex items-center gap-1 text-xs font-medium text-green-700"><CheckCircle2 className="h-4 w-4" /> Calidad la verificó</p>
  }
  const guardada = guardadas.find((g) => g.ncId === ncId)
  if (guardada && !guardada.error) {
    return <p className="mt-2 flex items-center gap-1 text-xs font-medium text-amber-800"><Clock className="h-4 w-4" /> Guardada en este teléfono: sube sola con señal</p>
  }
  if (correccion.correccion_at && !guardada) {
    return <p className="mt-2 flex items-center gap-1 text-xs font-medium text-sky-800"><Clock className="h-4 w-4" /> Corregida: espera que Calidad la verifique</p>
  }
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2">
      {correccion.calidad_devoluciones > 0 && correccion.calidad_devolucion_nota && (
        <p className="text-xs font-semibold text-red-700">Calidad la devolvió: {correccion.calidad_devolucion_nota}</p>
      )}
      {guardada?.error && (
        <p role="alert" className="text-xs font-semibold text-red-700">
          No subió: {guardada.error} Su foto sigue en este teléfono y se reintenta sola; también puede mandar otra.
        </p>
      )}
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => ref.current?.click()}
          className="flex h-11 items-center gap-1 rounded-lg border border-emerald-400 bg-white px-3 text-xs font-semibold text-emerald-800">
          <Camera className="h-4 w-4" /> {foto ? 'Cambiar foto' : 'Foto de cómo quedó'}
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {vista && <img src={vista} alt="Cómo quedó" className="h-11 w-11 rounded border object-cover" />}
        <input ref={ref} type="file" accept="image/*" capture="environment" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) setFoto(f); e.target.value = '' }} />
      </div>
      <input value={nota} onChange={(e) => setNota(e.target.value)} aria-label="Qué se hizo" placeholder="¿Qué se hizo?"
        className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm" />
      <button type="button" disabled={!foto || enviando} onClick={enviar}
        className="w-full rounded-lg bg-emerald-700 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
        {enviando ? 'Guardando…' : foto ? 'Corregida' : 'Corregida (falta la foto)'}
      </button>
      {error && <p role="alert" className="text-xs font-medium text-red-700">{error}</p>}
    </div>
  )
}

/** Marca en la bandeja del jefe: en qué va la NC con Calidad. */
export function EstadoCalidadNc({ ncId }: { ncId: string }) {
  const { data = [] } = useQuery({
    queryKey: ['nc-recepcion', 'correcciones'], queryFn: getCorreccionesAbiertas, staleTime: 30_000,
  })
  const c = data.find((x) => x.id === ncId)
  if (!c) return null
  if (c.correccion_at) return <span className="mt-0.5 block text-[11px] font-semibold text-sky-800">Corregida: espera a Calidad</span>
  if (c.calidad_devoluciones > 0) {
    return <span className="mt-0.5 block text-[11px] font-semibold text-red-700">Calidad la devolvió: {c.calidad_devolucion_nota}</span>
  }
  return null
}
