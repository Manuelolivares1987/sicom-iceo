'use client'

// Informes ENEX — buscador de los PDF generados por las ejecuciones de
// mantención y calibración (formato del mandante). Se filtra por mes, día
// específico, faena y tipo de servicio; cada fila lleva al PDF guardado.

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft, ChevronLeft, ChevronRight, FileText, Printer, CheckCircle2, Clock,
  FileSpreadsheet, X, RefreshCw, Send, MessageSquarePlus, Pencil, Download, FilePlus2, CalendarCheck,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/contexts/toast-context'
import { useRequireAuth } from '@/hooks/use-require-auth'
import {
  getFaenas, getInformesMes, getRequerimientosCount, MESES, crearLinkFirma, crearLinkFirmaDia,
  type EnexPanelRow, type TipoServicio, labelServicio
} from '@/lib/services/enex'
// [22-11-2026] Carga diferida: este módulo (PDF/Excel/Word) pesa cientos de kB y
// solo se usa al apretar el botón; antes se bajaba al abrir la pantalla.
const cargarPdfInformeEnex = () => import('@/components/enex/pdf-informe-enex')
import { RequerimientosModal } from '@/components/enex/requerimientos-modal'
import { BotonesEnvio } from '@/components/enex/botones-envio'
import { PdfFirmadosAuto } from '@/components/enex/pdf-firmados-auto'
import { mensajeLinkPanel, asuntoLinkPanel } from '@/lib/enex-enviar-firma'
import { descargarInformesZip } from '@/lib/enex/descargar-informes-zip'

const hoy = () => { const d = new Date(); return { anio: d.getFullYear(), mes: d.getMonth() + 1 } }

