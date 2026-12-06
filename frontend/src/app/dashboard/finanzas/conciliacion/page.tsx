'use client'

// ============================================================================
// Conciliación bancaria (MIG762) — cartola Santander, cuenta 1-1-01-02
// ----------------------------------------------------------------------------
// Reemplaza «cartola, regla y lápiz». Se lee de izquierda a derecha:
//   1. Listos para confirmar → coincidencia EXACTA con un único candidato
//      (folio, o RUT + monto, factura emitida antes del abono). Se confirman
//      en lote con un clic. Nunca solos: es dinero.
//   1b. Ya en Softland → el depósito ya está contabilizado allá (MIG770): se
//      marca como contabilizado y no sale en el archivo de carga.
//   2. Revisar → sugerencias con la razón en palabras.
//   3. Sin pista → buscar la factura a mano, ignorar con motivo o crear regla.
// Al confirmar, SICOM aprende «este depositante = este cliente».
// Lo conciliado sale en el «Archivo para Softland» (formato provisional):
// SICOM no escribe en Softland.
// Requiere señal: nada de esto se encola ni se guarda en el equipo.
// ============================================================================

import { useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2, ListChecks, HelpCircle, Upload, Download, RefreshCw, EyeOff, Undo2, Wand2, Search, Landmark,
  Sparkles, Trash2, BookCheck,
} from 'lucide-react'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { useToast } from '@/contexts/toast-context'
import { useConfirm } from '@/contexts/confirm-context'
import { Card, CardContent } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Button } from '@/components/ui/button'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import {
  ModalCartola, ModalConciliar, ModalIgnorar, ModalRegla, Monto, fechaCorta, CLASE_PRIMARIO, type ReglaNueva,
} from '@/components/finanzas/conciliacion-modales'
import { fmtClp } from '@/lib/costos-operacion'
import { leerCartola, CartolaIlegible, type CartolaLeida } from '@/lib/finanzas/cartola-parser'
import { armarArchivoSoftland, nombreArchivoSoftland, NOMBRE_FORMATO } from '@/lib/finanzas/formato-softland-provisional'
import {
  getBandeja, cargarCartola, confirmar, confirmarLote, confirmarSoftland, deshacer, ignorar, guardarRegla, desactivarRegla, exportar,
  volverASugerir, agrupar, pctConciliado, SinPermisoFinanzas,
  type MovimientoAbierto, type LineaConciliacion, type Columna,
} from '@/lib/services/conciliacion'

const CLAVE = ['banco-bandeja']

