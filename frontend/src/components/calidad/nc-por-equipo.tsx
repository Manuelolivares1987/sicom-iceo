'use client'

// [MIG744] Calidad limpia y clasifica las NC abiertas, patente por patente.
// Izquierda: equipos ordenados por NC con más de 30 días. Derecha: las NC del
// equipo elegido, con casillas y acciones en lote — confirmar severidad
// (Crítica / Mayor / Menor), cerrar con nota, diferir con plazo o archivar
// (deshacible desde Historial). Lo crítico no se difiere.

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Clock, Search } from 'lucide-react'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Badge } from '@/components/ui/badge'
import { supabase } from '@/lib/supabase'
import { cn, errorMessage } from '@/lib/utils'
import { SEVERIDAD_OPCIONES, severidadLabel, type SeveridadNC } from '@/lib/calidad-severidad'

interface EquipoNC {
  activo_id: string
  patente: string
  equipo: string | null
  abiertas: number
  mas_30d: number
  criticas: number
  sin_confirmar: number
  diferidas: number
  max_dias: number
}

interface NcAbierta {
  id: string
  activo_id: string
  descripcion: string
  severidad: string
  severidad_propuesta: string | null
  severidad_confirmada: boolean
  origen: string | null
  estado_planificacion: string | null
  foto_url: string | null
  created_at: string
  dias_abierta: number
  ot_folio: string | null
  plan_ot_folio: string | null
  diferida: boolean
}

type Accion = 'severidad' | 'cerrar' | 'diferir' | 'archivar'

