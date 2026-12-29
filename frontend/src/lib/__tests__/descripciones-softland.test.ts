import { describe, expect, it } from 'vitest'
import { codigosSoftland, textoSoftland } from '../descripciones-softland'

const DESC = { ACTUAL: 'FILTRO ORIGINAL-1/ALTERNATIVO-A', VIEJO: 'NO USAR = ACTUAL' }

describe('descripciones de Softland', () => {
  it('une cada código con su descripción aunque venga con espacios o minúsculas', () => {
    expect(codigosSoftland({ cod_softland: ' actual ', cods_equivalentes: null }, DESC))
      .toEqual([{ cod: 'ACTUAL', descripcion: DESC.ACTUAL, equivalente: false, noUsar: false }])
  })

  it('agrega los equivalentes sin repetir el propio y marca los que no se deben usar', () => {
    const r = codigosSoftland({ cod_softland: 'ACTUAL', cods_equivalentes: ['ACTUAL', 'VIEJO', 'OTRO'] }, DESC)
    expect(r.map((c) => [c.cod, c.equivalente, c.noUsar])).toEqual([['ACTUAL', false, false], ['VIEJO', true, true], ['OTRO', true, false]])
    expect(r[2].descripcion).toBeNull()
  })

  it('para Excel deja una línea por código con descripción y nada si no hay', () => {
    expect(textoSoftland({ cod_softland: 'ACTUAL', cods_equivalentes: ['VIEJO', 'OTRO'] }, DESC))
      .toBe('FILTRO ORIGINAL-1/ALTERNATIVO-A\nEquivalente VIEJO: NO USAR = ACTUAL\nEquivalente OTRO: sin descripción en Softland')
    expect(textoSoftland({ cod_softland: 'ACTUAL', cods_equivalentes: null }, null)).toBe('No se pudo leer la descripción')
    expect(textoSoftland({ cod_softland: null, cods_equivalentes: null }, DESC)).toBeNull()
  })
})
