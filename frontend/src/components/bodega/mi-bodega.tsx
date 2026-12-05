'use client'

/**
 * «Mi bodega» — la pantalla del bodeguero en mundos (05-12-2026).
 *
 * Manuel: «lo vemos en mundos: el mundo de taller, el mundo de despacho de
 * combustible de Coquimbo, el mundo del lubricante y el mundo de las bodegas de
 * Franke, Romeral y Coquimbo, y todo esto tiene que convivir». Y: «hay que
 * auditar lo que despache de combustible».
 *
 * Arriba, 4 tarjetas (una por mundo) con su número más importante; abajo, el
 * mundo elegido. Los números salen de rpc_bodega_mundos (MIG753) y la
 * auditoría de v_combustible_auditoria_despachos.
 */

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRightLeft, Building2, CheckCircle2, Droplets, Fuel, Gauge, Loader2, Package, PackagePlus,
  RefreshCw, ShieldAlert, Wrench,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/auth-context'
import { cn } from '@/lib/utils'
import { BotonGrande, ChipEstado, EncabezadoPillado, Seccion, type Tono } from '@/components/operaciones/ui'
import { HoyEnBodega } from './hoy-en-bodega'
import { useRequiereSenal } from '@/hooks/use-senal'
import { DatosDeHace } from '@/components/offline/datos-de-hace'
import { AbraConSenal, useSinDatosSinSenal } from '@/components/offline/sin-datos-sin-senal'

type Mundo = 'taller' | 'combustible' | 'lubricantes' | 'bodegas'

interface Mundos {
  taller: { vales_por_entregar: number; vales_atrasados: number; listos_retirar: number; por_conseguir: number }
  combustible: {
    estanques: { id: string; codigo: string; nombre: string; capacidad_lt: number; stock_lt: number; pct: number; bajo_minimo: boolean; minimo_lt: number }[]
    stock_total_lt: number; hoy_litros: number; hoy_despachos: number; mes_litros: number
    mes_por_empresa: { empresa: string; litros: number; despachos: number }[]
    auditoria_rojo: number; auditoria_ambar: number; auditoria_sin_revisar: number; auditoria_observados: number
  }
  lubricantes: { productos: number; valor: number; bajo_minimo: number; salidas_30d: number; lista: { id: string; nombre: string; cantidad: number; minimo: number }[] }
  bodegas: { codigo: string; nombre: string; items: number; valor: number; bajo_minimo: number; ultimo_movimiento: string | null
             combustible_lt: number | null; combustible_capacidad_lt: number | null; envios_en_camino: number }[]
  calculado_at: string
}

interface Despacho {
  kardex_id: string; fecha_movimiento: string; folio_movimiento: string | null; tipo_texto: string
  estanque_nombre: string | null; patente: string | null; empresa: string | null; litros: number
  litros_promedio_patente: number | null; kilometraje_vehiculo: number | null; km_anterior: number | null
  nombre_receptor: string | null; despachado_por: string | null; despachado_por_id: string | null
  foto_patente_url: string | null; foto_medidor_inicial_url: string | null; foto_medidor_final_url: string | null
  firma_receptor_url: string | null; recarga_dia_motivo: string | null
  senales: string[]; nivel: 'rojo' | 'ambar' | 'ok'
  revision_estado: 'ok' | 'observado' | null; revision_nota: string | null; revisado_por: string | null
}

const SENAL: Record<string, string> = {
  sin_foto_patente: 'Sin foto de la patente',
  sin_firma: 'Sin firma de quien recibe',
  sin_fotos_medidor: 'Faltan fotos del medidor',
  medidor_no_cuadra: 'El medidor no cuadra con los litros',
  km_retrocede: 'El kilometraje retrocedió',
  segunda_carga_dia: 'Segunda carga del día',
  litros_altos: 'Muchos litros para esta patente',
  fuera_horario: 'Fuera de horario',
  foto_otra_hora: 'Foto tomada a otra hora',
}
const ROLES_AUDITA = ['administrador', 'gerencia', 'subgerente_operaciones', 'jefe_operaciones', 'operador_abastecimiento']

