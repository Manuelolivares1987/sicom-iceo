'use client'

// «Subir certificado firmado»: la calibración ya se hizo en papel y ESM la
// devolvió firmada (PDF o foto). La usan la app de terreno y el panel ENEX.

import { useEffect, useRef, useState } from 'react'
import { Camera, CheckCircle2, FileText, FileUp, Trash2 } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { compressImage } from '@/lib/image/compress'
import { esPdf, motivoArchivosInvalidos, motivoDatosInvalidos, tieneCabeceraPdf } from '@/lib/enex-certificado'

export type DatosCertificado = {
  archivos: Blob[]; fecha: string; firmante: string; ejecutor: string; patente: string
}

const hoyIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

type Elegido = { id: number; nombre: string; blob: Blob; pdf: boolean; preview: string | null }
let sec = 0

/** PDF con su tipo correcto (algunos teléfonos no lo informan) o foto en JPEG legible. */
async function preparar(f: File): Promise<Elegido> {
  if (esPdf(f)) {
    if (!(await tieneCabeceraPdf(f))) throw new Error(`«${f.name}» no es un PDF válido`)
    return { id: ++sec, nombre: f.name, pdf: true, preview: null, blob: new Blob([f], { type: 'application/pdf' }) }
  }
  const foto = await compressImage(f, { maxDim: 2400, quality: 0.82 })
  if (!['image/jpeg', 'image/png'].includes(foto.type)) {
    throw new Error(`No se pudo leer «${f.name}»: prueba con otra foto o con el PDF`)
  }
  return { id: ++sec, nombre: f.name, pdf: false, preview: URL.createObjectURL(foto), blob: foto }
}

