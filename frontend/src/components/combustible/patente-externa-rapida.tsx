'use client'

/**
 * «+ Patente nueva» dentro del formulario de carga (05-12-2026).
 *
 * Manuel: «la pantalla del bodeguero es súper enredada, por ejemplo cómo
 * agrego una patente de MYG de forma rápida». Antes había que salir del
 * formulario, encontrar «Vehículos externos» (marcada «Admin», escondida en
 * Combustible), darla de alta y volver a empezar la carga. El bodeguero SÍ
 * tenía permiso (RLS de MIG62); lo que faltaba era el botón donde se necesita.
 *
 * Ahora: patente + empresa (MYG / Lisset / otra) y queda elegida en la carga.
 */

import { useState } from 'react'
import { Loader2, Plus, X } from 'lucide-react'
import { crearVehiculoExterno, getVehiculosExternosAutorizados, type VehiculoExternoAutorizado } from '@/lib/services/combustible'
import { cn } from '@/lib/utils'

/** «hrwl 50», «HRWL50», «hr.wl-50» → «HRWL-50». Patentes viejas «AB1234» → «AB-1234». */
export function normalizarPatente(txt: string): string {
  const s = txt.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const nueva = s.match(/^([A-Z]{4})(\d{2})$/)
  if (nueva) return `${nueva[1]}-${nueva[2]}`
  const vieja = s.match(/^([A-Z]{2})(\d{4})$/)
  if (vieja) return `${vieja[1]}-${vieja[2]}`
  return s
}

const PATENTE_OK = /^([A-Z]{4}-\d{2}|[A-Z]{2}-\d{4})$/

export function PatenteExternaRapida({ externos, onCreada }: {
  externos: VehiculoExternoAutorizado[]
  onCreada: (todos: VehiculoExternoAutorizado[], nueva: VehiculoExternoAutorizado) => void
}) {
  const [abierto, setAbierto] = useState(false)
  const [patente, setPatente] = useState('')
  const [empresa, setEmpresa] = useState('')
  const [otra, setOtra] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const empresas = Array.from(new Set(externos.map((v) => v.empresa))).sort()
  const pat = normalizarPatente(patente)
  const emp = empresa === '__otra' ? otra.trim() : empresa
  const yaEsta = externos.find((v) => v.patente === pat)

  const guardar = async () => {
    setErr(null)
    if (!PATENTE_OK.test(pat)) { setErr('Escriba la patente completa, por ejemplo HRWL-50.'); return }
    if (yaEsta) { setErr(`La ${pat} ya está en la lista (${yaEsta.empresa}). Elíjala arriba.`); return }
    if (emp.length < 2) { setErr('Elija la empresa dueña del camión.'); return }
    setBusy(true)
    try {
      await crearVehiculoExterno({ patente: pat, empresa: emp, notas: 'Alta rápida desde la carga de combustible' })
      const todos = await getVehiculosExternosAutorizados()
      const nueva = todos.find((v) => v.patente === pat)
      if (!nueva) throw new Error('Se guardó, pero no aparece en la lista. Recargue la página.')
      onCreada(todos, nueva)
      setAbierto(false); setPatente(''); setEmpresa(''); setOtra('')
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      setErr(/duplicate|uq_vehiculo_externo_patente/i.test(m)
        ? `La ${pat} ya existe pero está dada de baja. Pida a un administrador que la reactive en «Vehículos externos».`
        : /row-level|permission|42501/i.test(m)
          ? 'Su usuario no puede agregar patentes. Pídalo al jefe de bodega o a un administrador.'
          : m)
    } finally { setBusy(false) }
  }

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)}
        className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border-2 border-dashed border-pillado-green-400 px-3 text-sm font-semibold text-pillado-green-700 hover:bg-pillado-green-50">
        <Plus className="h-4 w-4" /> ¿No está? Agregar patente nueva
      </button>
    )
  }

  return (
    <div className="mt-2 space-y-3 rounded-xl border-2 border-pillado-green-300 bg-pillado-green-50/60 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-pillado-ink">Patente nueva de camión externo</span>
        <button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 hover:bg-white"><X className="h-4 w-4" /></button>
      </div>
      <label className="block text-sm text-gray-700">Patente
        <input value={patente} onChange={(e) => setPatente(e.target.value)} placeholder="HRWL-50" autoFocus
          autoCapitalize="characters" autoComplete="off"
          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-lg font-semibold uppercase tracking-wider" />
        {patente && <span className="mt-1 block text-xs text-gray-600">Se guarda como <strong>{pat}</strong></span>}
      </label>
      <div className="space-y-1">
        <span className="text-sm text-gray-700">Empresa</span>
        <div className="flex flex-wrap gap-2">
          {[...empresas, '__otra'].map((e) => (
            <button key={e} type="button" onClick={() => setEmpresa(e)}
              className={cn('min-h-[44px] rounded-xl border-2 px-3 text-sm font-semibold',
                empresa === e ? 'border-pillado-green-500 bg-pillado-green-solid text-white' : 'border-gray-300 bg-white text-pillado-ink')}>
              {e === '__otra' ? 'Otra empresa' : e}
            </button>
          ))}
        </div>
        {empresa === '__otra' && (
          <input value={otra} onChange={(e) => setOtra(e.target.value)} placeholder="Nombre de la empresa"
            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm" />
        )}
      </div>
      {err && <p className="text-sm text-red-700">{err}</p>}
      <button type="button" onClick={guardar} disabled={busy}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-pillado-green-solid text-base font-semibold text-white hover:bg-pillado-green-solid-hover disabled:opacity-50">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Agregar y usar en esta carga
      </button>
    </div>
  )
}
