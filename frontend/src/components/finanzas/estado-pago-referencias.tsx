'use client'

// [MIG768] Dentro del detalle del estado de pago:
//  · Referencias del cliente (OC / HES / contrato): lo que exige su regla, lo
//    que falta (sin eso NO sale el archivo para Softland) y agregar o quitar.
//  · UF usada: la oficial del día que fija el contrato (carga automática) o
//    una a mano con motivo.

import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Coins, Trash2 } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { useConfirm } from '@/contexts/confirm-context'
import { useToast } from '@/contexts/toast-context'
import { codigoTipo, NOMBRE_REGLA_UF, normPatente, REGLA_VACIA, type Referencia, type TipoReferencia } from '@/lib/finanzas/referencias-cliente'
import { cambiarUfEP, fmtPesos, guardarReferenciaEP, quitarReferenciaEP, type DetalleEP } from '@/lib/services/estado-pago'

const fecha = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '—')
const fmtUf = (n: number | null | undefined) => (n == null ? '—' : `$${Number(n).toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

export function ReferenciasEP({ d: d0, onCambio }: { d: DetalleEP; onCambio: () => Promise<void> }) {
  const toast = useToast()
  const confirmar = useConfirm()
  const [form, setForm] = useState<Referencia | null>(null)
  const [ocupado, setOcupado] = useState(false)
  // Tolerante a un detalle sin los campos de MIG768 (versión anterior de la base).
  const d = { ...d0, referencias: d0.referencias ?? [], referencias_faltan: d0.referencias_faltan ?? [] }
  const r = d0.regla_referencia ?? REGLA_VACIA
  const exige = [r.oc && 'OC', r.hes && 'HES', r.contrato && 'contrato', r.posicion && 'posición'].filter(Boolean) as string[]
  const editable = d.puede_gestionar && d.estado !== 'facturado' && d.estado !== 'anulado'
  const patentes = Array.from(new Set(d.lineas.map((l) => l.patente).filter((p): p is string => !!p)))
  const sinRegla = !r.configurada && d.referencias.length === 0

  async function guardar() {
    if (!form) return
    setOcupado(true)
    try {
      const x = await guardarReferenciaEP(d.id, form)
      toast.success(x.faltan.length ? `Guardada. Aún falta: ${x.faltan.join('; ')}` : 'Referencia guardada')
      setForm(null)
      await onCambio()
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }

  return (
    <section aria-label="Referencias del cliente" className="space-y-2 rounded-lg border border-gray-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-900">Referencias del cliente (HES / OC)</h3>
        <span className="text-xs text-gray-600">
          {exige.length ? `El cliente exige: ${exige.join(', ')}${r.factura_por_hes ? ' · una factura por HES' : ''}` : 'El cliente no exige referencias'}
        </span>
      </div>
      {sinRegla && <p className="text-xs text-gray-600">Comercial puede cargar la regla del cliente en Comercial → Tarifas de arriendo.</p>}

      {d.referencias_faltan.length > 0 ? (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-2 text-sm text-red-900">
          <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-4 w-4" aria-hidden="true" /> No sale en el archivo para Softland</p>
          <ul className="mt-0.5 list-disc pl-5">{d.referencias_faltan.map((f) => <li key={f}>{f}</li>)}</ul>
        </div>
      ) : exige.length > 0 ? (
        <p className="flex items-center gap-1.5 text-sm text-green-800"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Referencias completas</p>
      ) : null}

      {d.referencias.length > 0 && (
        <ul className="divide-y divide-gray-100 text-sm">
          {d.referencias.map((x) => (
            <li key={x.id ?? `${x.tipo}-${x.numero}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <span>
                <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs">{codigoTipo(r, x.tipo)}</span>{' '}
                {x.tipo === 'CONTRATO' ? 'Contrato' : x.tipo} <b>{x.numero}</b> · {fecha(x.fecha)}
                {x.posicion ? ` · pos. ${x.posicion}` : ''}{x.patentes?.length ? ` · ${x.patentes.join(', ')}` : ''}
                <span className="block text-xs text-gray-500">{x.origen === 'cliente' ? 'La escribió el cliente' : 'Agregada en SICOM'}{x.ingresado_nombre ? ` · ${x.ingresado_nombre}` : ''}</span>
              </span>
              {editable && x.id && (
                <BotonNecesitaSenal aria-label={`Quitar ${x.tipo} ${x.numero}`} disabled={ocupado}
                  className="rounded p-1 text-gray-500 hover:bg-red-50 hover:text-red-700"
                  onClick={async () => {
                    if (!(await confirmar({ titulo: `¿Quitar ${x.tipo} ${x.numero}?`, mensaje: 'Queda en el historial.', peligro: true, confirmar: 'Sí, quitar' }))) return
                    setOcupado(true)
                    try { await quitarReferenciaEP(x.id!); toast.success('Referencia quitada'); await onCambio() }
                    catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
                  }}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </BotonNecesitaSenal>
              )}
            </li>
          ))}
        </ul>
      )}

      {editable && !form && (
        <BotonNecesitaSenal className={buttonVariants({ size: 'sm', variant: 'outline' })}
          onClick={() => setForm({ tipo: r.hes ? 'HES' : 'OC', numero: '', fecha: new Date().toISOString().slice(0, 10), posicion: '', patentes: [] })}>
          Agregar HES / OC
        </BotonNecesitaSenal>
      )}
      {form && (
        <fieldset className="space-y-2 rounded-md border border-gray-300 p-2">
          <legend className="px-1 text-xs font-semibold text-gray-900">Nueva referencia</legend>
          <div className="grid gap-2 sm:grid-cols-4">
            <Select label="Tipo" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoReferencia })}
                    options={[{ value: 'HES', label: 'HES' }, { value: 'OC', label: 'OC' }, { value: 'CONTRATO', label: 'Contrato' }]} />
            <Input label="Número" value={form.numero} onChange={(e) => setForm({ ...form, numero: e.target.value })} />
            <Input label="Fecha" type="date" value={form.fecha ?? ''} onChange={(e) => setForm({ ...form, fecha: e.target.value || null })} />
            <Input label="Posición (opcional)" value={form.posicion ?? ''} onChange={(e) => setForm({ ...form, posicion: e.target.value })} />
          </div>
          {form.tipo === 'HES' && r.factura_por_hes && patentes.length > 1 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Patentes que cubre la HES">
              {patentes.map((p) => (
                <label key={p} className="flex min-h-[44px] items-center gap-1.5 rounded border border-gray-300 px-2 text-sm">
                  <input type="checkbox" className="h-5 w-5 accent-pillado-green-600"
                         checked={(form.patentes ?? []).map(normPatente).includes(normPatente(p))}
                         onChange={(e) => setForm({ ...form, patentes: e.target.checked ? [...(form.patentes ?? []), p]
                           : (form.patentes ?? []).filter((x) => normPatente(x) !== normPatente(p)) })} />
                  <span className="font-mono">{p}</span>
                </label>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <BotonNecesitaSenal className={buttonVariants({ size: 'sm' })} disabled={ocupado || !form.numero.trim()} onClick={() => void guardar()}>Guardar</BotonNecesitaSenal>
            <Button size="sm" variant="ghost" onClick={() => setForm(null)}>Cancelar</Button>
          </div>
        </fieldset>
      )}
    </section>
  )
}

