'use client'

// Piezas del estado de pago que comparten la pantalla interna y el link del
// cliente (MIG764): el estado en palabras y las líneas agrupadas por patente,
// cada una con los días contados (trazabilidad).

import { CalendarDays, Truck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ETIQUETA_CONCEPTO, textoDias } from '@/lib/finanzas/calculo-estado-pago'
import { fmtPesos, type EstadoEP } from '@/lib/services/estado-pago'

export const ESTADO_EP: Record<EstadoEP, { etiqueta: string; clase: string; ayuda: string }> = {
  borrador: { etiqueta: 'Borrador', clase: 'bg-gray-100 text-gray-800 ring-gray-400/40', ayuda: 'Generado; revíselo y envíelo al cliente' },
  enviado: { etiqueta: 'Enviado', clase: 'bg-blue-50 text-blue-800 ring-blue-600/30', ayuda: 'El cliente tiene el link; esperando su respuesta' },
  observado: { etiqueta: 'Observado', clase: 'bg-amber-50 text-amber-900 ring-amber-600/40', ayuda: 'El cliente pidió corregir algo' },
  aprobado: { etiqueta: 'Aprobado', clase: 'bg-green-50 text-green-800 ring-green-600/30', ayuda: 'Listo para el archivo de Softland' },
  facturado: { etiqueta: 'Facturado', clase: 'bg-pillado-green-100 text-pillado-green-800 ring-pillado-green-600/30', ayuda: 'Ya tiene factura en Softland' },
  anulado: { etiqueta: 'Anulado', clase: 'bg-gray-100 text-gray-500 ring-gray-300', ayuda: 'Sin efecto' },
}

export function EstadoEPBadge({ estado }: { estado: EstadoEP }) {
  const e = ESTADO_EP[estado]
  return (
    <span title={e.ayuda} className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', e.clase)}>
      {e.etiqueta}
    </span>
  )
}

export type LineaVista = {
  id?: string
  patente: string | null
  concepto: string
  glosa: string
  cantidad: number
  unidad: string
  precio_unitario: number
  monto: number
  motivo?: string | null
  automatica?: boolean
  dias_codigo?: Record<string, number> | null
  fechas_indisponibles?: string[] | null
  desde?: string | null
  hasta?: string | null
}

const fechaCorta = (s: string) => `${s.slice(8, 10)}-${s.slice(5, 7)}`
const num = (n: number) => Number(n).toLocaleString('es-CL', { maximumFractionDigits: 2 })

/** Líneas agrupadas por patente, con subtotal y los días contados. */
export function LineasPorPatente({ lineas, accion }: {
  lineas: LineaVista[]
  /** Botón por línea (p. ej. quitar un ajuste). */
  accion?: (l: LineaVista) => React.ReactNode
}) {
  const grupos = new Map<string, LineaVista[]>()
  for (const l of lineas) {
    const k = l.patente ?? 'Otros cargos'
    grupos.set(k, [...(grupos.get(k) ?? []), l])
  }
  return (
    <div className="space-y-3">
      {Array.from(grupos.entries()).map(([patente, ls]) => {
        const sub = ls.reduce((a, l) => a + Number(l.monto), 0)
        const dias = ls.find((l) => l.concepto === 'arriendo' && l.dias_codigo)?.dias_codigo
        return (
          <section key={patente} aria-label={`Patente ${patente}`} className="rounded-lg border border-gray-200 bg-white">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-3 py-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-sm font-bold text-gray-900">
                <Truck className="h-4 w-4 text-gray-500" aria-hidden="true" /> {patente}
              </span>
              <span className="text-sm font-semibold tabular-nums text-gray-900">{fmtPesos(sub)}</span>
            </header>
            {dias && Object.keys(dias).length > 0 && (
              <p className="flex items-center gap-1.5 px-3 pt-2 text-xs text-gray-600">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Días del mes: {textoDias(dias)}
              </p>
            )}
            <ul className="divide-y divide-gray-100">
              {ls.map((l, i) => (
                <li key={l.id ?? i} className="flex items-start justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm text-gray-900">
                      <span className="font-medium">{ETIQUETA_CONCEPTO[l.concepto] ?? l.concepto}</span>
                      {l.concepto !== 'ajuste' && <span className="text-gray-600"> · {l.glosa}</span>}
                      {l.concepto === 'ajuste' && <span className="text-gray-600"> · {l.glosa}: {l.motivo}</span>}
                    </p>
                    <p className="text-xs tabular-nums text-gray-500">
                      {num(l.cantidad)} {l.unidad} × {fmtPesos(l.precio_unitario)}
                      {l.concepto === 'indisponibilidad' && l.fechas_indisponibles?.length
                        ? ` · ${l.fechas_indisponibles.map(fechaCorta).join(', ')}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={cn('text-sm tabular-nums', Number(l.monto) < 0 ? 'font-semibold text-red-700' : 'text-gray-900')}>
                      {fmtPesos(l.monto)}
                    </span>
                    {accion?.(l)}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

export function Totales({ neto, iva, total, valorUf }: { neto: number; iva: number; total: number; valorUf?: number | null }) {
  return (
    <dl className="grid grid-cols-3 gap-2 rounded-lg bg-gray-50 p-3 text-center">
      <div><dt className="text-xs text-gray-600">Neto</dt><dd className="text-sm font-semibold tabular-nums text-gray-900">{fmtPesos(neto)}</dd></div>
      <div><dt className="text-xs text-gray-600">IVA 19 %</dt><dd className="text-sm font-semibold tabular-nums text-gray-900">{fmtPesos(iva)}</dd></div>
      <div><dt className="text-xs text-gray-600">Total</dt><dd className="text-base font-bold tabular-nums text-gray-900">{fmtPesos(total)}</dd></div>
      {valorUf ? <p className="col-span-3 text-xs text-gray-500">Tarifas en UF convertidas a {fmtPesos(valorUf)} por UF.</p> : null}
    </dl>
  )
}
