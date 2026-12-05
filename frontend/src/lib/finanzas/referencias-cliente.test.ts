// Referencias HES/OC por cliente, división por HES y UF del período (espejo de MIG768). Datos inventados.
import { describe, expect, it } from 'vitest'
import {
  codigoTipo, facturaDeLinea, fechaUfPeriodo, normPatente, referenciasDeFactura, referenciasFaltan, REGLA_VACIA,
  seDividePorHes, type ReglaReferencia, type Referencia,
} from './referencias-cliente'
import { armarArchivoEstadoPago } from './formato-softland-estado-pago'

const OC: Referencia = { tipo: 'OC', numero: '4500001', fecha: '2026-10-01' }
const HES1: Referencia = { tipo: 'HES', numero: '1000001', fecha: '2026-12-02', patentes: ['AAAA-11'] }
const HES2: Referencia = { tipo: 'HES', numero: '1000002', fecha: '2026-12-03', patentes: ['bbbb 22'] }
const ocYHes: ReglaReferencia = { ...REGLA_VACIA, oc: true, hes: true, tipo_oc: '801', tipo_hes: '802' }
const porHes: ReglaReferencia = { ...ocYHes, factura_por_hes: true }
const PATENTES = ['AAAA-11', 'BBBB-22', null]

describe('regla de referencias por cliente', () => {
  it('sin regla no exige nada', () => {
    expect(referenciasFaltan(REGLA_VACIA, [], PATENTES)).toEqual([])
  })
  it('OC + HES obligatorias: dice qué falta, en orden', () => {
    expect(referenciasFaltan(ocYHes, [], PATENTES)).toEqual(['Falta el N° de OC del cliente', 'Falta la HES del cliente'])
    expect(referenciasFaltan(ocYHes, [OC], PATENTES)).toEqual(['Falta la HES del cliente'])
    expect(referenciasFaltan(ocYHes, [OC, HES1], PATENTES)).toEqual([])
  })
  it('una fila vacía del formulario no cuenta como HES', () => {
    expect(referenciasFaltan(ocYHes, [OC, { tipo: 'HES', numero: '  ', fecha: null }], PATENTES)).toEqual(['Falta la HES del cliente'])
  })
  it('contrato y posición', () => {
    const r: ReglaReferencia = { ...REGLA_VACIA, oc: true, contrato: true, posicion: true }
    expect(referenciasFaltan(r, [OC], [])).toEqual(['Falta el N° de contrato del cliente', 'OC 4500001: falta la posición'])
    expect(referenciasFaltan(r, [{ ...OC, posicion: '10' }, { tipo: 'CONTRATO', numero: 'CT-9', fecha: '2026-01-01' }], [])).toEqual([])
  })
  it('el código de tipo sale de la regla del cliente (un cliente usa 801 para ambas)', () => {
    expect(codigoTipo(ocYHes, 'HES')).toBe('802')
    expect(codigoTipo({ ...REGLA_VACIA, tipo_oc: '801', tipo_hes: '801' }, 'HES')).toBe('801')
    expect(codigoTipo(REGLA_VACIA, 'HES')).toBe('HES')
    expect(codigoTipo(REGLA_VACIA, 'CONTRATO')).toBe('803')
  })
})

describe('una factura por HES', () => {
  it('con una sola HES no se divide', () => {
    expect(seDividePorHes(porHes, [OC, HES1])).toBe(false)
    expect(referenciasFaltan(porHes, [OC, { ...HES1, patentes: [] }], PATENTES)).toEqual([])
    expect(facturaDeLinea(porHes, [OC, HES1], 'BBBB-22')).toBe(1)
  })
  it('con dos HES cada patente debe estar en exactamente una', () => {
    const sinAsignar = { ...HES2, patentes: [] }
    expect(referenciasFaltan(porHes, [OC, HES1, sinAsignar], PATENTES)).toEqual([
      'HES 1000002: diga qué patentes cubre (una factura por HES)', 'Patente BBBB22 sin HES'])
    expect(referenciasFaltan(porHes, [OC, HES1, { ...HES2, patentes: ['AAAA11', 'BBBB22'] }], PATENTES)).toEqual([
      'Patente AAAA11 está en 2 HES'])
    expect(referenciasFaltan(porHes, [OC, HES1, HES2], PATENTES)).toEqual([])
  })
  it('divide las líneas por patente (normalizada) y lo sin patente va en la primera', () => {
    const refs = [OC, HES1, HES2]
    expect(facturaDeLinea(porHes, refs, 'AAAA-11')).toBe(1)
    expect(facturaDeLinea(porHes, refs, 'BBBB-22')).toBe(2)
    expect(facturaDeLinea(porHes, refs, null)).toBe(1)
    expect(facturaDeLinea(ocYHes, refs, 'BBBB-22')).toBe(1)   // la regla no pide dividir
  })
  it('cada factura lleva las OC y SOLO su HES', () => {
    const refs = [HES1, OC, HES2]
    expect(referenciasDeFactura(porHes, refs, 2).map((r) => `${r.tipo} ${r.numero}`)).toEqual(['OC 4500001', 'HES 1000002'])
    expect(referenciasDeFactura(ocYHes, refs, 1).map((r) => r.numero)).toEqual(['4500001', '1000001', '1000002'])
  })
  it('normaliza patentes como la base', () => {
    expect(normPatente('ab-cd 12')).toBe('ABCD12')
    expect(normPatente(' - ')).toBeNull()
  })
})

describe('UF del período', () => {
  it('por defecto el último día del mes (también febrero y bisiesto)', () => {
    expect(fechaUfPeriodo('2026-11-01', null, '2026-12-05')).toBe('2026-11-30')
    expect(fechaUfPeriodo('2026-12-01', 'ultimo_dia', '2027-01-03')).toBe('2026-12-31')
    expect(fechaUfPeriodo('2026-02-01', 'ultimo_dia', '2026-03-02')).toBe('2026-02-28')
    expect(fechaUfPeriodo('2028-02-01', 'ultimo_dia', '2028-03-02')).toBe('2028-02-29')
  })
  it('primer día o día de generación según el contrato', () => {
    expect(fechaUfPeriodo('2026-11-01', 'primer_dia', '2026-12-05')).toBe('2026-11-01')
    expect(fechaUfPeriodo('2026-11-01', 'dia_generacion', '2026-12-05')).toBe('2026-12-05')
  })
})

describe('archivo para Softland con referencias', () => {
  it('agrega la factura y las referencias con su código y fecha', () => {
    const csv = armarArchivoEstadoPago([{
      estado_pago_id: 'x', cod_aux: '1', rut: '1-9', cliente: 'CLIENTE DEMO', fecha: '2026-12-06', periodo: '2026-11-01',
      contrato: 'CTR', patente: 'BBBB-22', ceco: 'EQ-02', glosa: 'Arriendo', neto: 100, iva: 19, total: 119, factura: 2, n_facturas: 2,
      referencias: [{ tipo: 'OC', codigo: '801', numero: '4500001', fecha: '2026-10-01', posicion: null },
                    { tipo: 'HES', codigo: '802', numero: '1000002', fecha: '2026-12-03', posicion: '10' }],
    }])
    const [cab, fila] = csv.replace('﻿', '').trim().split('\r\n')
    expect(cab).toContain('Factura;Ref1 tipo;Ref1 folio;Ref1 fecha;Ref1 posición;Ref2 tipo')
    expect(fila).toContain('2 de 2;801;4500001;01/10/2026;;802;1000002;03/12/2026;10;;;;')
  })
})
