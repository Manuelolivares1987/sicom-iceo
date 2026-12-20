'use client'

// Estado de un equipo al terminar la mantención (ítems EQ.* de la pauta).
// Tres botones y un detalle; sale en «Cierre y acciones» del informe.
import { ESTADOS_EQUIPO, escribirEstadoEquipo, leerEstadoEquipo } from '@/components/enex/informe/datos'

const COLOR: Record<string, string> = {
  Operativo: 'bg-green-600', 'Con observación': 'bg-amber-600', 'Fuera de servicio': 'bg-red-600',
}

export function EstadoEquipo({ nombre, valor, onCambio, bloqueado = false }: {
  nombre: string; valor: string; onCambio: (texto: string) => void; bloqueado?: boolean
}) {
  const { estado, detalle } = leerEstadoEquipo(valor)
  return (
    <div className="mt-2 space-y-2">
      <div role="group" aria-label={nombre} className="flex gap-1.5">
        {ESTADOS_EQUIPO.map((e) => (
          <button key={e} type="button" disabled={bloqueado} aria-pressed={estado === e}
                  onClick={() => onCambio(escribirEstadoEquipo(estado === e ? '' : e, detalle))}
                  className={`min-h-[2.75rem] flex-1 rounded-lg border px-1 text-xs font-semibold disabled:opacity-60 ${
                    estado === e ? `${COLOR[e]} border-transparent text-white` : 'border-gray-200 bg-white text-gray-600'}`}>
            {e}
          </button>
        ))}
      </div>
      {(estado || detalle) && (
        <input type="text" value={detalle} disabled={bloqueado} aria-label={`Detalle de ${nombre}`}
               onChange={(ev) => onCambio(escribirEstadoEquipo(estado, ev.target.value))}
               placeholder={estado === 'Operativo' ? 'Detalle (opcional)' : '¿Qué quedó pendiente?'}
               className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
      )}
    </div>
  )
}
