'use client'

import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import QRCode from 'qrcode'
import {
  Ticket, Truck, ScanLine, Printer, Search, CheckCircle2, AlertTriangle, PenLine, History, X,
  PackageSearch, Image as ImageIcon, Check, Loader2, ChevronLeft, ShoppingCart,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Badge } from '@/components/ui/badge'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { SignaturePad } from '@/components/ui/signature-pad'
import { BarcodeScanner } from '@/components/ui/barcode-scanner'
import { useToast } from '@/contexts/toast-context'
import { useRequireAuth } from '@/hooks/use-require-auth'
import {
  useTicketsEmitibles, useTickets, useTicketItems, useBodegasTaller, useStockProductos,
  useCrearTicket, useAnularTicket,
} from '@/hooks/use-bodega-tickets'
import {
  getTicketByFolio, subirFirmaTicket, enviarItemACompra, asignarProductoItem, getDisponibilidadVales,
  type TicketEmitible, type BodegaTicket, type DisponibilidadVale,
} from '@/lib/services/bodega-tickets'
import { WifiOff } from 'lucide-react'
import { useEnLinea } from '@/hooks/use-senal'
import { DatosDeHace } from '@/components/offline/datos-de-hace'
import { AbraConSenal, useSinDatosSinSenal } from '@/components/offline/sin-datos-sin-senal'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { dataUrlABlob, ejecutarOEncolar } from '@/lib/offline/operacion-con-archivos'
import { opEntregaVale } from '@/lib/offline/bodega-panel-offline'
import type { BodegaTicketItem } from '@/lib/services/bodega-tickets'

// [MIG675] ¿Alcanza el stock para este vale? El stock se reparte por orden de
// llegada: si un vale anterior ya se llevó el último filtro, este lo dice antes
// de que el mecánico llegue a la ventanilla.
function DisponibilidadChip({ d }: { d?: DisponibilidadVale }) {
  if (!d) return null
  const cfg = {
    completo: { cls: 'bg-green-100 text-green-800', txt: '✓ Stock completo' },
    parcial: { cls: 'bg-amber-100 text-amber-800', txt: `◐ Stock parcial (${d.completas}/${d.lineas})` },
    sin_stock: { cls: 'bg-red-100 text-red-700', txt: '✕ Sin stock' },
  }[d.disponibilidad]
  return (
    <span title="Considera lo que ya pidieron los vales anteriores"
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${cfg.cls}`}>{cfg.txt}</span>
  )
}
import { buscarProductos } from '@/lib/services/ot-materiales'
import { getSolicitudesBodega, atenderSolicitudBodega, type BodegaSolicitud } from '@/lib/services/bodega-solicitudes'
import { enviarCorreoCompras } from '@/lib/services/correo-compras'
import { PortalesValeCard } from '@/components/bodega/portales-vale-card'
import { InsumosAprobadosCard } from '@/components/bodega/insumos-aprobados-card'
import { useMaterialesPendientesDespacho, useDespacharMaterialOT } from '@/hooks/use-ot-materiales'
import { cn } from '@/lib/utils'
import { useConfirm } from '@/contexts/confirm-context'
import { EmptyState } from '@/components/ui/empty-state'

type Tab = 'despachar' | 'solicitudes' | 'historial' | 'emitir'

// El QR del vale es un LINK: cualquier cámara de teléfono lo abre en esta
// página con el ticket cargado para despachar (MIG205).
function urlDespachoTicket(folio: string): string {
  return `${typeof window !== 'undefined' ? window.location.origin : ''}/dashboard/bodega/tickets?folio=${folio}`
}

/** Extrae el folio TKT-… de lo escaneado (texto plano, SICOM-… o URL). */
function extraerFolio(raw: string): string {
  const m = raw.toUpperCase().match(/TKT-\d{6}-\d{5}/)
  return m ? m[0] : raw.trim().toUpperCase().replace(/^SICOM-/, '')
}

function QrImg({ value, size = 180 }: { value: string; size?: number }) {
  const [url, setUrl] = useState('')
  useEffect(() => { QRCode.toDataURL(value, { width: size, margin: 1 }).then(setUrl).catch(() => {}) }, [value, size])
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt="QR" width={size} height={size} /> : <Spinner />
}

function estadoBadge(e: string) {
  switch (e) {
    case 'emitido':   return 'bg-blue-100 text-blue-800'
    case 'parcial':   return 'bg-amber-100 text-amber-800'
    case 'entregado': return 'bg-green-100 text-green-800'
    case 'anulado':   return 'bg-gray-200 text-gray-600'
    default:          return 'bg-gray-100 text-gray-700'
  }
}

// [MIG375] A quién se le carga el vale. Los del taller van contra un equipo y
// una OT; los de oficina, contra un centro de costo y sin OT. Imprimir «OT
// null» al bodeguero le escondía justamente el dato que necesita para saber
// qué está entregando.
function aQuienSeCarga(t: BodegaTicket) {
  return t.origen === 'oficina'
    ? { titulo: t.ceco_nombre ?? 'Centro de costo', detalle: t.ceco_codigo ?? '' }
    : {
        titulo: t.activo_patente ?? t.activo_codigo ?? '—',
        detalle: t.ot_folio ? `OT ${t.ot_folio}` : 'Pedido manual',
      }
}

// Bodega gestiona TODO el pedido del taller en esta única página: vales por
// despachar (con fotos), solicitudes de material y el historial.
export default function BodegaTicketsPage() {
  useRequireAuth()
  const [tab, setTab] = useState<Tab>('despachar')

  // Badges de las pestañas
  const { data: tickets } = useTickets()
  const nPorDespachar = (tickets ?? []).filter((t) => t.estado === 'emitido' || t.estado === 'parcial').length
  const { data: solsNc = [] } = useQuery({ queryKey: ['bodega-solicitudes', 'pendiente'], queryFn: () => getSolicitudesBodega('pendiente'), staleTime: 15_000 })
  const { data: pendientesOT = [] } = useMaterialesPendientesDespacho()
  const nSolicitudes = (solsNc as BodegaSolicitud[]).length + (pendientesOT as any[]).length

  // Llegada por QR (?folio=TKT-…) o link antiguo (?tab=solicitudes)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    if (p.get('folio')) setTab('despachar')
    else if (p.get('tab') === 'solicitudes') setTab('solicitudes')
  }, [])

  return (
    <div className="pb-16">
      <div className="mb-4 flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-orange-600 text-white">
          <Ticket className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-lg font-bold text-gray-900">Pedidos a bodega</h1>
          <p className="text-xs text-gray-500">Vales por despachar (con fotos), solicitudes de material e historial — todo en un solo lugar</p>
        </div>
      </div>

      <div className="mb-4 flex gap-1 rounded-xl bg-gray-100 p-1">
        {([
          ['despachar', 'Por despachar', Truck, nPorDespachar],
          ['solicitudes', 'Solicitudes', PackageSearch, nSolicitudes],
          ['historial', 'Historial', History, 0],
          ['emitir', 'Emitir', PenLine, 0],
        ] as const).map(([id, label, Icon, n]) => (
          <button key={id} onClick={() => setTab(id)}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm font-medium ${
                    tab === id ? 'bg-white text-orange-600 shadow-sm' : 'text-gray-500'}`}>
            <Icon className="h-4 w-4" /> <span className="truncate">{label}</span>
            {n > 0 && <span className="rounded-full bg-orange-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{n}</span>}
          </button>
        ))}
      </div>

      {tab === 'despachar' && <DespacharTab />}
      {tab === 'solicitudes' && <SolicitudesTab />}
      {tab === 'historial' && <HistorialTab />}
      {tab === 'emitir' && <EmitirTab />}
    </div>
  )
}

