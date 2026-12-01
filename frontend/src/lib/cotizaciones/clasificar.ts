// Cotizaciones de camiones y estanques (MIG736): cómo se clasifica cada archivo
// a partir de su carpeta y su nombre. La carpeta del PC trae dos vistas del
// mismo archivo («POR PROVEEDOR/<prov>/<modelo>/…» y «POR TIPO DE CAMION/<tipo>/
// <marca>/…»); el nombre sigue «Proveedor Marca - Modelo - Tipo de documento -
// fecha».

export const CATEGORIAS = [
  'Camión 4x2 (aljibe 5.000-10.000 L)',
  'Camión 6x2',
  'Camión 6x4',
  'Camión 4x4',
  'Estanque de combustible (aljibe)',
  'Plataforma lubricadora',
  'Camioneta y estanque de camioneta',
  'Equipamiento complementario',
  'Históricas 2021-2023 (solo referencia)',
] as const
export const SIN_CATEGORIA = 'Otros documentos'

export const TIPOS_DOCUMENTO = [
  'Cotización', 'Cotización de mantención', 'Precio por WhatsApp', 'Ficha técnica', 'Plano',
  'Orden de compra (referencia)', 'Resumen', 'Imagen', 'Otro',
] as const

export const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Quita el «01 » del comienzo de una carpeta numerada. */
export const sinNumero = (s: string) => s.replace(/^\d{1,2}\s+/, '').trim()

/** Lleva el texto de una carpeta o del Excel a una de las CATEGORIAS. */
export function categoriaCanonica(texto: string | null | undefined): string | null {
  if (!texto) return null
  const t = normalizar(sinNumero(texto))
  if (t.includes('historic')) return CATEGORIAS[8]
  if (t.startsWith('camioneta')) return CATEGORIAS[6]
  if (t.startsWith('camion 4x2')) return CATEGORIAS[0]
  if (t.startsWith('camion 6x2')) return CATEGORIAS[1]
  if (t.startsWith('camion 6x4')) return CATEGORIAS[2]
  if (t.startsWith('camion 4x4')) return CATEGORIAS[3]
  if (t.startsWith('estanque')) return CATEGORIAS[4]
  if (t.startsWith('plataforma')) return CATEGORIAS[5]
  if (t.startsWith('equipamiento')) return CATEGORIAS[7]
  return null
}

export function tipoDocumento(nombre: string): string {
  const n = normalizar(nombre)
  const ext = n.split('.').pop() ?? ''
  if (n.startsWith('resumen')) return 'Resumen'
  if (n.includes('referencia') || /\boc\b/.test(n)) return 'Orden de compra (referencia)'
  if (n.includes('whatsapp')) return 'Precio por WhatsApp'
  if (n.includes('mantencion') && /\bcot\b/.test(n)) return 'Cotización de mantención'
  if (n.includes('ficha tecnica') || n.includes('ficha ')) return 'Ficha técnica'
  if (n.includes('plano')) return 'Plano'
  if (/\bcot\b|cotizacion/.test(n)) return 'Cotización'
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) return 'Imagen'
  return 'Otro'
}

/** Última fecha AAAA-MM-DD del nombre. */
export function fechaDelNombre(nombre: string): string | null {
  const m = nombre.match(/\d{4}-\d{2}-\d{2}/g)
  return m ? m[m.length - 1] : null
}

/** N° de cotización: lo que sigue a «Cot » hasta el próximo « - ». */
export function numeroDelNombre(nombre: string): string | null {
  const m = nombre.match(/\bCot\.?\s+([^-]+?)\s+-/i)
  return m ? m[1].trim() : null
}

export function partesDelNombre(nombre: string): { emisor: string; modelo: string | null } {
  const base = nombre.replace(/\.[A-Za-z0-9]+$/, '')
  const partes = base.split(' - ').map((p) => p.trim())
  return { emisor: partes[0] ?? base, modelo: partes.length > 2 ? partes[1] : null }
}

export const MIME: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
}
export const EXTENSIONES_ACEPTADAS = Object.keys(MIME)

export type ArchivoClasificado = {
  sha256: string
  nombre: string
  extension: string
  bytes: number
  mime: string
  categoria: string | null
  proveedor: string | null
  marca: string | null
  modelo: string | null
  tipo_documento: string
  numero: string | null
  fecha: string | null
  historica: boolean
  rutas_origen: string[]
}

