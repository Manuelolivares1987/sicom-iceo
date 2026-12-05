'use client'

import { conRespaldo } from '@/lib/offline/terreno-cache'
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import {
  ArrowLeft, Camera, Check, X, Minus, Play, Pause, CheckCircle2, Loader2, WifiOff, AlertTriangle, Clock,
  Package, Plus, Gauge, ChevronDown, StickyNote, Bot, Eye,
} from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { Button } from '@/components/ui/button'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { MotivoPausaModal } from '@/components/mantenimiento/motivo-pausa-modal'
import { AntecedentesOT } from '@/components/copiloto/antecedentes-ot'
import { crearCasoDesdeOT } from '@/lib/services/copiloto'
import { SignaturePad } from '@/components/ui/signature-pad'
import { useAuth } from '@/contexts/auth-context'
import { BLOQUE_LABELS } from '@/lib/services/checklist-v2'
import { useQuery } from '@tanstack/react-query'
import {
  medicionesNeumaticos, respuestaCaptura, getTecnicosActivos,
  type ChecklistV3Item, type RespuestaCaptura, type MedicionItem,
} from '@/lib/services/taller-plan-semanal'
import { RECURSO_ESTADO_LABEL } from '@/lib/services/ot-recursos'
import { buscarProductos } from '@/lib/services/ot-materiales'
import { LiberacionCalidadAviso } from '@/components/calidad/liberacion-calidad'
import { PuntosRetencionOT, usePuntosRetencionOT, PR_ABIERTOS } from '@/components/calidad/puntos-retencion'
import {
  useMecanicoOTs, useMecanicoChecklist, useMarcarItem, useQuitarFotoItem, useTimingMecanico,
  useAutoSyncTaller, useNetworkStatus, useRecursosOT, useSolicitarRecurso,
  useNotasOT, useAgregarNota,
  useMedidoresOT, useGuardarMedidores,
  usePendientesOT, useDescartarPendiente, useSyncTaller,
} from '@/hooks/use-taller-mecanico'

function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, b64] = dataUrl.split(',')
  const mime = meta.match(/:(.*?);/)?.[1] ?? 'image/png'
  const bin = atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}

function bloqueLabel(b: string): string {
  const known = (BLOQUE_LABELS as Record<string, string>)[b]
  if (known) return known
  const t = b.replace(/^b[0-9]*_?/i, '').replace(/_/g, ' ').trim() || b
  return t.charAt(0).toUpperCase() + t.slice(1)
}

type Respuesta = 'ok' | 'obs' | 'no_ok' | 'na'