// ── Amarrar un ítem escrito a mano a su producto (MIG371) ───────────────────
// El pedido manual deja escribir el ítem con las palabras de quien pide. Bodega
// es quien sabe cuál es el artículo, y hasta que lo dice el ítem no se puede
// despachar: el descuento de stock necesita el producto. Antes esto no tenía
// pantalla y el ítem se quedaba pegado para siempre.
/**
 * [MIG394] Bodega dice cuál es el código — y puede corregirlo después.
 *
 * Una familia del catálogo tiene muchos códigos (el chaleco geólogo son cinco
 * tallas; «adblue» son el bidón, el filtro, la tapa y la cubierta). Quien pide
 * elige el que se le ocurre; quien sabe cuál hay que descontar es bodega, y lo
 * sabe con el vale en la mano. Antes sólo podía decirlo si el ítem venía vacío:
 * una vez amarrado, el código quedaba congelado aunque estuviera mal.
 */
function AmarrarProducto({ itemId, pedido, actualCodigo, actualNombre, onListo }: {
  itemId: string; pedido: string
  actualCodigo?: string | null; actualNombre?: string | null
  onListo: () => void
}) {
  const toast = useToast()
  const [abierto, setAbierto] = useState(false)
  const [q, setQ] = useState('')
  const [res, setRes] = useState<Array<{ id: string; codigo: string | null; nombre: string }>>([])
  const [busy, setBusy] = useState(false)

  const yaTiene = !!actualNombre

  const buscar = async (t: string) => {
    setQ(t)
    if (t.trim().length < 2) { setRes([]); return }
    try {
      const { data } = await buscarProductos(t, 8)
      setRes((data ?? []) as Array<{ id: string; codigo: string | null; nombre: string }>)
    } catch { setRes([]) }
  }

  const asignar = async (productoId: string) => {
    setBusy(true)
    try {
      const r = await asignarProductoItem(itemId, productoId)
      const cod = r.codigo ? ` (${r.codigo})` : ''
      toast.success(r.reasignado
        ? `Código corregido: ahora es ${r.producto}${cod}.`
        : `«${pedido}» quedó como ${r.producto}${cod}. Ahora se puede despachar.`)
      setAbierto(false); setQ(''); setRes([])
      onListo()
    } catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)}
              title={yaTiene
                ? 'Cambiar el código: el catálogo tiene varios códigos por producto'
                : 'Decir qué producto del catálogo es, para poder despacharlo'}
              className={cn(
                'flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-semibold',
                yaTiene
                  ? 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'
                  : 'border-amber-400 bg-amber-50 text-amber-800')}>
        <PackageSearch className="h-3.5 w-3.5" /> {yaTiene ? 'Otro código' : '¿Cuál es?'}
      </button>
    )
  }

  return (
    <div className={cn('w-full shrink-0 rounded-lg border p-2',
                       yaTiene ? 'border-gray-300 bg-gray-50' : 'border-amber-300 bg-amber-50')}>
      <div className="mb-1 flex items-center gap-2">
        <p className={cn('flex-1 text-[11px]', yaTiene ? 'text-gray-700' : 'text-amber-900')}>
          {yaTiene ? (
            <>Hoy es <b>{actualNombre}</b>
              {actualCodigo && <span className="font-mono text-[10px] text-gray-500"> · {actualCodigo}</span>}
              {' '}— ¿cuál es el correcto?</>
          ) : (
            <>Pedido como <b>{pedido}</b> — ¿qué producto es?</>
          )}
        </p>
        <button type="button" onClick={() => { setAbierto(false); setQ(''); setRes([]) }}
                aria-label="Cerrar"
                className={yaTiene ? 'text-gray-500' : 'text-amber-700'}><X className="h-3.5 w-3.5" /></button>
      </div>
      <Input value={q} onChange={(e) => buscar(e.target.value)} placeholder="Buscar en el catálogo…" />
      {res.length > 0 && (
        <div className="mt-1 max-h-36 space-y-0.5 overflow-y-auto">
          {res.map((r) => (
            <button key={r.id} type="button" disabled={busy} onClick={() => asignar(r.id)}
                    className="flex w-full items-center gap-2 rounded bg-white px-2 py-1 text-left text-xs hover:bg-gray-50 disabled:opacity-50">
              <span className="font-mono text-[10px] text-gray-500">{r.codigo}</span>
              <span className="min-w-0 flex-1 truncate">{r.nombre}</span>
            </button>
          ))}
        </div>
      )}
      {busy && <Loader2 className="mt-1 h-3.5 w-3.5 animate-spin text-amber-700" />}
    </div>
  )
}

