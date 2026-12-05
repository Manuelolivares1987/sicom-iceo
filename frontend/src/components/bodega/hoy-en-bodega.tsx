'use client'

// ============================================================================
// Hoy en bodega (05-12-2026)
// ----------------------------------------------------------------------------
// La portada de Gustavo (bodega Coquimbo) y del jefe de taller. Manuel: «el
// jefe de taller sabe poco de tecnología… y los mecánicos tampoco».
//
// TRES PREGUNTAS, UNA PANTALLA
//   1. ¿Qué tengo que entregar?   vales abiertos, por camión, el más viejo arriba
//   2. ¿Qué tengo que conseguir?  repuestos sin código o sin stock
//   3. ¿Llegó algo?               a «Ingresar mercadería»
// Y abajo, cerrado, lo viejo que nadie cierra (vales y aprobados de más de
// 30 días), para cerrarlo en bloque CON MOTIVO (MIG749).
//
// La entrega NO se rehace acá: «Entregar» abre el vale en «Pedidos a bodega»
// (?folio=…), que es el flujo que ya valida stock, firma y entrega parcial.
// ============================================================================

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Truck, PackageSearch, PackagePlus, ChevronDown, ChevronUp, ChevronRight, Search,
  AlertTriangle, CheckCircle2, Loader2, Archive, ShoppingCart, Clock, X,
} from 'lucide-react'
import { useToast } from '@/contexts/toast-context'
import {
  useBodegaHoy, useCerrarPendientes, useVincularProducto, usePedirCompra,
} from '@/hooks/use-bodega-hoy'
import {
  DIAS_URGENTE, DIAS_VIEJO, type ValeAbierto, type RecursoConseguir,
} from '@/lib/services/bodega-hoy'
import { buscarProductos } from '@/lib/services/ot-materiales'
import {
  EncabezadoPillado, TarjetaAccion, BotonGrande, ChipEstado, Seccion, type Tono,
} from '@/components/operaciones/ui'
import { cn } from '@/lib/utils'
import { useRequiereSenal } from '@/hooks/use-senal'
import { DatosDeHace } from '@/components/offline/datos-de-hace'
import { AbraConSenal, useSinDatosSinSenal } from '@/components/offline/sin-datos-sin-senal'

const RUTA_ENTREGAR = '/dashboard/bodega/tickets'
const RUTA_INGRESO = '/dashboard/bodega/ingreso'
const RUTA_SEGUIMIENTO = '/dashboard/bodega/seguimiento-repuestos'

const MOTIVOS_RAPIDOS = ['Se entregó sin vale', 'Ya no se necesita', 'Duplicado'] as const

function textoDias(d: number) {
  if (d <= 0) return 'pedido hoy'
  return `${d} día${d === 1 ? '' : 's'} esperando`
}

function tonoDias(d: number): Tono {
  if (d > DIAS_URGENTE) return 'rojo'
  if (d >= 2) return 'ambar'
  return 'gris'
}

function ChipDias({ dias }: { dias: number }) {
  return (
    <ChipEstado tono={tonoDias(dias)} className="text-xs">
      <Clock className="h-3.5 w-3.5" /> {textoDias(dias)}
    </ChipEstado>
  )
}

/** A quién se le entrega: el camión, o el centro de costo si es de oficina. */
function camionDe(v: ValeAbierto) {
  if (v.origen === 'oficina') return v.ceco_nombre ?? 'Oficina'
  return v.activo_patente ?? v.activo_codigo ?? 'Sin equipo'
}

