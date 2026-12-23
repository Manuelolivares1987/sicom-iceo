'use client'

import { useState } from 'react'
import { Link2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'

async function pedirEnlace(auditoriaId: string): Promise<{ enlace: string; vence: string }> {
  const { data: { session } } = await supabase.auth.getSession()
  const r = await fetch('/api/calidad/enlace-informe/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
    body: JSON.stringify({ auditoriaId }),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.enlace) throw new Error(j.error ?? 'No se pudo crear el enlace.')
  return j
}

/** Crea y copia el enlace que el cliente abre sin cuenta. */
export function EnlaceCliente({ auditoriaId, etiqueta }: { auditoriaId: string; etiqueta?: string }) {
  const [creando, setCreando] = useState(false)
  const [datos, setDatos] = useState<{ enlace: string; vence: string } | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const crear = async () => {
    setCreando(true); setError(null); setCopiado(false)
    try {
      const d = datos ?? await pedirEnlace(auditoriaId)
      setDatos(d)
      // Si el navegador no deja copiar solo, el enlace queda a la vista.
      await navigator.clipboard.writeText(d.enlace).then(() => setCopiado(true), () => undefined)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo crear el enlace.')
    } finally { setCreando(false) }
  }

  return (
    <>
      <button type="button" onClick={crear} disabled={creando}
        aria-label={etiqueta ? `Enlace para el cliente ${etiqueta}` : undefined}
        className="flex items-center gap-1 rounded border border-emerald-600 px-3 py-1.5 text-sm font-semibold text-emerald-700 disabled:opacity-60">
        <Link2 className="h-4 w-4" /> {creando ? 'Creando…' : 'Enlace para el cliente'}
      </button>
      {datos && (
        <div role="status" className="w-full rounded border border-emerald-200 bg-emerald-50 p-2 text-sm text-emerald-900">
          {copiado ? 'Enlace copiado: péguelo en WhatsApp o en el correo.' : 'Copie este enlace y envíelo al cliente:'}
          {' '}Se abre sin cuenta y vence el {new Date(datos.vence).toLocaleDateString('es-CL')}.
          <input readOnly value={datos.enlace} onFocus={(e) => e.target.select()} aria-label="Enlace del informe"
            className="mt-1 w-full rounded border bg-white px-2 py-1 text-xs" />
        </div>
      )}
      {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
    </>
  )
}
