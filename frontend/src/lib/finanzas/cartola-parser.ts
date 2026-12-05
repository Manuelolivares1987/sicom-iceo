// ============================================================================
// Lectura de la cartola bancaria EN EL NAVEGADOR (MIG762)
// ----------------------------------------------------------------------------
// El archivo nunca sale del equipo: se lee acá y a la base llegan solo las
// filas (fecha, glosa, monto, n° documento, sucursal) y una huella SHA-256
// para no subir dos veces el mismo archivo.
//
// Formato real de la «Cartola Histórica Cuenta Corriente» de Santander (xlsx):
//   · Encabezado: «Cuenta Corriente N°: …», «Número cartola: 280»,
//     «Fecha desde: 27/02/2026», «Fecha hasta: 31/03/2026» y la fila de saldos
//     (SALDO INICIAL … SALDO FINAL) con los montos en la fila de abajo.
//   · Detalle: MONTO | DESCRIPCIÓN MOVIMIENTO | | FECHA | N° DOCUMENTO |
//     SUCURSAL | | CARGO/ABONO. El monto viene con signo (cargo negativo) y la
//     columna CARGO/ABONO dice C o A. Fechas dd/mm/aaaa como texto.
//   · Al final viene «Resumen comisiones» (con el mismo encabezado de columnas)
//     y un bloque «Saldos» diarios (monto | fecha): NO son movimientos.
//   · El xlsx de Santander usa etiquetas con prefijo («<x:row>», «<x:c>»):
//     exceljs no lo abre. Por eso se lee con jszip y un lector propio.
// También acepta CSV (separado por ; o ,) y la variante con columnas CARGO y
// ABONO separadas.
// ============================================================================

import JSZip from 'jszip'

export type FilaCartola = {
  fecha: string            // AAAA-MM-DD
  glosa: string
  monto: number            // + abono, − cargo
  num_doc: string | null
  sucursal: string | null
}

export type EncabezadoCartola = {
  cuenta: string | null
  numero: number | null
  desde: string | null
  hasta: string | null
  saldo_inicial: number | null
  saldo_final: number | null
}

export type CartolaLeida = {
  encabezado: EncabezadoCartola
  filas: FilaCartola[]
  advertencias: string[]
}

export class CartolaIlegible extends Error {}

// ── Utilidades ──────────────────────────────────────────────────────────────

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')
const norm = (s: string) => sinTildes(String(s ?? '')).toUpperCase().replace(/\s+/g, ' ').trim()

/** «1.234.567», «-1.234.567», «$ 1.234.567,50», «1234567» o número → número. */
export function leerMonto(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  let s = String(v ?? '').trim()
  if (!s) return null
  let negativo = false
  if (/^\(.*\)$/.test(s)) { negativo = true; s = s.slice(1, -1) }
  s = s.replace(/[$\s]/g, '')
  if (s.startsWith('-')) { negativo = !negativo; s = s.slice(1) }
  if (s.endsWith('-')) { negativo = !negativo; s = s.slice(0, -1) }
  if (!/^[\d.,]+$/.test(s)) return null
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.')
  else if (s.includes(',')) s = /,\d{3}$/.test(s) && !/,\d{1,2}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  return negativo ? -n : n
}

/** dd/mm/aaaa, dd-mm-aaaa, aaaa-mm-dd o número de serie de Excel → AAAA-MM-DD. */
export function leerFecha(v: unknown): string | null {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000)
    return d.toISOString().slice(0, 10)
  }
  const s = String(v ?? '').trim()
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s)
  if (m) return valida(Number(m[3]), Number(m[2]), Number(m[1]))
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (m) return valida(Number(m[1]), Number(m[2]), Number(m[3]))
  if (/^\d{5}$/.test(s)) return leerFecha(Number(s))
  return null
}
function valida(a: number, me: number, d: number): string | null {
  if (me < 1 || me > 12 || d < 1 || d > 31 || a < 2000 || a > 2100) return null
  const f = new Date(Date.UTC(a, me - 1, d))
  if (f.getUTCMonth() !== me - 1) return null
  return f.toISOString().slice(0, 10)
}

/** Huella SHA-256 del archivo (hex). */
export async function huellaArchivo(datos: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', datos)
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

// ── Lectores de archivo → matriz de celdas ─────────────────────────────────

const entidades: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function desescapar(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (t, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    return entidades[e] ?? t
  })
}
const textos = (xml: string) => Array.from(xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)).map((m) => desescapar(m[1])).join('')
const colIndice = (ref: string) => ref.replace(/\d+/g, '').split('').reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

