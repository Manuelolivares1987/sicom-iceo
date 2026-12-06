// Bandeja y archivo para Softland (MIG762). Datos inventados.
import { describe, it, expect } from 'vitest'
import { agrupar, columnaDe, diferencia, pctConciliado, type MovimientoAbierto } from '@/lib/services/conciliacion'
import { armarArchivoSoftland, COLUMNAS, neutralizarFormula, nombreArchivoSoftland, type LineaExportada } from './formato-softland-provisional'
import { glosaNormalizada } from '@/components/finanzas/conciliacion-modales'

const mov = (estado: MovimientoAbierto['estado'], confianza?: 'exacta' | 'alta' | 'media' | 'pista' | 'softland') =>
  ({ estado, sugerencia: confianza ? { confianza, motor: 'x', razon: 'r', lineas: [] } : null })

describe('las 3 columnas', () => {
  it('solo lo exacto queda listo para confirmar', () => {
    expect(columnaDe(mov('sugerido', 'exacta'))).toBe('listos')
    expect(columnaDe(mov('sugerido', 'alta'))).toBe('revisar')
    expect(columnaDe(mov('sugerido', 'media'))).toBe('revisar')
    expect(columnaDe(mov('pendiente', 'pista'))).toBe('sin_pista')
    expect(columnaDe(mov('pendiente'))).toBe('sin_pista')
  })
  it('lo ya registrado en Softland va aparte: nunca al lote de exactas ni a revisar (MIG770)', () => {
    expect(columnaDe(mov('sugerido', 'softland'))).toBe('ya_softland')
    expect(columnaDe(mov('pendiente', 'softland'))).toBe('sin_pista')
  })
  it('agrupa', () => {
    const g = agrupar([mov('sugerido', 'exacta'), mov('pendiente'), mov('sugerido', 'alta'), mov('sugerido', 'exacta'), mov('sugerido', 'softland')])
    expect([g.listos.length, g.ya_softland.length, g.revisar.length, g.sin_pista.length]).toEqual([2, 1, 1, 1])
  })
})

describe('cuadre y porcentaje', () => {
  it('diferencia entre el movimiento y lo aplicado', () => {
    expect(diferencia(-1000, [{ monto: 600 }, { monto: 400 }])).toBe(0)
    expect(diferencia(1000, [{ monto: 600 }])).toBe(400)
    expect(diferencia(1000, [{ monto: 1200 }])).toBe(-200)
  })
  it('% conciliado sin contar lo ignorado', () => {
    expect(pctConciliado({ n_total: 10, n_conciliados: 6, n_ignorados: 2 })).toBe(75)
    expect(pctConciliado({ n_total: 0, n_conciliados: 0, n_ignorados: 0 })).toBe(0)
  })
  it('glosa normalizada igual que la base (fn_banco_glosa_norm)', () => {
    expect(glosaNormalizada('0763615715 PAGO PROVEEDOR ALBATROS')).toBe('PAGO PROVEEDOR ALBATROS')
    expect(glosaNormalizada('DEP EFECTIVO SUCURSAL 0042')).toBe('DEP EFECTIVO SUCURSAL')
  })
})

describe('archivo para Softland (formato provisional)', () => {
  const l: LineaExportada = {
    id: '1', fecha: '2026-12-03', cuenta_banco: '1-1-01-02', cuenta_corriente: '0-000-0000000-0', sentido: 'abono',
    destino: 'cxc', cod_aux: '11111111', rut: '11.111.111-1', nombre: 'CLIENTE; UNO', tipo_doc: 'V1', folio: 9001,
    cuenta_contable: null, monto: 1190000, glosa: 'TRANSF "CLIENTE"', glosa_linea: null, doc_banco: '1234',
  }
  it('CSV con BOM, ; y columnas claras', () => {
    const csv = armarArchivoSoftland([l])
    expect(csv.startsWith('﻿')).toBe(true)
    const [cab, fila] = csv.slice(1).trim().split('\r\n')
    expect(cab.split(';')).toEqual(COLUMNAS.map((c) => c.titulo))
    expect(cab).toContain('Fecha;Cuenta banco')
    expect(fila).toContain('03/12/2026;1-1-01-02')
    expect(fila).toContain('"CLIENTE; UNO"')
    expect(fila).toContain('"TRANSF ""CLIENTE"""')
    expect(fila).toContain(';V1;9001;1-1-04;1190000;')
  })
  it('texto que Excel tomaría como fórmula sale neutralizado; los montos negativos no', () => {
    const malo: LineaExportada = { ...l, sentido: 'cargo', nombre: '@SUM(1+1)', glosa: '=HYPERLINK("http://x","clic")',
                                   glosa_linea: null, doc_banco: '+56912345678', monto: -5000 }
    const fila = armarArchivoSoftland([malo]).slice(1).trim().split('\r\n')[1]
    expect(fila).toContain(";'@SUM(1+1);")
    expect(fila).toContain(`;"'=HYPERLINK(""http://x"",""clic"")";`)
    expect(fila).toContain(";'+56912345678")
    expect(fila).toContain(';-5000;')
    expect(neutralizarFormula('-1')).toBe("'-1")
    expect(neutralizarFormula(-1)).toBe('-1')
    expect(neutralizarFormula('1-1-04')).toBe('1-1-04')
  })
  it('nombre del archivo dice provisional', () => {
    expect(nombreArchivoSoftland(new Date('2026-12-05T12:00:00Z'))).toBe('softland-conciliacion-2026-12-05-provisional.csv')
  })
})
