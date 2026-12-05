// Lectura de cartolas (MIG761). Datos INVENTADOS: el repositorio es público.
import { describe, it, expect } from 'vitest'
import JSZip from 'jszip'
import { leerCartola, leerMonto, leerFecha, leerCsv, interpretarMatriz, CartolaIlegible } from './cartola-parser'

/** Arma un xlsx igual al de Santander: etiquetas con prefijo «x:» y textos compartidos. */
async function xlsxComoSantander(filas: (string | number)[][]): Promise<ArrayBuffer> {
  const textos: string[] = []
  const idx = (s: string) => { let i = textos.indexOf(s); if (i < 0) { i = textos.length; textos.push(s) } return i }
  const col = (i: number) => String.fromCharCode(65 + i)
  const xmlFilas = filas.map((f, r) => `<x:row r="${r + 1}">${f.map((v, c) =>
    typeof v === 'number'
      ? `<x:c r="${col(c)}${r + 1}"><x:v>${v}</x:v></x:c>`
      : `<x:c r="${col(c)}${r + 1}" t="s"><x:v>${idx(v)}</x:v></x:c>`).join('')}</x:row>`).join('')
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
  zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="utf-8"?><x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheets><x:sheet name="Cartola" sheetId="2"/></x:sheets></x:workbook>')
  zip.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="utf-8"?><x:sst xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${textos.map((t) => `<x:si><x:t>${t.replace(/&/g, '&amp;')}</x:t></x:si>`).join('')}</x:sst>`)
  zip.file('xl/worksheets/sheet.xml', `<?xml version="1.0" encoding="utf-8"?><x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${xmlFilas}</x:sheetData></x:worksheet>`)
  const u8 = await zip.generateAsync({ type: 'uint8array' })
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer
}

const CARTOLA: (string | number)[][] = [
  ['Cartolas históricas de Cuentas Corrientes'],
  ['Empresa:', 'EMPRESA DE PRUEBA LTDA'],
  ['Datos cuenta'],
  ['Cuenta Corriente N°: 0-000-0000000-0', '', 'Moneda: PESOS DE CHILE'],
  ['Número cartola: 12', '', 'Fecha desde: 01/11/2026', 'Fecha hasta: 30/11/2026'],
  ['Saldos'],
  ['SALDO INICIAL', 'DEPÓSITOS', 'OTROS ABONOS', 'CHEQUES', 'OTROS CARGOS', 'IMPUESTOS', 'SALDO FINAL'],
  [1000000, 0, 2000000, 0, -250000, 0, 2750000],
  ['Detalle movimientos'],
  ['MONTO', 'DESCRIPCIÓN MOVIMIENTO', '', 'FECHA', 'N° DOCUMENTO', 'SUCURSAL', '', 'CARGO/ABONO'],
  [1000000, '0111111111 Transf. CLIENTE UNO SPA', '', '03/11/2026', 1234, 'Agustinas', '', 'A'],
  [500000, '0111111111 PAGO PROVEEDOR CLIENTE', '', '03/11/2026', 0, 'G.Finanzas', '', 'A'],
  [500000, '0111111111 PAGO PROVEEDOR CLIENTE', '', '03/11/2026', 0, 'G.Finanzas', '', 'A'],
  [-250000, 'OC 12345 PROVEEDOR & CIA', '', '05/11/2026', 998877, 'OPER. CENTRALES', '', 'C'],
  ['Resumen comisiones', 'Resumen comisiones'],
  ['MONTO', 'DESCRIPCIÓN MOVIMIENTO', '', 'FECHA', 'N° DOCUMENTO', 'SUCURSAL', '', 'CARGO/ABONO'],
  ['Saldos'],
  [2000000, '03/11/2026'],
  [2750000, '05/11/2026'],
]

describe('cartola Santander (xlsx con prefijo x:)', () => {
  it('lee encabezado, movimientos y corta antes de los saldos diarios', async () => {
    const r = await leerCartola('cartola.xlsx', await xlsxComoSantander(CARTOLA))
    expect(r.encabezado).toEqual({
      cuenta: '0-000-0000000-0', numero: 12, desde: '2026-11-01', hasta: '2026-11-30',
      saldo_inicial: 1000000, saldo_final: 2750000,
    })
    expect(r.filas).toHaveLength(4)
    expect(r.filas[0]).toEqual({ fecha: '2026-11-03', glosa: '0111111111 Transf. CLIENTE UNO SPA', monto: 1000000, num_doc: '1234', sucursal: 'Agustinas' })
    // Dos líneas idénticas se conservan (la base las distingue por su orden).
    expect(r.filas[1]).toEqual(r.filas[2])
    expect(r.filas[1].num_doc).toBeNull()
    expect(r.filas[3]).toMatchObject({ monto: -250000, glosa: 'OC 12345 PROVEEDOR & CIA', num_doc: '998877' })
    expect(r.huella).toMatch(/^[0-9a-f]{64}$/)
    expect(r.advertencias).toEqual([])
    // Cuadra: saldo inicial + movimientos = saldo final.
    const suma = r.filas.reduce((a, f) => a + f.monto, 0)
    expect(r.encabezado.saldo_inicial! + suma).toBe(r.encabezado.saldo_final)
  })

  it('la columna C/A manda sobre el signo', () => {
    const m = [['MONTO', 'DESCRIPCIÓN MOVIMIENTO', 'FECHA', 'CARGO/ABONO'], [5000, 'COMISION', '01/12/2026', 'C']]
    expect(interpretarMatriz(m).filas[0].monto).toBe(-5000)
  })

  it('sin tabla de movimientos avisa claro', () => {
    expect(() => interpretarMatriz([['hola'], ['mundo']])).toThrow(CartolaIlegible)
  })
})

describe('CSV', () => {
  it('con ; y columnas Cargo/Abono separadas, montos a la chilena', async () => {
    const csv = 'Fecha;Detalle;N° Documento;Cargo;Abono;Saldo\r\n02-12-2026;"TRANSF; CLIENTE DOS";;;"1.250.000";9.000.000\r\n03-12-2026;COMISION MANTENCION;55;12.500;;8.987.500\r\n'
    const buf = new TextEncoder().encode(csv)
    const r = await leerCartola('cartola.csv', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
    expect(r.filas).toEqual([
      { fecha: '2026-12-02', glosa: 'TRANSF; CLIENTE DOS', monto: 1250000, num_doc: null, sucursal: null },
      { fecha: '2026-12-03', glosa: 'COMISION MANTENCION', monto: -12500, num_doc: '55', sucursal: null },
    ])
    expect(r.encabezado.desde).toBe('2026-12-02')
    expect(r.encabezado.hasta).toBe('2026-12-03')
  })

  it('separa comillas y saltos de línea', () => {
    expect(leerCsv('a,b\n"x, y",z\n')).toEqual([['a', 'b'], ['x, y', 'z']])
  })
})

describe('montos y fechas', () => {
  it.each([
    ['1.234.567', 1234567], ['-1.234.567', -1234567], ['$ 1.234.567', 1234567], ['1.234,50', 1234.5],
    ['(5.000)', -5000], ['5.000-', -5000], ['1234567', 1234567], [987, 987], ['abc', null], ['', null],
  ])('leerMonto(%s) = %s', (e, s) => expect(leerMonto(e)).toBe(s))

  it.each([
    ['02/03/2026', '2026-03-02'], ['2-3-2026', '2026-03-02'], ['2026-03-02', '2026-03-02'],
    [46083, '2026-03-02'], ['31/02/2026', null], ['hola', null],
  ])('leerFecha(%s) = %s', (e, s) => expect(leerFecha(e)).toBe(s))
})

describe('.xls antiguo', () => {
  it('pide guardarlo como xlsx', async () => {
    const buf = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4]).buffer
    await expect(leerCartola('viejo.xls', buf)).rejects.toThrow(/xlsx o CSV/)
  })
})
