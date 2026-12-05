'use client'

// [MIG736/737] Vista de las cotizaciones de equipos, común a la página interna
// (/dashboard/comercial/cotizaciones-equipos) y al portal externo
// (/portal-cotizaciones). Quien la usa entrega los datos y `firmar`, que
// devuelve una URL temporal del documento (con la sesión SICOM o la del portal).
import { createContext, useContext, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeftRight, ChevronDown, ChevronRight, Download, Eye, FileSpreadsheet, FileText, Image as ImageIcon, Loader2, Search,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { CATEGORIAS, SIN_CATEGORIA, estaVencida, normalizar } from '@/lib/cotizaciones/clasificar'
import { Comparador } from './comparador'
import { fmtBytes, fmtFecha, fmtMonto, type CotizArchivo, type CotizOferta } from './tipos'
import { avisoGlobal } from '@/contexts/toast-context'

export type Firmar = (a: CotizArchivo, descargar: boolean) => Promise<string>
const FirmarCtx = createContext<Firmar>(async () => { throw new Error('Sin acceso a documentos') })

const ordenCategoria = (c: string | null) => {
  const i = CATEGORIAS.indexOf((c ?? '') as (typeof CATEGORIAS)[number])
  return i < 0 ? 99 : i
}
const MAX_COMPARAR = 6
const alertar = (e: unknown) => { console.error(e); avisoGlobal.error(e instanceof Error ? e.message : String(e)) }

async function descargarZip(lista: CotizArchivo[], firmar: Firmar, carpeta: (a: CotizArchivo) => string, nombreZip: string,
                            onProgreso: (h: number, t: number) => void) {
  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  const usados = new Set<string>()
  let n = 0
  for (const a of lista) {
    onProgreso(++n, lista.length)
    if (!a.storage_path) continue
    const r = await fetch(await firmar(a, false))
    if (!r.ok) continue
    let destino = `${carpeta(a)}/${a.nombre}`
    for (let k = 2; usados.has(destino); k++) destino = `${carpeta(a)}/(${k}) ${a.nombre}`
    usados.add(destino)
    zip.file(destino, await r.blob())
  }
  const blob = await zip.generateAsync({ type: 'blob' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = nombreZip
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export function CotizacionesVista({ ofertas: todas, archivos: lista, cargando, error, firmar }: {
  ofertas: CotizOferta[]; archivos: CotizArchivo[]; cargando?: boolean; error?: string | null; firmar: Firmar
}) {
  const archivos = useMemo(() => new Map(lista.map((a) => [a.id, a])), [lista])
  const [pestana, setPestana] = useState<'precios' | 'archivos'>('precios')
  const [seleccion, setSeleccion] = useState<string[]>([])
  const [comparando, setComparando] = useState(false)
  const [visor, setVisor] = useState<CotizArchivo | null>(null)

  const ofertas = todas.filter((o) => o.fuente === 'manual' || o.vigente_en_resumen)
  const elegidas = seleccion.map((id) => ofertas.find((o) => o.id === id)).filter((o): o is CotizOferta => !!o)
  const alternar = (id: string) => setSeleccion((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_COMPARAR ? s : [...s, id]))

  return (
    <FirmarCtx.Provider value={firmar}>
      <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Kpi etiqueta="Cotizaciones con precio" valor={ofertas.filter((o) => !o.historica && o.valor_unitario != null).length} />
        <Kpi etiqueta="Vigentes" valor={ofertas.filter((o) => !o.historica && o.valor_unitario != null && estaVencida(o.valida_hasta) !== true).length} />
        <Kpi etiqueta="Proveedores" valor={new Set(ofertas.map((o) => normalizar(o.proveedor).split(' (')[0])).size} />
        <Kpi etiqueta="Documentos" valor={lista.length} />
      </div>

      <div role="tablist" aria-label="Vistas" className="flex gap-1 border-b border-gray-200">
        {([['precios', 'Comparativo de precios'], ['archivos', 'Archivos']] as const).map(([k, t]) => (
          <button key={k} role="tab" type="button" aria-selected={pestana === k} onClick={() => { setPestana(k); setComparando(false) }}
                  className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${pestana === k ? 'border-purple-600 text-purple-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
            {t}
          </button>
        ))}
      </div>

      {cargando && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Cargando…</p>}
      {error && <p className="rounded bg-red-50 p-3 text-sm text-red-700">No se pudo leer: {error}</p>}

      {pestana === 'precios' && !comparando && (
        <TablaPrecios ofertas={ofertas} archivos={archivos} seleccion={seleccion} onAlternar={alternar}
                      onComparar={() => setComparando(true)} onLimpiar={() => setSeleccion([])} onVerArchivo={setVisor} />
      )}
      {pestana === 'precios' && comparando && (
        <Comparador ofertas={elegidas} archivos={archivos} onVerArchivo={setVisor}
                    onQuitar={(id) => { const s = seleccion.filter((x) => x !== id); setSeleccion(s); if (s.length < 2) setComparando(false) }}
                    onCerrar={() => setComparando(false)} />
      )}
      {pestana === 'archivos' && <Biblioteca archivos={lista} onVerArchivo={setVisor} />}

        <Visor archivo={visor} onClose={() => setVisor(null)} />
      </div>
    </FirmarCtx.Provider>
  )
}

function Kpi({ etiqueta, valor }: { etiqueta: string; valor: number }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
      <p className="text-xs text-gray-500">{etiqueta}</p>
      <p className="text-2xl font-bold text-gray-900">{valor}</p>
    </div>
  )
}

// ── Comparativo de precios ───────────────────────────────────────────────

function TablaPrecios({ ofertas, archivos, seleccion, onAlternar, onComparar, onLimpiar, onVerArchivo }: {
  ofertas: CotizOferta[]; archivos: Map<string, CotizArchivo>; seleccion: string[]
  onAlternar: (id: string) => void; onComparar: () => void; onLimpiar: () => void; onVerArchivo: (a: CotizArchivo) => void
}) {
  const [categoria, setCategoria] = useState('')
  const [buscar, setBuscar] = useState('')
  const [historicas, setHistoricas] = useState(false)
  const [soloVigentes, setSoloVigentes] = useState(false)

  const filtradas = ofertas.filter((o) => {
    if (!historicas && o.historica) return false
    if (categoria && o.categoria !== categoria) return false
    if (soloVigentes && estaVencida(o.valida_hasta) === true) return false
    if (buscar) {
      const q = normalizar(buscar)
      const t = normalizar([o.proveedor, o.marca_modelo, o.configuracion, o.numero, o.observaciones].filter(Boolean).join(' '))
      if (!q.split(' ').every((p) => t.includes(p))) return false
    }
    return true
  })
  const grupos = new Map<string, CotizOferta[]>()
  for (const o of filtradas) grupos.set(o.categoria, [...(grupos.get(o.categoria) ?? []), o])
  const categorias = Array.from(new Set(ofertas.map((o) => o.categoria))).sort((a, b) => ordenCategoria(a) - ordenCategoria(b))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-gray-600">Tipo
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className="mt-0.5 block rounded-md border border-gray-300 px-2 py-1.5 text-sm">
            <option value="">Todos</option>
            {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600">Buscar
          <span className="relative mt-0.5 block">
            <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-gray-400" aria-hidden="true" />
            <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Proveedor, modelo, N°…"
                   className="w-56 rounded-md border border-gray-300 py-1.5 pl-8 pr-2 text-sm" />
          </span>
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" className="h-4 w-4" checked={soloVigentes} onChange={(e) => setSoloVigentes(e.target.checked)} /> Ocultar vencidas</label>
        <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" className="h-4 w-4" checked={historicas} onChange={(e) => setHistoricas(e.target.checked)} /> Incluir históricas 2021-2023</label>
      </div>

      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-sm">
        <ArrowLeftRight className="h-4 w-4 text-purple-700" aria-hidden="true" />
        {seleccion.length === 0
          ? <span className="text-purple-900">Marque 2 a {MAX_COMPARAR} cotizaciones para compararlas lado a lado (precio y ficha técnica).</span>
          : <span className="text-purple-900"><b>{seleccion.length}</b> elegida{seleccion.length === 1 ? '' : 's'}{seleccion.length >= MAX_COMPARAR ? ` (máximo ${MAX_COMPARAR})` : ''}.</span>}
        <div className="ml-auto flex gap-2">
          {seleccion.length > 0 && <Button variant="outline" size="sm" onClick={onLimpiar}>Limpiar</Button>}
          <Button size="sm" disabled={seleccion.length < 2} onClick={onComparar} className="bg-purple-600 hover:bg-purple-700">Comparar</Button>
        </div>
      </div>

      {filtradas.length === 0 && <p className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">No hay cotizaciones con esos filtros.</p>}

      {Array.from(grupos.entries()).sort(([a], [b]) => ordenCategoria(a) - ordenCategoria(b)).map(([cat, lista]) => (
        <section key={cat} className="overflow-hidden rounded-lg border border-gray-200 bg-white">
          <h2 className="bg-gray-50 px-3 py-2 text-sm font-bold text-gray-800">{cat} <span className="font-normal text-gray-500">· {lista.length}</span></h2>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-gray-500">
                  <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">Comparar</span></th>
                  <th scope="col" className="px-3 py-2">Proveedor · modelo</th>
                  <th scope="col" className="px-3 py-2">N° · fecha</th>
                  <th scope="col" className="px-3 py-2">Válida hasta</th>
                  <th scope="col" className="px-3 py-2 text-right">Valor neto unitario</th>
                  <th scope="col" className="px-3 py-2 text-right">Cant.</th>
                  <th scope="col" className="px-3 py-2">Plazo</th>
                  <th scope="col" className="px-3 py-2">Documento</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((o) => {
                  const vencida = estaVencida(o.valida_hasta)
                  const archivo = o.archivo_id ? archivos.get(o.archivo_id) : undefined
                  const elegida = seleccion.includes(o.id)
                  return (
                    <tr key={o.id} className={`border-t border-gray-100 align-top ${elegida ? 'bg-purple-50/60' : ''}`}>
                      <td className="px-3 py-2">
                        <input type="checkbox" className="h-4 w-4" checked={elegida} onChange={() => onAlternar(o.id)}
                               aria-label={`Comparar ${o.marca_modelo} de ${o.proveedor}`} />
                      </td>
                      <td className="px-3 py-2">
                        <p className="font-semibold text-gray-900">{o.marca_modelo}</p>
                        <p className="text-xs text-gray-500">{o.proveedor}{o.configuracion ? ` · ${o.configuracion}` : ''}</p>
                        {o.observaciones && <p className="mt-0.5 max-w-xl text-xs text-gray-500">{o.observaciones}</p>}
                        {Object.keys(o.ficha ?? {}).length > 0 && <span className="mt-1 inline-block rounded bg-sky-50 px-1.5 text-[11px] font-medium text-sky-800">Ficha técnica: {Object.keys(o.ficha).length} datos</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-gray-700">{o.numero ?? '—'}<br /><span className="text-xs text-gray-500">{fmtFecha(o.fecha, o.fecha_texto)}</span></td>
                      <td className={`px-3 py-2 text-xs ${vencida ? 'text-red-700' : 'text-gray-700'}`}>{o.valida_hasta ?? '—'}{vencida ? <><br /><b>Vencida: pedir actualización</b></> : null}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-gray-900">{fmtMonto(o.valor_unitario, o.moneda)}</td>
                      <td className="px-3 py-2 text-right text-gray-700">{o.cantidad ?? '—'}</td>
                      <td className="px-3 py-2 text-xs text-gray-700">{o.plazo_entrega ?? '—'}</td>
                      <td className="px-3 py-2">
                        {archivo
                          ? <Button variant="outline" size="sm" onClick={() => onVerArchivo(archivo)}><Eye className="mr-1 h-4 w-4" aria-hidden="true" /> Ver</Button>
                          : <span className="text-xs text-gray-400">{o.archivo_nombre ? 'Sin subir' : '—'}</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  )
}

// ── Biblioteca de archivos ───────────────────────────────────────────────

function iconoArchivo(a: CotizArchivo) {
  if (a.extension === 'pdf') return <FileText className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
  if (['xlsx', 'xls'].includes(a.extension ?? '')) return <FileSpreadsheet className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
  if (['jpg', 'jpeg', 'png', 'webp'].includes(a.extension ?? '')) return <ImageIcon className="h-5 w-5 shrink-0 text-sky-600" aria-hidden="true" />
  return <FileText className="h-5 w-5 shrink-0 text-gray-500" aria-hidden="true" />
}

function Biblioteca({ archivos, onVerArchivo }: { archivos: CotizArchivo[]; onVerArchivo: (a: CotizArchivo) => void }) {
  const [vista, setVista] = useState<'tipo' | 'proveedor'>('tipo')
  const [buscar, setBuscar] = useState('')
  const [abiertos, setAbiertos] = useState<Record<string, boolean>>({})
  const [elegidos, setElegidos] = useState<string[]>([])
  const [zip, setZip] = useState<string | null>(null)

  const clave = (a: CotizArchivo) => (vista === 'tipo' ? a.categoria ?? SIN_CATEGORIA : a.proveedor ?? 'Sin proveedor')
  const filtrados = archivos.filter((a) => {
    if (!buscar) return true
    const t = normalizar([a.nombre, a.proveedor, a.modelo, a.marca, a.tipo_documento].filter(Boolean).join(' '))
    return normalizar(buscar).split(' ').every((p) => t.includes(p))
  })
  const grupos = new Map<string, CotizArchivo[]>()
  for (const a of filtrados) grupos.set(clave(a), [...(grupos.get(clave(a)) ?? []), a])
  const ordenGrupos = Array.from(grupos.keys()).sort((a, b) => (vista === 'tipo' ? ordenCategoria(a) - ordenCategoria(b) : a.localeCompare(b, 'es')))

  const firmar = useContext(FirmarCtx)
  async function bajar(lista: CotizArchivo[], nombre: string) {
    setZip('Preparando…')
    try {
      await descargarZip(lista, firmar, clave, nombre, (h, t) => setZip(`Descargando ${h} de ${t}…`))
    } catch (e) { alertar(e) } finally { setZip(null) }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="inline-flex rounded-md border border-gray-300 p-0.5" role="group" aria-label="Ordenar por">
          {([['tipo', 'Por tipo de equipo'], ['proveedor', 'Por proveedor']] as const).map(([k, t]) => (
            <button key={k} type="button" aria-pressed={vista === k} onClick={() => setVista(k)}
                    className={`rounded px-3 py-1.5 text-sm font-medium ${vista === k ? 'bg-purple-600 text-white' : 'text-gray-700 hover:bg-gray-100'}`}>{t}</button>
          ))}
        </div>
        <label className="text-xs text-gray-600">Buscar
          <span className="relative mt-0.5 block">
            <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-gray-400" aria-hidden="true" />
            <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre, modelo, proveedor…"
                   className="w-64 rounded-md border border-gray-300 py-1.5 pl-8 pr-2 text-sm" />
          </span>
        </label>
        <div className="ml-auto flex flex-wrap gap-2">
          {elegidos.length > 0 && <Button variant="outline" size="sm" onClick={() => setElegidos([])}>Limpiar ({elegidos.length})</Button>}
          <Button size="sm" variant="outline" disabled={!!zip || elegidos.length === 0}
                  onClick={() => void bajar(archivos.filter((a) => elegidos.includes(a.id)), 'Cotizaciones_seleccion.zip')}>
            <Download className="mr-1 h-4 w-4" aria-hidden="true" /> Descargar marcados (ZIP)
          </Button>
          <Button size="sm" variant="outline" disabled={!!zip || filtrados.length === 0}
                  onClick={() => void bajar(filtrados, 'Cotizaciones_camiones_y_estanques.zip')}>
            <Download className="mr-1 h-4 w-4" aria-hidden="true" /> Descargar todo (ZIP)
          </Button>
        </div>
      </div>
      {zip && <p className="flex items-center gap-2 text-sm text-purple-800"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {zip}</p>}

      {ordenGrupos.map((g) => {
        const lista = grupos.get(g) ?? []
        const abierto = abiertos[g] ?? !!buscar
        return (
          <section key={g} className="rounded-lg border border-gray-200 bg-white">
            <div className="flex items-center gap-2 px-3 py-2">
              <button type="button" aria-expanded={abierto} onClick={() => setAbiertos((s) => ({ ...s, [g]: !abierto }))}
                      className="flex min-h-10 flex-1 items-center gap-2 text-left text-sm font-bold text-gray-800">
                {abierto ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
                {g} <span className="font-normal text-gray-500">· {lista.length} documento{lista.length === 1 ? '' : 's'}</span>
              </button>
              <Button variant="outline" size="sm" disabled={!!zip} onClick={() => void bajar(lista, `${g.replace(/[^\w\s.-]/g, '').trim()}.zip`)}>
                <Download className="mr-1 h-4 w-4" aria-hidden="true" /> ZIP
              </Button>
            </div>
            {abierto && (
              <ul className="divide-y divide-gray-100 border-t border-gray-100">
                {lista.sort((a, b) => (b.fecha ?? '').localeCompare(a.fecha ?? '') || a.nombre.localeCompare(b.nombre)).map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <input type="checkbox" className="h-4 w-4" checked={elegidos.includes(a.id)} aria-label={`Marcar ${a.nombre}`}
                           onChange={() => setElegidos((s) => (s.includes(a.id) ? s.filter((x) => x !== a.id) : [...s, a.id]))} />
                    {iconoArchivo(a)}
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium text-gray-900">{a.nombre}</p>
                      <p className="text-xs text-gray-500">
                        <span className="mr-1 rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-700">{a.tipo_documento ?? 'Documento'}</span>
                        {vista === 'tipo' ? a.proveedor : a.categoria ?? SIN_CATEGORIA}{a.fecha ? ` · ${fmtFecha(a.fecha)}` : ''} · {fmtBytes(a.bytes)}
                        {a.historica && ' · histórica'}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => onVerArchivo(a)} disabled={!a.storage_path}><Eye className="mr-1 h-4 w-4" aria-hidden="true" /> Ver</Button>
                      <BotonDescargar archivo={a} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
      {archivos.length === 0 && <p className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">Todavía no hay documentos cargados.</p>}
    </div>
  )
}

function BotonDescargar({ archivo }: { archivo: CotizArchivo }) {
  const firmar = useContext(FirmarCtx)
  const [cargando, setCargando] = useState(false)
  return (
    <Button variant="outline" size="sm" disabled={!archivo.storage_path || cargando} aria-label={`Descargar ${archivo.nombre}`}
            onClick={async () => {
              if (!archivo.storage_path) return
              setCargando(true)
              try { window.location.href = await firmar(archivo, true) } catch (e) { alertar(e) } finally { setCargando(false) }
            }}>
      {cargando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
    </Button>
  )
}

// ── Visor ────────────────────────────────────────────────────────────────

function Visor({ archivo, onClose }: { archivo: CotizArchivo | null; onClose: () => void }) {
  const firmar = useContext(FirmarCtx)
  const urlQ = useQuery({
    queryKey: ['cotiz-url', archivo?.id],
    enabled: !!archivo?.storage_path,
    staleTime: 4 * 60_000,
    retry: false,
    queryFn: () => firmar(archivo!, false),
  })
  const ext = archivo?.extension ?? ''
  const esImagen = ['jpg', 'jpeg', 'png', 'webp'].includes(ext)
  return (
    <Modal open={!!archivo} onClose={onClose} title={archivo?.nombre} className="max-w-5xl">
      {archivo && (
        <div className="space-y-3">
          <p className="text-xs text-gray-500">{archivo.tipo_documento} · {archivo.proveedor} · {archivo.categoria ?? SIN_CATEGORIA}{archivo.fecha ? ` · ${fmtFecha(archivo.fecha)}` : ''}</p>
          {urlQ.isLoading && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Abriendo…</p>}
          {urlQ.error && <p className="text-sm text-red-700">No se pudo abrir: {(urlQ.error as Error).message}</p>}
          {urlQ.data && ext === 'pdf' && <iframe title={archivo.nombre} src={urlQ.data} className="h-[70vh] w-full rounded border border-gray-200" />}
          {urlQ.data && esImagen && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={urlQ.data} alt={archivo.nombre} className="mx-auto max-h-[70vh] rounded border border-gray-200" />
          )}
          {urlQ.data && ext !== 'pdf' && !esImagen && <p className="text-sm text-gray-600">Este tipo de archivo no se puede mostrar aquí: descárguelo para abrirlo.</p>}
          <div className="flex justify-end gap-2">
            {urlQ.data && <a href={urlQ.data} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">Abrir en otra pestaña</a>}
            <BotonDescargar archivo={archivo} />
          </div>
        </div>
      )}
    </Modal>
  )
}

