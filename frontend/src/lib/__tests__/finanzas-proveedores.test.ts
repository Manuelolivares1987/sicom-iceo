import { describe, expect, it } from 'vitest'
import { avisosOrigen, estadoPlazo, evaluarCruce, plazoVence, type HechosCruce } from '../finanzas-proveedores'

// Los mismos casos que database/tests/finanzas_proveedores_sii.sql (T01, T04):
// la regla vive en la base (fn_sii_calcular_cruce / fn_sii_plazo_vence) y aquí.

describe('plazo legal: 8 días corridos desde la recepción en el SII', () => {
  it('cuenta sábado y domingo (días corridos, no hábiles)', () => {
    // Viernes 04-12-2026 10:00 en Chile (verano, UTC-3) → sábado 12-12 10:00.
    const v = plazoVence(new Date('2026-12-04T10:00:00-03:00'))
    expect(v.toISOString()).toBe(new Date('2026-12-12T10:00:00-03:00').toISOString())
  })

  it('llegada en fin de semana: también corre', () => {
    const v = plazoVence(new Date('2026-12-05T23:30:00-03:00')) // sábado en la noche
    expect(v.toISOString()).toBe(new Date('2026-12-13T23:30:00-03:00').toISOString())
  })

  it('el cambio de horario (06-09-2026) no corre el plazo una hora', () => {
    const v = plazoVence(new Date('2026-09-01T10:00:00-04:00'))
    expect(v.toISOString()).toBe(new Date('2026-09-09T10:00:00-03:00').toISOString())
  })

  it('cruza fin de mes y año', () => {
    const v = plazoVence(new Date('2026-12-28T08:15:00-03:00'))
    expect(v.toISOString()).toBe(new Date('2027-01-05T08:15:00-03:00').toISOString())
  })
})

describe('semáforo de días que quedan', () => {
  const ahora = new Date('2026-12-05T09:00:00-03:00') // sábado

  it('vence hoy → rojo con la hora', () => {
    const e = estadoPlazo('2026-12-05T18:30:00-03:00', ahora)
    expect(e).toMatchObject({ nivel: 'hoy', tono: 'rojo', diasRestantes: 0 })
    expect(e.etiqueta).toBe('Vence hoy a las 18:30')
  })

  it('vence mañana (domingo) → rojo', () => {
    expect(estadoPlazo('2026-12-06T00:10:00-03:00', ahora)).toMatchObject({ nivel: 'manana', tono: 'rojo', diasRestantes: 1 })
  })

  it('2-3 días → ámbar; más → verde', () => {
    expect(estadoPlazo('2026-12-08T10:00:00-03:00', ahora)).toMatchObject({ nivel: 'pronto', tono: 'ambar', diasRestantes: 3 })
    expect(estadoPlazo('2026-12-12T10:00:00-03:00', ahora)).toMatchObject({ nivel: 'holgado', tono: 'verde', diasRestantes: 7 })
  })

  it('ya pasó → vencido (aceptación tácita)', () => {
    const e = estadoPlazo('2026-12-05T08:59:00-03:00', ahora)
    expect(e.nivel).toBe('vencido')
    expect(e.etiqueta).toBe('Venció el 05-12')
  })

  it('sin fecha de recepción', () => {
    expect(estadoPlazo(null, ahora).nivel).toBe('sin_fecha')
  })

  it('cerca de medianoche cuenta el día de Chile, no el UTC', () => {
    // 23:00 del sábado en Chile = 02:00 UTC del domingo.
    const noche = new Date('2026-12-05T23:00:00-03:00')
    expect(estadoPlazo('2026-12-06T22:00:00-03:00', noche).nivel).toBe('manana')
  })
})

