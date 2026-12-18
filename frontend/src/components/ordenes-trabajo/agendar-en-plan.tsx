'use client'

// [18-12-2026] Ponerle fecha a la OT no la mete al plan semanal. El jefe no
// encontraba cómo programar el RSCY-86 y el mecánico no podía trabajar: ahora se
// agenda desde la misma OT, con día y mecánicos.

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { MAX_MECANICOS } from '@/lib/taller-grupos'
import { todayISO } from '@/lib/utils'
import { agendarOtEnPlan, getTallerTecnicos } from '@/lib/services/taller-plan-semanal'

export function AgendarEnPlan({ otId, tecnicoId }: { otId: string; tecnicoId?: string | null }) {
  const qc = useQueryClient()
  const [abierto, setAbierto] = useState(false)
  const [fecha, setFecha] = useState(todayISO())
  const [sel, setSel] = useState<string[]>(tecnicoId ? [tecnicoId] : [])
  const { data: tecnicos = [] } = useQuery({
    queryKey: ['taller-tecnicos-activos'], queryFn: () => getTallerTecnicos(),
    staleTime: 300_000, enabled: abierto,
  })
  const agendar = useMutation({
    mutationFn: () => agendarOtEnPlan({ otId, fecha, tecnicoIds: sel }),
    // Aunque falle a medio camino, se vuelve a leer lo que quedó en el plan.
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['ot-jornadas', otId] }),
      qc.invalidateQueries({ queryKey: ['nc-ot-por-agendar'] }),
      qc.invalidateQueries({ queryKey: ['taller-ot-arrastre'] }),
    ]),
  })
  const alternar = (id: string) => setSel((p) =>
    p.includes(id) ? p.filter((x) => x !== id) : p.length < MAX_MECANICOS ? [...p, id] : p)

  return (
    <div data-testid="agendar-en-plan" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-amber-900">Esta OT no está en el plan semanal.</span>
        {!abierto && <Button size="sm" onClick={() => setAbierto(true)}>Agendar en el plan</Button>}
      </div>
      {abierto && (
        <div className="mt-2 space-y-2">
          <label className="block text-xs font-semibold text-gray-700">
            Día
            <input type="date" aria-label="Día" value={fecha} min={todayISO()} onChange={(e) => setFecha(e.target.value)}
                   className="mt-1 block rounded border border-gray-300 bg-white px-2 py-2 text-sm" />
          </label>
          <p className="text-xs font-semibold text-gray-700">
            ¿Quién la trabaja? <span className="font-normal text-gray-500">(máximo {MAX_MECANICOS})</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {tecnicos.map((t) => (
              <button key={t.id} type="button" aria-pressed={sel.includes(t.id)} onClick={() => alternar(t.id)}
                      className={`rounded border px-2.5 py-1.5 text-xs ${
                        sel.includes(t.id) ? 'border-blue-500 bg-blue-600 text-white' : 'border-gray-300 bg-white text-gray-700'}`}>
                {t.nombre}
              </button>
            ))}
          </div>
          {agendar.error && <p className="text-xs text-red-700">{(agendar.error as Error).message}</p>}
          <div className="flex gap-2">
            <Button size="sm" disabled={!fecha || sel.length === 0 || agendar.isPending} onClick={() => agendar.mutate()}>
              {agendar.isPending ? 'Agendando…' : 'Agendar'}
            </Button>
            <Button size="sm" variant="ghost" disabled={agendar.isPending} onClick={() => setAbierto(false)}>Cancelar</Button>
          </div>
        </div>
      )}
    </div>
  )
}
