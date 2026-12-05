'use client'

// [MIG743] Salidas a arriendo vistas por Calidad: cuántas salieron con el
// informe de salida firmado y cuáles salieron sin él (por excepción de gerencia
// o por un camino masivo como el cierre diario). Calidad las revisa una a una.

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck, ShieldAlert, ShieldOff, CheckCircle2 } from 'lucide-react'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { supabase } from '@/lib/supabase'
import { cn, errorMessage } from '@/lib/utils'

interface Salida {
  id: string
  activo_id: string
  patente: string
  equipo: string | null
  momento: 'arrendado' | 'ot_entrega' | 'acta_entrega'
  con_liberacion: boolean
  folio: string | null
  auditoria_id: string | null
  excepcion_id: string | null
  excepcion_motivo: string | null
  excepcion_autorizo: string | null
  origen: string | null
  usuario: string | null
  created_at: string
  revisada_at: string | null
  revisada_por: string | null
  revisada_nota: string | null
}

const MOMENTO: Record<Salida['momento'], string> = {
  arrendado: 'Cambio a arrendado',
  ot_entrega: 'OT de entrega',
  acta_entrega: 'Acta de entrega',
}

const fecha = (iso: string) =>
  new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export function SalidasArriendoCalidad({ puedeRevisar }: { puedeRevisar: boolean }) {
  const qc = useQueryClient()
  const [dias, setDias] = useState(30)
  const [nota, setNota] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['calidad-salidas', dias],
    queryFn: async () => {
      const desde = new Date(Date.now() - dias * 86_400_000).toISOString()
      const { data, error } = await supabase
        .from('v_calidad_salidas')
        .select('*')
        .gte('created_at', desde)
        .order('created_at', { ascending: false })
        .limit(500)
      if (error) throw error
      return (data ?? []) as Salida[]
    },
  })

  // Un equipo puede dejar varias filas en la misma salida (OT de entrega + cambio
  // a arrendado). Para el indicador cuenta una salida por equipo y día.
  const kpi = useMemo(() => {
    const porDia = new Map<string, boolean>()
    for (const s of data ?? []) {
      const k = `${s.activo_id}|${s.created_at.slice(0, 10)}`
      porDia.set(k, (porDia.get(k) ?? false) || s.con_liberacion)
    }
    const total = porDia.size
    const ok = Array.from(porDia.values()).filter(Boolean).length
    return { total, ok, pct: total ? Math.round((100 * ok) / total) : null }
  }, [data])

  const sinLiberacion = (data ?? []).filter((s) => !s.con_liberacion)
  const porRevisar = sinLiberacion.filter((s) => !s.revisada_at)

  const revisar = async (id: string) => {
    setErr(null)
    const { error } = await supabase.rpc('rpc_calidad_revisar_salida', {
      p_salida_id: id,
      p_nota: nota[id] ?? '',
    })
    if (error) { setErr(errorMessage(error, 'No se pudo marcar como revisada')); return }
    qc.invalidateQueries({ queryKey: ['calidad-salidas'] })
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="py-4">
          <div className="text-xs text-muted-foreground">Salidas con firma de Calidad</div>
          <div className={cn('text-3xl font-bold',
            kpi.pct === null ? 'text-gray-400' : kpi.pct === 100 ? 'text-green-700' : kpi.pct >= 90 ? 'text-amber-600' : 'text-red-700')}>
            {kpi.pct === null ? '—' : `${kpi.pct} %`}
          </div>
          <div className="text-xs text-muted-foreground">{kpi.ok} de {kpi.total} en {dias} días · meta 100 %</div>
        </CardContent></Card>
        <Card><CardContent className="py-4">
          <div className="text-xs text-muted-foreground">Salieron sin liberación</div>
          <div className="text-3xl font-bold text-red-700">{sinLiberacion.length}</div>
          <div className="text-xs text-muted-foreground">por excepción o por cierre diario</div>
        </CardContent></Card>
        <Card><CardContent className="py-4">
          <div className="text-xs text-muted-foreground">Por revisar</div>
          <div className="text-3xl font-bold text-amber-600">{porRevisar.length}</div>
          <div className="text-xs text-muted-foreground">auditar el equipo y dejar nota</div>
        </CardContent></Card>
      </div>

      <div className="flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">Período:</span>
        {[7, 30, 90].map((d) => (
          <button key={d} onClick={() => setDias(d)}
            className={cn('rounded-md px-2 py-1', dias === d ? 'bg-emerald-600 text-white' : 'bg-gray-100 text-gray-700')}>
            {d} días
          </button>
        ))}
      </div>

      {err && <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}

      <Card>
        <CardHeader><CardTitle className="text-base">Salidas a arriendo</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <div className="flex justify-center py-8"><Spinner /></div>
            : !data?.length ? <p className="py-8 text-center text-sm text-muted-foreground">Sin salidas en el período.</p>
            : (
            <div className="divide-y">
              {data.map((s) => (
                <div key={s.id} className="flex flex-wrap items-start gap-3 py-2 text-sm">
                  <div className="w-28 shrink-0 text-xs text-muted-foreground">{fecha(s.created_at)}</div>
                  <div className="w-24 shrink-0 font-semibold">{s.patente}</div>
                  <div className="w-36 shrink-0 text-xs text-gray-600">{MOMENTO[s.momento]}</div>
                  <div className="min-w-0 flex-1">
                    {s.con_liberacion ? (
                      <span className="inline-flex items-center gap-1 text-green-700">
                        <ShieldCheck className="h-4 w-4" />
                        {s.auditoria_id
                          ? <a className="underline" href={`/informe-salida/${s.auditoria_id}`} target="_blank" rel="noreferrer">{s.folio}</a>
                          : s.folio}
                      </span>
                    ) : s.excepcion_id ? (
                      <span className="inline-flex items-start gap-1 text-amber-700">
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>Excepción de {s.excepcion_autorizo ?? 'gerencia'}: {s.excepcion_motivo}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-red-700">
                        <ShieldOff className="h-4 w-4" /> Sin liberación
                        {s.usuario && <span className="text-xs text-gray-500">· {s.usuario}</span>}
                      </span>
                    )}
                    {!s.con_liberacion && (
                      s.revisada_at ? (
                        <div className="mt-1 flex items-center gap-1 text-xs text-gray-600">
                          <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                          Revisada por {s.revisada_por ?? '—'} el {fecha(s.revisada_at)}{s.revisada_nota ? `: ${s.revisada_nota}` : ''}
                        </div>
                      ) : puedeRevisar && (
                        <div className="mt-1 flex gap-2">
                          <input
                            value={nota[s.id] ?? ''}
                            onChange={(e) => setNota((n) => ({ ...n, [s.id]: e.target.value }))}
                            placeholder="Nota de la revisión (ej. auditado en faena, INF-SAL-…)"
                            className="flex-1 rounded-md border px-2 py-1 text-xs"
                          />
                          <button onClick={() => revisar(s.id)}
                            className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-medium text-white">
                            Marcar revisada
                          </button>
                        </div>
                      )
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
