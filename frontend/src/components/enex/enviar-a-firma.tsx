'use client'

// Envío del informe al supervisor de ENEX/ESM para que firme desde su teléfono.
// El enlace se pide apenas el servicio está en el sistema, para que al tocar
// «WhatsApp» o «Compartir» salga de inmediato.

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Copy, MessageCircle, Share2 } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { crearLinkFirma, getEjecucionIdDeProgramacion, labelServicio, type EnexPendiente } from '@/lib/services/enex'
import { withTimeout } from '@/lib/upload/with-timeout'
import { mensajeFirma, enlaceWhatsApp } from '@/lib/enex-enviar-firma'
import { anotarEsperaFirma } from '@/lib/offline/enex-firma-espera'

const ENLACE_MS = 15_000

export function EnviarAFirma({ prog }: { prog: EnexPendiente }) {
  const [copiado, setCopiado] = useState<'si' | 'no' | null>(null)
  const { data: url, isError, isFetching, refetch } = useQuery({
    queryKey: ['enex-link-firma', prog.programacion_id],
    queryFn: () => withTimeout((async () => {
      const eid = await getEjecucionIdDeProgramacion(prog.programacion_id)
      if (!eid) throw new Error('El servicio todavía no está en el sistema')
      const link = await crearLinkFirma(eid, 'mandante')
      await anotarEsperaFirma(prog.programacion_id).catch(() => undefined)
      return link
    })(), ENLACE_MS, 'enlace de firma'),
    networkMode: 'always', retry: 1, staleTime: 0,
  })

  if (!url) return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 text-sm" data-testid="enviar-a-firma">
      {isError && !isFetching ? (
        <>
          <p className="text-red-800" role="alert">No se pudo preparar el enlace de firma. El informe está guardado; revisa la señal.</p>
          <button type="button" onClick={() => void refetch()}
                  className="mt-2 min-h-11 w-full rounded-lg border-2 border-blue-600 px-3 font-semibold text-blue-700">Intentar de nuevo</button>
        </>
      ) : <p className="flex items-center gap-2 text-gray-700" role="status"><Spinner /> Preparando el enlace de firma…</p>}
    </div>
  )

  const texto = mensajeFirma({ instalacion: prog.instalacion, patente: prog.patente, faena: prog.faena,
    servicio: labelServicio(prog.tipo_servicio), numero: prog.numero_servicio, url })
  const puedeCompartir = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  async function copiar() {
    try { await navigator.clipboard.writeText(texto); setCopiado('si') } catch { setCopiado('no') }
  }

  return (
    <div className="space-y-2 rounded-xl border-2 border-blue-300 bg-white p-3 text-left" data-testid="enviar-a-firma">
      <p className="text-sm font-bold text-gray-900">Envíalo al supervisor de ENEX</p>
      <p className="text-xs text-gray-700">Abre el enlace en su teléfono, revisa el informe con las fotos y firma con el dedo. No necesita clave. El enlace dura 30 días.</p>
      <a href={enlaceWhatsApp(texto)} target="_blank" rel="noopener noreferrer"
         className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-green-700 px-3 text-sm font-semibold text-white active:bg-green-800">
        <MessageCircle className="h-5 w-5" aria-hidden="true" /> Enviar por WhatsApp
      </a>
      <div className="flex gap-2">
        {puedeCompartir && (
          // Cerrar el menú del teléfono sin elegir no es un error.
          <button type="button" onClick={() => void navigator.share({ text: texto }).catch(() => undefined)}
                  className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg border border-gray-400 px-2 text-sm font-semibold text-gray-800">
            <Share2 className="h-4 w-4" aria-hidden="true" /> Correo u otra app
          </button>
        )}
        <button type="button" onClick={() => void copiar()}
                className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg border border-gray-400 px-2 text-sm font-semibold text-gray-800">
          {copiado === 'si' ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          {copiado === 'si' ? 'Copiado' : 'Copiar enlace'}
        </button>
      </div>
      {copiado === 'no' && <p className="select-all break-all rounded bg-gray-100 p-2 text-xs text-gray-800">{url}</p>}
    </div>
  )
}
