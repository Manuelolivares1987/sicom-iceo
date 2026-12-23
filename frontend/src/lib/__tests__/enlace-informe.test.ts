import { describe, expect, it } from 'vitest'
import { firmarEnlace, huellaAsignacion, leerEnlace, VIGENCIA_ENLACE_DIAS } from '@/lib/server/enlace-informe'

const ID = 'cf391e1a-d7fe-49d5-88f8-a759aa3c39ac'
const OTRO = 'cf391e1a-d7fe-49d5-88f8-a759aa3c39ad'
const A = { cliente: 'Uno', contrato: 'C-1', faena: 'F' }
const H = huellaAsignacion(A)
const DIA = 86_400_000

describe('enlace del informe para el cliente', () => {
  it('abre la auditoría para la que se creó', () => {
    expect(leerEnlace(firmarEnlace(ID, H, 'k').token, 'k')).toEqual({ ok: true, auditoriaId: ID, huella: H })
  })
  it('no deja cambiar la auditoría ni el vencimiento', () => {
    const { token } = firmarEnlace(ID, H, 'k')
    expect(leerEnlace(OTRO.replace(/-/g, '') + token.slice(32), 'k')).toEqual({ ok: false, motivo: 'invalido' })
    expect(leerEnlace(`${token.slice(0, 32)}ffffffff${token.slice(40)}`, 'k')).toEqual({ ok: false, motivo: 'invalido' })
  })
  it('rechaza otra clave y textos cualquiera', () => {
    expect(leerEnlace(firmarEnlace(ID, H, 'k').token, 'z').ok).toBe(false)
    for (const t of ['', 'x', '../..', '0'.repeat(88)]) expect(leerEnlace(t, 'k').ok).toBe(false)
  })
  it('nota si el equipo cambió de cliente', () => {
    expect(huellaAsignacion({ ...A, cliente: 'Dos' })).not.toBe(H)
    expect(huellaAsignacion({ ...A })).toBe(H)
  })
  it('vence', () => {
    const { token } = firmarEnlace(ID, H, 'k', 0)
    expect(leerEnlace(token, 'k', (VIGENCIA_ENLACE_DIAS - 1) * DIA).ok).toBe(true)
    expect(leerEnlace(token, 'k', (VIGENCIA_ENLACE_DIAS + 1) * DIA)).toEqual({ ok: false, motivo: 'vencido' })
  })
})
