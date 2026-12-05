// Importación inicial de tarifas desde Excel o CSV (MIG764).
// Columnas (la primera fila son los títulos, sin importar mayúsculas ni tildes):
//   contrato | patente (vacía = tarifa general) | modalidad | valor | moneda |
//   minimo_horas_mes | horas_incluidas_mes | valor_hora_extra | tope_monto |
//   vigente_desde (dd-mm-aaaa o aaaa-mm-dd) | motivo
import type { FilaImportacion } from '@/lib/services/estado-pago'

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/[\s.]+/g, '_')

const ALIAS: Record<string, keyof FilaImportacion> = {
  contrato: 'contrato', patente: 'patente', modalidad: 'modalidad', valor: 'valor', tarifa: 'valor', moneda: 'moneda',
  minimo_horas_mes: 'minimo_horas_mes', minimo_horas: 'minimo_horas_mes', horas_incluidas_mes: 'horas_incluidas_mes',
  horas_incluidas: 'horas_incluidas_mes', valor_hora_extra: 'valor_hora_extra', hora_extra: 'valor_hora_extra',
  tope_monto: 'tope_monto', tope: 'tope_monto', vigente_desde: 'vigente_desde', desde: 'vigente_desde', motivo: 'motivo',
}

/** '1.234.567,5' / '1234567.5' / 1234567.5 → número. Vacío → null. */
export function numeroChile(v: unknown): number | null {
  if (v == null || v === '') return null
  if (typeof v === 'number') return v
  let s = String(v).trim().replace(/[$\s]/g, '')
  if (!s) return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

export function fechaIso(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  const s = String(v ?? '').trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

/** Convierte filas crudas (títulos + valores) en filas para rpc_tarifas_importar. */
export function filasDesdeTabla(tabla: unknown[][]): FilaImportacion[] {
  const [titulos, ...resto] = tabla
  if (!titulos) return []
  const cols = titulos.map((t) => ALIAS[norm(String(t ?? ''))])
  return resto
    .filter((r) => r.some((c) => c != null && String(c).trim() !== ''))
    .map((r) => {
      const o: Record<string, unknown> = {}
      cols.forEach((k, i) => { if (k) o[k] = r[i] })
      return {
        contrato: String(o.contrato ?? '').trim(),
        patente: String(o.patente ?? '').trim() || undefined,
        modalidad: String(o.modalidad ?? '').trim().toLowerCase(),
        valor: numeroChile(o.valor) ?? -1,
        moneda: String(o.moneda ?? 'CLP').trim().toUpperCase() || 'CLP',
        minimo_horas_mes: numeroChile(o.minimo_horas_mes),
        horas_incluidas_mes: numeroChile(o.horas_incluidas_mes),
        valor_hora_extra: numeroChile(o.valor_hora_extra),
        tope_monto: numeroChile(o.tope_monto),
        vigente_desde: fechaIso(o.vigente_desde) ?? '',
        motivo: String(o.motivo ?? 'Importación inicial').trim(),
      }
    })
}

export function tablaDesdeCsv(texto: string): string[][] {
  const lineas = texto.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim())
  const sep = (lineas[0] ?? '').includes(';') ? ';' : ','
  return lineas.map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, '').trim()))
}

export async function leerArchivoTarifas(archivo: File): Promise<FilaImportacion[]> {
  if (/\.csv$/i.test(archivo.name)) return filasDesdeTabla(tablaDesdeCsv(await archivo.text()))
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await archivo.arrayBuffer())
  const hoja = wb.worksheets[0]
  const tabla: unknown[][] = []
  hoja?.eachRow({ includeEmpty: false }, (fila) => {
    const vals = (fila.values as unknown[]).slice(1).map((v) =>
      v && typeof v === 'object' && !(v instanceof Date) && 'result' in (v as object) ? (v as { result: unknown }).result : v)
    tabla.push(vals)
  })
  return filasDesdeTabla(tabla)
}
