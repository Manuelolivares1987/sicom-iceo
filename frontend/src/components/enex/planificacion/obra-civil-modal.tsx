'use client'

// [MIG742] Trabajo de obras civiles (OOCC) en una faena ENEX — p. ej. el
// pintado de piso con pintura epóxica en Spence. Es el «lugar» de la Gantt:
// nombre + m² totales. Cada día que se programe sobre él (código OC) le llega
// al mantenedor en /m/enex con la pauta PAUTA-OOCC-EPOXICO. No cuenta en el KPI.

import { useState } from 'react'
import { Loader2, PaintRoller } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { useToast } from '@/contexts/toast-context'
import { guardarObraCivil, type EnexFaena, type EnexInstalacion } from '@/lib/services/enex'

export function ObraCivilModal({ faenas, faenaInicial, inst, onClose, onDone }: {
  faenas: EnexFaena[]; faenaInicial: string | null; inst: EnexInstalacion | null
  onClose: () => void; onDone: () => void
}) {
  const toast = useToast()
  const spence = faenas.find((f) => /spence/i.test(f.nombre))
  const [faenaId, setFaenaId] = useState(inst?.faena_id ?? faenaInicial ?? spence?.id ?? faenas[0]?.id ?? '')
  const [nombre, setNombre] = useState(inst?.nombre ?? 'Pintado de piso epóxico — ')
  const [m2, setM2] = useState(inst?.superficie_m2 != null ? String(inst.superficie_m2) : '')
  const [ubicacion, setUbicacion] = useState(inst?.ubicacion ?? '')
  const [busy, setBusy] = useState(false)

  async function guardar() {
    const n = nombre.trim()
    if (!faenaId) { toast.error('Elige la faena'); return }
    if (n.length < 4 || /—\s*$/.test(n)) { toast.error('Indica el lugar del trabajo (ej. «Pintado de piso epóxico — Taller ESM»)'); return }
    const sup = m2.trim() === '' ? null : Number(m2.replace(',', '.'))
    if (sup != null && !(sup > 0)) { toast.error('Los m² deben ser un número mayor a 0'); return }
    setBusy(true)
    try {
      await guardarObraCivil({ id: inst?.id ?? null, faenaId, nombre: n, superficieM2: sup, ubicacion: ubicacion.trim() || null })
      toast.success(inst ? 'Trabajo actualizado' : 'Trabajo creado: haz clic en los días de su fila para programarlo')
      onDone()
    } catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={inst ? 'Editar trabajo de obra civil' : 'Nuevo trabajo de obra civil (OOCC)'}>
      <div className="space-y-3">
        <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-amber-900">
          <PaintRoller className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Queda como una fila propia en la Gantt de la faena. Cada día que programes (código <b>OC</b>) lo ve el mantenedor
            en su teléfono con la pauta de pintado epóxico: m² y litros del día, fotos antes/después por etapa y firma de ESM.
            <b> No cuenta en el KPI ni en el % de avance del contrato.</b>
          </span>
        </p>
        <div>
          <label className="text-xs font-medium">Faena</label>
          <select value={faenaId} disabled={!!inst} onChange={(e) => setFaenaId(e.target.value)}
                  className="mt-0.5 w-full rounded-lg border px-2 py-1.5 text-sm disabled:bg-gray-50">
            {faenas.map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium">Trabajo y lugar</label>
          <Input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Pintado de piso epóxico — Taller ESM" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs font-medium">Superficie total (m²)</label>
            <Input inputMode="decimal" value={m2} onChange={(e) => setM2(e.target.value)} placeholder="ej. 250" />
          </div>
          <div>
            <label className="text-xs font-medium">Referencia (opcional)</label>
            <Input value={ubicacion} onChange={(e) => setUbicacion(e.target.value)} placeholder="ej. junto a EESS S1" />
          </div>
        </div>
      </div>
      <ModalFooter>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button disabled={busy} onClick={guardar}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} {inst ? 'Guardar' : 'Crear trabajo'}</Button>
      </ModalFooter>
    </Modal>
  )
}
