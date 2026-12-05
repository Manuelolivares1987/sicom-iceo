'use client'

import { useState, useMemo, useCallback, useEffect } from 'react'
import {
  ScanLine,
  Package,
  CheckCircle2,
  AlertTriangle,
  Plus,
  List,
  ChevronDown,
  Search,
  ArrowLeft,
  ClipboardCheck,
  Clock,
  XCircle,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { EmptyState } from '@/components/ui/empty-state'
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table'
import { formatCLP, formatDate, cn } from '@/lib/utils'
import {
  useBodegas,
  useConteos,
  useConteoDetalle,
  useCrearConteo,
  useCompletarConteo,
  useProductos,
  useProductoByBarcode,
} from '@/hooks/use-inventario'
import { useScanner } from '@/hooks/use-scanner'
import { useQueryClient } from '@tanstack/react-query'
import { WifiOff } from 'lucide-react'
import { useEnLinea } from '@/hooks/use-senal'
import { useMutacionEncolable } from '@/hooks/use-mutacion-encolable'
import { DatosDeHace } from '@/components/offline/datos-de-hace'
import { AbraConSenal, useSinDatosSinSenal } from '@/components/offline/sin-datos-sin-senal'
import { listarBandeja, sincronizarBandeja } from '@/lib/offline/bandeja'
import { opLineaConteo, TIPO_CONTEO_LINEA, type LineaConteoPanel } from '@/lib/offline/bodega-panel-offline'
import { useAuth } from '@/contexts/auth-context'
import { useToast } from '@/contexts/toast-context'
import {
  RevisarDiferenciasConteo,
  type ConteoParaRevisar,
} from '@/components/inventario/revisar-diferencias-conteo'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
type Step = 'list' | 'create' | 'counting' | 'review'

interface ConteoActivo {
  id: string
  bodega_id: string
  bodega_nombre: string
  tipo: string
  fecha_inicio: string
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function getEstadoConteoBadge(estado: string) {
  const map: Record<string, string> = {
    en_proceso: 'bg-amber-100 text-amber-800',
    completado: 'bg-pillado-orange-100 text-pillado-orange-800',
    aprobado: 'bg-pillado-green-100 text-pillado-green-800',
    cancelado: 'bg-gray-200 text-gray-700',
  }
  // [MIG751] Palabras de bodega: qué falta hacer con el conteo.
  const labels: Record<string, string> = {
    en_proceso: 'Contando',
    completado: 'Por aprobar',
    aprobado: 'Stock ajustado',
    cancelado: 'Cancelado',
  }
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold',
        map[estado] || 'bg-gray-100 text-gray-700'
      )}
    >
      {labels[estado] || estado}
    </span>
  )
}

function getTipoBadge(tipo: string) {
  const map: Record<string, string> = {
    ciclico: 'bg-blue-100 text-blue-700',
    general: 'bg-purple-100 text-purple-700',
    selectivo: 'bg-orange-100 text-orange-700',
  }
  const labels: Record<string, string> = {
    ciclico: 'Por sectores',
    general: 'Toda la bodega',
    selectivo: 'Algunos productos',
  }
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold',
        map[tipo] || 'bg-gray-100 text-gray-700'
      )}
    >
      {labels[tipo] || tipo}
    </span>
  )
}

