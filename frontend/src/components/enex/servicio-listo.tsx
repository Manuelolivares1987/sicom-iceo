'use client'

// Pantalla que confirma que la operación salió bien (17-12-2026). Antes era un
// aviso de 5 segundos mientras la app volvía al inicio, y en faena quedaba la
// duda de si el servicio se había cerrado. Se queda hasta que el supervisor sale.

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, CloudUpload } from 'lucide-react'
import { labelServicio, type EnexPendiente } from '@/lib/services/enex'
import { envioDeServicio } from '@/lib/offline/enex-offline'
import { EnviarAFirma } from '@/components/enex/enviar-a-firma'
import { enviarRetirosPendientes } from '@/components/enex/inicio-seguro'

export type TipoListo = 'cierre' | 'certificado' | 'firma'

const TITULO: Record<TipoListo, string> = {
  cierre: 'Servicio cerrado correctamente',
  certificado: 'Certificado guardado correctamente',
  firma: 'Informe guardado correctamente',
}
const SUBIDO: Record<TipoListo, string> = {
  cierre: 'Ya está en el sistema, con la firma de ENEX. No tienes que hacer nada más.',
  certificado: 'Ya está en el sistema y la calibración quedó cumplida. No tienes que hacer nada más.',
  firma: 'Ya está en el sistema. Solo falta la firma de ENEX para que quede cumplido.',
}

export function ServicioListo({ tipo, prog, tiempo }: { tipo: TipoListo; prog: EnexPendiente; tiempo?: string | null }) {
  const titulo = useRef<HTMLHeadingElement>(null)
  useEffect(() => { window.scrollTo(0, 0); titulo.current?.focus() }, [])

  // Se actualiza sola: si se cerró sin señal, cambia a «ya está en el sistema» al subir.
  const { data: envio } = useQuery({
    queryKey: ['enex-envio-servicio', prog.programacion_id], queryFn: () => envioDeServicio(prog.programacion_id),
    networkMode: 'always', staleTime: 0, gcTime: 0,
    refetchInterval: (q) => (q.state.data?.subido ? false : 2500),
  })
  const subido = envio?.subido === true

  // El retiro de bloqueos se enviaba al volver a la lista: si el supervisor cierra
  // la app en esta pantalla, también tiene que salir.
  useEffect(() => { if (subido) void enviarRetirosPendientes().catch(() => 0) }, [subido])

  return (
    <div className="space-y-3 p-4 pb-24" data-testid="servicio-listo">
      <div className={`rounded-2xl border-2 p-5 text-center ${subido ? 'border-green-500 bg-green-50' : 'border-amber-400 bg-amber-50'}`}>
        <CheckCircle2 className={`mx-auto h-16 w-16 ${subido ? 'text-green-700' : 'text-amber-600'}`} aria-hidden="true" />
        <h1 ref={titulo} tabIndex={-1} className="mt-2 text-xl font-bold text-gray-900 outline-none">{TITULO[tipo]}</h1>
        <p className="mt-2 text-sm font-semibold text-gray-900">{prog.instalacion}</p>
        <p className="text-sm text-gray-700">{prog.faena} · {labelServicio(prog.tipo_servicio)}</p>
        {prog.numero_servicio && <p className="mt-1 text-sm text-gray-700">N° <b className="font-mono text-gray-900">{prog.numero_servicio}</b></p>}
        {tiempo && <p className="mt-1 text-sm text-gray-700">Tiempo de trabajo: {tiempo}</p>}
        <div className="mt-3 border-t border-black/10 pt-3 text-sm text-gray-900" role="status">
          {subido ? SUBIDO[tipo] : envio && (
            <>
              <p className="flex items-center justify-center gap-1.5 font-semibold"><CloudUpload className="h-4 w-4" aria-hidden="true" /> Guardado en el teléfono, falta enviarlo</p>
              <p className="mt-1 text-gray-800">Se envía solo cuando haya señal. No borres la app ni sus datos hasta entonces.</p>
            </>
          )}
        </div>
        {!subido && envio?.error && (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-white p-2 text-left text-xs text-red-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> Último intento: {envio.error}. Está en «Por enviar» del inicio.
          </p>
        )}
      </div>

      {tipo === 'firma' && (subido
        ? <EnviarAFirma prog={prog} />
        : <p className="rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-800">
            El botón para enviarlo a ENEX aparece aquí cuando termine de subir. También lo encuentras después abriendo este servicio.
          </p>)}

      <Link href="/m/enex/" className="flex min-h-12 w-full items-center justify-center rounded-lg bg-blue-700 px-3 text-sm font-semibold text-white active:bg-blue-800">
        Volver a mis servicios
      </Link>
    </div>
  )
}
