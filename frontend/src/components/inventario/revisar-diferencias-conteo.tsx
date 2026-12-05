'use client'

// ============================================================================
// Revisar diferencias de un conteo → Aprobar y ajustar el stock (MIG751)
// ----------------------------------------------------------------------------
// Antes «Finalizar conteo» dejaba el conteo terminado y ahí moría: el stock
// del sistema nunca se corregía. Este es el paso que faltaba:
//   1. Tabla con lo que dice el sistema, lo que se contó, la diferencia y
//      cuánta plata es esa diferencia (verde = sobra, rojo = falta) y los
//      totales abajo.
//   2. «Aprobar y ajustar el stock»: solo la jefatura (el backend vuelve a
//      revisar el permiso y firma con quien está conectado).
//   3. «Cancelar conteo» con motivo, para el conteo que quedó pegado.
// ============================================================================

import { useMemo, useState } from 'react'
import { CheckCircle2, AlertTriangle, XCircle, ShieldCheck, Info } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { formatCLP, cn } from '@/lib/utils'
import {
  useConteoDetalle,
  useAprobarConteo,
  useCancelarConteo,
  usePuedeAprobarInventario,
} from '@/hooks/use-inventario'
import { useToast } from '@/contexts/toast-context'
import type { ResultadoAprobacionConteo } from '@/lib/services/inventario'
import { WifiOff } from 'lucide-react'
import { useRequiereSenal } from '@/hooks/use-senal'

type LineaConteo = {
  id: string
  stock_sistema: number | null
  stock_fisico: number | null
  diferencia_valorizada: number | null
  ajuste_aplicado?: boolean | null
  producto?: { codigo?: string | null; nombre?: string | null; unidad_medida?: string | null } | null
}

export interface ConteoParaRevisar {
  id: string
  estado: string
  bodega_nombre: string
  fecha_inicio: string
  motivo_cancelacion?: string | null
}

const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 3 })

function mensajeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : (err as { message?: string })?.message ?? ''
  if (/no autorizado/i.test(msg)) return 'No tiene permiso para esto. Lo hace la jefatura de bodega.'
  if (/stock negativo/i.test(msg)) return 'Un producto quedaría con stock negativo: revise ese producto y vuelva a intentar.'
  return msg || 'No se pudo completar. Intente de nuevo.'
}