/** xlsx → filas de celdas (texto o número). Tolera etiquetas con prefijo (Santander). */
export async function leerXlsx(datos: ArrayBuffer): Promise<(string | number)[][]> {
  const zip = await JSZip.loadAsync(datos)
  const nombres = Object.keys(zip.files)
  const ss = nombres.find((n) => /(^|\/)sharedStrings\.xml$/i.test(n))
  const compartidos: string[] = []
  if (ss) {
    const xml = await zip.file(ss)!.async('string')
    for (const m of Array.from(xml.matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g))) compartidos.push(textos(m[1]))
  }
  const hojas = nombres.filter((n) => /worksheets\/[^/]+\.xml$/i.test(n)).sort()
  if (!hojas.length) throw new CartolaIlegible('El Excel no tiene hojas.')
  const xml = await zip.file(hojas[0])!.async('string')
  const filas: (string | number)[][] = []
  for (const rm of Array.from(xml.matchAll(/<(?:\w+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?row>/g))) {
    const fila: (string | number)[] = []
    for (const cm of Array.from(rm[1].matchAll(/<(?:\w+:)?c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g))) {
      const attrs = cm[1]; const cuerpo = cm[2] ?? ''
      const ref = /\br="([A-Z]+)\d*"/.exec(attrs)?.[1]
      const tipo = /\bt="(\w+)"/.exec(attrs)?.[1]
      const v = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(cuerpo)?.[1]
      let valor: string | number = ''
      if (tipo === 's' && v != null) valor = compartidos[Number(v)] ?? ''
      else if (tipo === 'inlineStr') valor = textos(cuerpo)
      else if (tipo === 'str' || tipo === 'e') valor = desescapar(v ?? '')
      else if (tipo === 'b') valor = v === '1' ? 'VERDADERO' : 'FALSO'
      else if (v != null && v !== '') valor = Number.isFinite(Number(v)) ? Number(v) : desescapar(v)
      const i = ref ? colIndice(ref) : fila.length
      while (fila.length < i) fila.push('')
      fila[i] = valor
    }
    filas.push(fila)
  }
  return filas
}

/** CSV (;, , o tab) con comillas → filas. */
export function leerCsv(texto: string): string[][] {
  const t = texto.replace(/^﻿/, '')
  const primera = t.split(/\r?\n/, 1)[0] ?? ''
  const sep = [';', '\t', ','].map((s) => [s, primera.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const filas: string[][] = []
  let fila: string[] = []; let campo = ''; let comillas = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (comillas) {
      if (c === '"' && t[i + 1] === '"') { campo += '"'; i++ }
      else if (c === '"') comillas = false
      else campo += c
    } else if (c === '"') comillas = true
    else if (c === sep) { fila.push(campo); campo = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      fila.push(campo); filas.push(fila); fila = []; campo = ''
    } else campo += c
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila) }
  return filas
}

function decodificarTexto(datos: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8').decode(datos)
  // Excel en Windows guarda el CSV en latin-1: si hay caracteres rotos, se relee.
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(datos) : utf8
}

// ── Matriz → cartola ────────────────────────────────────────────────────────

type Columnas = { monto?: number; cargo?: number; abono?: number; glosa: number; fecha: number; doc?: number; sucursal?: number; ca?: number }

function buscarColumnas(fila: (string | number)[]): Columnas | null {
  const t = fila.map((c) => norm(String(c)))
  const idx = (pred: (s: string) => boolean) => { const i = t.findIndex(pred); return i >= 0 ? i : undefined }
  const fecha = idx((s) => s === 'FECHA' || s.startsWith('FECHA'))
  const glosa = idx((s) => s.startsWith('DESCRIPCION') || s === 'DETALLE' || s.startsWith('GLOSA') || s === 'MOVIMIENTO')
  if (fecha === undefined || glosa === undefined) return null
  const monto = idx((s) => s === 'MONTO' || s === 'MONTO ($)')
  const cargo = idx((s) => s.startsWith('CARGO') && !s.includes('/') || s.startsWith('GIRO') || s === 'DEBE')
  const abono = idx((s) => s.startsWith('ABONO') || s.startsWith('DEPOSITO') || s === 'HABER')
  if (monto === undefined && (cargo === undefined || abono === undefined)) return null
  return {
    monto, cargo: monto === undefined ? cargo : undefined, abono: monto === undefined ? abono : undefined,
    glosa, fecha,
    doc: idx((s) => s.startsWith('N° DOC') || s.startsWith('NO DOC') || s.startsWith('N DOC') || s.startsWith('NRO') || s.includes('DOCUMENTO')),
    sucursal: idx((s) => s.startsWith('SUCURSAL') || s.startsWith('OFICINA')),
    ca: idx((s) => s === 'CARGO/ABONO' || s === 'C/A' || s === 'TIPO'),
  }
}

function despuesDeDosPuntos(celda: string): string {
  const i = celda.indexOf(':')
  return i >= 0 ? celda.slice(i + 1).trim() : ''
}

