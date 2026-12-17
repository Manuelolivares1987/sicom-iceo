import { describe, expect, test } from 'vitest'
import { conId, faltantesBloqueos } from '@/lib/inicio-seguro/bloqueos'

const completo = { id: 'x', energia: 'electrica', punto: 'Tablero TG-1', fotoBloqueo: 'a', fotoCero: 'b' }

describe('faltantesBloqueos', () => {
  test('bloqueo completo: no falta nada', () => {
    expect(faltantesBloqueos([completo])).toEqual([])
  })

  // Faena 16-12-2026: dos bloqueos con sus 4 fotos y el punto vacío decían
  // «falta: los bloqueos con sus 2 fotos».
  test('con todas las fotos y sin el punto, reclama el punto y no las fotos', () => {
    const r = faltantesBloqueos([{ ...completo, punto: '' }, { ...completo, punto: '  ' }])
    expect(r.map((x) => x.texto)).toEqual(['bloqueo 1: escribir dónde está el bloqueo', 'bloqueo 2: escribir dónde está el bloqueo'])
    expect(r.every((x) => x.campo === 'punto')).toBe(true)
  })

  test('nombra la foto exacta que falta y de qué bloqueo', () => {
    const r = faltantesBloqueos([completo, { ...completo, fotoCero: undefined }])
    expect(r).toEqual([{ indice: 1, campo: 'fotoCero', texto: 'bloqueo 2: foto de energía cero (medición)' }])
  })

  test('con un solo bloqueo no lo numera', () => {
    expect(faltantesBloqueos([{ id: 'x', energia: 'electrica', punto: 'TG-1', fotoCero: 'b' }])[0].texto).toBe('foto del candado y tarjeta')
  })
})

describe('conId', () => {
  test('un borrador antiguo recibe id sin perder lo llenado; el que ya tiene lo conserva', () => {
    const { id: _, ...antiguo } = completo
    expect(conId([antiguo, completo], () => 'nuevo')).toEqual([{ ...antiguo, id: 'nuevo' }, completo])
  })
})