function scrollA(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** [05-12-2026] El mundo «Taller» de Mi bodega. embebido = sin encabezado propio. */
export function HoyEnBodega({ embebido = false }: { embebido?: boolean }) {
  const { data, isLoading, error, refetch, isFetching } = useBodegaHoy()
  const sinDatos = useSinDatosSinSenal(data !== undefined)
  const [fecha, setFecha] = useState('')
  useEffect(() => {
    const f = new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })
    setFecha(f.charAt(0).toUpperCase() + f.slice(1))
  }, [])

  const porEntregar = useMemo(() => data?.porEntregar ?? [], [data])
  const porConseguir = useMemo(() => data?.porConseguir ?? [], [data])
  const nViejos = (data?.valesViejos.length ?? 0) + (data?.recursosViejos.length ?? 0)

  const atrasados = porEntregar.filter((v) => v.dias > DIAS_URGENTE).length
  const sinCodigo = porConseguir.filter((r) => r.accion === 'vincular_recurso' || r.accion === 'vincular_item').length
  const enCompra = porConseguir.filter((r) => r.accion === 'esperando_compra').length
  const sinStock = porConseguir.length - sinCodigo - enCompra

  return (
    <div className={embebido ? 'space-y-5' : 'mx-auto max-w-6xl space-y-5 pb-16'}>
      {!embebido && <EncabezadoPillado
        titulo="Hoy en bodega"
        subtitulo={fecha || ' '}
        derecha={isFetching && !isLoading
          ? <Loader2 className="h-5 w-5 animate-spin text-gray-400" aria-label="Actualizando" />
          : undefined}
      />}

      <DatosDeHace queryKey={['bodega-hoy']} />
      {sinDatos && <AbraConSenal que="Hoy en bodega" />}
      {error && !sinDatos && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-red-200 bg-red-50 p-4 text-red-800">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <span className="flex-1 text-base">No se pudo cargar la bodega. Revisa la señal y vuelve a intentar.</span>
          <button type="button" onClick={() => refetch()}
                  className="rounded-xl border-2 border-red-300 bg-white px-4 py-2 font-semibold">
            Reintentar
          </button>
        </div>
      )}

      {/* ── Las tres tarjetas: qué hay que hacer hoy ─────────────────────── */}
      <div className="grid gap-3 sm:grid-cols-3" data-testid="tarjetas-hoy">
        <TarjetaAccion
          titulo="Por entregar"
          numero={isLoading ? null : porEntregar.length}
          cargando={isLoading}
          tono={porEntregar.length === 0 ? 'verde' : atrasados > 0 ? 'rojo' : 'ambar'}
          icono={Truck}
          detalle={porEntregar.length === 0
            ? 'Todo entregado'
            : atrasados > 0
              ? <><b>{atrasados}</b> con más de {DIAS_URGENTE} días: entrégalos hoy</>
              : 'Vales que esperan su repuesto'}
          accion="Ver los vales"
          onClick={() => scrollA('por-entregar')}
        />
        <TarjetaAccion
          titulo="Por conseguir"
          numero={isLoading ? null : porConseguir.length}
          cargando={isLoading}
          tono={porConseguir.length === 0 ? 'verde' : sinCodigo + sinStock > 0 ? 'naranjo' : 'gris'}
          icono={PackageSearch}
          detalle={porConseguir.length === 0
            ? 'Todo tiene código y stock'
            : [
                sinCodigo > 0 && `${sinCodigo} sin código`,
                sinStock > 0 && `${sinStock} sin stock`,
                enCompra > 0 && `${enCompra} ya en compra`,
              ].filter(Boolean).join(' · ')}
          accion="Ver qué falta"
          onClick={() => scrollA('por-conseguir')}
        />
        <TarjetaAccion
          titulo="Llegó mercadería"
          numero={isLoading ? null : enCompra}
          cargando={isLoading}
          tono="gris"
          icono={PackagePlus}
          detalle="Repuestos comprados que esperan llegar. Cuando llegue la factura o guía, regístrala."
          accion="Registrar lo que llegó"
          href={RUTA_INGRESO}
        />
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-pillado-green-500" /></div>
      ) : data && (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <PorEntregar vales={porEntregar} />
            <PorConseguir recursos={porConseguir} />
          </div>
          {nViejos > 0 && <ViejosSinCerrar vales={data.valesViejos} recursos={data.recursosViejos} />}
        </>
      )}
    </div>
  )
}

