// Inicio Seguro: qué falta para pedir el visto bueno, con y sin «Solo visita» (MIG790).
import { describe, expect, it } from 'vitest'
import {
  bloqueoYaDecidido, faltantesInicio, MIN_MOTIVO_SIN_BLOQUEO, MOTIVOS_SIN_BLOQUEO, type EstadoFormularioInicio,
} from '@/lib/inicio-seguro/faltantes'

const vacio = (o: Partial<EstadoFormularioInicio> = {}): EstadoFormularioInicio => ({
  tarea: '', cuadrilla: [], leyoArt: [], art: '', edc: [], sinResponder: 0,
  bloqueos: [{ id: 'b1', energia: 'electrica', punto: '' }], sinBloqueo: false, sinBloqueoMotivo: '', bloqueoDecidido: false, ...o,
})
const completo = (o: Partial<EstadoFormularioInicio> = {}) => vacio({
  tarea: 'Cambio de filtro', cuadrilla: ['p1'], leyoArt: ['p1'], art: 'x'.repeat(40), edc: ['hidraulica'],
  bloqueos: [{ id: 'b1', energia: 'electrica', punto: 'TG-1', fotoBloqueo: 'f1', fotoCero: 'f2' }], bloqueoDecidido: true, ...o,
})

describe('faltantesInicio — caso normal (no se debilita)', () => {
  it('completo: no falta nada', () => {
    expect(faltantesInicio(completo())).toEqual([])
  })
  it('vacío: exige tarea, cuadrilla, EDC, ART y decir si hubo bloqueo', () => {
    const t = faltantesInicio(vacio()).map((x) => x.t)
    expect(t).toContain('qué tarea se hará')
    expect(t).toContain('la cuadrilla')
    expect(t).toContain('las EDC que aplican (o «Ninguna aplica»)')
    expect(t.some((x) => x.startsWith('la ART'))).toBe(true)
    expect(t).toContain('indicar si se bloqueó o no')
  })
  it('si dice que se bloqueó, exige el punto y las fotos', () => {
    const t = faltantesInicio(vacio({ bloqueoDecidido: true })).map((x) => x.t)
    expect(t).toContain('escribir dónde está el bloqueo')
    expect(t).toContain('foto del candado y tarjeta')
  })
  it('controles críticos sin responder y motivo sin bloqueo corto siguen bloqueando', () => {
    const t = faltantesInicio(completo({ sinResponder: 2, sinBloqueo: true, sinBloqueoMotivo: 'corto' })).map((x) => x.t)
    expect(t).toContain('2 control(es) crítico(s) sin responder')
    expect(t.some((x) => x.startsWith('el motivo de por qué no hay bloqueo'))).toBe(true)
  })
})

// Roberto (Lomas Bayas, 29 y 30-12-2026): cambio de programa, ese día no se bloqueó
// nada y la app no lo dejaba seguir sin elegir una energía o un peligro.
describe('faltantesInicio — ese día no hubo bloqueo', () => {
  const sinBloqueo = { sinBloqueo: true, bloqueos: [{ id: 'b1', energia: 'electrica', punto: '' }] }
  it('con motivo se puede pedir el visto bueno sin elegir energía', () => {
    expect(faltantesInicio(completo({ ...sinBloqueo, sinBloqueoMotivo: MOTIVOS_SIN_BLOQUEO[0] }))).toEqual([])
  })
  it('sin motivo no pasa: el aprobador tiene que saber por qué', () => {
    expect(faltantesInicio(completo(sinBloqueo)).map((x) => x.s)).toEqual([5])
  })
  it('«Ninguna aplica» reemplaza a las EDC; sin ella siguen siendo obligatorias', () => {
    expect(faltantesInicio(completo({ edc: [], edcNinguna: true }))).toEqual([])
    expect(faltantesInicio(completo({ edc: [] })).map((x) => x.s)).toEqual([3])
  })
  it('todos los motivos rápidos cumplen el largo mínimo', () => {
    expect(MOTIVOS_SIN_BLOQUEO.every((m) => m.length >= MIN_MOTIVO_SIN_BLOQUEO)).toBe(true)
  })
})

describe('bloqueoYaDecidido — borradores guardados antes del cambio', () => {
  const b = { id: 'b1', energia: 'electrica', punto: '' }
  it('respeta lo que ya estaba llenado y pregunta si no había nada', () => {
    expect(bloqueoYaDecidido({ sinBloqueo: true, bloqueos: [b] })).toBe(true)
    expect(bloqueoYaDecidido({ sinBloqueo: false, bloqueos: [{ ...b, fotoCero: 'f' }] })).toBe(true)
    expect(bloqueoYaDecidido({ sinBloqueo: false, bloqueos: [b] })).toBe(false)
  })
})

describe('faltantesInicio — solo visita', () => {
  it('sin EDC, controles, ART ni bloqueos: basta la visita y la cuadrilla', () => {
    expect(faltantesInicio(vacio({ soloVisita: true, tarea: 'Verificar surtidor', cuadrilla: ['p1'], sinResponder: 3 }))).toEqual([])
  })
  it('igual exige qué se verifica y la cuadrilla', () => {
    expect(faltantesInicio(vacio({ soloVisita: true }))).toEqual([
      { s: 1, t: 'qué se va a verificar en la visita' },
      { s: 2, t: 'la cuadrilla' },
    ])
  })
})
