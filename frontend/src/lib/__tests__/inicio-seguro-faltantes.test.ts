// Inicio Seguro: qué falta para pedir el visto bueno, con y sin «Solo visita» (MIG790).
import { describe, expect, it } from 'vitest'
import { faltantesInicio, type EstadoFormularioInicio } from '@/lib/inicio-seguro/faltantes'

const vacio = (o: Partial<EstadoFormularioInicio> = {}): EstadoFormularioInicio => ({
  tarea: '', cuadrilla: [], leyoArt: [], art: '', edc: [], sinResponder: 0,
  bloqueos: [{ id: 'b1', energia: 'electrica', punto: '' }], sinBloqueo: false, sinBloqueoMotivo: '', ...o,
})
const completo = (o: Partial<EstadoFormularioInicio> = {}) => vacio({
  tarea: 'Cambio de filtro', cuadrilla: ['p1'], leyoArt: ['p1'], art: 'x'.repeat(40), edc: ['hidraulica'],
  bloqueos: [{ id: 'b1', energia: 'electrica', punto: 'TG-1', fotoBloqueo: 'f1', fotoCero: 'f2' }], ...o,
})

describe('faltantesInicio — caso normal (no se debilita)', () => {
  it('completo: no falta nada', () => {
    expect(faltantesInicio(completo())).toEqual([])
  })
  it('vacío: exige tarea, cuadrilla, EDC, ART y bloqueo con fotos', () => {
    const t = faltantesInicio(vacio()).map((x) => x.t)
    expect(t).toContain('qué tarea se hará')
    expect(t).toContain('la cuadrilla')
    expect(t).toContain('las EDC que aplican')
    expect(t.some((x) => x.startsWith('la ART'))).toBe(true)
    expect(t).toContain('escribir dónde está el bloqueo')
  })
  it('controles críticos sin responder y motivo sin bloqueo corto siguen bloqueando', () => {
    const t = faltantesInicio(completo({ sinResponder: 2, sinBloqueo: true, sinBloqueoMotivo: 'corto' })).map((x) => x.t)
    expect(t).toContain('2 control(es) crítico(s) sin responder')
    expect(t.some((x) => x.startsWith('el motivo de por qué no hay bloqueo'))).toBe(true)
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