describe('cruce factura ↔ OC ↔ recepción, en palabras', () => {
  const oc = (p: Partial<HechosCruce>): HechosCruce => ({
    via: 'referencia', ref_oc: 99001, num_oc: 99001, oc_estado: 'AP', oc_neto: 1_000_000,
    oc_otro_proveedor: false, facturado_otras: 0, recibido_valor: 1_000_000, recepcion_sicom: null,
    oc_abiertas_proveedor: 0, base: 1_000_000, ...p,
  })

  it('calza con OC y recepción en Softland', () => {
    expect(evaluarCruce(oc({}))).toEqual({ estado: 'calza', razon: 'Calza con OC 99001 y recepción en Softland' })
  })

  it('calza con recepción de bodega en SICOM (fecha)', () => {
    const r = evaluarCruce(oc({ num_oc: 1234, recibido_valor: 0, recepcion_sicom: { fecha: '2026-12-03' } }))
    expect(r).toEqual({ estado: 'calza', razon: 'Calza con OC 1234 y recepción del 03-12' })
  })

  it('dentro de la tolerancia de ±1 % sigue calzando', () => {
    expect(evaluarCruce(oc({ base: 1_009_000 })).estado).toBe('calza')
  })

  it('monto 8 % mayor que la OC', () => {
    expect(evaluarCruce(oc({ num_oc: 99002, oc_neto: 500_000, base: 540_000, recibido_valor: 500_000 })))
      .toEqual({ estado: 'diferencia', razon: 'Monto 8 % mayor que la OC 99002' })
  })

  it('con otras facturas a la misma OC se pasa', () => {
    expect(evaluarCruce(oc({ base: 600_000, facturado_otras: 600_000 })).razon)
      .toBe('Con otras facturas, la OC 99001 queda facturada 20 % de más')
  })

  it('factura parcial con recepción → calza y lo dice', () => {
    expect(evaluarCruce(oc({ base: 500_000, recibido_valor: 500_000 })).razon)
      .toBe('Calza con OC 99001 (factura parcial: 50 % de la OC) y recepción en Softland')
  })

  it('sin recepción', () => {
    expect(evaluarCruce(oc({ num_oc: 99004, oc_neto: 300_000, base: 300_000, recibido_valor: 0 })))
      .toEqual({ estado: 'diferencia', razon: 'Calza con OC 99004, pero no hay recepción registrada' })
  })

  it('recepción parcial', () => {
    expect(evaluarCruce(oc({ recibido_valor: 600_000 })).razon).toBe('OC 99001 recibida solo en 60 % de lo facturado')
  })

  it('OC de otro proveedor', () => {
    expect(evaluarCruce(oc({ num_oc: 99003, oc_otro_proveedor: true })).razon).toBe('La OC 99003 es de otro proveedor')
  })

  it('OC no aprobada', () => {
    expect(evaluarCruce(oc({ oc_estado: 'PE' })).razon).toBe('La OC 99001 no está aprobada en Softland')
  })

  it('sin OC', () => {
    expect(evaluarCruce(oc({ via: null, ref_oc: null, num_oc: null, oc_abiertas_proveedor: 0 })))
      .toEqual({ estado: 'sin_oc', razon: 'Sin OC' })
    expect(evaluarCruce(oc({ via: null, ref_oc: null, num_oc: null, oc_abiertas_proveedor: 3 })).razon)
      .toBe('Sin OC: el proveedor tiene 3 OC aprobadas y ninguna calza con este monto')
    expect(evaluarCruce(oc({ via: null, ref_oc: 777, num_oc: null })).razon)
      .toBe('Cita la OC 777, pero esa OC no está en Softland')
  })
})

describe('origen: facturas que solo están en el SII (MIG767)', () => {
  it('solo en el SII y sin XML: los tres avisos', () => {
    expect(avisosOrigen({ en_softland: false, tiene_xml: false, cruce: { via: 'monto' } }).map((a) => a.texto)).toEqual([
      'Solo en el SII: no llegó a Softland',
      'Sin XML: pídela al proveedor o descárgala del SII',
      'Cruce aproximado, sin XML (por RUT del proveedor y monto)',
    ])
  })

  it('solo en el SII es rojo; sin XML es ámbar', () => {
    const a = avisosOrigen({ en_softland: false, tiene_xml: false, cruce: null })
    expect(a[0].tono).toBe('rojo')
    expect(a[1].tono).toBe('ambar')
  })

  it('en Softland y con XML: sin avisos', () => {
    expect(avisosOrigen({ en_softland: true, tiene_xml: true, cruce: { via: 'referencia' } })).toEqual([])
  })

  it('sin datos de Softland (null) no acusa «solo en el SII»', () => {
    expect(avisosOrigen({ en_softland: null, tiene_xml: true })).toEqual([])
  })

  it('la factura sin XML igual cruza por RUT + monto y calza (aproximado)', () => {
    const h: HechosCruce = {
      via: 'monto', ref_oc: null, num_oc: 4321, oc_estado: 'AP', oc_neto: 300_000, oc_otro_proveedor: false,
      facturado_otras: 0, recibido_valor: 300_000, recepcion_sicom: null, oc_abiertas_proveedor: 1, base: 300_000,
    }
    expect(evaluarCruce(h)).toEqual({ estado: 'calza', razon: 'Calza con OC 4321 y recepción en Softland' })
    expect(avisosOrigen({ tiene_xml: false, en_softland: false, cruce: h }).at(-1)?.texto).toMatch(/Cruce aproximado/)
  })
})

describe('XML que no coincide con el SII (MIG772)', () => {
  it('avisa en rojo con el total del XML; los montos son los del SII', () => {
    const a = avisosOrigen({ en_softland: true, tiene_xml: true, cruce: { via: 'referencia' }, xml_no_coincide: true, xml_total: 150_000 })
    expect(a).toHaveLength(1)
    expect(a[0].tono).toBe('rojo')
    expect(a[0].texto).toMatch(/^XML no coincide con el SII \(el XML dice \$150\.000\): se usan los montos del SII$/)
  })
  it('sin diferencia no avisa', () => {
    expect(avisosOrigen({ en_softland: true, tiene_xml: true, cruce: { via: 'referencia' }, xml_no_coincide: false })).toEqual([])
  })
})
