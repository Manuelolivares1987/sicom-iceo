'use client'

// [18-12-2026] El cliente del recobro se corrige a mano (MIG784). Si falta, se
// sugiere el del último contrato del equipo, con un toque.

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { cambiarCliente, clienteSugerido, faltaCliente } from '@/lib/services/recobro-ot'

export function ClienteRecobro({ informeId, nombre, editable, onCambiado }: {
  informeId: string; nombre: string | null; editable: boolean; onCambiado: () => void
}) {
  const falta = faltaCliente(nombre)
  const [texto, setTexto] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data: sugerido } = useQuery({
    queryKey: ['recobro-cliente-sugerido', informeId],
    queryFn: () => clienteSugerido(informeId),
    enabled: editable && falta, retry: false, staleTime: 5 * 60_000,
  })

  const guardar = async (valor: string) => {
    setOcupado(true); setError(null)
    try {
      await cambiarCliente(informeId, valor)
      setTexto(null)
      onCambiado()
    } catch (e) {
      const m = e instanceof Error ? e.message : 'No se pudo guardar'
      setError(/rpc_recobro_cliente|function|schema cache/i.test(m)
        ? 'Falta activar el cambio de cliente en la base (migración 784).' : m)
    } finally { setOcupado(false) }
  }

  return (
    <div data-testid="recobro-cliente"
         className={`space-y-1.5 rounded-lg border px-3 py-2 text-sm ${falta ? 'border-amber-300 bg-amber-50' : 'border-gray-200'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-gray-500">Cliente:</span>
        <b className={falta ? 'text-amber-800' : 'text-gray-900'}>{falta ? `${nombre?.trim() || 'sin cliente'} — falta` : nombre}</b>
        {editable && texto === null && (
          <button type="button" className="text-xs font-semibold text-violet-700 underline"
                  onClick={() => setTexto(falta ? (sugerido ?? '') : (nombre ?? ''))}>
            Cambiar
          </button>
        )}
      </div>
      {editable && falta && sugerido && texto === null && (
        <Button size="sm" disabled={ocupado} onClick={() => guardar(sugerido)}>
          Usar «{sugerido}» (último contrato)
        </Button>
      )}
      {texto !== null && (
        <div className="flex flex-wrap gap-2">
          <input className="min-w-0 flex-1 rounded border px-2 py-1.5 text-sm" placeholder="Nombre del cliente"
                 value={texto} onChange={(e) => setTexto(e.target.value)} />
          <Button size="sm" disabled={ocupado || !texto.trim()} onClick={() => guardar(texto)}>Guardar cliente</Button>
          <Button size="sm" variant="secondary" onClick={() => setTexto(null)}>Cancelar</Button>
        </div>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  )
}
