'use client'

// [MIG740] Firma del día — página PÚBLICA, sin sesión.
// Un solo link con todos los servicios de una faena en un día: quien recibe por
// ESM / ENEX (o el técnico de Pillado) revisa cada uno y firma UNA vez; la firma
// queda en cada servicio. Si no está de acuerdo con uno, lo desmarca y escribe
// el motivo: ese queda pendiente y el motivo se imprime en su informe.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { CheckCircle2, AlertTriangle, ChevronDown, ChevronRight, XCircle } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { SignaturePad } from '@/components/ui/signature-pad'
import { ServicioFirmaDetalle, fechaCL } from '@/components/enex/firma-servicio-detalle'
import { getDatosFirmaDia, registrarFirmaDia, type EnexFirmaDiaDatos } from '@/lib/services/enex'

const MOTIVO: Record<string, string> = {
  no_existe: 'Este link de firma no existe. Pide uno nuevo al planificador.',
  revocado: 'Este link fue reemplazado o anulado. Pide el link vigente al planificador.',
  vencido: 'Este link venció. Pide uno nuevo al planificador.',
}

export default function FirmaEnexDiaPage() {
  const params = useParams()
  const token = params?.token as string
  const [datos, setDatos] = useState<EnexFirmaDiaDatos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [abierto, setAbierto] = useState<string | null>(null)
  // Servicios desmarcados → motivo. Lo que no está aquí se firma.
  const [excluir, setExcluir] = useState<Record<string, string>>({})
  const [nombre, setNombre] = useState('')
  const [firma, setFirma] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [listo, setListo] = useState<{ firmados: number; excluidos: number } | null>(null)

  const cargar = useCallback(async () => {
    try { setDatos(await getDatosFirmaDia(token)) }
    catch (e) { setError((e as Error).message) }
  }, [token])
  useEffect(() => { if (token) void cargar() }, [token, cargar])

  const pendientes = useMemo(() => (datos?.servicios ?? []).filter((s) => !s.ya_firmado), [datos])
  const aFirmar = pendientes.filter((s) => !(s.ejecucion_id in excluir))
  const faltaMotivo = Object.values(excluir).some((m) => m.trim().length < 3)

  async function firmar() {
    if (!nombre.trim()) { setError('Escribe tu nombre'); return }
    if (!firma) { setError('Falta la firma'); return }
    if (faltaMotivo) { setError('Escribe el motivo de cada servicio que no firmas'); return }
    if (aFirmar.length === 0) { setError('No queda ningún servicio marcado para firmar'); return }
    setEnviando(true); setError(null)
    try {
      setListo(await registrarFirmaDia(token, nombre.trim(), firma,
        Object.entries(excluir).map(([id, motivo]) => ({ id, motivo: motivo.trim() }))))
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

  const esTecnico = datos?.tipo === 'tecnico'

  // Comprobante: recién firmado o abierto de nuevo después.
  if (listo || datos?.firmado_at) {
    const excl = listo
      ? Object.keys(excluir).map((id) => ({
          id, motivo: excluir[id], instalacion: datos?.servicios?.find((s) => s.ejecucion_id === id)?.instalacion ?? '' }))
      : datos?.excluidas ?? []
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" />
        <h1 className="mt-3 text-lg font-bold text-gray-800">
          {esTecnico ? 'Firma del técnico registrada' : 'Servicios del día recibidos'}
        </h1>
        <p className="mt-1 text-sm text-gray-600">{datos?.faena} · {fechaCL(datos?.fecha)}</p>
        {listo && (
          <p className="mt-2 text-sm text-gray-700">
            Firmaste <b>{listo.firmados}</b> servicio{listo.firmados !== 1 ? 's' : ''}.
          </p>
        )}
        <p className="mt-2 text-xs text-gray-500">
          Firmado por {listo ? nombre : datos?.firmante}{!listo && datos?.firmado_at ? ` el ${fechaCL(datos.firmado_at)}` : ''}.
        </p>
        {excl.length > 0 && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-left text-xs text-amber-900">
            <p className="font-semibold">Quedaron sin firmar:</p>
            <ul className="mt-1 list-disc pl-4">
              {excl.map((x) => <li key={x.id}><b>{x.instalacion}</b>: {x.motivo}</li>)}
            </ul>
          </div>
        )}
      </div>
    )
  }

  const d = datos!
  const servicios = d.servicios ?? []

  return (
    <div className="mx-auto max-w-2xl px-3 py-5">
      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <p className={`text-[11px] font-semibold uppercase tracking-wide ${esTecnico ? 'text-emerald-700' : 'text-blue-700'}`}>
          {esTecnico ? 'Firma del técnico ejecutor — Pillado' : 'Recepción conforme del día — ENEX / ESM'}
        </p>
        <h1 className="mt-0.5 text-lg font-bold leading-tight text-gray-900">{d.faena}</h1>
        <p className="text-sm text-gray-500">
          {fechaCL(d.fecha)} · {servicios.length} servicio{servicios.length !== 1 ? 's' : ''}
        </p>
        <p className="mt-2 text-[12px] text-gray-600">
          Revisa cada servicio (toca para ver el detalle y las fotos). Firmas una sola vez al final y la firma
          queda en todos los marcados. Si no estás de acuerdo con uno, desmárcalo y escribe el motivo.
        </p>
      </div>

      <ul className="mt-3 space-y-2">
        {servicios.map((s) => {
          const fuera = s.ejecucion_id in excluir
          const acts = s.actividades ?? []
          const noOk = acts.filter((a) => a.resultado === 'no_ok' || a.resultado === 'no').length
          const nReq = (s.requerimientos ?? []).filter((r) => r.tipo === 'requerimiento').length
          const open = abierto === s.ejecucion_id
          return (
            <li key={s.ejecucion_id}
                className={`rounded-xl border-2 bg-white ${s.ya_firmado ? 'border-green-200' : fuera ? 'border-amber-300' : 'border-blue-200'}`}>
              <div className="flex items-start gap-3 p-3">
                {s.ya_firmado ? (
                  <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-green-600" />
                ) : (
                  <input type="checkbox" checked={!fuera} aria-label={`Firmar ${s.instalacion}`}
                         onChange={(e) => setExcluir((x) => {
                           const n = { ...x }
                           if (e.target.checked) delete n[s.ejecucion_id]; else n[s.ejecucion_id] = ''
                           return n
                         })}
                         className="mt-0.5 h-6 w-6 shrink-0 accent-blue-700" />
                )}
                <button onClick={() => setAbierto(open ? null : s.ejecucion_id)} className="flex-1 text-left">
                  <p className="text-sm font-bold text-gray-900">{s.instalacion}</p>
                  <p className="text-[11px] text-gray-500">
                    {acts.length} actividades
                    {noOk > 0 && <> · <span className="font-semibold text-red-700">{noOk} no conforme{noOk !== 1 ? 's' : ''}</span></>}
                    {nReq > 0 && <> · <span className="font-semibold text-amber-700">{nReq} requerimiento{nReq !== 1 ? 's' : ''}</span></>}
                    {s.tecnico && <> · {s.tecnico}</>}
                  </p>
                  {s.ya_firmado && <p className="text-[11px] font-semibold text-green-700">Ya estaba firmado</p>}
                </button>
                <button onClick={() => setAbierto(open ? null : s.ejecucion_id)} className="p-1 text-gray-400" aria-label="Ver detalle">
                  {open ? <ChevronDown className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
                </button>
              </div>
              {fuera && (
                <div className="border-t border-amber-200 bg-amber-50/60 px-3 py-2">
                  <label className="flex items-center gap-1 text-[11px] font-semibold text-amber-900">
                    <XCircle className="h-3.5 w-3.5" /> No lo firmo porque…
                  </label>
                  <textarea value={excluir[s.ejecucion_id]} rows={2}
                            onChange={(e) => setExcluir((x) => ({ ...x, [s.ejecucion_id]: e.target.value }))}
                            placeholder="Motivo (queda escrito en el informe de este servicio)"
                            className="mt-1 w-full rounded border border-amber-300 bg-white px-2 py-1.5 text-sm" />
                </div>
              )}
              {open && (
                <div className="border-t border-gray-100 bg-gray-50/60 p-2">
                  <ServicioFirmaDetalle d={{ ...s, tipo: d.tipo }} />
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <div className={`mt-3 rounded-xl border-2 bg-white p-4 ${esTecnico ? 'border-emerald-300' : 'border-blue-300'}`}>
        <h2 className="text-sm font-bold text-gray-800">
          {esTecnico ? 'Firma del técnico ejecutor' : 'Recepción conforme'}
        </h2>
        <p className="mt-0.5 text-[11px] text-gray-500">
          {esTecnico
            ? `Al firmar, declaras que ejecutaste los ${aFirmar.length} servicio(s) marcados tal como quedaron registrados.`
            : `Al firmar, das por recibidos los ${aFirmar.length} servicio(s) marcados y sus requerimientos quedan informados.`}
        </p>
        {Object.keys(excluir).length > 0 && (
          <p className="mt-1 rounded bg-amber-50 p-2 text-[11px] font-semibold text-amber-900">
            {Object.keys(excluir).length} servicio(s) quedan sin firmar, con su motivo.
          </p>
        )}
        <input value={nombre} onChange={(e) => setNombre(e.target.value)}
               placeholder={esTecnico ? 'Tu nombre y RUT' : 'Tu nombre y cargo'}
               className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        <div className="mt-2">
          <SignaturePad label="Firma" onCapture={setFirma} />
        </div>
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        <button onClick={firmar}
                disabled={enviando || !nombre.trim() || !firma || aFirmar.length === 0 || faltaMotivo}
                className={`mt-3 w-full rounded-lg py-3 text-sm font-semibold text-white disabled:opacity-50 ${esTecnico ? 'bg-emerald-700' : 'bg-blue-700'}`}>
          {enviando ? 'Enviando…'
            : aFirmar.length === 0 ? 'Marca al menos un servicio'
            : faltaMotivo ? 'Falta el motivo de lo desmarcado'
            : `Firmar ${aFirmar.length} servicio${aFirmar.length !== 1 ? 's' : ''}`}
        </button>
      </div>

      <p className="mt-4 text-center text-[10px] text-gray-400">
        SICOM-ICEO · Pillado y Cía. Ltda. · Contrato ENEX/ESM
      </p>
    </div>
  )
}