function ResultRadio({ value, observado, conObs, disabled, sinNA, onChange }: {
  value: string | null; observado?: boolean; conObs?: boolean
  disabled?: boolean; sinNA?: boolean; onChange: (v: Respuesta) => void
}) {
  // [MIG545] En la entrega en arriendo no existe N/A: todo ítem del acta es
  // atingente (Manuel 2026-09-11). sinNA lo esconde; la BD además lo rechaza.
  // [MIG673] «OBS» = funciona pero hay que mirarlo: queda OK y abre una NC
  // diferible para la próxima OS, sin bloquear el certificado.
  const opts = ([
    { val: 'ok', label: 'OK', color: 'bg-green-500', icon: Check },
    { val: 'obs', label: 'OBS', color: 'bg-amber-500', icon: Eye },
    { val: 'no_ok', label: 'NO OK', color: 'bg-red-500', icon: X },
    { val: 'na', label: 'N/A', color: 'bg-gray-400', icon: Minus },
  ] as const).filter((o) => !(sinNA && o.val === 'na') && !(!conObs && o.val === 'obs'))
  const actual: string | null = value === 'ok' && observado ? 'obs' : value
  return (
    <div className="flex gap-1.5">
      {opts.map((o) => {
        const active = actual === o.val
        const Icon = o.icon
        return (
          <button key={o.val} type="button" disabled={disabled} onClick={() => onChange(o.val)}
                  className={`flex h-9 flex-1 items-center justify-center gap-1 rounded-lg border text-xs font-semibold disabled:opacity-50 ${
                    active ? `${o.color} border-transparent text-white` : 'border-gray-200 bg-white text-gray-500'}`}>
            <Icon className="h-3.5 w-3.5" /> {o.label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * [Entrega] La pantalla del cliente: el checklist ya viene avanzado por el
 * técnico; acá el representante ve el RESUMEN (qué se revisó y qué salió
 * NO OK), pone su nombre y RUT, firma, y listo. La firma cae en el ítem de
 * firma del cliente del acta (ED.09) igual que si la capturara ítem a ítem.
 */
function RevisionClienteModal({ items, equipo, folio, saving, onFirmar, onClose }: {
  items: ChecklistV3Item[]
  equipo: string
  folio: string
  saving: boolean
  onFirmar: (p: { nombre: string; rut: string; firma: string }) => void
  onClose: () => void
}) {
  const [nombre, setNombre] = useState('')
  const [rut, setRut] = useState('')
  const [firma, setFirma] = useState('')
  const respondidos = items.filter((i) => i.resultado && i.resultado !== 'pendiente')
  const noOks = items.filter((i) => i.resultado === 'no_ok')
  const fotos = items.reduce((s, i) => s + (i.foto_urls?.length ?? (i.foto_url ? 1 : 0)), 0)
  const puedeFirmar = !!firma && nombre.trim().length > 2 && rut.trim().length > 6
  return (
    <Modal open onClose={onClose} title="Revisión y firma del cliente">
      <div className="space-y-3">
        <div className="rounded-lg bg-gray-50 px-3 py-2 text-sm">
          <p className="font-semibold">{equipo}</p>
          <p className="text-xs text-gray-500">Acta de entrega · {folio}</p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg border border-green-200 bg-green-50 py-2">
            <p className="text-lg font-bold text-green-700">{respondidos.length - noOks.length}</p>
            <p className="text-[10px] text-green-700">ítems OK</p>
          </div>
          <div className={`rounded-lg border py-2 ${noOks.length ? 'border-red-200 bg-red-50' : 'border-gray-200 bg-gray-50'}`}>
            <p className={`text-lg font-bold ${noOks.length ? 'text-red-700' : 'text-gray-500'}`}>{noOks.length}</p>
            <p className={`text-[10px] ${noOks.length ? 'text-red-700' : 'text-gray-500'}`}>NO OK</p>
          </div>
          <div className="rounded-lg border border-blue-200 bg-blue-50 py-2">
            <p className="text-lg font-bold text-blue-700">{fotos}</p>
            <p className="text-[10px] text-blue-700">fotos</p>
          </div>
        </div>
        {noOks.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-red-700">Observaciones que acepta al recibir:</p>
            {noOks.map((i) => (
              <div key={i.instance_item_id} className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-800">
                <span className="font-mono text-[10px] text-red-500">{i.codigo}</span> {i.descripcion}
                {i.observacion && <span className="block text-[11px] text-red-600">{i.observacion}</span>}
              </div>
            ))}
          </div>
        )}
        <p className="text-[11px] text-gray-500">
          Al firmar, el representante acepta la entrega del equipo en las condiciones
          registradas en este check-list (los detalles y fotos quedan en el acta).
        </p>
        <input value={nombre} onChange={(e) => setNombre(e.target.value)}
               placeholder="Nombre y apellido del representante"
               className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        <input value={rut} onChange={(e) => setRut(e.target.value)}
               placeholder="RUT (ej: 12.345.678-9)"
               className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        <SignaturePad label="Firma del representante" onCapture={setFirma} existingUrl={firma || null} />
        <ModalFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={!puedeFirmar || saving}
                  onClick={() => onFirmar({ nombre, rut, firma })}
                  className="bg-green-600 hover:bg-green-700">
            {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}
            Firmar y aceptar entrega
          </Button>
        </ModalFooter>
      </div>
    </Modal>
  )
}

type ProductoLite = { id: string; codigo: string | null; nombre: string; unidad_medida: string | null }

export type RecursoPrefill = { instanceItemId: string; texto: string }

type MedicionNeum = { pos: string; mm: number | null }
const esItemNeumaticos = (desc: string) => /neum[aá]tic/i.test(desc)

// Profundidad por neumático (MIG203): el mecánico registra los mm de cada posición.
function NeumaticosProfundidad({ item, onSave, saving }: {
  item: ChecklistV3Item
  onSave: (m: MedicionNeum[]) => void
  saving: boolean
}) {
  const guardadas = medicionesNeumaticos(item.mediciones)
  const [abierto, setAbierto] = useState(false)
  const [rows, setRows] = useState<MedicionNeum[]>([])

  function abrir() {
    setRows(guardadas.length > 0 ? guardadas : Array.from({ length: 4 }, (_, i) => ({ pos: `Pos ${i + 1}`, mm: null })))
    setAbierto(true)
  }
  function setMm(i: number, v: string) {
    setRows((p) => p.map((r, j) => j === i ? { ...r, mm: v === '' ? null : Number(v) } : r))
  }
  function guardar() {
    const conDato = rows.filter((r) => r.mm != null)
    if (conDato.length === 0) return
    onSave(rows.map((r, i) => ({ pos: `Pos ${i + 1}`, mm: r.mm })))
    setAbierto(false)
  }

  if (!abierto) {
    return (
      <div className="mt-2">
        {guardadas.length > 0 ? (
          <button onClick={abrir} className="flex flex-wrap items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1.5 text-left">
            {guardadas.map((m, i) => (
              <span key={i} className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                m.mm != null && m.mm < 3 ? 'bg-red-100 text-red-700' : 'bg-white text-blue-800 border border-blue-200'}`}>
                {m.pos}: {m.mm ?? '—'} mm
              </span>
            ))}
            <span className="text-[10px] text-blue-600">editar</span>
          </button>
        ) : (
          <button onClick={abrir}
                  className="flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2 py-1.5 text-[11px] font-semibold text-blue-700">
            <Gauge className="h-3.5 w-3.5" /> Registrar profundidad por neumático
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-blue-200 bg-blue-50/60 p-2.5">
      <p className="text-[11px] font-semibold text-blue-800">Profundidad de cada neumático (mm)</p>
      <div className="grid grid-cols-2 gap-1.5">
        {rows.map((r, i) => (
          <label key={i} className="flex items-center gap-1.5 text-[11px] text-gray-700">
            <span className="w-11 shrink-0">Pos {i + 1}</span>
            <input type="number" inputMode="decimal" min="0" step="0.5"
                   value={r.mm ?? ''} onChange={(e) => setMm(i, e.target.value)}
                   placeholder="mm"
                   className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <button onClick={() => setRows((p) => [...p, { pos: `Pos ${p.length + 1}`, mm: null }])}
                className="rounded-lg border border-blue-300 bg-white px-2 py-1.5 text-[11px] font-semibold text-blue-700">
          + Neumático
        </button>
        {rows.length > 2 && (
          <button onClick={() => setRows((p) => p.slice(0, -1))}
                  className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-[11px] text-gray-600">
            − Quitar
          </button>
        )}
        <button onClick={guardar} disabled={saving || rows.every((r) => r.mm == null)}
                className="ml-auto rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50">
          Guardar
        </button>
        <button onClick={() => setAbierto(false)} className="rounded-lg px-2 py-1.5 text-[11px] text-gray-500">
          Cancelar
        </button>
      </div>
    </div>
  )
}

// ── Medidores del equipo (MIG397) ───────────────────────────────────────────
// Con cuánto uso volvió el equipo. Las columnas existían desde siempre, pero el
// mecánico no tenía dónde escribirlas: se llenaban solas arrastrando el último
// valor o quedaban nulas, y 46 de 120 recepciones quedaron sin ningún medidor.
// De este número salen la próxima preventiva y lo que se le cobra al cliente.
/**
 * [MIG444] Los ítems que no son una verificación.
 *
 * El bloque B11 —cierre de recepción— son siete campos de captura: daños,
 * observaciones del operador, trabajos pedidos, próximo horómetro, tipo de OT,
 * tiempo estimado y firmas. Traían el tipo escrito en su propia descripción,
 * entre paréntesis, porque el modelo no tenía cómo declararlo, así que los siete
 * se respondían con OK / NO OK. Marcar «OK» en «Observaciones del operador que
 * entrega» no significa nada.
 */
function CapturaItem({ it, onGuardar, saving }: {
  it: ChecklistV3Item
  onGuardar: (p: {
    observacion?: string | null; valor_numerico?: number | null; mediciones?: MedicionItem
    resultado?: 'ok'
    firmas?: { campo: 'firma_operador_url' | 'firma_taller_url'; blob: Blob }[]
  }) => void
  saving: boolean
}) {
  const cap: RespuestaCaptura = respuestaCaptura(it.mediciones)
  const [texto, setTexto] = useState(it.observacion ?? '')
  const [numero, setNumero] = useState(it.valor_numerico != null ? String(it.valor_numerico) : '')
  const [fecha, setFecha] = useState(cap.fecha ?? '')
  const [opcion, setOpcion] = useState(cap.opcion ?? '')
  // [MIG496/534] Firma + RUT del cierre (B11.07): firma solo el ejecutor.
  const [rutOp, setRutOp] = useState(cap.rut_operador ?? '')
  // El acta de entrega imprime NOMBRE de quien entrega y quien acepta.
  const [nombreOp, setNombreOp] = useState(cap.nombre_operador ?? '')
  const [firmaOp, setFirmaOp] = useState('')

  // [MIG496] B11.04 se llena solo al guardar los medidores (horómetro + 300 h):
  // cuando el valor llega del servidor, reflejarlo en el input.
  useEffect(() => {
    setNumero(it.valor_numerico != null ? String(it.valor_numerico) : '')
  }, [it.valor_numerico])

  const cls = 'w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm'
  const esProximaPauta = it.codigo === 'B11.04'

  if (it.tipo_respuesta === 'firma') {
    // [MIG534] Manuel: «debería pedir solo la firma del ejecutor, porque
    // después las ve el jefe de taller». La firma del responsable de taller
    // sale de B11: el jefe revisa y aprueba el checklist al verificar.
    const firmadoOp = !!cap.firma_operador_url
    const sucio = !!firmaOp || rutOp !== (cap.rut_operador ?? '') || nombreOp !== (cap.nombre_operador ?? '')
    const guardarFirmas = () => {
      const firmas: { campo: 'firma_operador_url' | 'firma_taller_url'; blob: Blob }[] = []
      if (firmaOp) firmas.push({ campo: 'firma_operador_url', blob: dataUrlToBlob(firmaOp) })
      const completo = !!firmaOp || firmadoOp
      onGuardar({
        mediciones: { ...cap, rut_operador: rutOp.trim() || null, nombre_operador: nombreOp.trim() || null },
        firmas: firmas.length ? firmas : undefined,
        resultado: completo ? 'ok' : undefined,
      })
      setFirmaOp('')
    }
    return (
      <div className="mt-2 space-y-2.5">
        <div className="rounded-lg border border-gray-200 bg-gray-50/60 p-2.5">
          {/* [MIG538] El rótulo es el del ÍTEM: en la entrega firman el técnico
              (ED.08) Y el representante del cliente (ED.09), cada uno en su
              propio recuadro. */}
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-700">
            {it.descripcion}
            {firmadoOp && <span className="flex items-center gap-0.5 text-green-700"><Check className="h-3 w-3" /> firmado</span>}
          </p>
          <input value={nombreOp} onChange={(e) => setNombreOp(e.target.value)}
                 placeholder="Nombre y apellido" inputMode="text"
                 className={cls + ' mt-1.5 max-w-[260px]'} />
          <input value={rutOp} onChange={(e) => setRutOp(e.target.value)}
                 placeholder="RUT (ej: 12.345.678-9)" inputMode="text"
                 className={cls + ' mt-1.5 max-w-[220px]'} />
          <div className="mt-1.5">
            <SignaturePad label="Firma" onCapture={setFirmaOp} existingUrl={cap.firma_operador_url} />
          </div>
        </div>
        <button type="button" disabled={saving || !sucio} onClick={guardarFirmas}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
          Guardar firma y RUT
        </button>
      </div>
    )
  }

  if (it.tipo_respuesta === 'numero') {
    const sucio = numero !== (it.valor_numerico != null ? String(it.valor_numerico) : '')
    return (
      <div className="mt-2">
        {esProximaPauta && (
          <p className="mb-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] text-blue-800">
            Se calcula solo al guardar los medidores: horómetro al recibir + 300 h.
            Corrígelo únicamente si esta pauta dice otra cosa.
          </p>
        )}
        <div className="flex items-center gap-2">
          <input type="number" inputMode="decimal" step="0.1" min="0" value={numero}
                 onChange={(e) => setNumero(e.target.value)}
                 placeholder="0" className={cls + ' max-w-[140px] tabular-nums'} />
          <span className="text-xs text-gray-500">h</span>
          <button type="button" disabled={saving || !sucio}
                  onClick={() => onGuardar({
                    valor_numerico: numero.trim() === '' ? null : Number(numero),
                    resultado: numero.trim() === '' ? undefined : 'ok',
                  })}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
            Guardar
          </button>
        </div>
      </div>
    )
  }

  if (it.tipo_respuesta === 'fecha') {
    const sucio = fecha !== (cap.fecha ?? '')
    return (
      <div className="mt-2 flex items-center gap-2">
        <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className={cls + ' max-w-[190px]'} />
        <button type="button" disabled={saving || !sucio}
                onClick={() => onGuardar({ mediciones: { ...cap, fecha: fecha || null }, resultado: fecha ? 'ok' : undefined })}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
          Guardar
        </button>
      </div>
    )
  }

  if (it.tipo_respuesta === 'seleccion') {
    const sucio = opcion !== (cap.opcion ?? '')
    return (
      <div className="mt-2 flex items-center gap-2">
        <input value={opcion} onChange={(e) => setOpcion(e.target.value)}
               placeholder="OT-XX-XX" className={cls + ' max-w-[190px] font-mono'} />
        <button type="button" disabled={saving || !sucio}
                onClick={() => onGuardar({ mediciones: { ...cap, opcion: opcion.trim() || null }, resultado: opcion.trim() ? 'ok' : undefined })}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
          Guardar
        </button>
      </div>
    )
  }

  // texto
  const sucio = texto !== (it.observacion ?? '')
  return (
    <div className="mt-2">
      <textarea rows={2} value={texto} onChange={(e) => setTexto(e.target.value)}
                placeholder="Escribe acá…" className={cls} />
      <button type="button" disabled={saving || !sucio}
              onClick={() => onGuardar({ observacion: texto.trim() || null, resultado: texto.trim() ? 'ok' : undefined })}
              className="mt-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
        Guardar
      </button>
    </div>
  )
}

function MedidoresSection({ otId, online, onGuardado }: {
  otId: string; online: boolean
  /** [MIG496] Avisa cuando la persona guardó los medidores (para partir el reloj). */
  onGuardado?: () => void
}) {
  const { data: med, isLoading } = useMedidoresOT(otId)
  const guardar = useGuardarMedidores(otId)
  const [hm, setHm] = useState('')
  const [km, setKm] = useState('')
  const [cl, setCl] = useState('')
  const [aviso, setAviso] = useState<string | null>(null)
  const [editando, setEditando] = useState(false)

  useEffect(() => {
    if (!med) return
    setHm(med.horometro != null ? String(med.horometro) : '')
    setKm(med.kilometraje != null ? String(med.kilometraje) : '')
    setCl(med.cuenta_litros != null ? String(med.cuenta_litros) : '')
  }, [med])

  if (isLoading || !med) return null

  const exigeKm = med.exige_kilometraje
  // [MIG471] El cuenta litros del aljibe: totalizador que no se reinicia.
  const exigeCl = med.exige_cuenta_litros
  const falta = med.horometro == null
    || (exigeKm && med.kilometraje == null)
    || (exigeCl && med.cuenta_litros == null)
  // [MIG444] Antes bastaba con que el número EXISTIERA para dar la sección por
  // hecha, y el número lo arrastra el sistema del último valor conocido. Por eso
  // en producción hay 83 checklists con medidores y CERO escritos por alguien:
  // la sección se veía cerrada y nadie escribía nunca la lectura real. Ahora se
  // queda abierta hasta que la confirme una persona — y [MIG496] mientras no la
  // confirme, el checklist entero queda bloqueado y el reloj no parte.
  const cerrado = !falta && med.anotado_por_persona && !editando

  const enviar = (confirmado: boolean) => {
    const hmN = hm.trim() === '' ? null : Number(hm)
    const kmN = km.trim() === '' ? null : Number(km)
    if (hmN == null || Number.isNaN(hmN)) { setAviso('Escribe el horómetro.'); return }
    if (exigeKm && (kmN == null || Number.isNaN(kmN))) { setAviso('Escribe el kilometraje.'); return }
    const clN = cl.trim() === '' ? null : Number(cl)
    if (exigeCl && (clN == null || Number.isNaN(clN))) { setAviso('Escribe el cuenta litros.'); return }
    setAviso(null)
    guardar.mutate({ horometro: hmN, kilometraje: kmN, cuentaLitros: clN, confirmado }, {
      onSuccess: (r) => {
        if (r?.requiere_confirmacion) { setAviso(r.motivo ?? 'Revisa el número.'); return }
        setAviso(null); setEditando(false)
        onGuardado?.()
      },
      onError: (e) => setAviso((e as Error).message),
    })
  }

  return (
    <div className={cerrado
      ? 'rounded-xl border border-gray-200 bg-white p-3'
      : 'rounded-xl border-2 border-amber-400 bg-amber-50 p-3'}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1 text-sm font-semibold">
          <Gauge className="h-4 w-4 text-amber-600" /> Medidores del equipo
        </h2>
        {cerrado && (
          <button type="button" onClick={() => setEditando(true)}
                  className="text-[11px] font-semibold text-blue-600 underline">Corregir</button>
        )}
      </div>

      {cerrado ? (
        <p className="mt-1 text-xs text-gray-600">
          <b className="tabular-nums">{med.horometro}</b> h
          {exigeKm && med.kilometraje != null && <> · <b className="tabular-nums">{med.kilometraje}</b> km</>}
          {exigeCl && med.cuenta_litros != null && <> · <b className="tabular-nums">{med.cuenta_litros}</b> L</>}
          {!med.anotado_por_persona && (
            <span className="ml-1 text-amber-700">· lo trajo el sistema, confírmalo</span>
          )}
        </p>
      ) : (
        <>
          <p className="mt-1 text-[11px] text-amber-900">
            {falta
              ? 'Anótalos antes de empezar. De acá sale cuándo toca la próxima mantención.'
              : 'Estos números los trajo el sistema del último dato conocido. Confirma la lectura real del equipo.'}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="text-[11px] font-medium text-gray-700">
              Horómetro (h)
              <input type="number" inputMode="decimal" step="0.1" min="0" value={hm}
                     onChange={(e) => setHm(e.target.value)}
                     className="mt-0.5 w-full rounded-lg border border-gray-300 px-2 py-2 text-base tabular-nums"
                     placeholder="0.0" />
            </label>
            {exigeKm && (
              <label className="text-[11px] font-medium text-gray-700">
                Kilometraje (km)
                <input type="number" inputMode="decimal" step="0.1" min="0" value={km}
                       onChange={(e) => setKm(e.target.value)}
                       className="mt-0.5 w-full rounded-lg border border-gray-300 px-2 py-2 text-base tabular-nums"
                       placeholder="0.0" />
              </label>
            )}
            {exigeCl && (
              <label className="col-span-2 text-[11px] font-medium text-gray-700">
                Cuenta litros (L)
                <input type="number" inputMode="decimal" step="1" min="0" value={cl}
                       onChange={(e) => setCl(e.target.value)}
                       className="mt-0.5 w-full rounded-lg border border-gray-300 px-2 py-2 text-base tabular-nums"
                       placeholder="0" />
                <span className="mt-0.5 block font-normal text-[10px] text-gray-500">
                  El totalizador del surtidor, el que no se reinicia. Anota el número tal
                  como aparece.
                </span>
              </label>
            )}
          </div>
          {aviso && (
            <p className="mt-2 rounded-lg bg-white px-2 py-1.5 text-[11px] font-medium text-red-700">
              {aviso}
              {guardar.data?.requiere_confirmacion && (
                <button type="button" onClick={() => enviar(true)}
                        className="ml-2 rounded bg-red-600 px-2 py-0.5 text-white">
                  Es correcto, guardar igual
                </button>
              )}
            </p>
          )}
          <button type="button" disabled={guardar.isPending}
                  onClick={() => enviar(false)}
                  className="mt-2 w-full rounded-lg bg-amber-700 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
            {guardar.isPending ? 'Guardando…' : 'Guardar medidores'}
          </button>
          {!online && (
            <p className="mt-1 text-[11px] text-amber-800">
              Sin señal: se guardan en el teléfono y suben solos con señal. El checklist se abre igual.
            </p>
          )}
        </>
      )}
    </div>
  )
}

// Repuestos y materiales que el mecánico pide para reparar (los valida el jefe).
function RecursosSection({ otId, online, prefill, onPrefillConsumido }: {
  otId: string; online: boolean
  prefill?: RecursoPrefill | null
  onPrefillConsumido?: () => void
}) {
  const { data: recursos } = useRecursosOT(otId)
  const solicitar = useSolicitarRecurso(otId)
  const [abierto, setAbierto] = useState(false)
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState<ProductoLite[]>([])
  const [prod, setProd] = useState<ProductoLite | null>(null)
  const [cantidad, setCantidad] = useState('')
  const [comentario, setComentario] = useState('')
  // Hallazgo NO OK que motiva el pedido (amarra el pedido a la NC)
  const [itemRef, setItemRef] = useState<string | null>(null)
  const [itemTexto, setItemTexto] = useState('')
  const seccionRef = useRef<HTMLDivElement | null>(null)

  // "Pedir repuesto" desde un ítem NO OK: abre el formulario amarrado al hallazgo.
  useEffect(() => {
    if (!prefill) return
    setAbierto(true)
    setItemRef(prefill.instanceItemId)
    setItemTexto(prefill.texto)
    seccionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    onPrefillConsumido?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill])
  // Fotos del repuesto (clave cuando la pieza no existe en bodega y hay que comprarla)
  const [fotos, setFotos] = useState<{ file: File; url: string }[]>([])
  const fotoRef = useRef<HTMLInputElement | null>(null)

  function agregarFoto(f: File) {
    setFotos((p) => (p.length >= 3 ? p : [...p, { file: f, url: URL.createObjectURL(f) }]))
  }
  function quitarFoto(i: number) {
    setFotos((p) => { URL.revokeObjectURL(p[i].url); return p.filter((_, j) => j !== i) })
  }

  // Búsqueda en el catálogo de bodega (solo online; sin conexión va texto libre).
  useEffect(() => {
    if (!online || prod || q.trim().length < 2) { setResultados([]); return }
    const t = setTimeout(async () => {
      try {
        const { data } = await buscarProductos(q, 8)
        setResultados((data ?? []) as ProductoLite[])
      } catch { setResultados([]) }
    }, 300)
    return () => clearTimeout(t)
  }, [q, online, prod])

  const puedesPedir = Number(cantidad) > 0 && (prod !== null || q.trim().length >= 3)

  function pedir() {
    if (!puedesPedir) return
    const nombre = typeof window !== 'undefined' ? localStorage.getItem('taller-mecanico') : null
    solicitar.mutate({
      productoId: prod?.id ?? null,
      productoNombre: prod?.nombre ?? null,
      descripcion: prod ? null : q.trim(),
      unidad: prod?.unidad_medida ?? null,
      cantidad: Number(cantidad),
      comentario: comentario.trim() || (itemTexto ? `Hallazgo: ${itemTexto}` : null),
      solicitadoNombre: nombre,
      fotos: fotos.map((f) => f.file),
      instanceItemId: itemRef,
    }, {
      onSuccess: () => {
        fotos.forEach((f) => URL.revokeObjectURL(f.url))
        setQ(''); setProd(null); setCantidad(''); setComentario(''); setFotos([])
        setItemRef(null); setItemTexto(''); setAbierto(false)
      },
    })
  }

  const lista = recursos ?? []

  return (
    <div ref={seccionRef} className="rounded-xl border border-gray-200 bg-white p-3">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-800">
          <Package className="h-4 w-4 text-orange-600" /> Repuestos y materiales
          {lista.length > 0 && <span className="text-xs font-normal text-gray-500">({lista.length})</span>}
        </h2>
        <button onClick={() => setAbierto((v) => !v)}
                className="flex items-center gap-1 rounded-lg bg-orange-700 px-2.5 py-1.5 text-xs font-semibold text-white">
          <Plus className="h-3.5 w-3.5" /> Pedir
        </button>
      </div>

      {lista.length === 0 && !abierto && (
        <p className="mt-2 text-xs text-gray-500">¿Necesitas repuestos para reparar? Pídelos aquí y el jefe los valida.</p>
      )}

      {lista.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {lista.map((r) => {
            const chip = RECURSO_ESTADO_LABEL[r.estado]
            return (
              <div key={r.id} className="rounded-lg border border-gray-100 bg-gray-50 px-2.5 py-2">
                <div className="flex items-center gap-2">
                  <span className="flex-1 text-xs font-medium text-gray-800">
                    {r.producto_nombre ?? r.descripcion}
                  </span>
                  <span className="text-xs text-gray-600 whitespace-nowrap">
                    {r.cantidad_aprobada ?? r.cantidad} {r.unidad ?? 'un'}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${chip.cls}`}>
                    {chip.label}{r.estado === 'en_vale' && r.ticket_folio ? ` · ${r.ticket_folio}` : ''}
                  </span>
                </div>
                {r.estado === 'aprobado' && r.cantidad_aprobada != null && r.cantidad_aprobada !== r.cantidad && (
                  <p className="mt-0.5 text-[10px] text-gray-500">Pediste {r.cantidad}, el jefe aprobó {r.cantidad_aprobada}</p>
                )}
                {r.nota_jefe && <p className="mt-0.5 text-[10px] italic text-gray-500">Jefe: «{r.nota_jefe}»</p>}
                {(r.fotos?.length ?? 0) > 0 && (
                  <div className="mt-1.5 flex gap-1.5">
                    {(r.fotos ?? []).map((url, i) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={i} src={url} alt={`foto ${i + 1}`}
                           onClick={() => window.open(url, '_blank')}
                           className="h-12 w-12 rounded-lg border object-cover" />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {abierto && (
        <div className="mt-3 space-y-2 border-t border-gray-100 pt-3">
          {itemRef && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="flex-1">Pedido por hallazgo NO OK: <b>{itemTexto}</b></span>
              <button onClick={() => { setItemRef(null); setItemTexto('') }} className="text-amber-700">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {prod ? (
            <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-2.5 py-2 text-xs">
              <span className="flex-1 font-medium text-green-800">{prod.nombre}</span>
              {prod.unidad_medida && <span className="text-green-700">{prod.unidad_medida}</span>}
              <button onClick={() => { setProd(null); setQ('') }} className="text-green-700"><X className="h-3.5 w-3.5" /></button>
            </div>
          ) : (
            <div>
              <input type="text" value={q} onChange={(e) => setQ(e.target.value)}
                     placeholder={online ? 'Busca en bodega o describe lo que necesitas…' : 'Sin conexión: describe lo que necesitas…'}
                     className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
              {resultados.length > 0 && (
                <div className="mt-1 overflow-hidden rounded-lg border border-gray-200">
                  {resultados.map((p) => (
                    <button key={p.id} onClick={() => { setProd(p); setResultados([]) }}
                            className="flex w-full items-center gap-2 border-b border-gray-100 bg-white px-2.5 py-2 text-left text-xs last:border-0 active:bg-gray-50">
                      <span className="flex-1">{p.nombre}</span>
                      {p.codigo && <span className="font-mono text-[10px] text-gray-500">{p.codigo}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="flex gap-2">
            <input type="number" inputMode="decimal" min="0" value={cantidad}
                   onChange={(e) => setCantidad(e.target.value)} placeholder="Cantidad"
                   className="w-28 rounded-lg border border-gray-200 px-3 py-2 text-sm" />
            <input type="text" value={comentario} onChange={(e) => setComentario(e.target.value)}
                   placeholder="Comentario (opcional)"
                   className="flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm" />
          </div>

          {/* Fotos del repuesto: sirven cuando la pieza no existe en bodega y hay que comprarla */}
          <div className="flex items-center gap-2">
            {fotos.map((f, i) => (
              <div key={f.url} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.url} alt={`foto ${i + 1}`} className="h-14 w-14 rounded-lg border object-cover" />
                <button onClick={() => quitarFoto(i)}
                        className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-white">
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            {fotos.length < 3 && (
              <button onClick={() => fotoRef.current?.click()}
                      className="flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-gray-300 text-gray-500">
                <Camera className="h-4 w-4" />
                <span className="text-[9px]">Foto</span>
              </button>
            )}
            <input ref={fotoRef} type="file" accept="image/*" capture="environment" className="hidden"
                   onChange={(e) => { const f = e.target.files?.[0]; if (f) agregarFoto(f); e.target.value = '' }} />
            {fotos.length === 0 && (
              <span className="text-[10px] text-gray-500">Foto de la pieza (útil si no existe en bodega)</span>
            )}
          </div>

          <button onClick={pedir} disabled={!puedesPedir || solicitar.isPending}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-orange-700 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
            {solicitar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Package className="h-4 w-4" />}
            Pedir al jefe de taller
          </button>
          {solicitar.isError && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              No se pudo enviar: {(solicitar.error as Error).message}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

// Notas con foto del operador como anexo de la OT (las ve el jefe). MIG249.
function NotasSection({ otId }: { otId: string }) {
  const { data: notas } = useNotasOT(otId)
  const agregar = useAgregarNota(otId)
  const [abierto, setAbierto] = useState(false)
  const [texto, setTexto] = useState('')
  const [fotos, setFotos] = useState<{ file: File; url: string }[]>([])
  const fotoRef = useRef<HTMLInputElement | null>(null)

  function addFotos(files: File[]) {
    setFotos((p) => [...p, ...files.map((f) => ({ file: f, url: URL.createObjectURL(f) }))].slice(0, 5))
  }
  function quitarFoto(i: number) {
    setFotos((p) => { URL.revokeObjectURL(p[i].url); return p.filter((_, j) => j !== i) })
  }

  function guardar() {
    if (!texto.trim()) return
    const nombre = typeof window !== 'undefined' ? localStorage.getItem('taller-mecanico') : null
    agregar.mutate(
      { texto: texto.trim(), autor: nombre, fotos: fotos.map((f) => f.file) },
      { onSuccess: () => {
          fotos.forEach((f) => URL.revokeObjectURL(f.url))
          setTexto(''); setFotos([]); setAbierto(false)
        } },
    )
  }

  const lista = notas ?? []

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-800">
          <StickyNote className="h-4 w-4 text-blue-600" /> Notas / anexos
          {lista.length > 0 && <span className="text-xs font-normal text-gray-500">({lista.length})</span>}
        </h2>
        <button onClick={() => setAbierto((v) => !v)}
                className="flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white">
          <Plus className="h-3.5 w-3.5" /> Nota
        </button>
      </div>

      {lista.length === 0 && !abierto && (
        <p className="mt-2 text-xs text-gray-500">¿Se escapó algo del checklist? Deja una nota con foto para el jefe de taller.</p>
      )}

      {abierto && (
        <div className="mt-2 space-y-2 rounded-lg border border-blue-100 bg-blue-50/50 p-2">
          <textarea
            value={texto} onChange={(e) => setTexto(e.target.value)}
            placeholder="Escribe la nota (lo que viste, un detalle, una observación…)"
            className="min-h-[70px] w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" maxLength={1000} />
          {fotos.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {fotos.map((f, i) => (
                <div key={i} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f.url} alt={`foto ${i + 1}`} className="h-16 w-16 rounded-lg border object-cover" />
                  <button onClick={() => quitarFoto(i)}
                          className="absolute -right-1.5 -top-1.5 rounded-full bg-white p-0.5 shadow border">
                    <X className="h-3 w-3 text-gray-600" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => fotoRef.current?.click()}
                    className="flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-600">
              <Camera className="h-3.5 w-3.5" /> Foto{fotos.length ? ` (${fotos.length})` : ''}
            </button>
            <input ref={fotoRef} type="file" accept="image/*,video/*" multiple className="hidden"
                   onChange={(e) => { const fs = Array.from(e.target.files ?? []) as File[]; if (fs.length) addFotos(fs); e.target.value = '' }} />
            <button onClick={guardar} disabled={!texto.trim() || agregar.isPending}
                    className="ml-auto flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
              {agregar.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Guardar
            </button>
          </div>
        </div>
      )}

      {lista.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {lista.map((n) => (
            <div key={n.id} className="rounded-lg border border-gray-100 bg-gray-50 px-2.5 py-2">
              <p className="text-xs text-gray-800 whitespace-pre-wrap">{n.texto}</p>
              {n.fotos.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {n.fotos.map((url, i) => {
                    const esVideo = /\.(mp4|mov|webm|m4v|3gp)(\?|$)/i.test(url)
                    return esVideo ? (
                      <video key={i} src={url} controls className="h-12 w-12 rounded-lg border object-cover" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={i} src={url} alt={`foto ${i + 1}`} onClick={() => window.open(url, '_blank')}
                           className="h-12 w-12 rounded-lg border object-cover" />
                    )
                  })}
                </div>
              )}
              <p className="mt-0.5 text-[10px] text-gray-500">
                {n.autor ? `${n.autor} · ` : ''}{new Date(n.created_at).toLocaleString('es-CL')}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Lo que sigue en el teléfono sin llegar al servidor. En la app las fotos
 * pendientes se ven igual que las subidas (se muestran desde el teléfono), así
 * que si la subida rebota nadie se entera — y en el PC no aparece nada.
 * OT-202609-00037 (iPhone, 2026-09-17) fue exactamente eso.
 */
function PendientesSubida({ otId, items }: { otId: string; items: ChecklistV3Item[] }) {
  const { data: pend = [] } = usePendientesOT(otId)
  const sync = useSyncTaller()
  const descartar = useDescartarPendiente(otId)
  const [confirmar, setConfirmar] = useState<string | null>(null)
  if (pend.length === 0) return null

  const fotos = pend.reduce((n, p) => n + (p.fotos_blob_ids?.length ?? (p.foto_blob_id ? 1 : 0)), 0)
  const errores = pend.filter((p) => p.sync_status === 'error')
  const nombreItem = (id?: string) => {
    const it = items.find((i) => i.instance_item_id === id)
    return it ? `${it.codigo ? `${it.codigo} · ` : ''}${it.descripcion}` : 'Cambio de la OT'
  }

  return (
    <div className={`rounded-xl border p-3 text-sm ${errores.length ? 'border-red-300 bg-red-50' : 'border-amber-300 bg-amber-50'}`}>
      <div className="flex items-start gap-2">
        <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${errores.length ? 'text-red-600' : 'text-amber-600'}`} />
        <div className="min-w-0 flex-1">
          <p className={`font-semibold ${errores.length ? 'text-red-800' : 'text-amber-800'}`}>
            {pend.length} cambio{pend.length === 1 ? '' : 's'}{fotos ? ` (${fotos} foto${fotos === 1 ? '' : 's'})` : ''} todavía en este teléfono
          </p>
          <p className="text-xs text-gray-600">
            No han llegado al sistema: en el PC no se ven. No cierres sesión ni borres los datos del navegador hasta que suban.
          </p>
        </div>
      </div>
      {errores.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {errores.map((p) => (
            <li key={p.local_id} className="rounded-lg border border-red-200 bg-white px-2.5 py-2 text-xs">
              <div className="font-medium text-gray-800">{p.kind === 'medidores' ? 'Medidores del equipo' : nombreItem(p.instance_item_id)}</div>
              <div className="mt-0.5 break-words text-red-700">{p.last_error ?? 'Error desconocido'}</div>
              <div className="mt-1.5 flex justify-end">
                {confirmar === p.local_id ? (
                  <span className="flex items-center gap-2">
                    <span className="text-gray-600">¿Descartar? Se pierde lo que no subió.</span>
                    <button type="button" onClick={() => { descartar.mutate(p.local_id); setConfirmar(null) }}
                            className="rounded-md bg-red-600 px-2 py-1 font-semibold text-white">Sí, descartar</button>
                    <button type="button" onClick={() => setConfirmar(null)} className="px-1 text-gray-500">No</button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setConfirmar(p.local_id)} className="text-gray-500 underline">Descartar</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => sync.mutate()} disabled={sync.isPending}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-gray-900 py-2 text-xs font-semibold text-white disabled:opacity-50">
        {sync.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        Subir ahora
      </button>
    </div>
  )
}

export default function MecanicoOTPage() {
  useAutoSyncTaller()
  const params = useParams()
  const otId = params?.id as string
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const online = useNetworkStatus()

  const { data: ots } = useMecanicoOTs()
  const ot = useMemo(() => (ots ?? []).find((o) => o.ot_id === otId), [ots, otId])
  const { data: items, isLoading } = useMecanicoChecklist(otId)
  const marcar = useMarcarItem(otId)
  const quitarFoto = useQuitarFotoItem(otId)
  const timing = useTimingMecanico(otId)
  // [MIG496] Sin medidores guardados POR UNA PERSONA no se toca ninguna tarea:
  // de ese número salen la próxima pauta y lo que se cobra. Y al guardarlos,
  // el reloj de la jornada parte solo. (Si la consulta no cargó —p.ej. sin
  // señal— no se bloquea: bloquear a ciegas dejaría inutilizable el offline.)
  const { data: med } = useMedidoresOT(otId)
  const medidoresPendientes = !!med && (
    med.horometro == null
    || (med.exige_kilometraje && med.kilometraje == null)
    || (med.exige_cuenta_litros && med.cuenta_litros == null)
    || !med.anotado_por_persona
  )

  const [observations, setObservations] = useState<Record<string, string>>({})
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const [finalizar, setFinalizar] = useState(false)
  // [MIG472] Cerrar con tareas pendientes se puede, explicando por qué.
  const [motivoPend, setMotivoPend] = useState('')
  const [firma, setFirma] = useState('')
  const [conObs, setConObs] = useState(false)
  const [obsFin, setObsFin] = useState('')

  const estado = ot?.ot_estado ?? 'asignada'
  // La vista solo trae OTs activas liberadas: si la lista cargó y esta OT ya
  // no viene, es porque quedó finalizada/cerrada (p.ej. desde otro equipo).
  const otNoDisponible = ots !== undefined && !ot

  const visibles = (items ?? []).filter((i) => !i.excluido)
  const grupos = useMemo(() => {
    const g: { bloque: string; items: ChecklistV3Item[] }[] = []
    for (const it of visibles) {
      let x = g.find((y) => y.bloque === it.bloque)
      if (!x) { x = { bloque: it.bloque, items: [] }; g.push(x) }
      x.items.push(it)
    }
    // [07-09] Manuel: «el cierre y responsabilidades SIEMPRE abajo, porque
    // como están confunden». El cierre se firma al final del trabajo: va al
    // final de la lista, pase lo que pase con el orden de los demás bloques.
    const esCierre = (b: string) => b.toLowerCase().includes('cierre')
    return [...g.filter((x) => !esCierre(x.bloque)), ...g.filter((x) => esCierre(x.bloque))]
  }, [visibles])

  // Bloques abiertos (colapsables). Arrancan COLAPSADOS para no mostrar un mar
  // de tareas: el operador abre el bloque que va a trabajar. Al abrir la OT se
  // despliega el primer bloque con tareas pendientes para no partir en blanco.
  const [bloquesAbiertos, setBloquesAbiertos] = useState<Set<string>>(new Set())
  const [autoAbierto, setAutoAbierto] = useState(false)
  useEffect(() => {
    if (autoAbierto || grupos.length === 0) return
    const primerPendiente = grupos.find((g) =>
      g.items.some((i) => !i.resultado || i.resultado === 'pendiente'))
    setBloquesAbiertos(new Set([(primerPendiente ?? grupos[0]).bloque]))
    setAutoAbierto(true)
  }, [grupos, autoAbierto])
  function toggleBloque(bloque: string) {
    setBloquesAbiertos((prev) => {
      const next = new Set(prev)
      if (next.has(bloque)) next.delete(bloque)
      else next.add(bloque)
      return next
    })
  }

  const total = visibles.length
  const hechos = visibles.filter((i) => i.resultado && i.resultado !== 'pendiente').length
  const pendientesOblig = visibles.filter((i) => i.obligatorio && (!i.resultado || i.resultado === 'pendiente')).length
  // Hallazgos NO OK sin foto: bloquean pausar/finalizar (la NC nace con foto).
  const noOkSinFoto = visibles.filter((i) => i.resultado === 'no_ok' && !i.foto_url).length
  // [MIG544] En la entrega en arriendo la foto del ítem es la defensa del
  // recobro: todo ítem con cámara debe llevar foto (N/A queda exento). La BD
  // rebota igual; acá se avisa antes y con los códigos.
  const esEntrega = visibles.some((i) => (i.bloque ?? '').includes('entrega'))
  const fotosEntrega = esEntrega
    ? visibles.filter((i) => i.requiere_foto && !i.foto_url && i.resultado !== 'na')
    : []
  // [Entrega] El checklist se deja AVANZADO (tareas, fotos y firma del técnico,
  // días antes si hace falta — la OT queda pausada). Cuando el cliente llega,
  // solo revisa el resumen y firma: ese paso es este botón/modal. La firma del
  // cliente es el ÚLTIMO ítem de firma del acta (ED.09).
  const firmasEntrega = esEntrega
    ? visibles.filter((i) => i.tipo_respuesta === 'firma')
        .sort((a, b) => (a.bloque_orden - b.bloque_orden) || (a.orden - b.orden))
    : []
  const itemFirmaCliente = firmasEntrega.length > 1 ? firmasEntrega[firmasEntrega.length - 1] : undefined
  const clienteFirmado = itemFirmaCliente?.resultado === 'ok'
  const faltanCliente = itemFirmaCliente
    ? visibles.filter((i) => i.instance_item_id !== itemFirmaCliente.instance_item_id
        && i.obligatorio && (!i.resultado || i.resultado === 'pendiente')).length
    : 0
  const listoParaCliente = !!itemFirmaCliente && !clienteFirmado
    && faltanCliente === 0 && fotosEntrega.length === 0
  const [revCliente, setRevCliente] = useState(false)
  function firmarCliente(p: { nombre: string; rut: string; firma: string }) {
    if (!itemFirmaCliente) return
    const cap = respuestaCaptura(itemFirmaCliente.mediciones)
    marcar.mutate({
      instanceItemId: itemFirmaCliente.instance_item_id,
      instanceId: itemFirmaCliente.instance_id,
      mediciones: { ...cap, rut_operador: p.rut.trim() || null, nombre_operador: p.nombre.trim() || null },
      firmas: [{ campo: 'firma_operador_url', blob: dataUrlToBlob(p.firma) }],
      resultado: 'ok',
    }, { onSuccess: () => setRevCliente(false) })
  }
  const [warnFoto, setWarnFoto] = useState(false)
  // [MIG745] Puntos de retención sin firmar: la OT no se finaliza (aviso antes de firmar).
  const { data: prData } = usePuntosRetencionOT(otId)
  const prAbiertos = (prData?.filas ?? []).filter((p) => PR_ABIERTOS.includes(p.estado))
  const [warnPR, setWarnPR] = useState(false)
  const irAPuntos = () => document.getElementById('puntos-retencion')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const [sinNombre, setSinNombre] = useState(false)
  // [MIG672] Pausar pregunta por qué (un toque).
  const [pidePausa, setPidePausa] = useState(false)
  // [MIG677] Al finalizar: «qué encontré y qué hice» alimenta al Copiloto.
  const [casoSintoma, setCasoSintoma] = useState('')
  const [casoCausa, setCasoCausa] = useState('')
  const [casoHecho, setCasoHecho] = useState('')
  const [prefillRecurso, setPrefillRecurso] = useState<RecursoPrefill | null>(null)

  /**
   * [MIG448] Quién está poniendo el tiempo.
   *
   * Los nueve técnicos comparten la cuenta del taller, así que el usuario
   * autenticado es el mismo para todos. El nombre que cada uno elige en la
   * portada («Soy: Joel Coo») vive en el localStorage de su teléfono y hasta
   * ahora no llegaba a ninguna parte. Acá se resuelve contra el catálogo y
   * viaja con el reloj: es lo que después permite repartir el bono.
   */
  const { data: tecnicos } = useQuery({
    queryKey: ['taller-tecnicos-activos'],
    // [22-11-2026] Guardado en el teléfono: tras reiniciar sin señal no había
    // lista → sin «tu nombre» no se podía iniciar, y pausar paraba a toda la cuadrilla.
    queryFn: () => conRespaldo('taller:tecnicos', getTecnicosActivos),
    networkMode: 'always',
    staleTime: 30 * 60_000,
  })
  const tecnicoId = useMemo(() => {
    if (typeof window === 'undefined') return null
    const elegido = (localStorage.getItem('taller-mecanico') ?? '').trim().toLowerCase()
    if (!elegido || !tecnicos?.length) return null
    const primer = elegido.split(/\s+/)[0] ?? ''
    const t = tecnicos.find((x) => x.nombre.toLowerCase() === elegido)
      ?? tecnicos.find((x) => x.nombre.toLowerCase().split(/\s+/)[0] === primer)
    return t?.id ?? null
  }, [tecnicos])

  /**
   * [MIG624] Cada mecánico de la cuadrilla tiene su propio reloj. Los botones
   * siguen al de quien tiene el teléfono, no al estado de la OT: si un
   * compañero ya está trabajando, a este le toca «Sumarme», no «Pausar».
   */
  const relojes = ot?.relojes ?? []
  const miReloj = tecnicoId ? relojes.find((r) => r.tecnico_id === tecnicoId) : undefined
  const companeros = relojes.filter((r) => !tecnicoId || r.tecnico_id !== tecnicoId)
  const otAbierta = estado === 'en_ejecucion' || estado === 'pausada'
  // Sin nombre elegido no se sabe cuál es «mi» reloj: se usa el de la OT.
  const yoTrabajando = tecnicoId ? miReloj?.estado === 'en_ejecucion' : estado === 'en_ejecucion'

  function doTiming(accion: 'iniciar' | 'pausar') {
    if (accion === 'pausar' && noOkSinFoto > 0) { setWarnFoto(true); return }
    // [MIG461] El taller entra con una cuenta compartida, así que la sesión no
    // dice quién trabaja. Sin nombre elegido el RPC rechaza el inicio; conviene
    // decirlo acá y no dejar que el mecánico se lleve un error crudo.
    if (accion === 'iniciar' && !tecnicoId) { setSinNombre(true); return }
    setSinNombre(false)
    setWarnFoto(false)
    if (accion === 'pausar') { setPidePausa(true); return }
    timing.reset()
    timing.mutate({ accion, userId, tecnicoId })
  }
  function pausarCon(motivoTipo: string, texto: string | null) {
    setPidePausa(false)
    timing.reset()
    timing.mutate({ accion: 'pausar', userId, tecnicoId, motivoTipo, observaciones: texto })
  }
  // [MIG472] El backend contesta «faltan N tareas» en vez de negarse en seco.
  // [22-11-2026] El motivo se pide ANTES (también sin señal). Antes solo lo pedía
  // el servidor al sincronizar: sin señal la OT salía de la lista y el cierre
  // quedaba trabado en la cola, sin forma de explicarlo.
  const pidePendientes = pendientesOblig > 0 || (timing.isError && (timing.error as Error).name === 'PENDIENTES')

  function abrirFinalizar() {
    if (prAbiertos.length > 0) { setWarnPR(true); irAPuntos(); return }
    if (noOkSinFoto > 0 || fotosEntrega.length > 0) { setWarnFoto(true); return }
    setWarnFoto(false)
    // Limpiar el error de una acción anterior (p.ej. un pausar fallido) para
    // que no aparezca dentro del modal como "No se pudo finalizar".
    timing.reset()
    setFirma(''); setConObs(false); setObsFin(''); setFinalizar(true)
    // [MIG677] El borrador sale de la misma OT: lo que salió NO OK u observado.
    setCasoSintoma(visibles
      .filter((i) => i.resultado === 'no_ok' || i.observado)
      .slice(0, 5)
      .map((i) => `${i.descripcion}${(observations[i.instance_item_id] ?? i.observacion) ? ` (${observations[i.instance_item_id] ?? i.observacion})` : ''}`)
      .join('; '))
    setCasoCausa(''); setCasoHecho('')
  }
  function confirmFinalizar() {
    if (!firma) return
    timing.mutate(
      {
        accion: 'finalizar', userId, firma: dataUrlToBlob(firma),
        conObservaciones: conObs, observaciones: obsFin.trim() || null,
        // [MIG472] Sólo viaja si el mecánico ya explicó por qué quedan tareas
        // sin hacer. Sin motivo, el sistema vuelve a preguntar.
        motivoPendientes: motivoPend.trim() || null,
      },
      {
        onSuccess: () => {
          setFinalizar(false); setMotivoPend('')
          // [MIG677] Nunca bloquea el cierre: si falla o no hay señal, la OT queda igual.
          if (online && casoCausa.trim().length >= 5 && casoHecho.trim().length >= 5) {
            crearCasoDesdeOT({ otId, sintoma: casoSintoma.trim(), causa: casoCausa.trim(), reparacion: casoHecho.trim() })
              .catch((e) => console.warn('[copiloto] caso desde OT no se guardó', e))
          }
        },
      },
    )
  }

  function setResultado(it: ChecklistV3Item, v: Respuesta) {
    // [MIG673] OBS se guarda como OK + marca; cualquier otra respuesta quita la marca.
    if (v === 'obs') {
      marcar.mutate({ instanceItemId: it.instance_item_id, instanceId: it.instance_id, resultado: 'ok', observado: true })
      return
    }
    marcar.mutate({
      instanceItemId: it.instance_item_id, instanceId: it.instance_id, resultado: v,
      ...(it.observado ? { observado: false } : {}),
    })
  }
  function saveObs(it: ChecklistV3Item) {
    const o = observations[it.instance_item_id]
    if (o === undefined || o === (it.observacion ?? '')) return
    marcar.mutate({ instanceItemId: it.instance_item_id, instanceId: it.instance_id, observacion: o })
  }
  function onPhoto(it: ChecklistV3Item, files: File[]) {
    if (files.length) marcar.mutate({ instanceItemId: it.instance_item_id, instanceId: it.instance_id, files })
  }

  return (
    <div className="p-3 space-y-3">
      <div className="flex items-center justify-between">
        <Link href="/m/taller" className="inline-flex items-center gap-1 text-sm text-gray-500">
          <ArrowLeft className="h-4 w-4" /> Mis OTs
        </Link>
        {/* Copiloto Técnico: diagnóstico con manuales + historial del equipo */}
        {ot?.activo_id && (
          <Link
            href={`/m/taller/copiloto?ot=${ot.ot_id}&activo=${ot.activo_id}&equipo=${encodeURIComponent(ot.activo_patente ?? ot.activo_codigo ?? '')}`}
            className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">
            <Bot className="h-3.5 w-3.5" /> Copiloto
          </Link>
        )}
      </div>

      <PendientesSubida otId={otId} items={items ?? []} />

      {ot?.activo_id && (
        <AntecedentesOT otId={otId} activoId={ot.activo_id} online={online}
                        equipo={ot.activo_patente ?? ot.activo_codigo ?? ''} />
      )}

      {/* Cabecera */}
      <div className="rounded-xl border border-gray-200 bg-white p-3">
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm font-bold">{ot?.ot_folio ?? '…'}</span>
          {!online && <span className="ml-auto flex items-center gap-1 text-[11px] text-amber-700"><WifiOff className="h-3.5 w-3.5" /> sin conexión</span>}
        </div>
        <div className="mt-1 text-sm font-medium text-gray-800">
          {ot?.activo_codigo} {ot?.activo_patente && <span className="text-gray-500">· {ot.activo_patente}</span>}
        </div>
        <div className="text-xs text-gray-500">{ot?.activo_nombre}</div>
        {/* [MIG496] El compromiso del plan es un DATO, no una pregunta del
            checklist: horas de la visita (MIG493) y último día planificado. */}
        {(() => {
          const horas = ot?.horas_planificadas
            ?? (ot?.tiempo_estimado_total_min != null && ot.tiempo_estimado_total_min > 0
                ? Math.round(ot.tiempo_estimado_total_min / 6) / 10 : null)
          const fecha = ot?.fecha_entrega_plan ?? ot?.fecha_programada
          if (horas == null && !fecha) return null
          const fmt = (d: string) =>
            new Date(d.includes('T') ? d : `${d}T00:00:00`).toLocaleDateString('es-CL')
          return (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-800">
              {horas != null && (
                <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> {horas} HH comprometidas</span>
              )}
              {fecha && <span>Entrega: {fmt(fecha)}</span>}
            </div>
          )
        })()}
        <div className="mt-2 flex items-center gap-2 text-xs text-gray-600">
          <span className="font-semibold">{hechos}/{total} tareas</span>
          {total > 0 && (
            <div className="h-1.5 flex-1 rounded-full bg-gray-100">
              <div className="h-1.5 rounded-full bg-orange-500" style={{ width: `${Math.min(100, Math.round((hechos / total) * 100))}%` }} />
            </div>
          )}
        </div>
      </div>

      {/* [MIG745] Aviso junto a Finalizar: falta la firma de Calidad */}
      {!otNoDisponible && prAbiertos.length > 0 && (estado === 'en_ejecucion' || estado === 'pausada') && (
        <button type="button" onClick={irAPuntos}
          className={`w-full rounded-xl border-2 px-3 py-2.5 text-left text-sm font-semibold ${warnPR ? 'border-red-500 bg-red-50 text-red-800' : 'border-amber-400 bg-amber-50 text-amber-900'}`}>
          🔒 Falta la firma de Calidad: {prAbiertos.map((p) => p.nombre).join(', ')}.
          <span className="block text-xs font-normal">
            {prAbiertos.some((p) => p.estado === 'rechazado') ? 'Calidad rechazó un punto: corrígelo y vuelve a pedir la inspección. '
              : prAbiertos.every((p) => p.estado === 'solicitado') ? 'Inspección pedida: espera a Calidad. '
              : 'Al terminar ese trabajo, pide la inspección. '}
            Toca aquí para verlo.
          </span>
        </button>
      )}

      {/* Cronómetro de jornada */}
      {otNoDisponible ? (
        <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700">
          Esta OT ya no está entre tus OTs activas: probablemente ya fue finalizada.
          Vuelve a «Mis OTs» para ver tu trabajo pendiente.
        </p>
      ) : (
      <div className="flex gap-2">
        {estado === 'asignada' && (
          <button onClick={() => doTiming('iniciar')} disabled={timing.isPending || medidoresPendientes}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-green-700 py-3 text-sm font-semibold text-white disabled:opacity-50">
            <Play className="h-4 w-4" /> Iniciar jornada
          </button>
        )}
        {otAbierta && !yoTrabajando && (
          <button onClick={() => doTiming('iniciar')} disabled={timing.isPending}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-green-700 py-3 text-sm font-semibold text-white disabled:opacity-50">
            <Play className="h-4 w-4" />
            {!miReloj && tecnicoId && relojes.length > 0 ? 'Sumarme' : 'Reanudar'}
          </button>
        )}
        {otAbierta && yoTrabajando && (
          <button onClick={() => doTiming('pausar')} disabled={timing.isPending}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 py-3 text-sm font-semibold text-white disabled:opacity-50">
            <Pause className="h-4 w-4" /> Pausar
          </button>
        )}
        {(estado === 'en_ejecucion' || estado === 'pausada') && (
          <button onClick={abrirFinalizar} disabled={timing.isPending}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white disabled:opacity-50">
            <CheckCircle2 className="h-4 w-4" /> Finalizar
          </button>
        )}
      </div>
      )}
      {/* [MIG624] Quién más está en esta OT, con su reloj. */}
      {!otNoDisponible && companeros.length > 0 && (
        <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs">
          <div className="mb-1 font-semibold text-gray-600">
            {tecnicoId ? 'También en esta OT' : 'Trabajando en esta OT'}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {companeros.map((r) => (
              <span key={r.ejecucion_id}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                      r.estado === 'en_ejecucion' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                {r.estado === 'en_ejecucion' ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                {r.tecnico}
              </span>
            ))}
          </div>
        </div>
      )}
      {sinNombre && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          Antes de empezar, elige tu nombre en la lista de mecánicos (arriba, en «Mis OTs»).
          El taller entra con una cuenta compartida, así que la pantalla no sabe quién eres —
          y el tiempo que se mide es el que después se reparte.
        </p>
      )}
      <MotivoPausaModal open={pidePausa} onClose={() => setPidePausa(false)}
                        onElegir={pausarCon} ocupado={timing.isPending} />
      {warnFoto && noOkSinFoto > 0 && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          Hay {noOkSinFoto} hallazgo{noOkSinFoto > 1 ? 's' : ''} NO OK sin foto. Saca la foto de cada
          hallazgo antes de pausar o finalizar — la No Conformidad se reporta con esa foto.
        </p>
      )}
      {warnFoto && fotosEntrega.length > 0 && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          Entrega en arriendo: faltan {fotosEntrega.length} foto{fotosEntrega.length > 1 ? 's' : ''} obligatoria
          {fotosEntrega.length > 1 ? 's' : ''} del checklist ({fotosEntrega.map((i) => i.codigo).filter(Boolean).join(', ')}).
          La foto del estado al entregar es la defensa del recobro cuando el equipo vuelva.
        </p>
      )}
      {timing.isError && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          No se pudo registrar la acción: {(timing.error as Error).message}
        </p>
      )}
      <p className="text-[11px] text-gray-500 flex items-center gap-1">
        <AlertTriangle className="h-3 w-3 text-amber-500" />
        Al pausar o finalizar, las tareas NO OK se reportan como No Conformidad al jefe.
      </p>

      {/* [MIG397] Con cuánto uso volvió el equipo. Va antes que todo lo demás
          porque [MIG496] sin medidores no se abre el checklist, y al guardarlos
          el reloj de la jornada parte solo. */}
      <MedidoresSection otId={otId} online={online}
                        onGuardado={() => { if (estado === 'asignada') doTiming('iniciar') }} />
      {medidoresPendientes && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          El checklist está bloqueado hasta que guardes los medidores del equipo.
          Al guardarlos, el reloj de la jornada parte solo.
        </p>
      )}

      {/* Repuestos y materiales para reparar (los valida el jefe) */}
      <RecursosSection otId={otId} online={online}
                       prefill={prefillRecurso} onPrefillConsumido={() => setPrefillRecurso(null)} />

      {/* Notas con foto (anexo para el jefe, por si se escapa algo del checklist) */}
      <NotasSection otId={otId} />

      {/* Este equipo ya se inspeccionó completo: la OT trae solo las NC (MIG270) */}
      {(items ?? [])[0]?.instance_arrastre && total > 0 && (
        <p className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-[11px] text-orange-800">
          <span className="font-semibold">Solo las no conformidades.</span>{' '}
          El checklist completo ya se hizo en una OT anterior: aquí van las {total} tareas que salieron NO OK.
        </p>
      )}

      {/* [MIG745] Puntos de retención: trabajo crítico que firma Calidad antes de finalizar */}
      <PuntosRetencionOT otId={otId} />

      {/* [MIG743] La OT de entrega no se finaliza sin la liberación de Calidad */}
      {esEntrega && online && ot?.activo_id && <LiberacionCalidadAviso activoId={ot.activo_id} />}

      {/* [Entrega] Paso del cliente: revisar el resumen y firmar, y listo */}
      {esEntrega && itemFirmaCliente && !medidoresPendientes && total > 0 && (
        clienteFirmado ? (
          <p className="rounded-lg border border-green-300 bg-green-50 px-3 py-2 text-xs font-semibold text-green-800">
            ✓ El cliente ya firmó la entrega. Pulsa <span className="font-bold">Finalizar</span> para cerrar el acta.
          </p>
        ) : listoParaCliente ? (
          <button type="button" onClick={() => setRevCliente(true)}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-700 px-4 py-3 text-sm font-bold text-white active:bg-green-700">
            <CheckCircle2 className="h-5 w-5" /> Cliente: revisar y firmar
          </button>
        ) : (
          <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-800">
            <span className="font-semibold">Deja el checklist avanzado antes de que llegue el cliente.</span>{' '}
            {faltanCliente > 0 && `Faltan ${faltanCliente} tareas (incluida la firma del técnico). `}
            {fotosEntrega.length > 0 && `Faltan ${fotosEntrega.length} fotos (${fotosEntrega.map((i) => i.codigo).filter(Boolean).join(', ')}). `}
            Cuando esté todo listo, el cliente solo revisa el resumen y firma.
          </p>
        )
      )}

      {/* Checklist — [MIG496] bloqueado (gris, sin toques) hasta guardar medidores */}
      {isLoading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : total === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500">Esta OT no tiene checklist (¿se cargó con conexión?).</p>
      ) : (
        <div aria-disabled={medidoresPendientes}
             className={medidoresPendientes ? 'pointer-events-none select-none space-y-3 opacity-50' : 'space-y-3'}>
        {grupos.map((g) => {
          const abierto = bloquesAbiertos.has(g.bloque)
          const nTotal = g.items.length
          const nHechas = g.items.filter((i) => i.resultado && i.resultado !== 'pendiente').length
          const completo = nHechas === nTotal
          return (
          <div key={g.bloque}>
            <button
              type="button"
              onClick={() => toggleBloque(g.bloque)}
              aria-expanded={abierto}
              className="sticky top-0 z-10 flex w-full items-center gap-2 rounded bg-gray-100 px-2 py-2 text-left active:bg-gray-200">
              <ChevronDown className={`h-4 w-4 shrink-0 text-gray-500 transition-transform ${abierto ? '' : '-rotate-90'}`} />
              <span className="text-xs font-semibold text-gray-700">{bloqueLabel(g.bloque)}</span>
              <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                completo ? 'bg-green-100 text-green-700' : 'bg-white text-gray-500'}`}>
                {completo && <Check className="mr-0.5 inline h-2.5 w-2.5" />}{nHechas}/{nTotal}
              </span>
            </button>
            {abierto && (
            <div className="space-y-2 pt-2">
              {g.items.map((it) => (
                <div key={it.instance_item_id} className="rounded-xl border border-gray-200 bg-white p-3">
                  <div className="flex items-start gap-1.5">
                    {it.codigo && <span className="text-[10px] font-mono text-gray-500">{it.codigo}</span>}
                    <p className="flex-1 text-sm text-gray-800">{it.descripcion}</p>
                    {it.tiempo_min != null && (
                      <span className="flex items-center gap-0.5 text-[10px] text-gray-500"><Clock className="h-3 w-3" />{it.tiempo_min}m</span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {it.requiere_foto && <span className="text-[9px] px-1 rounded bg-blue-100 text-blue-700">pide foto</span>}
                    {it.critico && <span className="text-[9px] px-1 rounded bg-red-100 text-red-700">crítica</span>}
                    {it.arrastre && <span className="text-[9px] px-1 rounded bg-orange-100 text-orange-700">no conformidad</span>}
                  </div>
                  {/* Viene NO OK de la inspección anterior (MIG270) */}
                  {it.arrastre && (
                    <p className="mt-1 text-[11px] text-orange-700">
                      Salió NO OK en la inspección anterior
                      {it.arrastre_observacion ? `: ${it.arrastre_observacion}` : '.'}
                    </p>
                  )}

                  {it.tipo_respuesta === 'ok_no_ok' ? (
                    <div className="mt-2">
                      <ResultRadio value={it.resultado} observado={it.observado} sinNA={esEntrega}
                                   conObs={it.momento_uso === 'recepcion_devolucion'}
                                   onChange={(v) => setResultado(it, v)} />
                      {it.observado && (
                        <p className="mt-1 text-[11px] text-amber-700">
                          Queda como NC para la próxima OS (no bloquea el certificado).
                          {!(observations[it.instance_item_id] ?? it.observacion) && ' Escribe abajo qué observaste.'}
                        </p>
                      )}
                    </div>
                  ) : (
                    <CapturaItem it={it} saving={marcar.isPending}
                      onGuardar={(p) => marcar.mutate({
                        instanceItemId: it.instance_item_id, instanceId: it.instance_id, ...p,
                      })} />
                  )}

                  {/* Neumáticos: profundidad por posición (MIG203) */}
                  {esItemNeumaticos(it.descripcion) && (
                    <NeumaticosProfundidad item={it} saving={marcar.isPending}
                      onSave={(m) => marcar.mutate({ instanceItemId: it.instance_item_id, instanceId: it.instance_id, mediciones: m })} />
                  )}

                  {/* Hallazgo NO OK: foto obligatoria + pedir repuesto ahí mismo */}
                  {it.resultado === 'no_ok' && (
                    <div className="mt-2 flex items-center gap-2">
                      {!it.foto_url ? (
                        <button onClick={() => fileRefs.current[it.instance_item_id]?.click()}
                                className="flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2 py-1.5 text-[11px] font-semibold text-red-700">
                          <Camera className="h-3.5 w-3.5" /> Foto obligatoria
                        </button>
                      ) : (
                        <span className="flex items-center gap-1 text-[11px] text-green-700">
                          <Check className="h-3.5 w-3.5" /> Foto del hallazgo OK
                        </span>
                      )}
                      <button onClick={() => setPrefillRecurso({ instanceItemId: it.instance_item_id, texto: it.descripcion })}
                              className="flex items-center gap-1 rounded-lg border border-orange-300 bg-orange-50 px-2 py-1.5 text-[11px] font-semibold text-orange-700">
                        <Package className="h-3.5 w-3.5" /> Pedir repuesto
                      </button>
                    </div>
                  )}

                  {(() => {
                    const evid = it.foto_urls?.length ? it.foto_urls : (it.foto_url ? [it.foto_url] : [])
                    if (!evid.length) return null
                    return (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {evid.map((u, idx) => {
                          const esVideo = /\.(mp4|mov|webm|m4v|3gp)(\?|$)/i.test(u)
                          return (
                            <div key={idx} className="relative">
                              {esVideo ? (
                                <video src={u} controls className="h-20 w-20 rounded-lg border object-cover" />
                              ) : (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={u} alt={`evidencia ${idx + 1}`} className="h-20 w-20 rounded-lg border object-cover" />
                              )}
                              {/* Quitar una foto equivocada: directo al servidor, solo con conexión */}
                              {online && !u.startsWith('blob:') && (
                                <button type="button" title="Quitar esta foto"
                                        disabled={quitarFoto.isPending}
                                        onClick={() => quitarFoto.mutate({ instanceItemId: it.instance_item_id, url: u })}
                                        className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-red-200 bg-white text-red-600 shadow-sm disabled:opacity-50">
                                  <X className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )
                  })()}

                  <div className="mt-2 flex gap-2">
                    <input type="text" placeholder="Observación…"
                           value={observations[it.instance_item_id] ?? it.observacion ?? ''}
                           onChange={(e) => setObservations((p) => ({ ...p, [it.instance_item_id]: e.target.value }))}
                           onBlur={() => saveObs(it)}
                           className="flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm" />
                    <button type="button" onClick={() => fileRefs.current[it.instance_item_id]?.click()}
                            title="Cámara o galería · varias fotos o video"
                            className={`flex h-10 min-w-10 items-center justify-center gap-1 rounded-lg border px-2 ${
                              it.foto_url ? 'border-green-300 bg-green-50 text-green-600'
                                : it.requiere_foto ? 'border-blue-300 bg-blue-50 text-blue-600' : 'border-gray-200 text-gray-500'}`}>
                      {marcar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                      <Plus className="h-3 w-3" />
                    </button>
                    <input ref={(el) => { fileRefs.current[it.instance_item_id] = el }} type="file"
                           accept="image/*,video/*" multiple className="hidden"
                           onChange={(e) => { const fs = Array.from(e.target.files ?? []) as File[]; if (fs.length) onPhoto(it, fs); e.target.value = '' }} />
                  </div>
                </div>
              ))}
            </div>
            )}
          </div>
          )
        })}
        </div>
      )}

      {/* [Entrega] El cliente revisa el resumen y firma la aceptación */}
      {revCliente && itemFirmaCliente && (
        <RevisionClienteModal
          items={visibles.filter((i) => i.tipo_respuesta !== 'firma')}
          equipo={`${ot?.activo_codigo ?? ''}${ot?.activo_patente ? ` · ${ot.activo_patente}` : ''}`}
          folio={ot?.ot_folio ?? ''}
          saving={marcar.isPending}
          onFirmar={firmarCliente}
          onClose={() => setRevCliente(false)}
        />
      )}

      {/* Modal finalizar con firma del técnico */}
      {finalizar && (
        <Modal open onClose={() => setFinalizar(false)} title="Finalizar OT">
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              Firma para cerrar tu trabajo. Las tareas NO OK ya se reportaron como No Conformidad.
            </p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={conObs} onChange={(e) => setConObs(e.target.checked)} />
              Finalizar con observaciones
            </label>
            {conObs && (
              <textarea value={obsFin} onChange={(e) => setObsFin(e.target.value)} rows={2}
                        placeholder="Observaciones…" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            )}
            {/* [MIG677] Lo que aprende el Copiloto. Opcional y sin formularios:
                el síntoma ya viene de la OT; basta una línea de causa y otra de lo hecho. */}
            {casoSintoma && (
              <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2.5">
                <p className="text-xs font-semibold text-indigo-900">Para el próximo mecánico (opcional)</p>
                <p className="mt-1 text-[11px] text-indigo-800">Falla: {casoSintoma}</p>
                <input value={casoCausa} onChange={(e) => setCasoCausa(e.target.value)}
                       placeholder="¿Cuál fue la causa? Ej: arnés rozado detrás del tablero"
                       className="mt-1.5 w-full rounded-lg border border-indigo-200 px-2.5 py-1.5 text-sm" />
                <input value={casoHecho} onChange={(e) => setCasoHecho(e.target.value)}
                       placeholder="¿Qué hiciste? Ej: reparé arnés y cambié fusible F12"
                       className="mt-1.5 w-full rounded-lg border border-indigo-200 px-2.5 py-1.5 text-sm" />
                <p className="mt-1 text-[10px] text-indigo-700">
                  Si lo dejas escrito, el Copiloto se lo muestra al próximo que tenga esta falla.
                </p>
              </div>
            )}
            <SignaturePad label="Firma del técnico (obligatoria)" onCapture={setFirma} />

            {/* [MIG472] Quedan obligatorias sin hacer. No es un error: es una
                salida que existe y que el jefe de taller revisa después. */}
            {pidePendientes && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5">
                <p className="text-xs font-medium text-amber-900">
                  {timing.isError && (timing.error as Error).name === 'PENDIENTES'
                    ? (timing.error as Error).message
                    : `Quedan ${pendientesOblig} tareas obligatorias sin marcar.`}
                </p>
                <label className="mt-2 block text-[11px] font-medium text-amber-900">
                  ¿Por qué quedaron sin hacer?
                  <textarea rows={2} value={motivoPend}
                            onChange={(e) => setMotivoPend(e.target.value)}
                            placeholder="Ej: falta el repuesto del filtro, el cliente se llevó el equipo"
                            className="mt-0.5 w-full rounded-lg border border-amber-300 px-2 py-1.5 text-sm" />
                </label>
                <p className="mt-1 text-[10px] text-amber-800">
                  La OT queda cerrada y marcada para que el jefe de taller la revise. Hasta que
                  la valide, este trabajo no cuenta para el bono.
                </p>
              </div>
            )}

            {timing.isError && !pidePendientes && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                No se pudo finalizar: {(timing.error as Error).message}
              </p>
            )}
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setFinalizar(false)}>Cancelar</Button>
            <Button
              disabled={!firma || (conObs && !obsFin.trim()) || timing.isPending
                        || (pidePendientes && motivoPend.trim().length < 10)}
              onClick={confirmFinalizar}>
              {timing.isPending ? <Spinner className="h-4 w-4 mr-1" /> : <CheckCircle2 className="h-4 w-4 mr-1" />}
              {pidePendientes ? 'Cerrar igual — lo revisa el jefe' : 'Finalizar'}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  )
}
