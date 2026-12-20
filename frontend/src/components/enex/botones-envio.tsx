'use client'

// Los mismos tres botones en terreno y en oficina (20-12-2026): WhatsApp y
// correo se abren con el mensaje listo; solo falta elegir a quién. «Copiar»
// queda para pegarlo en otra parte.

import { useState } from 'react'
import { Check, Copy, Mail, MessageCircle } from 'lucide-react'
import { enlaceCorreo, enlaceWhatsApp } from '@/lib/enex-enviar-firma'

export function BotonesEnvio({ texto, asunto, url, compacto = false }: {
  texto: string; asunto: string; url: string; compacto?: boolean
}) {
  const [copiado, setCopiado] = useState<'si' | 'no' | null>(null)
  async function copiar() {
    try { await navigator.clipboard.writeText(texto); setCopiado('si') } catch { setCopiado('no') }
  }
  const alto = compacto ? 'min-h-9' : 'min-h-12'
  return (
    <div className="space-y-2" data-testid="botones-envio">
      <div className={compacto ? 'flex flex-wrap gap-2' : 'space-y-2'}>
        <a href={enlaceWhatsApp(texto)} target="_blank" rel="noopener noreferrer"
           className={`flex ${alto} ${compacto ? '' : 'w-full'} items-center justify-center gap-2 rounded-lg bg-green-700 px-3 text-sm font-semibold text-white hover:bg-green-800 active:bg-green-800`}>
          <MessageCircle className="h-5 w-5" aria-hidden="true" /> Enviar por WhatsApp
        </a>
        <div className="flex gap-2">
          <a href={enlaceCorreo(asunto, texto)}
             className={`flex ${alto} flex-1 items-center justify-center gap-1.5 rounded-lg border-2 border-blue-600 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50`}>
            <Mail className="h-4 w-4" aria-hidden="true" /> Enviar por correo
          </a>
          <button type="button" onClick={() => void copiar()}
                  className={`flex ${alto} flex-1 items-center justify-center gap-1.5 rounded-lg border border-gray-400 px-3 text-sm font-semibold text-gray-800 hover:bg-gray-50`}>
            {copiado === 'si' ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copiado === 'si' ? 'Copiado' : 'Copiar'}
          </button>
        </div>
      </div>
      {copiado === 'no' && <p className="select-all break-all rounded bg-gray-100 p-2 text-xs text-gray-800">{url}</p>}
    </div>
  )
}