export function interpretarMatriz(m: (string | number)[][]): CartolaLeida {
  const enc: EncabezadoCartola = { cuenta: null, numero: null, desde: null, hasta: null, saldo_inicial: null, saldo_final: null }
  const advertencias: string[] = []
  let cols: Columnas | null = null
  let inicio = -1
  for (let r = 0; r < m.length; r++) {
    const fila = m[r]
    for (const celda of fila) {
      const s = String(celda ?? ''); const n = norm(s)
      if (!enc.cuenta && /CUENTA( CORRIENTE)? N/.test(n) && s.includes(':')) enc.cuenta = despuesDeDosPuntos(s) || null
      else if (enc.numero == null && n.startsWith('NUMERO CARTOLA')) enc.numero = Number(despuesDeDosPuntos(s)) || null
      else if (!enc.desde && n.startsWith('FECHA DESDE')) enc.desde = leerFecha(despuesDeDosPuntos(s))
      else if (!enc.hasta && n.startsWith('FECHA HASTA')) enc.hasta = leerFecha(despuesDeDosPuntos(s))
    }
    const t = fila.map((c) => norm(String(c)))
    const iIni = t.indexOf('SALDO INICIAL'); const iFin = t.indexOf('SALDO FINAL')
    if ((iIni >= 0 || iFin >= 0) && m[r + 1]) {
      if (iIni >= 0) enc.saldo_inicial = leerMonto(m[r + 1][iIni])
      if (iFin >= 0) enc.saldo_final = leerMonto(m[r + 1][iFin])
    }
    if (!cols) {
      const c = buscarColumnas(fila)
      if (c) { cols = c; inicio = r + 1; break }
    }
  }
  if (!cols) throw new CartolaIlegible('No se encontró la tabla de movimientos (columnas FECHA, DESCRIPCIÓN y MONTO o CARGO/ABONO).')

  const filas: FilaCartola[] = []
  let descartadas = 0
  for (let r = inicio; r < m.length; r++) {
    const fila = m[r]
    const t = fila.map((c) => norm(String(c)))
    // Fin del detalle: «Resumen comisiones» (su propia tabla, ya cobradas en el
    // detalle), se repite el encabezado o empieza el bloque de saldos diarios.
    if (buscarColumnas(fila) || t[0] === 'SALDOS' || t[0].startsWith('RESUMEN COMISIONES')
      || t.some((s) => s === 'SALDOS DIARIOS')) break
    const fecha = leerFecha(fila[cols.fecha])
    if (!fecha) { if (t.some(Boolean)) descartadas++; continue }
    let monto: number | null
    if (cols.monto !== undefined) {
      monto = leerMonto(fila[cols.monto])
      if (monto != null && cols.ca !== undefined) {
        const ca = t[cols.ca]
        if (ca === 'C' || ca.startsWith('CARGO')) monto = -Math.abs(monto)
        else if (ca === 'A' || ca.startsWith('ABONO')) monto = Math.abs(monto)
      }
    } else {
      const c = leerMonto(fila[cols.cargo!]) ?? 0
      const a = leerMonto(fila[cols.abono!]) ?? 0
      monto = Math.abs(a) - Math.abs(c)
    }
    if (monto == null || monto === 0) { descartadas++; continue }
    const doc = cols.doc !== undefined ? String(fila[cols.doc] ?? '').trim() : ''
    filas.push({
      fecha,
      glosa: String(fila[cols.glosa] ?? '').replace(/\s+/g, ' ').trim(),
      monto: Math.round(monto * 100) / 100,
      num_doc: doc && doc !== '0' ? doc : null,
      sucursal: cols.sucursal !== undefined ? (String(fila[cols.sucursal] ?? '').trim() || null) : null,
    })
  }
  if (!filas.length) throw new CartolaIlegible('La cartola no trae movimientos.')
  if (descartadas) advertencias.push(`${descartadas} línea(s) sin fecha o sin monto no se consideraron.`)
  if (!enc.desde) enc.desde = filas.reduce((a, f) => (f.fecha < a ? f.fecha : a), filas[0].fecha)
  if (!enc.hasta) enc.hasta = filas.reduce((a, f) => (f.fecha > a ? f.fecha : a), filas[0].fecha)
  return { encabezado: enc, filas, advertencias }
}

/** Lee el archivo subido (xlsx o csv) y devuelve la cartola y su huella. */
export async function leerCartola(nombre: string, datos: ArrayBuffer): Promise<CartolaLeida & { huella: string }> {
  const huella = await huellaArchivo(datos)
  const bytes = new Uint8Array(datos.slice(0, 4))
  const esZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  if (/\.xls$/i.test(nombre) && !esZip) {
    throw new CartolaIlegible('El formato .xls antiguo no se puede leer: ábralo en Excel y guárdelo como .xlsx o CSV.')
  }
  const matriz = esZip ? await leerXlsx(datos) : leerCsv(decodificarTexto(datos))
  return { ...interpretarMatriz(matriz), huella }
}
