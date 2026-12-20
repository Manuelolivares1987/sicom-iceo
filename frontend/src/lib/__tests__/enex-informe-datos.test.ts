import { describe, expect, it } from 'vitest'
import type { EnexReporte, EnexReporteItem, EnexReporteSeguridad, EnexRequerimiento } from '@/lib/services/enex'
import {
  corridasDe, cuadrillaDe, escribirEstadoEquipo, fmtDuracion, leerEstadoEquipo, horarioDe, observacionUtil, parrafoResumen, promediables, resumenMantencion, soloHora, textoEnergias,
} from '@/components/enex/informe/datos'
import { dictamenCalibracion } from '@/components/enex/informe/calibracion'

const item = (codigo: string, o: Partial<EnexReporteItem> = {}, bloque = '1. Surtidores EESS') => ({
  id: codigo, resultado: null, valor_medicion: null, dentro_tolerancia: null, foto_url: null,
  fotos_antes: [], fotos_despues: [], observacion: null, ...o,
  item: { codigo, bloque, descripcion: `Actividad ${codigo}`, unidad: null },
}) as unknown as EnexReporteItem
const dato = (codigo: string, observacion: string) => item(codigo, { observacion }, '0. Datos del servicio')
const reporte = (o: Partial<EnexReporte> = {}) => ({
  fecha_ejecucion: '2026-12-17', observacion: null, inicio_at: null, fin_at: null, evidencia_urls: null,
  programacion: { tipo_servicio: 'mantencion', instalacion: { nombre: 'EDS Sulfuro', faena: { nombre: 'Centinela' } } }, ...o,
}) as unknown as EnexReporte

describe('observacionUtil', () => {
  it.each(['Sin observaciones', 'sin observaciones ', 'No sé encuentran observaciones', 'Sin novedad.', 'Buenos', 'OK', 'Xxx', 'n/a', '', null])(
    'descarta «%s»: decir que no hay nada no es una observación', (t) => expect(observacionUtil(t)).toBe(''))
  it.each(['Sin observaciones, salvo fuga en acople', 'Buen estado pero falta pernos', 'No se encontró el sello', 'Correa con desgaste'])(
    'conserva «%s»', (t) => expect(observacionUtil(t)).toBe(t))
})

describe('horas y cuadrilla', () => {
  it('acepta solo horas de verdad', () => {
    expect(['9:05', '09.05 hrs', '24:10', 'Mantenimiento'].map(soloHora)).toEqual(['09:05', '09:05', '', ''])
    expect(horarioDe([dato('DS.HORA_INI', '11:00'), dato('DS.HORA_FIN', '13:00')], reporte())).toBe('11:00 a 13:00 hrs')
  })
  it('con los campos corridos no imprime «Mantenimiento a 12:00 hrs»', () => {
    const items = [dato('DS.HORA_INI', 'Mantenimiento'), dato('DS.HORA_FIN', '12:00')]
    expect(horarioDe(items, reporte())).toBe('')
    expect(horarioDe(items, reporte({ inicio_at: '2026-12-17T12:00:00', fin_at: '2026-12-17T16:30:00' }))).toBe('12:00 a 16:30 hrs')
  })
  it('una hora en el campo del RUT no es la cuadrilla', () => {
    expect(cuadrillaDe([dato('DS.RUT_TEC', '13:00')])).toBe('')
    expect(cuadrillaDe([dato('DS.RUT_TEC', 'Ana Soto / Luis Rey')])).toBe('Ana Soto / Luis Rey')
    expect(cuadrillaDe([], { cuadrilla: [{ nombre: 'Ana Soto' }, { nombre: 'Luis Rey' }] } as unknown as EnexReporteSeguridad)).toBe('Ana Soto · Luis Rey')
  })
  it('escribe la duración', () => expect([fmtDuracion(14880), fmtDuracion(471), fmtDuracion(0)]).toEqual(['4 h 08 min', '8 min', '']))
})

