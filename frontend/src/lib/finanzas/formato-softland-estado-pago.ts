// ============================================================================
// Archivo de carga para facturar en Softland — FORMATO PROVISIONAL (MIG764)
// ----------------------------------------------------------------------------
// SICOM no escribe en Softland ni emite DTE: el estado de pago APROBADO por el
// cliente sale en este archivo y Finanzas lo carga en Softland para emitir la
// factura. Una fila por patente (CECO = activos.codigo, que es el centro de
// costo en Softland).
//
// ⚠ El formato EXACTO de carga de Softland está PENDIENTE con el consultor
// (igual que el de la conciliación bancaria). Cuando llegue, se cambia SOLO
// este archivo: columnas (COLUMNAS), separador y nombre del archivo.
// ============================================================================
import type { FilaExportada } from '@/lib/services/estado-pago'

export const NOMBRE_FORMATO = 'formato provisional'

type Columna = { titulo: string; valor: (f: FilaExportada) => string | number }

const fechaDMA = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

export const COLUMNAS: Columna[] = [
  { titulo: 'RUT cliente', valor: (f) => f.rut ?? '' },
  { titulo: 'Cod. auxiliar', valor: (f) => f.cod_aux },
  { titulo: 'Cliente', valor: (f) => f.cliente ?? '' },
  { titulo: 'Fecha', valor: (f) => fechaDMA(f.fecha) },
  { titulo: 'Glosa', valor: (f) => f.glosa },
  { titulo: 'CECO', valor: (f) => f.ceco ?? '' },
  { titulo: 'Neto', valor: (f) => Math.round(f.neto) },
  { titulo: 'IVA 19%', valor: (f) => Math.round(f.iva) },
  { titulo: 'Total', valor: (f) => Math.round(f.total) },
]

export const SEPARADOR = ';'   // Excel en español (Chile) abre ; directo

function celda(v: string | number): string {
  const s = String(v ?? '')
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** CSV con BOM (Excel reconoce las tildes). */
export function armarArchivoEstadoPago(filas: FilaExportada[]): string {
  const t = [COLUMNAS.map((c) => c.titulo), ...filas.map((f) => COLUMNAS.map((c) => c.valor(f)))]
  return '﻿' + t.map((f) => f.map(celda).join(SEPARADOR)).join('\r\n') + '\r\n'
}

export function nombreArchivoEstadoPago(periodo: string, hoy = new Date()): string {
  return `softland-estados-pago-${periodo.slice(0, 7)}-${hoy.toISOString().slice(0, 10)}-provisional.csv`
}

/** Descarga en el navegador. */
export function descargarCsv(nombre: string, contenido: string) {
  const url = URL.createObjectURL(new Blob([contenido], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url; a.download = nombre
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
