import { describe, expect, test } from 'vitest'
import { NOTA_VERIFICADO, correoHallazgos, datosReapertura, hallazgosPorInformar, ncPorCerrar, ncPorReabrir } from '../calidad-avance'

const nc = (id: string, item: string, extra = {}) =>
  ({ id, auditoria_item_id: item, email_notificada_at: null, resuelto: false, accion_correctiva: null, ...extra })
const enviado = { email_notificada_at: '2026-12-23T18:00:00Z' }

describe('hallazgosPorInformar', () => {
  test('incluye lo que no tiene NC y lo que quedó sin correo', () => {
    const items = [{ id: 'a', resultado: 'no_ok' }, { id: 'b', resultado: 'no_ok' }, { id: 'c', resultado: 'no_ok' }]
    expect(hallazgosPorInformar(items, [nc('1', 'b'), nc('2', 'c', enviado)]).map((i) => i.id)).toEqual(['a', 'b'])
  })
  test('ignora puntos OK, N/A y pendientes', () => {
    expect(hallazgosPorInformar(['ok', 'na', 'pendiente'].map((r) => ({ id: r, resultado: r })), [])).toEqual([])
  })
  test('no repite un hallazgo que el taller ya resolvió', () => {
    expect(hallazgosPorInformar([{ id: 'a', resultado: 'no_ok' }],
      [nc('1', 'a', { ...enviado, resuelto: true, accion_correctiva: 'Cambiado' })])).toEqual([])
  })
})

describe('cierre y reapertura', () => {
  test('cierra solo la NC abierta de un punto que pasó a OK', () => {
    const items = [{ id: 'a', resultado: 'ok' }, { id: 'b', resultado: 'na' }, { id: 'c', resultado: 'no_ok' }]
    expect(ncPorCerrar(items, [nc('1', 'a'), nc('2', 'b'), nc('3', 'c'), nc('4', 'otra')])).toEqual(['1'])
  })
  test('reabre lo que cerró Calidad y volvió a fallar, no lo que cerró el taller', () => {
    const items = [{ id: 'a', resultado: 'no_ok' }, { id: 'b', resultado: 'no_ok' }]
    const ncs = [nc('1', 'a', { resuelto: true, accion_correctiva: `Limpieza · ${NOTA_VERIFICADO}` }),
      nc('2', 'b', { resuelto: true, accion_correctiva: 'Cambiado' })]
    expect(ncPorReabrir(items, ncs)).toEqual(['1'])
    expect(hallazgosPorInformar(items, ncs).map((i) => i.id)).toEqual(['a'])
  })
})

describe('datosReapertura', () => {
  const cerrada = nc('1', 'a', { resuelto: true, plan_ot_id: 'ot1', accion_correctiva: `Se cambió el filtro · ${NOTA_VERIFICADO}` })
  test('conserva la nota del taller y la OT que sigue abierta', () => {
    expect(datosReapertura(cerrada, 'en_ejecucion')).toMatchObject({
      resuelto: false, accion_correctiva: 'Se cambió el filtro', plan_ot_id: 'ot1', estado_planificacion: 'planificada' })
  })
  test('con la OT terminada vuelve a la bandeja para planificarla', () => {
    expect(datosReapertura(cerrada, 'ejecutada_ok')).toMatchObject({ plan_ot_id: null, estado_planificacion: 'registrada' })
  })
})

describe('correoHallazgos', () => {
  const base = { equipo: 'AAAA-11', auditor: 'Calidad', marcados: 10, total: 20, yaInformados: 3, cerrada: false, url: 'https://x.cl/?activo=1' }
  test('separa los críticos y los cuenta en el asunto', () => {
    const { asunto, html } = correoHallazgos({ ...base, hallazgos: [
      { descripcion: 'Extintor', observacion: 'Sin boquilla', foto_url: 'https://x.cl/f.jpg', critico: true },
      { descripcion: 'Pintura', observacion: null, foto_url: null, critico: false }] })
    expect(asunto).toBe('Calidad · AAAA-11: 2 hallazgos por corregir (1 crítico)')
    expect(html.indexOf('Extintor')).toBeLessThan(html.indexOf('Pintura'))
    expect(html).toContain('10 de 20 puntos')
  })
  test('con informe emitido lleva el folio y el enlace al informe', () => {
    const informe = { folio: 'INF-1', url: 'https://x.cl/informe-salida/a/' }
    const { asunto, html } = correoHallazgos({ ...base, cerrada: true, informe, hallazgos: [
      { descripcion: 'Pintura', observacion: null, foto_url: null, critico: false }] })
    expect(asunto).toBe('Calidad · AAAA-11: informe de salida INF-1 (1 observación)')
    expect(html).toContain(informe.url)
    expect(html).toContain('Pintura')
    expect(correoHallazgos({ ...base, informe, hallazgos: [] }).asunto).toContain('sin observaciones')
  })
  test('escapa lo que escribe el auditor', () => {
    const { html } = correoHallazgos({ ...base, hallazgos: [
      { descripcion: '<script>x</script>', observacion: 'a "b"', foto_url: 'https://x.cl/"onerror="1', critico: false }] })
    expect(html).not.toContain('<script>x')
    expect(html).not.toContain('"onerror="')
  })
})