export function NcPorEquipoCalidad({ puedeGestionar }: { puedeGestionar: boolean }) {
  const qc = useQueryClient()
  const [activoSel, setActivoSel] = useState<string | null>(null)
  const [buscar, setBuscar] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [nota, setNota] = useState('')
  // Sin valor por defecto: elegir «Menor» y confirmar en lote bajaba las Críticas sin querer.
  const [sevLote, setSevLote] = useState<SeveridadNC | ''>('')
  const [porConfirmar, setPorConfirmar] = useState<{ accion: Accion | 'propuesta'; texto: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)

  const equipos = useQuery({
    queryKey: ['calidad-nc-equipos'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_calidad_nc_por_equipo')
        .select('*')
        .order('mas_30d', { ascending: false })
        .order('abiertas', { ascending: false })
      if (error) throw error
      return (data ?? []) as EquipoNC[]
    },
  })

  const ncs = useQuery({
    queryKey: ['calidad-nc-abiertas', activoSel],
    enabled: !!activoSel,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_calidad_nc_abiertas')
        .select('*')
        .eq('activo_id', activoSel!)
        .order('created_at', { ascending: true })
      if (error) throw error
      // Primero las críticas, luego mayores y menores; dentro, las más antiguas.
      const orden = ['critica', 'alta', 'media']
      return ((data ?? []) as NcAbierta[]).sort((a, b) => orden.indexOf(a.severidad) - orden.indexOf(b.severidad))
    },
  })

  const lista = useMemo(() => {
    const q = buscar.trim().toLowerCase()
    return (equipos.data ?? []).filter((e) =>
      !q || e.patente?.toLowerCase().includes(q) || (e.equipo ?? '').toLowerCase().includes(q))
  }, [equipos.data, buscar])

  const totales = useMemo(() => {
    const e = equipos.data ?? []
    return {
      abiertas: e.reduce((s, x) => s + x.abiertas, 0),
      mas30: e.reduce((s, x) => s + x.mas_30d, 0),
      criticas: e.reduce((s, x) => s + x.criticas, 0),
      sinConfirmar: e.reduce((s, x) => s + x.sin_confirmar, 0),
    }
  }, [equipos.data])

  const equipoSel = (equipos.data ?? []).find((e) => e.activo_id === activoSel)
  const todas = ncs.data ?? []
  const todasSel = todas.length > 0 && todas.every((n) => sel.has(n.id))

  const toggle = (id: string) => setSel((s) => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id); else n.add(id)
    return n
  })

  const elegir = (id: string) => { setActivoSel(id); setSel(new Set()); setMsg(null); setNota('') }

  // Antes de tocar varias NC se muestra qué va a pasar (sin diálogos del navegador).
  const pedirConfirmacion = (accion: Accion | 'propuesta') => {
    setMsg(null)
    if (sel.size === 0) { setMsg({ ok: false, t: 'Marque al menos una NC.' }); return }
    if (accion === 'severidad' && !sevLote) { setMsg({ ok: false, t: 'Elija a qué severidad cambiar.' }); return }
    if (accion !== 'severidad' && accion !== 'propuesta' && nota.trim().length < 5) {
      setMsg({ ok: false, t: 'Escriba la nota (qué se verificó, motivo del diferido o del archivo).' })
      return
    }
    const elegidas = todas.filter((n) => sel.has(n.id))
    const criticas = elegidas.filter((n) => n.severidad === 'critica').length
    const enOT = elegidas.filter((n) => n.plan_ot_folio).length
    const partes: string[] = []
    if (accion === 'severidad' && sevLote !== 'critica' && criticas > 0) partes.push(`${criticas} hoy son Crítica y bajarán a ${severidadLabel(sevLote)}`)
    if ((accion === 'cerrar' || accion === 'archivar') && enOT > 0) partes.push(`${enOT} están planificadas en una OT: ${accion === 'cerrar' ? 'ciérrelas solo si el trabajo ya se hizo' : 'saldrán de la OT'}`)
    if ((accion === 'cerrar' || accion === 'archivar') && criticas > 0) partes.push(`${criticas} son Críticas`)
    const que = { propuesta: 'confirmar la severidad propuesta de', severidad: `cambiar a ${severidadLabel(sevLote as SeveridadNC)}`,
      cerrar: 'cerrar', diferir: 'diferir', archivar: 'archivar' }[accion]
    if (elegidas.length <= 3 && partes.length === 0) { void ejecutar(accion); return }
    setPorConfirmar({ accion, texto: `Va a ${que} ${elegidas.length} NC.${partes.length ? ' Ojo: ' + partes.join('; ') + '.' : ''}` })
  }

  const ejecutar = async (accion: Accion | 'propuesta') => {
    setPorConfirmar(null)
    setMsg(null)
    setBusy(true)
    // «Confirmar la propuesta»: cada NC queda con la severidad que ya tiene.
    const grupos: { ids: string[]; sev: string | null }[] = accion === 'propuesta'
      ? Array.from(new Set(todas.filter((n) => sel.has(n.id)).map((n) => n.severidad)))
          .map((sev) => ({ ids: todas.filter((n) => sel.has(n.id) && n.severidad === sev).map((n) => n.id), sev }))
      : [{ ids: Array.from(sel), sev: accion === 'severidad' ? sevLote : null }]
    let n = 0
    for (const g of grupos) {
      const { data, error } = await supabase.rpc('rpc_calidad_nc_gestionar', {
        p_ids: g.ids,
        p_accion: accion === 'propuesta' ? 'severidad' : accion,
        p_severidad: g.sev,
        p_nota: nota.trim() || null,
      })
      if (error) { setBusy(false); setMsg({ ok: false, t: errorMessage(error, 'No se pudo aplicar') }); return }
      n += (data as { n?: number } | null)?.n ?? g.ids.length
    }
    setBusy(false)
    const verbo = { propuesta: `con severidad confirmada`,
      severidad: `clasificada${n > 1 ? 's' : ''} como ${severidadLabel(sevLote as SeveridadNC)}`,
      cerrar: `cerrada${n > 1 ? 's' : ''}`, diferir: `diferida${n > 1 ? 's' : ''} con plazo`,
      archivar: `archivada${n > 1 ? 's' : ''} (se puede deshacer en Historial)` }[accion]
    setMsg({ ok: true, t: `${n} NC ${verbo}.` })
    setSel(new Set())
    if (accion !== 'severidad' && accion !== 'propuesta') setNota('')
    qc.invalidateQueries({ queryKey: ['calidad-nc-equipos'] })
    qc.invalidateQueries({ queryKey: ['calidad-nc-abiertas'] })
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ['NC abiertas', totales.abiertas, 'text-gray-900'],
          ['Con más de 30 días', totales.mas30, 'text-red-700'],
          ['Críticas', totales.criticas, 'text-red-700'],
          ['Severidad sin confirmar', totales.sinConfirmar, 'text-amber-600'],
        ].map(([t, v, c]) => (
          <Card key={t as string}><CardContent className="py-4">
            <div className="text-xs text-muted-foreground">{t}</div>
            <div className={cn('text-3xl font-bold', c as string)}>{equipos.isLoading ? '…' : (v as number)}</div>
          </CardContent></Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Equipos con NC abiertas</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <div className="relative">
              <Search className="absolute left-2 top-2 h-4 w-4 text-gray-400" />
              <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar patente"
                className="w-full rounded-md border py-1.5 pl-8 pr-2 text-sm" />
            </div>
            {equipos.isLoading ? <div className="flex justify-center py-6"><Spinner /></div> : (
              <div className="max-h-[560px] space-y-1 overflow-auto">
                {lista.map((e) => (
                  <button key={e.activo_id} onClick={() => elegir(e.activo_id)}
                    className={cn('w-full rounded-md border px-2 py-1.5 text-left text-sm',
                      activoSel === e.activo_id ? 'border-emerald-500 bg-emerald-50' : 'hover:bg-gray-50')}>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{e.patente}</span>
                      <span className="text-xs text-gray-600">{e.abiertas} abiertas</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-1 text-[11px]">
                      {e.mas_30d > 0 && <span className="rounded bg-red-100 px-1 text-red-800">{e.mas_30d} &gt; 30 días</span>}
                      {e.criticas > 0 && <span className="rounded bg-red-600 px-1 text-white">{e.criticas} críticas</span>}
                      {e.sin_confirmar > 0 && <span className="rounded bg-amber-100 px-1 text-amber-800">{e.sin_confirmar} sin confirmar</span>}
                    </div>
                  </button>
                ))}
                {!lista.length && <p className="py-6 text-center text-sm text-muted-foreground">Sin NC abiertas.</p>}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {equipoSel ? `${equipoSel.patente} · ${equipoSel.abiertas} NC abiertas` : 'Elija un equipo'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {!activoSel ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                Empiece por los equipos con más NC antiguas: revise cada una y ciérrela, difiérala o archívela.
              </p>
            ) : ncs.isLoading ? <div className="flex justify-center py-8"><Spinner /></div> : (
              <>
                {puedeGestionar && (
                  <div className="space-y-2 rounded-lg border bg-gray-50 p-2">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">{sel.size} seleccionada{sel.size === 1 ? '' : 's'}</span>
                      <button disabled={busy} onClick={() => pedirConfirmacion('propuesta')}
                        className="rounded-md bg-gray-800 px-2 py-1 text-xs font-medium text-white disabled:opacity-50">
                        Confirmar la severidad propuesta
                      </button>
                      <span className="text-xs text-gray-500">o</span>
                      <select value={sevLote} onChange={(e) => setSevLote(e.target.value as SeveridadNC | '')}
                        className="rounded border px-2 py-1 text-sm">
                        <option value="">Cambiar a…</option>
                        {SEVERIDAD_OPCIONES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                      {sevLote && (
                        <button disabled={busy} onClick={() => pedirConfirmacion('severidad')}
                          className="rounded-md border border-gray-800 px-2 py-1 text-xs font-medium text-gray-800 disabled:opacity-50">
                          Cambiar a {severidadLabel(sevLote)}
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input value={nota} onChange={(e) => setNota(e.target.value)}
                        placeholder="Nota: qué se verificó / motivo del diferido o del archivo"
                        className="min-w-[240px] flex-1 rounded-md border px-2 py-1 text-sm" />
                      <button disabled={busy} onClick={() => pedirConfirmacion('cerrar')}
                        className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-medium text-white disabled:opacity-50">Cerrar</button>
                      <button disabled={busy} onClick={() => pedirConfirmacion('diferir')}
                        className="rounded-md bg-amber-600 px-2 py-1 text-xs font-medium text-white disabled:opacity-50">Diferir con plazo</button>
                      <button disabled={busy} onClick={() => pedirConfirmacion('archivar')}
                        className="rounded-md bg-gray-500 px-2 py-1 text-xs font-medium text-white disabled:opacity-50">Archivar</button>
                    </div>
                    <p className="text-[11px] text-gray-500">
                      {SEVERIDAD_OPCIONES.map((o) => `${o.label}: ${o.ayuda}`).join(' · ')}
                    </p>
                  </div>
                )}
                {porConfirmar && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    <span className="flex-1">{porConfirmar.texto}</span>
                    <button disabled={busy} onClick={() => ejecutar(porConfirmar.accion)}
                      className="rounded-md bg-amber-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">Sí, aplicar</button>
                    <button onClick={() => setPorConfirmar(null)} className="rounded-md px-2 py-1 text-xs text-gray-700">Cancelar</button>
                  </div>
                )}
                {msg && (
                  <div className={cn('rounded-md px-3 py-2 text-sm', msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700')}>
                    {msg.t}
                  </div>
                )}

                <div className="divide-y rounded-md border">
                  <label className="flex items-center gap-2 bg-gray-50 px-2 py-1.5 text-xs text-gray-600">
                    <input type="checkbox" checked={todasSel} disabled={!puedeGestionar}
                      onChange={() => setSel(todasSel ? new Set() : new Set(todas.map((n) => n.id)))} />
                    Seleccionar todas
                  </label>
                  {todas.map((n) => (
                    <label key={n.id} className="flex cursor-pointer items-start gap-2 px-2 py-2 text-sm hover:bg-gray-50">
                      <input type="checkbox" className="mt-1" checked={sel.has(n.id)} disabled={!puedeGestionar}
                        onChange={() => toggle(n.id)} />
                      {n.foto_url && (
                        <a href={n.foto_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={n.foto_url} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
                        </a>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-gray-900">{n.descripcion}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500">
                          <Badge variant={n.severidad as never} className="text-[10px]">{severidadLabel(n.severidad)}</Badge>
                          {n.severidad_confirmada
                            ? <span className="inline-flex items-center gap-0.5 text-green-700"><CheckCircle2 className="h-3 w-3" />confirmada</span>
                            : <span className="inline-flex items-center gap-0.5 text-amber-700"><AlertTriangle className="h-3 w-3" />por confirmar</span>}
                          <span className={cn('inline-flex items-center gap-0.5', n.dias_abierta > 30 && 'text-red-700')}>
                            <Clock className="h-3 w-3" />{n.dias_abierta} días
                          </span>
                          {n.diferida && <span className="rounded bg-amber-100 px-1 text-amber-800">diferida</span>}
                          {n.plan_ot_folio && <span>OT {n.plan_ot_folio}</span>}
                          {n.origen && <span>· {n.origen.replace(/_/g, ' ')}</span>}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