function fmtFecha(iso?: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}-${m}-${y}`
}

export default function EnexInformesPage() {
  useRequireAuth()
  const toast = useToast()
  const [{ anio, mes }, setPeriodo] = useState(hoy())
  const [faenaSel, setFaenaSel] = useState<string>('')
  const [tipoSel, setTipoSel] = useState<'' | TipoServicio>('')
  const [dia, setDia] = useState<string>('')          // yyyy-mm-dd opcional
  const [buscar, setBuscar] = useState('')
  const [generando, setGenerando] = useState<string | null>(null)
  // Un informe con decenas de fotos tarda: sin avance visible, el que aprieta
  // el botón cree que la app se colgó y lo vuelve a apretar.
  const [avance, setAvance] = useState<string>('')
  // tecnico / mandante en null = ese día ya no queda nada pendiente de esa firma.
  const [linkFirma, setLinkFirma] = useState<
    { instalacion: string; tecnico: string | null; mandante: string | null; dia?: boolean } | null>(null)
  // [MIG740] Día en proceso (links o PDF del día), clave fecha|faena.
  const [diaOcupado, setDiaOcupado] = useState<string | null>(null)
  const [diaAvance, setDiaAvance] = useState('')
  // [MIG287] Comentarios y requerimientos del servicio abierto en el modal.
  const [reqDe, setReqDe] = useState<EnexPanelRow | null>(null)
  // Descarga masiva del mes y generación en lote de los que no tienen PDF.
  const [zipAvance, setZipAvance] = useState<string | null>(null)
  const [loteAvance, setLoteAvance] = useState<string | null>(null)

  const { data: faenas = [] } = useQuery({ queryKey: ['enex-faenas'], queryFn: getFaenas, staleTime: 5 * 60_000 })
  const { data: informes = [], isLoading, refetch } = useQuery({
    queryKey: ['enex-informes', anio, mes, faenaSel],
    queryFn: () => getInformesMes(anio, mes, faenaSel || undefined),
    staleTime: 15_000,
  })

  // Cuántos requerimientos lleva cada informe: se ve en la lista, sin abrir nada.
  const ejecIds = useMemo(
    () => informes.map((r) => r.ejecucion_id).filter(Boolean) as string[], [informes])
  const { data: reqCount = {}, refetch: refetchReq } = useQuery({
    queryKey: ['enex-informes-req', ejecIds],
    queryFn: () => getRequerimientosCount(ejecIds),
    enabled: ejecIds.length > 0,
    staleTime: 15_000,
  })

  function cambiarMes(delta: number) {
    let m = mes + delta, a = anio
    if (m < 1) { m = 12; a-- } else if (m > 12) { m = 1; a++ }
    setPeriodo({ anio: a, mes: m })
    setDia('')
  }

  const filtrados = useMemo(() => {
    const q = buscar.trim().toLowerCase()
    return informes
      .filter((r) => !tipoSel || r.tipo_servicio === tipoSel)
      .filter((r) => !dia || (r.fecha_ejecucion ?? '').slice(0, 10) === dia)
      .filter((r) => !q || r.instalacion.toLowerCase().includes(q) ||
        (r.ot_numero ?? '').toLowerCase().includes(q) || (r.numero_servicio ?? '').toLowerCase().includes(q) || (r.ejecutor ?? '').toLowerCase().includes(q))
  }, [informes, tipoSel, dia, buscar])

  const conPdf = filtrados.filter((r) => r.informe_pdf_url).length
  // [MIG790] Emergencias pedidas por ESM: van fuera del KPI y se cobran aparte.
  const otEmergencia = filtrados.filter((r) => r.tipo_servicio === 'ot_emergencia').length

  // [MIG740] Días con 2 o más servicios en una faena: se firman con un solo link.
  const dias = useMemo(() => {
    const m = new Map<string, EnexPanelRow[]>()
    for (const r of filtrados) {
      if (!r.ejecucion_id || !r.fecha_ejecucion) continue
      const k = `${r.fecha_ejecucion.slice(0, 10)}|${r.faena_id}`
      m.set(k, [...(m.get(k) ?? []), r])
    }
    return Array.from(m.entries())
      .filter(([, rs]) => rs.length >= 2)
      .map(([k, rs]) => ({ k, fecha: k.split('|')[0], faenaId: rs[0].faena_id, faena: rs[0].faena, rs,
        sinEsm: rs.filter((r) => !r.cumplida).length, sinTec: rs.filter((r) => !r.firma_tecnico_lista).length }))
      .sort((a, b) => b.fecha.localeCompare(a.fecha))
  }, [filtrados])

  /** Un link por firmante para todos los servicios del día (MIG740). */
  async function linksDelDia(g: (typeof dias)[number]) {
    setDiaOcupado(g.k)
    try {
      const [tec, man] = await Promise.all([
        g.sinTec ? crearLinkFirmaDia(g.faenaId, g.fecha, 'tecnico') : Promise.resolve(null),
        g.sinEsm ? crearLinkFirmaDia(g.faenaId, g.fecha, 'mandante') : Promise.resolve(null),
      ])
      setLinkFirma({ instalacion: `Día ${fmtFecha(g.fecha)} · ${g.faena} (${g.rs.length} servicios)`,
        tecnico: tec?.url ?? null, mandante: man?.url ?? null, dia: true })
      toast.success('Links del día generados: una firma sirve para todos los servicios')
    } catch (e) { toast.error((e as Error).message) } finally { setDiaOcupado(null) }
  }

  async function pdfDelDia(g: (typeof dias)[number]) {
    const w = window.open('', '_blank')
    try { if (w) w.document.body.innerHTML = '<p style="font:16px system-ui;padding:24px;color:#374151">Armando el informe del día…</p>' } catch { /* no-op */ }
    setDiaOcupado(g.k); setDiaAvance('')
    try {
      const url = await (await import('@/lib/enex/pdf-del-dia')).generarPdfDelDia(g.rs, setDiaAvance)
      if (w && !w.closed) w.location.href = url
      toast.success('Informe del día listo')
      refetch()
    } catch (e) { w?.close(); toast.error((e as Error).message) } finally { setDiaOcupado(null); setDiaAvance('') }
  }
  const conReq = filtrados.filter((r) => (reqCount[r.ejecucion_id ?? ''] ?? 0) > 0).length

  /** Todos los PDF de la lista filtrada en un ZIP (carpeta por faena + índice). */
  async function descargarZip() {
    if (zipAvance !== null) return
    const faena = faenaSel ? faenas.find((f) => f.id === faenaSel)?.nombre : ''
    const nombre = ['Informes ENEX', `${anio}-${String(mes).padStart(2, '0')}`, faena,
      tipoSel ? labelServicio(tipoSel) : '',
      dia ? fmtFecha(dia) : ''].filter(Boolean).join(' ')
    setZipAvance('Preparando…')
    try {
      const res = await descargarInformesZip(filtrados, nombre, (h, t) => setZipAvance(`${h}/${t} PDF`))
      const extra = [
        res.sinPdf ? `${res.sinPdf} sin PDF` : '',
        res.fallidos.length ? `${res.fallidos.length} no se pudieron bajar` : '',
      ].filter(Boolean).join(' · ')
      if (res.fallidos.length) toast.error(`ZIP con ${res.incluidos} informes · ${extra} (ver Índice.csv)`)
      else toast.success(`ZIP con ${res.incluidos} informes${extra ? ` · ${extra} (ver Índice.csv)` : ''}`)
    } catch (e) { toast.error((e as Error).message) } finally { setZipAvance(null) }
  }

  /**
   * Genera uno tras otro los informes que aún no tienen PDF, para que el ZIP
   * salga completo. De a uno: cada informe comprime decenas de fotos y en
   * paralelo el navegador se queda sin memoria.
   */
  async function generarFaltantes() {
    const faltan = filtrados.filter((r) => r.ejecucion_id && !r.informe_pdf_url)
    if (!faltan.length || loteAvance !== null) return
    let ok = 0
    const errores: string[] = []
    for (let i = 0; i < faltan.length; i++) {
      const r = faltan[i]
      setLoteAvance(`${i + 1}/${faltan.length}`)
      try { await (await cargarPdfInformeEnex()).generarYGuardarInformeEnex(r.ejecucion_id!); ok++ }
      catch { errores.push(r.instalacion) }
    }
    setLoteAvance(null)
    refetch()
    if (errores.length) toast.error(`${ok} generados · fallaron ${errores.length}: ${errores.slice(0, 3).join(', ')}${errores.length > 3 ? '…' : ''}`)
    else toast.success(`${ok} informes generados`)
  }

  async function generar(r: EnexPanelRow) {
    if (!r.ejecucion_id) return
    // La pestaña se abre en el mismo clic: abierta después de la espera, el
    // navegador la bloquea y parece que no pasó nada.
    const w = window.open('', '_blank')
    try { if (w) w.document.body.innerHTML = '<p style="font:16px system-ui;padding:24px;color:#374151">Generando el informe PDF…</p>' } catch { /* no-op */ }
    setGenerando(r.ejecucion_id)
    setAvance('')
    try {
      const url = await (await cargarPdfInformeEnex()).generarYGuardarInformeEnex(r.ejecucion_id, (hechas, total) =>
        setAvance(`${hechas}/${total} fotos`))
      toast.success('Informe PDF generado')
      if (w && !w.closed) w.location.href = url
      refetch()
    } catch (e) { w?.close(); toast.error((e as Error).message) } finally { setGenerando(null); setAvance('') }
  }

  /**
   * El supervisor de ENEX no siempre está el día del trabajo: se le manda un
   * link y firma desde donde esté. Cada link sale con botones de WhatsApp y
   * correo que abren el mensaje listo (20-12-2026).
   */
  /**
   * El informe lleva DOS firmas: la del técnico que ejecutó y la de quien
   * recibe por ESM/ENEX. Se generan los dos links por separado — son personas
   * distintas y cada una recibe el suyo.
   */
  async function enviarAFirmar(r: EnexPanelRow) {
    if (!r.ejecucion_id) return
    try {
      const [tecnico, mandante] = await Promise.all([
        crearLinkFirma(r.ejecucion_id, 'tecnico'),
        crearLinkFirma(r.ejecucion_id, 'mandante'),
      ])
      // Los links quedan a la vista en la pantalla, no en un diálogo del
      // navegador: window.prompt congela la pestaña hasta que alguien lo cierra.
      setLinkFirma({ instalacion: r.instalacion, tecnico, mandante })
      toast.success('Dos links generados: uno para el técnico y otro para ESM')
    } catch (e) { toast.error((e as Error).message) }
  }


  return (
    <div className="space-y-4">
      <PdfFirmadosAuto />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/dashboard/enex" className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700">
            <ArrowLeft className="h-3.5 w-3.5" /> Control ENEX
          </Link>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <FileText className="h-5 w-5 text-blue-700" /> Informes ENEX
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Certificados de calibración y OT de mantenimiento generados en terreno — busca por mes, día o instalación.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => cambiarMes(-1)} className="rounded-lg border px-2 py-1.5 hover:bg-gray-50"><ChevronLeft className="h-4 w-4" /></button>
          <span className="min-w-[130px] text-center text-sm font-semibold">{MESES[mes - 1]} {anio}</span>
          <button onClick={() => cambiarMes(1)} className="rounded-lg border px-2 py-1.5 hover:bg-gray-50"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>

      {/* Filtros */}
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-3">
          <div>
            <label className="text-xs font-medium">Faena</label>
            <select value={faenaSel} onChange={(e) => setFaenaSel(e.target.value)}
                    className="block h-9 rounded border px-2 text-sm">
              <option value="">Todas</option>
              {faenas.map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium">Servicio</label>
            <select value={tipoSel} onChange={(e) => setTipoSel(e.target.value as '' | TipoServicio)}
                    className="block h-9 rounded border px-2 text-sm">
              <option value="">Todos</option>
              <option value="mantencion">Mantención</option>
              <option value="calibracion">Calibración</option>
              <option value="ot_emergencia">OT emergencia (se cobra aparte)</option>
              <option value="obra_civil">Obra civil</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-medium">Día específico</label>
            <div className="flex items-center gap-1">
              <Input type="date" value={dia} onChange={(e) => setDia(e.target.value)} className="h-9" />
              {dia && (
                <button onClick={() => setDia('')} title="Quitar filtro de día"
                        className="rounded border p-2 text-gray-400 hover:text-gray-600"><X className="h-4 w-4" /></button>
              )}
            </div>
          </div>
          <div className="flex-1 min-w-[180px]">
            <label className="text-xs font-medium">Buscar</label>
            <Input value={buscar} onChange={(e) => setBuscar(e.target.value)}
                   placeholder="Instalación, N° OT o ejecutor…" className="h-9" />
          </div>
          <div className="text-xs text-gray-500 pb-2">
            {filtrados.length} servicio{filtrados.length !== 1 ? 's' : ''} · {conPdf} con PDF
            {conReq > 0 && <> · <span className="font-semibold text-amber-700">{conReq} con requerimientos</span></>}
            {otEmergencia > 0 && <> · <span className="font-semibold text-red-700" data-testid="conteo-ot-emergencia">{otEmergencia} OT emergencia (se cobran aparte)</span></>}
          </div>
          <div className="flex items-center gap-2 pb-0.5">
            {filtrados.length - conPdf > 0 && (
              <Button size="sm" variant="outline" disabled={loteAvance !== null || zipAvance !== null}
                      onClick={generarFaltantes}
                      title="Genera uno por uno los informes que aún no tienen PDF (puede tardar varios minutos: no cierres la pestaña)">
                {loteAvance !== null ? <Spinner className="h-3.5 w-3.5 mr-1" /> : <FilePlus2 className="h-3.5 w-3.5 mr-1" />}
                {loteAvance !== null ? `Generando ${loteAvance}…` : `Generar faltantes (${filtrados.length - conPdf})`}
              </Button>
            )}
            <Button size="sm" variant="primary" disabled={conPdf === 0 || zipAvance !== null || loteAvance !== null}
                    onClick={descargarZip}
                    title="Baja todos los PDF de la lista (con los filtros aplicados) en un ZIP, una carpeta por faena y un índice en Excel">
              {zipAvance !== null ? <Spinner className="h-3.5 w-3.5 mr-1" /> : <Download className="h-3.5 w-3.5 mr-1" />}
              {zipAvance !== null ? zipAvance : `Descargar ${conPdf} PDF (ZIP)`}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Los dos links de firma, separados: cada uno va a una persona distinta */}
      {linkFirma && (
        <Card className="border-blue-300">
          <CardContent className="p-3">
            <div className="mb-2 flex items-center gap-2">
              <Send className="h-4 w-4 text-blue-700" />
              <p className="text-sm font-bold text-gray-800">
                Links de firma · {linkFirma.instalacion}
              </p>
              <button onClick={() => setLinkFirma(null)} className="ml-auto text-gray-400 hover:text-gray-600">
                <X className="h-4 w-4" />
              </button>
            </div>
            {([
              { tipo: 'tecnico' as const, url: linkFirma.tecnico ?? '',
                titulo: '1 · Técnico ejecutor (Pillado)',
                nota: 'Quien hizo el trabajo. Su firma no cierra el servicio.' },
              { tipo: 'mandante' as const, url: linkFirma.mandante ?? '',
                titulo: '2 · Recepción ESM / ENEX',
                nota: 'Con esta firma el servicio queda cumplido para el contrato.' },
            ]).filter((l) => l.url).map((l) => (
              <div key={l.tipo}
                   className={`mb-2 rounded-lg border p-2 ${
                     l.tipo === 'tecnico' ? 'border-emerald-200 bg-emerald-50/50' : 'border-blue-200 bg-blue-50/50'}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[240px] flex-1">
                    <p className={`text-xs font-bold ${l.tipo === 'tecnico' ? 'text-emerald-800' : 'text-blue-800'}`}>
                      {l.titulo}
                    </p>
                    <p className="text-[10px] text-gray-500">{l.nota}</p>
                    <input readOnly value={l.url} onFocus={(e) => e.currentTarget.select()}
                           className="mt-1 w-full rounded border bg-white px-2 py-1 font-mono text-[11px] text-gray-600" />
                  </div>
                </div>
                <div className="mt-2">
                  <BotonesEnvio compacto url={l.url}
                    texto={mensajeLinkPanel({ rol: l.tipo, titulo: linkFirma.instalacion, url: l.url, dia: linkFirma.dia })}
                    asunto={asuntoLinkPanel({ rol: l.tipo, titulo: linkFirma.instalacion, url: l.url })} />
                </div>
              </div>
            ))}
            <p className="text-[11px] text-gray-500">
              {linkFirma.dia
                ? 'Cada link muestra todos los servicios del día: se firma una vez y queda en cada uno. Quien firma puede desmarcar un servicio con su motivo. '
                : ''}
              Cada link vence en 30 días y sirve una sola vez. Mándalos por separado: son personas distintas.
            </p>
          </CardContent>
        </Card>
      )}

      {/* [MIG740] Firma y PDF por día: varios servicios de una faena, una sola firma */}
      {dias.length > 0 && (
        <Card className="border-indigo-200">
          <CardContent className="p-3">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-bold text-gray-800">
              <CalendarCheck className="h-4 w-4 text-indigo-700" /> Por día · una firma para todos los servicios
            </p>
            <div className="space-y-1.5">
              {dias.map((g) => (
                <div key={g.k} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 px-2 py-1.5 text-xs">
                  <span className="font-semibold whitespace-nowrap">{fmtFecha(g.fecha)}</span>
                  <span className="text-gray-600">{g.faena}</span>
                  <span className="text-gray-500">· {g.rs.length} servicios</span>
                  {g.sinEsm > 0
                    ? <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">{g.sinEsm} sin recepción ESM</span>
                    : <span className="rounded-full bg-green-100 px-2 py-0.5 font-semibold text-green-700">Todo recibido</span>}
                  <div className="ml-auto flex items-center gap-1.5">
                    {(g.sinEsm > 0 || g.sinTec > 0) && (
                      <Button size="sm" variant="outline" disabled={diaOcupado !== null} onClick={() => linksDelDia(g)}
                              title="Un link para el técnico y otro para ESM, con todos los servicios del día">
                        <Send className="h-3.5 w-3.5 mr-1" /> Links del día
                      </Button>
                    )}
                    <Button size="sm" variant="outline" disabled={diaOcupado !== null} onClick={() => pdfDelDia(g)}
                            title="Un solo PDF: portada con el resumen y el informe de cada servicio del día">
                      {diaOcupado === g.k && diaAvance ? <Spinner className="h-3.5 w-3.5 mr-1" /> : <FileSpreadsheet className="h-3.5 w-3.5 mr-1" />}
                      {diaOcupado === g.k && diaAvance ? diaAvance : 'PDF del día'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Lista */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex justify-center py-10"><Spinner /></div>
          ) : filtrados.length === 0 ? (
            <p className="py-10 text-center text-sm text-gray-400">
              No hay servicios ejecutados en {MESES[mes - 1]} {anio}{dia ? ` el día ${fmtFecha(dia)}` : ''} con estos filtros.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-xs text-gray-500">
                    <th className="p-2 text-left">N° servicio</th>
                    <th className="p-2 text-left">Fecha ejec.</th>
                    <th className="p-2 text-left">Instalación</th>
                    <th className="p-2 text-left">Faena</th>
                    <th className="p-2 text-left">Servicio</th>
                    <th className="p-2 text-left">N° OT</th>
                    <th className="p-2 text-left">Ejecutor</th>
                    <th className="p-2 text-center">Estado</th>
                    <th className="p-2 text-center">Informe</th>
                  </tr>
                </thead>
                <tbody>
                  {filtrados.map((r) => (
                    <tr key={r.programacion_id} className="border-b hover:bg-gray-50/50">
                      <td className="p-2 whitespace-nowrap font-mono text-xs font-semibold">{r.numero_servicio ?? '—'}</td>
                      <td className="p-2 whitespace-nowrap">{fmtFecha(r.fecha_ejecucion)}</td>
                      <td className="p-2 font-medium">{r.instalacion}{r.patente ? ` · ${r.patente}` : ''}</td>
                      <td className="p-2 text-gray-500">{r.faena}</td>
                      <td className="p-2">
                        {r.tipo_servicio === 'ot_emergencia'
                          ? <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-800" title="Emergencia pedida por ESM: fuera del KPI, se cobra aparte">OT emergencia</span>
                          : labelServicio(r.tipo_servicio)}
                      </td>
                      <td className="p-2 font-mono text-xs">{r.ot_numero ?? '—'}</td>
                      <td className="p-2 text-gray-600">{r.ejecutor ?? '—'}</td>
                      {/* Son DOS firmas: decir cuál falta, no un "Falta firma"
                          a secas que deja al planificador adivinando. */}
                      <td className="p-2 text-center">
                        {r.cumplida ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-700">
                            <CheckCircle2 className="h-3 w-3" /> Cumplida
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            <Clock className="h-3 w-3" />
                            {r.firma_tecnico_lista ? 'Falta firma ESM' : 'Faltan las 2 firmas'}
                          </span>
                        )}
                        {r.firma_tecnico_lista && (
                          <span className="mt-0.5 block text-[10px] text-gray-400">
                            técnico firmó{r.tecnico_nombre ? `: ${r.tecnico_nombre.split(',')[0]}` : ''}
                          </span>
                        )}
                        {r.cumplida && !r.firma_tecnico_lista && (
                          <span className="mt-0.5 block text-[10px] text-amber-700">falta firma del técnico</span>
                        )}
                      </td>
                      <td className="p-2 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {r.informe_pdf_url ? (
                            <>
                              <Button size="sm" variant="primary" onClick={() => window.open(r.informe_pdf_url!, '_blank')}>
                                <FileSpreadsheet className="h-3.5 w-3.5 mr-1" /> PDF
                              </Button>
                              {/* El informe se rehace cuando cambia lo que dice: al firmar el
                                  mandante, al completar los datos del servicio o al sumar fotos.
                                  Sin esto, el PDF guardado quedaba congelado en su primera versión. */}
                              <button title="Rehacer el informe con los datos actuales"
                                      disabled={generando === r.ejecucion_id}
                                      onClick={() => generar(r)}
                                      className="rounded border p-1.5 text-gray-400 hover:text-blue-600 disabled:opacity-50">
                                {generando === r.ejecucion_id
                                  ? <Spinner className="h-3.5 w-3.5" />
                                  : <RefreshCw className="h-3.5 w-3.5" />}
                              </button>
                            </>
                          ) : r.ejecucion_id ? (
                            <Button size="sm" variant="outline" disabled={generando === r.ejecucion_id}
                                    onClick={() => generar(r)}>
                              {generando === r.ejecucion_id ? <Spinner className="h-3.5 w-3.5 mr-1" /> : <FileSpreadsheet className="h-3.5 w-3.5 mr-1" />}
                              {generando === r.ejecucion_id ? (avance || 'Generando…') : 'Generar'}
                            </Button>
                          ) : null}
                          {/* [MIG588] Editar el informe completo: datos, actividades y fotos. */}
                          {r.ejecucion_id && (
                            <Link href={`/dashboard/enex/informes/${r.ejecucion_id}`}
                              title={r.firma_mandante_url
                                ? 'Ver el informe (ya lo firmó ESM: no se puede cambiar)'
                                : 'Editar el informe completo: datos, actividades y fotos'}
                              className="rounded border p-1.5 text-gray-400 hover:text-blue-700">
                              <Pencil className="h-3.5 w-3.5" />
                            </Link>
                          )}
                          {/* [MIG287] Comentarios y requerimientos al mandante: lo que
                              hay que hacer y no se resolvió en terreno, impreso en el
                              mismo documento que ESM firma. */}
                          {r.ejecucion_id && (
                            <button
                              title={r.cumplida
                                ? 'Ver los comentarios y requerimientos (el informe ya lo firmó ESM)'
                                : 'Comentarios y requerimientos para el mandante'}
                              onClick={() => setReqDe(r)}
                              className={`relative rounded border p-1.5 ${
                                (reqCount[r.ejecucion_id] ?? 0) > 0
                                  ? 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100'
                                  : 'text-gray-400 hover:text-amber-700'}`}>
                              <MessageSquarePlus className="h-3.5 w-3.5" />
                              {(reqCount[r.ejecucion_id] ?? 0) > 0 && (
                                <span className="absolute -right-1.5 -top-1.5 rounded-full bg-amber-600 px-1 text-[9px] font-bold leading-4 text-white">
                                  {reqCount[r.ejecucion_id]}
                                </span>
                              )}
                            </button>
                          )}
                          {/* Links de firma. Se ofrece siempre: aunque el mandante ya
                              haya recibido conforme, puede faltar la del técnico. */}
                          {r.ejecucion_id && (
                            <button title="Generar los links de firma (técnico ejecutor y ESM/ENEX)"
                                    onClick={() => enviarAFirmar(r)}
                                    className="rounded border border-blue-300 bg-blue-50 p-1.5 text-blue-700 hover:bg-blue-100">
                              <Send className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {r.ejecucion_id && (
                            <button title="Vista imprimible" onClick={() => window.open(`/enex-reporte/${r.ejecucion_id}`, '_blank')}
                                    className="rounded border p-1.5 text-gray-400 hover:text-gray-600">
                              <Printer className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* [MIG287] Lo que se le pide al mandante, escrito en el informe que firma */}
      {reqDe?.ejecucion_id && (
        <RequerimientosModal
          open onClose={() => setReqDe(null)}
          ejecucionId={reqDe.ejecucion_id}
          instalacion={reqDe.instalacion}
          fecha={reqDe.fecha_ejecucion}
          firmadoPorMandante={!!reqDe.firma_mandante_url}
          onCambio={() => { refetchReq(); refetch() }}
        />
      )}
    </div>
  )
}