const lt = (n: number | null | undefined) => `${Math.round(Number(n ?? 0)).toLocaleString('es-CL')} lt`
const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`

function useMundos() {
  return useQuery({
    queryKey: ['bodega-mundos'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rpc_bodega_mundos')
      if (error) throw error
      return data as Mundos
    },
    refetchInterval: 120_000,
  })
}

function useAuditoria(filtro: 'por_revisar' | 'todos' | 'observados') {
  return useQuery({
    queryKey: ['comb-auditoria', filtro],
    queryFn: async () => {
      let q = supabase.from('v_combustible_auditoria_despachos').select('*').order('fecha_movimiento', { ascending: false }).limit(200)
      if (filtro === 'por_revisar') q = q.is('revision_estado', null).neq('nivel', 'ok')
      if (filtro === 'observados') q = q.eq('revision_estado', 'observado')
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as Despacho[]
    },
  })
}

export function MiBodega() {
  const router = useRouter()
  const sp = useSearchParams()
  const mundo = (sp.get('mundo') as Mundo) || 'taller'
  const qc = useQueryClient()
  const { data: d, isLoading, isFetching, error } = useMundos()
  // [Ola 2 offline] Sin señal se ve lo último cargado (bodega-mundos y la
  // auditoría están en la lista blanca de consultas-persistentes).
  const sinDatos = useSinDatosSinSenal(d !== undefined)
  const ir = (m: Mundo) => router.replace(`?mundo=${m}`, { scroll: false })

  const cqb = d?.bodegas.find((b) => b.codigo === 'BOD-CQB-F01')
  const auditRojo = d?.combustible.auditoria_rojo ?? 0

  const tarjetas: { m: Mundo; titulo: string; icono: typeof Wrench; numero: string; detalle: string; tono: Tono }[] = [
    { m: 'taller', titulo: 'Taller', icono: Wrench,
      numero: String((d?.taller.listos_retirar ?? 0) + (d?.taller.por_conseguir ?? 0)),
      detalle: d ? `${d.taller.listos_retirar} listos para entregar · ${d.taller.por_conseguir} por conseguir` : '',
      tono: d?.taller.vales_atrasados ? 'rojo' : d?.taller.por_conseguir ? 'ambar' : 'verde' },
    { m: 'combustible', titulo: 'Combustible Coquimbo', icono: Fuel,
      numero: lt(d?.combustible.stock_total_lt),
      detalle: d ? `Hoy: ${lt(d.combustible.hoy_litros)} en ${d.combustible.hoy_despachos} despachos${auditRojo ? ` · ${auditRojo} para revisar` : ''}` : '',
      tono: auditRojo ? 'rojo' : d?.combustible.estanques.some((e) => e.bajo_minimo) ? 'ambar' : 'verde' },
    { m: 'lubricantes', titulo: 'Lubricantes', icono: Droplets,
      numero: String(d?.lubricantes.productos ?? '—'),
      detalle: d ? `productos con stock${d.lubricantes.bajo_minimo ? ` · ${d.lubricantes.bajo_minimo} bajo el mínimo` : ''}` : '',
      tono: d?.lubricantes.bajo_minimo ? 'ambar' : 'verde' },
    { m: 'bodegas', titulo: 'Bodegas', icono: Building2,
      numero: String(d?.bodegas.length ?? '—'),
      detalle: 'Coquimbo · Franke · Romeral',
      tono: d?.bodegas.some((b) => b.bajo_minimo > 0) ? 'ambar' : 'verde' },
  ]

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-16">
      <EncabezadoPillado
        titulo="Mi bodega"
        subtitulo="Taller, combustible, lubricantes y bodegas de faena en un solo lugar"
        derecha={
          <button type="button" onClick={() => { qc.invalidateQueries({ queryKey: ['bodega-mundos'] }); qc.invalidateQueries({ queryKey: ['comb-auditoria'] }) }}
            className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} /> Actualizar
          </button>
        }
      />
      <DatosDeHace queryKey={['bodega-mundos']} />
      {error && !sinDatos && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">No se pudo cargar: {(error as Error).message}</div>}
      {sinDatos && mundo !== 'taller' && <AbraConSenal que="Mi bodega" />}

      {/* Los 4 mundos: tocar uno lo abre abajo */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" role="tablist">
        {tarjetas.map((t) => {
          const activo = mundo === t.m
          return (
            <button key={t.m} type="button" role="tab" aria-selected={activo} onClick={() => ir(t.m)}
              className={cn('flex flex-col rounded-2xl border-2 p-4 text-left shadow-sm transition',
                activo ? 'border-pillado-green-600 bg-white ring-4 ring-pillado-green-100' : 'border-gray-200 bg-white hover:border-gray-300')}>
              <div className="flex items-center justify-between">
                <span className="text-base font-semibold text-pillado-ink">{t.titulo}</span>
                <span className={cn('flex h-9 w-9 items-center justify-center rounded-xl text-white',
                  t.tono === 'rojo' ? 'bg-red-600' : t.tono === 'ambar' ? 'bg-amber-500' : 'bg-pillado-green-600')}>
                  <t.icono className="h-5 w-5" />
                </span>
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-pillado-ink">
                {isLoading ? <span className="inline-block h-8 w-20 animate-pulse rounded bg-gray-200" /> : t.numero}
              </div>
              <div className="mt-1 text-sm text-gray-600">{t.detalle}</div>
            </button>
          )
        })}
      </div>

      {mundo === 'taller' && <HoyEnBodega embebido />}
      {mundo === 'combustible' && d && <MundoCombustible d={d} />}
      {mundo === 'lubricantes' && d && <MundoLubricantes d={d} />}
      {mundo === 'bodegas' && d && <MundoBodegas d={d} cqbValor={cqb?.valor ?? 0} />}
    </div>
  )
}

// ── Combustible Coquimbo ─────────────────────────────────────────────────────
function MundoCombustible({ d }: { d: Mundos }) {
  const c = d.combustible
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <BotonGrande href="/dashboard/combustible/salida"><Fuel className="h-5 w-5" /> Cargar combustible</BotonGrande>
        <BotonGrande tono="blanco" href="/dashboard/combustible/ingreso"><PackagePlus className="h-5 w-5" /> Llegó un camión</BotonGrande>
        <BotonGrande tono="blanco" href="/dashboard/combustible/traspaso"><ArrowRightLeft className="h-5 w-5" /> Traspaso</BotonGrande>
        <BotonGrande tono="blanco" href="/dashboard/combustible/control"><Gauge className="h-5 w-5" /> Medir estanques</BotonGrande>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Seccion titulo="Estanques de Coquimbo">
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            {c.estanques.length === 0 && <p className="text-sm text-gray-600">No hay estanques activos.</p>}
            {c.estanques.map((e) => (
              <div key={e.id}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-semibold text-pillado-ink">{e.nombre}</span>
                  <span className="tabular-nums text-gray-700">{lt(e.stock_lt)} de {lt(e.capacidad_lt)}</span>
                </div>
                <div className="mt-1 h-4 overflow-hidden rounded-full bg-gray-100">
                  <div className={cn('h-full rounded-full', e.bajo_minimo ? 'bg-red-500' : e.pct < 25 ? 'bg-amber-500' : 'bg-pillado-green-600')}
                    style={{ width: `${Math.min(100, Math.max(2, e.pct))}%` }} />
                </div>
                {e.bajo_minimo && <p className="mt-1 text-sm text-red-700">Bajo el mínimo ({lt(e.minimo_lt)}): pedir combustible.</p>}
              </div>
            ))}
          </div>
        </Seccion>

        <Seccion titulo="Despachado este mes">
          <div className="rounded-2xl border border-gray-200 bg-white shadow-sm">
            <div className="flex items-baseline justify-between border-b px-4 py-3">
              <span className="text-sm text-gray-600">Total del mes</span>
              <span className="text-2xl font-bold tabular-nums text-pillado-ink">{lt(c.mes_litros)}</span>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-gray-500"><th className="px-4 py-2 font-medium">Para quién</th><th className="px-4 py-2 text-right font-medium">Despachos</th><th className="px-4 py-2 text-right font-medium">Litros</th></tr></thead>
              <tbody>
                {c.mes_por_empresa.map((e) => (
                  <tr key={e.empresa} className="border-t">
                    <td className="px-4 py-2 font-medium text-pillado-ink">{e.empresa}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{e.despachos}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{lt(e.litros)}</td>
                  </tr>
                ))}
                {c.mes_por_empresa.length === 0 && <tr><td colSpan={3} className="px-4 py-3 text-gray-600">Sin despachos este mes.</td></tr>}
              </tbody>
            </table>
          </div>
        </Seccion>
      </div>

      <AuditoriaCombustible resumen={c} />
    </div>
  )
}

function AuditoriaCombustible({ resumen }: { resumen: Mundos['combustible'] }) {
  const { perfil } = useAuth()
  const qc = useQueryClient()
  const puedeAuditar = !!perfil?.rol && ROLES_AUDITA.includes(perfil.rol)
  const [filtro, setFiltro] = useState<'por_revisar' | 'todos' | 'observados'>('por_revisar')
  const { data: filas = [], isLoading } = useAuditoria(filtro)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [nota, setNota] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  // [Ola 2 offline] Auditar es control (firma de quien revisa): exige señal.
  const { puede: conSenal, motivo: sinSenal } = useRequiereSenal()

  const elegibles = useMemo(() => filas.filter((f) => f.despachado_por_id !== perfil?.id), [filas, perfil?.id])
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const revisar = async (estado: 'ok' | 'observado') => {
    setMsg(null)
    if (estado === 'observado' && nota.trim().length < 5) { setMsg({ ok: false, t: 'Para observar, escriba qué está mal.' }); return }
    setBusy(true)
    const { error } = await supabase.rpc('rpc_combustible_auditar', { p_ids: Array.from(sel), p_estado: estado, p_nota: nota.trim() || null })
    setBusy(false)
    if (error) { setMsg({ ok: false, t: error.message }); return }
    setMsg({ ok: true, t: `${sel.size} despacho${sel.size === 1 ? '' : 's'} ${estado === 'ok' ? 'revisado' : 'observado'}${sel.size === 1 ? '' : 's'}.` })
    setSel(new Set()); setNota('')
    qc.invalidateQueries({ queryKey: ['comb-auditoria'] }); qc.invalidateQueries({ queryKey: ['bodega-mundos'] })
  }

  return (
    <Seccion titulo="Auditoría de despachos"
      derecha={<span className="text-sm text-gray-600">{resumen.auditoria_sin_revisar} sin revisar · {resumen.auditoria_observados} observados</span>}>
      <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <p className="text-sm text-gray-700">
          Cada despacho queda con su foto de patente, fotos del medidor y firma. El sistema marca lo raro:
          <strong className="text-red-700"> rojo</strong> = falta evidencia o el kilometraje retrocedió;
          <strong className="text-amber-700"> ámbar</strong> = segunda carga del día, muchos litros para esa patente o fuera de horario.
          {puedeAuditar ? ' Marque los que revisó.' : ' La jefatura los revisa.'}
        </p>
        <div className="flex flex-wrap gap-2">
          {([['por_revisar', `Para revisar (${resumen.auditoria_rojo + resumen.auditoria_ambar})`], ['observados', `Observados (${resumen.auditoria_observados})`], ['todos', 'Todos (60 días)']] as const).map(([k, t]) => (
            <button key={k} type="button" onClick={() => { setFiltro(k); setSel(new Set()) }}
              className={cn('min-h-[44px] rounded-xl border-2 px-3 text-sm font-semibold',
                filtro === k ? 'border-pillado-green-600 bg-pillado-green-600 text-white' : 'border-gray-300 bg-white text-pillado-ink')}>
              {t}
            </button>
          ))}
        </div>

        {puedeAuditar && sel.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-pillado-green-50 p-3">
            <span className="text-sm font-semibold text-pillado-ink">{sel.size} elegido{sel.size === 1 ? '' : 's'}</span>
            <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota (obligatoria para observar)"
              className="min-w-[220px] flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            {!conSenal && <span className="w-full text-sm font-semibold text-amber-800">{sinSenal}: revisar despachos no se puede dejar pendiente.</span>}
            <button type="button" disabled={busy || !conSenal} onClick={() => revisar('ok')}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-pillado-green-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Revisado OK
            </button>
            <button type="button" disabled={busy || !conSenal} onClick={() => revisar('observado')}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
              <ShieldAlert className="h-4 w-4" /> Observar
            </button>
          </div>
        )}
        {msg && <p className={cn('text-sm', msg.ok ? 'text-pillado-green-800' : 'text-red-700')}>{msg.t}</p>}

        {isLoading && <Loader2 className="h-5 w-5 animate-spin text-gray-400" />}
        {!isLoading && !conSenal && filas.length === 0 && <AbraConSenal compacto que="la auditoría" />}
        {!isLoading && conSenal && filas.length === 0 && (
          <p className="flex items-center gap-2 text-sm text-pillado-green-800"><CheckCircle2 className="h-4 w-4" /> Nada pendiente de revisar.</p>
        )}
        <div className="divide-y">
          {filas.map((f) => {
            const propio = f.despachado_por_id === perfil?.id
            return (
              <div key={f.kardex_id} className="flex flex-wrap items-start gap-3 py-3">
                {puedeAuditar && (
                  <input type="checkbox" className="mt-1 h-5 w-5" disabled={propio} checked={sel.has(f.kardex_id)}
                    onChange={() => toggle(f.kardex_id)} aria-label={`Elegir despacho ${f.patente ?? ''}`}
                    title={propio ? 'No puede auditar un despacho que hizo usted' : undefined} />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-pillado-ink">{f.patente ?? 'Sin patente'}</span>
                    <span className="text-sm text-gray-600">{f.empresa ?? f.tipo_texto}</span>
                    <ChipEstado tono={f.nivel === 'rojo' ? 'rojo' : f.nivel === 'ambar' ? 'ambar' : 'verde'}>{lt(f.litros)}</ChipEstado>
                    {f.revision_estado && (
                      <ChipEstado tono={f.revision_estado === 'ok' ? 'verde' : 'rojo'}>
                        {f.revision_estado === 'ok' ? 'Revisado' : 'Observado'}{f.revisado_por ? ` · ${f.revisado_por}` : ''}
                      </ChipEstado>
                    )}
                  </div>
                  <div className="mt-0.5 text-sm text-gray-600">
                    {new Date(f.fecha_movimiento).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    {' · '}{f.estanque_nombre ?? ''}{f.despachado_por ? ` · despachó ${f.despachado_por}` : ''}
                    {f.litros_promedio_patente ? ` · lo normal: ${lt(f.litros_promedio_patente)}` : ''}
                    {f.kilometraje_vehiculo != null ? ` · ${Number(f.kilometraje_vehiculo).toLocaleString('es-CL')} km` : ''}
                    {f.km_anterior != null && f.senales.includes('km_retrocede') ? ` (antes ${Number(f.km_anterior).toLocaleString('es-CL')} km)` : ''}
                  </div>
                  {f.senales.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {f.senales.map((s) => <ChipEstado key={s} tono={['sin_foto_patente', 'sin_firma', 'medidor_no_cuadra', 'km_retrocede'].includes(s) ? 'rojo' : 'ambar'}>{SENAL[s] ?? s}</ChipEstado>)}
                    </div>
                  )}
                  {f.recarga_dia_motivo && <div className="mt-1 text-sm text-gray-700">Motivo segunda carga: «{f.recarga_dia_motivo}»</div>}
                  {f.revision_nota && <div className="mt-1 text-sm text-gray-700">Nota de revisión: «{f.revision_nota}»</div>}
                </div>
                <div className="flex flex-wrap gap-2 text-sm">
                  {f.foto_patente_url && <a href={f.foto_patente_url} target="_blank" rel="noreferrer" className="font-medium text-pillado-green-700 underline">Patente</a>}
                  {f.foto_medidor_inicial_url && <a href={f.foto_medidor_inicial_url} target="_blank" rel="noreferrer" className="font-medium text-pillado-green-700 underline">Medidor antes</a>}
                  {f.foto_medidor_final_url && <a href={f.foto_medidor_final_url} target="_blank" rel="noreferrer" className="font-medium text-pillado-green-700 underline">Medidor después</a>}
                  {f.firma_receptor_url && <a href={f.firma_receptor_url} target="_blank" rel="noreferrer" className="font-medium text-pillado-green-700 underline">Firma</a>}
                </div>
              </div>
            )
          })}
        </div>
        {puedeAuditar && elegibles.length > 0 && sel.size === 0 && filtro === 'por_revisar' && (
          <button type="button" onClick={() => setSel(new Set(elegibles.filter((f) => f.nivel === 'ambar').map((f) => f.kardex_id)))}
            className="text-sm font-semibold text-pillado-green-700 underline">Elegir todos los ámbar</button>
        )}
      </div>
    </Seccion>
  )
}

// ── Lubricantes ──────────────────────────────────────────────────────────────
function MundoLubricantes({ d }: { d: Mundos }) {
  const l = d.lubricantes
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <BotonGrande href="/dashboard/inventario/salida"><Droplets className="h-5 w-5" /> Sacar lubricante para un trabajo</BotonGrande>
        <BotonGrande tono="blanco" href="/dashboard/bodega/ingreso"><PackagePlus className="h-5 w-5" /> Llegó lubricante</BotonGrande>
        <BotonGrande tono="blanco" href="/dashboard/inventario?tab=alertas"><Package className="h-5 w-5" /> Pedir reposición</BotonGrande>
      </div>
      <Seccion titulo={`Lubricantes en bodega Coquimbo (${l.productos})`}
        derecha={<span className="text-sm text-gray-600">{l.salidas_30d} salidas en 30 días</span>}>
        <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-gray-600">
              <tr><th className="px-4 py-2 font-medium">Producto</th><th className="px-4 py-2 text-right font-medium">Hay</th><th className="px-4 py-2 text-right font-medium">Mínimo</th><th className="px-4 py-2 font-medium" /></tr>
            </thead>
            <tbody>
              {l.lista.map((p) => {
                const bajo = p.minimo > 0 && p.cantidad < p.minimo
                return (
                  <tr key={p.id} className={cn('border-t', bajo && 'bg-red-50')}>
                    <td className="px-4 py-2 font-medium text-pillado-ink">{p.nombre}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{Number(p.cantidad).toLocaleString('es-CL')}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-gray-600">{p.minimo > 0 ? Number(p.minimo).toLocaleString('es-CL') : '—'}</td>
                    <td className="px-4 py-2">{bajo ? <ChipEstado tono="rojo">Pedir</ChipEstado> : <ChipEstado tono="verde">OK</ChipEstado>}</td>
                  </tr>
                )
              })}
              {l.lista.length === 0 && <tr><td colSpan={4} className="px-4 py-3 text-gray-600">No hay lubricantes registrados.</td></tr>}
            </tbody>
          </table>
        </div>
      </Seccion>
    </div>
  )
}

// ── Bodegas de Coquimbo, Franke y Romeral ────────────────────────────────────
const BODEGA_INFO: Record<string, { titulo: string; stock: string; combustible?: string }> = {
  'BOD-CQB-F01': { titulo: 'Coquimbo', stock: '/dashboard/inventario' },
  'BOD-FRK-F01': { titulo: 'Franke (Taltal)', stock: '/dashboard/bodega/franke', combustible: '/dashboard/combustible/franke' },
  'BOD-CMP-F01': { titulo: 'Romeral (CMP)', stock: '/dashboard/combustible/romeral', combustible: '/dashboard/combustible/romeral' },
}

function MundoBodegas({ d }: { d: Mundos; cqbValor: number }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {d.bodegas.map((b) => {
        const info = BODEGA_INFO[b.codigo] ?? { titulo: b.nombre, stock: '/dashboard/inventario' }
        const pctComb = b.combustible_capacidad_lt ? Math.round((Number(b.combustible_lt ?? 0) / Number(b.combustible_capacidad_lt)) * 100) : null
        return (
          <div key={b.codigo} className="flex flex-col rounded-2xl border-2 border-gray-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-pillado-green-700" />
              <h3 className="text-lg font-bold text-pillado-ink">{info.titulo}</h3>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-gray-500">Productos con stock</dt><dd className="text-xl font-bold tabular-nums">{b.items.toLocaleString('es-CL')}</dd></div>
              <div><dt className="text-gray-500">Valor</dt><dd className="text-xl font-bold tabular-nums">{b.valor ? clp(b.valor) : '—'}</dd></div>
              <div><dt className="text-gray-500">Bajo el mínimo</dt><dd className={cn('text-xl font-bold tabular-nums', b.bajo_minimo ? 'text-red-700' : 'text-pillado-green-700')}>{b.bajo_minimo}</dd></div>
              <div><dt className="text-gray-500">Envíos en camino</dt><dd className="text-xl font-bold tabular-nums">{b.envios_en_camino}</dd></div>
            </dl>
            {pctComb != null && (
              <div className="mt-3">
                <div className="flex justify-between text-sm"><span className="text-gray-600">Combustible de faena</span><span className="tabular-nums">{lt(b.combustible_lt)} de {lt(b.combustible_capacidad_lt)}</span></div>
                <div className="mt-1 h-3 overflow-hidden rounded-full bg-gray-100">
                  <div className={cn('h-full rounded-full', pctComb < 20 ? 'bg-amber-500' : 'bg-pillado-green-600')} style={{ width: `${Math.min(100, Math.max(2, pctComb))}%` }} />
                </div>
              </div>
            )}
            <div className="mt-auto flex flex-wrap gap-2 pt-4">
              <Link href={info.stock} className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-pillado-green-600 px-3 text-sm font-semibold text-white hover:bg-pillado-green-700">Ver stock</Link>
              {info.combustible && info.combustible !== info.stock && (
                <Link href={info.combustible} className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl border-2 border-gray-300 px-3 text-sm font-semibold text-pillado-ink hover:bg-gray-50">Combustible</Link>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
