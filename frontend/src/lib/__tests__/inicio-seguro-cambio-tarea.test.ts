import { beforeEach, describe, expect, it, vi } from 'vitest'
import { marcarCambioTarea, motivoSaltoValido, vieneDeCambioTarea } from '@/lib/inicio-seguro/cambio-tarea'

const s = (o: Partial<{ programacion_id: string; tipo_servicio: string; origen: string | null }> = {}) =>
  ({ programacion_id: 'p1', tipo_servicio: 'calibracion', origen: 'plan', ...o })

describe('vieneDeCambioTarea', () => {
  beforeEach(() => {
    const m = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } })
  })
  it('un servicio planificado normal no es cambio de tarea', () => {
    expect(vieneDeCambioTarea(s())).toBe(false)
  })
  it('creado en terreno o por pedido de ESM sí', () => {
    expect(vieneDeCambioTarea(s({ origen: 'terreno' }))).toBe(true)
    expect(vieneDeCambioTarea(s({ origen: 'cambio_esm' }))).toBe(true)
  })
  it('planificado y abierto desde «Cambio de programa»: solo ese', () => {
    marcarCambioTarea('p1')
    expect(vieneDeCambioTarea(s())).toBe(true)
    expect(vieneDeCambioTarea(s({ programacion_id: 'p2' }))).toBe(false)
  })
  it('una OT de emergencia no es cambio de tarea', () => {
    expect(vieneDeCambioTarea(s({ origen: 'terreno', tipo_servicio: 'ot_emergencia' }))).toBe(false)
  })
})

it('el motivo no puede ir vacío ni en puros espacios', () => {
  expect(motivoSaltoValido('')).toBe(false)
  expect(motivoSaltoValido('             ')).toBe(false)
  expect(motivoSaltoValido('ESM pidió otro camión')).toBe(true)
})
