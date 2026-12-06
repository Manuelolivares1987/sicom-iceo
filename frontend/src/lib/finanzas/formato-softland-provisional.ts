// ============================================================================
// Archivo para Softland — FORMATO PROVISIONAL (MIG762)
// ----------------------------------------------------------------------------
// SICOM no escribe en Softland: lo conciliado sale en un archivo de carga
// masiva que se sube a Softland a mano.
//
// ⚠ El formato EXACTO de carga de Softland está PENDIENTE con el consultor.
// Mientras tanto se exporta este CSV con columnas claras. Cuando llegue el
// formato oficial, se cambia SOLO este archivo: el orden y nombre de columnas
// (COLUMNAS), cómo se arma cada fila (filaSoftland), el separador y el nombre
// del archivo. Nada más en la app depende de él.
// ============================================================================

export const NOMBRE_FORMATO = 'formato provisional'

/** Lo que entrega rpc_banco_exportar por cada línea conciliada. */
export type LineaExportada = {
  id: string
  fecha: string
  cuenta_banco: string          // cuenta contable del banco (1-1-01-02)
  cuenta_corriente: string
  sentido: 'abono' | 'cargo'
  destino: 'cxc' | 'proveedor' | 'cuenta'
  cod_aux: string | null
  rut: string | null
  nombre: string | null
  tipo_doc: string | null
  folio: number | null
  cuenta_contable: string | null
  monto: number
  glosa: string
  glosa_linea: string | null
  doc_banco: string | null
}

type Columna = { titulo: string; valor: (l: LineaExportada) => string | number }

const fechaDMA = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

export const COLUMNAS: Columna[] = [
  { titulo: 'Fecha', valor: (l) => fechaDMA(l.fecha) },
  { titulo: 'Cuenta banco', valor: (l) => l.cuenta_banco },
  { titulo: 'Cuenta corriente', valor: (l) => l.cuenta_corriente },
  { titulo: 'Cargo/Abono', valor: (l) => (l.sentido === 'abono' ? 'A' : 'C') },
  { titulo: 'Tipo', valor: (l) => ({ cxc: 'Cliente', proveedor: 'Proveedor', cuenta: 'Cuenta' })[l.destino] },
  { titulo: 'Cod. auxiliar', valor: (l) => l.cod_aux ?? '' },
  { titulo: 'RUT', valor: (l) => l.rut ?? '' },
  { titulo: 'Nombre', valor: (l) => l.nombre ?? '' },
  { titulo: 'Tipo documento', valor: (l) => l.tipo_doc ?? '' },
  { titulo: 'N° documento', valor: (l) => l.folio ?? '' },
  { titulo: 'Cuenta contable', valor: (l) => l.cuenta_contable ?? (l.destino === 'cxc' ? '1-1-04' : '') },
  { titulo: 'Monto', valor: (l) => Math.round(l.monto) },
  { titulo: 'Glosa', valor: (l) => [l.glosa, l.glosa_linea].filter(Boolean).join(' · ') },
  { titulo: 'N° doc. banco', valor: (l) => l.doc_banco ?? '' },
]

export const SEPARADOR = ';'   // Excel en español (Chile) abre ; directo

/**
 * [Seguridad 05-12] CSV injection: Excel ejecuta como fórmula el texto que
 * empieza con = + - @ (o tab/CR). Aquí entran glosas de la cartola del banco
 * (las escribe quien transfiere), nombres de Softland y glosas de ajustes.
 * Se antepone un apóstrofo solo a TEXTO; los montos (number) quedan numéricos.
 */
export function neutralizarFormula(v: string | number | null | undefined): string {
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(v)) return `'${v}`
  return String(v ?? '')
}

function celda(v: string | number): string {
  const s = neutralizarFormula(v)
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** CSV con BOM (Excel reconoce las tildes). */
export function armarArchivoSoftland(lineas: LineaExportada[]): string {
  const filas = [COLUMNAS.map((c) => c.titulo), ...lineas.map((l) => COLUMNAS.map((c) => c.valor(l)))]
  return '﻿' + filas.map((f) => f.map(celda).join(SEPARADOR)).join('\r\n') + '\r\n'
}

export function nombreArchivoSoftland(hoy = new Date()): string {
  const d = hoy.toISOString().slice(0, 10)
  return `softland-conciliacion-${d}-provisional.csv`
}