/**
 * Clasifica un archivo con todas las rutas en que aparece (mismo sha256).
 * `rutas` son relativas a la carpeta elegida, con «/».
 */
export function clasificar(nombre: string, rutas: string[]): Omit<ArchivoClasificado, 'sha256' | 'bytes' | 'mime'> {
  const extension = (nombre.split('.').pop() ?? '').toLowerCase()
  let categoria: string | null = null
  let proveedor: string | null = null
  let marca: string | null = null
  let modeloCarpeta: string | null = null
  for (const ruta of rutas) {
    const seg = ruta.split('/').filter(Boolean)
    // Si eligieron la carpeta madre, el primer segmento es su nombre.
    const i = seg.findIndex((s) => /^por (proveedor|tipo)/i.test(normalizar(s)))
    if (i < 0) continue
    const vista = normalizar(seg[i])
    if (vista.startsWith('por proveedor')) {
      if (seg[i + 1] && seg.length > i + 2) proveedor = sinNumero(seg[i + 1])
      if (seg[i + 2] && seg.length > i + 3) modeloCarpeta = seg[i + 2]
    } else {
      if (seg[i + 1] && seg.length > i + 2) categoria = categoriaCanonica(seg[i + 1]) ?? categoria
      if (seg[i + 2] && seg.length > i + 3) marca = seg[i + 2]
    }
  }
  const historica = /histori/i.test(nombre) || rutas.some((r) => /histori/i.test(r))
  if (historica) categoria = CATEGORIAS[8]
  const { emisor, modelo } = partesDelNombre(nombre)
  if (tipoDocumento(nombre) === 'Resumen') proveedor = 'Resumen interno Pillado'
  return {
    nombre,
    extension,
    categoria,
    proveedor: proveedor ?? emisor,
    marca,
    modelo: modelo ?? modeloCarpeta,
    tipo_documento: tipoDocumento(nombre),
    numero: numeroDelNombre(nombre),
    fecha: fechaDelNombre(nombre),
    historica,
    rutas_origen: rutas,
  }
}

// ── Vigencia y conversión ────────────────────────────────────────────────

/** true si «Válida hasta» dice vencida o es una fecha pasada. null = no se sabe. */
export function estaVencida(validaHasta: string | null | undefined, hoy = new Date()): boolean | null {
  if (!validaHasta) return null
  const t = normalizar(validaHasta)
  if (t.includes('vencid')) return true
  const m = validaHasta.match(/(\d{4})-(\d{2})-(\d{2})/)
  if (m) return new Date(`${m[1]}-${m[2]}-${m[3]}T23:59:59-03:00`) < hoy
  return null
}

/** Valor en pesos; USD con el dólar indicado, UF con la UF indicada. */
export function enPesos(valor: number | null, moneda: string | null, dolar: number, uf: number): number | null {
  if (valor == null || !moneda) return null
  if (moneda === 'CLP') return valor
  if (moneda === 'USD') return dolar > 0 ? valor * dolar : null
  if (moneda === 'UF') return uf > 0 ? valor * uf : null
  return null
}

// ── Ficha técnica: campos comparables, en el orden en que se muestran ────

