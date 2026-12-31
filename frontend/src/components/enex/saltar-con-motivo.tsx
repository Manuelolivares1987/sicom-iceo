'use client'

// Tras un cambio de tarea: saltar el Inicio Seguro con motivo, sin visto bueno.
import { useState } from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'
import { useToast } from '@/contexts/toast-context'
import { MIN_MOTIVO_SALTO, motivoSaltoValido } from '@/lib/inicio-seguro/cambio-tarea'

export function SaltarConMotivo({ onSaltar }: { onSaltar: (motivo: string) => Promise<void> }) {
  const toast = useToast()
  const [motivo, setMotivo] = useState('')
  const [intentado, setIntentado] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const falta = !motivoSaltoValido(motivo)

  async function saltar() {
    if (falta) { setIntentado(true); toast.error(`Escribe el motivo (al menos ${MIN_MOTIVO_SALTO} letras)`); return }
    setGuardando(true)
    try { await onSaltar(motivo.trim()) }
    catch (e) { toast.error(`No se pudo guardar el motivo: ${(e as Error).message}`); setGuardando(false) }
  }

  return (
    <section className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3" data-testid="saltar-con-motivo">
      <h2 className="text-sm font-bold text-amber-900">Cambio de tarea: puedes ir directo a la pauta</h2>
      <p className="mt-1 text-xs text-amber-900">Escribe el motivo. No hay que esperar el visto bueno; queda registrado con tu nombre y la hora.</p>
      <label htmlFor="motivo-salto" className="mt-2 block text-xs font-semibold text-amber-900">¿Por qué no se hace el inicio seguro?</label>
      <textarea id="motivo-salto" value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2}
                aria-required="true" aria-invalid={intentado && falta} aria-describedby={intentado && falta ? 'motivo-salto-error' : undefined}
                placeholder="Ej. ESM pidió calibrar otro camión y hoy no hay bloqueo…"
                className={`mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm ${intentado && falta ? 'border-2 border-red-600' : 'border-amber-300'}`} />
      {intentado && falta && <p id="motivo-salto-error" className="mt-1 text-xs font-semibold text-red-700">Falta el motivo (al menos {MIN_MOTIVO_SALTO} letras).</p>}
      <button type="button" onClick={saltar} disabled={guardando}
              className="mt-2 flex min-h-12 w-full items-center justify-center gap-1 rounded-lg bg-amber-700 px-3 text-sm font-bold text-white disabled:opacity-50">
        {guardando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <>Saltar e ir a la pauta <ChevronRight className="h-4 w-4" aria-hidden="true" /></>}
      </button>
    </section>
  )
}