export function CertificadoFirmadoModal({ titulo, fechaInicial, ejecutorInicial, firmanteInicial, pedirPatente, reemplaza, onGuardar, onClose }: {
  titulo: string
  fechaInicial?: string | null
  ejecutorInicial?: string | null
  firmanteInicial?: string | null
  /** Cupo «Camión por asignar»: sin patente no hay certificado. */
  pedirPatente?: boolean
  reemplaza?: boolean
  onGuardar: (d: DatosCertificado) => Promise<void>
  onClose: () => void
}) {
  const hoy = hoyIso()
  const inicial = (fechaInicial ?? '').slice(0, 10)
  const [elegidos, setElegidos] = useState<Elegido[]>([])
  const [fecha, setFecha] = useState(inicial && inicial <= hoy ? inicial : hoy)
  const [firmante, setFirmante] = useState(firmanteInicial ?? '')
  const [ejecutor, setEjecutor] = useState(ejecutorInicial ?? '')
  const [patente, setPatente] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<'leyendo' | 'guardando' | null>(null)
  const archivoRef = useRef<HTMLInputElement>(null)
  const camaraRef = useRef<HTMLInputElement>(null)
  const urls = useRef<string[]>([])
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), [])

  async function agregar(lista: FileList | null) {
    const files = Array.from(lista ?? [])
    if (files.length === 0) return
    setError(null)
    // Un PDF reemplaza lo anterior; las fotos se van sumando como hojas.
    const previos = files.some(esPdf) ? [] : elegidos.filter((e) => !e.pdf)
    const motivo = motivoArchivosInvalidos([...previos.map((e) => ({ type: e.blob.type, name: e.nombre, size: e.blob.size })), ...files])
    if (motivo) { setError(motivo); return }
    setOcupado('leyendo')
    try {
      const nuevos: Elegido[] = []
      for (const f of files) nuevos.push(await preparar(f))
      nuevos.forEach((n) => { if (n.preview) urls.current.push(n.preview) })
      setElegidos([...previos, ...nuevos])
    } catch (e) { setError((e as Error).message) } finally { setOcupado(null) }
  }

  async function guardar() {
    const motivo = motivoArchivosInvalidos(elegidos.map((e) => ({ type: e.blob.type, name: e.nombre, size: e.blob.size })))
      ?? (pedirPatente && patente.replace(/[^A-Za-z0-9]/g, '').length < 4 ? 'Falta la patente del camión calibrado' : null)
      ?? motivoDatosInvalidos({ fecha, firmante, hoy })
    if (motivo) { setError(motivo); return }
    setError(null)
    setOcupado('guardando')
    try {
      await onGuardar({ archivos: elegidos.map((e) => e.blob), fecha, firmante: firmante.trim(), ejecutor: ejecutor.trim(), patente })
    } catch (e) { setError((e as Error).message) } finally { setOcupado(null) }
  }

  const campo = 'mt-1 min-h-[44px] w-full rounded-lg border border-gray-300 px-3 py-2 text-base'
  return (
    <Modal open onClose={() => { if (!ocupado) onClose() }} closeOnOverlay={false}
           title={reemplaza ? 'Reemplazar certificado firmado' : 'Subir certificado firmado'}>
      <div className="space-y-3" data-testid="certificado-firmado" onInput={() => setError(null)}>
        <p className="text-sm text-gray-600">
          <b>{titulo}</b>. Sube la hoja que ya firmó ESM: ese archivo queda como certificado oficial y la calibración, cumplida.
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={!!ocupado} onClick={() => archivoRef.current?.click()}
                  className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-2 py-2 text-sm font-semibold text-white disabled:opacity-50">
            <FileUp className="h-4 w-4" aria-hidden="true" /> PDF o galería
          </button>
          <button type="button" disabled={!!ocupado} onClick={() => camaraRef.current?.click()}
                  className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-lg border border-blue-300 bg-white px-2 py-2 text-sm font-semibold text-blue-700 disabled:opacity-50">
            <Camera className="h-4 w-4" aria-hidden="true" /> Sacar foto
          </button>
        </div>
        <input ref={archivoRef} type="file" accept="application/pdf,image/*" multiple className="hidden" data-testid="certificado-archivo"
               aria-label="PDF o fotos del certificado firmado"
               onChange={(e) => { void agregar(e.target.files).finally(() => { if (archivoRef.current) archivoRef.current.value = '' }) }} />
        <input ref={camaraRef} type="file" accept="image/*" capture="environment" data-camara-directa="1" className="hidden"
               aria-label="Foto del certificado firmado"
               onChange={(e) => { void agregar(e.target.files).finally(() => { if (camaraRef.current) camaraRef.current.value = '' }) }} />

        {ocupado === 'leyendo' && <p className="flex items-center gap-2 text-sm text-gray-600"><Spinner className="h-4 w-4" /> Leyendo el archivo…</p>}
        {elegidos.length > 0 && (
          <ul className="space-y-1.5">
            {elegidos.map((e, i) => (
              <li key={e.id} className="flex items-center gap-2 rounded-lg border border-green-300 bg-green-50 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {e.preview ? <img src={e.preview} alt={`Hoja ${i + 1}`} className="h-14 w-11 rounded border object-cover" />
                  : <FileText className="h-8 w-8 flex-shrink-0 text-red-600" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate text-sm text-gray-800">{e.pdf ? e.nombre : `Hoja ${i + 1}`}</span>
                <button type="button" aria-label={`Quitar ${e.pdf ? e.nombre : `hoja ${i + 1}`}`} disabled={!!ocupado}
                        onClick={() => setElegidos((p) => p.filter((x) => x.id !== e.id))}
                        className="flex h-11 w-11 items-center justify-center">
                  <Trash2 className="h-4 w-4 text-red-600" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {pedirPatente && (
          <label className="block text-sm font-medium text-gray-800">Patente del camión calibrado
            <input value={patente} onChange={(e) => setPatente(e.target.value.toUpperCase())} placeholder="Ej. TBGJ72"
                   autoCapitalize="characters" className={`${campo} font-mono uppercase`} />
          </label>
        )}
        <label className="block text-sm font-medium text-gray-800">Fecha de la calibración
          <input type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} className={campo} />
        </label>
        <label className="block text-sm font-medium text-gray-800">¿Quién firmó por ESM?
          <input value={firmante} onChange={(e) => setFirmante(e.target.value)} placeholder="Nombre y apellido" className={campo} />
        </label>
        <label className="block text-sm font-medium text-gray-800">¿Quién hizo la calibración? <span className="font-normal text-gray-500">(opcional)</span>
          <input value={ejecutor} onChange={(e) => setEjecutor(e.target.value)} placeholder="Técnico(s)" className={campo} />
        </label>

        {error && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-2 text-sm font-medium text-red-800">{error}</p>}

        <div className="flex gap-2 pt-1">
          <Button variant="outline" className="min-h-[48px] flex-1" disabled={!!ocupado} onClick={onClose}>Cancelar</Button>
          <Button className="min-h-[48px] flex-1" disabled={!!ocupado} onClick={guardar}>
            {ocupado === 'guardando' ? <Spinner className="mr-1 h-4 w-4" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}
            {ocupado === 'guardando' ? 'Guardando…' : 'Guardar'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