function descargar(nombre: string, contenido: string) {
  const url = URL.createObjectURL(new Blob([contenido], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url; a.download = nombre
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const COLUMNAS: { id: Columna; titulo: string; ayuda: string; Icono: typeof CheckCircle2; borde: string }[] = [
  { id: 'listos', titulo: 'Listos para confirmar', ayuda: 'Coincidencia exacta', Icono: CheckCircle2, borde: 'border-t-pillado-green-solid' },
  { id: 'ya_softland', titulo: 'Ya en Softland', ayuda: 'Ya contabilizado allá: solo marcar', Icono: BookCheck, borde: 'border-t-sky-600' },
  { id: 'revisar', titulo: 'Revisar', ayuda: 'Sugerencias: mire la razón', Icono: ListChecks, borde: 'border-t-amber-500' },
  { id: 'sin_pista', titulo: 'Sin pista', ayuda: 'Buscar a mano o crear regla', Icono: HelpCircle, borde: 'border-t-gray-400' },
]

type Vista = 'bandeja' | 'cerrados' | 'reglas' | 'cartolas'

export default function ConciliacionPage() {
  useRequireAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const confirmarDialogo = useConfirm()
  const { data, isLoading, error } = useQuery({ queryKey: CLAVE, queryFn: getBandeja, meta: { sensible: true } })

  const [vista, setVista] = useState<Vista>('bandeja')
  const [filtro, setFiltro] = useState('')
  const [sentido, setSentido] = useState<'todos' | 'abonos' | 'cargos'>('todos')
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set())
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [archivo, setArchivo] = useState<{ nombre: string; leida: CartolaLeida & { huella: string } } | null>(null)
  const [conciliando, setConciliando] = useState<MovimientoAbierto | null>(null)
  const [ignorando, setIgnorando] = useState<string[] | null>(null)
  const [regla, setRegla] = useState<MovimientoAbierto | 'nueva' | null>(null)
  const inputArchivo = useRef<HTMLInputElement>(null)

  const refrescar = () => qc.invalidateQueries({ queryKey: CLAVE })
  const correr = async <T,>(clave: string, fn: () => Promise<T>, ok?: (r: T) => string | null) => {
    setOcupado(clave)
    try {
      const r = await fn()
      const m = ok?.(r); if (m) toast.success(m)
      await refrescar()
      return r
    } catch (e) {
      toast.error((e as Error).message)
      return undefined
    } finally { setOcupado(null) }
  }

  const abiertos = useMemo(() => {
    const q = filtro.trim().toLowerCase()
    return (data?.abiertos ?? [])
      .filter((m) => sentido === 'todos' || (sentido === 'abonos' ? m.abono > 0 : m.cargo > 0))
      .filter((m) => !q || m.glosa.toLowerCase().includes(q) || String(Math.abs(m.monto)).includes(q.replace(/\./g, ''))
        || (m.sugerencia?.razon ?? '').toLowerCase().includes(q))
  }, [data, filtro, sentido])
  const grupos = useMemo(() => agrupar(abiertos), [abiertos])
  // «Ya en Softland» solo aparece cuando hay algo: la bandeja sigue siendo de 3 columnas.
  const columnasVisibles = COLUMNAS.filter((c) => c.id !== 'ya_softland' || grupos.ya_softland.length > 0)

  if (isLoading) return <div className="flex justify-center py-16"><Spinner /></div>
  if (error instanceof SinPermisoFinanzas) {
    return <Card><CardContent className="py-10 text-center text-sm text-gray-600">No tiene permiso para ver la conciliación bancaria. Pídalo a administración.</CardContent></Card>
  }
  if (error || !data) {
    return <Card><CardContent className="py-10 text-center text-sm text-red-700">No se pudo cargar la conciliación: {(error as Error)?.message}</CardContent></Card>
  }

  const r = data.resumen
  const pct = pctConciliado(r)
  const puede = data.puede_operar
  const tramos = [
    { id: '0_7', etiqueta: '0 a 7 días', t: r.antiguedad['0_7'] },
    { id: '8_30', etiqueta: '8 a 30 días', t: r.antiguedad['8_30'] },
    { id: '31_60', etiqueta: '31 a 60 días', t: r.antiguedad['31_60'] },
    { id: 'mas_60', etiqueta: 'Más de 60 días', t: r.antiguedad.mas_60 },
  ]
  const maxTramo = Math.max(1, ...tramos.map((x) => x.t.n))

  // ── Acciones ──────────────────────────────────────────────────────────
  const elegirArchivo = async (f: File | undefined) => {
    if (!f) return
    try {
      const leida = await leerCartola(f.name, await f.arrayBuffer())
      setArchivo({ nombre: f.name, leida })
    } catch (e) {
      toast.error(e instanceof CartolaIlegible ? e.message : `No se pudo leer el archivo: ${(e as Error).message}`)
    } finally { if (inputArchivo.current) inputArchivo.current.value = '' }
  }

  const subir = async (cuenta: string) => {
    if (!archivo) return
    const e = archivo.leida.encabezado
    const res = await correr('subir', () => cargarCartola(
      { ...e, cuenta, archivo_nombre: archivo.nombre, archivo_hash: archivo.leida.huella }, archivo.leida.filas))
    if (!res) return
    setArchivo(null)
    if (res.duplicada) toast.error('Esta cartola ya se había subido: no se cargó de nuevo.')
    else toast.success(`${res.filas} movimientos leídos: ${res.nuevos} nuevos${res.repetidos ? `, ${res.repetidos} ya estaban` : ''}.`)
  }

  const confirmarListos = async () => {
    const ids = grupos.listos.filter((m) => seleccion.size === 0 || seleccion.has(m.id)).map((m) => m.id)
    if (!ids.length) return
    const total = grupos.listos.filter((m) => ids.includes(m.id)).reduce((a, m) => a + Math.abs(m.monto), 0)
    const ok = await confirmarDialogo({
      titulo: `¿Confirmar ${ids.length} conciliación${ids.length === 1 ? '' : 'es'} exacta${ids.length === 1 ? '' : 's'}?`,
      mensaje: `Suman ${fmtClp(total)}. Quedan listas para el archivo de Softland y se pueden deshacer.`,
      confirmar: 'Sí, confirmar',
    })
    if (!ok) return
    const res = await correr('lote', () => confirmarLote(ids))
    if (!res) return
    setSeleccion(new Set())
    if (res.saltados.length) toast.error(`${res.confirmados} confirmadas; ${res.saltados.length} ya no cuadraban y volvieron a revisión.`)
    else toast.success(`${res.confirmados} conciliaciones confirmadas.`)
  }

  const marcarYaEnSoftland = async (ids: string[]) => {
    if (!ids.length) return
    const total = grupos.ya_softland.filter((m) => ids.includes(m.id)).reduce((a, m) => a + Math.abs(m.monto), 0)
    const ok = await confirmarDialogo({
      titulo: `¿Marcar ${ids.length} depósito${ids.length === 1 ? '' : 's'} como ya contabilizado${ids.length === 1 ? '' : 's'} en Softland?`,
      mensaje: `Suman ${fmtClp(total)}. Quedan conciliados contra las facturas que Softland ya pagó y NO salen en el archivo de carga. Se puede deshacer.`,
      confirmar: 'Sí, marcar',
    })
    if (!ok) return
    const res = await correr('softland', () => confirmarSoftland(ids))
    if (!res) return
    if (res.saltados.length) toast.error(`${res.confirmados} marcados; ${res.saltados.length} ya no calzaban con Softland y volvieron a revisión.`)
    else toast.success(`${res.confirmados} depósito(s) marcados como ya contabilizados en Softland.`)
  }

  const aceptarSugerencia = (m: MovimientoAbierto, lineas?: LineaConciliacion[]) =>
    correr(`ok-${m.id}`, () => confirmar(m.id, lineas ?? m.sugerencia!.lineas), () => 'Conciliación confirmada.')

  const confirmarManual = async (lineas: LineaConciliacion[], aprender: boolean) => {
    if (!conciliando) return
    const res = await correr('manual', () => confirmar(conciliando.id, lineas, aprender), () => 'Conciliación confirmada.')
    if (res) setConciliando(null)
  }

  const hacerIgnorar = async (motivo: string) => {
    if (!ignorando) return
    const res = await correr('ignorar', () => ignorar(ignorando, motivo), (x) => `${x.ignorados} movimiento(s) ignorado(s).`)
    if (res) { setIgnorando(null); setSeleccion(new Set()) }
  }

  const hacerDeshacer = async (id: string) => {
    const ok = await confirmarDialogo({ titulo: '¿Deshacer esta conciliación?', mensaje: 'El movimiento vuelve a la bandeja.', confirmar: 'Sí, deshacer', peligro: true })
    if (!ok) return
    await correr(`des-${id}`, () => deshacer(id), (x) => x.ya_exportado
      ? 'Deshecho. OJO: ya había salido en un archivo para Softland; corríjalo también allá.'
      : 'Deshecho: volvió a la bandeja.')
  }

  const hacerRegla = async (nueva: ReglaNueva) => {
    const res = await correr('regla', () => guardarRegla(nueva), () => 'Regla guardada: se aplicó a lo que estaba abierto.')
    if (res) setRegla(null)
  }

  const exportarSoftland = async (todo = false) => {
    if (!todo) {
      const ok = await confirmarDialogo({
        titulo: `¿Descargar el archivo para Softland (${r.por_exportar} línea${r.por_exportar === 1 ? '' : 's'})?`,
        mensaje: `Sale lo conciliado que aún no se exporta y queda marcado como exportado. Es el ${NOMBRE_FORMATO}: el formato oficial de carga de Softland está pendiente con el consultor.`,
        confirmar: 'Sí, descargar',
      })
      if (!ok) return
    }
    const res = await correr('exportar', () => exportar({ incluirExportados: todo, marcar: !todo }))
    if (!res) return
    if (!res.filas.length) { toast.error('No hay conciliaciones nuevas para exportar.'); return }
    descargar(nombreArchivoSoftland(), armarArchivoSoftland(res.filas))
    toast.success(`Archivo descargado: ${res.n} línea(s).`)
  }

  const alternar = (id: string) => setSeleccion((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  // ── Pantalla ──────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Conciliación bancaria</h1>
          <p className="text-sm text-gray-500">
            Cartola Santander{r.cuenta ? ` · cta. ${r.cuenta}` : ''} · cuenta contable {r.cuenta_contable ?? '1-1-01-02'}
          </p>
        </div>
        {puede && (
          <div className="flex flex-wrap gap-2">
            <input ref={inputArchivo} type="file" accept=".xlsx,.csv,.txt" className="sr-only" id="archivo-cartola"
                   aria-label="Archivo de cartola" onChange={(e) => void elegirArchivo(e.target.files?.[0])} />
            <BotonNecesitaSenal className={CLASE_PRIMARIO} onClick={() => inputArchivo.current?.click()} disabled={!!ocupado}>
              <Upload className="h-4 w-4" aria-hidden /> Subir cartola
            </BotonNecesitaSenal>
            <BotonNecesitaSenal onClick={() => void exportarSoftland()} disabled={!!ocupado || r.por_exportar === 0}
                                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border-2 border-pillado-green-600 px-4 text-sm font-semibold text-pillado-green-800 hover:bg-pillado-green-50 disabled:opacity-50">
              <Download className="h-4 w-4" aria-hidden /> Archivo para Softland ({r.por_exportar})
            </BotonNecesitaSenal>
          </div>
        )}
      </div>

      {/* Resumen */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardContent className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Saldo cartola</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{fmtClp(r.saldo_cartola)}</p>
          <p className="text-xs text-gray-500">al {fechaCorta(r.fecha_saldo)}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Abonos conciliados</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{fmtClp(r.abonos_conciliados)}</p>
          <p className="text-xs text-gray-500">de {fmtClp(r.abonos)} abonados · cargos {fmtClp(r.cargos_conciliados)} de {fmtClp(r.cargos)}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Conciliado</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{pct.toLocaleString('es-CL')} %</p>
          <div className="mt-1 h-2 rounded-full bg-gray-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Porcentaje conciliado">
            <div className="h-2 rounded-full bg-pillado-green-solid" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-gray-500">{r.n_conciliados} de {r.n_total - r.n_ignorados} movimientos{r.n_ignorados ? ` · ${r.n_ignorados} ignorados` : ''}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Partidas abiertas ({r.n_abiertos})</p>
          <ul className="mt-2 space-y-1">
            {tramos.map((x) => (
              <li key={x.id} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-2 text-xs">
                <span className="text-gray-600">{x.etiqueta}</span>
                <span className="h-2 rounded-r bg-gray-100" aria-hidden><span className={`block h-2 rounded-r ${x.id === 'mas_60' ? 'bg-red-600' : x.id === '31_60' ? 'bg-amber-500' : 'bg-gray-500'}`} style={{ width: `${(x.t.n / maxTramo) * 100}%` }} /></span>
                <span className="tabular-nums text-gray-900">{x.t.n}</span>
              </li>
            ))}
          </ul>
        </CardContent></Card>
      </div>

      {/* Pestañas */}
      <div role="tablist" aria-label="Vistas" className="flex flex-wrap gap-1 border-b border-gray-200">
        {([['bandeja', `Bandeja (${data.abiertos.length})`], ['cerrados', 'Conciliados'], ['reglas', `Reglas (${data.reglas.length})`], ['cartolas', 'Cartolas subidas']] as const).map(([id, t]) => (
          <button key={id} type="button" role="tab" aria-selected={vista === id} onClick={() => setVista(id)}
                  className={`-mb-px min-h-[44px] border-b-2 px-3 text-sm font-medium ${vista === id ? 'border-pillado-green-solid text-gray-900' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>
            {t}
          </button>
        ))}
      </div>

      {vista === 'bandeja' && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-[14rem] flex-1">
              <span className="sr-only">Filtrar</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
              <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Glosa, monto o cliente"
                     className="h-10 w-full rounded-lg border border-gray-300 pl-9 pr-3 text-sm" />
            </label>
            <div className="flex rounded-lg bg-gray-100 p-1" role="group" aria-label="Tipo de movimiento">
              {(['todos', 'abonos', 'cargos'] as const).map((s) => (
                <button key={s} type="button" aria-pressed={sentido === s} onClick={() => setSentido(s)}
                        className={`min-h-[36px] rounded-md px-3 text-sm capitalize ${sentido === s ? 'bg-white font-medium shadow-sm' : 'text-gray-600'}`}>{s}</button>
              ))}
            </div>
            {puede && (
              <>
                <Button variant="ghost" size="sm" onClick={() => void correr('sugerir', volverASugerir, (x) => `Revisados ${x.revisados} movimientos.`)} loading={ocupado === 'sugerir'}>
                  <RefreshCw className="h-4 w-4" aria-hidden /> Volver a buscar
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setRegla('nueva')}><Wand2 className="h-4 w-4" aria-hidden /> Nueva regla</Button>
              </>
            )}
          </div>

          {data.abiertos.length === 0 ? (
            <Card><CardContent className="py-12 text-center text-sm text-gray-600">
              <Landmark className="mx-auto mb-2 h-8 w-8 text-gray-400" aria-hidden />
              {data.cartolas.length ? 'Todo conciliado. Suba la próxima cartola cuando la tenga.' : 'Suba la cartola de Santander (Excel o CSV) para empezar.'}
            </CardContent></Card>
          ) : (
            <div className={`grid gap-4 ${columnasVisibles.length === 4 ? 'lg:grid-cols-2 2xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
              {columnasVisibles.map((c) => {
                const lista = grupos[c.id]
                const total = lista.reduce((a, m) => a + Math.abs(m.monto), 0)
                return (
                  <section key={c.id} aria-labelledby={`col-${c.id}`} className={`rounded-xl border border-t-4 border-gray-200 bg-white ${c.borde}`}>
                    <header className="flex items-start justify-between gap-2 border-b border-gray-100 p-3">
                      <div>
                        <h2 id={`col-${c.id}`} className="flex items-center gap-1.5 font-semibold text-gray-900">
                          <c.Icono className="h-4 w-4" aria-hidden /> {c.titulo} <span className="text-gray-500">({lista.length})</span>
                        </h2>
                        <p className="text-xs text-gray-500">{c.ayuda} · {fmtClp(total)}</p>
                      </div>
                      {c.id === 'listos' && puede && lista.length > 0 && (
                        <BotonNecesitaSenal className={`${CLASE_PRIMARIO} min-h-[40px] px-3`} onClick={() => void confirmarListos()} disabled={!!ocupado}>
                          {ocupado === 'lote' ? <Spinner size="sm" /> : <CheckCircle2 className="h-4 w-4" aria-hidden />}
                          Confirmar {seleccion.size && lista.some((m) => seleccion.has(m.id)) ? lista.filter((m) => seleccion.has(m.id)).length : 'todos'}
                        </BotonNecesitaSenal>
                      )}
                      {c.id === 'ya_softland' && puede && lista.length > 0 && (
                        <BotonNecesitaSenal className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-sky-700 px-3 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
                                            onClick={() => void marcarYaEnSoftland(lista.map((m) => m.id))} disabled={!!ocupado}>
                          {ocupado === 'softland' ? <Spinner size="sm" /> : <BookCheck className="h-4 w-4" aria-hidden />}
                          Marcar todos
                        </BotonNecesitaSenal>
                      )}
                    </header>
                    <ul className="max-h-[70vh] divide-y divide-gray-100 overflow-auto">
                      {lista.length === 0 && <li className="p-4 text-sm text-gray-500">Nada aquí.</li>}
                      {lista.map((m) => (
                        <li key={m.id} className="space-y-1.5 p-3 text-sm" data-testid="movimiento">
                          <div className="flex items-start gap-2">
                            {c.id === 'listos' && puede && (
                              <input type="checkbox" className="mt-1 h-4 w-4" checked={seleccion.has(m.id)} onChange={() => alternar(m.id)}
                                     aria-label={`Elegir ${m.glosa}`} />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="text-xs text-gray-500">{fechaCorta(m.fecha)}</span>
                                <Monto v={m.monto} />
                              </div>
                              <p className="break-words text-gray-900">{m.glosa || '(sin glosa)'}</p>
                            </div>
                          </div>
                          {m.sugerencia && (
                            <div className={`space-y-1 rounded-md px-2 py-1 text-xs ${m.sugerencia.confianza === 'exacta' ? 'bg-green-50 text-green-900' : m.sugerencia.confianza === 'softland' ? 'bg-sky-50 text-sky-900' : m.sugerencia.confianza === 'pista' ? 'bg-gray-50 text-gray-700' : 'bg-amber-50 text-amber-900'}`}>
                              {(m.sugerencia.confianza === 'softland' || m.sugerencia.regla_usada) && (
                                <p className="flex flex-wrap gap-1">
                                  {m.sugerencia.confianza === 'softland' && (
                                    <span className="rounded bg-sky-700 px-1.5 py-0.5 text-[11px] font-semibold text-white">Ya en Softland</span>
                                  )}
                                  {m.sugerencia.regla_usada && m.sugerencia.confianza !== 'softland' && (
                                    <span className="rounded border border-current px-1.5 py-0.5 text-[11px] font-medium">Regla: {m.sugerencia.regla_usada}</span>
                                  )}
                                </p>
                              )}
                              <p className="flex items-start gap-1.5"><Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {m.sugerencia.razon}</p>
                              {puede && c.id === 'revisar' && (m.sugerencia.alternativas?.length ?? 0) > 0 && (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  <span>Otras:</span>
                                  {m.sugerencia.alternativas!.map((alt, i) => (
                                    <BotonNecesitaSenal key={i} onClick={() => void aceptarSugerencia(m, alt)} disabled={!!ocupado}
                                                        className="inline-flex min-h-[32px] items-center rounded border border-amber-400 bg-white px-2 text-[11px] font-medium hover:bg-amber-100 disabled:opacity-50">
                                      Es la {alt[0]?.folio}{alt[0]?.emision ? ` (${fechaCorta(alt[0].emision)})` : ''}
                                    </BotonNecesitaSenal>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                          {puede && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {c.id === 'ya_softland' && (
                                <BotonNecesitaSenal onClick={() => void marcarYaEnSoftland([m.id])} disabled={!!ocupado}
                                                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md bg-sky-700 px-3 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50">
                                  <BookCheck className="h-3.5 w-3.5" aria-hidden /> Ya contabilizado
                                </BotonNecesitaSenal>
                              )}
                              {c.id === 'revisar' && (
                                <BotonNecesitaSenal onClick={() => void aceptarSugerencia(m)} disabled={!!ocupado}
                                                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md bg-pillado-green-solid px-3 text-xs font-semibold text-white hover:bg-pillado-green-solid-hover disabled:opacity-50">
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Confirmar
                                </BotonNecesitaSenal>
                              )}
                              <button type="button" onClick={() => setConciliando(m)}
                                      className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-gray-300 px-3 text-xs font-medium text-gray-800 hover:bg-gray-50">
                                <Search className="h-3.5 w-3.5" aria-hidden /> {c.id === 'sin_pista' ? (m.abono > 0 ? 'Buscar factura' : 'Asignar') : 'Cambiar'}
                              </button>
                              <button type="button" onClick={() => setIgnorando([m.id])}
                                      className="inline-flex min-h-[36px] items-center gap-1 rounded-md px-2 text-xs text-gray-600 hover:bg-gray-100">
                                <EyeOff className="h-3.5 w-3.5" aria-hidden /> Ignorar
                              </button>
                              {c.id === 'sin_pista' && (
                                <button type="button" onClick={() => setRegla(m)}
                                        className="inline-flex min-h-[36px] items-center gap-1 rounded-md px-2 text-xs text-gray-600 hover:bg-gray-100">
                                  <Wand2 className="h-3.5 w-3.5" aria-hidden /> Crear regla
                                </button>
                              )}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )
              })}
            </div>
          )}
        </>
      )}

      {vista === 'cerrados' && (
        <Card><CardContent className="p-0">
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 p-3">
            <p className="text-sm text-gray-600">Últimos {data.cerrados.length} conciliados o ignorados.</p>
            {puede && <Button variant="ghost" size="sm" onClick={() => void exportarSoftland(true)}><Download className="h-4 w-4" aria-hidden /> Descargar de nuevo todo</Button>}
          </div>
          <ul className="divide-y divide-gray-100">
            {data.cerrados.length === 0 && <li className="p-4 text-sm text-gray-500">Todavía no hay conciliaciones.</li>}
            {data.cerrados.map((m) => (
              <li key={m.id} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2"><span className="text-xs text-gray-500">{fechaCorta(m.fecha)}</span><Monto v={m.monto} /></div>
                  <p className="text-gray-900">{m.glosa}</p>
                  {m.estado === 'ignorado' ? (
                    <p className="text-xs text-gray-600">Ignorado: {m.motivo_ignorado}</p>
                  ) : (
                    <ul className="text-xs text-gray-600">
                      {m.lineas.map((l, i) => (
                        <li key={i}>
                          → {l.destino === 'cxc' ? `Factura ${l.folio} · ${l.nombre}` : l.destino === 'cuenta' ? `Cuenta ${l.cuenta_contable}${l.glosa ? ` · ${l.glosa}` : ''}` : `Proveedor ${l.nombre}`} · {fmtClp(l.monto)}
                          {l.motor === 'softland'
                            ? <span className="ml-1 text-sky-800">· ya estaba en Softland</span>
                            : l.exportado_at && <span className="ml-1 text-green-800">· exportado</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[11px] text-gray-500">{m.conciliado_por ?? ''}{m.conciliado_at ? ` · ${new Date(m.conciliado_at).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}</p>
                </div>
                {puede && (
                  <BotonNecesitaSenal onClick={() => void hacerDeshacer(m.id)} disabled={!!ocupado}
                                      className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-gray-300 px-3 text-xs font-medium text-gray-800 hover:bg-gray-50">
                    <Undo2 className="h-3.5 w-3.5" aria-hidden /> Deshacer
                  </BotonNecesitaSenal>
                )}
              </li>
            ))}
          </ul>
        </CardContent></Card>
      )}

      {vista === 'reglas' && (
        <Card><CardContent className="p-0">
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 p-3">
            <p className="text-sm text-gray-600">Las «aprendidas» nacen solas al confirmar; las del usuario mandan sobre ellas.</p>
            {puede && <Button variant="ghost" size="sm" onClick={() => setRegla('nueva')}><Wand2 className="h-4 w-4" aria-hidden /> Nueva regla</Button>}
          </div>
          <ul className="divide-y divide-gray-100">
            {data.reglas.length === 0 && <li className="p-4 text-sm text-gray-500">Sin reglas todavía.</li>}
            {data.reglas.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                <div className="min-w-0">
                  <p className="text-gray-900">
                    <span className="text-gray-500">{x.tipo_patron === 'rut' ? 'RUT' : x.tipo_patron === 'regex' ? 'Regex' : x.tipo_patron === 'glosa' ? 'Glosa' : 'Contiene'}</span>{' '}
                    «{x.patron}» → {x.destino === 'cuenta' ? `cuenta ${x.cuenta_contable}` : x.nombre_destino}
                  </p>
                  <p className="text-xs text-gray-500">{x.origen === 'aprendida' ? 'Aprendida' : x.nombre ?? 'Del usuario'} · {x.sentido === 'ambos' ? 'abonos y cargos' : x.sentido === 'abono' ? 'abonos' : 'cargos'} · usada {x.veces_usada} {x.veces_usada === 1 ? 'vez' : 'veces'}</p>
                </div>
                {puede && (
                  <BotonNecesitaSenal aria-label={`Desactivar regla ${x.patron}`} onClick={() => void correr(`regla-${x.id}`, () => desactivarRegla(x.id), () => 'Regla desactivada.')}
                                      className="rounded p-2 text-gray-500 hover:bg-gray-100 hover:text-red-700"><Trash2 className="h-4 w-4" aria-hidden /></BotonNecesitaSenal>
                )}
              </li>
            ))}
          </ul>
        </CardContent></Card>
      )}

      {vista === 'cartolas' && (
        <Card><CardContent className="p-0">
          <ul className="divide-y divide-gray-100">
            {data.cartolas.length === 0 && <li className="p-4 text-sm text-gray-500">Aún no se sube ninguna cartola.</li>}
            {data.cartolas.map((c) => (
              <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm">
                <div>
                  <p className="font-medium text-gray-900">{c.numero ? `N° ${c.numero} · ` : ''}{fechaCorta(c.desde)} al {fechaCorta(c.hasta)}</p>
                  <p className="text-xs text-gray-500">{c.archivo_nombre} · {c.n_movimientos} movimientos, {c.n_nuevos} nuevos · {c.subido_por ?? ''} {new Date(c.subido_at).toLocaleDateString('es-CL')}</p>
                </div>
                <span className="tabular-nums text-gray-700">Saldo final {fmtClp(c.saldo_final)}</span>
              </li>
            ))}
          </ul>
        </CardContent></Card>
      )}

      <ModalCartola abierto={!!archivo} nombre={archivo?.nombre ?? ''} leida={archivo?.leida ?? null}
                    cuentaPorDefecto={r.cuenta} enviando={ocupado === 'subir'} onCerrar={() => setArchivo(null)} onEnviar={(c) => void subir(c)} />
      <ModalConciliar mov={conciliando} enviando={ocupado === 'manual'} onCerrar={() => setConciliando(null)}
                      onConfirmar={(l, a) => void confirmarManual(l, a)} />
      <ModalIgnorar abierto={!!ignorando} cantidad={ignorando?.length ?? 0} enviando={ocupado === 'ignorar'}
                    onCerrar={() => setIgnorando(null)} onIgnorar={(mo) => void hacerIgnorar(mo)} />
      <ModalRegla base={regla} enviando={ocupado === 'regla'} onCerrar={() => setRegla(null)} onGuardar={(x) => void hacerRegla(x)} />
    </div>
  )
}
