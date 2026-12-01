'use client'

// [MIG736/737] Cotizaciones de camiones, estanques y equipamiento: comparativo de
// precios, comparador lado a lado (comercial + ficha técnica) y biblioteca de
// archivos para armar licitaciones. Permiso = módulo «comercial». La misma
// vista se publica afuera en /portal-cotizaciones (correo autorizado + código).
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FolderUp, Globe, Loader2, Truck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { usePermissions } from '@/hooks/use-permissions'
import { supabase } from '@/lib/supabase'
import { cargarCarpeta, urlFirmada, type Progreso, type ResultadoCarga } from '@/lib/cotizaciones/cargar'
import { CotizacionesVista, type Firmar } from '@/components/cotizaciones/vista'
import { PortalExternoAdmin } from '@/components/cotizaciones/portal-admin'
import { fmtFecha, type CotizArchivo, type CotizOferta } from '@/components/cotizaciones/tipos'

const firmarInterno: Firmar = (a, descargar) => urlFirmada(a.storage_path!, descargar ? a.nombre : undefined)

export default function CotizacionesEquiposPage() {
  useRequireAuth()
  const { canView, canCreate } = usePermissions()
  const puedeVer = canView('comercial')
  const puedeCargar = canCreate('comercial')
  const qc = useQueryClient()
  const [cargaAbierta, setCargaAbierta] = useState(false)
  const [portalAbierto, setPortalAbierto] = useState(false)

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

  if (!puedeVer) {
    return (
      <div className="p-6">
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Su cuenta no tiene acceso a las cotizaciones de equipos. Pídalo a quien administra SICOM (permiso «Comercial»).
        </p>
      </div>
    )
  }
  const ultima = (archivosQ.data ?? []).reduce((m, a) => (a.created_at > m ? a.created_at : m), '')
  const error = (ofertasQ.error ?? archivosQ.error) as Error | null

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
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setPortalAbierto(true)}>
              <Globe className="mr-1 h-4 w-4" aria-hidden="true" /> Portal externo
            </Button>
            <Button size="sm" onClick={() => setCargaAbierta(true)} className="bg-purple-600 hover:bg-purple-700">
              <FolderUp className="mr-1 h-4 w-4" aria-hidden="true" /> Cargar carpeta
            </Button>
          </div>
        )}
      </div>

      <CotizacionesVista ofertas={ofertasQ.data ?? []} archivos={archivosQ.data ?? []} firmar={firmarInterno}
                         cargando={ofertasQ.isLoading || archivosQ.isLoading} error={error?.message ?? null} />

      {puedeCargar && (
        <>
          <CargaCarpeta open={cargaAbierta} onClose={() => setCargaAbierta(false)}
                        onListo={() => { void qc.invalidateQueries({ queryKey: ['cotiz-ofertas'] }); void qc.invalidateQueries({ queryKey: ['cotiz-archivos'] }) }} />
          <PortalExternoAdmin open={portalAbierto} onClose={() => setPortalAbierto(false)} />
        </>
      )}
    </div>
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