export function RevisarDiferenciasConteo({
  conteo,
  usuarioId,
  onTerminado,
  iniciarCancelando = false,
}: {
  conteo: ConteoParaRevisar
  usuarioId: string
  onTerminado: () => void
  /** Abre directo la caja de «¿por qué se cancela?» (botón Cancelar de la lista). */
  iniciarCancelando?: boolean
}) {
  const toast = useToast()
  const { data: detalle, isLoading } = useConteoDetalle(conteo.id)
  const { data: puedeAprobar = false, isLoading: cargandoPermiso } = usePuedeAprobarInventario()
  const aprobar = useAprobarConteo()
  const cancelar = useCancelarConteo()
  // [Ola 2 offline] Ajustar el stock cambia el saldo según lo que hay AHORA en
  // el servidor: no se deja pendiente. Cancelar tampoco.
  const { puede: conSenal } = useRequiereSenal()
  const sinSenalTxt = <><WifiOff className="h-5 w-5" aria-hidden /> (necesita señal)</>

  const [soloDiferencias, setSoloDiferencias] = useState(true)
  const [confirmando, setConfirmando] = useState(false)
  const [cancelando, setCancelando] = useState(iniciarCancelando)
  const [motivo, setMotivo] = useState('')
  const [resultado, setResultado] = useState<ResultadoAprobacionConteo | null>(null)

  const lineas = useMemo(() => {
    return ((detalle ?? []) as LineaConteo[]).map((d) => {
      const sistema = Number(d.stock_sistema ?? 0)
      const contado = Number(d.stock_fisico ?? 0)
      const diferencia = contado - sistema
      const valor = Math.sign(diferencia) * Math.abs(Number(d.diferencia_valorizada ?? 0))
      return { ...d, sistema, contado, diferencia, valor }
    })
  }, [detalle])

  const totales = useMemo(() => {
    let sobra = 0, falta = 0, nSobra = 0, nFalta = 0
    for (const l of lineas) {
      if (l.diferencia > 0) { sobra += l.valor; nSobra++ }
      if (l.diferencia < 0) { falta += -l.valor; nFalta++ }
    }
    return { sobra, falta, nSobra, nFalta, neto: sobra - falta, iguales: lineas.length - nSobra - nFalta }
  }, [lineas])

  const visibles = soloDiferencias ? lineas.filter((l) => l.diferencia !== 0) : lineas
  const editable = conteo.estado === 'completado' || conteo.estado === 'en_proceso'

  const handleAprobar = async () => {
    try {
      const r = await aprobar.mutateAsync({ conteoId: conteo.id, supervisorId: usuarioId })
      setResultado((r ?? null) as ResultadoAprobacionConteo | null)
      setConfirmando(false)
      toast.success('Listo: el stock quedó igual a lo contado.')
    } catch (err) {
      toast.error(mensajeError(err))
    }
  }

  const handleCancelar = async () => {
    if (motivo.trim().length < 5) return
    try {
      await cancelar.mutateAsync({ conteoId: conteo.id, motivo: motivo.trim() })
      toast.success('Conteo cancelado. El stock no se tocó.')
      onTerminado()
    } catch (err) {
      toast.error(mensajeError(err))
    }
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" className="text-pillado-green-600" />
      </div>
    )
  }

  // ── Terminado: se aplicaron los ajustes ─────────────────────────────────
  if (resultado) {
    return (
      <Card className="border-2 border-pillado-green-200">
        <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
          <CheckCircle2 className="h-16 w-16 text-pillado-green-600" />
          <h2 className="text-2xl font-bold text-gray-900">Stock ajustado</h2>
          <p className="text-base text-gray-600">
            Se corrigieron <strong>{resultado.ajustes_generados}</strong> productos
            ({resultado.ajustes_positivos} sobraban, {resultado.ajustes_negativos} faltaban).
            Cada cambio quedó en el historial del producto.
          </p>
          <Button size="lg" className="w-full max-w-sm" onClick={onTerminado}>
            Volver a conteos
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      {/* Resumen en grande */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <ResumenTile titulo="Productos contados" valor={num(lineas.length)} tono="gris" />
        <ResumenTile titulo="Cuadran" valor={num(totales.iguales)} tono="gris" />
        <ResumenTile
          titulo={`Sobran (${totales.nSobra})`}
          valor={`+${formatCLP(totales.sobra)}`}
          tono="verde"
        />
        <ResumenTile
          titulo={`Faltan (${totales.nFalta})`}
          valor={`−${formatCLP(totales.falta)}`}
          tono="rojo"
        />
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
          <h2 className="text-base font-semibold text-gray-900">Diferencias del conteo</h2>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              className="h-5 w-5 accent-pillado-green-600"
              checked={soloDiferencias}
              onChange={(e) => setSoloDiferencias(e.target.checked)}
            />
            Ver solo los que no cuadran
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="tabla-diferencias">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Producto</th>
                <th className="px-3 py-3 text-right font-semibold">Sistema</th>
                <th className="px-3 py-3 text-right font-semibold">Contado</th>
                <th className="px-3 py-3 text-right font-semibold">Diferencia</th>
                <th className="px-4 py-3 text-right font-semibold">Valor $</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visibles.map((l) => (
                <tr
                  key={l.id}
                  className={cn(
                    l.diferencia > 0 && 'bg-pillado-green-50/50',
                    l.diferencia < 0 && 'bg-red-50/60',
                  )}
                >
                  <td className="px-4 py-3">
                    <p className="font-medium text-gray-900">{l.producto?.nombre ?? '--'}</p>
                    <p className="font-mono text-xs text-gray-400">
                      {l.producto?.codigo ?? ''} {l.producto?.unidad_medida ? `· ${l.producto.unidad_medida}` : ''}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-gray-600">{num(l.sistema)}</td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold text-gray-900">{num(l.contado)}</td>
                  <td
                    className={cn(
                      'px-3 py-3 text-right tabular-nums font-bold',
                      l.diferencia > 0 && 'text-pillado-green-700',
                      l.diferencia < 0 && 'text-red-700',
                      l.diferencia === 0 && 'text-gray-400',
                    )}
                  >
                    {l.diferencia > 0 ? '+' : l.diferencia < 0 ? '−' : ''}
                    {num(Math.abs(l.diferencia))}
                  </td>
                  <td
                    className={cn(
                      'px-4 py-3 text-right tabular-nums font-semibold',
                      l.valor > 0 && 'text-pillado-green-700',
                      l.valor < 0 && 'text-red-700',
                      l.valor === 0 && 'text-gray-400',
                    )}
                  >
                    {l.valor > 0 ? '+' : l.valor < 0 ? '−' : ''}
                    {formatCLP(Math.abs(l.valor))}
                  </td>
                </tr>
              ))}
              {visibles.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-gray-500">
                    {lineas.length === 0
                      ? 'Este conteo no tiene productos contados.'
                      : 'Todo cuadra: lo contado es igual a lo del sistema.'}
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="border-t-2 border-gray-200 bg-gray-50 text-sm">
              <tr>
                <td className="px-4 py-2 font-semibold text-gray-700" colSpan={4}>Sobra en total</td>
                <td className="px-4 py-2 text-right font-bold tabular-nums text-pillado-green-700">
                  +{formatCLP(totales.sobra)}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-2 font-semibold text-gray-700" colSpan={4}>Falta en total</td>
                <td className="px-4 py-2 text-right font-bold tabular-nums text-red-700">
                  −{formatCLP(totales.falta)}
                </td>
              </tr>
              <tr className="border-t border-gray-200">
                <td className="px-4 py-3 text-base font-bold text-gray-900" colSpan={4}>Resultado neto</td>
                <td
                  data-testid="total-neto"
                  className={cn(
                    'px-4 py-3 text-right text-base font-extrabold tabular-nums',
                    totales.neto > 0 && 'text-pillado-green-700',
                    totales.neto < 0 && 'text-red-700',
                    totales.neto === 0 && 'text-gray-700',
                  )}
                >
                  {totales.neto > 0 ? '+' : totales.neto < 0 ? '−' : ''}
                  {formatCLP(Math.abs(totales.neto))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* Acción principal */}
      {conteo.estado === 'completado' && !cancelando && (
        <Card className="border-2 border-pillado-green-200">
          <CardContent className="space-y-3 p-4">
            {cargandoPermiso ? (
              <div className="flex justify-center py-2"><Spinner size="sm" /></div>
            ) : puedeAprobar ? (
              confirmando ? (
                <div className="space-y-3">
                  <p className="flex items-start gap-2 text-base text-gray-800">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-pillado-orange-500" />
                    <span>
                      Se cambiará el stock de <strong>{totales.nSobra + totales.nFalta}</strong> productos
                      para que quede igual a lo contado. Esto no se puede deshacer desde la pantalla.
                    </span>
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Button size="lg" className="flex-1" onClick={handleAprobar} loading={aprobar.isPending} disabled={!conSenal}>
                      <ShieldCheck className="h-5 w-5" />
                      Sí, ajustar el stock{!conSenal && sinSenalTxt}
                    </Button>
                    <Button size="lg" variant="ghost" className="flex-1" onClick={() => setConfirmando(false)}>
                      Volver
                    </Button>
                  </div>
                </div>
              ) : (
                <Button size="lg" className="w-full text-lg" onClick={() => setConfirmando(true)} disabled={!conSenal}
                  title={conSenal ? undefined : 'Necesita señal: esta acción no se puede dejar pendiente'}>
                  <ShieldCheck className="h-5 w-5" />
                  Aprobar y ajustar el stock{!conSenal && sinSenalTxt}
                </Button>
              )
            ) : (
              <p className="flex items-start gap-2 text-base text-gray-700">
                <Info className="mt-0.5 h-5 w-5 shrink-0 text-pillado-green-600" />
                <span>
                  El conteo está listo. <strong>Avísele a su jefe</strong>: él revisa esta tabla y
                  aprueba el ajuste del stock.
                </span>
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {conteo.estado === 'aprobado' && (
        <p className="flex items-center gap-2 rounded-lg bg-pillado-green-50 p-3 text-sm text-pillado-green-800">
          <CheckCircle2 className="h-5 w-5" /> Este conteo ya fue aprobado y el stock se ajustó.
        </p>
      )}
      {conteo.estado === 'cancelado' && (
        <p className="flex items-center gap-2 rounded-lg bg-gray-100 p-3 text-sm text-gray-700">
          <XCircle className="h-5 w-5" /> Conteo cancelado{conteo.motivo_cancelacion ? `: ${conteo.motivo_cancelacion}` : ''}.
          El stock no se tocó.
        </p>
      )}

      {/* Cancelar (secundario) */}
      {editable && (
        cancelando ? (
          <Card>
            <CardContent className="space-y-3 p-4">
              <label htmlFor="motivo-cancelar" className="block text-base font-semibold text-gray-900">
                ¿Por qué se cancela este conteo?
              </label>
              <textarea
                id="motivo-cancelar"
                rows={3}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Ej.: quedó abierto y nunca se terminó"
                className="w-full rounded-lg border border-gray-300 p-3 text-base focus:border-pillado-green-500 focus:outline-none focus:ring-2 focus:ring-pillado-green-500/20"
              />
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  size="lg"
                  variant="danger"
                  className="flex-1"
                  disabled={motivo.trim().length < 5 || !conSenal}
                  loading={cancelar.isPending}
                  onClick={handleCancelar}
                >
                  Cancelar conteo{!conSenal && sinSenalTxt}
                </Button>
                <Button size="lg" variant="ghost" className="flex-1" onClick={() => setCancelando(false)}>
                  Volver
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <button
            type="button"
            onClick={() => { setCancelando(true); setConfirmando(false) }}
            className="min-h-[44px] w-full text-sm font-medium text-gray-500 underline hover:text-red-700"
          >
            Este conteo no sirve: cancelarlo
          </button>
        )
      )}
    </div>
  )
}

function ResumenTile({ titulo, valor, tono }: { titulo: string; valor: string; tono: 'gris' | 'verde' | 'rojo' }) {
  return (
    <div
      className={cn(
        'rounded-xl border p-4',
        tono === 'gris' && 'border-gray-200 bg-white',
        tono === 'verde' && 'border-pillado-green-200 bg-pillado-green-50',
        tono === 'rojo' && 'border-red-200 bg-red-50',
      )}
    >
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{titulo}</p>
      <p
        className={cn(
          'mt-1 text-2xl font-bold tabular-nums',
          tono === 'gris' && 'text-gray-900',
          tono === 'verde' && 'text-pillado-green-700',
          tono === 'rojo' && 'text-red-700',
        )}
      >
        {valor}
      </p>
    </div>
  )
}