// ── 1. Por entregar ───────────────────────────────────────────────────────────
function PorEntregar({ vales }: { vales: ValeAbierto[] }) {
  // Por camión: así lo nombra bodega («lo del FJTJ-60»). Los vales ya vienen
  // del más viejo al más nuevo, así que el primer camión es el que más espera.
  const grupos = useMemo(() => {
    const m = new Map<string, ValeAbierto[]>()
    for (const v of vales) {
      const k = camionDe(v)
      m.set(k, [...(m.get(k) ?? []), v])
    }
    return Array.from(m.entries())
      .map(([camion, vs]) => ({ camion, vales: vs, dias: Math.max(...vs.map((v) => v.dias)) }))
      .sort((a, b) => b.dias - a.dias)
  }, [vales])

  return (
    <div id="por-entregar" className="scroll-mt-4">
      <Seccion titulo={`Por entregar (${vales.length})`}>
        {grupos.length === 0 ? (
          <div className="rounded-2xl border-2 border-pillado-green-200 bg-pillado-green-50 p-5 text-base text-pillado-green-800">
            <div className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-5 w-5" /> Todo entregado.</div>
            <Link href={RUTA_INGRESO} className="mt-2 inline-flex items-center gap-1 font-semibold text-pillado-green-700 underline">
              Si llega mercadería, regístrala aquí <ChevronRight className="h-4 w-4" />
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {grupos.map((g) => (
              <div key={g.camion} data-testid="grupo-camion"
                   className={cn('overflow-hidden rounded-2xl border-2 bg-white shadow-sm',
                     g.dias > DIAS_URGENTE ? 'border-red-200' : 'border-gray-200')}>
                <div className={cn('flex flex-wrap items-center gap-2 px-4 py-3',
                       g.dias > DIAS_URGENTE ? 'bg-red-50' : 'bg-gray-50')}>
                  <Truck className="h-5 w-5 text-pillado-ink" />
                  <span className="text-xl font-bold text-pillado-ink" data-testid="patente">{g.camion}</span>
                  <span className="text-sm text-gray-600">· {g.vales.length} vale{g.vales.length === 1 ? '' : 's'}</span>
                </div>
                <div className="divide-y divide-gray-100">
                  {g.vales.map((v) => <TarjetaVale key={v.id} vale={v} />)}
                </div>
              </div>
            ))}
          </div>
        )}
      </Seccion>
    </div>
  )
}

