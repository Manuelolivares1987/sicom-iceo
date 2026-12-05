'use client'

// ============================================================================
// «Hoy en cobranza» (MIG763): una lista corta y ordenada de qué hacer hoy.
//   1. A quién llamar: vencido sin promesa, ordenado por monto × días vencido.
//   2. Promesas que vencen hoy (o ayer: Softland carga una vez al día).
//   3. Promesas incumplidas: volver a llamar.
// Cada cliente con tres botones: Registrar gestión, Promesa de pago, Preparar correo.
// ============================================================================

import { AlertTriangle, CalendarClock, Gauge, HandCoins, Mail, MessageSquarePlus, Phone, PhoneCall, Timer, UserX } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { fmtClp, fmtMM } from '@/lib/costos-operacion'
import { ETIQUETA_GESTION, type CobranzaHoy, type PromesaHoy } from '@/lib/services/cobranza'
import type { AccionCobranza } from './cobranza-acciones'

const fecha = (s: string | null | undefined) =>
  s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('es-CL', { day: '2-digit', month: 'short' }) : '—'

const BOTON = 'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-1'

function Acciones({ codAux, cliente, onAccion }: { codAux: string; cliente: string; onAccion: (a: AccionCobranza) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={`Acciones para ${cliente}`}>
      <BotonNecesitaSenal onClick={() => onAccion({ tipo: 'gestion', codAux, cliente })}
                          className={`${BOTON} border-gray-300 text-gray-800 hover:bg-gray-50`} aria-label={`Registrar gestión con ${cliente}`}>
        <MessageSquarePlus className="h-4 w-4" aria-hidden="true" /> Registrar gestión
      </BotonNecesitaSenal>
      <BotonNecesitaSenal onClick={() => onAccion({ tipo: 'promesa', codAux, cliente })}
                          className={`${BOTON} border-pillado-green-600 text-pillado-green-700 hover:bg-pillado-green-50`} aria-label={`Promesa de pago de ${cliente}`}>
        <HandCoins className="h-4 w-4" aria-hidden="true" /> Promesa de pago
      </BotonNecesitaSenal>
      <button type="button" onClick={() => onAccion({ tipo: 'correo', codAux, cliente })}
              className={`${BOTON} border-gray-300 text-gray-800 hover:bg-gray-50`} aria-label={`Preparar correo a ${cliente}`}>
        <Mail className="h-4 w-4" aria-hidden="true" /> Preparar correo
      </button>
    </div>
  )
}

function Kpi({ titulo, valor, detalle, Icono }: { titulo: string; valor: string; detalle?: string; Icono: typeof Gauge }) {
  return (
    <div className="rounded-lg bg-gray-50 p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-gray-600"><Icono className="h-3.5 w-3.5" aria-hidden="true" />{titulo}</p>
      <p className="mt-0.5 text-lg font-bold tabular-nums text-gray-900">{valor}</p>
      {detalle && <p className="text-[11px] text-gray-500">{detalle}</p>}
    </div>
  )
}