describe('dictamen', () => {
  const ok = item('SUR.2', { resultado: 'ok' })
  it('«Sin observaciones» deja el servicio conforme y sin acciones', () => {
    const r = resumenMantencion({ reporte: reporte({ observacion: 'Sin observaciones' }), items: [ok], logoUrl: '' })
    expect(r.dictamen.titulo).toBe('Servicio conforme')
    expect(r.acciones).toEqual([])
  })
  it('un hallazgo manda sobre todo lo demás', () => {
    const r = resumenMantencion({ reporte: reporte(), items: [ok, item('SUR.3', { resultado: 'no_ok', observacion: 'Filtro roto' })], logoUrl: '' })
    expect(r.dictamen.tono).toBe('malo')
    expect(r.acciones[0]).toMatchObject({ estado: 'No conforme', seguimiento: 'Filtro roto' })
  })
  it('un equipo fuera de servicio pide seguimiento; uno operativo no', () => {
    const con = (t: string) => resumenMantencion({ reporte: reporte(), items: [ok, dato('EQ.1', t)], logoUrl: '' }).dictamen.titulo
    expect(con('Operativo')).toBe('Servicio conforme')
    expect(con('Fuera de servicio · sin energía')).toBe('Servicio conforme con observaciones')
  })
  it('el estado del equipo se lee igual que se escribe, también a medio teclear', () => {
    for (const [e, d] of [['Operativo', ''], ['Fuera de servicio', 'sin energía · espera repuesto'], ['Con observación', 'fuga '], ['', 'texto antiguo']])
      expect(leerEstadoEquipo(escribirEstadoEquipo(e, d))).toEqual({ estado: e, detalle: d })
  })
  it.each([['operativo', 'Operativo', ''], ['Operativo ·  ', 'Operativo', ''], ['Operativo sin novedad', 'Operativo', 'sin novedad'],
    ['fuera de servicio, sin energía', 'Fuera de servicio', 'sin energía'], ['con observacion: fuga', 'Con observación', 'fuga']])(
    'entiende el estado escrito a mano «%s»', (t, estado, detalle) => {
      const r = leerEstadoEquipo(t)
      expect({ estado: r.estado, detalle: r.detalle.trim() }).toEqual({ estado, detalle })
    })
  it('«Con observación» y un texto libre piden seguimiento', () => {
    const acc = (t: string) => resumenMantencion({ reporte: reporte(), items: [ok, dato('EQ.1', t)], logoUrl: '' }).acciones[0]
    expect(acc('Con observación · fuga leve')).toMatchObject({ estado: 'Con observación', tono: 'aviso', seguimiento: 'fuga leve' })
    expect(acc('falta tapa')).toMatchObject({ estado: 'Observado', tono: 'aviso', seguimiento: 'falta tapa' })
  })
  it('sin actividades no afirma que quedó conforme', () => {
    const r = resumenMantencion({ reporte: reporte(), items: [item('SUR.1', { resultado: 'na' })], logoUrl: '' })
    expect(r.dictamen.titulo).toBe('Servicio realizado')
  })
  it('el requerimiento al mandante va en las acciones, con plazo', () => {
    const req = { tipo: 'requerimiento', prioridad: 'alta', titulo: 'Camión', descripcion: 'Coordinar unidad.', plazo: '2026-12-30' } as unknown as EnexRequerimiento
    const r = resumenMantencion({ reporte: reporte(), items: [ok], logoUrl: '', reqs: [req] })
    expect(r.acciones[0].seguimiento).toBe('Coordinar unidad. Plazo: 30-12-2026.')
    expect(r.pedidos).toBe(1)
  })
  it('cuenta las fotos del bloqueo, de la actividad y del registro general', () => {
    const items = [item('SUR.2', { resultado: 'ok', fotos_antes: ['a'], fotos_despues: ['b'] }), item('FOT.1', { fotos_despues: ['c'] }, '9. Registro')]
    const seguridad = { cuadrilla: [], bloqueos: 1, energia_cero: 1, fotos: [{ url: 'd', titulo: 'Bloqueo' }] } as unknown as EnexReporteSeguridad
    const d = { reporte: reporte(), items, logoUrl: '', seguridad }
    expect(resumenMantencion(d).totalFotos).toBe(4)
    expect(parrafoResumen(d)).toContain('energía cero')
  })
})

describe('no afirma lo que no está registrado', () => {
  const seg = (o: object) => ({ cuadrilla: [], bloqueos: 2, retiros: 2, energia_cero: 2, sin_bloqueo_motivo: null, ...o }) as unknown as EnexReporteSeguridad
  it('energía cero y retiro salen de sus registros', () => {
    expect(textoEnergias(seg({}))).toBe('2 bloqueos · energía cero verificada · retiro registrado al terminar')
    expect(textoEnergias(seg({ energia_cero: 1, retiros: 1 }))).toBe('2 bloqueos · energía cero verificada en 1 de 2 · retiro registrado en 1 de 2')
    expect(textoEnergias(seg({ energia_cero: 0, retiros: 0 }))).toBe('2 bloqueos · retiro sin registro')
    expect(parrafoResumen({ reporte: reporte(), items: [], logoUrl: '', seguridad: seg({ energia_cero: 1 }) })).not.toContain('energía cero')
  })
  it('una anotación sin resultado no cuenta como conforme', () => {
    const r = resumenMantencion({ reporte: reporte(), items: [item('SUR.2', { observacion: 'Se miró' })], logoUrl: '' })
    expect([r.trabajadas.length, r.conformes.length]).toEqual([1, 0])
  })
  it('un sello malo o una corrida a medias saca el verde de la calibración', () => {
    const base = [item('C1.MED', { valor_medicion: 20 }), item('C1.PAT', { valor_medicion: 20 })]
    const d = (extra: EnexReporteItem[]) => dictamenCalibracion(corridasDe([...base, ...extra]), 0, [...base, ...extra])
    expect(d([]).tono).toBe('ok')
    expect(d([item('CIE.SELLOS_OK', { resultado: 'no_ok' })]).tono).toBe('aviso')
    expect(d([item('C2.MED', { valor_medicion: 20 })]).detalle).toContain('prueba 2')
  })
})

describe('corridasDe', () => {
  const medir = (med: number, pat: number) => corridasDe([item('C1.MED', { valor_medicion: med }), item('C1.PAT', { valor_medicion: pat })])
  it('±0,5 % exacto cumple; pasado el límite, no', () => {
    expect(medir(20.1, 20)[0]).toMatchObject({ cumple: true, difMl: 100 })
    expect(medir(19.89, 20)[0].cumple).toBe(false)
  })
  it('promedia solo corridas del mismo volumen', () => {
    const c = (n: number, pat: number) => ({ n, med: pat, pat, pct: 0, difMl: 0, cumple: true })
    expect(promediables([c(1, 20), c(2, 20.02)])).toBe(true)
    expect(promediables([c(1, 10), c(2, 20)])).toBe(false)
    expect(promediables([c(1, 20)])).toBe(false)
  })
  it('sin patrón no hay corrida', () => expect(medir(20, 0)).toEqual([]))
})