function TarjetaVale({ vale }: { vale: ValeAbierto }) {
  const sinCodigo = vale.pendientes.filter((i) => !i.producto_id).length
  return (
    <div className="space-y-3 p-4" data-testid="vale">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-semibold text-gray-700">{vale.folio}</span>
        {vale.ot_folio && <span className="text-sm text-gray-500">· OT {vale.ot_folio}</span>}
        {vale.estado === 'parcial' && <ChipEstado tono="ambar" className="text-xs">Entregado en parte</ChipEstado>}
        <span className="ml-auto"><ChipDias dias={vale.dias} /></span>
      </div>
      {vale.pendientes.length > 0 ? (
        <ul className="space-y-1 rounded-xl bg-gray-50 px-3 py-2">
          {vale.pendientes.map((i) => (
            <li key={i.id} className="flex items-baseline gap-2 text-base text-pillado-ink">
              <b className="shrink-0 tabular-nums">{i.pendiente}</b>
              <span className="shrink-0 text-sm text-gray-500">{i.unidad ?? i.unidad_medida ?? 'un'}</span>
              <span className="min-w-0 flex-1">{i.producto_nombre ?? i.descripcion ?? '—'}</span>
              {!i.producto_id && <span className="shrink-0 text-xs font-semibold text-amber-700">falta el código</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-500">{vale.n_items} ítem{vale.n_items === 1 ? '' : 's'} por revisar en el vale.</p>
      )}
      {sinCodigo > 0 && (
        <p className="text-sm text-amber-800">Antes de entregar, di qué producto es lo que «falta el código» (se hace al abrir el vale).</p>
      )}
      <BotonGrande href={`${RUTA_ENTREGAR}?folio=${encodeURIComponent(vale.folio)}`}>
        <Truck className="h-5 w-5" /> Entregar
      </BotonGrande>
    </div>
  )
}

// ── 2. Por conseguir ──────────────────────────────────────────────────────────
function PorConseguir({ recursos }: { recursos: RecursoConseguir[] }) {
  const [verCompra, setVerCompra] = useState(false)
  const porHacer = recursos.filter((r) => r.accion !== 'esperando_compra')
  const enCompra = recursos.filter((r) => r.accion === 'esperando_compra')

  return (
    <div id="por-conseguir" className="scroll-mt-4">
      <Seccion titulo={`Por conseguir (${recursos.length})`}>
        {porHacer.length === 0 ? (
          <div className="rounded-2xl border-2 border-pillado-green-200 bg-pillado-green-50 p-5 text-base text-pillado-green-800">
            <div className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-5 w-5" /> Nada que conseguir.</div>
            <p className="mt-1 text-sm">Todo lo pedido tiene código y stock{enCompra.length > 0 ? ', o ya está comprado' : ''}.
              Si el taller pide algo nuevo, aparece aquí.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {porHacer.map((r) => <TarjetaConseguir key={r.recurso_id} r={r} />)}
          </div>
        )}

        {enCompra.length > 0 && (
          <div className="rounded-2xl border border-gray-200 bg-white">
            <button type="button" onClick={() => setVerCompra((x) => !x)}
                    className="flex w-full items-center gap-2 px-4 py-3 text-left text-base font-semibold text-pillado-ink">
              <ShoppingCart className="h-5 w-5 text-gray-500" />
              Ya comprado, esperando que llegue ({enCompra.length})
              {verCompra ? <ChevronUp className="ml-auto h-5 w-5" /> : <ChevronDown className="ml-auto h-5 w-5" />}
            </button>
            {verCompra && (
              <ul className="divide-y divide-gray-100 border-t border-gray-100">
                {enCompra.map((r) => (
                  <li key={r.recurso_id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
                    <span className="font-medium text-pillado-ink">{r.producto_nombre ?? r.descripcion}</span>
                    <span className="text-gray-500">· {r.cantidad} {r.unidad ?? 'un'} · {r.patente ?? '—'}</span>
                    <span className="ml-auto text-gray-500">
                      {r.oc_numero ? `OC ${r.oc_numero}` : 'en compra'}
                      {r.oc_fecha_entrega && ` · llega ${new Date(r.oc_fecha_entrega + 'T12:00:00').toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Seccion>
    </div>
  )
}

function TarjetaConseguir({ r }: { r: RecursoConseguir }) {
  const [abierto, setAbierto] = useState<null | 'vincular' | 'compra'>(null)
  const sinCodigo = r.accion === 'vincular_recurso' || r.accion === 'vincular_item'
  return (
    <div data-testid="conseguir"
         className={cn('space-y-3 rounded-2xl border-2 bg-white p-4 shadow-sm',
           sinCodigo ? 'border-amber-200' : 'border-pillado-orange-200')}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-base font-semibold text-pillado-ink">
            <span className="tabular-nums">{r.cantidad}</span> {r.unidad ?? 'un'} · {r.producto_nombre ?? r.descripcion ?? 'Repuesto'}
          </div>
          <div className="text-sm text-gray-600">
            {r.patente ?? 'Sin equipo'}{r.ot_folio ? ` · OT ${r.ot_folio}` : ''}{r.vale_folio ? ` · vale ${r.vale_folio}` : ''}
          </div>
        </div>
        <ChipDias dias={r.dias} />
      </div>
      <div className="flex flex-wrap gap-2">
        {sinCodigo
          ? <ChipEstado tono="ambar" className="text-xs">Sin código: no se sabe qué producto es</ChipEstado>
          : <ChipEstado tono="rojo" className="text-xs">Sin stock en bodega</ChipEstado>}
      </div>

      {abierto === 'vincular' && <BuscarProducto r={r} onListo={() => setAbierto(null)} />}
      {abierto === 'compra' && <ConfirmarCompra r={r} onListo={() => setAbierto(null)} />}

      {abierto === null && (
        sinCodigo ? (
          <BotonGrande tono="naranjo" onClick={() => setAbierto('vincular')}>
            <PackageSearch className="h-5 w-5" /> Vincular producto
          </BotonGrande>
        ) : r.accion === 'pedir_compra_item' ? (
          <BotonGrande tono="naranjo" onClick={() => setAbierto('compra')}>
            <ShoppingCart className="h-5 w-5" /> Pedir compra
          </BotonGrande>
        ) : r.accion === 'pedir_compra_oc' ? (
          <BotonGrande tono="naranjo" href={RUTA_SEGUIMIENTO}>
            <ShoppingCart className="h-5 w-5" /> Pedir compra
          </BotonGrande>
        ) : (
          <BotonGrande tono="blanco" href={RUTA_SEGUIMIENTO}>Ver en Seguimiento repuestos</BotonGrande>
        )
      )}
    </div>
  )
}

type ProductoLite = { id: string; codigo: string | null; nombre: string }

function BuscarProducto({ r, onListo }: { r: RecursoConseguir; onListo: () => void }) {
  const toast = useToast()
  const vincular = useVincularProducto()
  const { puede: conSenal } = useRequiereSenal()
  const [q, setQ] = useState(r.descripcion ?? '')
  const [res, setRes] = useState<ProductoLite[]>([])
  const [buscando, setBuscando] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (q.trim().length < 2) { setRes([]); return }
    const t = setTimeout(async () => {
      setBuscando(true)
      try {
        const { data } = await buscarProductos(q, 8)
        setRes((data ?? []) as ProductoLite[])
      } catch { setRes([]) } finally { setBuscando(false) }
    }, 300)
    return () => clearTimeout(t)
  }, [q])

  async function elegir(p: ProductoLite) {
    setErr(null)
    try {
      await vincular.mutateAsync({
        recursoId: r.recurso_id, ticketItemId: r.ticket_item_id, productoId: p.id,
        enVale: r.accion === 'vincular_item',
      })
      toast.success(`«${r.descripcion ?? 'Repuesto'}» quedó como ${p.nombre}${p.codigo ? ` (${p.codigo})` : ''}`)
      onListo()
    } catch (e) { setErr((e as Error).message) }
  }

  return (
    <div className="space-y-2 rounded-xl border-2 border-amber-200 bg-amber-50 p-3">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm text-amber-900">Pedido como <b>{r.descripcion ?? '—'}</b>. ¿Qué producto es?</p>
        <button type="button" onClick={onListo} aria-label="Cerrar" className="text-amber-800"><X className="h-5 w-5" /></button>
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-3.5 h-5 w-5 text-gray-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Buscar producto"
               placeholder="Escribe el nombre o el código…"
               className="h-12 w-full rounded-xl border-2 border-gray-300 bg-white pl-10 pr-3 text-base" />
      </div>
      {buscando && <Loader2 className="h-5 w-5 animate-spin text-amber-700" />}
      {res.length > 0 && (
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {res.map((p) => (
            <button key={p.id} type="button" disabled={vincular.isPending || !conSenal} title={conSenal ? undefined : 'Necesita señal'} onClick={() => elegir(p)}
                    className="flex min-h-[48px] w-full items-center gap-2 rounded-xl bg-white px-3 text-left text-base hover:bg-gray-50 disabled:opacity-50">
              <span className="min-w-0 flex-1">{p.nombre}</span>
              {p.codigo && <span className="shrink-0 font-mono text-xs text-gray-500">{p.codigo}</span>}
            </button>
          ))}
        </div>
      )}
      {!buscando && q.trim().length >= 2 && res.length === 0 && (
        <p className="text-sm text-amber-900">
          No aparece. Si es un producto nuevo, créalo en{' '}
          <Link href={RUTA_SEGUIMIENTO} className="font-semibold underline">Seguimiento repuestos</Link>.
        </p>
      )}
      {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{err}</p>}
    </div>
  )
}

function ConfirmarCompra({ r, onListo }: { r: RecursoConseguir; onListo: () => void }) {
  const toast = useToast()
  const pedir = usePedirCompra()
  const { puede: conSenal } = useRequiereSenal()
  const [nota, setNota] = useState('')
  const [err, setErr] = useState<string | null>(null)

  async function confirmar() {
    if (!r.ticket_item_id) return
    setErr(null)
    try {
      await pedir.mutateAsync({ ticketItemId: r.ticket_item_id, nota: nota.trim() || null })
      toast.success(`Pedido a compras: ${r.producto_nombre ?? r.descripcion ?? 'repuesto'}. Cuando llegue, se entrega con el mismo vale.`)
      onListo()
    } catch (e) { setErr((e as Error).message) }
  }

  return (
    <div className="space-y-2 rounded-xl border-2 border-pillado-orange-200 bg-pillado-orange-50 p-3">
      <p className="text-sm text-pillado-ink">
        Se avisa a compras que hay que comprar <b>{r.cantidad} {r.unidad ?? 'un'}</b> de{' '}
        <b>{r.producto_nombre ?? r.descripcion}</b>. Cuando llegue, se entrega con el mismo vale.
      </p>
      <input value={nota} onChange={(e) => setNota(e.target.value)} aria-label="Nota para compras"
             placeholder="Nota para compras (opcional)"
             className="h-12 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-base" />
      {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{err}</p>}
      <div className="grid grid-cols-2 gap-2">
        <BotonGrande tono="blanco" onClick={onListo} disabled={pedir.isPending}>Cancelar</BotonGrande>
        <BotonGrande tono="naranjo" onClick={confirmar} disabled={pedir.isPending || !conSenal}>
          {pedir.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : <ShoppingCart className="h-5 w-5" />} {conSenal ? 'Sí, pedir compra' : 'Pedir compra necesita señal'}
        </BotonGrande>
      </div>
    </div>
  )
}

// ── 3. Viejos sin cerrar ──────────────────────────────────────────────────────
function ViejosSinCerrar({ vales, recursos }: { vales: ValeAbierto[]; recursos: RecursoConseguir[] }) {
  const toast = useToast()
  const cerrar = useCerrarPendientes()
  const { puede: conSenal } = useRequiereSenal()
  const [abierto, setAbierto] = useState(false)
  const [selV, setSelV] = useState<Set<string>>(new Set())
  const [selR, setSelR] = useState<Set<string>>(new Set())
  const [motivo, setMotivo] = useState('')
  const [confirmando, setConfirmando] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [hecho, setHecho] = useState<string | null>(null)

  const total = vales.length + recursos.length
  const nSel = selV.size + selR.size
  const motivoOk = motivo.trim().length >= 5
  const todos = nSel === total && total > 0

  const alternar = (set: Set<string>, fijar: (s: Set<string>) => void, id: string) => {
    const n = new Set(set)
    if (n.has(id)) n.delete(id); else n.add(id)
    fijar(n); setConfirmando(false)
  }
  const marcarTodos = () => {
    if (todos) { setSelV(new Set()); setSelR(new Set()) }
    else { setSelV(new Set(vales.map((v) => v.id))); setSelR(new Set(recursos.map((r) => r.recurso_id))) }
    setConfirmando(false)
  }

  async function ejecutar() {
    setErr(null)
    try {
      const r = await cerrar.mutateAsync({ ticketIds: Array.from(selV), recursoIds: Array.from(selR), motivo })
      const txt = `Listo: se cerraron ${r?.vales ?? selV.size} vale${(r?.vales ?? selV.size) === 1 ? '' : 's'} y ${r?.repuestos ?? selR.size} repuesto${(r?.repuestos ?? selR.size) === 1 ? '' : 's'}.`
      setHecho(txt); toast.success(txt)
      setSelV(new Set()); setSelR(new Set()); setMotivo(''); setConfirmando(false)
    } catch (e) { setErr((e as Error).message); setConfirmando(false) }
  }

  return (
    <section className="rounded-2xl border-2 border-gray-200 bg-white shadow-sm" data-testid="viejos">
      <button type="button" onClick={() => setAbierto((x) => !x)} aria-expanded={abierto}
              className="flex w-full items-center gap-3 px-4 py-4 text-left">
        <Archive className="h-6 w-6 text-gray-500" />
        <div className="flex-1">
          <div className="text-lg font-bold text-pillado-ink">Viejos sin cerrar ({total})</div>
          <div className="text-sm text-gray-600">Vales y repuestos aprobados de más de {DIAS_VIEJO} días. Si ya no corren, ciérralos.</div>
        </div>
        {abierto ? <ChevronUp className="h-6 w-6" /> : <ChevronDown className="h-6 w-6" />}
      </button>

      {hecho && !abierto && (
        <p className="mx-4 mb-4 rounded-xl bg-pillado-green-50 px-3 py-2 text-sm font-medium text-pillado-green-800">{hecho}</p>
      )}

      {abierto && (
        <div className="space-y-4 border-t border-gray-100 p-4">
          {hecho && <p className="rounded-xl bg-pillado-green-50 px-3 py-2 text-sm font-medium text-pillado-green-800">{hecho}</p>}
          <label className="flex min-h-[44px] items-center gap-3 text-base font-semibold text-pillado-ink">
            <input type="checkbox" className="h-5 w-5 accent-pillado-green-500" checked={todos} onChange={marcarTodos} />
            Marcar todos ({total})
          </label>

          {vales.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold uppercase tracking-wide text-gray-500">Vales abiertos</h3>
              {vales.map((v) => (
                <label key={v.id} data-testid="viejo-vale"
                       className={cn('flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3',
                         selV.has(v.id) ? 'border-pillado-green-400 bg-pillado-green-50' : 'border-gray-200')}>
                  <input type="checkbox" className="mt-1 h-5 w-5 accent-pillado-green-500" aria-label={`Vale ${v.folio}`}
                         checked={selV.has(v.id)} onChange={() => alternar(selV, setSelV, v.id)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-pillado-ink">{camionDe(v)}</span>
                      <span className="font-mono text-sm text-gray-600">{v.folio}</span>
                      <ChipDias dias={v.dias} />
                    </div>
                    <div className="text-sm text-gray-600">
                      {v.pendientes.length > 0
                        ? v.pendientes.map((i) => `${i.pendiente} ${i.producto_nombre ?? i.descripcion ?? '—'}`).join(' · ')
                        : `${v.n_items} ítem${v.n_items === 1 ? '' : 's'}`}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          )}

          {recursos.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold uppercase tracking-wide text-gray-500">Aprobados que nunca tuvieron vale</h3>
              {recursos.map((r) => (
                <label key={r.recurso_id} data-testid="viejo-recurso"
                       className={cn('flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3',
                         selR.has(r.recurso_id) ? 'border-pillado-green-400 bg-pillado-green-50' : 'border-gray-200')}>
                  <input type="checkbox" className="mt-1 h-5 w-5 accent-pillado-green-500"
                         aria-label={`Repuesto ${r.descripcion ?? r.recurso_id}`}
                         checked={selR.has(r.recurso_id)} onChange={() => alternar(selR, setSelR, r.recurso_id)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-pillado-ink">{r.cantidad} {r.unidad ?? 'un'} · {r.descripcion ?? 'Repuesto'}</span>
                      <ChipDias dias={r.dias} />
                    </div>
                    <div className="text-sm text-gray-600">{r.patente ?? 'Sin equipo'}{r.ot_folio ? ` · OT ${r.ot_folio}` : ''}</div>
                  </div>
                </label>
              ))}
            </div>
          )}

          {/* ¿Por qué se cierra? Obligatorio: queda escrito en el vale y en el pedido. */}
          <div className="space-y-2 rounded-xl bg-gray-50 p-3">
            <div className="text-base font-semibold text-pillado-ink">¿Por qué se cierran?</div>
            <div className="flex flex-wrap gap-2">
              {MOTIVOS_RAPIDOS.map((m) => (
                <button key={m} type="button" onClick={() => { setMotivo(m); setConfirmando(false) }}
                        className={cn('min-h-[44px] rounded-full border-2 px-4 text-sm font-semibold',
                          motivo === m ? 'border-pillado-green-500 bg-pillado-green-solid text-white' : 'border-gray-300 bg-white text-pillado-ink')}>
                  {m}
                </button>
              ))}
            </div>
            <textarea value={motivo} onChange={(e) => { setMotivo(e.target.value); setConfirmando(false) }}
                      rows={2} aria-label="Motivo del cierre" placeholder="O escribe el motivo…"
                      className="w-full rounded-xl border-2 border-gray-300 bg-white px-3 py-2 text-base" />
            {!motivoOk && motivo.length > 0 && <p className="text-sm text-amber-800">Escribe un poco más (mínimo 5 letras).</p>}
          </div>

          {err && (
            <p className="flex items-start gap-2 rounded-xl border-2 border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
              <AlertTriangle className="h-4 w-4 shrink-0" /> {err}
            </p>
          )}

          {confirmando ? (
            <div className="space-y-3 rounded-xl border-2 border-red-200 bg-red-50 p-3" role="alertdialog" aria-label="Confirmar cierre">
              <p className="text-base text-red-900">
                ¿Cerrar <b>{selV.size} vale{selV.size === 1 ? '' : 's'}</b> y <b>{selR.size} repuesto{selR.size === 1 ? '' : 's'}</b>?
                Motivo: «{motivo.trim()}». Lo que no se entregó queda como no aprobado.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <BotonGrande tono="blanco" onClick={() => setConfirmando(false)} disabled={cerrar.isPending}>No, volver</BotonGrande>
                <BotonGrande tono="rojo" onClick={ejecutar} disabled={cerrar.isPending}>
                  {cerrar.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-5 w-5" />} Sí, cerrar
                </BotonGrande>
              </div>
            </div>
          ) : (
            <BotonGrande tono="rojo" disabled={nSel === 0 || !motivoOk || !conSenal} onClick={() => { setErr(null); setConfirmando(true) }}>
              <Archive className="h-5 w-5" /> {conSenal ? `Cerrar seleccionados (${nSel})` : 'Cerrar necesita señal'}
            </BotonGrande>
          )}
          {nSel === 0 && <p className="text-center text-sm text-gray-500">Marca lo que quieres cerrar.</p>}
        </div>
      )}
    </section>
  )
}
