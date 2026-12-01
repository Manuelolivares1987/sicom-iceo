export type CotizArchivo = {
  id: string
  sha256: string
  nombre: string
  extension: string | null
  bytes: number | null
  mime: string | null
  storage_path: string | null
  categoria: string | null
  proveedor: string | null
  marca: string | null
  modelo: string | null
  tipo_documento: string | null
  numero: string | null
  fecha: string | null
  historica: boolean
  rutas_origen: string[]
  created_at: string
}

export type CotizOferta = {
  id: string
  fuente: 'resumen' | 'manual'
  orden: number | null
  categoria: string
  proveedor: string
  marca_modelo: string
  configuracion: string | null
  numero: string | null
  fecha_texto: string | null
  fecha: string | null
  valida_hasta: string | null
  moneda: 'CLP' | 'USD' | 'UF' | null
  valor_unitario: number | null
  cantidad: number | null
  total: number | null
  plazo_entrega: string | null
  observaciones: string | null
  origen: string | null
  archivo_nombre: string | null
  archivo_id: string | null
  ficha_archivo_id: string | null
  ficha: Record<string, string>
  historica: boolean
  vigente_en_resumen: boolean
  updated_at: string
}

export const fmtMonto = (v: number | null | undefined, moneda?: string | null) => {
  if (v == null) return '—'
  const n = Number(v)
  if (moneda === 'USD') return `USD ${n.toLocaleString('es-CL', { maximumFractionDigits: 0 })}`
  if (moneda === 'UF') return `UF ${n.toLocaleString('es-CL', { maximumFractionDigits: 2 })}`
  return `$${n.toLocaleString('es-CL', { maximumFractionDigits: 0 })}`
}

export const fmtFecha = (iso: string | null | undefined, texto?: string | null) => {
  if (!iso) return texto || '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}-${m}-${y}`
}

export const fmtBytes = (b: number | null) =>
  b == null ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`
