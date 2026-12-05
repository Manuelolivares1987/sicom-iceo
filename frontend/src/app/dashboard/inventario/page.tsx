'use client'

// ============================================================================
// Panel Bodega
// ----------------------------------------------------------------------------
// [MIG751 · 05-12-2026] Antes era una pared de ~30 botones en 7 grupos, con
// repetidos («Listado OCs» y «Reportes» dos veces) y una pestaña «Kardex» que
// pedía elegir un producto sin dónde elegirlo. Ahora:
//   · una acción principal grande (Ingresar mercadería) + aviso de conteos
//     por aprobar;
//   · 4 grupos claros, sin repetidos, con palabras de bodega;
//   · «Bajo mínimo» muestra solo mínimos reales (MIG751 limpió los 10 de
//     relleno) y cada fila tiene «Pedir reposición» → OC con el producto puesto;
//   · «Historial de un producto» con buscador de verdad.
// ============================================================================

import { useState, useMemo, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { getCategoriasProducto } from '@/lib/services/producto-categorias'
import {
  Search,
  DollarSign,
  Package,
  AlertTriangle,
  FileWarning,
  ChevronDown,
  ChevronRight,
  ArrowUpRight,
  ArrowDownRight,
  ArrowLeftRight,
  Download,
  CheckCircle2,
  Fuel,
  Truck,
  Scale,
  FileSpreadsheet,
  ClipboardCheck,
  BarChart3,
  FileText,
  Plus,
  ShieldCheck,
  Gauge,
  Ban,
  Briefcase,
  Repeat,
  ArrowRightLeft,
  PackageSearch,
  PackagePlus,
  Building2,
  ShoppingCart,
  ScanLine,
  History,
  X,
} from 'lucide-react'
import { ProyeccionStockCard } from '@/components/combustible/proyeccion-stock-card'
import { StockEstanquesCoquimbo } from '@/components/combustible/stock-estanques-coquimbo'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table'
import { formatCLP, formatDate, cn } from '@/lib/utils'
import { useEnLinea } from '@/hooks/use-senal'
import { DatosDeHace } from '@/components/offline/datos-de-hace'
import { AbraConSenal, useSinDatosSinSenal } from '@/components/offline/sin-datos-sin-senal'
import {
  useStockBodega,
  useValorizacionTotal,
  useMovimientos,
  useBodegas,
  useConteos,
  useKardex,
} from '@/hooks/use-inventario'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TIPO_LABEL: Record<string, string> = {
  entrada: 'Entrada',
  salida: 'Salida',
  transferencia_entrada: 'Llegó de otra bodega',
  transferencia_salida: 'Se fue a otra bodega',
  ajuste_positivo: 'Ajuste: sobraba',
  ajuste_negativo: 'Ajuste: faltaba',
  merma: 'Merma',
  devolucion: 'Devolución',
}
const TIPOS_QUE_ENTRAN = new Set(['entrada', 'transferencia_entrada', 'ajuste_positivo', 'devolucion'])

function getMovimientoIcon(tipo: string) {
  if (TIPOS_QUE_ENTRAN.has(tipo)) return <ArrowDownRight className="h-4 w-4 text-pillado-green-600" />
  if (tipo === 'salida' || tipo === 'merma') return <ArrowUpRight className="h-4 w-4 text-red-600" />
  if (tipo.startsWith('transferencia')) return <ArrowLeftRight className="h-4 w-4 text-blue-600" />
  return <FileWarning className="h-4 w-4 text-pillado-orange-500" />
}

function getMovimientoBadge(tipo: string) {
  const color = TIPOS_QUE_ENTRAN.has(tipo)
    ? 'bg-pillado-green-100 text-pillado-green-800'
    : tipo === 'salida' || tipo === 'merma' || tipo === 'ajuste_negativo' || tipo === 'transferencia_salida'
      ? 'bg-red-100 text-red-700'
      : 'bg-gray-100 text-gray-700'
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold', color)}>
      {getMovimientoIcon(tipo)}
      {TIPO_LABEL[tipo] || tipo}
    </span>
  )
}

/** Mínimo real del producto (0 = no tiene mínimo definido). */
function minimoDe(s: any): number {
  return Number(s?.producto?.stock_minimo ?? 0)
}
function estaBajoMinimo(s: any): boolean {
  const min = minimoDe(s)
  return min > 0 && Number(s.cantidad ?? 0) < min
}
/** Cuánto pedir: hasta el máximo si está definido; si no, hasta el mínimo. */
function cantidadSugerida(s: any): number {
  const cant = Number(s.cantidad ?? 0)
  const min = minimoDe(s)
  const max = Number(s?.producto?.stock_maximo ?? 0)
  const objetivo = max > min ? max : min
  return Math.max(1, Math.ceil(objetivo - cant))
}
const num = (n: number) => Number(n ?? 0).toLocaleString('es-CL', { maximumFractionDigits: 3 })

