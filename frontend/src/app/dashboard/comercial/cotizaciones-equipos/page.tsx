'use client'

// [MIG736] Cotizaciones de camiones, estanques y equipamiento: comparativo de
// precios, comparador lado a lado (comercial + ficha técnica) y biblioteca de
// archivos para armar licitaciones. Permiso = módulo «comercial».
import { useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeftRight, ChevronDown, ChevronRight, Download, Eye, FileSpreadsheet, FileText, FolderUp, Image as ImageIcon,
  Loader2, Search, Truck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { usePermissions } from '@/hooks/use-permissions'
import { supabase } from '@/lib/supabase'
import { CATEGORIAS, SIN_CATEGORIA, estaVencida, normalizar } from '@/lib/cotizaciones/clasificar'
import { cargarCarpeta, descargarZip, urlFirmada, type Progreso, type ResultadoCarga } from '@/lib/cotizaciones/cargar'
import { Comparador } from '@/components/cotizaciones/comparador'
import { fmtBytes, fmtFecha, fmtMonto, type CotizArchivo, type CotizOferta } from '@/components/cotizaciones/tipos'

const ordenCategoria = (c: string | null) => {
  const i = CATEGORIAS.indexOf((c ?? '') as (typeof CATEGORIAS)[number])
  return i < 0 ? 99 : i
}
const MAX_COMPARAR = 6

export default function CotizacionesEquiposPage() {
  useRequireAuth()
  const { canView, canCreate } = usePermissions()
  const puedeVer = canView('comercial')
  const puedeCargar = canCreate('comercial')
  const qc = useQueryClient()

  const ofertasQ = useQuery({
    queryKey: ['cotiz-ofertas'],
    enabled: puedeVer,
    queryFn: async () => {
      const { data, error } = await supabase.from('cotiz_ofertas').select('*').order('orden', { ascending: true, nullsFirst: false })
      if (error) throw error
      return (data ?? []) as CotizOferta[]
    },
  })
  const archivosQ = useQuery({
    queryKey: ['cotiz-archivos'],
    enabled: puedeVer,
    queryFn: async () => {
      const filas: CotizArchivo[] = []
      for (let desde = 0; ; desde += 1000) {
        const { data, error } = await supabase.from('cotiz_archivos').select('*').order('nombre').range(desde, desde + 999)
        if (error) throw error
        filas.push(...((data ?? []) as CotizArchivo[]))
        if (!data || data.length < 1000) break
      }
      return filas
    },
  })
  const archivos = useMemo(() => new Map((archivosQ.data ?? []).map((a) => [a.id, a])), [archivosQ.data])

  const [pestana, setPestana] = useState<'precios' | 'archivos'>('precios')
  const [seleccion, setSeleccion] = useState<string[]>([])
  const [comparando, setComparando] = useState(false)
  const [visor, setVisor] = useState<CotizArchivo | null>(null)
  const [cargaAbierta, setCargaAbierta] = useState(false)

  if (!puedeVer) {
    return (
      <div className="p-6">
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Su cuenta no tiene acceso a las cotizaciones de equipos. Pídalo a quien administra SICOM (permiso «Comercial»).
        </p>
      </div>
    )
  }

  const ofertas = (ofertasQ.data ?? []).filter((o) => o.fuente === 'manual' || o.vigente_en_resumen)
  const elegidas = seleccion.map((id) => ofertas.find((o) => o.id === id)).filter((o): o is CotizOferta => !!o)
  const alternar = (id: string) => setSeleccion((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_COMPARAR ? s : [...s, id]))
  const ultima = (archivosQ.data ?? []).reduce((m, a) => (a.created_at > m ? a.created_at : m), '')

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
            <Truck className="h-7 w-7 text-purple-600" aria-hidden="true" /> Cotizaciones de camiones y estanques
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Para armar licitaciones: precios netos (sin IVA), comparación técnica y documentos de cada proveedor.
            {ultima && <> Última carga: {fmtFecha(ultima.slice(0, 10))}.</>}
          </p>
        </div>
        {puedeCargar && (
          <Button size="sm" onClick={() => setCargaAbierta(true)} className="bg-purple-600 hover:bg-purple-700">
            <FolderUp className="mr-1 h-4 w-4" aria-hidden="true" /> Cargar carpeta
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Kpi etiqueta="Cotizaciones con precio" valor={ofertas.filter((o) => !o.historica && o.valor_unitario != null).length} />
        <Kpi etiqueta="Vigentes" valor={ofertas.filter((o) => !o.historica && o.valor_unitario != null && estaVencida(o.valida_hasta) !== true).length} />
        <Kpi etiqueta="Proveedores" valor={new Set(ofertas.map((o) => normalizar(o.proveedor).split(' (')[0])).size} />
        <Kpi etiqueta="Documentos" valor={archivosQ.data?.length ?? 0} />
      </div>

      <div role="tablist" aria-label="Vistas" className="flex gap-1 border-b border-gray-200">
        {([['precios', 'Comparativo de precios'], ['archivos', 'Archivos']] as const).map(([k, t]) => (
          <button key={k} role="tab" type="button" aria-selected={pestana === k} onClick={() => { setPestana(k); setComparando(false) }}
                  className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${pestana === k ? 'border-purple-600 text-purple-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
            {t}
          </button>
        ))}
      </div>

      {(ofertasQ.isLoading || archivosQ.isLoading) && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Cargando…</p>}
      {(ofertasQ.error || archivosQ.error) && <p className="rounded bg-red-50 p-3 text-sm text-red-700">No se pudo leer: {String((ofertasQ.error ?? archivosQ.error as Error)?.message)}</p>}

      {pestana === 'precios' && !comparando && (
        <TablaPrecios ofertas={ofertas} archivos={archivos} seleccion={seleccion} onAlternar={alternar}
                      onComparar={() => setComparando(true)} onLimpiar={() => setSeleccion([])} onVerArchivo={setVisor} />
      )}
      {pestana === 'precios' && comparando && (
        <Comparador ofertas={elegidas} archivos={archivos} onVerArchivo={setVisor}
                    onQuitar={(id) => { const s = seleccion.filter((x) => x !== id); setSeleccion(s); if (s.length < 2) setComparando(false) }}
                    onCerrar={() => setComparando(false)} />
      )}
      {pestana === 'archivos' && <Biblioteca archivos={archivosQ.data ?? []} onVerArchivo={setVisor} />}

      <Visor archivo={visor} onClose={() => setVisor(null)} />
      {puedeCargar && (
        <CargaCarpeta open={cargaAbierta} onClose={() => setCargaAbierta(false)}
                      onListo={() => { void qc.invalidateQueries({ queryKey: ['cotiz-ofertas'] }); void qc.invalidateQueries({ queryKey: ['cotiz-archivos'] }) }} />
      )}
    </div>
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

  async function bajar(lista: CotizArchivo[], nombre: string) {
    setZip('Preparando…')
    try {
      await descargarZip(lista.map((a) => ({ storage_path: a.storage_path, nombre: a.nombre, carpeta: clave(a) })), nombre,
        (h, t) => setZip(`Descargando ${h} de ${t}…`))
    } finally { setZip(null) }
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
  const [cargando, setCargando] = useState(false)
  return (
    <Button variant="outline" size="sm" disabled={!archivo.storage_path || cargando} aria-label={`Descargar ${archivo.nombre}`}
            onClick={async () => {
              if (!archivo.storage_path) return
              setCargando(true)
              try { window.location.href = await urlFirmada(archivo.storage_path, archivo.nombre) } finally { setCargando(false) }
            }}>
      {cargando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
    </Button>
  )
}

// ── Visor ────────────────────────────────────────────────────────────────

function Visor({ archivo, onClose }: { archivo: CotizArchivo | null; onClose: () => void }) {
  const urlQ = useQuery({
    queryKey: ['cotiz-url', archivo?.storage_path],
    enabled: !!archivo?.storage_path,
    staleTime: 5 * 60_000,
    queryFn: () => urlFirmada(archivo!.storage_path!),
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

// ── Carga de la carpeta ──────────────────────────────────────────────────

function CargaCarpeta({ open, onClose, onListo }: { open: boolean; onClose: () => void; onListo: () => void }) {
  const carpetaRef = useRef<HTMLInputElement>(null)
  const archivosRef = useRef<HTMLInputElement>(null)
  const [progreso, setProgreso] = useState<Progreso | null>(null)
  const [resultado, setResultado] = useState<ResultadoCarga | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function procesar(lista: FileList | null) {
    if (!lista?.length) return
    setResultado(null); setError(null)
    try {
      const r = await cargarCarpeta(Array.from(lista), setProgreso)
      setResultado(r)
      onListo()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setProgreso(null)
      if (carpetaRef.current) carpetaRef.current.value = ''
      if (archivosRef.current) archivosRef.current.value = ''
    }
  }

  return (
    <Modal open={open} onClose={() => { if (!progreso) onClose() }} title="Cargar cotizaciones" className="max-w-xl">
      <div className="space-y-3 text-sm text-gray-700">
        <p>Elija la carpeta <b>COTIZACIONES CAMIONES Y ESTANQUES</b> completa. Se toma el tipo de equipo y el proveedor desde las carpetas «POR TIPO DE CAMION» y «POR PROVEEDOR», los archivos repetidos se suben una sola vez y, si viene el Excel «Resumen…», se actualiza la tabla de precios.</p>
        <p className="text-xs text-gray-500">Puede repetir la carga cuando agregue cotizaciones: solo se sube lo nuevo. Se aceptan PDF, Excel, Word e imágenes.</p>
        {/* webkitdirectory no está en los tipos de React */}
        <input ref={carpetaRef} type="file" multiple className="hidden" onChange={(e) => void procesar(e.target.files)}
               {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} />
        <input ref={archivosRef} type="file" multiple className="hidden" onChange={(e) => void procesar(e.target.files)} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={!!progreso} onClick={() => carpetaRef.current?.click()} className="bg-purple-600 hover:bg-purple-700">
            <FolderUp className="mr-1 h-4 w-4" aria-hidden="true" /> Elegir carpeta
          </Button>
          <Button variant="outline" disabled={!!progreso} onClick={() => archivosRef.current?.click()}>Elegir archivos sueltos</Button>
        </div>
        {progreso && (
          <div>
            <p className="flex items-center gap-2 text-purple-800"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {progreso.etapa}{progreso.total > 1 ? ` (${progreso.hechos} de ${progreso.total})` : '…'}</p>
            <div className="mt-1 h-2 rounded bg-gray-100"><div className="h-2 rounded bg-purple-600" style={{ width: `${progreso.total ? (progreso.hechos / progreso.total) * 100 : 0}%` }} /></div>
            <p className="mt-1 text-xs text-gray-500">No cierre esta ventana hasta que termine.</p>
          </div>
        )}
        {error && <p className="rounded bg-red-50 p-2 text-red-700">No se pudo cargar: {error}</p>}
        {resultado && (
          <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
            <p><b>{resultado.archivos}</b> documentos distintos: <b>{resultado.nuevos}</b> nuevos, {resultado.yaEstaban} ya estaban.</p>
            {resultado.resumen && <p>Excel resumen: {resultado.resumen.filas} cotizaciones con precio ({resultado.resumen.con_archivo} enlazadas a su documento).</p>}
            {resultado.omitidos.length > 0 && <p className="text-xs">Omitidos por tipo de archivo: {resultado.omitidos.length} ({resultado.omitidos.slice(0, 3).map((r) => r.split('/').pop()).join(', ')}{resultado.omitidos.length > 3 ? '…' : ''}).</p>}
            {resultado.errores.length > 0 && (
              <details className="mt-1 text-red-800"><summary>{resultado.errores.length} con error</summary>
                <ul className="list-disc pl-5 text-xs">{resultado.errores.map((e) => <li key={e}>{e}</li>)}</ul>
              </details>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
