'use client'

// Modales de la conciliación bancaria (MIG762): subir cartola, conciliar a
// mano (facturas / proveedor / cuenta), ignorar con motivo y crear regla.

import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, AlertTriangle, Search, Trash2, FileSpreadsheet } from 'lucide-react'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { fmtClp } from '@/lib/costos-operacion'
import type { CartolaLeida } from '@/lib/finanzas/cartola-parser'
import {
  buscar, diferencia, type Destino, type LineaConciliacion, type MovimientoAbierto,
} from '@/lib/services/conciliacion'

export const fechaCorta = (s: string | null | undefined) =>
  s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: '2-digit' }) : '—'

const CLASE_PRIMARIO = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-pillado-green-solid px-4 text-sm font-semibold text-white hover:bg-pillado-green-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-2 disabled:opacity-50'
export { CLASE_PRIMARIO }

const campo = 'h-10 w-full rounded-lg border border-gray-300 px-3 text-sm focus:border-pillado-green-600 focus:outline-none focus:ring-2 focus:ring-pillado-green-600/30'

/** Glosa «memorizable», igual que fn_banco_glosa_norm en la base. */
export function glosaNormalizada(glosa: string): string {
  return glosa.toUpperCase().replace(/^\s*[0-9]{8,9}[0-9K](?:[^0-9A-Z]|$)/, ' ')
    .replace(/[^A-ZÁÉÍÓÚÑÜ]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export function Monto({ v, className = '' }: { v: number; className?: string }) {
  return (
    <span className={`tabular-nums font-semibold ${v >= 0 ? 'text-green-800' : 'text-gray-900'} ${className}`}>
      {v >= 0 ? '+' : '−'}{fmtClp(Math.abs(v))}
    </span>
  )
}

// ── Subir cartola: vista previa antes de enviar ────────────────────────────

export function ModalCartola({ abierto, nombre, leida, cuentaPorDefecto, enviando, onCerrar, onEnviar }: {
  abierto: boolean
  nombre: string
  leida: (CartolaLeida & { huella: string }) | null
  cuentaPorDefecto: string | null
  enviando: boolean
  onCerrar: () => void
  onEnviar: (cuenta: string) => void
}) {
  const [cuenta, setCuenta] = useState('')
  useEffect(() => { setCuenta(leida?.encabezado.cuenta ?? cuentaPorDefecto ?? '') }, [leida, cuentaPorDefecto])
  if (!leida) return null
  const e = leida.encabezado
  const abonos = leida.filas.filter((f) => f.monto > 0)
  const cargos = leida.filas.filter((f) => f.monto < 0)
  const sumaA = abonos.reduce((a, f) => a + f.monto, 0)
  const sumaC = cargos.reduce((a, f) => a - f.monto, 0)
  const cuadra = e.saldo_inicial != null && e.saldo_final != null
    ? Math.abs(e.saldo_inicial + sumaA - sumaC - e.saldo_final) < 1 : null
  return (
    <Modal open={abierto} onClose={onCerrar} title="Subir cartola" description={nombre}>
      <div className="space-y-3 text-sm">
        <div className="flex items-start gap-2 rounded-lg bg-gray-50 p-3">
          <FileSpreadsheet className="mt-0.5 h-5 w-5 text-pillado-green-700" aria-hidden />
          <div>
            <p className="font-medium text-gray-900">
              {e.numero ? `Cartola N° ${e.numero} · ` : ''}{fechaCorta(e.desde)} al {fechaCorta(e.hasta)}
            </p>
            <p className="text-gray-600">
              {leida.filas.length} movimientos: {abonos.length} abonos ({fmtClp(sumaA)}) y {cargos.length} cargos ({fmtClp(sumaC)})
            </p>
            {e.saldo_final != null && <p className="text-gray-600">Saldo final {fmtClp(e.saldo_final)}</p>}
          </div>
        </div>
        {cuadra === true && (
          <p className="flex items-center gap-1.5 text-green-800"><CheckCircle2 className="h-4 w-4" aria-hidden /> Saldo inicial + movimientos = saldo final: la cartola está completa.</p>
        )}
        {cuadra === false && (
          <p className="flex items-center gap-1.5 text-amber-800"><AlertTriangle className="h-4 w-4" aria-hidden /> Los movimientos no cuadran con el saldo final: revise que el archivo esté completo.</p>
        )}
        {leida.advertencias.map((a) => <p key={a} className="text-xs text-gray-500">{a}</p>)}
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">Cuenta corriente</span>
          <input className={campo} value={cuenta} onChange={(ev) => setCuenta(ev.target.value)} placeholder="N° de cuenta" />
        </label>
        <p className="text-xs text-gray-500">El archivo se lee en este equipo; a SICOM solo suben los movimientos. Si ya subió una cartola con días repetidos, esos movimientos no se duplican.</p>
      </div>
      <ModalFooter>
        <Button variant="ghost" onClick={onCerrar}>Cancelar</Button>
        <BotonNecesitaSenal className={CLASE_PRIMARIO} disabled={!cuenta.trim() || enviando} onClick={() => onEnviar(cuenta.trim())}>
          {enviando ? <Spinner size="sm" /> : null} Subir y buscar coincidencias
        </BotonNecesitaSenal>
      </ModalFooter>
    </Modal>
  )
}

// ── Conciliar a mano ────────────────────────────────────────────────────────

type Pestana = Destino
const PESTANAS: { id: Pestana; etiqueta: string }[] = [
  { id: 'cxc', etiqueta: 'Factura de cliente' },
  { id: 'proveedor', etiqueta: 'Proveedor' },
  { id: 'cuenta', etiqueta: 'Cuenta contable' },
]

export function ModalConciliar({ mov, enviando, onCerrar, onConfirmar }: {
  mov: MovimientoAbierto | null
  enviando: boolean
  onCerrar: () => void
  onConfirmar: (lineas: LineaConciliacion[], aprender: boolean) => void
}) {
  const [pestana, setPestana] = useState<Pestana>('cxc')
  const [texto, setTexto] = useState('')
  const [consulta, setConsulta] = useState('')
  const [lineas, setLineas] = useState<LineaConciliacion[]>([])
  const [aprender, setAprender] = useState(true)
  const [cuenta, setCuenta] = useState('')
  const [glosa, setGlosa] = useState('')

  useEffect(() => {
    if (!mov) return
    // «Ya en Softland» trae facturas ya pagadas allá: a mano se parte de cero.
    const base = mov.sugerencia?.confianza === 'softland' ? [] : (mov.sugerencia?.lineas ?? [])
    setLineas(base.map((l) => ({ ...l })))
    setPestana(mov.abono > 0 ? 'cxc' : 'cuenta')
    const pista = mov.sugerencia?.cliente?.nombre ?? ''
    setTexto(pista); setConsulta(pista)
    setCuenta(''); setGlosa(''); setAprender(true)
  }, [mov])

  useEffect(() => { const t = setTimeout(() => setConsulta(texto.trim()), 300); return () => clearTimeout(t) }, [texto])

  const monto = mov ? Math.abs(mov.monto) : 0
  const dif = diferencia(monto, lineas)
  // [E2E exigente] Una línea en 0 o negativa podía «cuadrar» el total (ej.: 1.290.000 − 100.000)
  // y el botón quedaba habilitado; la base la rechaza igual, pero el error llegaba tarde y en jerga.
  const lineaInvalida = lineas.some((l) => !(Number(l.monto) > 0))
  const { data, isFetching } = useQuery({
    queryKey: ['banco-buscar', consulta, monto],
    queryFn: () => buscar(consulta, monto),
    enabled: !!mov && pestana !== 'cuenta',
    staleTime: 30_000,
    meta: { sensible: true },
  })

  const yaEsta = (cod: string | null | undefined, folio?: number | null) =>
    lineas.some((l) => l.cod_aux === cod && (folio == null || l.folio === folio))

  const agregar = (l: LineaConciliacion) => setLineas((xs) => [...xs, { ...l, monto: Math.max(0, Math.min(l.monto, dif > 0 ? dif : l.monto)) }])
  const docs = useMemo(() => data?.documentos ?? [], [data])
  const auxs = useMemo(() => (data?.auxiliares ?? []).filter((a) => pestana === 'proveedor' || a.es_cliente), [data, pestana])

  if (!mov) return null
  return (
    <Modal open={!!mov} onClose={onCerrar} title="Conciliar movimiento" className="max-w-2xl"
           description={`${fechaCorta(mov.fecha)} · ${mov.glosa}`}>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-gray-50 p-3">
          <span className="text-gray-600">{mov.abono > 0 ? 'Abono' : 'Cargo'}{mov.rut ? ` · RUT ${mov.rut}` : ''}</span>
          <Monto v={mov.monto} className="text-lg" />
        </div>

        <div role="tablist" aria-label="A qué corresponde" className="flex flex-wrap gap-1 rounded-lg bg-gray-100 p-1">
          {PESTANAS.filter((p) => mov.abono > 0 || p.id !== 'cxc').map((p) => (
            <button key={p.id} type="button" role="tab" aria-selected={pestana === p.id}
                    onClick={() => setPestana(p.id)}
                    className={`min-h-[40px] flex-1 rounded-md px-3 text-sm font-medium ${pestana === p.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}>
              {p.etiqueta}
            </button>
          ))}
        </div>

        {pestana !== 'cuenta' ? (
          <div className="space-y-2">
            <label className="relative block">
              <span className="sr-only">Buscar</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
              <input className={`${campo} pl-9`} value={texto} onChange={(e) => setTexto(e.target.value)}
                     placeholder={pestana === 'cxc' ? 'Cliente, RUT o folio' : 'Proveedor o RUT'} />
            </label>
            {isFetching && <p className="text-xs text-gray-500">Buscando…</p>}
            {pestana === 'cxc' ? (
              <ul className="max-h-56 divide-y divide-gray-100 overflow-auto rounded-lg border border-gray-200" aria-label="Facturas abiertas">
                {docs.length === 0 && !isFetching && <li className="p-3 text-gray-500">Sin facturas abiertas que calcen.</li>}
                {docs.map((d) => (
                  <li key={`${d.cod_aux}-${d.tipo_doc}-${d.folio}`} className="flex items-center justify-between gap-2 p-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900">Factura {d.folio} · {d.nombre}</p>
                      <p className="text-xs text-gray-500">Vence {fechaCorta(d.vence)} · pendiente {fmtClp(d.disponible)}
                        {d.disponible === monto && <span className="ml-1 font-semibold text-green-800">· mismo monto</span>}</p>
                    </div>
                    <Button size="sm" variant="outline" disabled={yaEsta(d.cod_aux, d.folio)}
                            onClick={() => agregar({ destino: 'cxc', cod_aux: d.cod_aux, tipo_doc: d.tipo_doc, folio: d.folio, monto: d.disponible, nombre: d.nombre, disponible: d.disponible })}>
                      Agregar
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="max-h-56 divide-y divide-gray-100 overflow-auto rounded-lg border border-gray-200" aria-label="Proveedores">
                {auxs.length === 0 && !isFetching && <li className="p-3 text-gray-500">Escriba al menos 2 letras del proveedor o su RUT.</li>}
                {auxs.map((a) => (
                  <li key={a.cod_aux} className="flex items-center justify-between gap-2 p-2">
                    <div className="min-w-0"><p className="truncate font-medium text-gray-900">{a.nombre}</p><p className="text-xs text-gray-500">{a.rut ?? a.cod_aux}</p></div>
                    <Button size="sm" variant="outline"
                            onClick={() => agregar({ destino: 'proveedor', cod_aux: a.cod_aux, monto: dif > 0 ? dif : monto, nombre: a.nombre })}>
                      Agregar
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
            <label className="block"><span className="mb-1 block text-xs font-medium text-gray-700">Cuenta contable</span>
              <input className={campo} value={cuenta} onChange={(e) => setCuenta(e.target.value)} placeholder="4-2-01-05" inputMode="numeric" /></label>
            <label className="block"><span className="mb-1 block text-xs font-medium text-gray-700">Glosa</span>
              <input className={campo} value={glosa} onChange={(e) => setGlosa(e.target.value)} placeholder="Ej.: comisión banco, remuneraciones" /></label>
            <Button variant="outline" disabled={!/^\d+(-\d+)+$/.test(cuenta.trim())}
                    onClick={() => { agregar({ destino: 'cuenta', cuenta_contable: cuenta.trim(), glosa: glosa.trim() || null, monto: dif > 0 ? dif : monto, nombre: glosa.trim() || `Cuenta ${cuenta.trim()}` }); setCuenta(''); setGlosa('') }}>
              Agregar
            </Button>
          </div>
        )}

        <div>
          <p className="mb-1 font-medium text-gray-700">Se aplica a</p>
          {lineas.length === 0 ? <p className="text-gray-500">Nada todavía. Agregue una o varias facturas, un proveedor o una cuenta.</p> : (
            <ul className="space-y-1.5">
              {lineas.map((l, i) => (
                <li key={i} className="flex items-center gap-2 rounded-lg border border-gray-200 p-2">
                  <span className="min-w-0 flex-1 truncate">
                    {l.destino === 'cxc' ? `Factura ${l.folio} · ${l.nombre ?? l.cod_aux}` : l.destino === 'cuenta' ? `Cuenta ${l.cuenta_contable}${l.glosa ? ` · ${l.glosa}` : ''}` : `Proveedor ${l.nombre ?? l.cod_aux}`}
                  </span>
                  <label className="flex items-center gap-1">
                    <span className="sr-only">Monto aplicado</span>
                    <input type="number" min={0} className="h-9 w-32 rounded-md border border-gray-300 px-2 text-right text-sm tabular-nums"
                           value={l.monto} onChange={(e) => setLineas((xs) => xs.map((x, j) => (j === i ? { ...x, monto: Number(e.target.value) } : x)))} />
                  </label>
                  <button type="button" aria-label="Quitar" onClick={() => setLineas((xs) => xs.filter((_, j) => j !== i))}
                          className="rounded p-2 text-gray-500 hover:bg-gray-100 hover:text-red-700"><Trash2 className="h-4 w-4" aria-hidden /></button>
                </li>
              ))}
            </ul>
          )}
          <p className={`mt-2 text-sm font-medium ${dif === 0 ? 'text-green-800' : 'text-amber-800'}`} aria-live="polite">
            {dif === 0 ? 'Cuadra exacto con el movimiento.' : dif > 0 ? `Faltan ${fmtClp(dif)} por aplicar.` : `Sobran ${fmtClp(-dif)}.`}
          </p>
          {lineaInvalida && (
            <p role="alert" className="mt-1 text-sm font-medium text-red-700">Cada línea debe tener un monto mayor que cero.</p>
          )}
        </div>

        <label className="flex items-start gap-2 text-gray-700">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={aprender} onChange={(e) => setAprender(e.target.checked)} />
          <span>Recordar para la próxima vez (SICOM aprende «este depositante = este cliente» o «esta glosa = esta cuenta»).</span>
        </label>
      </div>
      <ModalFooter>
        <Button variant="ghost" onClick={onCerrar}>Cancelar</Button>
        <BotonNecesitaSenal className={CLASE_PRIMARIO} disabled={dif !== 0 || lineas.length === 0 || lineaInvalida || enviando}
                            onClick={() => onConfirmar(lineas, aprender)}>
          {enviando ? <Spinner size="sm" /> : <CheckCircle2 className="h-4 w-4" aria-hidden />} Confirmar conciliación
        </BotonNecesitaSenal>
      </ModalFooter>
    </Modal>
  )
}

// ── Ignorar con motivo ──────────────────────────────────────────────────────

const MOTIVOS = ['Traspaso entre cuentas propias', 'Reversa o anulación del banco', 'Movimiento duplicado', 'No corresponde a la empresa']

export function ModalIgnorar({ cantidad, abierto, enviando, onCerrar, onIgnorar }: {
  cantidad: number; abierto: boolean; enviando: boolean; onCerrar: () => void; onIgnorar: (motivo: string) => void
}) {
  const [motivo, setMotivo] = useState('')
  useEffect(() => { if (abierto) setMotivo('') }, [abierto])
  return (
    <Modal open={abierto} onClose={onCerrar} title={cantidad === 1 ? 'Ignorar movimiento' : `Ignorar ${cantidad} movimientos`}
           description="No se concilian ni salen en el archivo para Softland. Se puede deshacer.">
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap gap-2">
          {MOTIVOS.map((m) => (
            <button key={m} type="button" onClick={() => setMotivo(m)} aria-pressed={motivo === m}
                    className={`min-h-[40px] rounded-full border px-3 ${motivo === m ? 'border-pillado-green-600 bg-pillado-green-50 text-pillado-green-800' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
              {m}
            </button>
          ))}
        </div>
        <label className="block"><span className="mb-1 block font-medium text-gray-700">Motivo</span>
          <input className={campo} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Escriba el motivo" /></label>
      </div>
      <ModalFooter>
        <Button variant="ghost" onClick={onCerrar}>Cancelar</Button>
        <BotonNecesitaSenal className={CLASE_PRIMARIO} disabled={motivo.trim().length < 3 || enviando} onClick={() => onIgnorar(motivo.trim())}>
          Ignorar
        </BotonNecesitaSenal>
      </ModalFooter>
    </Modal>
  )
}

// ── Crear regla ─────────────────────────────────────────────────────────────

export type ReglaNueva = {
  nombre: string; tipo_patron: 'contiene' | 'regex' | 'rut'; patron: string; sentido: 'abono' | 'cargo' | 'ambos'
  destino: Destino; cod_aux: string | null; cuenta_contable: string | null; glosa_contable: string | null
}

export function ModalRegla({ base, enviando, onCerrar, onGuardar }: {
  base: MovimientoAbierto | null | 'nueva'; enviando: boolean; onCerrar: () => void; onGuardar: (r: ReglaNueva) => void
}) {
  const mov = base && base !== 'nueva' ? base : null
  const [r, setR] = useState<ReglaNueva>({ nombre: '', tipo_patron: 'contiene', patron: '', sentido: 'ambos', destino: 'cuenta', cod_aux: null, cuenta_contable: null, glosa_contable: null })
  const [texto, setTexto] = useState('')
  const [nombreAux, setNombreAux] = useState<string | null>(null)
  useEffect(() => {
    if (!base) return
    setR({
      nombre: '', tipo_patron: mov?.rut ? 'rut' : 'contiene', patron: mov?.rut ?? (mov ? glosaNormalizada(mov.glosa) : ''),
      sentido: mov ? (mov.abono > 0 ? 'abono' : 'cargo') : 'ambos', destino: mov && mov.abono > 0 ? 'cxc' : 'cuenta',
      cod_aux: null, cuenta_contable: null, glosa_contable: null,
    })
    setTexto(''); setNombreAux(null)
  }, [base, mov])
  const { data } = useQuery({
    queryKey: ['banco-buscar-aux', texto], queryFn: () => buscar(texto),
    enabled: !!base && r.destino !== 'cuenta' && texto.trim().length >= 2, meta: { sensible: true },
  })
  const listo = r.patron.trim().length >= 3 && (r.destino === 'cuenta' ? /^\d+(-\d+)+$/.test(r.cuenta_contable ?? '') : !!r.cod_aux)
  return (
    <Modal open={!!base} onClose={onCerrar} title="Crear regla" description="Cuando un movimiento calce con el patrón, SICOM lo propone solo.">
      <div className="space-y-3 text-sm">
        <div className="grid gap-2 sm:grid-cols-[9rem_1fr]">
          <label className="block"><span className="mb-1 block text-xs font-medium text-gray-700">Si la glosa…</span>
            <select className={campo} value={r.tipo_patron} onChange={(e) => setR({ ...r, tipo_patron: e.target.value as ReglaNueva['tipo_patron'] })}>
              <option value="contiene">contiene</option><option value="rut">trae el RUT</option><option value="regex">calza con (regex)</option>
            </select></label>
          <label className="block"><span className="mb-1 block text-xs font-medium text-gray-700">Patrón</span>
            <input className={campo} value={r.patron} onChange={(e) => setR({ ...r, patron: e.target.value })} /></label>
        </div>
        <label className="block"><span className="mb-1 block text-xs font-medium text-gray-700">En</span>
          <select className={campo} value={r.sentido} onChange={(e) => setR({ ...r, sentido: e.target.value as ReglaNueva['sentido'] })}>
            <option value="ambos">abonos y cargos</option><option value="abono">solo abonos</option><option value="cargo">solo cargos</option>
          </select></label>
        <label className="block"><span className="mb-1 block text-xs font-medium text-gray-700">Entonces es</span>
          <select className={campo} value={r.destino} onChange={(e) => { setR({ ...r, destino: e.target.value as Destino, cod_aux: null }); setNombreAux(null) }}>
            <option value="cxc">pago de un cliente</option><option value="proveedor">pago a un proveedor</option><option value="cuenta">una cuenta contable</option>
          </select></label>
        {r.destino === 'cuenta' ? (
          <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
            <label className="block"><span className="mb-1 block text-xs font-medium text-gray-700">Cuenta contable</span>
              <input className={campo} value={r.cuenta_contable ?? ''} onChange={(e) => setR({ ...r, cuenta_contable: e.target.value.trim() })} placeholder="4-2-01-05" /></label>
            <label className="block"><span className="mb-1 block text-xs font-medium text-gray-700">Glosa</span>
              <input className={campo} value={r.glosa_contable ?? ''} onChange={(e) => setR({ ...r, glosa_contable: e.target.value })} /></label>
          </div>
        ) : (
          <div className="space-y-1">
            <input className={campo} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={r.destino === 'cxc' ? 'Buscar cliente' : 'Buscar proveedor'} aria-label="Buscar auxiliar" />
            {nombreAux && <p className="text-green-800">Elegido: {nombreAux}</p>}
            <ul className="max-h-40 overflow-auto">
              {(data?.auxiliares ?? []).map((a) => (
                <li key={a.cod_aux}>
                  <button type="button" className="w-full rounded px-2 py-1.5 text-left hover:bg-gray-100"
                          onClick={() => { setR({ ...r, cod_aux: a.cod_aux }); setNombreAux(a.nombre ?? a.cod_aux) }}>
                    {a.nombre} <span className="text-xs text-gray-500">{a.rut}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <label className="block"><span className="mb-1 block text-xs font-medium text-gray-700">Nombre (opcional)</span>
          <input className={campo} value={r.nombre} onChange={(e) => setR({ ...r, nombre: e.target.value })} placeholder="Ej.: Comisiones del banco" /></label>
      </div>
      <ModalFooter>
        <Button variant="ghost" onClick={onCerrar}>Cancelar</Button>
        <BotonNecesitaSenal className={CLASE_PRIMARIO} disabled={!listo || enviando} onClick={() => onGuardar(r)}>Guardar regla</BotonNecesitaSenal>
      </ModalFooter>
    </Modal>
  )
}
