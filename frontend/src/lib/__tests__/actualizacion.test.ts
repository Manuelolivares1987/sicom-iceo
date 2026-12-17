import { describe, expect, test } from 'vitest'
import { lugarAviso, puedeAplicarSola } from '@/lib/actualizacion'

const limpio = { escribio: false, dialogoAbierto: false }

describe('lugarAviso', () => {
  test('en pleno trabajo de terreno no se muestra', () => {
    for (const p of ['/m/enex/servicio/', '/m/enex/servicio', '/m/franke/carga/', '/m/taller/ot/1/']) expect(lugarAviso(p)).toBe('ninguno')
  })
  test('en las portadas va arriba, sin tapar nada', () => {
    for (const p of ['/m/enex/', '/m/enex', '/m/romeral/']) expect(lugarAviso(p)).toBe('arriba')
  })
  test('en la oficina es flotante', () => expect(lugarAviso('/dashboard/enex/')).toBe('flotante'))
})

describe('puedeAplicarSola', () => {
  test('en una portada sin nada a medio llenar', () => expect(puedeAplicarSola('/m/enex/', limpio)).toBe(true))
  test('no si escribió, hay un diálogo abierto o la portada es un formulario', () => {
    expect(puedeAplicarSola('/m/enex/', { ...limpio, escribio: true })).toBe(false)
    expect(puedeAplicarSola('/m/enex/', { ...limpio, dialogoAbierto: true })).toBe(false)
    expect(puedeAplicarSola('/m/romeral/', limpio)).toBe(false)
    expect(puedeAplicarSola('/m/taller/', limpio)).toBe(false) // fotos en la portada
    expect(puedeAplicarSola('/m/enex/servicio/', limpio)).toBe(false)
  })
})
