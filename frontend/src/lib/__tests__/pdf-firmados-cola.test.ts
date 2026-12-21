import { describe, expect, test } from 'vitest'
import { siguienteFirmadoSinPdf } from '@/lib/enex/pdf-firmados-cola'

describe('cola de PDF firmados', () => {
  test('toma el primero no intentado y salta los que ya se intentaron', () => {
    const p = [{ ejecucion_id: 'a' }, { ejecucion_id: 'b' }]
    expect(siguienteFirmadoSinPdf(p, new Set())?.ejecucion_id).toBe('a')
    expect(siguienteFirmadoSinPdf(p, new Set(['a']))?.ejecucion_id).toBe('b')
  })
  test('sin pendientes o todos intentados no devuelve nada', () => {
    expect(siguienteFirmadoSinPdf([], new Set())).toBeNull()
    expect(siguienteFirmadoSinPdf([{ ejecucion_id: 'a' }], new Set(['a']))).toBeNull()
  })
})
