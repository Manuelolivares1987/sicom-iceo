import { describe, expect, it } from 'vitest'
import { etapaRecobro, rutaRecobro, teToca } from '@/lib/recobro-etapa'

describe('un recobro, una pantalla', () => {
  it('el de una OT se abre en la OT; el de recepción en Flota', () => {
    expect(rutaRecobro({ id: 'i1', ot_correctiva_id: 'o1' })).toBe('/dashboard/ordenes-trabajo/ver/?id=o1&tab=recobro')
    expect(rutaRecobro({ id: 'i1', ot_correctiva_id: null })).toBe('/dashboard/flota/recepcion/i1/emitir')
  })

  it('dice en qué va y quién lo mueve', () => {
    expect(etapaRecobro({ id: 'i', estado: 'borrador', ot_correctiva_id: 'o', ok_jefe_at: null }).quien).toMatch(/jefe de taller/)
    expect(etapaRecobro({ id: 'i', estado: 'borrador', ot_correctiva_id: 'o', ok_jefe_at: '2026-12-01' }).quien).toMatch(/emitir/)
    expect(etapaRecobro({ id: 'i', estado: 'borrador', ot_correctiva_id: null, total_cobrable_cliente: 0 }).texto).toBe('Sin precios')
  })
})

describe('te toca', () => {
  const base = { estado: 'borrador', conOk: false, partidas: 2, sinPrecio: 2, tieneInforme: true }
  it('al jefe le pide el OK y al planificador esperar', () => {
    expect(teToca({ ...base, perfil: 'jefe' })).toMatch(/da el OK/)
    expect(teToca({ ...base, perfil: 'planificador' })).toMatch(/Espera el OK/)
  })
  it('con OK, al planificador le pide precios y después emitir', () => {
    expect(teToca({ ...base, conOk: true, perfil: 'planificador' })).toMatch(/Valores de Softland/)
    expect(teToca({ ...base, conOk: true, sinPrecio: 0, perfil: 'planificador' })).toMatch(/emite/)
    expect(teToca({ ...base, conOk: true, perfil: 'jefe' })).toMatch(/Ya diste el OK/)
  })
  it('sin cliente real, lo pide antes que nada', () => {
    expect(teToca({ ...base, conOk: true, sinPrecio: 0, perfil: 'planificador', sinCliente: true })).toMatch(/Falta el cliente/)
  })
  it('quien dio el OK no emite: se lo dice claro', () => {
    expect(teToca({ ...base, conOk: true, sinPrecio: 0, perfil: 'admin', yoDiElOk: true })).toMatch(/lo emite otra persona/)
  })
  it('quien no participa no recibe instrucciones para iniciar', () => {
    expect(teToca({ ...base, tieneInforme: false, perfil: null })).toBeNull()
  })
})
