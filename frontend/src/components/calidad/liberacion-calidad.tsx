'use client'

// [MIG743] Estado de la liberación de Calidad de un equipo.
// Ningún equipo sale a arriendo sin el informe de salida (INF-SAL) firmado por
// Calidad y vigente. La base de datos bloquea; este componente lo muestra ANTES
// de que el usuario lo intente, y deja a gerencia autorizar una salida
// excepcional con motivo (48 h, queda registrada y avisa a Calidad).

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck, ShieldAlert, ShieldOff } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePermissions } from '@/hooks/use-permissions'
import { cn, errorMessage } from '@/lib/utils'

export interface LiberacionCalidad {
  ok: boolean
  tipo: 'liberacion' | 'excepcion' | 'sin_liberacion'
  folio?: string | null
  auditoria_id?: string | null
  vigente_hasta?: string | null
  motivo?: string | null
  autorizado_nombre?: string | null
  ultima_folio?: string | null
  ultima_vigente_hasta?: string | null
}

const ROLES_EXCEPCION = ['administrador', 'gerencia', 'subgerente_operaciones']

const fechaHora = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString('es-CL', {
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
      })
    : '—'

export function useLiberacionCalidad(activoId: string | null | undefined) {
  return useQuery({
    queryKey: ['calidad-liberacion', activoId],
    enabled: !!activoId,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_calidad_liberacion_vigente', {
        p_activo_id: activoId,
      })
      if (error) throw error
      return data as LiberacionCalidad
    },
  })
}

export function LiberacionCalidadAviso({
  activoId,
  className,
}: {
  activoId: string | null | undefined
  className?: string
}) {
  const { rol } = usePermissions()
  const qc = useQueryClient()
  const { data, isLoading } = useLiberacionCalidad(activoId)
  const [abrir, setAbrir] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  if (!activoId || isLoading || !data) return null

  const puedeExcepcion = !!rol && ROLES_EXCEPCION.includes(rol)

  const autorizar = async () => {
    setErr(null)
    if (motivo.trim().length < 10) {
      setErr('Explique el motivo (mínimo 10 caracteres).')
      return
    }
    setGuardando(true)
    const { error } = await supabase.rpc('rpc_calidad_autorizar_salida_excepcional', {
      p_activo_id: activoId,
      p_motivo: motivo.trim(),
    })
    setGuardando(false)
    if (error) {
      setErr(errorMessage(error, 'No se pudo autorizar la salida'))
      return
    }
    setAbrir(false)
    setMotivo('')
    qc.invalidateQueries({ queryKey: ['calidad-liberacion', activoId] })
  }

  if (data.tipo === 'liberacion') {
    return (
      <div className={cn('flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800', className)}>
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <span className="font-semibold">Liberado por Calidad</span>
          {' · '}
          {data.auditoria_id ? (
            <a href={`/informe-salida/${data.auditoria_id}`} target="_blank" rel="noreferrer" className="underline">
              {data.folio}
            </a>
          ) : data.folio}
          {' · vigente hasta '}{fechaHora(data.vigente_hasta)}
        </div>
      </div>
    )
  }

  if (data.tipo === 'excepcion') {
    return (
      <div className={cn('flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800', className)}>
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <span className="font-semibold">Salida autorizada por excepción</span>
          {' de '}{data.autorizado_nombre ?? 'gerencia'}{' hasta '}{fechaHora(data.vigente_hasta)}.
          <div className="text-xs">Motivo: {data.motivo}</div>
        </div>
      </div>
    )
  }

  return (
    <div className={cn('rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800', className)}>
      <div className="flex items-start gap-2">
        <ShieldOff className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="flex-1">
          <span className="font-semibold">Sin liberación de Calidad: no puede salir a arriendo.</span>
          <div className="text-xs">
            {data.ultima_folio
              ? `Su último informe de salida (${data.ultima_folio}) venció el ${fechaHora(data.ultima_vigente_hasta)}.`
              : 'No tiene informe de salida.'}
            {' '}Pida a Calidad la auditoría de salida.
          </div>
          {puedeExcepcion && !abrir && (
            <button
              type="button"
              onClick={() => setAbrir(true)}
              className="mt-1 text-xs font-medium text-red-900 underline"
            >
              Autorizar salida excepcional (gerencia)
            </button>
          )}
        </div>
      </div>
      {abrir && (
        <div className="mt-2 space-y-2">
          <textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            rows={2}
            placeholder="Motivo de la salida sin liberación (queda registrado y Calidad recibe el aviso)"
            className="w-full rounded-md border border-red-200 bg-white px-2 py-1 text-sm text-gray-900"
          />
          {err && <div className="text-xs text-red-700">{err}</div>}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={guardando}
              onClick={autorizar}
              className="rounded-md bg-red-700 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
            >
              {guardando ? 'Autorizando…' : 'Autorizar por 48 h'}
            </button>
            <button
              type="button"
              onClick={() => { setAbrir(false); setErr(null) }}
              className="rounded-md px-3 py-1 text-xs text-red-900"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
