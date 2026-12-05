'use client'

// ============================================================================
// Formulario de entrega de EPP (MIG687 → MIG750) — teléfono y panel
// ----------------------------------------------------------------------------
// Pensado para el teléfono en faena, muchas veces sin señal:
//   1. ¿A quién? Buscar por nombre o RUT. Si no aparece: «Agregar trabajador»
//      ahí mismo (nombre, RUT, cargo, faena).
//   2. La faena sale del trabajador (si no tiene, se pregunta una vez).
//   3. ¿Qué le entrega? Elementos con cantidad y talla (opciones fijas; la
//      talla del trabajador queda recordada).
//   4. Motivo: «Ingreso / primera entrega» si nunca recibió EPP, si no
//      «Reposición». «Le expliqué el uso» parte SIN marcar.
//   5. Firma con el dedo (se toma sola, sin botón «Guardar firma»).
//   6. Registrar: se guarda primero en el teléfono y se envía; sin señal queda
//      «⏳ Guardada en el teléfono» y se envía sola cuando vuelva.
// Lo que falta se dice ANTES de apretar Registrar.
// ============================================================================

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, Minus, Plus, Search, UserPlus, X } from 'lucide-react'
import { SignaturePad } from '@/components/ui/signature-pad'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { useFaenasPrevencion } from '@/hooks/use-prevencion-reportabilidad'
import {
  MOTIVO_EPP, TALLAS, agregarTrabajadorEpp, dataUrlToBlob, getCatalogoEpp, getFaenasEpp, getPersonasEpp,
  problemasTrabajadorNuevo, registrarEntregaEpp, subirFirmaEpp, tipoTalla,
  type EppCatalogo, type PersonaEpp, type TrabajadorNuevo,
} from '@/lib/services/prevencion-epp'
import { normalizarRutPersonal } from '@/lib/services/prevencion-personal'
import { guardarYEnviarEntregaEpp } from '@/lib/offline/epp-entrega-offline'
import { esFallaDeRed } from '@/lib/offline/bandeja'
import { conRespaldo } from '@/lib/offline/terreno-cache'
import { estaEnLinea } from '@/lib/conectividad'
import { uuidV4 } from '@/lib/uuid'

function hoy() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

type Sel = { cantidad: number, talla: string }

const MOTIVOS_CORTOS: Record<string, string> = {
  ingreso: 'Primera entrega',
  reposicion: 'Reposición',
  deterioro: 'Se dañó',
  perdida: 'Se perdió',
  cambio_talla: 'Cambio de talla',
  otro: 'Otro',
}

const TXT_TITULO = 'text-base font-bold text-gray-900'
const CAMPO = 'h-12 w-full rounded-xl border border-gray-300 bg-white px-3 text-base text-gray-900 focus:border-pillado-green-500 focus:outline-none focus:ring-2 focus:ring-pillado-green-500/20'

