'use client'

// Con qué se defiende el cobro: las fotos del control de calidad con que el
// camión salió (MIG782). Sin ellas el cliente puede decir que ya iba dañado.
import Link from 'next/link'
import type { RespaldoSalida as Respaldo } from '@/lib/services/recobro-softland'

const fecha = (s: string) => new Date(s).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' })

export function RespaldoSalida({ respaldo }: { respaldo: Respaldo | null }) {
  if (!respaldo) {
    return (
      <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        <b>Sin fotos de salida.</b> Este camión salió sin un informe de salida firmado por Calidad: el cliente puede
        alegar que el daño ya estaba.
      </p>
    )
  }
  const conFoto = Object.values(respaldo.hallazgos).filter((h) => h.foto_url).length
  return (
    <div className="space-y-2 rounded-lg border border-green-200 bg-green-50/50 px-3 py-2 text-sm text-green-900">
      <p>
        <b>Así salió el camión:</b> informe{' '}
        <Link href={`/informe-salida/${respaldo.auditoria_id}`} target="_blank" className="underline">{respaldo.folio}</Link>
        {' '}del {fecha(respaldo.fecha)}. {conFoto > 0
          ? `${conFoto} hallazgo${conFoto === 1 ? '' : 's'} con foto de salida: van lado a lado en el Word.`
          : 'Ningún hallazgo de este recobro tiene foto de salida.'}
      </p>
      {respaldo.generales.length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {respaldo.generales.map((g) => (
            <a key={g.foto_url} href={g.foto_url} target="_blank" rel="noreferrer" className="shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={g.foto_url} alt={g.descripcion} loading="lazy" className="h-20 w-28 rounded border object-cover" />
            </a>
          ))}
        </div>
      )}
    </div>
  )
}
