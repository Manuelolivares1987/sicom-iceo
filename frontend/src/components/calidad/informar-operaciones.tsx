'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/utils'
import { hallazgosPorInformar } from '@/lib/calidad-avance'
import { getNcDeAuditoria, informarOperaciones, sincronizarNc } from '@/lib/services/calidad-avance'

type Aviso = { tono: 'ok' | 'parcial' | 'error'; texto: string }
const TONO = {
  ok: 'text-emerald-800', parcial: 'text-amber-800', error: 'text-red-700',
} as const

const plural = (n: number) => `${n} hallazgo${n === 1 ? '' : 's'}`

/** Botón del auditor: manda al jefe de taller y al planificador lo encontrado hasta ahora. */
export function InformarOperaciones({ auditoriaId, activoId, items, antesDeEnviar }: {
  auditoriaId: string
  activoId: string
  items: Array<{ id: string; resultado: string }>
  /** Graba lo que el auditor acaba de escribir, para que viaje en el aviso. */
  antesDeEnviar?: () => Promise<void>
}) {
  const qc = useQueryClient()
  const [enviando, setEnviando] = useState(false)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const { data: ncs, error } = useQuery({
    queryKey: ['nc-auditoria', activoId],
    queryFn: () => getNcDeAuditoria(activoId),
    staleTime: 0,
  })
  const hallazgos = items.filter((i) => i.resultado === 'no_ok').length
  const nuevos = ncs ? hallazgosPorInformar(items, ncs).length : 0

  const enviar = async () => {
    setEnviando(true); setAviso(null)
    try {
      await antesDeEnviar?.()
      await sincronizarNc(auditoriaId, activoId)
      const r = await informarOperaciones(auditoriaId)
      if (r.ok) {
        setAviso({ tono: 'ok', texto: `Listo: ${plural(r.nuevos)} ${r.nuevos === 1 ? 'enviado' : 'enviados'} por correo y SICOM al jefe de taller y al planificador.` })
      } else if (r.enSicom) {
        setAviso({ tono: 'parcial', texto: `El taller ya ve los hallazgos en SICOM, pero el correo no salió: ${r.error} Toque de nuevo para reintentar.` })
      } else {
        setAviso({ tono: 'error', texto: r.error ?? 'No se pudo informar.' })
      }
    } catch (e) {
      setAviso({ tono: 'error', texto: errorMessage(e, 'No se pudo informar.') })
    } finally {
      setEnviando(false)
      qc.invalidateQueries({ queryKey: ['nc-auditoria', activoId] })
      qc.invalidateQueries({ queryKey: ['nc-recepcion'] })
    }
  }

  if (hallazgos === 0 && !aviso) return null
  return (
    <div className="rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sky-950">
          <div className="font-semibold">
            {error ? 'No se pudo revisar qué falta informar'
              : !ncs ? 'Revisando qué falta informar…'
                : nuevos > 0 ? `${plural(nuevos)} sin informar al taller`
                  : 'El taller ya tiene todos los hallazgos'}
          </div>
          <div className="text-xs text-sky-900">
            Llega al jefe de taller y al planificador, con las fotos. El aviso no cambia la auditoría.
          </div>
        </div>
        <Button className="w-full sm:w-auto" disabled={enviando || nuevos === 0} onClick={enviar}>
          {nuevos === 0 && ncs ? <CheckCircle2 className="mr-1 h-4 w-4" /> : <Send className="mr-1 h-4 w-4" />}
          {enviando ? 'Enviando…' : 'Informar a Operaciones'}
        </Button>
      </div>
      {aviso && <p role="status" className={`mt-2 font-medium ${TONO[aviso.tono]}`}>{aviso.texto}</p>}
    </div>
  )
}
