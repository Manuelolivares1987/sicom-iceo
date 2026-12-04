'use client'

// Firma remota (MIG276/277) — página PÚBLICA, sin sesión.
// El informe lleva DOS firmas y cada una tiene su propio link: la del técnico
// que ejecutó (Pillado) y la de quien recibe conforme por ESM/ENEX. Quien abre
// el link revisa la pauta y las fotos del antes y después, y firma con el dedo.
// Solo la firma del mandante cierra el servicio para el contrato.

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { CheckCircle2, AlertTriangle } from 'lucide-react'
import { ServicioFirmaDetalle, fechaCL } from '@/components/enex/firma-servicio-detalle'
import { Spinner } from '@/components/ui/spinner'
import { SignaturePad } from '@/components/ui/signature-pad'
import { getDatosFirma, registrarFirmaRemota, type EnexFirmaDatos } from '@/lib/services/enex'

const MOTIVO: Record<string, string> = {
  no_existe: 'Este link de firma no existe. Pide uno nuevo al planificador.',
  revocado: 'Este link fue anulado. Pide uno nuevo al planificador.',
  vencido: 'Este link venció. Pide uno nuevo al planificador.',
}

export default function FirmaEnexPage() {
  const params = useParams()
  const token = params?.token as string
  const [datos, setDatos] = useState<EnexFirmaDatos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nombre, setNombre] = useState('')
  const [firma, setFirma] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [listo, setListo] = useState(false)

  const cargar = useCallback(async () => {
    try { setDatos(await getDatosFirma(token)) }
    catch (e) { setError((e as Error).message) }
  }, [token])

  useEffect(() => { if (token) void cargar() }, [token, cargar])

  async function firmar() {
    if (!nombre.trim()) { setError('Escribe tu nombre'); return }
    if (!firma) { setError('Falta la firma'); return }
    setEnviando(true); setError(null)
    try {
      await registrarFirmaRemota(token, nombre.trim(), firma)
      setListo(true)
    } catch (e) { setError((e as Error).message) } finally { setEnviando(false) }
  }

  if (!datos && !error) return <div className="py-20 text-center text-gray-400"><Spinner /></div>

  if (datos && !datos.ok) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-500" />
        <p className="mt-3 text-sm text-gray-700">{MOTIVO[datos.motivo ?? ''] ?? 'El link no es válido.'}</p>
      </div>
    )
  }

  if (listo || datos?.ya_firmado) {
    const esTecnico = datos?.tipo === 'tecnico'
    // Tras firmar, decir si falta la otra parte: son dos firmas distintas y la
    // gente asume que con la suya el informe quedó completo.
    const faltaOtra = esTecnico ? !datos?.firma_mandante_lista : !datos?.firma_tecnico_lista
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" />
        <h1 className="mt-3 text-lg font-bold text-gray-800">
          {esTecnico ? 'Firma del técnico registrada' : 'Servicio recibido conforme'}
        </h1>
        <p className="mt-1 text-sm text-gray-600">
          {datos?.instalacion} · {fechaCL(datos?.fecha)}
        </p>
        {(listo || datos?.firmante) && (
          <p className="mt-3 text-xs text-gray-500">
            Firmado por {listo ? nombre : datos?.firmante}
            {datos?.firmado_at && !listo ? ` el ${fechaCL(datos.firmado_at)}` : ''}.
          </p>
        )}
        <p className="mt-3 text-xs text-gray-500">
          {faltaOtra
            ? esTecnico
              ? 'Falta la recepción conforme de ESM / ENEX para cerrar el servicio.'
              : 'Falta la firma del técnico ejecutor en el informe.'
            : 'El informe quedó con las dos firmas. No hace falta nada más.'}
        </p>
      </div>
    )
  }

  const d = datos!
  const esTecnico = d.tipo === 'tecnico'
  const reqs = d.requerimientos ?? []
  const pedidos = reqs.filter((r) => r.tipo === 'requerimiento')

  return (
    <div className="mx-auto max-w-2xl px-3 py-5">
      <ServicioFirmaDetalle d={d} />

      {/* Firma — el texto y el peso cambian según quién esté firmando */}
      <div className={`mt-3 rounded-xl border-2 bg-white p-4 ${
        esTecnico ? 'border-emerald-300' : 'border-blue-300'}`}>
        <h2 className="text-sm font-bold text-gray-800">
          {esTecnico ? 'Firma del técnico ejecutor' : 'Recepción conforme'}
        </h2>
        <p className="mt-0.5 text-[11px] text-gray-500">
          {esTecnico
            ? 'Al firmar, declaras que ejecutaste este trabajo tal como quedó registrado.'
            : 'Al firmar, das por recibido el servicio y queda cumplido para el contrato.'}
        </p>
        {!esTecnico && pedidos.length > 0 && (
          <p className="mt-1 rounded bg-amber-50 p-2 text-[11px] font-semibold text-amber-900">
            También das por informados los {pedidos.length} requerimiento(s) del informe.
          </p>
        )}
        {/* Estado de la otra firma: que nadie asuma que con la suya está listo */}
        <p className="mt-1 text-[11px] text-gray-500">
          {esTecnico
            ? (d.firma_mandante_lista
                ? `ESM / ENEX ya recibió conforme${d.mandante_nombre ? ` (${d.mandante_nombre})` : ''}.`
                : 'Después falta la recepción conforme de ESM / ENEX.')
            : (d.firma_tecnico_lista
                ? `El técnico ejecutor ya firmó${d.tecnico_nombre ? ` (${d.tecnico_nombre})` : ''}.`
                : 'El técnico ejecutor todavía no firma el informe.')}
        </p>
        <input value={nombre} onChange={(e) => setNombre(e.target.value)}
               placeholder={esTecnico ? 'Tu nombre y RUT' : 'Tu nombre y cargo'}
               className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        <div className="mt-2">
          <SignaturePad label="Firma" onCapture={setFirma} />
        </div>
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        <button onClick={firmar} disabled={enviando || !nombre.trim() || !firma}
                className={`mt-3 w-full rounded-lg py-3 text-sm font-semibold text-white disabled:opacity-50 ${
                  esTecnico ? 'bg-emerald-700' : 'bg-blue-700'}`}>
          {enviando ? 'Enviando…' : esTecnico ? 'Firmar como ejecutor' : 'Firmar y dar por recibido'}
        </button>
      </div>

      <p className="mt-4 text-center text-[10px] text-gray-400">
        SICOM-ICEO · Pillado y Cía. Ltda. · Contrato ENEX/ESM
      </p>
    </div>
  )
}