function Telefono({ tel }: { tel: string | null | undefined }) {
  if (!tel) return null
  return (
    <a href={`tel:${tel.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">
      <Phone className="h-3.5 w-3.5" aria-hidden="true" />{tel}
    </a>
  )
}

function ListaPromesas({ titulo, Icono, items, vacio, tono, onAccion, onFicha }: {
  titulo: string; Icono: typeof Gauge; items: PromesaHoy[]; vacio: string; tono: 'ambar' | 'rojo'
  onAccion: (a: AccionCobranza) => void; onFicha: (codAux: string, cliente: string) => void
}) {
  const id = `h-${titulo.toLowerCase().normalize('NFD').replace(/[^a-z]+/g, '-')}`
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className={`flex items-center gap-1.5 text-sm font-semibold ${tono === 'rojo' ? 'text-red-800' : 'text-amber-800'}`}>
        <Icono className="h-4 w-4" aria-hidden="true" /> {titulo} ({items.length})
      </h3>
      {items.length === 0 ? <p className="text-sm text-gray-500">{vacio}</p> : (
        <ul className="space-y-2">
          {items.map((p) => (
            <li key={p.id} className={`rounded-lg border p-3 ${tono === 'rojo' ? 'border-red-200 bg-red-50/40' : 'border-amber-200 bg-amber-50/40'}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <button type="button" onClick={() => onFicha(p.cod_aux, p.cliente)} className="text-left font-medium text-gray-900 hover:underline">{p.cliente}</button>
                <span className="text-sm tabular-nums">{fmtClp(p.monto)} · {fecha(p.fecha_comprometida)}</span>
              </div>
              <p className="mt-0.5 text-xs text-gray-600">
                {p.pagado_detectado > 0 ? `Softland ya muestra ${fmtClp(p.pagado_detectado)} pagados` : 'Softland aún no muestra el pago'}
                {p.vencido ? ` · vencido ${fmtMM(p.vencido)}` : ''}
              </p>
              <div className="mt-1"><Telefono tel={p.contactos?.telefono} /></div>
              <div className="mt-2"><Acciones codAux={p.cod_aux} cliente={p.cliente} onAccion={onAccion} /></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function HoyEnCobranza({ data, onAccion, onFicha }: {
  data: CobranzaHoy
  onAccion: (a: AccionCobranza) => void
  onFicha: (codAux: string, cliente: string) => void
}) {
  const r = data.resumen
  const llamar = data.llamar_hoy ?? []
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><PhoneCall className="h-5 w-5 text-pillado-green-700" aria-hidden="true" />Hoy en cobranza</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-2 sm:grid-cols-4">
          <Kpi titulo="DSO (días de venta en la calle)" valor={r.dso != null ? `${r.dso} días` : '—'} detalle="Cartera ÷ ventas de 90 días × 90" Icono={Gauge} />
          <Kpi titulo="Días promedio de pago" valor={r.dias_pago != null ? `${Math.round(r.dias_pago)} días` : '—'} detalle="Emisión → pago, facturas 2026 pagadas" Icono={Timer} />
          <Kpi titulo="Prometido por cobrar" valor={fmtMM(r.promesas_pendientes_monto)} detalle={`${(data.promesas_pendientes?.length ?? 0) + (data.promesas_hoy?.length ?? 0)} promesas abiertas`} Icono={HandCoins} />
          <Kpi titulo="Gestiones de hoy" valor={String(r.gestiones_hoy)} detalle={`${r.clientes_vencidos} clientes con vencido`} Icono={MessageSquarePlus} />
        </div>

        {(data.sin_correo?.length ?? 0) > 0 && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <UserX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {data.sin_correo.length} {data.sin_correo.length === 1 ? 'cliente con deuda no tiene' : 'clientes con deuda no tienen'} correo:{' '}
              {data.sin_correo.map((c, i) => (
                <span key={c.cod_aux}>{i > 0 && ', '}
                  <button type="button" onClick={() => onFicha(c.cod_aux, c.cliente)} className="font-medium underline">{c.cliente}</button>
                </span>
              ))}. Agregue un contacto de pagos en su ficha.
            </span>
          </p>
        )}

        <section aria-labelledby="h-llamar" className="space-y-2">
          <h3 id="h-llamar" className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
            <AlertTriangle className="h-4 w-4 text-red-700" aria-hidden="true" /> A quién llamar hoy ({llamar.length})
          </h3>
          <p className="text-xs text-gray-500">Vencido sin promesa vigente, ordenado por monto × días vencido.</p>
          {llamar.length === 0 ? <p className="text-sm text-gray-500">Nadie con vencido sin promesa. Buen trabajo.</p> : (
            <ol className="space-y-2">
              {llamar.map((c, i) => (
                <li key={c.cod_aux} className="rounded-lg border border-gray-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2">
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-red-100 text-xs font-bold text-red-800" aria-hidden="true">{i + 1}</span>
                        <button type="button" onClick={() => onFicha(c.cod_aux, c.cliente)} className="text-left font-medium text-gray-900 hover:underline">{c.cliente}</button>
                      </p>
                      <p className="mt-0.5 text-xs text-gray-600">
                        {c.n_vencidas} {c.n_vencidas === 1 ? 'factura vencida' : 'facturas vencidas'} · la más antigua {c.max_dias} días
                        {c.contactos?.correos?.length ? '' : ' · sin correo'}
                      </p>
                      <div className="mt-0.5 flex flex-wrap gap-x-3"><Telefono tel={c.contactos?.telefono} /></div>
                      {c.ultima_gestion && (
                        <p className="mt-0.5 text-xs text-gray-500">
                          Última gestión: {ETIQUETA_GESTION[c.ultima_gestion.tipo] ?? c.ultima_gestion.tipo} {fecha(c.ultima_gestion.fecha)} ({c.ultima_gestion.quien}) — {c.ultima_gestion.texto.slice(0, 90)}
                        </p>
                      )}
                    </div>
                    <p className="text-right">
                      <span className="block text-base font-bold tabular-nums text-red-700">{fmtClp(c.vencido)}</span>
                      <span className="block text-xs text-gray-500">vencido de {fmtClp(c.deuda)}</span>
                    </p>
                  </div>
                  <div className="mt-2"><Acciones codAux={c.cod_aux} cliente={c.cliente} onAccion={onAccion} /></div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <ListaPromesas titulo="Promesas que vencen hoy" Icono={CalendarClock} items={data.promesas_hoy ?? []} tono="ambar"
                         vacio="Ninguna promesa vence hoy." onAccion={onAccion} onFicha={onFicha} />
          <ListaPromesas titulo="Promesas incumplidas" Icono={AlertTriangle} items={data.promesas_incumplidas ?? []} tono="rojo"
                         vacio="Ninguna promesa incumplida." onAccion={onAccion} onFicha={onFicha} />
        </div>
      </CardContent>
    </Card>
  )
}