// ── Emitir (jefe) ─────────────────────────────────────────────────────────────
function EmitirTab() {
  const toast = useToast()
  const enLineaEmitir = useEnLinea()
  const { data: emitibles, isLoading } = useTicketsEmitibles()
  const crear = useCrearTicket()
  const [target, setTarget] = useState<TicketEmitible | null>(null)
  const [firma, setFirma] = useState<string>('')
  const [obs, setObs] = useState('')
  const [resultado, setResultado] = useState<{ folio: string; qr: string } | null>(null)

  async function emitir() {
    if (!target || !firma) return
    try {
      const firmaUrl = await subirFirmaTicket(firma, 'jefe')
      const r = await crear.mutateAsync({ otId: target.ot_id, firmaJefeUrl: firmaUrl, observacion: obs.trim() || null })
      setResultado({ folio: r.folio, qr: r.qr })
      setTarget(null); setFirma(''); setObs('')
    } catch (e) { toast.error((e as Error).message) }
  }

  return (
    <div className="space-y-2">
      {isLoading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : (emitibles ?? []).length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500">No hay OTs con materiales de NC pendientes de ticket.</p>
      ) : (
        (emitibles ?? []).map((o) => (
          <Card key={o.ot_id}>
            <CardContent className="flex items-center gap-3 p-3">
              <div className="flex-1">
                <div className="font-mono text-xs font-bold">{o.ot_folio}</div>
                <div className="text-sm text-gray-800">{o.activo_codigo} {o.activo_patente && `· ${o.activo_patente}`}</div>
                <div className="text-xs text-gray-500">{o.activo_nombre} — {o.n_materiales} material(es)</div>
              </div>
              <Button variant="primary" onClick={() => { setTarget(o); setFirma(''); setObs('') }}>
                <Ticket className="h-4 w-4 mr-1" /> Emitir
              </Button>
            </CardContent>
          </Card>
        ))
      )}

      {/* Modal emitir */}
      {target && (
        <Modal open onClose={() => setTarget(null)} title={`Emitir ticket · ${target.ot_folio}`}>
          <div className="space-y-3">
            <div className="rounded-lg bg-gray-50 border p-2 text-sm">
              {target.activo_codigo} {target.activo_patente && `· ${target.activo_patente}`} — {target.n_materiales} material(es) de las NC
            </div>
            <div>
              <label className="text-xs font-medium">Observación (opcional)</label>
              <Input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="opcional" />
            </div>
            <SignaturePad label="Firma del jefe de taller (obligatoria)" onCapture={setFirma} />
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setTarget(null)}>Cancelar</Button>
            <Button disabled={!firma || crear.isPending || !enLineaEmitir} title={enLineaEmitir ? undefined : 'Necesita señal'} onClick={emitir}>
              {crear.isPending ? <Spinner className="h-4 w-4 mr-1" /> : <PenLine className="h-4 w-4 mr-1" />}
              Emitir ticket
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Resultado con QR */}
      {resultado && (
        <Modal open onClose={() => setResultado(null)} title={`Ticket ${resultado.folio}`}>
          <div className="flex flex-col items-center gap-3 py-2 print-area">
            <div className="text-sm text-gray-600">
              Entrega este ticket al ejecutor. Cualquier teléfono que escanee el QR abre el
              despacho con el ticket cargado.
            </div>
            <QrImg value={urlDespachoTicket(resultado.folio)} />
            <div className="font-mono text-lg font-bold">{resultado.folio}</div>
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setResultado(null)}>Cerrar</Button>
            <Button onClick={() => window.print()}><Printer className="h-4 w-4 mr-1" /> Imprimir</Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  )
}

