// Lectura de la hoja «Resumen cotizaciones» del Excel (MIG736). Sin
// dependencias de Supabase para poder probarla con el archivo real.
import { categoriaCanonica, normalizar } from './clasificar'

// ── Excel «Resumen cotizaciones» ─────────────────────────────────────────

type Celda = string | number | Date | null
const COLUMNAS: Record<string, string> = {
  'n': 'orden', 'tipo': 'categoria', 'proveedor': 'proveedor', 'marca / modelo': 'marca_modelo',
  'configuracion': 'configuracion', 'n cotizacion': 'numero', 'fecha': 'fecha', 'valida hasta': 'valida_hasta',
  'moneda': 'moneda', 'valor neto unitario': 'valor_unitario', 'cantidad cotizada': 'cantidad',
  'total neto': 'total', 'plazo de entrega': 'plazo_entrega', 'observaciones': 'observaciones',
  'archivo': 'archivo_nombre', 'origen': 'origen',
}

function valorCelda(v: unknown): Celda {
  if (v == null) return null
  if (v instanceof Date || typeof v === 'number' || typeof v === 'string') return v
  if (typeof v === 'object') {
    const o = v as { result?: unknown; text?: string; richText?: { text: string }[] }
    if (o.result !== undefined) return valorCelda(o.result)
    if (o.richText) return o.richText.map((r) => r.text).join('')
    if (o.text) return o.text
  }
  return String(v)
}
const texto = (v: Celda) => (v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim())
const vacio = (s: string) => (s === '' || s === '—' || s === '-' ? '' : s)

export async function leerResumen(file: Blob): Promise<Record<string, unknown>[]> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const ws = wb.worksheets.find((w) => normalizar(w.name).startsWith('resumen')) ?? wb.worksheets[0]
  let cols: Record<number, string> = {}
  let encabezado = 0
  ws.eachRow((row, n) => {
    if (encabezado) return
    const vals = (row.values as unknown[]).map((v) => normalizar(texto(valorCelda(v))).replace(/°/g, ''))
    if (vals.includes('proveedor') && vals.some((v) => v.startsWith('marca'))) {
      encabezado = n
      cols = {}
      vals.forEach((v, idx) => { const k = COLUMNAS[v.replace(/[º°]/g, '').trim()]; if (k) cols[idx] = k })
    }
  })
  if (!encabezado) throw new Error('No encontré la fila de títulos (Proveedor, Marca / modelo…)')

  const filas: Record<string, unknown>[] = []
  ws.eachRow((row, n) => {
    if (n <= encabezado) return
    const f: Record<string, unknown> = {}
    const vals = row.values as unknown[]
    for (const [idx, k] of Object.entries(cols)) {
      const v = valorCelda(vals[Number(idx)])
      if (['valor_unitario', 'cantidad', 'total', 'orden'].includes(k)) f[k] = typeof v === 'number' ? v : null
      else f[k] = vacio(texto(v))
    }
    if (!f.orden || !f.proveedor || !f.marca_modelo) return
    const tipo = String(f.categoria ?? '')
    f.historica = /hist/i.test(tipo)
    f.categoria = categoriaCanonica(tipo) ?? tipo
    const fecha = String(f.fecha ?? '')
    f.fecha_texto = fecha
    f.fecha = /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : ''
    const moneda = String(f.moneda ?? '').toUpperCase()
    f.moneda = ['CLP', 'USD', 'UF'].includes(moneda) ? moneda : ''
    filas.push(f)
  })
  return filas
}