function getDiferenciaColor(diferencia: number) {
  if (diferencia === 0) return 'text-green-600'
  if (diferencia > 0) return 'text-blue-600'
  return 'text-red-600'
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
export default function ConteoPage() {
  const { user } = useAuth()
  const toast = useToast()

  // Step state
  const [step, setStep] = useState<Step>('list')
  const [conteoActivo, setConteoActivo] = useState<ConteoActivo | null>(null)
  const [conteoRevision, setConteoRevision] = useState<ConteoParaRevisar | null>(null)
  const [revisionCancelando, setRevisionCancelando] = useState(false)

  // Create form
  const [bodegaId, setBodegaId] = useState('')
  const [tipo, setTipo] = useState('ciclico')

  // Counting state
  const [scannedCode, setScannedCode] = useState<string | null>(null)
  const [searchProducto, setSearchProducto] = useState('')
  const [selectedProducto, setSelectedProducto] = useState<any>(null)
  const [stockFisico, setStockFisico] = useState('')
  const [showScanner, setShowScanner] = useState(false)

  // Hooks
  const { data: bodegas } = useBodegas()
  const { data: conteos, isLoading: loadingConteos } = useConteos()
  const { data: detalleItems, isLoading: loadingDetalle } = useConteoDetalle(
    conteoActivo?.id
  )
  const { data: productos } = useProductos(
    searchProducto ? { search: searchProducto } : undefined
  )
  const { data: productoScanned } = useProductoByBarcode(scannedCode ?? undefined)

  const crearConteo = useCrearConteo()
  const completar = useCompletarConteo()
  const qc = useQueryClient()
  const enLinea = useEnLinea()
  const sinDatosLista = useSinDatosSinSenal(conteos !== undefined)

  // [Ola 2 offline] Contar sin señal: la cantidad queda en el teléfono y se
  // sube sola (upsert por conteo+producto: repetirla deja la misma línea).
  const registrarLinea = useMutacionEncolable<LineaConteoPanel, unknown>({
    tipo: TIPO_CONTEO_LINEA,
    ejecutar: opLineaConteo.ejecutar,
    resumen: (v) => `Conteo · ${v.producto_nombre}: ${v.stock_fisico}`,
    invalidar: [['conteo-detalle']],
    optimista: (cliente, v) => {
      cliente.setQueryData(['conteo-detalle', v.conteo_id], (prev: unknown) => {
        const filas = ((prev as any[]) ?? []).filter((d) => d.producto_id !== v.producto_id)
        const antes = ((prev as any[]) ?? []).find((d) => d.producto_id === v.producto_id)
        return [...filas, {
          ...(antes ?? {}), id: antes?.id ?? `local-${v.producto_id}`, conteo_id: v.conteo_id, producto_id: v.producto_id,
          stock_fisico: v.stock_fisico, stock_sistema: antes?.stock_sistema ?? null, diferencia_valorizada: antes?.diferencia_valorizada ?? 0,
          _pendiente: true, created_at: antes?.created_at ?? new Date().toISOString(),
          producto: antes?.producto ?? { nombre: v.producto_nombre, codigo: selectedProducto?.codigo ?? null, unidad_medida: selectedProducto?.unidad_medida ?? null },
        }]
      })
    },
  })

  // Sin señal la búsqueda se hace con los productos ya guardados en el equipo.
  const productosLocales = useMemo(() => {
    if (enLinea) return [] as any[]
    const vistos = new Map<string, any>()
    for (const [, data] of qc.getQueriesData<any[]>({ queryKey: ['productos'] })) for (const p of data ?? []) if (p?.id) vistos.set(p.id, p)
    for (const [, data] of qc.getQueriesData<any[]>({ queryKey: ['productos-conteo'] })) for (const p of data ?? []) if (p?.id && !vistos.has(p.id)) vistos.set(p.id, p)
    return Array.from(vistos.values())
    // searchProducto/scannedCode: se vuelve a leer la caché al buscar (puede haber llegado la precarga).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enLinea, qc, searchProducto, scannedCode])

  // Scanner
  const handleScan = useCallback(
    (code: string) => {
      setScannedCode(code)
      setShowScanner(false)
      setSearchProducto('')
    },
    []
  )

  const { startScanning, stopScanning, isScanning, error: scannerError } =
    useScanner(handleScan)

  // When barcode product resolves, auto-select it
  useEffect(() => {
    if (productoScanned && scannedCode) {
      setSelectedProducto(productoScanned)
      setScannedCode(null)
    }
  }, [productoScanned, scannedCode])

  // [Ola 2 offline] Código escaneado sin señal: se busca en lo guardado.
  useEffect(() => {
    if (enLinea || !scannedCode) return
    const c = scannedCode.trim().toLowerCase()
    const p = productosLocales.find((x) => String(x.codigo_barras ?? '').toLowerCase() === c || String(x.codigo ?? '').toLowerCase() === c)
    if (p) setSelectedProducto(p)
    else toast.error('Sin señal: ese código no está guardado en este equipo. Búsquelo por nombre.')
    setScannedCode(null)
  }, [enLinea, scannedCode, productosLocales, toast])

  // Search results filtering
  const searchResults = useMemo(() => {
    if (!searchProducto || searchProducto.length < 2) return []
    if (!enLinea && !productos) {
      const t = searchProducto.toLowerCase()
      return productosLocales
        .filter((p) => String(p.nombre ?? '').toLowerCase().includes(t) || String(p.codigo ?? '').toLowerCase().includes(t))
        .slice(0, 8)
    }
    return (productos ?? []).slice(0, 8)
  }, [productos, searchProducto, enLinea, productosLocales])

  // Counting stats
  const countStats = useMemo(() => {
    if (!detalleItems) return { total: 0, conDiferencia: 0, valorDiferencia: 0 }
    const items = detalleItems as any[]
    const conDiferencia = items.filter(
      (d) => (d.stock_fisico ?? d.cantidad_contada ?? 0) - (d.stock_sistema ?? 0) !== 0
    ).length
    const valorDiferencia = items.reduce(
      (sum, d) => sum + (d.diferencia_valorizada ?? 0),
      0
    )
    return { total: items.length, conDiferencia, valorDiferencia }
  }, [detalleItems])

  // ── Handlers ─────────────────────────────────────────────
  const handleCrearConteo = async () => {
    if (!bodegaId || !user?.id) return
    const bodega = (bodegas as any[])?.find((b: any) => b.id === bodegaId)
    try {
      const result = await crearConteo.mutateAsync({
        bodega_id: bodegaId,
        tipo,
        responsable_id: user.id,
      })
      setConteoActivo({
        id: result.id,
        bodega_id: bodegaId,
        bodega_nombre: bodega?.nombre ?? '',
        tipo,
        fecha_inicio: result.fecha_inicio ?? new Date().toISOString(),
      })
      setStep('counting')
    } catch {
      // error handled by mutation
    }
  }

  const handleRegistrarLinea = async () => {
    if (!conteoActivo || !selectedProducto || !stockFisico) return
    try {
      const r = await registrarLinea.mutateAsync({
        conteo_id: conteoActivo.id,
        producto_id: selectedProducto.id,
        stock_fisico: Number(stockFisico),
        producto_nombre: selectedProducto.nombre ?? selectedProducto.codigo ?? 'producto',
      })
      if (r.estado === 'en-cola') toast.success('Sin señal: la cantidad quedó guardada y se sube sola.')
      setSelectedProducto(null)
      setStockFisico('')
      setSearchProducto('')
    } catch (err) {
      toast.error((err as { message?: string })?.message || 'No se pudo registrar la cantidad.')
    }
  }

  const handleCompletarConteo = async () => {
    if (!conteoActivo) return
    // [Ola 2 offline] Antes de terminar, que suba lo contado sin señal: si no,
    // el conteo se cerraría sin esas cantidades.
    await sincronizarBandeja(true)
    const faltan = (await listarBandeja(TIPO_CONTEO_LINEA))
      .filter((o) => (o.payload as LineaConteoPanel).conteo_id === conteoActivo.id).length
    if (faltan > 0) {
      toast.error(`Hay ${faltan} cantidad${faltan === 1 ? '' : 'es'} contada${faltan === 1 ? '' : 's'} sin subir. Revise «Pendientes» antes de terminar.`)
      return
    }
    try {
      await completar.mutateAsync(conteoActivo.id)
      // [MIG751] Antes acá terminaba todo y el stock nunca se corregía.
      // Ahora sigue el paso que faltaba: revisar diferencias y aprobar.
      setConteoRevision({
        id: conteoActivo.id,
        estado: 'completado',
        bodega_nombre: conteoActivo.bodega_nombre,
        fecha_inicio: conteoActivo.fecha_inicio,
      })
      setRevisionCancelando(false)
      setStep('review')
    } catch (err) {
      toast.error((err as { message?: string })?.message || 'No se pudo terminar el conteo.')
    }
  }

  const abrirConteo = (c: any, cancelar = false) => {
    if (c.estado === 'en_proceso' && !cancelar) {
      setConteoActivo({
        id: c.id,
        bodega_id: c.bodega_id,
        bodega_nombre: c.bodega?.nombre ?? '',
        tipo: c.tipo,
        fecha_inicio: c.fecha_inicio ?? c.created_at,
      })
      setStep('counting')
      return
    }
    setConteoRevision({
      id: c.id,
      estado: c.estado,
      bodega_nombre: c.bodega?.nombre ?? '',
      fecha_inicio: c.fecha_inicio ?? c.created_at,
      motivo_cancelacion: c.motivo_cancelacion,
    })
    setRevisionCancelando(cancelar)
    setStep('review')
  }

  const handleToggleScanner = async () => {
    if (isScanning) {
      await stopScanning()
      setShowScanner(false)
    } else {
      setShowScanner(true)
      // Small delay to ensure the DOM element is rendered
      setTimeout(() => {
        startScanning()
      }, 100)
    }
  }

  const handleSelectSearchProduct = (producto: any) => {
    setSelectedProducto(producto)
    setSearchProducto('')
  }

  const handleVolver = () => {
    setStep('list')
    setConteoActivo(null)
    setConteoRevision(null)
    setRevisionCancelando(false)
    setSelectedProducto(null)
    setStockFisico('')
    setSearchProducto('')
    setScannedCode(null)
  }

  // ── Step: List (previous conteos) ────────────────────────
  if (step === 'list') {
    const lista = (conteos ?? []) as any[]
    const porAprobar = lista.filter((c) => c.estado === 'completado').length
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Conteo de inventario</h1>
            <p className="mt-1 text-sm text-gray-500">
              Cuente lo que hay en la bodega. Al terminar, la jefatura revisa las diferencias
              y con un botón el stock queda igual a lo contado.
            </p>
          </div>
          <Button variant="primary" size="lg" onClick={() => setStep('create')} disabled={!enLinea}
            title={enLinea ? undefined : 'Necesita señal: esta acción no se puede dejar pendiente'}>
            {enLinea ? <Plus className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
            {enLinea ? 'Empezar un conteo' : 'Empezar un conteo (necesita señal)'}
          </Button>
        </div>
        <DatosDeHace queryKey={['conteos', undefined]} />
        {sinDatosLista && <AbraConSenal que="los conteos" />}

        {porAprobar > 0 && (
          <div className="flex items-center gap-3 rounded-xl border-2 border-pillado-orange-200 bg-pillado-orange-50 p-4 text-base text-gray-800">
            <ClipboardCheck className="h-6 w-6 shrink-0 text-pillado-orange-500" />
            <span>
              Hay <strong>{porAprobar}</strong> conteo{porAprobar === 1 ? '' : 's'} terminado
              {porAprobar === 1 ? '' : 's'} esperando que se revisen las diferencias.
            </span>
          </div>
        )}

        {loadingConteos && (
          <div className="flex justify-center py-16">
            <Spinner size="lg" className="text-pillado-green-600" />
          </div>
        )}

        {!loadingConteos && !sinDatosLista && lista.length === 0 && (
          <Card>
            <CardContent>
              <EmptyState
                icon={List}
                title="Todavía no hay conteos"
                description="Empiece un conteo para comparar lo que dice el sistema con lo que hay en la bodega."
                action={{ label: 'Empezar un conteo', onClick: () => setStep('create') }}
              />
            </CardContent>
          </Card>
        )}

        {!loadingConteos && lista.length > 0 && (
          <div className="space-y-3">
            {lista.map((c) => {
              const dias = Math.floor((Date.now() - new Date(c.fecha_inicio ?? c.created_at).getTime()) / 86_400_000)
              const pegado = c.estado === 'en_proceso' && dias >= 7
              return (
                <Card key={c.id} className={cn(c.estado === 'completado' && 'border-2 border-pillado-orange-200')}>
                  <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-base font-semibold text-gray-900">{c.bodega?.nombre ?? '--'}</p>
                        {getEstadoConteoBadge(c.estado)}
                        {getTipoBadge(c.tipo)}
                      </div>
                      <p className="mt-1 text-sm text-gray-500">
                        Empezado el {formatDate(c.fecha_inicio ?? c.created_at)}
                        {c.responsable?.nombre_completo ? ` · ${c.responsable.nombre_completo}` : ''}
                      </p>
                      {pegado && (
                        <p className="mt-1 flex items-center gap-1 text-sm font-medium text-pillado-orange-700">
                          <Clock className="h-4 w-4" />
                          Lleva {dias} días abierto. Termínelo o cancélelo.
                        </p>
                      )}
                      {c.estado === 'cancelado' && c.motivo_cancelacion && (
                        <p className="mt-1 flex items-center gap-1 text-sm text-gray-500">
                          <XCircle className="h-4 w-4" /> {c.motivo_cancelacion}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col gap-2 sm:w-64">
                      {c.estado === 'en_proceso' && (
                        <>
                          <Button size="lg" variant="outline" onClick={() => abrirConteo(c)}>
                            Seguir contando
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => abrirConteo(c, true)}>
                            Cancelar conteo
                          </Button>
                        </>
                      )}
                      {c.estado === 'completado' && (
                        <Button size="lg" variant="secondary" onClick={() => abrirConteo(c)}>
                          <ClipboardCheck className="h-5 w-5" />
                          Revisar diferencias
                        </Button>
                      )}
                      {(c.estado === 'aprobado' || c.estado === 'cancelado') && (
                        <Button size="lg" variant="ghost" onClick={() => abrirConteo(c)}>
                          Ver detalle
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  // ── Step: Create ─────────────────────────────────────────
  if (step === 'create') {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => setStep('list')}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-2xl font-bold text-gray-900">Iniciar Conteo</h1>
        </div>

        <Card>
          <CardContent className="space-y-5 p-6">
            {/* Bodega */}
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">
                Bodega
              </label>
              <div className="relative">
                <select
                  value={bodegaId}
                  onChange={(e) => setBodegaId(e.target.value)}
                  className="min-h-[48px] w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 pr-8 text-sm focus:border-pillado-green-500 focus:outline-none focus:ring-2 focus:ring-pillado-green-500/20"
                >
                  <option value="">Seleccione bodega...</option>
                  {(bodegas ?? []).map((b: any) => (
                    <option key={b.id} value={b.id}>
                      {b.nombre}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              </div>
            </div>

            {/* Tipo */}
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">
                Tipo de Conteo
              </label>
              <div className="relative">
                <select
                  value={tipo}
                  onChange={(e) => setTipo(e.target.value)}
                  className="min-h-[48px] w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 pr-8 text-sm focus:border-pillado-green-500 focus:outline-none focus:ring-2 focus:ring-pillado-green-500/20"
                >
                  <option value="ciclico">Por sectores</option>
                  <option value="general">Toda la bodega</option>
                  <option value="selectivo">Algunos productos</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              </div>
            </div>

            <Button
              variant="primary"
              size="lg"
              className="w-full"
              onClick={handleCrearConteo}
              loading={crearConteo.isPending}
              disabled={!bodegaId}
            >
              <Plus className="h-5 w-5" />
              Iniciar Conteo
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  // ── Step: Counting (main mobile-optimized screen) ────────
  if (step === 'counting' && conteoActivo) {
    return (
      <div className="flex min-h-[calc(100vh-120px)] flex-col space-y-4">
        {/* Header info */}
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={handleVolver}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="flex-1">
            <h1 className="text-lg font-bold text-gray-900">
              Conteo en Proceso
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
              <span className="font-medium text-gray-700">
                {conteoActivo.bodega_nombre}
              </span>
              {getTipoBadge(conteoActivo.tipo)}
              <span>{formatDate(conteoActivo.fecha_inicio)}</span>
              <Badge variant="primary">{countStats.total} items</Badge>
            </div>
          </div>
        </div>

        {/* Scanner section */}
        <Card>
          <CardContent className="space-y-4 p-4">
            {/* Scanner button */}
            <Button
              variant={isScanning ? 'danger' : 'secondary'}
              size="lg"
              className="w-full"
              onClick={handleToggleScanner}
            >
              <ScanLine className="h-5 w-5" />
              {isScanning ? 'Detener Camara' : 'Escanear Producto'}
            </Button>

            {/* Camera preview */}
            {showScanner && (
              <div
                id="scanner-region"
                className="mx-auto aspect-square max-w-[300px] overflow-hidden rounded-lg border-2 border-dashed border-gray-300"
              />
            )}

            {scannerError && (
              <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700">
                <AlertTriangle className="mr-1 inline h-4 w-4" />
                {scannerError}
              </div>
            )}

            {/* Manual search */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <Input
                placeholder="Buscar por codigo o nombre..."
                value={searchProducto}
                onChange={(e) => {
                  setSearchProducto(e.target.value)
                  setSelectedProducto(null)
                }}
                className="min-h-[48px] pl-9"
              />
            </div>

            {/* Search results dropdown */}
            {searchResults.length > 0 && !selectedProducto && (
              <div className="max-h-48 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
                {searchResults.map((p: any) => (
                  <button
                    key={p.id}
                    onClick={() => handleSelectSearchProduct(p)}
                    className="flex w-full items-center gap-3 border-b border-gray-50 px-3 py-2.5 text-left transition-colors hover:bg-gray-50 last:border-0"
                  >
                    <Package className="h-4 w-4 shrink-0 text-gray-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-gray-900">
                        {p.nombre}
                      </p>
                      <p className="font-mono text-xs text-gray-400">
                        {p.codigo}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-gray-400">
                      {p.unidad_medida}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Selected product form */}
            {selectedProducto && (
              <div className="rounded-lg border-2 border-pillado-green-200 bg-pillado-green-50/30 p-4 space-y-3">
                <div>
                  <p className="text-base font-semibold text-gray-900">
                    {selectedProducto.nombre}
                  </p>
                  <p className="font-mono text-xs text-gray-500">
                    {selectedProducto.codigo} - {selectedProducto.unidad_medida}
                  </p>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-500">
                    Stock Fisico
                  </label>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    placeholder="Cantidad contada..."
                    value={stockFisico}
                    onChange={(e) => setStockFisico(e.target.value)}
                    className="min-h-[48px] text-lg font-bold"
                    autoFocus
                  />
                </div>

                <Button
                  variant="primary"
                  size="lg"
                  className="w-full"
                  onClick={handleRegistrarLinea}
                  loading={registrarLinea.isPending}
                  disabled={!stockFisico}
                >
                  <CheckCircle2 className="h-5 w-5" />
                  Registrar
                </Button>

                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    setSelectedProducto(null)
                    setStockFisico('')
                  }}
                >
                  Cancelar
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Counted items list */}
        <Card className="flex-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-gray-700">
              Items Contados ({countStats.total})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loadingDetalle && (
              <div className="flex justify-center py-8">
                <Spinner size="sm" className="text-pillado-green-600" />
              </div>
            )}

            {!loadingDetalle && (!detalleItems || (detalleItems as any[]).length === 0) && (
              <div className="py-8 text-center text-sm text-gray-400">
                Aun no se han contado productos
              </div>
            )}

            {!loadingDetalle && detalleItems && (detalleItems as any[]).length > 0 && (
              <div className="max-h-[320px] overflow-y-auto">
                {(detalleItems as any[]).map((d) => {
                  const fisico = d.stock_fisico ?? d.cantidad_contada ?? 0
                  const sistema = d.stock_sistema ?? 0
                  // Por subir sin señal: el sistema todavía no dijo cuánto había.
                  const diferencia = d._pendiente && d.stock_sistema == null ? 0 : fisico - sistema
                  return (
                    <div
                      key={d.id}
                      className="flex items-center justify-between border-b border-gray-50 px-4 py-2.5 last:border-0"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-gray-900">
                          {d.producto?.nombre ?? '--'}
                        </p>
                        <p className="text-xs text-gray-400">
                          {d._pendiente && d.stock_sistema == null
                            ? <>Físico: {fisico} · <span className="font-semibold text-amber-700">por subir (sin señal)</span></>
                            : <>Sistema: {sistema} | Fisico: {fisico}{d._pendiente && <span className="font-semibold text-amber-700"> · por subir</span>}</>}
                        </p>
                      </div>
                      <div className="ml-3 text-right">
                        <p
                          className={cn(
                            'text-sm font-bold',
                            getDiferenciaColor(diferencia)
                          )}
                        >
                          {diferencia > 0 ? '+' : ''}
                          {diferencia}
                        </p>
                        {d.diferencia_valorizada != null && d.diferencia_valorizada > 0 && (
                          <p className="text-xs text-gray-400">
                            {formatCLP(d.diferencia_valorizada)}
                          </p>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Sticky bottom: Finalizar */}
        <div className="sticky bottom-0 bg-white pb-4 pt-2">
          <Button
            variant="primary"
            size="lg"
            className="w-full text-lg"
            onClick={handleCompletarConteo}
            loading={completar.isPending}
            disabled={countStats.total === 0 || !enLinea}
            title={enLinea ? undefined : 'Necesita señal: lo contado se guarda y se termina con señal'}
          >
            {enLinea ? <CheckCircle2 className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
            {enLinea ? 'Terminé de contar: revisar diferencias' : 'Terminar el conteo necesita señal (lo contado queda guardado)'}
          </Button>
        </div>
      </div>
    )
  }

  // ── Step: Revisar diferencias → aprobar y ajustar (MIG751) ─
  if (step === 'review' && conteoRevision) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={handleVolver} aria-label="Volver a conteos">
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Revisar diferencias</h1>
            <p className="text-sm text-gray-500">
              {conteoRevision.bodega_nombre} · empezado el {formatDate(conteoRevision.fecha_inicio)}
            </p>
          </div>
        </div>
        <RevisarDiferenciasConteo
          key={conteoRevision.id}
          conteo={conteoRevision}
          usuarioId={user?.id ?? ''}
          onTerminado={handleVolver}
          iniciarCancelando={revisionCancelando}
        />
      </div>
    )
  }

  return null
}
