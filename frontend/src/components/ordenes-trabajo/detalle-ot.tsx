'use client'

import { useState, useRef, useEffect, useMemo } from 'react'
import { MAX_MECANICOS } from '@/lib/taller-grupos'
import { useToast } from '@/contexts/toast-context'
import { AgendarEnPlan } from './agendar-en-plan'
import { getTecnicosActivos } from '@/lib/services/taller-plan-semanal'
import {
  getOSDeOT, getPersonasDeOS, crearOS, asignarOS, getPresupuestoOT,
  declararOSExterna, autorizarOSExterna, ESTADO_OS_LABEL,
} from '@/lib/services/taller-os'
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import Link from 'next/link'
import { useAuth } from '@/contexts/auth-context'
import { usePermissions } from '@/hooks/use-permissions'
import { declararTrabajoExterno, autorizarTrabajoExterno } from '@/lib/services/ordenes-trabajo'
import {
  getJornadasDeOT, getChecklistV3OT, type ChecklistV3Item,
  respuestaCaptura, type MedicionItem,
  rpcV3SetTiempo, rpcV3SetExcluido, rpcV3SetExcluidoBloque, rpcV3AgregarItem, rpcV3EliminarCustom,
  rpcV3ArrastrarNc, rpcV3RestaurarCompleto,
  rpcLiberarEjecucion, rpcReabrirPreparacion,
  rpcSetCuadrilla, getTallerTecnicos, medidoresPendientes,
} from '@/lib/services/taller-plan-semanal'
import {
  actualizarItem as actualizarItemV3,
  subirFotoItem as subirFotoItemV3,
  quitarFotoItem as quitarFotoItemV3,
  BLOQUE_LABELS,
  rpcActualizarChecklistPauta,
} from '@/lib/services/checklist-v2'
import {
  ArrowLeft,
  Camera,
  Check,
  X,
  Minus,
  Upload,
  CheckCircle2,
  XCircle,
  Image as ImageIcon,
  ClipboardList,
  Package,
  History,
  AlertTriangle,
  DollarSign,
  Plus,
  Search,
  ChevronUp,
  ChevronDown,
  Loader2,
  Pencil,
  Clock,
  Lock,
  Unlock,
  Trash2,
  StickyNote,
  RefreshCw,
  Receipt,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { RecobroOTSeccion } from '@/components/recobro/recobro-ot-seccion'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table'
import { formatCLP, formatDate, formatDateTime, getEstadoOTColor, getEstadoOTLabel, todayISO } from '@/lib/utils'
import {
  useOrdenTrabajo,
  useEvidenciasOT,
  useMaterialesOT,
  useHistorialOT,
  useIniciarOT,
  usePausarOT,
  useFinalizarOT,
  useNoEjecutarOT,
  useCerrarOTSupervisor,
  useAddEvidencia,
  useUpdateOT,
} from '@/hooks/use-ordenes-trabajo'
import { PanelMateriales } from '@/components/ot/panel-materiales'
import { useBuscarProductos } from '@/hooks/use-ot-materiales'
import { useStockBodega, useBodegas, useRegistrarSalida } from '@/hooks/use-inventario'
import { supabase } from '@/lib/supabase'
import { calcularKPIs } from '@/lib/services/kpi-iceo'
import { OTInfoHeader } from '@/components/ot/ot-info-header'
import { OTActionBar } from '@/components/ot/ot-action-bar'
import { InformeTecnicoSeccion } from '@/components/informe-intervencion/informe-tecnico-seccion'
import { isImmutableState, isAwaitingClosure } from '@/domain/ot/transitions'
import { convertirNotaEnNc } from '@/lib/services/ot-notas'
// [Ola 1 offline 05-12-2026] Sin señal: se ve lo último guardado; notas,
// pedido de repuesto y medidores se encolan; lo demás exige señal.
import { useEnLinea, TEXTO_NECESITA_SENAL } from '@/hooks/use-senal'
import { DatosDeHace } from '@/components/offline/datos-de-hace'
import { AbraConSenal, useSinDatosSinSenal } from '@/components/offline/sin-datos-sin-senal'
import { AccionesOTSinSenal } from '@/components/ordenes-trabajo/acciones-ot-sin-senal'
import { useConfirm } from '@/contexts/confirm-context'
import { accionTeclado, FOCO_VISIBLE } from '@/lib/a11y'

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------
const tabs = [
  { id: 'checklist', label: 'Checklist', icon: ClipboardList },
  { id: 'evidencias', label: 'Evidencias', icon: ImageIcon },
  { id: 'materiales', label: 'Materiales', icon: Package },
  { id: 'valorizacion', label: 'Costos', icon: DollarSign },
  // [MIG578] El recobro al cliente vive como pestaña: al final de la página nadie lo encontraba.
  { id: 'recobro', label: 'Recobro', icon: Receipt },
  { id: 'historial', label: 'Historial', icon: History },
]

// ---------------------------------------------------------------------------
// Confirmation dialog
// ---------------------------------------------------------------------------
function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  variant = 'primary',
  loading,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean
  title: string
  message: string
  confirmLabel: string
  variant?: 'primary' | 'danger'
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
  children?: React.ReactNode
}) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div className="mb-2 flex items-center gap-2">
          <AlertTriangle className={`h-5 w-5 ${variant === 'danger' ? 'text-red-500' : 'text-pillado-green-500'}`} />
          <h3 className="text-lg font-bold text-gray-900">{title}</h3>
        </div>
        <p className="mb-4 text-sm text-gray-600">{message}</p>
        {children}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            Cancelar
          </Button>
          <Button
            variant={variant === 'danger' ? 'danger' : 'primary'}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading && <Spinner size="sm" className="mr-1" />}
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------
function ResultRadio({
  value,
  onChange,
  disabled,
  sinNA,
}: {
  value: string | null
  onChange: (v: string) => void
  disabled?: boolean
  /** [MIG545] La entrega en arriendo no admite N/A: todo ítem es atingente. */
  sinNA?: boolean
}) {
  const options = [
    { val: 'ok', label: 'OK', color: 'bg-green-500', icon: Check },
    { val: 'no_ok', label: 'NO OK', color: 'bg-red-500', icon: X },
    { val: 'na', label: 'N/A', color: 'bg-gray-400', icon: Minus },
  ].filter((o) => !(sinNA && o.val === 'na'))
  return (
    <div className="flex gap-2">
      {options.map((o) => {
        const active = value === o.val
        return (
          <button
            key={o.val}
            type="button"
            disabled={disabled}
            onClick={() => onChange(o.val)}
            className={`flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
              active
                ? `${o.color} border-transparent text-white`
                : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
            }`}
          >
            <o.icon className="h-3.5 w-3.5" />
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * [MIG444] El control que corresponde a un ítem que no es una verificación.
 *
 * El bloque B11 —cierre de recepción— son siete campos de captura que traían el
 * tipo escrito en su descripción, entre paréntesis, y se respondían con OK/NO OK
 * porque el modelo no tenía cómo declararlo.
 */
function CapturaItemDashboard({ item, disabled, onGuardar }: {
  item: ChecklistV3Item
  disabled: boolean
  onGuardar: (p: { observacion?: string | null; valor_numerico?: number | null; mediciones?: MedicionItem }) => void
}) {
  const cap = respuestaCaptura(item.mediciones)
  const [texto, setTexto] = useState(item.observacion ?? '')
  const [numero, setNumero] = useState(item.valor_numerico != null ? String(item.valor_numerico) : '')
  const [fecha, setFecha] = useState(cap.fecha ?? '')
  const [opcion, setOpcion] = useState(cap.opcion ?? '')

  const input = 'rounded-lg border border-gray-300 px-2 py-1 text-sm'
  const boton = 'rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40'

  if (item.tipo_respuesta === 'firma') {
    // Ya se firman al cerrar el checklist (rpc_cerrar_checklist_v2 recibe firma
    // y RUT de operador y de cliente). Pedirlas dos veces guarda dos verdades.
    return (
      <p className="max-w-[260px] text-right text-[11px] text-gray-500">
        Se firma al cerrar el checklist
      </p>
    )
  }

  if (item.tipo_respuesta === 'numero') {
    const sucio = numero !== (item.valor_numerico != null ? String(item.valor_numerico) : '')
    return (
      <div className="flex shrink-0 items-center gap-1.5">
        <input type="number" step="0.1" min="0" value={numero} disabled={disabled}
               onChange={(e) => setNumero(e.target.value)} placeholder="0"
               className={`${input} w-24 tabular-nums`} />
        <span className="text-xs text-gray-500">h</span>
        <button type="button" disabled={disabled || !sucio} className={boton}
                onClick={() => onGuardar({ valor_numerico: numero.trim() === '' ? null : Number(numero) })}>
          Guardar
        </button>
      </div>
    )
  }

  if (item.tipo_respuesta === 'fecha') {
    const sucio = fecha !== (cap.fecha ?? '')
    return (
      <div className="flex shrink-0 items-center gap-1.5">
        <input type="date" value={fecha} disabled={disabled}
               onChange={(e) => setFecha(e.target.value)} className={input} />
        <button type="button" disabled={disabled || !sucio} className={boton}
                onClick={() => onGuardar({ mediciones: { ...cap, fecha: fecha || null } })}>
          Guardar
        </button>
      </div>
    )
  }

  if (item.tipo_respuesta === 'seleccion') {
    const sucio = opcion !== (cap.opcion ?? '')
    return (
      <div className="flex shrink-0 items-center gap-1.5">
        <input value={opcion} disabled={disabled} onChange={(e) => setOpcion(e.target.value)}
               placeholder="OT-XX-XX" className={`${input} w-28 font-mono`} />
        <button type="button" disabled={disabled || !sucio} className={boton}
                onClick={() => onGuardar({ mediciones: { ...cap, opcion: opcion.trim() || null } })}>
          Guardar
        </button>
      </div>
    )
  }

  const sucio = texto !== (item.observacion ?? '')
  return (
    <div className="w-[260px] shrink-0">
      <textarea rows={2} value={texto} disabled={disabled} onChange={(e) => setTexto(e.target.value)}
                placeholder="Escribe acá…" className={`${input} w-full`} />
      <button type="button" disabled={disabled || !sucio} className={`${boton} mt-1`}
              onClick={() => onGuardar({ observacion: texto.trim() || null })}>
        Guardar
      </button>
    </div>
  )
}

/**
 * [MIG446/447] Trabajo que se fue afuera.
 *
 * Mandar una OT a un tercero era algo que se hacía y no se anotaba: el campo
 * `equipo_externo` existía pero se usaba como nota de ubicación —22 de 241
 * jornadas, con patentes, faenas y hasta nombres de mecánicos propios adentro—,
 * así que no había forma de saber qué trabajo hizo el taller y cuál no. Y eso es
 * justo lo que el bono paga.
 *
 * Declarar exige proveedor y motivo. Autorizar es de la jefatura de operaciones
 * y no lo puede hacer quien declaró. Sin autorización la OT no se cierra, y una
 * OT externa no genera bono para nadie.
 */
function TrabajoExternoPanel({ ot, onCambio }: {
  ot: {
    id: string
    ejecutada_por_externo?: boolean | null
    proveedor_externo?: string | null
    externo_motivo?: string | null
    externo_autorizado_at?: string | null
  }
  onCambio: () => void
}) {
  const { rol } = usePermissions()
  const puedeDeclarar = ['administrador', 'subgerente_operaciones', 'jefe_mantenimiento',
                         'jefe_operaciones', 'planificador', 'supervisor'].includes(rol ?? '')
  const puedeAutorizar = ['administrador', 'subgerente_operaciones', 'jefe_operaciones'].includes(rol ?? '')

  const externo = !!ot.ejecutada_por_externo
  const autorizado = !!ot.externo_autorizado_at

  const [abierto, setAbierto] = useState(false)
  const [proveedor, setProveedor] = useState(ot.proveedor_externo ?? '')
  const [motivo, setMotivo] = useState(ot.externo_motivo ?? '')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function guardar(esExterno: boolean) {
    setGuardando(true); setError(null)
    try {
      await declararTrabajoExterno(ot.id, esExterno, proveedor, motivo)
      setAbierto(false); onCambio()
    } catch (e) { setError((e as Error).message) } finally { setGuardando(false) }
  }

  async function autorizar() {
    setGuardando(true); setError(null)
    try { await autorizarTrabajoExterno(ot.id); onCambio() }
    catch (e) { setError((e as Error).message) } finally { setGuardando(false) }
  }

  if (!externo && !puedeDeclarar) return null

  return (
    <div className={`rounded-lg border p-3 text-sm ${
      externo && !autorizado ? 'border-amber-300 bg-amber-50'
      : externo ? 'border-gray-200 bg-white'
      : 'border-gray-200 bg-white'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-gray-800">Trabajo de externo</span>
        {externo ? (
          <span className={`rounded px-2 py-0.5 text-xs font-semibold ${
            autorizado ? 'bg-green-100 text-green-800' : 'bg-amber-200 text-amber-900'}`}>
            {autorizado ? 'Autorizado' : 'Falta autorización'}
          </span>
        ) : (
          <span className="text-xs text-gray-500">Lo hizo el taller</span>
        )}
        {puedeDeclarar && !abierto && (
          <button onClick={() => setAbierto(true)}
                  className="ml-auto text-xs font-medium text-blue-600 underline">
            {externo ? 'Corregir' : 'Declarar que lo hizo un externo'}
          </button>
        )}
      </div>

      {externo && !abierto && (
        <p className="mt-1.5 text-xs text-gray-600">
          <span className="font-medium">{ot.proveedor_externo}</span>
          {ot.externo_motivo ? ` · ${ot.externo_motivo}` : ''}
        </p>
      )}

      {externo && !autorizado && !abierto && (
        <p className="mt-1.5 text-xs text-amber-900">
          Mientras no la autorice la jefatura de operaciones, esta OT no se puede cerrar.
          Tampoco genera bono para el taller.
        </p>
      )}

      {/* El error de autorizar vivía sólo dentro del formulario, así que el
          bloqueo actuaba y la pantalla se quedaba muda: el usuario apretaba
          «Autorizar» y no pasaba nada visible. */}
      {error && !abierto && (
        <p className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1.5 text-xs font-medium text-red-700">
          {error}
        </p>
      )}

      {externo && !autorizado && puedeAutorizar && !abierto && (
        <button onClick={autorizar} disabled={guardando}
                className="mt-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
          {guardando ? 'Autorizando…' : 'Autorizar el trabajo externo'}
        </button>
      )}

      {abierto && (
        <div className="mt-2 space-y-2">
          <div>
            <label className="text-xs font-medium">Empresa que hizo el trabajo</label>
            <input value={proveedor} onChange={(e) => setProveedor(e.target.value)}
                   placeholder="Nombre del proveedor"
                   className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium">Por qué salió del taller</label>
            <textarea rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)}
                      placeholder="Mínimo 10 caracteres"
                      className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm" />
          </div>
          {error && <p className="text-xs font-medium text-red-600">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button onClick={() => guardar(true)} disabled={guardando}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
              {guardando ? 'Guardando…' : 'Guardar'}
            </button>
            {externo && (
              <button onClick={() => guardar(false)} disabled={guardando}
                      className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700">
                Lo hizo el taller después de todo
              </button>
            )}
            <button onClick={() => { setAbierto(false); setError(null) }}
                    className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-600">
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function bloqueLabel(b: string): string {
  const known = (BLOQUE_LABELS as Record<string, string>)[b]
  if (known) return known
  const t = b.replace(/^b[0-9]*_?/i, '').replace(/_/g, ' ').trim() || b
  return t.charAt(0).toUpperCase() + t.slice(1)
}

function ChecklistTab({
  otId, mode, readOnly, liberadoAt, onLiberar, onReabrir, liberando, reabriendo,
  canPrepare, prepActive, onTogglePrep,
}: {
  otId: string
  mode: 'edit' | 'exec'
  readOnly?: boolean
  liberadoAt?: string | null
  onLiberar: () => void
  onReabrir: () => void
  liberando?: boolean
  reabriendo?: boolean
  canPrepare?: boolean
  prepActive?: boolean
  onTogglePrep?: () => void
}) {
  const qc = useQueryClient()
  const { data: items, isLoading } = useQuery({
    queryKey: ['checklist-v3', otId], queryFn: () => getChecklistV3OT(otId), enabled: !!otId,
  })
  const enLineaChecklist = useEnLinea()
  const checklistSinDatos = useSinDatosSinSenal(items !== undefined)
  // [MIG545] En la entrega en arriendo no existe N/A: todo ítem del acta es
  // atingente (Manuel 2026-09-11). Se esconde el botón; la BD además lo rechaza.
  const esChecklistEntrega = (items ?? []).some((c) => (c.bloque ?? '').includes('entrega'))
  // estado ejecución
  const [observations, setObservations] = useState<Record<string, string>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [uploadingItemId, setUploadingItemId] = useState<string | null>(null)
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  // estado edición (jefe)
  const [tiempos, setTiempos] = useState<Record<string, string>>({})
  const [nuevaTarea, setNuevaTarea] = useState('')
  const [nuevoTiempo, setNuevoTiempo] = useState('')
  const [nuevoTipo, setNuevoTipo] = useState<'ok_no_ok' | 'texto'>('ok_no_ok')
  const [busy, setBusy] = useState(false)
  // Vista amigable con pautas grandes: bloques colapsables + búsqueda.
  const [bloquesAbiertos, setBloquesAbiertos] = useState<Record<string, boolean>>({})
  const [busqueda, setBusqueda] = useState('')
  const [bloqueBusy, setBloqueBusy] = useState<string | null>(null)
  // Arrastre de NC: el equipo ya se inspeccionó completo (MIG270)
  const [arrastreBusy, setArrastreBusy] = useState(false)
  const [arrastreMsg, setArrastreMsg] = useState<string | null>(null)
  // [MIG495] El checklist de una OT es una COPIA de la pauta al momento de
  // crearla — tiene que serlo, si no editar una pauta le cambiaría las preguntas
  // a quien ya está respondiendo. Cuando la pauta cambió después, esto lo trae
  // al día, y sólo si nadie respondió nada.
  const [pautaBusy, setPautaBusy] = useState(false)

  async function actualizarPauta() {
    setPautaBusy(true); setArrastreMsg(null)
    try {
      const r = await rpcActualizarChecklistPauta(otId)
      if (r.success) {
        setArrastreMsg(r.ya_estaba
          ? 'El checklist ya estaba en la versión vigente de la pauta.'
          : `Checklist actualizado: ahora trae ${r.pasos} pasos de la pauta vigente.`)
        invalidate()
      } else {
        setArrastreMsg(r.motivo ?? 'No se pudo actualizar el checklist')
      }
    } catch (e) {
      setArrastreMsg(e instanceof Error ? e.message : 'No se pudo actualizar el checklist')
    } finally { setPautaBusy(false) }
  }

  function invalidate() { qc.invalidateQueries({ queryKey: ['checklist-v3', otId] }) }

  async function dejarSoloNc() {
    setArrastreBusy(true); setArrastreMsg(null)
    try {
      const r = await rpcV3ArrastrarNc(otId)
      if (r.arrastre) {
        setArrastreMsg(`Quedaron ${r.nc_arrastradas} no conformidades; ${r.items_excluidos} tareas ya conformes salieron del checklist.`)
        invalidate()
      } else {
        setArrastreMsg(r.motivo === 'inspeccion_previa_sin_nc'
          ? 'La inspección anterior de este equipo no dejó no conformidades: se mantiene el checklist completo.'
          : 'Este equipo no tiene una inspección completa en los últimos 60 días: se mantiene el checklist completo.')
      }
    } catch (e) {
      setArrastreMsg(e instanceof Error ? e.message : 'No se pudo dejar solo las no conformidades')
    } finally { setArrastreBusy(false) }
  }

  async function restaurarCompleto() {
    setArrastreBusy(true); setArrastreMsg(null)
    try {
      const r = await rpcV3RestaurarCompleto(otId)
      setArrastreMsg(`Checklist completo restaurado (${r.items_restaurados} tareas devueltas).`)
      invalidate()
    } catch (e) {
      setArrastreMsg(e instanceof Error ? e.message : 'No se pudo restaurar el checklist completo')
    } finally { setArrastreBusy(false) }
  }

  async function toggleBloqueExcluido(bloque: string, excluir: boolean) {
    setBloqueBusy(bloque)
    try {
      await rpcV3SetExcluidoBloque(otId, bloque, excluir)
      invalidate()
    } catch { /* retry */ } finally { setBloqueBusy(null) }
  }

  // — ejecución —
  async function setResultado(it: ChecklistV3Item, v: 'ok' | 'no_ok' | 'na') {
    setSavingId(it.instance_item_id)
    try {
      await actualizarItemV3(it.instance_item_id, {
        resultado: v, observacion: observations[it.instance_item_id] ?? it.observacion ?? undefined,
      })
      invalidate()
    } catch { /* retry */ } finally { setSavingId(null) }
  }
  /**
   * [MIG444] Los ítems que no son una verificación se guardan en la columna que
   * les corresponde, no en un OK/NO OK que no significaba nada.
   */
  async function guardarCaptura(
    it: ChecklistV3Item,
    p: { observacion?: string | null; valor_numerico?: number | null; mediciones?: MedicionItem },
  ) {
    setSavingId(it.instance_item_id)
    try {
      await actualizarItemV3(it.instance_item_id, p)
      invalidate()
    } catch { /* retry */ } finally { setSavingId(null) }
  }

  async function saveObs(it: ChecklistV3Item) {
    const o = observations[it.instance_item_id]
    if (o === undefined || o === (it.observacion ?? '')) return
    try { await actualizarItemV3(it.instance_item_id, { observacion: o }); invalidate() } catch { /* retry */ }
  }
  async function handlePhoto(it: ChecklistV3Item, file: File) {
    setUploadingItemId(it.instance_item_id)
    try {
      const url = await subirFotoItemV3(it.instance_id, it.instance_item_id, file)
      await actualizarItemV3(it.instance_item_id, { foto_url: url })
      invalidate()
    } catch { /* retry */ } finally { setUploadingItemId(null) }
  }
  // El operador se equivocó de foto: quitarla para poder subir la buena.
  async function handleQuitarFoto(it: ChecklistV3Item, url: string) {
    setUploadingItemId(it.instance_item_id)
    try { await quitarFotoItemV3(it.instance_item_id, url); invalidate() }
    catch { /* retry */ } finally { setUploadingItemId(null) }
  }
  // — edición (jefe) —
  async function guardarTiempo(it: ChecklistV3Item) {
    const raw = tiempos[it.instance_item_id]
    if (raw === undefined) return
    const nuevo = raw ? Number(raw) : null
    if (nuevo === (it.tiempo_min ?? null)) return
    try { await rpcV3SetTiempo(it.instance_item_id, nuevo); invalidate() } catch { /* retry */ }
  }
  async function toggleExcluido(it: ChecklistV3Item) {
    try { await rpcV3SetExcluido(it.instance_item_id, !it.excluido); invalidate() } catch { /* retry */ }
  }
  async function eliminarCustom(it: ChecklistV3Item) {
    try { await rpcV3EliminarCustom(it.instance_item_id); invalidate() } catch { /* retry */ }
  }
  async function agregarTarea() {
    if (!nuevaTarea.trim()) return
    setBusy(true)
    try {
      await rpcV3AgregarItem(otId, nuevaTarea.trim(), nuevoTiempo ? Number(nuevoTiempo) : null, nuevoTipo)
      setNuevaTarea(''); setNuevoTiempo(''); setNuevoTipo('ok_no_ok'); invalidate()
    } catch { /* retry */ } finally { setBusy(false) }
  }

  if (checklistSinDatos) return <AbraConSenal compacto que="el checklist de esta OT" className="py-6" />
  if (isLoading) {
    return <div className="flex justify-center py-8"><Spinner size="md" className="text-pillado-green-500" /></div>
  }

  const all = items ?? []
  // edición: ver todo (incl. excluidos); ejecución: ocultar excluidos
  const visibles = mode === 'edit' ? all : all.filter((i) => !i.excluido)
  if (all.length === 0) {
    return <p className="py-8 text-center text-gray-500">Esta OT no tiene checklist</p>
  }

  const gruposBase: { bloque: string; items: ChecklistV3Item[] }[] = []
  for (const it of visibles) {
    let g = gruposBase.find((x) => x.bloque === it.bloque)
    if (!g) { g = { bloque: it.bloque, items: [] }; gruposBase.push(g) }
    g.items.push(it)
  }
  // [07-09] El cierre y responsabilidades SIEMPRE al final (misma regla que
  // la app del mecánico): se firma cuando el trabajo terminó.
  const esBloqueCierre = (b: string) => b.toLowerCase().includes('cierre')
  const grupos = [...gruposBase.filter((g) => !esBloqueCierre(g.bloque)),
                  ...gruposBase.filter((g) => esBloqueCierre(g.bloque))]
  const activos = all.filter((i) => !i.excluido)
  const hechos = activos.filter((i) => i.resultado && i.resultado !== 'pendiente').length
  const tiempoTotal = activos.reduce((s, i) => s + (i.tiempo_min ?? 0), 0)
  // El arrastre es de la instancia: todas las filas traen el mismo valor.
  const soloNc = all[0]?.instance_arrastre ?? false
  const arrastreOrigen = all.find((i) => i.arrastre_ot_folio || i.arrastre_fecha)

  return (
    <div className="space-y-4">
      {/* Banner de modo / handoff */}
      {mode === 'edit' && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm">
          <div className="flex items-center gap-2 text-amber-800 font-medium">
            <Pencil className="h-4 w-4 shrink-0" /> Preparación del jefe de taller
          </div>
          <p className="mt-1 text-amber-700 text-xs">
            Ajusta los tiempos, marca las tareas que no aplican y agrega las que falten.
            {prepActive ? ' Los cambios se guardan al instante.' : ' Cuando esté listo, libera a ejecución.'}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {prepActive ? (
              <Button variant="secondary" onClick={onTogglePrep}>
                <CheckCircle2 className="h-4 w-4 mr-1" /> Listo, volver a ejecución
              </Button>
            ) : (
              <Button variant="primary" onClick={onLiberar} disabled={liberando}>
                {liberando ? <Spinner size="sm" className="mr-1" /> : <Unlock className="h-4 w-4 mr-1" />}
                Liberar a ejecución
              </Button>
            )}
            {!soloNc && !readOnly && (
              <button onClick={dejarSoloNc} disabled={arrastreBusy}
                      title="Si el equipo ya se inspeccionó completo hace poco, deja solo las tareas que salieron NO OK"
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-1.5 text-xs text-amber-800 hover:bg-amber-100 disabled:opacity-50">
                {arrastreBusy ? <Spinner size="sm" /> : <History className="h-3.5 w-3.5" />} Dejar solo las no conformidades
              </button>
            )}
            {/* [MIG495] Si la pauta del fabricante cambió después de crear esta
                OT, el checklist se quedó con la versión con la que nació. */}
            <button onClick={actualizarPauta} disabled={pautaBusy}
                    title="Si la pauta del fabricante cambió después de crear esta OT, trae el checklist a la versión vigente (sólo si nadie respondió nada)"
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-white px-2 py-1.5 text-xs text-blue-800 hover:bg-blue-50 disabled:opacity-50">
              {pautaBusy ? <Spinner size="sm" /> : <RefreshCw className="h-3.5 w-3.5" />} Actualizar a la pauta vigente
            </button>
          </div>
        </div>
      )}
      {mode === 'exec' && !readOnly && liberadoAt && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-green-50 border border-green-200 p-3 text-sm text-green-700">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Liberado a ejecución el {formatDateTime(liberadoAt)}.</span>
          <button onClick={onReabrir} disabled={reabriendo}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs text-amber-700 hover:bg-amber-50 disabled:opacity-50">
            <Lock className="h-3.5 w-3.5" /> Reabrir preparación
          </button>
        </div>
      )}
      {mode === 'exec' && !readOnly && !liberadoAt && canPrepare && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 border border-blue-200 p-3 text-sm text-blue-700">
          <Pencil className="h-4 w-4 shrink-0" />
          <span>¿Necesitas ajustar el checklist (tiempos, tareas que no aplican o agregar tareas)?</span>
          <button onClick={onTogglePrep}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-white px-2 py-1 text-xs text-blue-700 hover:bg-blue-100">
            <Pencil className="h-3.5 w-3.5" /> Editar checklist (preparación)
          </button>
        </div>
      )}
      {readOnly && (
        <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {enLineaChecklist
            ? 'Esta OT está cerrada. El checklist no puede modificarse.'
            : `${TEXTO_NECESITA_SENAL}: sin señal el checklist se puede mirar; marcarlo o liberarlo se hace con señal.`}
        </div>
      )}

      {/* El equipo ya se inspeccionó completo: esta OT trae solo las NC (MIG270) */}
      {soloNc && (
        <div className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm">
          <div className="flex items-center gap-2 font-medium text-orange-800">
            <History className="h-4 w-4 shrink-0" /> Solo las no conformidades
          </div>
          <p className="mt-1 text-xs text-orange-700">
            Este equipo ya tenía el checklist completo hecho
            {arrastreOrigen?.arrastre_ot_folio ? ` en la ${arrastreOrigen.arrastre_ot_folio}` : ''}
            {arrastreOrigen?.arrastre_fecha ? ` (${formatDate(arrastreOrigen.arrastre_fecha)})` : ''}.
            Esta OT trae solo las {activos.length} tareas que salieron NO OK; el resto quedó fuera.
          </p>
          {mode === 'edit' && !readOnly && (
            <button onClick={restaurarCompleto} disabled={arrastreBusy}
                    className="mt-2 inline-flex items-center gap-1 rounded-lg border border-orange-300 bg-white px-2 py-1 text-xs text-orange-700 hover:bg-orange-100 disabled:opacity-50">
              {arrastreBusy ? <Spinner size="sm" /> : <Plus className="h-3.5 w-3.5" />} Incluir el checklist completo
            </button>
          )}
        </div>
      )}
      {arrastreMsg && (
        <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">{arrastreMsg}</p>
      )}

      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-blue-50 border border-blue-200 p-3 text-sm text-blue-700">
        <span className="font-semibold">{hechos}/{activos.length} tareas</span>
        <span className="text-blue-400">|</span>
        <span>{tiempoTotal} min ({(tiempoTotal / 60).toFixed(1)} h) estimados</span>
        {mode === 'edit' && all.some((i) => i.excluido) && (
          <span className="text-blue-500">| {all.filter((i) => i.excluido).length} no aplican</span>
        )}
        {mode === 'edit' && (
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2 top-2 h-3.5 w-3.5 text-gray-400" />
              <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
                     placeholder="Buscar tarea…"
                     className="h-8 w-52 rounded-lg border border-blue-200 bg-white pl-7 pr-2 text-xs" />
            </div>
            <button onClick={() => {
                      const abrir = !grupos.every((g) => bloquesAbiertos[g.bloque])
                      setBloquesAbiertos(Object.fromEntries(grupos.map((g) => [g.bloque, abrir])))
                    }}
                    className="rounded-lg border border-blue-200 bg-white px-2 py-1.5 text-xs text-blue-700 hover:bg-blue-100">
              {grupos.every((g) => bloquesAbiertos[g.bloque]) ? 'Colapsar todo' : 'Expandir todo'}
            </button>
          </div>
        )}
      </div>

      {grupos.map((g) => {
        const itemsFiltrados = mode === 'edit' && busqueda.trim()
          ? g.items.filter((i) => (i.descripcion ?? '').toLowerCase().includes(busqueda.trim().toLowerCase())
              || (i.codigo ?? '').toLowerCase().includes(busqueda.trim().toLowerCase()))
          : g.items
        if (mode === 'edit' && busqueda.trim() && itemsFiltrados.length === 0) return null
        const nActivos = g.items.filter((i) => !i.excluido).length
        const tBloque = g.items.filter((i) => !i.excluido).reduce((s, i) => s + (i.tiempo_min ?? 0), 0)
        const bloqueExcluido = nActivos === 0
        // En edición los bloques parten colapsados (pautas de 180+ ítems);
        // la búsqueda o el toggle los abren. En ejecución, siempre abiertos.
        const abierto = mode !== 'edit' || !!busqueda.trim() || (bloquesAbiertos[g.bloque] ?? false)
        return (
          <div key={g.bloque} className={bloqueExcluido && mode === 'edit' ? 'opacity-60' : ''}>
            <div
              className={`flex items-center justify-between gap-2 bg-gray-100 px-3 py-2 ${abierto ? 'rounded-t-lg' : 'rounded-lg'} ${mode === 'edit' ? `cursor-pointer hover:bg-gray-200 ${FOCO_VISIBLE}` : ''}`}
              onClick={() => mode === 'edit' && setBloquesAbiertos((p) => ({ ...p, [g.bloque]: !abierto }))}
              {...accionTeclado(mode === 'edit' && (() => setBloquesAbiertos((p) => ({ ...p, [g.bloque]: !abierto }))))}
              aria-expanded={mode === 'edit' ? abierto : undefined}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                {mode === 'edit' && (
                  abierto ? <ChevronUp className="h-4 w-4 shrink-0 text-gray-500" /> : <ChevronDown className="h-4 w-4 shrink-0 text-gray-500" />
                )}
                <h4 className={`truncate text-sm font-semibold ${bloqueExcluido ? 'text-gray-500 line-through' : 'text-gray-700'}`}>
                  {bloqueLabel(g.bloque)}
                </h4>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-xs text-gray-500">
                  {nActivos}/{g.items.length} · {tBloque} min
                </span>
                {mode === 'edit' && !readOnly && (
                  <button
                    onClick={(e) => { e.stopPropagation(); toggleBloqueExcluido(g.bloque, !bloqueExcluido) }}
                    disabled={bloqueBusy === g.bloque}
                    title={bloqueExcluido ? 'Restaurar todas las tareas del bloque' : 'Marcar TODO el bloque como no aplica'}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-50 ${bloqueExcluido
                      ? 'bg-green-100 text-green-700 hover:bg-green-200'
                      : 'bg-white text-gray-600 border border-gray-300 hover:bg-gray-50'}`}
                  >
                    {bloqueBusy === g.bloque ? '…' : bloqueExcluido ? 'Incluir bloque' : 'No aplica todo'}
                  </button>
                )}
              </div>
            </div>
            {abierto && (
            <div className="space-y-2 pt-2">
              {itemsFiltrados.map((item, idx) => mode === 'edit' ? (
                /* ───── modo preparación (jefe) ───── */
                <Card key={item.instance_item_id} className={item.excluido ? 'opacity-60' : ''}>
                  <CardContent className="p-3">
                    <div className="flex items-center gap-2">
                      {item.codigo && <span className="text-[10px] font-mono text-gray-500 shrink-0">{item.codigo}</span>}
                      <span className={`flex-1 text-sm ${item.excluido ? 'line-through text-gray-500' : 'text-gray-800'}`}>
                        {item.descripcion}
                        {item.requiere_foto && <Camera className="inline h-3 w-3 ml-1 text-blue-500" />}
                        {item.critico && <span className="ml-1 text-[9px] px-1 rounded bg-red-100 text-red-700">crítica</span>}
                        {item.es_custom && <span className="ml-1 text-[9px] px-1 rounded bg-purple-100 text-purple-700">añadida</span>}
                        {item.arrastre && <span className="ml-1 text-[9px] px-1 rounded bg-orange-100 text-orange-700">no conformidad</span>}
                      </span>
                      <Clock className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                      <input
                        type="number" min="0" placeholder="min" disabled={item.excluido}
                        value={tiempos[item.instance_item_id] ?? (item.tiempo_min != null ? String(item.tiempo_min) : '')}
                        onChange={(e) => setTiempos((p) => ({ ...p, [item.instance_item_id]: e.target.value }))}
                        onBlur={() => guardarTiempo(item)}
                        className="h-8 w-16 rounded-lg border border-gray-300 px-2 text-sm disabled:bg-gray-100"
                      />
                      {item.es_custom ? (
                        <button onClick={() => eliminarCustom(item)} title="Eliminar tarea añadida"
                                className="rounded-lg bg-red-50 px-1.5 py-1 text-red-600 hover:bg-red-100">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : (
                        <button onClick={() => toggleExcluido(item)}
                                title={item.excluido ? 'Incluir en esta OT' : 'No aplica a esta OT'}
                                className={`rounded-lg px-2 py-1 text-xs ${item.excluido
                                  ? 'bg-green-100 text-green-700 hover:bg-green-200'
                                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                          {item.excluido ? 'Incluir' : 'No aplica'}
                        </button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ) : (
                /* ───── modo ejecución (ejecutor) ───── */
                <Card key={item.instance_item_id}>
                  <CardContent className="p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex-1">
                        <div className="flex items-center gap-1.5">
                          {item.codigo && <span className="text-[10px] font-mono text-gray-500">{item.codigo}</span>}
                          <p className="text-sm font-medium text-gray-900">{idx + 1}. {item.descripcion}</p>
                          {item.requiere_foto && (
                            <span title="Requiere foto"><Camera className="h-3.5 w-3.5 text-blue-500 shrink-0" /></span>
                          )}
                          {item.critico && <span className="text-[9px] px-1 rounded bg-red-100 text-red-700 font-medium">crítica</span>}
                          {item.es_custom && <span className="text-[9px] px-1 rounded bg-purple-100 text-purple-700">añadida</span>}
                          {item.arrastre && <span className="text-[9px] px-1 rounded bg-orange-100 text-orange-700 font-medium">no conformidad</span>}
                          {item.tiempo_min != null && <span className="text-[10px] text-gray-500">· {item.tiempo_min} min</span>}
                        </div>
                        {item.arrastre && (
                          <p className="mt-1 flex items-start gap-1 text-xs text-orange-700">
                            <History className="mt-0.5 h-3 w-3 shrink-0" />
                            <span>
                              Salió NO OK en la inspección anterior
                              {item.arrastre_observacion ? `: ${item.arrastre_observacion}` : '.'}
                              {item.arrastre_foto_url && (
                                <a href={item.arrastre_foto_url} target="_blank" rel="noopener noreferrer"
                                   className="ml-1 underline">ver foto</a>
                              )}
                            </span>
                          </p>
                        )}
                        {item.resultado === 'no_ok' && (
                          <p className="mt-1 text-xs font-medium text-red-600 flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3" /> NO OK — generará No Conformidad
                          </p>
                        )}
                      </div>
                      {item.tipo_respuesta === 'ok_no_ok' ? (
                        <ResultRadio
                          value={item.resultado}
                          disabled={readOnly || savingId === item.instance_item_id}
                          sinNA={esChecklistEntrega}
                          onChange={(v) => setResultado(item, v as 'ok' | 'no_ok' | 'na')}
                        />
                      ) : (
                        <CapturaItemDashboard
                          item={item}
                          disabled={readOnly || savingId === item.instance_item_id}
                          onGuardar={(p) => guardarCaptura(item, p)}
                        />
                      )}
                    </div>

                    {(item.foto_urls?.length ? item.foto_urls : (item.foto_url ? [item.foto_url] : [])).length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(item.foto_urls?.length ? item.foto_urls : [item.foto_url!]).map((u, fIdx) => (
                          <div key={fIdx} className="relative">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={u} alt={`Foto ${idx + 1}.${fIdx + 1}`}
                                 className="h-20 w-20 rounded-lg border border-gray-200 object-cover" />
                            {!readOnly && (
                              <button
                                type="button"
                                title="Quitar esta foto (para subir otra)"
                                disabled={uploadingItemId === item.instance_item_id}
                                onClick={() => handleQuitarFoto(item, u)}
                                className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-red-200 bg-white text-red-600 shadow-sm hover:bg-red-50 disabled:opacity-50"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="mt-3 flex gap-2">
                      <input
                        type="text" placeholder="Observación..." disabled={readOnly}
                        value={observations[item.instance_item_id] ?? item.observacion ?? ''}
                        onChange={(e) => setObservations((prev) => ({ ...prev, [item.instance_item_id]: e.target.value }))}
                        onBlur={() => saveObs(item)}
                        className="flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm placeholder:text-gray-400 focus:border-pillado-green-500 focus:outline-none disabled:bg-gray-100 disabled:opacity-50"
                      />
                      <button
                        type="button" disabled={readOnly || uploadingItemId === item.instance_item_id}
                        onClick={() => fileInputRefs.current[item.instance_item_id]?.click()}
                        className={`flex h-10 w-10 items-center justify-center rounded-lg border transition-colors disabled:opacity-50 ${
                          item.foto_url ? 'border-green-300 bg-green-50 text-green-600'
                            : item.requiere_foto ? 'border-blue-300 bg-blue-50 text-blue-600 hover:bg-blue-100'
                            : 'border-gray-200 text-gray-500 hover:bg-blue-50 hover:text-blue-600 hover:border-blue-300'}`}
                      >
                        {uploadingItemId === item.instance_item_id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                      </button>
                      <input
                        ref={(el) => { fileInputRefs.current[item.instance_item_id] = el }}
                        type="file" accept="image/*,video/*" className="hidden"
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePhoto(item, f); e.target.value = '' }}
                      />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
            )}
          </div>
        )
      })}

      {/* Agregar tarea (solo en preparación) */}
      {mode === 'edit' && (
        <div className="flex items-end gap-2 border-t pt-3">
          <div className="flex-1">
            <label className="mb-1 block text-xs font-medium text-gray-500">Agregar tarea a esta OT</label>
            <input
              type="text" value={nuevaTarea} onChange={(e) => setNuevaTarea(e.target.value)}
              placeholder="Descripción de la tarea"
              onKeyDown={(e) => { if (e.key === 'Enter') agregarTarea() }}
              className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm"
            />
          </div>
          {/* [MIG536] Manuel: el jefe elige cómo se responde la tarea. */}
          <div className="w-36">
            <label className="mb-1 block text-xs font-medium text-gray-500">Se responde con</label>
            <select value={nuevoTipo} onChange={(e) => setNuevoTipo(e.target.value as 'ok_no_ok' | 'texto')}
                    className="h-10 w-full rounded-lg border border-gray-300 bg-white px-2 text-sm">
              <option value="ok_no_ok">OK / NO OK</option>
              <option value="texto">Texto (escribe)</option>
            </select>
          </div>
          <div className="w-20">
            <label className="mb-1 block text-xs font-medium text-gray-500">Min</label>
            <input type="number" min="0" value={nuevoTiempo} onChange={(e) => setNuevoTiempo(e.target.value)}
                   className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm" />
          </div>
          <Button variant="secondary" onClick={agregarTarea} disabled={!nuevaTarea.trim() || busy}>
            <Plus className="h-4 w-4 mr-1" /> Agregar
          </Button>
        </div>
      )}
    </div>
  )
}

function EvidenciasTab({ otId, disabled }: { otId: string; disabled?: boolean }) {
  const { data: evidencias, isLoading } = useEvidenciasOT(otId)
  const addEvidencia = useAddEvidencia()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploadTipo, setUploadTipo] = useState('durante')
  const [uploadDesc, setUploadDesc] = useState('')
  const [showUploadForm, setShowUploadForm] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploadSuccess, setUploadSuccess] = useState(false)

  const categorias = ['antes', 'durante', 'después']

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    setUploadError(null)
    setUploadSuccess(false)

    addEvidencia.mutate(
      { otId, archivo: file, tipo: uploadTipo, descripcion: uploadDesc || undefined },
      {
        onSuccess: () => {
          setUploadSuccess(true)
          setUploadDesc('')
          setShowUploadForm(false)
          if (fileInputRef.current) fileInputRef.current.value = ''
          setTimeout(() => setUploadSuccess(false), 3000)
        },
        onError: (err: any) => {
          setUploadError(err?.message || 'Error al subir evidencia')
        },
      }
    )
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Spinner size="md" className="text-pillado-green-500" />
      </div>
    )
  }

  const evidenciasList = (evidencias ?? []) as any[]

  // Count by tipo
  const countByTipo = evidenciasList.reduce((acc: Record<string, number>, e: any) => {
    const t = e.tipo || 'otro'
    acc[t] = (acc[t] || 0) + 1
    return acc
  }, {} as Record<string, number>)
  const tipoLabels = ['antes', 'durante', 'después', 'documento', 'firma']

  return (
    <div className="space-y-6">
      {/* Summary */}
      {evidenciasList.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 border border-blue-200 p-3 text-sm text-blue-700">
          <span className="font-semibold">{evidenciasList.length} evidencia{evidenciasList.length !== 1 ? 's' : ''} cargada{evidenciasList.length !== 1 ? 's' : ''}</span>
          <span className="text-blue-400">|</span>
          {tipoLabels.filter((t) => countByTipo[t]).map((t) => (
            <Badge key={t} className="bg-blue-100 text-blue-700 text-xs">
              {t.charAt(0).toUpperCase() + t.slice(1)}: {countByTipo[t]}
            </Badge>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Sin evidencias
        </div>
      )}

      {/* Notas del operador (anexo desde la app de taller, tipo='nota') */}
      {(() => {
        const notas = evidenciasList.filter((e: any) => e.tipo === 'nota')
        if (notas.length === 0) return null
        return (
          <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3">
            <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-blue-800">
              <StickyNote className="h-4 w-4" /> Notas del operador ({notas.length})
              <span className="text-[11px] font-normal text-gray-500">— anexos por si se escapó algo del checklist</span>
            </h4>
            <div className="space-y-2">
              {notas.map((n: any) => {
                const meta = (n.metadata ?? {}) as Record<string, any>
                const fotos: string[] = Array.isArray(meta.fotos)
                  ? meta.fotos.filter(Boolean)
                  : (n.archivo_url ? [n.archivo_url] : [])
                return (
                  <div key={n.id} className="rounded-lg border border-gray-100 bg-white px-3 py-2">
                    <p className="whitespace-pre-wrap text-sm text-gray-800">{n.descripcion}</p>
                    {fotos.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {fotos.map((url: string, i: number) => {
                          const esVideo = /\.(mp4|mov|webm|m4v|3gp)(\?|$)/i.test(url)
                          return esVideo ? (
                            <video key={i} src={url} controls className="h-16 w-16 rounded-lg border object-cover" />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img key={i} src={url} alt={`nota ${i + 1}`} onClick={() => window.open(url, '_blank')}
                                 className="h-16 w-16 cursor-pointer rounded-lg border object-cover" />
                          )
                        })}
                      </div>
                    )}
                    <p className="mt-1 text-[11px] text-gray-500">
                      {meta.autor ? `${meta.autor} · ` : ''}{new Date(n.created_at).toLocaleString('es-CL')}
                    </p>
                    <NotaANoConformidad notaId={n.id} ncId={meta.nc_id ?? null} otId={otId} />
                  </div>
                )
              })}
            </div>
          </div>
        )
      })()}

      {/* Upload controls */}
      <div className="space-y-3">
        {disabled && (
          <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Esta OT está cerrada. No se puede agregar evidencia.
          </div>
        )}
        {!disabled && !showUploadForm && (
          <Button
            variant="primary"
            size="lg"
            className="w-full sm:w-auto"
            onClick={() => setShowUploadForm(true)}
          >
            <Camera className="h-5 w-5" />
            Subir Evidencia
          </Button>
        )}
        {!disabled && showUploadForm && (
          <Card>
            <CardContent className="space-y-3 p-4">
              <div className="flex gap-3">
                <div className="flex-1">
                  <label className="mb-1 block text-xs font-medium text-gray-500">Tipo</label>
                  <select
                    value={uploadTipo}
                    onChange={(e) => setUploadTipo(e.target.value)}
                    className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                  >
                    <option value="antes">Antes</option>
                    <option value="durante">Durante</option>
                    <option value="después">Después</option>
                  </select>
                </div>
                <div className="flex-[2]">
                  <label className="mb-1 block text-xs font-medium text-gray-500">Descripción</label>
                  <input
                    type="text"
                    value={uploadDesc}
                    onChange={(e) => setUploadDesc(e.target.value)}
                    placeholder="Descripción de la foto..."
                    className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={addEvidencia.isPending}
                >
                  {addEvidencia.isPending ? (
                    <Spinner size="sm" className="mr-1" />
                  ) : (
                    <Upload className="mr-1 h-4 w-4" />
                  )}
                  Seleccionar archivo
                </Button>
                <Button variant="secondary" onClick={() => setShowUploadForm(false)}>
                  Cancelar
                </Button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                className="hidden"
                onChange={handleFileSelect}
              />
            </CardContent>
          </Card>
        )}

        {uploadSuccess && (
          <div className="flex items-center gap-2 rounded-lg bg-green-50 p-3 text-sm text-green-700">
            <CheckCircle2 className="h-4 w-4" />
            Evidencia subida correctamente
          </div>
        )}
        {uploadError && (
          <div className="flex items-center gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
            <XCircle className="h-4 w-4" />
            {uploadError}
          </div>
        )}
      </div>

      {/* Evidence by category */}
      {categorias.map((cat) => {
        const fotos = evidenciasList.filter((e: any) => e.tipo === cat)
        return (
          <div key={cat}>
            <h4 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">
              {cat.charAt(0).toUpperCase() + cat.slice(1)} ({fotos.length})
            </h4>
            {fotos.length === 0 ? (
              <p className="text-sm text-gray-500">Sin evidencias</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {fotos.map((f: any) => (
                  <div
                    key={f.id}
                    className="group relative aspect-square overflow-hidden rounded-xl border border-gray-200 bg-gray-100"
                  >
                    {f.archivo_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={f.archivo_url}
                        alt={f.descripcion || 'Evidencia'}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center">
                        <ImageIcon className="h-10 w-10 text-gray-300" />
                      </div>
                    )}
                    <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/60 to-transparent p-2">
                      <p className="text-xs font-medium text-white">{f.descripcion || '—'}</p>
                      <p className="text-[10px] text-white/70">
                        {f.created_at ? formatDateTime(f.created_at) : ''}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}

      {evidenciasList.length === 0 && (
        <p className="py-4 text-center text-gray-500">No hay evidencias registradas</p>
      )}
    </div>
  )
}

function MaterialesTab({ otId, faenaId, activoId, disabled, userId }: { otId: string; faenaId?: string; activoId?: string; disabled?: boolean; userId?: string }) {
  return (
    <div className="space-y-4">
      <PanelMateriales otId={otId} otCerrada={disabled} puedeDespachar />
      <MaterialesMovimientos otId={otId} faenaId={faenaId} activoId={activoId} disabled={disabled} userId={userId} />
    </div>
  )
}

function MaterialesMovimientos({ otId, faenaId, activoId, disabled, userId }: { otId: string; faenaId?: string; activoId?: string; disabled?: boolean; userId?: string }) {
  const { data: materiales, isLoading } = useMaterialesOT(otId)
  const { data: bodegas } = useBodegas(faenaId)
  const [selectedBodega, setSelectedBodega] = useState('')
  const { data: stockData } = useStockBodega(selectedBodega ? { bodega_id: selectedBodega } : undefined)
  const registrarSalida = useRegistrarSalida()

  const [showForm, setShowForm] = useState(false)
  const [selectedProducto, setSelectedProducto] = useState<any>(null)
  const [cantidad, setCantidad] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [formSuccess, setFormSuccess] = useState(false)

  // Auto-select first bodega
  const bodegasList = (bodegas ?? []) as any[]
  useEffect(() => {
    if (bodegasList.length > 0 && !selectedBodega) {
      setSelectedBodega(bodegasList[0].id)
    }
  }, [bodegasList.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const stockItems = (stockData ?? []) as any[]
  const stockById = new Map<string, any>()
  for (const s of stockItems) stockById.set(s.producto_id || s.producto?.id, s)
  // Sugerencias sobre TODO el catálogo; el stock de la bodega se anexa por producto.
  const { data: catalogo = [] } = useBuscarProductos(searchTerm)
  const sugerencias = (catalogo as any[]).map((p) => {
    const stk = stockById.get(p.id)
    return {
      producto_id: p.id,
      producto: { id: p.id, nombre: p.nombre, codigo: p.codigo, unidad_medida: p.unidad_medida, costo_unitario_actual: p.costo_unitario_actual },
      cantidad: stk?.cantidad ?? 0,
      costo_promedio: stk?.costo_promedio ?? p.costo_unitario_actual ?? 0,
      bodega_id: selectedBodega,
    }
  })

  function handleRegistrarConsumo() {
    if (!selectedProducto) { setFormError('Seleccione un producto'); return }
    const qty = parseFloat(cantidad)
    if (!qty || qty <= 0) { setFormError('Ingrese una cantidad válida'); return }
    if (qty > (selectedProducto.cantidad ?? 0)) { setFormError('Stock insuficiente'); return }
    if (!userId) { setFormError('Usuario no identificado'); return }

    setFormError(null)
    registrarSalida.mutate(
      {
        bodega_id: selectedBodega,
        producto_id: selectedProducto.producto_id || selectedProducto.producto?.id,
        cantidad: qty,
        ot_id: otId,
        activo_id: activoId || null,
        usuario_id: userId,
        motivo: 'Consumo en OT',
      },
      {
        onSuccess: () => {
          setFormSuccess(true)
          setSelectedProducto(null)
          setCantidad('')
          setSearchTerm('')
          setTimeout(() => setFormSuccess(false), 3000)
        },
        onError: (err: any) => {
          setFormError(err?.message || 'Error al registrar consumo')
        },
      }
    )
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Spinner size="md" className="text-pillado-green-500" />
      </div>
    )
  }

  const items = (materiales ?? []) as any[]
  const total = items.reduce((s: number, m: any) => s + (m.costo_total ?? m.cantidad * m.costo_unitario), 0)

  return (
    <div>
      {/* Formulario de registro de materiales */}
      {!disabled && (
        <div className="mb-6">
          {!showForm ? (
            <Button variant="primary" className="w-full sm:w-auto" onClick={() => setShowForm(true)}>
              <Plus className="h-4 w-4" />
              Registrar Consumo de Material
            </Button>
          ) : (
            <Card>
              <CardContent className="space-y-3 p-4">
                <h4 className="text-sm font-semibold text-gray-700">Registrar Consumo</h4>
                {bodegasList.length > 1 && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-500">Bodega</label>
                    <select
                      value={selectedBodega}
                      onChange={(e) => { setSelectedBodega(e.target.value); setSelectedProducto(null) }}
                      className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                    >
                      {bodegasList.map((b: any) => (
                        <option key={b.id} value={b.id}>{b.nombre}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-500">Producto</label>
                  {selectedProducto ? (
                    <div className="flex items-center justify-between rounded-lg border border-green-300 bg-green-50 px-3 py-2">
                      <div>
                        <p className="text-sm font-medium text-gray-900">{selectedProducto.producto?.nombre}</p>
                        <p className="text-xs text-gray-500">
                          Stock: {selectedProducto.cantidad} {selectedProducto.producto?.unidad_medida} | Costo: {formatCLP(selectedProducto.costo_promedio ?? selectedProducto.producto?.costo_unitario_actual ?? 0)}
                        </p>
                      </div>
                      <button onClick={() => { setSelectedProducto(null); setSearchTerm('') }} className="text-gray-500 hover:text-gray-600">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                        <input
                          type="text"
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          placeholder="Buscar por nombre o código..."
                          className="h-10 w-full rounded-lg border border-gray-300 pl-10 pr-3 text-sm"
                        />
                      </div>
                      {searchTerm && sugerencias.length > 0 && (
                        <div className="max-h-40 overflow-y-auto rounded-lg border border-gray-200 bg-white">
                          {sugerencias.slice(0, 8).map((s: any) => (
                            <button
                              key={`${s.producto_id}-${s.bodega_id}`}
                              type="button"
                              onClick={() => { setSelectedProducto(s); setSearchTerm('') }}
                              className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-gray-50"
                            >
                              <span className="font-medium">{s.producto?.codigo} · {s.producto?.nombre}</span>
                              <span className={`text-xs ${s.cantidad > 0 ? 'text-gray-500' : 'text-amber-600'}`}>
                                {s.cantidad > 0 ? `${s.cantidad} ${s.producto?.unidad_medida}` : 'sin stock'}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchTerm && sugerencias.length === 0 && (
                        <p className="text-xs text-gray-500">Sin resultados</p>
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-500">Cantidad</label>
                  <input
                    type="number"
                    value={cantidad}
                    onChange={(e) => setCantidad(e.target.value)}
                    min="0.01"
                    step="0.01"
                    max={selectedProducto?.cantidad ?? undefined}
                    placeholder={selectedProducto ? `Máx: ${selectedProducto.cantidad}` : 'Cantidad'}
                    className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm"
                  />
                </div>
                {formError && (
                  <div className="flex items-center gap-2 rounded-lg bg-red-50 p-2 text-xs text-red-700">
                    <XCircle className="h-3.5 w-3.5" /> {formError}
                  </div>
                )}
                {formSuccess && (
                  <div className="flex items-center gap-2 rounded-lg bg-green-50 p-2 text-xs text-green-700">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Material registrado correctamente
                  </div>
                )}
                <div className="flex gap-2">
                  <Button
                    variant="primary"
                    onClick={handleRegistrarConsumo}
                    disabled={registrarSalida.isPending || !selectedProducto || !cantidad}
                  >
                    {registrarSalida.isPending ? <Spinner size="sm" className="mr-1" /> : <Plus className="h-4 w-4 mr-1" />}
                    Registrar
                  </Button>
                  <Button variant="secondary" onClick={() => { setShowForm(false); setFormError(null) }}>
                    Cancelar
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Resumen de Costos */}
      {items.length > 0 && (
        <>
          <div className="mb-4 rounded-lg bg-gray-50 border border-gray-200 p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Resumen de Costos</p>
              <p className="text-sm text-gray-700 mt-1">{items.length} material{items.length !== 1 ? 'es' : ''} consumido{items.length !== 1 ? 's' : ''}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-gray-500">Costo Total</p>
              <p className="text-lg font-bold text-gray-900">{formatCLP(total)}</p>
            </div>
          </div>

          {/* Desktop */}
          <div className="hidden sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Producto</TableHead>
                  <TableHead className="text-center">Cantidad</TableHead>
                  <TableHead className="text-right">Costo Unit.</TableHead>
                  <TableHead className="text-right">Costo Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((m: any) => (
                  <TableRow key={m.id}>
                    <TableCell className="font-medium">
                      {m.producto?.nombre || m.producto_id}
                    </TableCell>
                    <TableCell className="text-center">
                      {m.cantidad} {m.producto?.unidad_medida || ''}
                    </TableCell>
                    <TableCell className="text-right">{formatCLP(m.costo_unitario)}</TableCell>
                    <TableCell className="text-right font-medium">
                      {formatCLP(m.costo_total ?? m.cantidad * m.costo_unitario)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Mobile */}
          <div className="space-y-2 sm:hidden">
            {items.map((m: any) => (
              <Card key={m.id}>
                <CardContent className="p-3">
                  <p className="text-sm font-medium">{m.producto?.nombre || m.producto_id}</p>
                  <div className="mt-1 flex justify-between text-xs text-gray-500">
                    <span>
                      {m.cantidad} {m.producto?.unidad_medida || ''} x {formatCLP(m.costo_unitario)}
                    </span>
                    <span className="font-semibold text-gray-900">
                      {formatCLP(m.costo_total ?? m.cantidad * m.costo_unitario)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="mt-4 flex justify-end border-t border-gray-200 pt-4">
            <div className="text-right">
              <p className="text-sm text-gray-500">Total Materiales</p>
              <p className="text-xl font-bold text-gray-900">{formatCLP(total)}</p>
            </div>
          </div>
        </>
      )}

      {items.length === 0 && !showForm && (
        <div className="py-8 text-center">
          <Package className="mx-auto h-10 w-10 text-gray-300 mb-2" />
          <p className="text-gray-500">No se han registrado materiales en esta OT</p>
        </div>
      )}
    </div>
  )
}

function ValorizacionTab({ ot, otId, userId, disabled }: { ot: any; otId: string; userId: string; disabled?: boolean }) {
  const { data: materialesData } = useMaterialesOT(otId)
  const [horasHombre, setHorasHombre] = useState(String(ot.horas_hombre ?? ''))
  const [tarifaHora, setTarifaHora] = useState(String(ot.tarifa_hora ?? ''))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const materiales = (materialesData ?? []) as any[]
  const costoMateriales = materiales.reduce((s: number, m: any) => s + (m.costo_total ?? m.cantidad * m.costo_unitario), 0)
  const hh = parseFloat(horasHombre) || 0
  const th = parseFloat(tarifaHora) || 0
  const costoManoObra = hh * th
  const costoTotal = costoMateriales + costoManoObra

  async function handleSaveCostos() {
    setSaving(true)
    try {
      await supabase
        .from('ordenes_trabajo')
        .update({
          horas_hombre: hh,
          tarifa_hora: th,
          costo_mano_obra: costoManoObra,
        })
        .eq('id', otId)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch {
      // silently fail
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Resumen general */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl bg-blue-50 border border-blue-200 p-4 text-center">
          <p className="text-xs font-medium text-blue-600 uppercase tracking-wider">Materiales</p>
          <p className="mt-1 text-2xl font-bold text-blue-700">{formatCLP(costoMateriales)}</p>
          <p className="text-xs text-blue-500">{materiales.length} item{materiales.length !== 1 ? 's' : ''}</p>
        </div>
        <div className="rounded-xl bg-purple-50 border border-purple-200 p-4 text-center">
          <p className="text-xs font-medium text-purple-600 uppercase tracking-wider">Mano de Obra</p>
          <p className="mt-1 text-2xl font-bold text-purple-700">{formatCLP(costoManoObra)}</p>
          <p className="text-xs text-purple-500">{hh} hrs x {formatCLP(th)}/hr</p>
        </div>
        <div className="rounded-xl bg-green-50 border border-green-200 p-4 text-center">
          <p className="text-xs font-medium text-green-600 uppercase tracking-wider">Costo Total</p>
          <p className="mt-1 text-2xl font-bold text-green-700">{formatCLP(costoTotal)}</p>
        </div>
      </div>

      {/* Editar costos mano de obra */}
      {!disabled && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <h4 className="text-sm font-semibold text-gray-700">Costos de Mano de Obra</h4>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-500">Horas Hombre</label>
                <input
                  type="number"
                  value={horasHombre}
                  onChange={(e) => setHorasHombre(e.target.value)}
                  min="0"
                  step="0.5"
                  placeholder="0"
                  className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-500">Tarifa/Hora (CLP)</label>
                <input
                  type="number"
                  value={tarifaHora}
                  onChange={(e) => setTarifaHora(e.target.value)}
                  min="0"
                  step="100"
                  placeholder="0"
                  className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm"
                />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Button variant="primary" onClick={handleSaveCostos} disabled={saving}>
                {saving ? <Spinner size="sm" className="mr-1" /> : <DollarSign className="h-4 w-4 mr-1" />}
                Guardar Costos
              </Button>
              {saved && (
                <span className="flex items-center gap-1 text-xs text-green-600">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Guardado
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Desglose de materiales */}
      {materiales.length > 0 && (
        <div>
          <h4 className="mb-2 text-sm font-semibold text-gray-700">Desglose de Materiales</h4>
          <div className="space-y-1">
            {materiales.map((m: any) => (
              <div key={m.id} className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 text-sm">
                <span>{m.producto?.nombre || m.producto_id}</span>
                <span className="font-medium">
                  {m.cantidad} {m.producto?.unidad_medida} x {formatCLP(m.costo_unitario)} = {formatCLP(m.costo_total ?? m.cantidad * m.costo_unitario)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function HistorialTab({ otId }: { otId: string }) {
  const { data: historial, isLoading } = useHistorialOT(otId)

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Spinner size="md" className="text-pillado-green-500" />
      </div>
    )
  }

  const items = (historial ?? []) as any[]

  if (items.length === 0) {
    return <p className="py-8 text-center text-gray-500">No hay historial registrado</p>
  }

  return (
    <div className="relative ml-4 border-l-2 border-gray-200 pl-6">
      {items.map((h: any, idx: number) => (
        <div key={h.id || idx} className="relative mb-8 last:mb-0">
          <div className="absolute -left-[31px] top-0 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-gray-200">
            <div
              className={`h-2.5 w-2.5 rounded-full ${
                idx === items.length - 1 ? 'bg-pillado-green-500' : 'bg-gray-400'
              }`}
            />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={getEstadoOTColor(h.estado_nuevo || h.estado || '')}>
                {getEstadoOTLabel(h.estado_nuevo || h.estado || '')}
              </Badge>
              <span className="text-xs text-gray-500">
                {h.created_at ? formatDateTime(h.created_at) : ''}
              </span>
            </div>
            <p className="mt-1 text-sm text-gray-700">{h.detalle || h.observacion || ''}</p>
            <p className="text-xs text-gray-500">{h.usuario_nombre || h.usuario_id || ''}</p>
          </div>
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Editar OT Card
// ---------------------------------------------------------------------------
function EditarOTCard({ otData, otId }: { otData: any; otId: string }) {
  const updateOT = useUpdateOT()
  const qc = useQueryClient()
  const [prioridad, setPrioridad] = useState(otData.prioridad || 'normal')
  const [fechaProgramada, setFechaProgramada] = useState(otData.fecha_programada || '')
  const [tecnicoId, setTecnicoId] = useState(otData.tecnico_id || '')
  const [observaciones, setObservaciones] = useState(otData.observaciones || '')
  // [07-09] Manuel: «en editar órdenes no puedo editar la pareja de mecánicos
  // asignada en primera instancia». La pareja es de las JORNADAS del plan
  // (rpcSetCuadrilla, MIG451) — se edita acá mismo, junto al resto de la OT.
  const { data: jornadas = [] } = useQuery({
    queryKey: ['ot-jornadas', otId], queryFn: () => getJornadasDeOT(otId),
    enabled: !!otId, staleTime: 30_000,
  })
  const [parejaSel, setParejaSel] = useState<string[] | null>(null)
  // Responsable = técnico del catálogo de taller (misma lista que el plan
  // semanal, MIG195) — no cuentas de la plataforma.
  const [tecnicos, setTecnicos] = useState<{id: string; nombre: string; especialidad: string; usuario_perfil_id: string | null}[]>([])
  const [editSuccess, setEditSuccess] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('taller_tecnicos').select('id, nombre, especialidad, usuario_perfil_id').eq('activo', true).order('nombre')
      .then(({ data }) => {
        if (data) setTecnicos(data as {id: string; nombre: string; especialidad: string; usuario_perfil_id: string | null}[])
      })
  }, [])

  // Nombres actuales de la pareja (texto de las jornadas) → ids del catálogo.
  const nombresPareja = Array.from(new Set(
    jornadas.flatMap((j: any) => (j.cuadrilla ?? '').split(',')).map((n: string) => n.trim()).filter(Boolean),
  ))
  const parejaActualIds = tecnicos
    .filter((t) => nombresPareja.some((n) => n.toLowerCase() === t.nombre.trim().toLowerCase()))
    .map((t) => t.id)
  const pareja = parejaSel ?? parejaActualIds
  const togglePareja = (id: string) =>
    setParejaSel(() => {
      const p = pareja
      if (p.includes(id)) return p.filter((x) => x !== id)
      if (p.length >= MAX_MECANICOS) return [...p.slice(1), id]  // entra el nuevo, sale el más antiguo
      return [...p, id]
    })

  async function handleGuardar() {
    setEditError(null)
    setEditSuccess(false)
    // La pareja se escribe en TODAS las jornadas de la visita (regla del
    // banner del plan): el plan y la OT no pueden discrepar.
    let tecnicoFinal = tecnicoId
    if (parejaSel !== null && jornadas.length > 0) {
      if (parejaSel.length === 0) {
        setEditError('La pareja no puede quedar vacía: elige 1 o 2 técnicos.')
        return
      }
      try {
        for (const j of jornadas as any[]) {
          await rpcSetCuadrilla(j.plan_ot_id, parejaSel, 'Editada desde Editar Orden')
        }
        qc.invalidateQueries({ queryKey: ['ot-jornadas', otId] })
        setParejaSel(null)
      } catch (e) {
        setEditError((e as Error).message)
        return
      }
      // [07-09] Manuel: «solo deja una opción». Con la OT en el plan, la
      // pareja manda: el responsable de la OT se deriva del primer técnico
      // elegido, sin un segundo selector que diga otra cosa.
      tecnicoFinal = parejaSel[0]
      setTecnicoId(parejaSel[0])
    }
    const tec = tecnicos.find((t) => t.id === tecnicoFinal)
    updateOT.mutate(
      {
        id: otId,
        data: {
          prioridad,
          fecha_programada: fechaProgramada || null,
          tecnico_id: tecnicoFinal || null,
          // La cuenta responsable sigue al técnico (si tiene login propio);
          // sin técnico elegido se conserva la cuenta que ya tenía la OT.
          responsable_id: tecnicoFinal ? (tec?.usuario_perfil_id ?? null) : (otData.responsable_id ?? null),
          observaciones: observaciones || null,
        },
      },
      {
        onSuccess: () => {
          setEditSuccess(true)
          setTimeout(() => setEditSuccess(false), 4000)
        },
        onError: (err: any) => {
          setEditError(err?.message || 'Error al guardar cambios')
        },
      }
    )
  }

  return (
    <Card className="mb-4 mt-4">
      <CardContent className="p-4 sm:p-6">
        <div className="mb-4 flex items-center gap-2">
          <Pencil className="h-4 w-4 text-pillado-green-600" />
          <h3 className="text-sm font-bold text-gray-900">Editar Orden</h3>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500">Prioridad</label>
            <select
              value={prioridad}
              onChange={(e) => setPrioridad(e.target.value)}
              className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-700 focus:border-pillado-green-500 focus:outline-none focus:ring-2 focus:ring-pillado-green-500/20"
            >
              <option value="emergencia">Emergencia</option>
              <option value="urgente">Urgente</option>
              <option value="alta">Alta</option>
              <option value="normal">Normal</option>
              <option value="baja">Baja</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500">Fecha Programada</label>
            <input
              type="date"
              value={fechaProgramada}
              onChange={(e) => setFechaProgramada(e.target.value)}
              className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-700 focus:border-pillado-green-500 focus:outline-none focus:ring-2 focus:ring-pillado-green-500/20"
            />
          </div>
          {/* [07-09] Con la OT en el plan hay UNA sola opción: la pareja.
              El responsable se deriva de ella; este selector queda solo
              para OTs sin jornadas planificadas. */}
          {jornadas.length === 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-500">Responsable (técnico de taller)</label>
              <select
                value={tecnicoId}
                onChange={(e) => setTecnicoId(e.target.value)}
                className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-700 focus:border-pillado-green-500 focus:outline-none focus:ring-2 focus:ring-pillado-green-500/20"
              >
                <option value="">Sin asignar</option>
                {tecnicos.map((t) => (
                  <option key={t.id} value={t.id}>{t.nombre} ({t.especialidad})</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500">Observaciones</label>
            <textarea
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              placeholder="Observaciones..."
              rows={2}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 focus:border-pillado-green-500 focus:outline-none focus:ring-2 focus:ring-pillado-green-500/20"
            />
          </div>
          {jornadas.length > 0 && (
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-gray-500">
                Mecánicos (todas las jornadas del plan) <span className="font-normal text-gray-500">— máximo {MAX_MECANICOS}</span>
              </label>
              <div className="flex flex-wrap gap-1">
                {tecnicos.map((t) => {
                  const on = pareja.includes(t.id)
                  return (
                    <button key={t.id} type="button" onClick={() => togglePareja(t.id)}
                            className={`rounded border px-2 py-1 text-[11px] ${
                              on ? 'border-pillado-green-600 bg-pillado-green-600 text-white'
                                 : 'border-gray-200 bg-white text-gray-600'}`}>
                      {t.nombre}
                      {t.especialidad && <span className={`ml-1 text-[9px] ${on ? 'text-green-100' : 'text-gray-500'}`}>{t.especialidad}</span>}
                    </button>
                  )
                })}
              </div>
              <p className="mt-1 text-[11px] text-gray-500">
                Se guarda en las {jornadas.length} jornada{jornadas.length > 1 ? 's' : ''} del plan al apretar «Guardar Cambios».
              </p>
            </div>
          )}
        </div>
        <div className="mt-4 flex items-center gap-3">
          <Button
            variant="primary"
            onClick={handleGuardar}
            disabled={updateOT.isPending}
          >
            {updateOT.isPending ? <Spinner size="sm" className="mr-1" /> : <Pencil className="h-4 w-4 mr-1" />}
            Guardar Cambios
          </Button>
          {editSuccess && (
            <span className="flex items-center gap-1 text-xs text-green-600">
              <CheckCircle2 className="h-3.5 w-3.5" /> Cambios guardados
            </span>
          )}
          {editError && (
            <span className="flex items-center gap-1 text-xs text-red-600">
              <XCircle className="h-3.5 w-3.5" /> {editError}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
const TIPOS_DE_TALLER = ['correctivo', 'preventivo', 'inspeccion', 'inspeccion_recepcion']
const ESTADOS_POR_TRABAJAR = ['creada', 'asignada', 'pausada']

function PlanSemanalBanner({ otId, tipo, estado, tecnicoId }: {
  otId: string; tipo: string; estado: string; tecnicoId?: string | null
}) {
  const qc = useQueryClient()
  const { rol } = usePermissions()
  // [03-09] El jefe verifica el checklist acá mismo y manda a producción:
  // también acá tiene que poder cambiar la pareja de mecánicos, sin ir al
  // Kanban del plan. rpcSetCuadrilla (MIG451) escribe tabla + texto.
  const puedeEditarCuadrilla = ['administrador', 'subgerente_operaciones',
    'jefe_mantenimiento', 'supervisor', 'planificador'].includes(rol ?? '')
  const { data: jornadas = [], isSuccess } = useQuery({ queryKey: ['ot-jornadas', otId], queryFn: () => getJornadasDeOT(otId), enabled: !!otId, staleTime: 30_000 })
  const porTrabajar = ESTADOS_POR_TRABAJAR.includes(estado) && TIPOS_DE_TALLER.includes(tipo)
  const { data: faltaMedidor } = useQuery({
    queryKey: ['ot-medidores-pendientes', otId], queryFn: () => medidoresPendientes(otId),
    enabled: porTrabajar && jornadas.length > 0, staleTime: 30_000, retry: false,
  })
  const { data: tecnicos = [] } = useQuery({
    queryKey: ['taller-tecnicos-activos'], queryFn: () => getTallerTecnicos(),
    staleTime: 300_000, enabled: puedeEditarCuadrilla,
  })
  const [editando, setEditando] = useState(false)
  const [sel, setSel] = useState<string[]>([])
  const [errorCuadrilla, setErrorCuadrilla] = useState<string | null>(null)

  // [MIG455] Deduplicar por NOMBRE, no por el texto completo de cada jornada.
  // «Marco Díaz, Joel Coo», «Marco Díaz» y «Joel Coo, Marco Díaz» son tres textos
  // distintos: un Set sobre ellos los deja pasar a los tres y la lista repite gente.
  const cuadrillas = Array.from(new Set(
    jornadas.flatMap((j) => (j.cuadrilla ?? '').split(',')).map((n) => n.trim()).filter(Boolean),
  )).sort((a, b) => a.localeCompare(b, 'es'))

  const guardar = useMutation({
    mutationFn: async () => {
      // La pareja es de la VISITA: se escribe en cada jornada para que el plan
      // y la OT no puedan discrepar (misma regla que el modal del conjunto).
      for (const j of jornadas) {
        await rpcSetCuadrilla(j.plan_ot_id, sel, 'Editada desde la OT al verificar el checklist')
      }
    },
    onSuccess: () => {
      setEditando(false); setErrorCuadrilla(null)
      qc.invalidateQueries({ queryKey: ['ot-jornadas', otId] })
    },
    onError: (e) => setErrorCuadrilla((e as Error).message),
  })

  if (jornadas.length === 0) {
    return isSuccess && porTrabajar && puedeEditarCuadrilla
      ? <AgendarEnPlan otId={otId} tecnicoId={tecnicoId} /> : null
  }
  const responsable = cuadrillas.length ? cuadrillas.join(' · ') : (jornadas.find((j) => j.responsable)?.responsable ?? 'Sin asignar')

  const abrirEditor = () => {
    // Pre-marcar a los que ya están, casando el nombre del texto con el catálogo.
    const actuales = new Set(cuadrillas.map((n) => n.toLowerCase()))
    setSel(tecnicos.filter((t) => actuales.has(t.nombre.trim().toLowerCase())).map((t) => t.id))
    setErrorCuadrilla(null)
    setEditando(true)
  }
  // El RPC acepta máximo MAX_MECANICOS (MIG624: 4; antes la pareja).
  const toggleTec = (id: string) =>
    setSel((p) => {
      if (p.includes(id)) return p.filter((x) => x !== id)
      if (p.length >= MAX_MECANICOS) return [...p.slice(1), id]  // entra el nuevo, sale el más antiguo
      return [...p, id]
    })

  return (
    <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-3">
      <div className="text-sm font-medium text-blue-800">
        📅 Programada en el plan semanal — {jornadas.length} jornada{jornadas.length > 1 ? 's' : ''}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {jornadas.map((j, i) => (
          <span key={i} className="rounded border border-blue-200 bg-white px-2 py-0.5 text-xs capitalize text-blue-900">
            {(j.dia_nombre ?? '').slice(0, 3)} {new Date(j.dia_fecha + 'T12:00:00').toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })}
            {j.horas_planificadas ? ` · ${j.horas_planificadas}h` : ''}
          </span>
        ))}
      </div>
      {faltaMedidor && (
        <p className="mt-2 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
          Para que el mecánico pueda empezar: confirmar los medidores en «Anotar horómetro / km», con la lectura real del equipo.
        </p>
      )}

      {editando ? (
        <div className="mt-2 rounded-lg border border-blue-200 bg-white p-2.5">
          <p className="text-xs font-semibold text-gray-700">
            ¿Quiénes trabajan esta visita? <span className="font-normal text-gray-500">(máximo {MAX_MECANICOS})</span>
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {tecnicos.map((t) => {
              const on = sel.includes(t.id)
              return (
                <button key={t.id} type="button" onClick={() => toggleTec(t.id)} title={t.especialidad || undefined}
                        className={`rounded border px-2 py-1 text-[11px] ${
                          on ? 'border-blue-500 bg-blue-500 text-white' : 'border-gray-200 bg-white text-gray-600'}`}>
                  {t.nombre}
                  {t.especialidad && <span className={`ml-1 text-[9px] ${on ? 'text-blue-100' : 'text-gray-500'}`}>{t.especialidad}</span>}
                </button>
              )
            })}
          </div>
          {errorCuadrilla && (
            <p className="mt-1.5 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-700">{errorCuadrilla}</p>
          )}
          <div className="mt-2 flex gap-2">
            <Button size="sm" disabled={sel.length === 0 || guardar.isPending} onClick={() => guardar.mutate()}>
              {guardar.isPending ? <Spinner className="mr-1 h-3.5 w-3.5" /> : null}
              Guardar cuadrilla ({sel.length})
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditando(false)} disabled={guardar.isPending}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-blue-700">
          <span>Responsable / cuadrilla del plan: <b>{responsable}</b></span>
          {puedeEditarCuadrilla && (
            <button type="button" onClick={abrirEditor}
                    className="font-semibold text-blue-600 underline">
              Cambiar la pareja
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// [Ola 1 offline 05-12-2026] El detalle vivía en app/dashboard/ordenes-trabajo/[id]/page.tsx.
// Una ruta con [id] no se puede guardar para abrir sin señal (cada OT es otra
// página); ahora el mismo detalle se muestra también en la página fija
// /dashboard/ordenes-trabajo/ver/?id=… (una sola entrada en el service worker).
export function DetalleOrdenTrabajo({ id }: { id: string | undefined }) {
  const confirmar = useConfirm()
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const { rol } = usePermissions()
  // El jefe de taller (y roles superiores) puede reabrir la preparación del
  // checklist para editar su estructura aunque la OT ya esté en ejecución.
  const puedePreparar = ['administrador', 'subgerente_operaciones', 'jefe_mantenimiento', 'supervisor'].includes(rol ?? '')
  const [modoPreparacion, setModoPreparacion] = useState(false)

  const { data: ot, isLoading, dataUpdatedAt } = useOrdenTrabajo(id)
  const enLinea = useEnLinea()
  const sinDatosSinSenal = useSinDatosSinSenal(ot != null)
  const { data: checklistData } = useQuery({
    queryKey: ['checklist-v3', id], queryFn: () => getChecklistV3OT(id!), enabled: !!id,
  })
  const { data: evidenciasData } = useEvidenciasOT(id)
  const { data: materialesData } = useMaterialesOT(id)

  const [activeTab, setActiveTab] = useState('checklist')
  // Los enlaces a un recobro abren directo su pestaña (?tab=recobro).
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab')
    if (t === 'recobro') setActiveTab(t)
  }, [])

  // Mutations
  const qc = useQueryClient()
  const iniciarMut = useIniciarOT()
  const pausarMut = usePausarOT()
  const finalizarMut = useFinalizarOT()
  const noEjecutarMut = useNoEjecutarOT()
  const cerrarMut = useCerrarOTSupervisor()
  const liberarMut = useMutation({
    mutationFn: () => rpcLiberarEjecucion(id!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['orden-trabajo', id] }); showSuccess('Checklist liberado a ejecución') },
    onError: (e) => setActionError((e as Error).message),
  })
  const reabrirMut = useMutation({
    mutationFn: () => rpcReabrirPreparacion(id!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['orden-trabajo', id] }); showSuccess('Preparación reabierta') },
    onError: (e) => setActionError((e as Error).message),
  })

  // Confirmation dialogs
  const [showIniciar, setShowIniciar] = useState(false)
  const [showPausar, setShowPausar] = useState(false)
  const [showFinalizar, setShowFinalizar] = useState(false)
  const [showNoEjecutada, setShowNoEjecutada] = useState(false)
  const [showCerrar, setShowCerrar] = useState(false)
  const [cerrarObs, setCerrarObs] = useState('')
  const [finalizarObs, setFinalizarObs] = useState('')
  const [finalizarError, setFinalizarError] = useState<string | null>(null)
  const [noEjecutadaCausa, setNoEjecutadaCausa] = useState('')
  const [noEjecutadaDetalle, setNoEjecutadaDetalle] = useState('')

  // Error/success feedback
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)

  function clearFeedback() {
    setActionError(null)
    setActionSuccess(null)
  }

  function showSuccess(msg: string) {
    setActionSuccess(msg)
    setTimeout(() => setActionSuccess(null), 4000)
  }

  // Sin señal y sin esta OT guardada en el equipo: decirlo, no la ruedita.
  if (sinDatosSinSenal) {
    return (
      <div className="py-6">
        <Link href="/dashboard/ordenes-trabajo" className="mb-4 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700">
          <ArrowLeft className="h-4 w-4" /> Volver a Ordenes
        </Link>
        <AbraConSenal que="esta orden de trabajo" />
      </div>
    )
  }

  // Loading state
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Spinner size="lg" className="text-pillado-green-500" />
      </div>
    )
  }

  if (!ot) {
    return (
      <div className="space-y-4 py-12 text-center">
        <p className="text-gray-500">No se pudo cargar la orden de trabajo</p>
        <Link href="/dashboard/ordenes-trabajo">
          <Button variant="secondary">
            <ArrowLeft className="h-4 w-4" />
            Volver
          </Button>
        </Link>
      </div>
    )
  }

  const otData = ot as any
  const isOTClosed = isImmutableState(otData.estado)
  const awaitsClosure = isAwaitingClosure(otData.estado)

  // Modo del checklist: el jefe prepara (edita) hasta liberar; luego ejecución.
  const liberado = !!otData.preparacion_ok_at
  const enEjecucionOMas = ['en_ejecucion', 'pausada', 'ejecutada_ok', 'ejecutada_con_observaciones', 'cerrada'].includes(otData.estado)
  // El jefe de taller puede forzar modo preparación en cualquier OT no cerrada
  // (override manual), para editar la estructura del checklist tras iniciar.
  const prepActive = !isOTClosed && puedePreparar && modoPreparacion
  const checklistMode: 'edit' | 'exec' = prepActive
    ? 'edit'
    : (isOTClosed || liberado || enEjecucionOMas) ? 'exec' : 'edit'

  return (
    <div className="pb-24">
      {/* Back */}
      <Link
        href="/dashboard/ordenes-trabajo"
        className="mb-4 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700"
      >
        <ArrowLeft className="h-4 w-4" />
        Volver a Ordenes
      </Link>

      {!enLinea && (
        <div role="status" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <DatosDeHace actualizado={dataUpdatedAt} />
          <span>Puede agregar notas, pedir repuestos y anotar medidores: se suben solos. Cerrar, firmar o aprobar necesita señal.</span>
        </div>
      )}

      {/* Header + Info grid */}
      <OTInfoHeader ot={otData} />

      {/* [Ola 1 offline] Notas, pedido de repuesto y medidores: con o sin señal. */}
      {/* Una OT terminada que espera cierre todavía admite notas y medidores; el
          repuesto, solo mientras se trabaja (el RPC lo rechaza después). */}
      {!['cerrada', 'cancelada'].includes(otData.estado) && id && (
        <AccionesOTSinSenal otId={id} folio={otData.folio ?? ''} permitirRepuesto={!isOTClosed} />
      )}

      {/* Concordancia con el plan semanal: días programados + cuadrilla */}
      {id && <PlanSemanalBanner otId={id} tipo={otData.tipo} estado={otData.estado} tecnicoId={otData.tecnico_id} />}

      {/* [04-09] Acceso directo a los informes: la sección vive al final de una
          página larga y el jefe de taller no la encontraba. Un click y baja. */}
      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button"
                onClick={() => document.getElementById('informe-tecnico')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">
          📄 Informe técnico de intervención
        </button>
        <button type="button"
                onClick={() => {
                  setActiveTab('recobro')
                  setTimeout(() => document.getElementById('tabs-ot')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
                }}
                className="flex items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-100">
          💰 Informe de recobro
        </button>
      </div>

      {/* Editar OT — only visible for creada/asignada */}
      {(otData.estado === 'creada' || otData.estado === 'asignada') && id && (
        <EditarOTCard otData={otData} otId={id} />
      )}

      {/* [MIG446/447] Quién hizo el trabajo: el taller o un tercero. Va arriba
          porque decide si la OT se puede cerrar y si genera bono. */}
      {/* Autorizar un tercero decide bono y cierre: con señal. */}
      {enLinea && <div className="mb-4">
        <TrabajoExternoPanel
          ot={otData as never}
          onCambio={() => qc.invalidateQueries({ queryKey: ['orden-trabajo', id] })}
        />
      </div>}

      {/* [MIG473] Las Órdenes de Servicio de esta visita. Va acá porque es lo
          que el jefe arma después de leer las no conformidades. */}
      <div className="mb-4">
        <OrdenesDeServicioPanel otId={id as string} />
      </div>

      {/* Feedback */}
      {actionError && (
        <div className="mb-4 flex items-center gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          <XCircle className="h-4 w-4 shrink-0" />
          {actionError}
          <button onClick={() => setActionError(null)} className="ml-auto text-red-400 hover:text-red-600">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {actionSuccess && (
        <div className="mb-4 flex items-center gap-2 rounded-lg bg-green-50 p-3 text-sm text-green-700">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {actionSuccess}
        </div>
      )}

      {/* Tabs */}
      <div id="tabs-ot" className="mb-4 flex scroll-mt-4 gap-1 overflow-x-auto rounded-xl bg-gray-100 p-1">
        {tabs.map((tab) => {
          const Icon = tab.icon
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                activeTab === tab.id
                  ? 'bg-white text-pillado-green-600 shadow-sm'
                  : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          )
        })}
      </div>

      {/* Tab content */}
      <Card>
        <CardContent className="p-4 sm:p-6">
          {activeTab === 'checklist' && id && (
            <ChecklistTab
              otId={id}
              mode={checklistMode}
              // Sin señal el checklist se mira; marcarlo/liberarlo necesita señal.
              readOnly={isOTClosed || !enLinea}
              liberadoAt={otData.preparacion_ok_at}
              onLiberar={() => liberarMut.mutate()}
              // Reabrir la preparación SACA la OT de los teléfonos (la vista
              // del mecánico exige liberación). Si ya está andando, avisar:
              // así desapareció la OT-202609-00011 a media ejecución.
              onReabrir={async () => {
                if (['en_ejecucion', 'pausada'].includes(otData.estado)
                    && !(await confirmar({
                      titulo: 'Esta OT está EN EJECUCIÓN. ¿Reabrir la preparación?',
                      mensaje: 'Al reabrir la preparación desaparece de la app de los mecánicos hasta que se vuelva a liberar.',
                      confirmar: 'Reabrir de todas formas', peligro: true,
                    }))) return
                reabrirMut.mutate()
              }}
              liberando={liberarMut.isPending}
              reabriendo={reabrirMut.isPending}
              canPrepare={puedePreparar}
              prepActive={prepActive}
              onTogglePrep={() => setModoPreparacion((v) => !v)}
            />
          )}
          {activeTab === 'evidencias' && id && <EvidenciasTab otId={id} disabled={isOTClosed} />}
          {activeTab === 'materiales' && id && <MaterialesTab otId={id} faenaId={otData.faena_id} activoId={otData.activo_id} disabled={isOTClosed} userId={userId} />}
          {/* Costos y recobro son plata: no se guardan en el equipo y se ven con señal. */}
          {!enLinea && (activeTab === 'valorizacion' || activeTab === 'recobro') && (
            <p role="status" className="text-sm text-amber-900">{TEXTO_NECESITA_SENAL}: los costos y el recobro se ven con señal.</p>
          )}
          {enLinea && activeTab === 'valorizacion' && id && <ValorizacionTab ot={otData} otId={id} userId={userId} disabled={isOTClosed} />}
          {activeTab === 'historial' && id && <HistorialTab otId={id} />}
          {/* [MIG576/578] Recobro por OT: el jefe arma las partidas (NC + tareas del checklist), el planificador costea y emite. */}
          {enLinea && activeTab === 'recobro' && id && <RecobroOTSeccion otId={id} otFolio={otData.folio ?? null} embebido />}
        </CardContent>
      </Card>

      {/* [03-09] Los DOS informes de la visita, en un solo lugar: el técnico
          (el relato de lo que se hizo) y el de recobro (la cuenta al cliente). */}
      <div className="mt-6">
        <h2 className="text-lg font-bold text-gray-900">Informes de la visita</h2>
        <p className="text-xs text-gray-500">
          El <b>técnico</b> cuenta qué se le hizo al equipo; el de <b>recobro</b> (lo que es del cliente) está en la pestaña <b>Recobro</b>, arriba.
        </p>
      </div>
      <div id="informe-tecnico" className="scroll-mt-4">
        {id && <InformeTecnicoSeccion otId={id} activoId={otData.activo_id} otEstado={otData.estado} />}
      </div>

      {/* Bottom action bar — technician actions */}
      <OTActionBar
        estado={otData.estado}
        onIniciar={() => { clearFeedback(); setShowIniciar(true) }}
        onPausar={() => { clearFeedback(); setShowPausar(true) }}
        onFinalizar={() => { clearFeedback(); setShowFinalizar(true) }}
        onNoEjecutada={() => { clearFeedback(); setShowNoEjecutada(true) }}
        loading={iniciarMut.isPending || pausarMut.isPending || finalizarMut.isPending || noEjecutarMut.isPending}
      />

      {/* Supervisor closure bar — only when OT awaits closure */}
      {awaitsClosure && (
        <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-purple-200 bg-purple-50 p-4 lg:left-64">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
            <div className="text-sm text-purple-700">
              <span className="font-semibold">Pendiente de cierre supervisor.</span> Revise checklist, evidencia y costos antes de cerrar.
            </div>
            {/* Cerrar es la validación final del supervisor: no se deja pendiente. */}
            <Button
              variant="primary"
              onClick={() => { clearFeedback(); setShowCerrar(true) }}
              loading={cerrarMut.isPending}
              disabled={!enLinea}
              title={!enLinea ? `${TEXTO_NECESITA_SENAL}: cerrar la OT no se puede dejar pendiente` : undefined}
              className="!bg-purple-600 hover:!bg-purple-700 shrink-0"
            >
              {enLinea ? 'Cerrar OT' : `Cerrar OT · ${TEXTO_NECESITA_SENAL}`}
            </Button>
          </div>
        </div>
      )}

      {/* Confirmation dialogs */}
      <ConfirmDialog
        open={showIniciar}
        title={otData.estado === 'pausada' ? 'Reanudar OT' : 'Iniciar OT'}
        message={`Se ${otData.estado === 'pausada' ? 'reanudará' : 'iniciará'} la ejecución de ${otData.folio}. ¿Confirma?`}
        confirmLabel={otData.estado === 'pausada' ? 'Reanudar' : 'Iniciar'}
        loading={iniciarMut.isPending}
        onCancel={() => setShowIniciar(false)}
        onConfirm={() => {
          iniciarMut.mutate({ id: id!, userId }, {
            onSuccess: () => {
              setShowIniciar(false)
              showSuccess('OT iniciada correctamente')
            },
            onError: (err: any) => {
              setShowIniciar(false)
              setActionError(err?.message || 'Error al iniciar la OT')
            },
          })
        }}
      />

      <ConfirmDialog
        open={showPausar}
        title="Pausar OT"
        message={`Se pausará la ejecución de ${otData.folio}. ¿Confirma?`}
        confirmLabel="Pausar"
        loading={pausarMut.isPending}
        onCancel={() => setShowPausar(false)}
        onConfirm={() => {
          pausarMut.mutate(
            { id: id!, userId },
            {
              onSuccess: () => {
                setShowPausar(false)
                showSuccess('OT pausada correctamente')
              },
              onError: (err: any) => {
                setShowPausar(false)
                setActionError(err?.message || 'Error al pausar la OT')
              },
            }
          )
        }}
      />

      <ConfirmDialog
        open={showFinalizar}
        title="Finalizar OT"
        message={`Se finalizará ${otData.folio}. Si tiene observaciones, la OT quedará como "Ejecutada con Observaciones".`}
        confirmLabel="Finalizar"
        loading={finalizarMut.isPending}
        onCancel={() => { setShowFinalizar(false); setFinalizarObs(''); setFinalizarError(null) }}
        onConfirm={() => {
          const pendingMandatory = (checklistData ?? []).filter(
            (item) => !item.excluido && item.obligatorio && (!item.resultado || item.resultado === 'pendiente')
          )
          if (pendingMandatory.length > 0) {
            setFinalizarError(`Hay ${pendingMandatory.length} items obligatorios sin completar en el checklist. Vaya a la tab "Checklist" y complete todos los ítems obligatorios.`)
            return
          }
          // [MIG539] La entrega en arriendo está eximida del candado global de
          // "1 foto en Evidencias", pero [MIG544] exige la foto POR ÍTEM que el
          // template declara (N/A queda exento): esa foto del estado al
          // entregar es la defensa del recobro. El mismo criterio vive en la BD.
          const esEntrega = (checklistData ?? []).some((c) => (c.bloque ?? '').includes('entrega'))
          if (esEntrega) {
            const fotosFaltantes = (checklistData ?? []).filter(
              (c) => !c.excluido && c.requiere_foto && !c.foto_url && c.resultado !== 'na'
            )
            if (fotosFaltantes.length > 0) {
              setFinalizarError(
                `Faltan ${fotosFaltantes.length} fotos obligatorias del checklist de entrega `
                + `(${fotosFaltantes.map((c) => c.codigo).filter(Boolean).join(', ')}). `
                + 'Vaya a la tab "Checklist" y capture la foto en cada ítem.'
              )
              return
            }
          }
          if ((evidenciasData ?? []).length === 0 && !esEntrega) {
            setFinalizarError('No se puede finalizar sin evidencia fotográfica. Vaya a la tab "Evidencias" y suba al menos 1 foto.')
            return
          }
          setFinalizarError(null)
          finalizarMut.mutate(
            { id: id!, userId, observaciones: finalizarObs || undefined },
            {
              onSuccess: () => {
                setShowFinalizar(false)
                setFinalizarObs('')
                showSuccess('OT finalizada correctamente')
                // Auto-recalculate KPIs/ICEO after OT finalization
                if (otData.contrato_id) {
                  const now = new Date()
                  const periodoInicio = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
                  const periodoFin = now.toISOString().slice(0, 10)
                  calcularKPIs(otData.contrato_id, otData.faena_id, periodoInicio, periodoFin)
                    .catch(() => { /* KPI calc failure is non-blocking */ })
                }
              },
              onError: (err: any) => {
                setShowFinalizar(false)
                setActionError(err?.message || 'Error al finalizar la OT')
              },
            }
          )
        }}
      >
        <div className="space-y-3">
          {finalizarError && (
            <div className="flex items-start gap-2 rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-red-500" />
              <div>
                <p className="font-semibold">No se puede finalizar</p>
                <p className="mt-1">{finalizarError}</p>
              </div>
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500">
              Observaciones (opcional)
            </label>
            <textarea
              value={finalizarObs}
              onChange={(e) => setFinalizarObs(e.target.value)}
              placeholder="Agregar observaciones..."
              rows={3}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-pillado-green-500 focus:outline-none"
            />
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={showNoEjecutada}
        title="Marcar como No Ejecutada"
        message={`Se marcará ${otData.folio} como no ejecutada. Debe indicar la causa.`}
        confirmLabel="Confirmar"
        variant="danger"
        loading={noEjecutarMut.isPending}
        onCancel={() => {
          setShowNoEjecutada(false)
          setNoEjecutadaCausa('')
          setNoEjecutadaDetalle('')
        }}
        onConfirm={() => {
          if (!noEjecutadaCausa.trim()) {
            setActionError('La causa de no ejecución es obligatoria')
            return
          }
          noEjecutarMut.mutate(
            { id: id!, userId, causa: noEjecutadaCausa, detalle: noEjecutadaDetalle || undefined },
            {
              onSuccess: () => {
                setShowNoEjecutada(false)
                setNoEjecutadaCausa('')
                setNoEjecutadaDetalle('')
                showSuccess('OT marcada como no ejecutada')
              },
              onError: (err: any) => {
                setShowNoEjecutada(false)
                setActionError(err?.message || 'Error al marcar como no ejecutada')
              },
            }
          )
        }}
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500">
              Causa de no ejecución <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={noEjecutadaCausa}
              onChange={(e) => setNoEjecutadaCausa(e.target.value)}
              placeholder="Ej: Falta de repuestos, condiciones climáticas..."
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-pillado-green-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500">
              Detalle (opcional)
            </label>
            <textarea
              value={noEjecutadaDetalle}
              onChange={(e) => setNoEjecutadaDetalle(e.target.value)}
              placeholder="Información adicional..."
              rows={3}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-pillado-green-500 focus:outline-none"
            />
          </div>
        </div>
      </ConfirmDialog>

      {/* Supervisor closure dialog */}
      <ConfirmDialog
        open={showCerrar}
        title="Cierre Supervisor"
        message={`Cerrará definitivamente la OT ${otData.folio}. Esto congela costos, actualiza plan PM y bloquea toda modificación.`}
        confirmLabel="Cerrar Definitivamente"
        variant="primary"
        loading={cerrarMut.isPending}
        onCancel={() => { setShowCerrar(false); setCerrarObs('') }}
        onConfirm={() => {
          cerrarMut.mutate(
            { id: id!, supervisorId: userId, observaciones: cerrarObs || undefined },
            {
              onSuccess: () => {
                setShowCerrar(false)
                setCerrarObs('')
                showSuccess('OT cerrada definitivamente por supervisor. Recalculando KPIs...')
                // Auto-recalculate KPIs/ICEO after OT closure
                if (otData.contrato_id) {
                  const now = new Date()
                  const periodoInicio = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
                  const periodoFin = now.toISOString().slice(0, 10)
                  calcularKPIs(otData.contrato_id, otData.faena_id, periodoInicio, periodoFin)
                    .then(() => showSuccess('OT cerrada y KPIs actualizados'))
                    .catch(() => { /* KPI calc failure is non-blocking */ })
                }
              },
              onError: (err: any) => {
                setShowCerrar(false)
                setActionError(err?.message || 'Error al cerrar la OT')
              },
            }
          )
        }}
      >
        <div className="space-y-4">
          {/* Resumen de costos para el supervisor */}
          <div className="rounded-lg bg-gray-50 p-3 space-y-2">
            <p className="text-xs font-semibold text-gray-600 uppercase">Resumen de Costos</p>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <span className="text-gray-500">Materiales:</span>
                <span className="ml-1 font-mono font-medium">{formatCLP(otData.costo_materiales ?? 0)}</span>
              </div>
              <div>
                <span className="text-gray-500">Mano de obra:</span>
                <span className="ml-1 font-mono font-medium">{formatCLP(otData.costo_mano_obra ?? 0)}</span>
              </div>
              <div>
                <span className="text-gray-500">Horas hombre:</span>
                <span className="ml-1 font-mono">{otData.horas_hombre ?? 0} hrs</span>
              </div>
              <div>
                <span className="text-gray-500">Tarifa/hora:</span>
                <span className="ml-1 font-mono">{formatCLP(otData.tarifa_hora ?? 0)}</span>
              </div>
            </div>
            <div className="border-t border-gray-200 pt-2 flex justify-between">
              <span className="font-semibold text-gray-700">Costo Total:</span>
              <span className="font-mono font-bold text-pillado-green-600">
                {formatCLP((otData.costo_materiales ?? 0) + (otData.costo_mano_obra ?? 0))}
              </span>
            </div>
            {(otData.horas_hombre ?? 0) === 0 && (
              <p className="text-xs text-amber-600 flex items-center gap-1">
                <AlertTriangle className="h-3 w-3" />
                Sin horas hombre registradas — el costo de MO puede estar incompleto
              </p>
            )}
          </div>
          {/* Contadores de completitud */}
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded bg-green-50 p-2">
              <div className="font-bold text-green-700">{(evidenciasData ?? []).length}</div>
              <div className="text-green-600">Evidencias</div>
            </div>
            <div className="rounded bg-blue-50 p-2">
              <div className="font-bold text-blue-700">
                {(checklistData ?? []).filter((c) => !c.excluido && c.resultado && c.resultado !== 'pendiente').length}/{(checklistData ?? []).filter((c) => !c.excluido).length}
              </div>
              <div className="text-blue-600">Checklist</div>
            </div>
            <div className="rounded bg-purple-50 p-2">
              <div className="font-bold text-purple-700">
                {(materialesData ?? []).length}
              </div>
              <div className="text-purple-600">Materiales</div>
            </div>
          </div>
          {/* Observaciones */}
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500">
              Observaciones del supervisor (opcional)
            </label>
            <textarea
              value={cerrarObs}
              onChange={(e) => setCerrarObs(e.target.value)}
              placeholder="Observaciones de cierre..."
              rows={3}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-purple-500 focus:outline-none"
            />
          </div>
        </div>
      </ConfirmDialog>
    </div>
  )
}

// Nota del operador -> No Conformidad (MIG252). La NC nace con la foto y el
// autor de la nota, y entra al circuito de la bandeja: recursos, planificacion
// y clasificacion de recobro.
function NotaANoConformidad({ notaId, ncId, otId }: { notaId: string; ncId: string | null; otId: string }) {
  const qc = useQueryClient()
  const { canEdit, canCreate } = usePermissions()
  const [sev, setSev] = useState<'baja' | 'media' | 'alta' | 'critica'>('media')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  if (!(canEdit('mantenimiento') || canCreate('mantenimiento'))) return null
  if (ncId) {
    return (
      <p className="mt-1.5 inline-flex items-center gap-1 rounded bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">
        <CheckCircle2 className="h-3 w-3" /> Ya levantada como No Conformidad
      </p>
    )
  }

  async function convertir() {
    setBusy(true); setMsg(null)
    try {
      await convertirNotaEnNc({ evidenciaId: notaId, severidad: sev })
      setMsg('NC creada — la encuentras en Taller → No Conformidades')
      qc.invalidateQueries({ queryKey: ['evidencias-ot', otId] })
      qc.invalidateQueries({ queryKey: ['nc-recepcion'] })
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Error al convertir la nota')
    } finally { setBusy(false) }
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <select value={sev} onChange={(e) => setSev(e.target.value as typeof sev)}
              className="rounded border border-gray-300 px-1.5 py-0.5 text-[11px]">
        <option value="baja">Baja</option><option value="media">Media</option>
        <option value="alta">Alta</option><option value="critica">Critica</option>
      </select>
      <button type="button" onClick={convertir} disabled={busy}
              title="Crea una NC con esta foto y este texto, a nombre del operador que la escribio"
              className="inline-flex items-center gap-1 rounded border border-blue-300 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50">
        <AlertTriangle className="h-3 w-3" /> {busy ? 'Creando...' : 'Convertir en NC'}
      </button>
      {msg && <span className="text-[11px] text-gray-600">{msg}</span>}
    </div>
  )
}


/**
 * [MIG473] Las Órdenes de Servicio de una OT.
 *
 * Una OT es la visita del equipo; una OS es un paquete de ejecución dentro de
 * ella: quién lo hace, en cuántas horas, sobre qué no conformidades. Una visita
 * con 32 hallazgos se convierte en tres o cuatro paquetes, no en 32 órdenes.
 *
 * El panel muestra horas ESTIMADAS contra REALES y quiénes trabajaron — que no
 * es lo mismo que el responsable: el reloj sigue a la persona, así que una OS
 * puede tener las horas de dos o tres mecánicos distintos.
 */
function OrdenesDeServicioPanel({ otId }: { otId: string }) {
  const toast = useToast()
  const qc = useQueryClient()
  const { rol: rolActual } = usePermissions()
  const { data: oss = [] } = useQuery({
    queryKey: ['os-de-ot', otId],
    queryFn: () => getOSDeOT(otId),
    staleTime: 20_000,
    retry: false,
  })
  const { data: ncs = [] } = useQuery({
    queryKey: ['nc-de-ot', otId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('no_conformidades')
        .select('id, descripcion, severidad, resuelto')
        .eq('ot_id', otId).eq('resuelto', false)
        .order('created_at')
      if (error) throw new Error(error.message)
      return (data ?? []) as { id: string; descripcion: string; severidad: string | null }[]
    },
    staleTime: 20_000,
    retry: false,
  })
  const { data: tecnicos = [] } = useQuery({
    queryKey: ['tecnicos-os'],
    queryFn: getTecnicosActivos,
    staleTime: 5 * 60_000,
  })

  const [abierto, setAbierto] = useState(false)
  const [titulo, setTitulo] = useState('')
  const [horas, setHoras] = useState('')
  // [MIG507] El día en que se programa ejecutar la OS.
  const [fechaOS, setFechaOS] = useState('')
  const [resp, setResp] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [verPersonas, setVerPersonas] = useState<string | null>(null)
  // [MIG475] El techo de horas que puso el planificador, y lo que ya se repartió.
  const { data: presu } = useQuery({
    queryKey: ['os-presupuesto', otId],
    queryFn: () => getPresupuestoOT(otId),
    staleTime: 20_000,
    retry: false,
  })
  const [justificacion, setJustificacion] = useState('')
  const [pideJustificar, setPideJustificar] = useState<string | null>(null)

  const [asignando, setAsignando] = useState<string | null>(null)
  const [asigTec, setAsigTec] = useState('')
  const [asigMotivo, setAsigMotivo] = useState('')

  // [MIG477] Mandar una OS afuera: lo declara la jefatura, lo autoriza gerencia.
  const [externo, setExterno] = useState<string | null>(null)
  const [extProv, setExtProv] = useState('')
  const [extMotivo, setExtMotivo] = useState('')
  const puedeAutorizar = ['administrador', 'subgerente_operaciones'].includes(rolActual ?? '')

  const refrescarOS = () => {
    qc.invalidateQueries({ queryKey: ['os-de-ot', otId] })
    qc.invalidateQueries({ queryKey: ['os-presupuesto', otId] })
  }
  const declararExt = useMutation({
    mutationFn: declararOSExterna,
    onSuccess: () => {
      toast.success('Queda a la espera de gerencia')
      setExterno(null); setExtProv(''); setExtMotivo(''); refrescarOS()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const autorizarExt = useMutation({
    mutationFn: autorizarOSExterna,
    onSuccess: (r) => { toast.success(`${r.folio} autorizada`); refrescarOS() },
    onError: (e) => toast.error((e as Error).message),
  })

  const asignar = useMutation({
    mutationFn: asignarOS,
    onSuccess: (r) => {
      toast.success(r.aviso ? `Asignada. ${r.aviso}` : 'Asignada')
      setAsignando(null); setAsigTec(''); setAsigMotivo('')
      qc.invalidateQueries({ queryKey: ['os-de-ot', otId] })
    },
    onError: (e) => toast.error((e as Error).message),
  })

  // Las NC que ya están en alguna OS no se pueden volver a agrupar.
  const yaAsignadas = useMemo(() => new Set<string>(), [])

  const crear = useMutation({
    mutationFn: () => crearOS({
      otId, titulo, ncIds: Array.from(sel),
      responsableId: resp || null,
      horasEstimadas: horas.trim() ? Number(horas) : null,
      justificacion: justificacion.trim() || null,
      fechaProgramada: fechaOS || null,
    }),
    onSuccess: (r) => {
      // [MIG475] La suma de las OS se pasó del techo del planificador. No es un
      // error: hay que decir por qué, y queda escrito con el nombre.
      if (r.requiere_justificacion) {
        setPideJustificar(r.motivo ?? 'Se pasa del tiempo que dio el planificador.')
        return
      }
      toast.success(`${r.folio} creada con ${r.nc_asignadas} no conformidad(es)`)
      setAbierto(false); setTitulo(''); setHoras(''); setResp(''); setFechaOS(''); setSel(new Set())
      setJustificacion(''); setPideJustificar(null)
      qc.invalidateQueries({ queryKey: ['os-de-ot', otId] })
      qc.invalidateQueries({ queryKey: ['os-presupuesto', otId] })
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const toggle = (id: string) => setSel((p) => {
    const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n
  })

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <ClipboardList className="h-4 w-4 shrink-0 text-blue-700" />
        <span className="font-semibold text-gray-800">Órdenes de Servicio</span>
        <span className="text-xs text-gray-500">
          {oss.length === 0
            ? 'el trabajo de esta visita todavía no está repartido'
            : `${oss.length} paquete${oss.length > 1 ? 's' : ''} de trabajo`}
        </span>
        {!abierto && (
          <button onClick={() => setAbierto(true)}
                  className="ml-auto text-xs font-medium text-blue-600 underline">
            Armar una OS
          </button>
        )}
      </div>

      {/* [MIG475] El techo lo pone el planificador; el checklist es referencia. */}
      {presu && (
        <div className={`mt-2 rounded-lg border px-3 py-2 text-[11px] ${
          presu.sin_techo ? 'border-gray-200 bg-gray-50 text-gray-600'
          : presu.excedida ? 'border-amber-300 bg-amber-50 text-amber-900'
          : 'border-blue-200 bg-blue-50 text-blue-900'}`}>
          {presu.sin_techo ? (
            <>
              <b>El plan todavía no le puso horas a este equipo.</b> Sin eso no hay techo que
              respetar y las OS se reparten sin límite. De referencia, el checklist estima{' '}
              {presu.horas_checklist} h.
            </>
          ) : (
            <>
              <b>{presu.horas_en_os} h repartidas en OS</b> de las <b>{presu.techo_os} h</b> que
              quedan
              {presu.horas_revision > 0 && (
                <> — el plan dio {presu.horas_plan} h y la revisión se llevó {presu.horas_revision} h</>
              )}
              {presu.horas_revision === 0 && <> del plan ({presu.horas_plan} h)</>}
              {presu.horas_libres > 0 && <> · quedan {presu.horas_libres} h libres</>}
              {presu.excedida && <> · <b>se pasó del tiempo del equipo</b></>}
              {presu.horas_reales_os > 0 && <> · {presu.horas_reales_os} h trabajadas de verdad</>}
            </>
          )}
        </div>
      )}

      {oss.length > 0 && (
        <div className="mt-2 space-y-2">
          {oss.map((os) => (
            <div key={os.id} className="rounded-lg border border-gray-200 p-2.5">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-mono text-[11px] text-gray-500">{os.folio}</span>
                <span className="text-sm font-medium text-gray-800">{os.titulo}</span>
                <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                  os.estado === 'en_ejecucion' ? 'bg-green-100 text-green-800'
                  : os.estado === 'finalizada' ? 'bg-gray-100 text-gray-600'
                  : os.estado === 'pausada' ? 'bg-amber-100 text-amber-900'
                  : 'bg-blue-100 text-blue-800'}`}>
                  {ESTADO_OS_LABEL[os.estado] ?? os.estado}
                </span>
                <span className="text-[11px] text-gray-500">
                  {os.ncs} NC · {os.horas_reales} h de {os.horas_estimadas ?? '—'} h estimadas
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-gray-600">
                {os.quienes
                  ? <>Trabajaron: <b>{os.quienes}</b></>
                  : os.responsable
                    ? <>Encargada a {os.responsable} · nadie ha empezado</>
                    : 'Sin responsable ni trabajo registrado'}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                {/* [21-09] El jefe la abre desde acá, sin buscarla por el día
                    en la tira semanal: es la misma página que ejecuta el mecánico. */}
                <Link href={`/m/taller/os/${os.id}?desde=panel`}
                      className="rounded bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-blue-700">
                  Abrir la OS
                </Link>
                {os.quienes && (
                  <button onClick={() => setVerPersonas(verPersonas === os.id ? null : os.id)}
                          className="text-[11px] font-medium text-blue-600 underline">
                    {verPersonas === os.id ? 'Ocultar el detalle' : 'Ver quién hizo qué'}
                  </button>
                )}
                {/* [MIG474] Mover a alguien es del jefe. El operador sólo
                    ejecuta lo que le asignaron, así que el botón vive acá y no
                    en el teléfono. */}
                {os.estado !== 'finalizada' && os.estado !== 'anulada' && !os.es_externo && (
                  <button onClick={() => { setAsignando(os.id); setAsigTec(''); setAsigMotivo('') }}
                          className="text-[11px] font-medium text-blue-600 underline">
                    {os.responsable ? 'Cambiar quién la hace' : 'Asignar a alguien'}
                  </button>
                )}
                {os.estado !== 'finalizada' && os.estado !== 'anulada' && (
                  <button onClick={() => {
                            if (os.es_externo) {
                              declararExt.mutate({ osId: os.id, externo: false })
                            } else { setExterno(os.id); setExtProv(''); setExtMotivo('') }
                          }}
                          className="text-[11px] font-medium text-amber-700 underline">
                    {os.es_externo ? 'La hace el taller después de todo' : 'La hace un externo'}
                  </button>
                )}
              </div>

              {os.es_externo && (
                <div className={`mt-1.5 rounded border px-2 py-1.5 text-[11px] ${
                  os.externo_autorizado_at ? 'border-gray-200 bg-gray-50 text-gray-700'
                                           : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
                  <b>Trabajo de externo</b> · {os.proveedor_externo}
                  {os.motivo_externo && <> · {os.motivo_externo}</>}
                  {os.externo_autorizado_at ? (
                    <> · autorizado por {os.externo_autorizado_por}</>
                  ) : (
                    <>
                      <p className="mt-0.5">
                        Falta la autorización de gerencia. Hasta entonces no arranca, y no cuenta
                        para el bono ni ocupa horas del equipo.
                      </p>
                      {puedeAutorizar && (
                        <Button size="sm" className="mt-1.5" disabled={autorizarExt.isPending}
                                onClick={() => autorizarExt.mutate(os.id)}>
                          Autorizar el trabajo externo
                        </Button>
                      )}
                    </>
                  )}
                </div>
              )}

              {externo === os.id && (
                <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5">
                  <label className="text-[11px] font-medium text-gray-700">Empresa que lo hace</label>
                  <input value={extProv} onChange={(e) => setExtProv(e.target.value)}
                         placeholder="Nombre del proveedor"
                         className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm" />
                  <label className="mt-1.5 block text-[11px] font-medium text-gray-700">
                    Por qué sale del taller
                  </label>
                  <textarea rows={2} value={extMotivo} onChange={(e) => setExtMotivo(e.target.value)}
                            placeholder="Es lo que va a leer quien autoriza (mínimo 10 caracteres)"
                            className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm" />
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm"
                            disabled={declararExt.isPending || extProv.trim().length < 3
                                      || extMotivo.trim().length < 10}
                            onClick={() => declararExt.mutate({
                              osId: os.id, externo: true, proveedor: extProv, motivo: extMotivo })}>
                      Mandar afuera
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setExterno(null)}>Cancelar</Button>
                  </div>
                </div>
              )}

              {asignando === os.id && (
                <div className="mt-2 rounded-lg border border-blue-200 bg-blue-50 p-2.5">
                  <label className="text-[11px] font-medium text-gray-700">A quién se la asignas</label>
                  <select value={asigTec} onChange={(e) => setAsigTec(e.target.value)}
                          className="mt-0.5 w-full rounded border border-gray-300 bg-white px-2 py-1.5 text-sm">
                    <option value="">— Elige un mecánico —</option>
                    {tecnicos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                  </select>
                  <input value={asigMotivo} onChange={(e) => setAsigMotivo(e.target.value)}
                         placeholder="Por qué (opcional): urgente, se liberó, cambio de turno…"
                         className="mt-1.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm" />
                  <p className="mt-1 text-[10px] text-gray-600">
                    Si ya estaba en otro trabajo, se le cierra el tiempo ahí con su motivo. El
                    mecánico no puede cambiarse solo.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" disabled={!asigTec || asignar.isPending}
                            onClick={() => asignar.mutate({ osId: os.id, tecnicoId: asigTec, motivo: asigMotivo, arrancar: false })}>
                      Asignar
                    </Button>
                    <Button size="sm" variant="outline" disabled={!asigTec || asignar.isPending}
                            onClick={() => asignar.mutate({ osId: os.id, tecnicoId: asigTec, motivo: asigMotivo, arrancar: true })}>
                      Asignar y que parta ahora
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setAsignando(null)}>Cancelar</Button>
                  </div>
                </div>
              )}
              {verPersonas === os.id && <PersonasDeOS osId={os.id} />}
            </div>
          ))}
        </div>
      )}

      {abierto && (
        <div className="mt-3 space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3">
          <div>
            <label className="text-xs font-medium">Qué trabajo es</label>
            <input value={titulo} onChange={(e) => setTitulo(e.target.value)}
                   placeholder="Ej: Sistema de frenos · Eléctrico · Neumáticos"
                   className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm" />
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <div>
              <label className="text-xs font-medium">Quién la hace</label>
              <select value={resp} onChange={(e) => setResp(e.target.value)}
                      className="mt-0.5 w-full rounded border border-gray-300 bg-white px-2 py-1.5 text-sm">
                <option value="">— Sin asignar todavía —</option>
                {tecnicos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </div>
            <div>
              {/* [MIG507] Planificar es ponerle día. */}
              <label className="text-xs font-medium">📅 Día programado</label>
              <input type="date" value={fechaOS} min={todayISO()}
                     onChange={(e) => setFechaOS(e.target.value)}
                     className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium">Horas estimadas</label>
              <input type="number" step="0.5" min="0" value={horas}
                     onChange={(e) => setHoras(e.target.value)} placeholder="6"
                     className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1.5 text-sm" />
            </div>
          </div>

          <div>
            <label className="text-xs font-medium">
              Qué no conformidades resuelve ({sel.size} de {ncs.length})
            </label>
            <div className="mt-1 max-h-52 space-y-1 overflow-y-auto rounded border border-gray-200 bg-white p-1.5">
              {ncs.length === 0 && (
                <p className="px-1 py-2 text-[11px] text-gray-500">
                  Esta OT no tiene no conformidades abiertas. Se puede crear igual una OS suelta.
                </p>
              )}
              {ncs.map((nc) => (
                <label key={nc.id} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 hover:bg-gray-50">
                  <input type="checkbox" className="mt-0.5" checked={sel.has(nc.id)}
                         onChange={() => toggle(nc.id)} disabled={yaAsignadas.has(nc.id)} />
                  <span className="text-xs text-gray-700">{nc.descripcion}</span>
                </label>
              ))}
            </div>
            <p className="mt-1 text-[10px] text-gray-500">
              Agrupa por sistema o por especialidad. Una NC sólo puede estar en una OS: nadie cobra
              dos veces el mismo arreglo.
            </p>
          </div>

          {pideJustificar && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2">
              <p className="text-[11px] font-medium text-amber-900">{pideJustificar}</p>
              <input value={justificacion} onChange={(e) => setJustificacion(e.target.value)}
                     placeholder="Por qué se pasa (mínimo 10 caracteres)"
                     className="mt-1.5 w-full rounded border border-amber-300 px-2 py-1.5 text-sm" />
              <p className="mt-1 text-[10px] text-amber-800">
                Queda guardado en la OS con tu nombre. El bono se calcula contra estas horas.
              </p>
            </div>
          )}

          <div className="flex gap-2">
            <Button size="sm"
                    disabled={crear.isPending || titulo.trim().length < 4
                              || (!!pideJustificar && justificacion.trim().length < 10)}
                    onClick={() => crear.mutate()}>
              {pideJustificar ? 'Crear igual, con la justificación' : 'Crear la OS'}
            </Button>
            <Button size="sm" variant="outline"
                    onClick={() => { setAbierto(false); setPideJustificar(null); setJustificacion('') }}>
              Cancelar
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Qué actividad hizo quién. El responsable es uno; los que trabajaron, varios. */
function PersonasDeOS({ osId }: { osId: string }) {
  const { data: personas = [], isLoading } = useQuery({
    queryKey: ['os-personas', osId],
    queryFn: () => getPersonasDeOS(osId),
    staleTime: 15_000,
  })
  if (isLoading) return <p className="mt-1 text-[11px] text-gray-500">Cargando…</p>
  if (personas.length === 0) return null
  return (
    <div className="mt-1.5 space-y-1">
      {personas.map((p) => (
        <div key={p.tecnico_id}
             className="flex flex-wrap items-baseline gap-x-2 rounded bg-gray-50 px-2 py-1 text-[11px]">
          <span className="font-medium text-gray-800">{p.tecnico}</span>
          <span className="tabular-nums text-gray-700">{p.horas} h</span>
          <span className="text-gray-500">
            en {p.tramos} {p.tramos === 1 ? 'vez' : 'veces'}
          </span>
          {p.trabajando_ahora && (
            <span className="rounded bg-green-100 px-1.5 text-green-800">trabajando ahora</span>
          )}
        </div>
      ))}
    </div>
  )
}