export function EppEntregaForm({ faenaIdInicial, onGuardado, onCancelar }: {
  faenaIdInicial?: string | null
  /** Se llama al registrar (enviada o guardada en el teléfono). */
  onGuardado?: () => void
  onCancelar?: () => void
}) {
  const toast = useToast()
  const qc = useQueryClient()
  // networkMode 'always': sin señal se usa lo guardado en el teléfono.
  const { data: catalogo } = useQuery({
    queryKey: ['epp-catalogo'], networkMode: 'always', staleTime: 30 * 60_000,
    queryFn: () => conRespaldo('epp-catalogo', getCatalogoEpp),
  })
  const { data: personasServidor, isLoading: cargandoPersonas } = useQuery({
    queryKey: ['epp-personas'], networkMode: 'always',
    queryFn: () => conRespaldo('epp-personas', getPersonasEpp),
  })
  const { data: faenasTodas } = useQuery({
    queryKey: ['epp-faenas'], networkMode: 'always', staleTime: 30 * 60_000,
    queryFn: () => conRespaldo('epp-faenas', getFaenasEpp),
  })
  const { data: faenasPrev } = useFaenasPrevencion()

  const [q, setQ] = useState('')
  const [personaId, setPersonaId] = useState('')
  const [nuevos, setNuevos] = useState<PersonaEpp[]>([])           // agregados en esta pantalla
  const [altaPendiente, setAltaPendiente] = useState<TrabajadorNuevo | null>(null)
  const [agregando, setAgregando] = useState(false)
  const [faenaElegida, setFaenaElegida] = useState('')
  const [fecha, setFecha] = useState(hoy())
  const [motivo, setMotivo] = useState('reposicion')
  const [instruccion, setInstruccion] = useState(false)
  const [obs, setObs] = useState('')
  const [sel, setSel] = useState<Record<string, Sel>>({})
  const [firma, setFirma] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [clienteUuid, setClienteUuid] = useState(() => uuidV4())

  const personas = useMemo(() => {
    const ids = new Set(nuevos.map((p) => p.id))
    return [...nuevos, ...(personasServidor ?? []).filter((p) => !ids.has(p.id))]
  }, [nuevos, personasServidor])
  const persona = personas.find((p) => p.id === personaId)

  const filtradas = useMemo(() => {
    const t = q.trim().toLowerCase()
    const tRut = t.replace(/[^0-9k]/g, '')
    return personas.filter((p) => !t || p.nombre.toLowerCase().includes(t)
      || (tRut.length >= 3 && p.rut.toLowerCase().replace(/[^0-9k]/g, '').includes(tRut))).slice(0, 30)
  }, [personas, q])

  const nombreFaena = (id: string | null | undefined) => (faenasTodas ?? []).find((f) => f.id === id)?.nombre ?? null
  const opcionesFaena = useMemo(() => {
    const prev = new Set((faenasPrev ?? []).map((f: { id: string }) => f.id))
    const todas = faenasTodas ?? []
    const utiles = todas.filter((f) => prev.has(f.id) || f.codigo.startsWith('FAE-TALLER') || f.id === faenaIdInicial)
    return (utiles.length ? utiles : todas).map((f) => ({ value: f.id, label: f.nombre }))
  }, [faenasPrev, faenasTodas, faenaIdInicial])

  const faenaId = persona?.faena_id || faenaElegida
  const faltaFaenaDelTrabajador = !!persona && !persona.faena_id

  const porCategoria = useMemo(() => {
    const m = new Map<string, EppCatalogo[]>()
    for (const c of catalogo ?? []) m.set(c.categoria, [...(m.get(c.categoria) ?? []), c])
    return Array.from(m.entries())
  }, [catalogo])

  const elegirPersona = (p: PersonaEpp) => {
    setPersonaId(p.id)
    setFirma(null)
    setFaenaElegida(p.faena_id ? '' : (faenaIdInicial ?? ''))
    setMotivo(p.con_entregas ? 'reposicion' : 'ingreso')
    // Tallas recordadas para lo que ya estaba marcado sin talla.
    setSel((s) => Object.fromEntries(Object.entries(s).map(([cod, v]) => {
      const c = catalogo?.find((x) => x.codigo === cod)
      const tipo = c ? tipoTalla(c) : null
      return [cod, { ...v, talla: v.talla || (tipo ? p.tallas[tipo] ?? '' : '') }]
    })))
  }

  const toggle = (c: EppCatalogo) => setSel((s) => {
    const n = { ...s }
    if (n[c.codigo]) delete n[c.codigo]
    else {
      const tipo = tipoTalla(c)
      n[c.codigo] = { cantidad: 1, talla: tipo && persona ? persona.tallas[tipo] ?? '' : '' }
    }
    return n
  })

  // Lo que falta, dicho antes de apretar «Registrar».
  const faltan: string[] = []
  if (!persona) faltan.push('Elegir al trabajador')
  else if (!faenaId) faltan.push('Elegir la faena donde trabaja')
  const items = Object.entries(sel)
  if (!items.length) faltan.push('Marcar al menos un elemento')
  for (const [cod, v] of items) {
    const c = catalogo?.find((x) => x.codigo === cod)
    if (c?.requiere_talla && !v.talla.trim()) faltan.push(`Talla de: ${c.nombre}`)
  }
  if (!firma) faltan.push('La firma del trabajador')

  const guardar = async () => {
    if (faltan.length || !persona || !firma) return toast.error(`Falta: ${faltan.join(', ')}`)
    setGuardando(true)
    const elementos = items.map(([cod, v]) => `${v.cantidad > 1 ? v.cantidad + '× ' : ''}${catalogo?.find((x) => x.codigo === cod)?.nombre ?? cod}`).join(', ')
    const entrega = {
      cliente_uuid: clienteUuid, personal_id: persona.id, faena_id: faenaId, fecha, motivo,
      instruccion_uso: instruccion, observacion: obs.trim() || null,
      items: items.map(([epp_codigo, v]) => ({ epp_codigo, cantidad: v.cantidad, talla: v.talla.trim() || null })),
      trabajador_nombre: persona.nombre, elementos,
      trabajador_nuevo: altaPendiente && altaPendiente.id === persona.id ? { ...altaPendiente, faena_id: faenaId } : null,
    }
    try {
      let r: Awaited<ReturnType<typeof guardarYEnviarEntregaEpp>>
      try {
        r = await guardarYEnviarEntregaEpp(entrega, dataUrlToBlob(firma))
      } catch (e) {
        // Sin IndexedDB (navegador que bloquea datos del sitio): envío directo.
        if (!estaEnLinea()) throw e
        const personal_id = entrega.trabajador_nuevo ? (await agregarTrabajadorEpp(entrega.trabajador_nuevo)).id : entrega.personal_id
        const firma_path = await subirFirmaEpp(firma, faenaId, fecha, clienteUuid)
        await registrarEntregaEpp({
          cliente_uuid: clienteUuid, personal_id, faena_id: faenaId, fecha, motivo, instruccion_uso: instruccion,
          observacion: entrega.observacion, firma_path, items: entrega.items,
        })
        r = { estado: 'enviada' }
      }
      if (r.estado === 'rechazada') { toast.error(r.error); return }
      if (r.estado === 'en_telefono') {
        toast.success('⏳ Guardada en el teléfono, se envía sola cuando haya señal')
      } else {
        toast.success(`✓ Entrega registrada: ${persona.nombre}`)
        void qc.invalidateQueries({ queryKey: ['epp-entregas'] })
        void qc.invalidateQueries({ queryKey: ['epp-estado'] })
        void qc.invalidateQueries({ queryKey: ['epp-personas'] })
      }
      setClienteUuid(uuidV4())
      onGuardado?.()
    } catch (e: unknown) {
      toast.error((e as Error)?.message ?? 'No se pudo registrar la entrega')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="space-y-6 text-base">
      {/* 1 · Trabajador */}
      <section className="space-y-2">
        <h3 className={TXT_TITULO}>1. ¿A quién le entrega?</h3>
        {persona ? (
          <div className="rounded-xl border-2 border-pillado-green-500 bg-pillado-green-50 p-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-pillado-green-solid text-white"><Check className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-bold text-gray-900">{persona.nombre}</p>
                <p className="text-sm text-gray-600">
                  {persona.rut.startsWith('PEND-') ? 'RUT pendiente' : persona.rut}
                  {persona.cargo ? ` · ${persona.cargo}` : ''}
                </p>
                {persona.pendiente_alta && <p className="text-sm font-medium text-pillado-orange-600">Nuevo: se guarda junto con la entrega</p>}
              </div>
              <button type="button" className="min-h-[48px] rounded-xl px-3 text-sm font-semibold text-gray-700 underline"
                      onClick={() => { setPersonaId(''); setFirma(null) }}>Cambiar</button>
            </div>
            {persona.faena_id ? (
              <p className="mt-2 text-sm text-gray-700">Faena: <b>{nombreFaena(persona.faena_id) ?? persona.faena_codigo ?? '—'}</b></p>
            ) : (
              <div className="mt-3">
                <label htmlFor="epp-faena" className="mb-1 block text-sm font-semibold text-gray-800">¿En qué faena trabaja? (queda guardado)</label>
                <select id="epp-faena" value={faenaElegida} onChange={(e) => setFaenaElegida(e.target.value)} className={CAMPO}>
                  <option value="">Elegir faena…</option>
                  {opcionesFaena.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            )}
          </div>
        ) : agregando ? (
          <AgregarTrabajador
            opcionesFaena={opcionesFaena}
            faenaInicial={faenaIdInicial ?? ''}
            nombreInicial={/\d/.test(q) ? '' : q}
            rutInicial={/\d/.test(q) ? q : ''}
            onCancelar={() => setAgregando(false)}
            onListo={(p, pendiente) => {
              setNuevos((n) => [p, ...n.filter((x) => x.id !== p.id)])
              setAltaPendiente(pendiente)
              elegirPersona(p)
              setAgregando(false)
              setQ('')
              if (!pendiente) void qc.invalidateQueries({ queryKey: ['epp-personas'] })
            }}
          />
        ) : (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o RUT"
                     aria-label="Buscar trabajador" className={cn(CAMPO, 'pl-10')} />
            </div>
            <ul className="max-h-72 space-y-2 overflow-y-auto">
              {cargandoPersonas && <li className="py-3 text-center text-sm text-gray-500">Cargando trabajadores…</li>}
              {filtradas.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => elegirPersona(p)}
                          className="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2 text-left hover:bg-gray-50 active:bg-gray-100">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-gray-900">{p.nombre}</span>
                      {p.cargo && <span className="block truncate text-sm text-gray-500">{p.cargo}</span>}
                    </span>
                    <span className="shrink-0 rounded-lg bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600">{p.faena_codigo ?? ''}</span>
                  </button>
                </li>
              ))}
              {!cargandoPersonas && !filtradas.length && (
                <li className="rounded-xl bg-gray-50 p-3 text-center text-sm text-gray-600">No aparece nadie con «{q}».</li>
              )}
            </ul>
            <button type="button" onClick={() => setAgregando(true)}
                    className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-pillado-orange-500 bg-white px-4 text-base font-bold text-pillado-orange-600 active:bg-pillado-orange-50">
              <UserPlus className="h-5 w-5" /> ¿No aparece? Agregar trabajador
            </button>
          </>
        )}
      </section>

      {/* 2 · Elementos */}
      <section className="space-y-3">
        <h3 className={TXT_TITULO}>2. ¿Qué le entrega? {items.length > 0 && <span className="text-pillado-green-600">({items.length})</span>}</h3>
        {porCategoria.map(([cat, lista]) => (
          <div key={cat}>
            <p className="mb-1.5 text-sm font-bold uppercase tracking-wide text-gray-500">{cat}</p>
            <div className="space-y-2">
              {lista.map((c) => {
                const s = sel[c.codigo]
                const tipo = tipoTalla(c)
                const opciones = tipo ? TALLAS[tipo] ?? [] : []
                const esOtra = !!s && !!s.talla && !opciones.includes(s.talla)
                return (
                  <div key={c.codigo} className={cn('rounded-xl border-2 transition-colors', s ? 'border-pillado-green-500 bg-pillado-green-50' : 'border-gray-200 bg-white')}>
                    <button type="button" onClick={() => toggle(c)} aria-pressed={!!s}
                            className="flex min-h-[52px] w-full items-center gap-3 px-3 text-left">
                      <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2', s ? 'border-pillado-green-600 bg-pillado-green-solid text-white' : 'border-gray-300 bg-white')}>
                        {s && <Check className="h-5 w-5" />}
                      </span>
                      <span className="flex-1 font-medium text-gray-900">{c.nombre}</span>
                    </button>
                    {s && (
                      <div className="space-y-3 px-3 pb-3">
                        <div className="flex items-center gap-3">
                          <span className="text-sm text-gray-600">Cantidad</span>
                          <div className="flex items-center rounded-xl border border-gray-300 bg-white">
                            <button type="button" aria-label={`Menos ${c.nombre}`} className="grid h-12 w-12 place-items-center"
                                    onClick={() => setSel((x) => ({ ...x, [c.codigo]: { ...s, cantidad: Math.max(1, s.cantidad - 1) } }))}><Minus className="h-5 w-5" /></button>
                            <span className="w-10 text-center text-lg font-bold">{s.cantidad}</span>
                            <button type="button" aria-label={`Más ${c.nombre}`} className="grid h-12 w-12 place-items-center"
                                    onClick={() => setSel((x) => ({ ...x, [c.codigo]: { ...s, cantidad: s.cantidad + 1 } }))}><Plus className="h-5 w-5" /></button>
                          </div>
                        </div>
                        {tipo && (
                          <div>
                            <p className="mb-1.5 text-sm text-gray-600">Talla{persona?.tallas[tipo] ? ` (la última vez: ${persona.tallas[tipo]})` : ''}</p>
                            <div className="flex flex-wrap gap-2" role="group" aria-label={`Talla de ${c.nombre}`}>
                              {opciones.map((t) => (
                                <button key={t} type="button" aria-pressed={s.talla === t}
                                        onClick={() => setSel((x) => ({ ...x, [c.codigo]: { ...s, talla: t } }))}
                                        className={cn('h-12 min-w-[48px] rounded-xl border-2 px-3 text-base font-semibold',
                                          s.talla === t ? 'border-pillado-green-600 bg-pillado-green-solid text-white' : 'border-gray-300 bg-white text-gray-800')}>
                                  {t}
                                </button>
                              ))}
                              {esOtra || opciones.length === 0 ? (
                                <input value={s.talla.trimStart()} placeholder="Escriba la talla" aria-label={`Otra talla de ${c.nombre}`} autoFocus={opciones.length > 0}
                                       // ' ' = «Otra» elegida sin escribir todavía (mantiene la casilla abierta).
                                       onChange={(e) => setSel((x) => ({ ...x, [c.codigo]: { ...s, talla: e.target.value || (opciones.length ? ' ' : '') } }))}
                                       className="h-12 w-36 rounded-xl border-2 border-gray-300 px-3 text-base" />
                              ) : (
                                <button type="button" onClick={() => setSel((x) => ({ ...x, [c.codigo]: { ...s, talla: ' ' } }))}
                                        className="h-12 rounded-xl border-2 border-dashed border-gray-300 px-3 text-base text-gray-600">Otra</button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </section>

      {/* 3 · Motivo, fecha, instrucción */}
      <section className="space-y-3">
        <h3 className={TXT_TITULO}>3. ¿Por qué se entrega?</h3>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Motivo">
          {Object.keys(MOTIVO_EPP).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={motivo === m} onClick={() => setMotivo(m)}
                    className={cn('min-h-[48px] rounded-xl border-2 px-3 text-base font-semibold',
                      motivo === m ? 'border-pillado-green-600 bg-pillado-green-solid text-white' : 'border-gray-300 bg-white text-gray-800')}>
              {MOTIVOS_CORTOS[m] ?? MOTIVO_EPP[m]}
            </button>
          ))}
        </div>
        <div>
          <label htmlFor="epp-fecha" className="mb-1 block text-sm font-semibold text-gray-800">Fecha de entrega</label>
          <input id="epp-fecha" type="date" value={fecha} max={hoy()} onChange={(e) => setFecha(e.target.value)} className={CAMPO} />
        </div>
        <label className={cn('flex min-h-[56px] cursor-pointer items-center gap-3 rounded-xl border-2 p-3',
          instruccion ? 'border-pillado-green-500 bg-pillado-green-50' : 'border-gray-300 bg-white')}>
          <input type="checkbox" className="h-7 w-7 shrink-0 accent-pillado-green-500" checked={instruccion}
                 onChange={(e) => setInstruccion(e.target.checked)} />
          <span className="text-base text-gray-900">Le expliqué cómo usar, cuidar y guardar cada elemento</span>
        </label>
        <div>
          <label htmlFor="epp-obs" className="mb-1 block text-sm font-semibold text-gray-800">Comentario (opcional)</label>
          <textarea id="epp-obs" className="min-h-[56px] w-full rounded-xl border border-gray-300 px-3 py-2 text-base"
                    value={obs} onChange={(e) => setObs(e.target.value)} />
        </div>
      </section>

      {/* 4 · Firma */}
      <section className="space-y-2">
        <h3 className={TXT_TITULO}>4. Firma del trabajador</h3>
        <p className="text-sm text-gray-600">
          {persona ? <><b>{persona.nombre}</b> firma con el dedo: declara que recibe los elementos en buen estado.</> : 'El trabajador firma con el dedo.'}
        </p>
        <SignaturePad key={persona?.id ?? 'sin-persona'} label="" autoCapture onCapture={setFirma} onClear={() => setFirma(null)} />
        {firma && <p className="text-sm font-semibold text-pillado-green-600">✓ Firma lista</p>}
      </section>

      {/* Registrar */}
      <div className="space-y-2">
        {faltan.length > 0 && (
          <div className="rounded-xl bg-pillado-orange-50 p-3 text-sm text-gray-800" aria-live="polite">
            <p className="font-semibold">Falta:</p>
            <ul className="ml-5 list-disc">{faltan.map((f) => <li key={f}>{f}</li>)}</ul>
          </div>
        )}
        {!faltan.length && faltaFaenaDelTrabajador && (
          <p className="text-sm text-gray-600">La faena queda guardada en la ficha del trabajador.</p>
        )}
        <button type="button" onClick={guardar} disabled={guardando || faltan.length > 0}
                className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl bg-pillado-green-solid px-4 text-lg font-bold text-white shadow-sm active:bg-pillado-green-solid-hover disabled:bg-gray-300 disabled:text-gray-600">
          {guardando && <Loader2 className="h-5 w-5 animate-spin" />} Registrar entrega
        </button>
        {onCancelar && (
          <button type="button" onClick={onCancelar} disabled={guardando}
                  className="min-h-[48px] w-full rounded-xl border border-gray-300 bg-white text-base font-medium text-gray-700">
            Cancelar
          </button>
        )}
      </div>
    </div>
  )
}

// ── Agregar trabajador ahí mismo ────────────────────────────────────────────
function AgregarTrabajador({ opcionesFaena, faenaInicial, nombreInicial, rutInicial, onCancelar, onListo }: {
  opcionesFaena: { value: string, label: string }[]
  faenaInicial: string
  nombreInicial: string
  rutInicial: string
  onCancelar: () => void
  /** pendiente = sin señal: se da de alta junto con la entrega. */
  onListo: (p: PersonaEpp, pendiente: TrabajadorNuevo | null) => void
}) {
  const toast = useToast()
  const [nombre, setNombre] = useState(nombreInicial)
  const [rut, setRut] = useState(rutInicial)
  const [cargo, setCargo] = useState('')
  const [faena, setFaena] = useState(faenaInicial)
  const [tocado, setTocado] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const problemas = problemasTrabajadorNuevo({ nombre, rut, faena_id: faena })

  const agregar = async () => {
    setTocado(true)
    if (problemas.length) return
    const t: TrabajadorNuevo = {
      id: uuidV4(), nombre: nombre.trim().replace(/\s+/g, ' '), rut: normalizarRutPersonal(rut),
      cargo: cargo.trim() || null, faena_id: faena,
    }
    const local: PersonaEpp = {
      id: t.id, nombre: t.nombre, rut: t.rut, cargo: t.cargo, faena_id: t.faena_id, faena_codigo: null,
      tallas: {}, con_entregas: false, pendiente_alta: true,
    }
    if (!estaEnLinea()) return onListo(local, t)
    setGuardando(true)
    try {
      const p = await agregarTrabajadorEpp(t)
      if (p.ya_existia) toast.success(`Ya estaba registrado: ${p.nombre}`)
      else toast.success(`Trabajador agregado: ${p.nombre}`)
      onListo(p, null)
    } catch (e) {
      if (esFallaDeRed(e)) onListo(local, t)
      else toast.error((e as Error)?.message ?? 'No se pudo agregar')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="space-y-3 rounded-xl border-2 border-pillado-orange-500 bg-white p-3">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-2 text-base font-bold text-gray-900"><UserPlus className="h-5 w-5 text-pillado-orange-500" /> Agregar trabajador</p>
        <button type="button" onClick={onCancelar} aria-label="Cerrar" className="grid h-12 w-12 place-items-center rounded-xl text-gray-500"><X className="h-5 w-5" /></button>
      </div>
      <div>
        <label htmlFor="nt-nombre" className="mb-1 block text-sm font-semibold text-gray-800">Nombre y apellido</label>
        <input id="nt-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" className={CAMPO} placeholder="Ej: Juan Pérez Soto" />
      </div>
      <div>
        <label htmlFor="nt-rut" className="mb-1 block text-sm font-semibold text-gray-800">RUT</label>
        <input id="nt-rut" value={rut} onChange={(e) => setRut(e.target.value)} autoComplete="off" className={CAMPO} placeholder="Ej: 12.345.678-9" />
      </div>
      <div>
        <label htmlFor="nt-cargo" className="mb-1 block text-sm font-semibold text-gray-800">Cargo (opcional)</label>
        <input id="nt-cargo" value={cargo} onChange={(e) => setCargo(e.target.value)} autoComplete="off" className={CAMPO} placeholder="Ej: Mecánico" />
      </div>
      <div>
        <label htmlFor="nt-faena" className="mb-1 block text-sm font-semibold text-gray-800">Faena donde trabaja</label>
        <select id="nt-faena" value={faena} onChange={(e) => setFaena(e.target.value)} className={CAMPO}>
          <option value="">Elegir faena…</option>
          {opcionesFaena.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
      {(tocado || (nombre && rut)) && problemas.length > 0 && (
        <ul className="ml-5 list-disc text-sm text-pillado-orange-700" aria-live="polite">
          {problemas.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      <button type="button" onClick={agregar} disabled={guardando}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-pillado-orange-solid px-4 text-base font-bold text-white active:bg-pillado-orange-solid-hover disabled:opacity-60">
        {guardando && <Loader2 className="h-5 w-5 animate-spin" />} Agregar y seguir
      </button>
    </div>
  )
}
