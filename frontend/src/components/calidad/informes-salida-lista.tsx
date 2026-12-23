'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileText, Send } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { errorMessage } from '@/lib/utils'
import { informarOperaciones } from '@/lib/services/calidad-avance'
import { getInformesSalida } from '@/lib/services/informe-salida'
import { EnlaceCliente } from '@/components/calidad/enlace-cliente'

const MAX_INFORMES = 200
const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' })

/** Manda el informe y sus observaciones al jefe de taller y al planificador. */
function EnviarInforme({ auditoriaId, folio }: { auditoriaId: string; folio: string }) {
  const [estado, setEstado] = useState<'listo' | 'enviando' | 'enviado'>('listo')
  const [error, setError] = useState<string | null>(null)
  const enviar = async () => {
    setEstado('enviando'); setError(null)
    const r = await informarOperaciones(auditoriaId, true)
    setEstado(r.ok ? 'enviado' : 'listo')
    if (!r.ok) setError(r.error ?? 'No se pudo enviar.')
  }
  return (
    <>
      <button type="button" onClick={enviar} disabled={estado !== 'listo'} aria-label={`Enviar a Operaciones ${folio}`}
        className="flex items-center gap-1 rounded border border-emerald-600 px-4 py-2.5 text-sm font-semibold text-emerald-700 disabled:opacity-60">
        <Send className="h-4 w-4" />
        {estado === 'enviando' ? 'Enviando…' : estado === 'enviado' ? 'Enviado' : 'Enviar a Operaciones'}
      </button>
      {estado === 'enviado' && <p role="status" className="w-full text-sm text-emerald-800">Informe enviado por correo al jefe de taller y al planificador.</p>}
      {error && <p role="alert" className="w-full text-sm text-red-700">No se envió: {error}</p>}
    </>
  )
}

/** Todos los informes de salida emitidos: buscar la patente, abrir y enviar. */
export function InformesSalidaLista({ puedeEnviar }: { puedeEnviar: boolean }) {
  const [busca, setBusca] = useState('')
  const { data: informes = [], isLoading, error } = useQuery({
    queryKey: ['informes-salida', MAX_INFORMES],
    queryFn: () => getInformesSalida(MAX_INFORMES),
    staleTime: 0,
  })
  const visibles = useMemo(() => {
    const q = busca.trim().toLowerCase().replace(/-/g, '')
    if (!q) return informes
    return informes.filter((i) =>
      [i.patente, i.codigo, i.folio].some((v) => (v ?? '').toLowerCase().replace(/-/g, '').includes(q)))
  }, [informes, busca])

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Al aprobar una auditoría, su informe queda aquí. Ábralo para verlo, imprimirlo o guardarlo en PDF.
      </p>
      <Input value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar informe"
        placeholder="Buscar por patente o folio…" className="max-w-md" />
      {isLoading && <Spinner className="h-5 w-5" />}
      {error && <p className="text-sm text-red-700">No se pudieron cargar los informes: {errorMessage(error)}</p>}
      {!isLoading && !error && visibles.length === 0 && (
        <p className="rounded-lg border py-8 text-center text-sm text-muted-foreground">
          {informes.length === 0 ? 'Todavía no hay informes emitidos.' : `Ningún informe coincide con «${busca}».`}
        </p>
      )}
      <ul className="space-y-2">
        {visibles.map((i) => (
          <li key={i.auditoria_id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
              <span>
                <span className="block text-base font-bold">{i.patente ?? i.codigo}</span>
                <span className="block text-xs text-muted-foreground">
                  {fecha(i.fecha_auditoria)} · {i.folio}{i.auditor ? ` · ${i.auditor}` : ''}
                </span>
                <span className="block text-xs">
                  {i.items_no_ok > 0
                    ? <span className="text-amber-800">Aprobado con {i.items_no_ok} observaciones</span>
                    : <span className="text-green-700">Aprobado sin observaciones</span>}
                  {i.vigente
                    ? <span className="text-green-700"> · verificación vigente</span>
                    : <span className="text-muted-foreground"> · verificación vencida</span>}
                </span>
              </span>
            <div className="flex flex-wrap gap-2">
              <a href={`/informe-salida/${i.auditoria_id}`} target="_blank" rel="noreferrer" aria-label={`Ver informe ${i.patente ?? i.codigo}`}
                className="flex items-center gap-1 rounded bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700">
                <FileText className="h-4 w-4" /> Ver informe
              </a>
              <EnlaceCliente auditoriaId={i.auditoria_id} etiqueta={i.patente ?? i.codigo ?? i.folio} />
              {puedeEnviar && <EnviarInforme auditoriaId={i.auditoria_id} folio={i.folio} />}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