export const FICHA_CAMPOS: { clave: string; etiqueta: string; grupo: string }[] = [
  { clave: 'ano_modelo', etiqueta: 'Año modelo', grupo: 'Camión' },
  { clave: 'motor', etiqueta: 'Motor', grupo: 'Camión' },
  { clave: 'potencia', etiqueta: 'Potencia', grupo: 'Camión' },
  { clave: 'torque', etiqueta: 'Torque', grupo: 'Camión' },
  { clave: 'norma_emisiones', etiqueta: 'Norma de emisiones', grupo: 'Camión' },
  { clave: 'transmision', etiqueta: 'Transmisión', grupo: 'Camión' },
  { clave: 'traccion', etiqueta: 'Tracción', grupo: 'Camión' },
  { clave: 'pbv', etiqueta: 'Peso bruto vehicular', grupo: 'Camión' },
  { clave: 'carga_util', etiqueta: 'Carga útil', grupo: 'Camión' },
  { clave: 'peso_chasis', etiqueta: 'Peso chasis', grupo: 'Camión' },
  { clave: 'distancia_ejes', etiqueta: 'Distancia entre ejes', grupo: 'Camión' },
  { clave: 'largo_carrozable', etiqueta: 'Largo carrozable', grupo: 'Camión' },
  { clave: 'capacidad_estanque_combustible', etiqueta: 'Estanque de combustible', grupo: 'Camión' },
  { clave: 'capacidad_ejes', etiqueta: 'Capacidad de ejes', grupo: 'Camión' },
  { clave: 'largo_total', etiqueta: 'Largo total', grupo: 'Camión' },
  { clave: 'neumaticos', etiqueta: 'Neumáticos', grupo: 'Camión' },
  { clave: 'frenos', etiqueta: 'Frenos y retardador', grupo: 'Camión' },
  { clave: 'suspension', etiqueta: 'Suspensión', grupo: 'Camión' },
  { clave: 'cabina', etiqueta: 'Cabina', grupo: 'Camión' },
  { clave: 'toma_fuerza', etiqueta: 'Toma de fuerza (PTO)', grupo: 'Camión' },
  { clave: 'seguridad', etiqueta: 'Seguridad', grupo: 'Camión' },
  { clave: 'capacidad', etiqueta: 'Capacidad', grupo: 'Equipo' },
  { clave: 'tipo', etiqueta: 'Tipo', grupo: 'Equipo' },
  { clave: 'material', etiqueta: 'Material', grupo: 'Equipo' },
  { clave: 'compartimentos', etiqueta: 'Compartimentos', grupo: 'Equipo' },
  { clave: 'rompeolas', etiqueta: 'Rompeolas', grupo: 'Equipo' },
  { clave: 'estanques_aceite', etiqueta: 'Estanques de aceite', grupo: 'Equipo' },
  { clave: 'grasa', etiqueta: 'Grasa', grupo: 'Equipo' },
  { clave: 'compresor', etiqueta: 'Compresor', grupo: 'Equipo' },
  { clave: 'bomba', etiqueta: 'Bomba', grupo: 'Equipo' },
  { clave: 'bombas', etiqueta: 'Bombas', grupo: 'Equipo' },
  { clave: 'caudal', etiqueta: 'Caudal', grupo: 'Equipo' },
  { clave: 'medidor', etiqueta: 'Medidor', grupo: 'Equipo' },
  { clave: 'carretes_mangueras', etiqueta: 'Carretes y mangueras', grupo: 'Equipo' },
  { clave: 'carretes', etiqueta: 'Carretes', grupo: 'Equipo' },
  { clave: 'filtrado', etiqueta: 'Filtrado', grupo: 'Equipo' },
  { clave: 'dimensiones', etiqueta: 'Dimensiones', grupo: 'Equipo' },
  { clave: 'montaje', etiqueta: 'Montaje', grupo: 'Equipo' },
  { clave: 'descripcion', etiqueta: 'Descripción', grupo: 'Equipo' },
  { clave: 'incluye', etiqueta: 'Incluye', grupo: 'Equipo' },
  { clave: 'garantia', etiqueta: 'Garantía', grupo: 'General' },
  { clave: 'nota_ficha', etiqueta: 'Nota sobre la ficha', grupo: 'General' },
]

export const etiquetaFicha = (clave: string) =>
  FICHA_CAMPOS.find((c) => c.clave === clave)?.etiqueta
  ?? clave.replace(/_/g, ' ').replace(/^./, (l) => l.toUpperCase())

/** Claves presentes en alguna de las fichas, en el orden de FICHA_CAMPOS y luego las extra. */
export function clavesFicha(fichas: Record<string, unknown>[]): string[] {
  const presentes = new Set<string>()
  for (const f of fichas) for (const [k, v] of Object.entries(f ?? {})) if (v != null && String(v).trim()) presentes.add(k)
  const conocidas = FICHA_CAMPOS.map((c) => c.clave).filter((k) => presentes.has(k))
  const extra = Array.from(presentes).filter((k) => !FICHA_CAMPOS.some((c) => c.clave === k)).sort()
  return [...conocidas, ...extra]
}