export function UfEP({ d, onCambio }: { d: DetalleEP; onCambio: () => Promise<void> }) {
  const toast = useToast()
  const [abierto, setAbierto] = useState(false)
  const [valor, setValor] = useState('')
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const usaUf = d.lineas.some((l) => l.origen?.moneda === 'UF') || d.valor_uf != null
  if (!usaUf) return null
  const editable = d.puede_gestionar && (d.estado === 'borrador' || d.estado === 'observado')
  const oficial = d.uf_oficial

  async function cambiar(v: number | null) {
    if (motivo.trim().length < 5) { toast.error('Escriba el motivo (queda en el historial)'); return }
    setOcupado(true)
    try {
      await cambiarUfEP(d.id, v, motivo.trim())
      toast.success(v == null ? 'Vuelve a la UF oficial; recalculado' : 'UF cambiada; recalculado')
      setAbierto(false); setValor(''); setMotivo('')
      await onCambio()
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }

  return (
    <section aria-label="Valor de la UF" className="space-y-2 rounded-lg border border-gray-200 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-gray-900">
          <Coins className="h-4 w-4 text-gray-500" aria-hidden="true" />
          UF {fmtUf(d.valor_uf)} del {fecha(d.valor_uf_fecha)} ·{' '}
          {d.valor_uf_fuente === 'manual'
            ? <b className="text-amber-900">a mano: {d.valor_uf_motivo}</b>
            : <span className="text-gray-600">oficial, carga automática ({NOMBRE_REGLA_UF[d.regla_uf] ?? NOMBRE_REGLA_UF.ultimo_dia})</span>}
        </p>
        {editable && !abierto && <Button size="sm" variant="ghost" onClick={() => setAbierto(true)}>Cambiar UF</Button>}
      </div>
      {abierto && (
        <div className="space-y-2">
          <p className="text-xs text-gray-600">
            Oficial del {fecha(oficial?.fecha)}: {oficial?.valor != null ? fmtUf(oficial.valor) : 'aún no cargada'}. Úsela salvo que el contrato diga otra cosa.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label="Valor UF a usar ($)" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="Ej.: 39876,54" />
            <Input label="Motivo del cambio" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: el contrato fija la UF del día de la OC" />
          </div>
          <div className="flex flex-wrap gap-2">
            <BotonNecesitaSenal className={buttonVariants({ size: 'sm' })} disabled={ocupado}
              onClick={() => {
                const v = Number(valor.replace(/\./g, '').replace(',', '.'))
                if (!(v > 1000)) { toast.error('Escriba el valor de la UF'); return }
                void cambiar(v)
              }}>Usar este valor</BotonNecesitaSenal>
            {d.valor_uf_fuente === 'manual' && oficial?.valor != null && (
              <BotonNecesitaSenal className={buttonVariants({ size: 'sm', variant: 'outline' })} disabled={ocupado} onClick={() => void cambiar(null)}>
                Volver a la oficial ({fmtUf(oficial.valor)})
              </BotonNecesitaSenal>
            )}
            <Button size="sm" variant="ghost" onClick={() => setAbierto(false)}>Cancelar</Button>
          </div>
          <p className="text-xs text-gray-500">Se recalcula el estado de pago (vuelve a borrador si ya tenía link).</p>
        </div>
      )}
      {d.valor_uf != null && <p className="text-xs text-gray-500">Las tarifas en UF del mes se convirtieron a {fmtPesos(d.valor_uf)} por UF.</p>}
    </section>
  )
}