// ---------------------------------------------------------------------------
// CSV export helper
// ---------------------------------------------------------------------------
function exportAlertasCSV(data: any[]) {
  const headers = ['Codigo', 'Producto', 'Bodega', 'Hay', 'Minimo', 'Maximo', 'Sugerido pedir', 'Costo unitario', 'Costo estimado'].join(',')
  const rows = data.map((item) => {
    const prod = item.producto
    const pedir = cantidadSugerida(item)
    const costoUnit = item.costo_promedio ?? 0
    return [
      prod?.codigo ?? '',
      `"${(prod?.nombre ?? '').replace(/"/g, '""')}"`,
      `"${(item.bodega?.nombre ?? '').replace(/"/g, '""')}"`,
      item.cantidad ?? 0,
      prod?.stock_minimo ?? 0,
      prod?.stock_maximo ?? '',
      pedir,
      costoUnit,
      pedir * costoUnit,
    ].join(',')
  }).join('\n')

  const bom = '﻿'
  const blob = new Blob([bom + headers + '\n' + rows], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'pedir-reposicion.csv'
  a.click()
  URL.revokeObjectURL(url)
}

// ---------------------------------------------------------------------------
// Grupos de acciones (máximo 4, sin repetidos)
// ---------------------------------------------------------------------------
type Accion = {
  label: string
  description: string
  href: string
  icon: React.ComponentType<{ className?: string }>
  admin?: boolean
}
type Grupo = {
  titulo: string
  icon: React.ComponentType<{ className?: string }>
  tono: 'green' | 'orange' | 'amber' | 'dark'
  acciones: Accion[]
}

const GRUPOS: Grupo[] = [
  {
    titulo: 'Compras y llegadas',
    icon: ShoppingCart,
    tono: 'green',
    acciones: [
      { label: 'Nueva orden de compra', description: 'Pedirle a un proveedor', href: '/dashboard/abastecimiento/oc/nueva', icon: Plus },
      { label: 'Órdenes de compra', description: 'Ver y recibir lo que llega', href: '/dashboard/abastecimiento/oc', icon: FileText },
      { label: 'Cargar orden de compra en PDF', description: 'Orden hecha fuera del sistema', href: '/dashboard/abastecimiento/oc/importar', icon: FileSpreadsheet },
      { label: 'Repuestos pedidos por el taller', description: 'Lo que no había: compra y llegada', href: '/dashboard/bodega/seguimiento-repuestos', icon: PackageSearch },
      { label: 'Proveedores', description: 'Qué vende cada uno y sus datos', href: '/dashboard/bodega/proveedores', icon: Building2 },
      { label: 'Abastecimiento a faenas', description: 'Rutas y entregas a faena', href: '/dashboard/abastecimiento', icon: Briefcase },
    ],
  },
  {
    titulo: 'Salidas y envíos',
    icon: Truck,
    tono: 'orange',
    acciones: [
      { label: 'Salida a una OT', description: 'Repuestos que salen para un trabajo', href: '/dashboard/inventario/salida-ot/nueva', icon: Truck },
      { label: 'Despachos a OT', description: 'Lo que ya salió a cada trabajo', href: '/dashboard/abastecimiento/despachos', icon: FileText },
      { label: 'Enviar a faena', description: 'Mandar a Franke lo que le falta', href: '/dashboard/bodega/envios', icon: ArrowRightLeft },
      { label: 'Bodega Franke', description: 'Stock y alertas de la faena', href: '/dashboard/bodega/franke', icon: Briefcase },
    ],
  },
  {
    titulo: 'Combustible',
    icon: Fuel,
    tono: 'amber',
    acciones: [
      { label: 'Ingreso de combustible', description: 'Llegó un camión', href: '/dashboard/combustible/ingreso', icon: ArrowDownRight },
      { label: 'Salida de combustible', description: 'Despacho a un equipo', href: '/dashboard/combustible/salida', icon: ArrowUpRight },
      { label: 'Despacho con sellos', description: 'Salida con sellos de seguridad', href: '/dashboard/combustible/despacho', icon: ShieldCheck },
      { label: 'Prueba de bomba', description: 'Recirculación: no cambia el stock', href: '/dashboard/combustible/recirculacion', icon: Repeat },
      { label: 'Traspaso entre estanques', description: 'Con foto y firma', href: '/dashboard/combustible/traspaso', icon: ArrowRightLeft },
      { label: 'Control de estanques', description: 'Sistema contra varillaje', href: '/dashboard/combustible/control', icon: Gauge },
      { label: 'Ventas por cliente', description: 'Por cliente, patente y día', href: '/dashboard/comercial/combustible-consolidado', icon: BarChart3 },
      { label: 'Tarjeta Aramco', description: 'Cargas de camionetas y GPS', href: '/dashboard/flota/rendimiento-combustible', icon: Gauge },
      { label: 'Panel de combustible', description: 'Todo el combustible en detalle', href: '/dashboard/combustible', icon: Fuel },
      { label: 'Corregir ingreso', description: 'Anular un ingreso mal cargado', href: '/dashboard/combustible/corregir-ingreso', icon: Ban, admin: true },
    ],
  },
  {
    titulo: 'Control del inventario',
    icon: ClipboardCheck,
    tono: 'dark',
    acciones: [
      { label: 'Contar inventario', description: 'Contar, revisar diferencias y ajustar', href: '/dashboard/inventario/conteo', icon: ClipboardCheck },
      { label: 'Reportes de bodega', description: 'Stock valorizado y costos por trabajo', href: '/dashboard/inventario/reportes', icon: BarChart3 },
      { label: 'Cuadre de stock', description: 'Revisar que el stock cuadre por lote', href: '/dashboard/inventario/reconciliacion', icon: Scale },
      { label: 'Lector de códigos', description: 'Pistola de código de barras', href: '/dashboard/inventario/scanner', icon: ScanLine },
      { label: 'Corregir costos', description: 'Productos que quedaron a $1', href: '/dashboard/inventario/costos-fifo', icon: DollarSign, admin: true },
      { label: 'Cargar productos desde Excel', description: 'Alta masiva de productos', href: '/dashboard/inventario/cargar-maestro', icon: FileSpreadsheet, admin: true },
    ],
  },
]

const TONO: Record<Grupo['tono'], { head: string; icon: string; hover: string }> = {
  green:  { head: 'bg-pillado-green-600 text-white', icon: 'text-pillado-green-700 bg-pillado-green-50', hover: 'hover:bg-pillado-green-50' },
  orange: { head: 'bg-pillado-orange-solid text-white', icon: 'text-pillado-orange-700 bg-pillado-orange-50', hover: 'hover:bg-pillado-orange-50' },
  amber:  { head: 'bg-amber-500 text-white', icon: 'text-amber-700 bg-amber-50', hover: 'hover:bg-amber-50' },
  dark:   { head: 'bg-[#232121] text-white', icon: 'text-gray-800 bg-gray-100', hover: 'hover:bg-gray-50' },
}

function GrupoAcciones({ grupo }: { grupo: Grupo }) {
  const tono = TONO[grupo.tono]
  const Icon = grupo.icon
  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <h2 className={cn('flex items-center gap-2 px-4 py-3 text-base font-semibold', tono.head)}>
        <Icon className="h-5 w-5" />
        {grupo.titulo}
      </h2>
      <ul className="divide-y divide-gray-100">
        {grupo.acciones.map((a) => {
          const AIcon = a.icon
          return (
            <li key={a.href}>
              <Link
                href={a.href}
                className={cn('group flex min-h-[56px] items-center gap-3 px-4 py-2 transition-colors', tono.hover)}
              >
                <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', tono.icon)}>
                  <AIcon className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                    {a.label}
                    {a.admin && (
                      <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-gray-500">
                        Jefatura
                      </span>
                    )}
                  </span>
                  <span className="block truncate text-xs text-gray-500">{a.description}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-gray-300 group-hover:text-gray-500" />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Main tabs
// ---------------------------------------------------------------------------
const mainTabs = [
  { id: 'stock', label: 'Stock', icon: Package },
  { id: 'movimientos', label: 'Movimientos', icon: ArrowLeftRight },
  { id: 'alertas', label: 'Bajo mínimo', icon: AlertTriangle },
  { id: 'historial', label: 'Historial de un producto', icon: History },
]

const selectClass =
  'h-11 w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 pr-8 text-sm focus:border-pillado-green-500 focus:outline-none focus:ring-2 focus:ring-pillado-green-500/20'

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
export default function InventarioPage() {
  const [activeTab, setActiveTab] = useState('stock')
  const [search, setSearch] = useState('')
  // Desde el buscador global (Ctrl+K): /dashboard/inventario?q=<código> abre filtrado.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q')
    if (q) setSearch(q)
  }, [])
  const [categoriaFilter, setCategoriaFilter] = useState('Todas')
  const { data: catalogoCategorias = [] } = useQuery({ queryKey: ['producto-categorias-activas'], queryFn: () => getCategoriasProducto(true), staleTime: 300_000 })
  const [bodegaFilter, setBodegaFilter] = useState('')
  const [movTipoFilter, setMovTipoFilter] = useState('')

  const stockFilters: Record<string, unknown> = {}
  if (bodegaFilter) stockFilters.bodega_id = bodegaFilter
  if (categoriaFilter !== 'Todas') stockFilters.categoria = categoriaFilter

  const { data: stockData, isLoading: loadingStock } = useStockBodega(stockFilters)
  const { data: valorizacion, isLoading: loadingValorizacion } = useValorizacionTotal()
  // [Ola 2 offline] El stock en unidades se ve sin señal (lo último cargado);
  // la valorización total no se guarda en el equipo (es costo).
  const enLinea = useEnLinea()
  const sinDatosStock = useSinDatosSinSenal(stockData !== undefined)
  const { data: bodegas } = useBodegas()
  const { data: conteosPorAprobar } = useConteos({ estado: 'completado' })

  // Bajo mínimo: solo mínimos reales (> 0).
  const { data: alertasData, isLoading: loadingAlertas } = useStockBodega({ below_minimum: true })

  const movFilters: Record<string, unknown> = {}
  if (bodegaFilter) movFilters.bodega_id = bodegaFilter
  if (movTipoFilter) movFilters.tipo = movTipoFilter
  const { data: movimientosData, isLoading: loadingMovimientos } = useMovimientos(movFilters)

  const filteredStock = useMemo(() => {
    if (!stockData) return []
    return (stockData as any[]).filter((s) => {
      if (!search) return true
      const term = search.toLowerCase()
      const prod = s.producto
      return (
        (prod?.codigo ?? '').toLowerCase().includes(term) ||
        (prod?.nombre ?? '').toLowerCase().includes(term)
      )
    })
  }, [stockData, search])

  const totalValorFiltrado = useMemo(
    () => filteredStock.reduce((sum, s: any) => sum + Number(s.valor_total ?? 0), 0),
    [filteredStock],
  )

  const alertasList = useMemo(
    () => ((alertasData ?? []) as any[]).filter(estaBajoMinimo),
    [alertasData],
  )
  const inversionEstimada = useMemo(
    () => alertasList.reduce((sum, item) => sum + cantidadSugerida(item) * Number(item.costo_promedio ?? 0), 0),
    [alertasList],
  )
  const nPorAprobar = (conteosPorAprobar ?? []).length

  const bodegaOptions = [
    { value: '', label: 'Todas las bodegas' },
    ...(bodegas ?? []).map((b: any) => ({ value: b.id, label: b.nombre })),
  ]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
          <Package className="h-6 w-6 text-pillado-green-600" />
          Panel Bodega
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          Lo que entra, lo que sale y lo que hay, en un solo lugar.
        </p>
      </div>

      {/* Acción principal + aviso */}
      <div className="flex flex-col gap-3 lg:flex-row">
        <Link
          href="/dashboard/bodega/ingreso"
          className="flex min-h-[72px] flex-1 items-center gap-4 rounded-xl bg-pillado-green-600 px-5 py-4 text-white shadow-sm transition-colors hover:bg-pillado-green-700"
        >
          <PackagePlus className="h-9 w-9 shrink-0" />
          <span className="flex-1">
            <span className="block text-lg font-bold">Ingresar mercadería</span>
            <span className="block text-sm text-white/85">Con la factura o guía en la mano: entra al stock al tiro</span>
          </span>
          <ChevronRight className="h-6 w-6 shrink-0" />
        </Link>
        {nPorAprobar > 0 && (
          <Link
            href="/dashboard/inventario/conteo"
            className="flex min-h-[72px] items-center gap-3 rounded-xl border-2 border-pillado-orange-300 bg-pillado-orange-50 px-5 py-4 text-gray-900 transition-colors hover:bg-pillado-orange-100 lg:w-96"
          >
            <ClipboardCheck className="h-8 w-8 shrink-0 text-pillado-orange-500" />
            <span className="flex-1 text-sm">
              <strong className="block text-base">
                {nPorAprobar} conteo{nPorAprobar === 1 ? '' : 's'} por revisar
              </strong>
              Revise las diferencias y ajuste el stock
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-pillado-orange-500" />
          </Link>
        )}
      </div>

      {/* 4 grupos */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {GRUPOS.map((g) => <GrupoAcciones key={g.titulo} grupo={g} />)}
      </div>

      {/* Números */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-pillado-green-50">
              <DollarSign className="h-6 w-6 text-pillado-green-600" />
            </div>
            <div>
              <p className="text-xs text-gray-500">Valor de lo que hay en bodega</p>
              <p className="text-xl font-bold tabular-nums text-gray-900">
                {loadingValorizacion ? '...' : valorizacion === undefined && !enLinea ? 'Sin señal' : formatCLP(valorizacion ?? 0)}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gray-100">
              <Package className="h-6 w-6 text-gray-700" />
            </div>
            <div>
              <p className="text-xs text-gray-500">Productos con stock</p>
              <p className="text-xl font-bold tabular-nums text-gray-900">
                {loadingStock ? '...' : num(filteredStock.length)}
              </p>
            </div>
          </CardContent>
        </Card>
        <button type="button" onClick={() => setActiveTab('alertas')} className="text-left">
          <Card className={cn('transition-shadow hover:shadow-md', alertasList.length > 0 && 'border-2 border-pillado-orange-200')}>
            <CardContent className="flex items-center gap-4 p-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-pillado-orange-50">
                <AlertTriangle className="h-6 w-6 text-pillado-orange-500" />
              </div>
              <div>
                <p className="text-xs text-gray-500">Bajo su mínimo</p>
                <p className="text-xl font-bold tabular-nums text-gray-900" data-testid="kpi-bajo-minimo">
                  {loadingAlertas ? '...' : num(alertasList.length)}
                </p>
              </div>
            </CardContent>
          </Card>
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-gray-100 p-1" role="tablist">
        {mainTabs.map((tab) => {
          const TabIcon = tab.icon
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition-colors',
                activeTab === tab.id ? 'bg-white text-pillado-green-700 shadow-sm' : 'text-gray-500 hover:text-gray-700',
              )}
            >
              <TabIcon className="h-4 w-4" />
              {tab.label}
              {tab.id === 'alertas' && alertasList.length > 0 && (
                <span className="rounded-full bg-pillado-orange-solid px-1.5 text-xs font-bold text-white">
                  {alertasList.length}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* Stock */}
      {activeTab === 'stock' && (
        <>
          <Card>
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
              <div className="flex-1 sm:max-w-xs">
                <label className="mb-1 block text-xs font-medium text-gray-500">Buscar</label>
                <Input
                  placeholder="Código o nombre del producto"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="w-full sm:w-52">
                <label className="mb-1 block text-xs font-medium text-gray-500">Categoría</label>
                <div className="relative">
                  <select value={categoriaFilter} onChange={(e) => setCategoriaFilter(e.target.value)} className={selectClass}>
                    <option value="Todas">Todas las categorías</option>
                    {catalogoCategorias.map((c) => (
                      <option key={c.codigo} value={c.codigo}>{c.nombre}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                </div>
              </div>
              <div className="w-full sm:w-52">
                <label className="mb-1 block text-xs font-medium text-gray-500">Bodega</label>
                <div className="relative">
                  <select value={bodegaFilter} onChange={(e) => setBodegaFilter(e.target.value)} className={selectClass}>
                    {bodegaOptions.map((b) => (
                      <option key={b.value} value={b.value}>{b.label}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                </div>
              </div>
            </CardContent>
          </Card>

          <DatosDeHace queryKey={['stock-bodega', stockFilters]} />
          {sinDatosStock ? <AbraConSenal que="el stock" /> : loadingStock ? (
            <div className="flex justify-center py-16">
              <Spinner size="lg" className="text-pillado-green-600" />
            </div>
          ) : (
            <Card>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Código</TableHead>
                      <TableHead>Producto</TableHead>
                      <TableHead>Bodega</TableHead>
                      <TableHead className="text-right">Hay</TableHead>
                      <TableHead className="text-right">Mínimo</TableHead>
                      <TableHead className="text-right">Costo unitario</TableHead>
                      <TableHead className="text-right">Valor</TableHead>
                      <TableHead className="text-center">Estado</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredStock.map((s: any) => {
                      const prod = s.producto
                      const bajo = estaBajoMinimo(s)
                      const min = minimoDe(s)
                      return (
                        <TableRow key={s.id} className={cn(bajo && 'bg-pillado-orange-50/50')}>
                          <TableCell className="font-mono text-xs font-semibold">{prod?.codigo ?? '--'}</TableCell>
                          <TableCell className="font-medium">
                            {prod?.nombre ?? '--'}
                            <span className="block text-xs font-normal text-gray-400">{prod?.categoria ?? ''}</span>
                          </TableCell>
                          <TableCell className="text-xs text-gray-500">{s.bodega?.nombre ?? '--'}</TableCell>
                          <TableCell className={cn('text-right font-semibold tabular-nums', bajo && 'text-red-700')}>
                            {num(s.cantidad)} <span className="text-xs font-normal text-gray-400">{prod?.unidad_medida ?? ''}</span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-gray-500">{min > 0 ? num(min) : '—'}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatCLP(s.costo_promedio ?? 0)}</TableCell>
                          <TableCell className="text-right font-medium tabular-nums">{formatCLP(s.valor_total ?? 0)}</TableCell>
                          <TableCell className="text-center">
                            {bajo ? (
                              <span className="rounded-full bg-pillado-orange-100 px-2 py-0.5 text-xs font-semibold text-pillado-orange-800">Bajo</span>
                            ) : (
                              <span className="inline-flex h-3 w-3 rounded-full bg-pillado-green-500" title="OK" />
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                    {filteredStock.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={8} className="py-8 text-center text-sm text-gray-400">
                          No hay productos con esos filtros
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                  {filteredStock.length > 0 && (
                    <tfoot className="border-t-2 border-gray-200 bg-gray-50">
                      <tr>
                        <td colSpan={6} className="px-4 py-3 text-sm font-bold text-gray-900">
                          Total ({num(filteredStock.length)} productos)
                        </td>
                        <td className="px-4 py-3 text-right text-sm font-extrabold tabular-nums text-gray-900">
                          {formatCLP(totalValorFiltrado)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </Table>
              </div>

              <div className="space-y-2 p-4 md:hidden">
                {filteredStock.map((s: any) => {
                  const prod = s.producto
                  const bajo = estaBajoMinimo(s)
                  return (
                    <div key={s.id} className={cn('rounded-lg border p-3', bajo ? 'border-pillado-orange-200 bg-pillado-orange-50/40' : 'border-gray-100')}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-gray-900">{prod?.nombre ?? '--'}</p>
                          <p className="font-mono text-xs text-gray-400">{prod?.codigo ?? '--'}</p>
                        </div>
                        <span className={cn('text-sm font-bold tabular-nums', bajo ? 'text-red-700' : 'text-gray-900')}>
                          {num(s.cantidad)} {prod?.unidad_medida ?? ''}
                        </span>
                      </div>
                      <div className="mt-1 flex justify-between text-xs text-gray-500">
                        <span>{s.bodega?.nombre ?? '--'}</span>
                        <span>{formatCLP(s.valor_total ?? 0)}</span>
                      </div>
                    </div>
                  )
                })}
                {filteredStock.length > 0 && (
                  <div className="flex justify-between rounded-lg bg-gray-50 p-3 text-sm font-bold">
                    <span>Total</span>
                    <span className="tabular-nums">{formatCLP(totalValorFiltrado)}</span>
                  </div>
                )}
              </div>
            </Card>
          )}
        </>
      )}

      {/* Movimientos */}
      {activeTab === 'movimientos' && (
        <>
          <Card>
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
              <div className="w-full sm:w-52">
                <label className="mb-1 block text-xs font-medium text-gray-500">Bodega</label>
                <div className="relative">
                  <select value={bodegaFilter} onChange={(e) => setBodegaFilter(e.target.value)} className={selectClass}>
                    {bodegaOptions.map((b) => (
                      <option key={b.value} value={b.value}>{b.label}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                </div>
              </div>
              <div className="w-full sm:w-52">
                <label className="mb-1 block text-xs font-medium text-gray-500">Tipo</label>
                <div className="relative">
                  <select value={movTipoFilter} onChange={(e) => setMovTipoFilter(e.target.value)} className={selectClass}>
                    <option value="">Todos</option>
                    {Object.entries(TIPO_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                </div>
              </div>
            </CardContent>
          </Card>

          {loadingMovimientos ? (
            <div className="flex justify-center py-16">
              <Spinner size="lg" className="text-pillado-green-600" />
            </div>
          ) : (
            <Card>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Tipo</TableHead>
                      <TableHead>Producto</TableHead>
                      <TableHead className="text-right">Cantidad</TableHead>
                      <TableHead className="text-right">Costo</TableHead>
                      <TableHead>OT</TableHead>
                      <TableHead>Bodega</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(movimientosData ?? []).map((m: any) => (
                      <TableRow key={m.id}>
                        <TableCell className="whitespace-nowrap text-xs">{formatDate(m.created_at)}</TableCell>
                        <TableCell>{getMovimientoBadge(m.tipo)}</TableCell>
                        <TableCell className="font-medium">{m.producto?.nombre ?? '--'}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {num(m.cantidad)} {m.producto?.unidad_medida ?? ''}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatCLP(Math.abs(m.costo_total ?? 0))}</TableCell>
                        <TableCell>
                          {m.ot?.folio ? (
                            <Link href={`/dashboard/ordenes-trabajo/${m.ot.id}`} className="text-xs font-semibold text-pillado-green-700 hover:underline">
                              {m.ot.folio}
                            </Link>
                          ) : (
                            <span className="text-xs text-gray-400">--</span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-gray-500">{m.bodega?.nombre ?? '--'}</TableCell>
                      </TableRow>
                    ))}
                    {(movimientosData ?? []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="py-8 text-center text-sm text-gray-400">
                          No hay movimientos registrados
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>

              <div className="space-y-2 p-4 md:hidden">
                {(movimientosData ?? []).map((m: any) => (
                  <div key={m.id} className="rounded-lg border border-gray-100 p-3">
                    <div className="flex items-start justify-between">
                      {getMovimientoBadge(m.tipo)}
                      <span className="text-xs text-gray-400">{formatDate(m.created_at)}</span>
                    </div>
                    <p className="mt-2 text-sm font-medium">{m.producto?.nombre ?? '--'}</p>
                    <div className="mt-1 flex justify-between text-xs text-gray-500">
                      <span>{num(m.cantidad)} {m.producto?.unidad_medida ?? ''}</span>
                      <span className="font-semibold text-gray-900">{formatCLP(Math.abs(m.costo_total ?? 0))}</span>
                    </div>
                    {m.ot?.folio && <p className="mt-1 text-xs text-pillado-green-700">{m.ot.folio}</p>}
                  </div>
                ))}
                {(movimientosData ?? []).length === 0 && (
                  <div className="py-8 text-center text-sm text-gray-400">No hay movimientos registrados</div>
                )}
              </div>
            </Card>
          )}
        </>
      )}

      {/* Bajo mínimo */}
      {activeTab === 'alertas' && (
        <>
          <Card>
            <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-pillado-orange-50">
                  <AlertTriangle className="h-6 w-6 text-pillado-orange-500" />
                </div>
                <div>
                  <p className="text-sm font-medium text-gray-500">
                    {alertasList.length} producto{alertasList.length !== 1 ? 's' : ''} bajo su mínimo
                  </p>
                  <p className="text-lg font-bold tabular-nums text-gray-900">
                    Reponer cuesta aprox. {formatCLP(inversionEstimada)}
                  </p>
                </div>
              </div>
              {alertasList.length > 0 && (
                <Button variant="outline" onClick={() => exportAlertasCSV(alertasList)}>
                  <Download className="mr-2 h-4 w-4" />
                  Descargar lista (Excel)
                </Button>
              )}
            </CardContent>
          </Card>
          <p className="text-xs text-gray-500">
            Solo aparecen los productos que tienen un mínimo definido. Los productos sin mínimo no avisan.
          </p>

          {loadingAlertas && (
            <div className="flex justify-center py-16">
              <Spinner size="lg" className="text-pillado-green-600" />
            </div>
          )}

          {!loadingAlertas && alertasList.length === 0 && (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-16 text-center">
                <CheckCircle2 className="mb-4 h-12 w-12 text-pillado-green-300" />
                <p className="text-lg font-medium text-gray-600">Todo en orden</p>
                <p className="mt-1 text-sm text-gray-400">Ningún producto está bajo su mínimo</p>
              </CardContent>
            </Card>
          )}

          {!loadingAlertas && alertasList.length > 0 && (
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="tabla-bajo-minimo">
                  <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold">Producto</th>
                      <th className="px-3 py-3 text-left font-semibold">Bodega</th>
                      <th className="px-3 py-3 text-right font-semibold">Hay</th>
                      <th className="px-3 py-3 text-right font-semibold">Mínimo</th>
                      <th className="px-3 py-3 text-right font-semibold">Pedir</th>
                      <th className="px-3 py-3 text-right font-semibold">Costo aprox.</th>
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {alertasList.map((item: any) => {
                      const prod = item.producto
                      const pedir = cantidadSugerida(item)
                      const sinStock = Number(item.cantidad ?? 0) <= 0
                      return (
                        <tr key={item.id} className={cn(sinStock ? 'bg-red-50/60' : 'bg-pillado-orange-50/40')}>
                          <td className="px-4 py-3">
                            <p className="font-medium text-gray-900">{prod?.nombre ?? '--'}</p>
                            <p className="font-mono text-xs text-gray-400">{prod?.codigo ?? ''}</p>
                          </td>
                          <td className="px-3 py-3 text-xs text-gray-500">{item.bodega?.nombre ?? '--'}</td>
                          <td className={cn('px-3 py-3 text-right font-bold tabular-nums', sinStock ? 'text-red-700' : 'text-pillado-orange-700')}>
                            {num(item.cantidad)}
                            {sinStock && <span className="ml-1 rounded bg-red-100 px-1.5 text-[10px] font-semibold uppercase text-red-700">Sin stock</span>}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-gray-600">{num(minimoDe(item))}</td>
                          <td className="px-3 py-3 text-right font-semibold tabular-nums text-gray-900">
                            {num(pedir)} <span className="text-xs font-normal text-gray-400">{prod?.unidad_medida ?? ''}</span>
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">{formatCLP(pedir * Number(item.costo_promedio ?? 0))}</td>
                          <td className="px-4 py-3 text-right">
                            <Link
                              href={`/dashboard/abastecimiento/oc/nueva?producto=${item.producto_id}&cantidad=${pedir}`}
                              className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-pillado-green-600 px-3 text-sm font-semibold text-white hover:bg-pillado-green-700"
                            >
                              <ShoppingCart className="h-4 w-4" />
                              Pedir reposición
                            </Link>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot className="border-t-2 border-gray-200 bg-gray-50">
                    <tr>
                      <td colSpan={5} className="px-4 py-3 text-sm font-bold text-gray-900">
                        Total para reponer ({alertasList.length} productos)
                      </td>
                      <td className="px-3 py-3 text-right text-sm font-extrabold tabular-nums text-gray-900">
                        {formatCLP(inversionEstimada)}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      {/* Historial de un producto */}
      {activeTab === 'historial' && <HistorialProducto stock={(stockData ?? []) as any[]} />}

      {/* Combustible en estanques */}
      <div className="space-y-4">
        <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
          <Fuel className="h-5 w-5 text-amber-500" /> Combustible en estanques
        </h2>
        <StockEstanquesCoquimbo />
        <ProyeccionStockCard compacto />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Historial de un producto (antes «Kardex», sin forma de elegir producto)
// ---------------------------------------------------------------------------
function HistorialProducto({ stock }: { stock: any[] }) {
  const [texto, setTexto] = useState('')
  const [elegido, setElegido] = useState<any | null>(null)
  const { data: kardex, isLoading } = useKardex(elegido?.bodega_id, elegido?.producto_id)

  const opciones = useMemo(() => {
    const t = texto.trim().toLowerCase()
    if (t.length < 2) return []
    return stock
      .filter((s) =>
        (s.producto?.codigo ?? '').toLowerCase().includes(t) ||
        (s.producto?.nombre ?? '').toLowerCase().includes(t))
      .slice(0, 10)
  }, [stock, texto])

  const filas = (kardex ?? []) as any[]
  const totalEntra = filas.filter((k) => TIPOS_QUE_ENTRAN.has(k.tipo)).reduce((s, k) => s + Number(k.cantidad_movimiento ?? 0), 0)
  const totalSale = filas.filter((k) => !TIPOS_QUE_ENTRAN.has(k.tipo)).reduce((s, k) => s + Number(k.cantidad_movimiento ?? 0), 0)

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <label htmlFor="buscar-historial" className="block text-sm font-semibold text-gray-900">
            ¿De qué producto quiere ver el historial?
          </label>
          {elegido ? (
            <div className="flex items-center gap-3 rounded-lg border-2 border-pillado-green-200 bg-pillado-green-50 p-3">
              <Package className="h-5 w-5 shrink-0 text-pillado-green-700" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-gray-900">{elegido.producto?.nombre}</p>
                <p className="text-xs text-gray-500">
                  {elegido.producto?.codigo} · {elegido.bodega?.nombre} · hoy hay {num(elegido.cantidad)}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => { setElegido(null); setTexto('') }} aria-label="Elegir otro producto">
                <X className="h-4 w-4" /> Otro
              </Button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <Input
                  id="buscar-historial"
                  placeholder="Escriba código o nombre (mínimo 2 letras)"
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  className="min-h-[48px] pl-9"
                />
              </div>
              {opciones.length > 0 && (
                <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200">
                  {opciones.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => setElegido(s)}
                        className="flex min-h-[52px] w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-50"
                      >
                        <Package className="h-4 w-4 shrink-0 text-gray-400" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-gray-900">{s.producto?.nombre}</span>
                          <span className="block text-xs text-gray-400">{s.producto?.codigo} · {s.bodega?.nombre}</span>
                        </span>
                        <span className="text-sm font-semibold tabular-nums text-gray-700">{num(s.cantidad)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {texto.trim().length >= 2 && opciones.length === 0 && (
                <p className="text-sm text-gray-500">No hay productos con stock que coincidan.</p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {elegido && (
        isLoading ? (
          <div className="flex justify-center py-12"><Spinner size="lg" className="text-pillado-green-600" /></div>
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold">Fecha</th>
                    <th className="px-3 py-3 text-left font-semibold">Qué pasó</th>
                    <th className="px-3 py-3 text-right font-semibold">Entra</th>
                    <th className="px-3 py-3 text-right font-semibold">Sale</th>
                    <th className="px-3 py-3 text-right font-semibold">Queda</th>
                    <th className="px-4 py-3 text-right font-semibold">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filas.map((k) => {
                    const entra = TIPOS_QUE_ENTRAN.has(k.tipo)
                    return (
                      <tr key={k.id}>
                        <td className="whitespace-nowrap px-4 py-2 text-xs text-gray-600">{formatDate(k.fecha)}</td>
                        <td className="px-3 py-2">{getMovimientoBadge(k.tipo)}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-pillado-green-700">
                          {entra ? `+${num(k.cantidad_movimiento)}` : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-red-700">
                          {!entra ? `−${num(k.cantidad_movimiento)}` : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-gray-900">{num(k.cantidad_posterior)}</td>
                        <td className="px-4 py-2 text-right tabular-nums text-gray-600">{formatCLP(Math.abs(k.valor_movimiento ?? 0))}</td>
                      </tr>
                    )
                  })}
                  {filas.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-gray-500">
                        Este producto no tiene movimientos registrados en esta bodega.
                      </td>
                    </tr>
                  )}
                </tbody>
                {filas.length > 0 && (
                  <tfoot className="border-t-2 border-gray-200 bg-gray-50 font-bold">
                    <tr>
                      <td colSpan={2} className="px-4 py-3 text-gray-900">Total ({filas.length} movimientos)</td>
                      <td className="px-3 py-3 text-right tabular-nums text-pillado-green-700">+{num(totalEntra)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-red-700">−{num(totalSale)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-900">{num(elegido.cantidad)}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </Card>
        )
      )}
    </div>
  )
}