// [03-09] Lo que piden, visible SIN abrir el vale. El bodeguero está en
// terreno: antes cada tarjeta decía «3 ítems» y había que abrir una por una
// para saber si era un filtro o una caja de pernos.
function ResumenItemsVale({ ticketId }: { ticketId: string }) {
  const { data: items } = useTicketItems(ticketId)
  if (!items?.length) return null
  return (
    <ul className="mt-1.5 space-y-0.5 rounded-lg bg-gray-50 px-2 py-1.5">
      {items.map((i) => (
        <li key={i.id} className="flex items-baseline gap-1.5 text-sm text-gray-800">
          <b className="shrink-0 tabular-nums">{i.pendiente > 0 ? i.pendiente : i.cantidad_solicitada}</b>
          <span className="shrink-0 text-xs text-gray-500">{i.unidad ?? 'un'}</span>
          <span className="min-w-0 flex-1 truncate">{i.producto_nombre ?? i.descripcion ?? '—'}</span>
          {i.producto_codigo && <span className="shrink-0 font-mono text-[10px] text-gray-500">{i.producto_codigo}</span>}
          {i.pendiente <= 0 && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-green-600" />}
        </li>
      ))}
    </ul>
  )
}

/**
 * Días que lleva esperando un vale. La antigüedad es la única forma que tiene
 * bodega de priorizar: hasta ahora los diez vales se veían idénticos.
 */
function EsperaChip({ desde }: { desde: string }) {
  const dias = Math.floor((Date.now() - new Date(desde).getTime()) / 86_400_000)
  if (dias <= 0) return <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-600">emitido hoy</span>
  const cls = dias >= 15 ? 'bg-red-100 text-red-700'
            : dias >= 5  ? 'bg-amber-100 text-amber-800'
            : 'bg-gray-100 text-gray-600'
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${cls}`}
          title={`Emitido el ${new Date(desde).toLocaleDateString('es-CL')}`}>
      esperando {dias} día{dias !== 1 ? 's' : ''}
    </span>
  )
}

// ── Por despachar (bodeguero): lista de vales pendientes + despacho ───────────
function DespacharTab() {
  const toast = useToast()
  const qc = useQueryClient()
  const [folio, setFolio] = useState('')
  const [scan, setScan] = useState(false)
  const [ticket, setTicket] = useState<BodegaTicket | null>(null)
  const [buscando, setBuscando] = useState(false)

  // Vales pendientes (emitido/parcial): el bodeguero los ve SIN escanear nada
  const { data: todos, isLoading: cargandoLista } = useTickets()
  const enLinea = useEnLinea()
  const sinDatos = useSinDatosSinSenal(todos !== undefined)
  const pendientes = useMemo(
    () => (todos ?? []).filter((t) => t.estado === 'emitido' || t.estado === 'parcial'),
    [todos])
  const { data: dispVales } = useQuery({ queryKey: ['vales-disponibilidad'], queryFn: getDisponibilidadVales, staleTime: 15_000 })

  const { data: items, refetch: refetchItems } = useTicketItems(ticket?.id ?? null)
  const { data: bodegasAll } = useBodegasTaller()
  // Solo bodegas de la faena de la OT (o sin faena); la salida valida esto.
  const bodegas = useMemo(() => {
    const list = bodegasAll ?? []
    if (!ticket?.faena_id) return list
    const f = list.filter((b) => !b.faena_id || b.faena_id === ticket.faena_id)
    return f.length ? f : list
  }, [bodegasAll, ticket?.faena_id])
  const [bodegaId, setBodegaId] = useState('')
  const productoIds = useMemo(() => (items ?? []).map((i) => i.producto_id).filter(Boolean) as string[], [items])
  const { data: stock } = useStockProductos(bodegaId || null, productoIds)
  const [enviandoEntrega, setEnviandoEntrega] = useState(false)
  const [cant, setCant] = useState<Record<string, string>>({})
  const [firmaBod, setFirmaBod] = useState('')
  const [entregadoA, setEntregadoA] = useState('')
  const [resultado, setResultado] = useState<{ despacho: string | null; estado: string } | null>(null)

  // La bodega por defecto es la DEL VALE. Antes se tomaba la primera de la
  // lista —alfabética: «Bodega Central Combustibles - Mina Principal»—, así
  // que un vale de oficina sin faena (el envío a Franke del 15-09-2026) mostraba
  // los 43 insumos en cero aunque Coquimbo los tuviera contados. Si el vale no
  // trae bodega, la de su faena; y sólo al final la primera de la lista.
  useEffect(() => { setBodegaId(ticket?.bodega_id ?? '') }, [ticket?.id, ticket?.bodega_id])
  useEffect(() => {
    if (!bodegas.length || bodegas.some((b) => b.id === bodegaId)) return
    const faena = ticket?.faena_id ?? null
    const preferida = (faena && bodegas.find((b) => b.faena_id === faena)) || bodegas[0]
    setBodegaId(preferida.id)
  }, [bodegas, bodegaId, ticket?.faena_id])

  async function buscar(f: string) {
    const limpio = extraerFolio(f)
    if (!limpio) return
    // [Ola 2 offline] Sin señal se busca en los vales que ya están en el equipo.
    if (!enLinea) {
      const t = (todos ?? []).find((x) => x.folio.toUpperCase() === limpio.toUpperCase()) ?? null
      if (!t) toast.error('Sin señal: ese vale no está guardado en este equipo.')
      setTicket(t); setCant({}); setResultado(null); setEntregaError(null)
      return
    }
    setBuscando(true)
    try {
      const t = await getTicketByFolio(limpio)
      if (!t) { toast.error('Ticket no encontrado'); setTicket(null) }
      else { setTicket(t); setCant({}); setResultado(null); setEntregaError(null) }
    } catch (e) { toast.error((e as Error).message) } finally { setBuscando(false) }
  }

  // Llegada por QR (?folio=…): cargar el ticket al tiro.
  useEffect(() => {
    const f = new URLSearchParams(window.location.search).get('folio')
    if (f) { setFolio(extraerFolio(f)); void buscar(f) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const usable = ticket && ticket.estado !== 'entregado' && ticket.estado !== 'anulado'

  // Lo que Gustavo NO va a entregar se manda a COMPRA: entra al tablero de
  // Seguimiento repuestos con todos los datos y le avisa a adquisiciones.
  const [aCompraBusy, setACompraBusy] = useState<string | null>(null)
  const [aCompraTarget, setACompraTarget] = useState<{ id: string; nombre: string; pendiente: number } | null>(null)
  const [aCompraMotivo, setACompraMotivo] = useState('')
  function mandarACompra(i: { id: string; producto_nombre?: string | null; descripcion?: string | null; pendiente: number }) {
    setACompraMotivo('')
    setACompraTarget({ id: i.id, nombre: i.producto_nombre ?? i.descripcion ?? 'ítem', pendiente: i.pendiente })
  }
  // [03-09] Fase de pruebas del correo a compras: NADA sale automático. Al
  // mandar a compra, la pantalla pregunta si además avisar por correo, y solo
  // con ese OK se envía (con foto, descripción y datos del camión).
  const [correoCompras, setCorreoCompras] = useState<{ recursoId: string; nombre: string; cantidad: number } | null>(null)
  const [correoBusy, setCorreoBusy] = useState(false)
  async function confirmarEnvioCorreo() {
    if (!correoCompras) return
    setCorreoBusy(true)
    const r = await enviarCorreoCompras(correoCompras.recursoId)
    setCorreoBusy(false)
    if (r.ok) { toast.success(`Correo enviado a compras (${r.enviado_a})`); setCorreoCompras(null) }
    else toast.error(r.error ?? 'No se pudo enviar el correo')
  }

  async function confirmarACompra() {
    if (!aCompraTarget) return
    setACompraBusy(aCompraTarget.id)
    try {
      const r = await enviarItemACompra(aCompraTarget.id, aCompraMotivo.trim() || null)
      toast.success(`"${aCompraTarget.nombre}" enviado a compra (${r.cantidad}). Síguelo en Seguimiento repuestos.`)
      qc.invalidateQueries({ queryKey: ['ticket-items'] })
      setCorreoCompras({ recursoId: r.recurso_id, nombre: aCompraTarget.nombre, cantidad: r.cantidad })
      setACompraTarget(null)
    } catch (e) { toast.error((e as Error).message) } finally { setACompraBusy(null) }
  }

  // Error visible y persistente junto al botón (los toasts se pierden).
  const [entregaError, setEntregaError] = useState<string | null>(null)

  async function confirmar() {
    if (!ticket || !bodegaId) return
    setEntregaError(null)
    // Validar contra pendiente y stock ANTES de mandar: el servidor rechaza
    // toda la entrega si un solo ítem no tiene stock (rebaja FIFO atómica).
    for (const i of items ?? []) {
      const c = Number(cant[i.id] || 0)
      if (c <= 0) continue
      const nombre = i.producto_nombre ?? i.descripcion ?? 'ítem'
      if (c > i.pendiente) {
        setEntregaError(`"${nombre}": ingresaste ${c} pero quedan ${i.pendiente} pendientes en el vale.`)
        return
      }
      const disp = i.producto_id && stock ? (stock[i.producto_id] ?? 0) : null
      if (disp != null && c > disp) {
        setEntregaError(disp === 0
          ? `"${nombre}" no tiene stock en esta bodega. Déjalo en 0: queda pendiente en el vale y se gestiona como compra/reposición.`
          : `"${nombre}": solo hay ${disp} en stock. Entrega ${disp} y el saldo queda pendiente en el vale.`)
        return
      }
    }
    const entregas = (items ?? [])
      .map((i) => ({ ticket_item_id: i.id, cantidad: Number(cant[i.id] || 0) }))
      .filter((e) => e.cantidad > 0)
    if (entregas.length === 0) { setEntregaError('Ingresa al menos una cantidad a entregar.'); return }
    // [Ola 2 offline] Con o sin señal: la entrega lleva su client_uuid (MIG761)
    // y la firma va a una ruta fija; sin señal queda en el teléfono y sube sola.
    setEnviandoEntrega(true)
    try {
      const nombre = aQuienSeCarga(ticket).titulo
      const r = await ejecutarOEncolar({
        tipo: opEntregaVale.tipo,
        ejecutar: opEntregaVale.ejecutar,
        resumen: `Vale ${ticket.folio} · ${nombre} · ${entregas.reduce((a, e) => a + e.cantidad, 0)} un.`,
        vars: { ticketId: ticket.id, folio: ticket.folio, bodegaId, entregas, entregadoA: entregadoA.trim() || null },
        blobs: { firma: firmaBod ? dataUrlABlob(firmaBod) : null },
      })
      if (r.estado === 'subido') {
        setResultado({ despacho: r.resultado.despacho_folio, estado: r.resultado.estado })
        qc.invalidateQueries({ queryKey: ['tickets'] })
        qc.invalidateQueries({ queryKey: ['ticket-items'] })
        qc.invalidateQueries({ queryKey: ['stock-productos'] })
        qc.invalidateQueries({ queryKey: ['bodega-hoy'] })
        const t = await getTicketByFolio(ticket.folio)  // refrescar estado
        setTicket(t)
        toast.success(r.resultado.estado === 'entregado' ? 'Entrega total — ticket cerrado' : 'Entrega parcial registrada')
      } else {
        // Se ve ya hecho en este equipo (lo que queda pendiente en el vale).
        const porItem = new Map(entregas.map((e) => [e.ticket_item_id, e.cantidad]))
        const nuevos = (items ?? []).map((i) => {
          const c = porItem.get(i.id) ?? 0
          return c ? { ...i, cantidad_entregada: i.cantidad_entregada + c, pendiente: Math.max(0, i.pendiente - c) } : i
        })
        qc.setQueryData<BodegaTicketItem[]>(['ticket-items', ticket.id], nuevos)
        const estado = nuevos.every((i) => i.pendiente <= 0) ? 'entregado' : 'parcial'
        qc.setQueriesData<BodegaTicket[]>({ queryKey: ['tickets'] }, (prev) =>
          prev?.map((t) => (t.id === ticket.id ? { ...t, estado } : t)))
        setTicket({ ...ticket, estado })
        setResultado({ despacho: null, estado: 'pendiente' })
        toast.success('Sin señal: la entrega quedó guardada en el teléfono y se sube sola.')
      }
      setCant({}); setFirmaBod('')
    } catch (e) { setEntregaError((e as Error).message) } finally { setEnviandoEntrega(false) }
  }

  return (
    <div className="space-y-3">
      {/* Buscar / escanear (el QR del vale impreso también llega aquí) */}
      <div className="flex gap-2">
        <div className="flex-1">
          <Input value={folio} onChange={(e) => setFolio(e.target.value)} placeholder="Folio del ticket (TKT-…)"
                 onKeyDown={(e) => { if (e.key === 'Enter') buscar(folio) }} />
        </div>
        <Button variant="outline" onClick={() => buscar(folio)} disabled={buscando}>
          {buscando ? <Spinner className="h-4 w-4" /> : <Search className="h-4 w-4" />}
        </Button>
        <Button variant="outline" onClick={() => setScan(true)}><ScanLine className="h-4 w-4 mr-1" /> Escanear</Button>
      </div>

      {scan && (
        <div className="rounded-lg border p-2">
          <BarcodeScanner active={scan} onClose={() => setScan(false)}
                          onScan={(code) => { setScan(false); setFolio(extraerFolio(code)); buscar(code) }} />
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setScan(false)}><X className="h-4 w-4 mr-1" /> Cerrar cámara</Button>
        </div>
      )}

      {/* Lista de vales pendientes: tocar uno lo carga para despachar */}
      {!ticket && (
        sinDatos ? <AbraConSenal que="los vales" /> : cargandoLista ? (
          <div className="flex justify-center py-8"><Spinner /></div>
        ) : pendientes.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500">No hay vales pendientes de despacho. 🎉</p>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-gray-500">{pendientes.length} vale{pendientes.length !== 1 ? 's' : ''} por despachar — toca uno para gestionarlo:</p>
              <DatosDeHace queryKey={['tickets', 'all']} className="ml-auto" />
            </div>
            {pendientes.map((t) => (
              <button key={t.id} type="button" onClick={() => buscar(t.folio)}
                      className="w-full text-left">
                <Card className="border-orange-200 hover:bg-orange-50/50 transition-colors">
                  <CardContent className="flex items-center gap-3 p-3">
                    <div className="flex-1 min-w-0">
                      {/* La patente primero y GRANDE: es como el bodeguero
                          nombra el trabajo («lo del FJTJ-60»), no por el folio. */}
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-gray-900">{aQuienSeCarga(t).titulo}</span>
                        <span className="font-mono text-[11px] text-gray-500">{t.folio}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${estadoBadge(t.estado)}`}>{t.estado}</span>
                      </div>
                      <div className="text-[11px] text-gray-500">
                        {aQuienSeCarga(t).detalle}{t.activo_nombre ? ` · ${t.activo_nombre}` : ''} · emitió {t.emitido_por_nombre ?? '—'} · {new Date(t.created_at).toLocaleDateString('es-CL')}
                      </div>
                      {/* Qué están pidiendo, sin abrir nada. */}
                      <ResumenItemsVale ticketId={t.id} />
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {/* Cuánto lleva esperando. Sin esto, un vale de hace 50
                            días se ve igual que el de hoy y nadie sabe cuál
                            atender primero. */}
                        <EsperaChip desde={t.created_at} />
                        <DisponibilidadChip d={dispVales?.[t.id]} />
                        {/* Un vale cuyos ítems no están en el catálogo no se
                            puede despachar: el stock no baja de un producto que
                            el sistema no sabe cuál es. Mejor saberlo antes de
                            abrirlo que después. */}
                        {t.n_sin_producto > 0 && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
                                title="Hay que decir qué producto del catálogo es cada uno antes de poder despacharlos">
                            {t.n_sin_producto === t.n_items
                              ? 'Ninguno se puede despachar todavía: falta el código'
                              : `${t.n_sin_producto} de ${t.n_items} sin código`}
                          </span>
                        )}
                      </div>
                    </div>
                    <Truck className="h-5 w-5 text-orange-500 shrink-0" />
                  </CardContent>
                </Card>
              </button>
            ))}
          </div>
        )
      )}

      {ticket && (
        <>
          <Button variant="ghost" size="sm" onClick={() => { setTicket(null); setResultado(null); setFolio('') }}>
            <ChevronLeft className="h-4 w-4 mr-1" /> Volver a la lista
          </Button>
          <Card>
            <CardContent className="p-3 space-y-3">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-bold">{ticket.folio}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${estadoBadge(ticket.estado)}`}>{ticket.estado}</span>
                <button type="button" onClick={() => window.open(`/vale/${ticket.id}`, '_blank')}
                        title="Ver / imprimir el vale" className="text-gray-500 hover:text-gray-600">
                  <Printer className="h-4 w-4" />
                </button>
                <span className="ml-auto text-xs text-gray-500">{aQuienSeCarga(ticket).titulo}</span>
              </div>
              <div className="text-xs text-gray-500">{aQuienSeCarga(ticket).detalle} · emitió {ticket.emitido_por_nombre ?? '—'}</div>

              {!usable && (
                <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 p-2 text-sm text-amber-800">
                  <AlertTriangle className="h-4 w-4" /> Este ticket ya está {ticket.estado} — no se puede usar.
                </div>
              )}

              {/* Bodega */}
              <div>
                <label className="text-xs font-medium">Bodega de despacho</label>
                <select value={bodegaId} onChange={(e) => { setBodegaId(e.target.value); setEntregaError(null) }} disabled={!usable}
                        className="w-full border rounded px-2 py-1.5 text-sm">
                  {(bodegas ?? []).map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
                </select>
              </div>

              {/* Items (con las fotos del pedido — MIG212) */}
              <div className="space-y-2">
                {(items ?? []).map((i) => {
                  // null = sin producto en catálogo O stock aún cargando (no bloquear).
                  const disp = i.producto_id && stock ? (stock[i.producto_id] ?? 0) : null
                  const max = disp != null ? Math.min(i.pendiente, disp) : i.pendiente
                  return (
                    <div key={i.id} className="rounded-lg border p-2">
                      <div className="flex items-center gap-2">
                        <div className="flex-1">
                          <div className="text-sm font-medium">{i.producto_nombre ?? i.descripcion}</div>
                          {/* [MIG394] El código a la vista: es lo que bodega
                              busca en la repisa y lo que tiene que poder
                              comparar para saber si le pidieron el correcto. */}
                          {i.producto_codigo && (
                            <div className="font-mono text-[10px] text-gray-500">{i.producto_codigo}</div>
                          )}
                          <div className="text-[11px] text-gray-500">
                            Pide {i.cantidad_solicitada} {i.unidad ?? ''} · entregado {i.cantidad_entregada} · pendiente {i.pendiente}
                            {i.producto_id
                              ? <span className={disp === 0 ? 'font-semibold text-red-600' : undefined}> · stock {disp ?? '…'}</span>
                              : <span className="text-amber-600"> · sin producto en catálogo</span>}
                          </div>
                          {(i.solicitado_nombre || i.nc_descripcion) && (
                            <div className="text-[10px] text-gray-500">
                              {i.solicitado_nombre}{i.nc_descripcion ? ` · NC: ${i.nc_descripcion}` : ''}
                            </div>
                          )}
                        </div>
                        {usable && i.pendiente > 0 && i.producto_id && (
                          disp === 0 ? (
                            <span className="shrink-0 rounded-full bg-red-100 px-2 py-1 text-[10px] font-semibold text-red-700">
                              sin stock
                            </span>
                          ) : (
                            <div className="flex shrink-0 items-center gap-1">
                              <div className="w-20">
                                <Input type="number" min="0" max={max} value={cant[i.id] ?? ''}
                                       onChange={(e) => setCant((p) => ({ ...p, [i.id]: e.target.value }))}
                                       placeholder="0" />
                              </div>
                              <button type="button" title={`Entregar todo lo posible (${max})`}
                                      onClick={() => setCant((p) => ({ ...p, [i.id]: String(max) }))}
                                      className="rounded-lg border border-gray-300 px-1.5 py-1.5 text-[10px] font-semibold text-gray-600 hover:bg-gray-50">
                                todo
                              </button>
                            </div>
                          )
                        )}
                        {/* [MIG371] El pedido manual permite escribir el ítem a
                            mano. Quien pide no siempre sabe el código; bodega sí.
                            Sin esto el ítem no se puede despachar y el stock no
                            baja nunca.
                            [MIG394] Y también cuando YA tiene código: una familia
                            del catálogo tiene varios (tallas, colores, variantes),
                            así que el primer amarre puede estar equivocado. Se
                            corta al haber entrega parcial, porque ahí el descuento
                            ya salió de un artículo concreto. */}
                        {usable && enLinea && i.pendiente > 0 && i.cantidad_entregada === 0 && (
                          <AmarrarProducto itemId={i.id}
                                           pedido={i.descripcion ?? 'el ítem'}
                                           actualCodigo={i.producto_codigo}
                                           actualNombre={i.producto_id ? i.producto_nombre : null}
                                           onListo={() => refetchItems()} />
                        )}
                        {usable && i.pendiente > 0 && (
                          <button type="button" onClick={() => mandarACompra(i)} disabled={aCompraBusy === i.id || !enLinea}
                                  title="No lo voy a entregar: enviar solicitud de compra a adquisiciones"
                                  className="flex shrink-0 items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2 py-1.5 text-[11px] font-semibold text-indigo-700 disabled:opacity-50">
                            {aCompraBusy === i.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : enLinea ? <ShoppingCart className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                            {enLinea ? 'A compra' : 'Necesita señal'}
                          </button>
                        )}
                        {i.pendiente <= 0 && <CheckCircle2 className="h-4 w-4 text-green-600" />}
                      </div>
                      {(i.fotos?.length ?? 0) > 0 && (
                        <div className="mt-1.5 flex gap-1.5">
                          {(i.fotos ?? []).map((url, j) => (
                            <a key={j} href={url} target="_blank" rel="noreferrer">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={url} alt="foto del pedido" className="h-14 w-14 rounded border object-cover hover:opacity-80" />
                            </a>
                          ))}
                        </div>
                      )}
                      {usable && i.producto_id && disp != null && Number(cant[i.id] || 0) > disp && (
                        <div className="mt-1 text-[11px] text-red-600">Supera el stock disponible ({disp}).</div>
                      )}
                    </div>
                  )
                })}
              </div>

              {usable && (items ?? []).some((i) => i.pendiente > 0 && i.producto_id && stock && (stock[i.producto_id] ?? 0) === 0) && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Hay ítems <b>sin stock</b> en esta bodega: entrega el resto y el vale queda
                  <b> parcial</b> por el saldo. El material faltante se gestiona como
                  compra/reposición (pestaña Solicitudes) y se despacha con el mismo vale al llegar.
                </p>
              )}
              {usable && (
                <>
                  <p className="text-[11px] text-gray-500">
                    Entrega solo lo que corresponda: lo que dejes en 0 (o vacío) <b>queda pendiente
                    en el vale</b> y se puede despachar después con este mismo vale.
                  </p>
                  <div>
                    <label className="text-xs font-medium">Entregado a (nombre)</label>
                    <Input value={entregadoA} onChange={(e) => setEntregadoA(e.target.value)} placeholder="ej: Yusedl" />
                  </div>
                  <SignaturePad label="Firma del bodeguero (opcional)" onCapture={setFirmaBod} />
                  {entregaError && (
                    <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>{entregaError}</span>
                    </div>
                  )}
                  <Button variant="primary" className="w-full" disabled={enviandoEntrega} onClick={confirmar}>
                    {enviandoEntrega ? <Spinner className="h-4 w-4 mr-1" /> : <CheckCircle2 className="h-4 w-4 mr-1" />}
                    {enLinea ? 'Confirmar entrega (rebaja FIFO)' : 'Confirmar entrega (se sube al volver la señal)'}
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {resultado && resultado.estado === 'pendiente' && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>Entrega guardada en el teléfono: <b>1 pendiente</b>. Se sube sola cuando vuelva la señal (ver <a className="font-semibold underline" href="/dashboard/pendientes/">Pendientes</a>).</span>
        </div>
      )}
      {resultado && resultado.estado !== 'pendiente' && (
        <div className="rounded-lg bg-green-50 border border-green-200 p-3 text-sm text-green-800">
          {resultado.estado === 'entregado'
            ? '✓ Entrega TOTAL — ticket cerrado (no se puede reusar).'
            : '✓ Entrega PARCIAL registrada — el ticket sigue abierto por el saldo.'}
          {resultado.despacho && <div className="mt-1 font-mono text-xs">Despacho: {resultado.despacho}</div>}
        </div>
      )}

      {/* [03-09] ¿Avisar a compras por correo? Solo con autorización explícita
          (fase de pruebas): sale con foto, descripción y datos del camión. */}
      {correoCompras && (
        <Modal open onClose={() => setCorreoCompras(null)} title="¿Enviar correo a compras?">
          <div className="space-y-3">
            <div className="rounded-lg border bg-gray-50 p-2 text-sm">
              <div className="font-medium text-gray-800">{correoCompras.nombre}</div>
              <div className="text-xs text-gray-500">{correoCompras.cantidad} para cotizar</div>
            </div>
            <p className="text-xs text-gray-600">
              Se enviará un correo a <b>compras</b> con la foto del repuesto, la descripción,
              el código y los datos del camión — todo lo necesario para cotizar. La respuesta
              de compras te llega directo a ti.
            </p>
            <p className="text-[11px] text-gray-500">
              Nada sale automático: el correo parte solo si tú lo autorizas aquí.
            </p>
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setCorreoCompras(null)} disabled={correoBusy}>
              No, por ahora
            </Button>
            <Button onClick={confirmarEnvioCorreo} disabled={correoBusy}>
              {correoBusy ? <Spinner className="h-4 w-4 mr-1" /> : <PenLine className="h-4 w-4 mr-1" />}
              Sí, enviar correo
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Modal: enviar ítem a compra (reemplaza el prompt del navegador) */}
      {aCompraTarget && (
        <Modal open onClose={() => setACompraTarget(null)} title="Enviar a compra">
          <div className="space-y-3">
            <div className="rounded-lg border bg-gray-50 p-2 text-sm">
              <div className="font-medium text-gray-800">{aCompraTarget.nombre}</div>
              <div className="text-xs text-gray-500">{aCompraTarget.pendiente} pendiente(s) se enviarán a compra</div>
            </div>
            <p className="text-xs text-gray-500">
              Adquisiciones lo verá en <b>Seguimiento repuestos</b> con todos los datos del pedido.
              Cuando llegue, se despacha con este mismo vale.
            </p>
            <div>
              <label className="text-xs font-medium">Motivo (opcional)</label>
              <textarea value={aCompraMotivo} onChange={(e) => setACompraMotivo(e.target.value)}
                        rows={2} autoFocus
                        className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm"
                        placeholder="Ej: sin stock en todas las bodegas…" />
            </div>
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setACompraTarget(null)}>Cancelar</Button>
            <Button disabled={aCompraBusy === aCompraTarget.id} onClick={confirmarACompra}>
              {aCompraBusy === aCompraTarget.id ? <Spinner className="h-4 w-4 mr-1" /> : <ShoppingCart className="h-4 w-4 mr-1" />}
              Enviar a compra
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  )
}

// ── Solicitudes (material que no está en bodega + materiales de OT) ──────────
function SolicitudesTab() {
  const { data: pendientesOT = [] } = useMaterialesPendientesDespacho()
  return (
    <div className="space-y-6">
      {/* [MIG386] Los insumos que el jefe aprobó y todavía no tienen papel.
          Van primero: es lo único de esta pestaña que ya está resuelto y sólo
          espera que alguien apriete un botón. */}
      <InsumosAprobadosCard />
      <SolicitudesNCSection />
      <MaterialesOTSection items={pendientesOT as any[]} />
      {/* [MIG376] El link vive acá porque es de donde salen la mitad de estas
          solicitudes: quien administra la bandeja es quien decide si el link
          sigue vivo y a nombre de quién se está retirando. */}
      <PortalesValeCard />
    </div>
  )
}

function SolicitudesNCSection() {
  const qc = useQueryClient()
  const toast = useToast()
  const [filtro, setFiltro] = useState('pendiente')
  const { data: sols = [], isLoading } = useQuery({ queryKey: ['bodega-solicitudes', filtro], queryFn: () => getSolicitudesBodega(filtro || undefined), staleTime: 15_000 })
  const [busy, setBusy] = useState<string | null>(null)
  const FILTROS = [['pendiente', 'Pendientes'], ['atendida', 'Atendidas'], ['rechazada', 'Rechazadas'], ['', 'Todas']] as const

  const accion = async (s: BodegaSolicitud, estado: 'atendida' | 'rechazada') => {
    setBusy(s.id)
    try {
      await atenderSolicitudBodega({ id: s.id, estado })
      toast.success(estado === 'atendida' ? 'Solicitud atendida' : 'Solicitud rechazada')
      qc.invalidateQueries({ queryKey: ['bodega-solicitudes'] })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Error') } finally { setBusy(null) }
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-sm font-bold text-gray-800 flex items-center gap-1.5"><PackageSearch className="h-4 w-4 text-indigo-600" /> Material que NO está en bodega</h2>
        <p className="text-xs text-muted-foreground">Solicitado desde las No Conformidades, con la foto y el equipo. Atender = ya se gestionó (compra/reposición).</p>
      </div>
      <div className="flex gap-2">
        {FILTROS.map(([k, l]) => (
          <button key={k} onClick={() => setFiltro(k)} className={cn('rounded-full border px-3 py-1 text-xs', filtro === k ? 'bg-indigo-600 text-white border-indigo-600' : 'hover:bg-muted')}>{l}</button>
        ))}
      </div>
      {isLoading && <div className="p-6"><Spinner className="h-5 w-5" /></div>}
      {!isLoading && sols.length === 0 && <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">Sin solicitudes {filtro && `(${filtro})`}.</CardContent></Card>}
      <div className="grid gap-3 md:grid-cols-2">
        {sols.map((s) => (
          <Card key={s.id} className={cn(s.estado === 'pendiente' && 'border-amber-300')}>
            <CardContent className="p-3 flex gap-3">
              {s.foto_url ? (
                <a href={s.foto_url} target="_blank" rel="noreferrer" className="shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.foto_url} alt="foto solicitud" className="h-20 w-20 rounded object-cover border" />
                </a>
              ) : (
                <div className="h-20 w-20 rounded border bg-muted flex items-center justify-center text-muted-foreground shrink-0"><ImageIcon className="h-6 w-6" /></div>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{s.descripcion}</span>
                  <span className="text-xs text-muted-foreground">x{s.cantidad}{s.unidad ? ` ${s.unidad}` : ''}</span>
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {s.patente ?? s.activo_codigo ?? '—'} · {s.solicitado_por_nombre ?? '—'} · {new Date(s.created_at).toLocaleDateString('es-CL')}
                </div>
                {s.observacion && <p className="text-xs mt-1 text-gray-600 line-clamp-2">{s.observacion}</p>}
                <div className="mt-2 flex items-center gap-2">
                  <Badge variant={s.estado === 'pendiente' ? 'asignada' : s.estado === 'atendida' ? 'operativo' : 'default'} className="text-[10px]">{s.estado}</Badge>
                  {s.estado === 'pendiente' && (
                    <>
                      <Button size="sm" disabled={busy === s.id} onClick={() => accion(s, 'atendida')}>
                        {busy === s.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5 mr-1" />} Atender
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy === s.id} onClick={() => accion(s, 'rechazada')}><X className="h-3.5 w-3.5 mr-1" /> Rechazar</Button>
                    </>
                  )}
                  {s.nota_bodega && <span className="text-[11px] text-muted-foreground">· {s.nota_bodega}</span>}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}

function MaterialesOTSection({ items }: { items: any[] }) {
  const toast = useToast()
  const despachar = useDespacharMaterialOT()
  const [busy, setBusy] = useState<string | null>(null)
  const [soloFalta, setSoloFalta] = useState(false)

  const lista = soloFalta ? items.filter((m) => m.estado === 'faltante') : items
  const faltan = items.filter((m) => m.estado === 'faltante').length

  const onDespachar = (m: any) => {
    setBusy(m.material_id)
    despachar.mutate({ materialId: m.material_id, otId: m.ot_id }, {
      onSuccess: () => toast.success('Material despachado'),
      onError: (e: any) => toast.error(e?.message ?? 'Error al despachar'),
      onSettled: () => setBusy(null),
    })
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-sm font-bold text-gray-800 flex items-center gap-1.5"><Truck className="h-4 w-4 text-indigo-600" /> Materiales planificados en las OT</h2>
        <p className="text-xs text-muted-foreground">Lo pedido en las órdenes de trabajo, con o sin stock.</p>
      </div>
      {items.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">Sin materiales pedidos por OT pendientes.</CardContent></Card>
      ) : (
        <>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={soloFalta} onChange={(e) => setSoloFalta(e.target.checked)} />
            Mostrar solo lo que <b className="text-red-600">falta</b> ({faltan})
          </label>
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-xs text-muted-foreground border-b">
                  <th className="text-left p-2">Material</th><th className="text-left p-2">OT / Equipo</th>
                  <th className="p-2">Pide</th><th className="p-2">Stock</th><th className="p-2">Estado</th><th className="p-2"></th>
                </tr></thead>
                <tbody>
                  {lista.map((m) => {
                    const hay = m.estado === 'suficiente'
                    return (
                      <tr key={m.material_id} className={cn('border-b', !hay && 'bg-red-50/40')}>
                        <td className="p-2"><span className="font-mono text-xs text-muted-foreground">{m.producto_codigo}</span> {m.producto_nombre}</td>
                        <td className="p-2 text-xs">{m.ot_folio} · <b>{m.activo_patente ?? m.activo_codigo ?? '—'}</b></td>
                        <td className="p-2 text-center">{m.cantidad_plan}</td>
                        <td className="p-2 text-center text-xs">{m.stock_actual ?? 0}</td>
                        <td className="p-2 text-center">
                          <Badge variant={hay ? 'operativo' : 'critica'} className="text-[10px]">{hay ? 'Hay stock' : 'Falta'}</Badge>
                        </td>
                        <td className="p-2 text-right">
                          {hay ? (
                            <Button size="sm" disabled={busy === m.material_id} onClick={() => onDespachar(m)}>
                              {busy === m.material_id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Truck className="h-3.5 w-3.5 mr-1" />} Despachar
                            </Button>
                          ) : (
                            <span className="text-[11px] text-amber-600 flex items-center justify-end gap-1"><AlertTriangle className="h-3.5 w-3.5" /> comprar / reponer</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

// ── Historial ─────────────────────────────────────────────────────────────────
function HistorialTab() {
  const confirmar = useConfirm()
  const { data: tickets, isLoading } = useTickets()
  const anular = useAnularTicket()
  return (
    <div className="space-y-2">
      {isLoading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : (tickets ?? []).length === 0 ? (
        <EmptyState icon={Ticket} title="Sin tickets" description="Los vales emitidos aparecen aquí." />
      ) : (
        (tickets ?? []).map((t) => (
          <Card key={t.id}>
            <CardContent className="flex items-center gap-3 p-3">
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold">{t.folio}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${estadoBadge(t.estado)}`}>{t.estado}</span>
                </div>
                <div className="text-sm text-gray-800">{aQuienSeCarga(t).titulo}</div>
                <div className="text-[11px] text-gray-500">
                  {aQuienSeCarga(t).detalle} · {t.n_entregados}/{t.n_items} ítems · emitió {t.emitido_por_nombre ?? '—'}
                </div>
              </div>
              <Button variant="outline" size="sm" title="Vale imprimible para el retiro"
                      onClick={() => window.open(`/vale/${t.id}`, '_blank')}>
                Imprimir
              </Button>
              {(t.estado === 'emitido' || t.estado === 'parcial') && (
                <BotonNecesitaSenal className="rounded-lg px-2 py-1 text-sm text-gray-700 hover:bg-gray-100"
                        onClick={async () => { if (await confirmar({ titulo: `¿Anular el ticket ${t.folio}?`, confirmar: 'Anular', peligro: true })) anular.mutate({ ticketId: t.id }) }}>
                  Anular
                </BotonNecesitaSenal>
              )}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  )
}
