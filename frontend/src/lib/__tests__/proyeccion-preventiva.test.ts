import { describe, expect, it } from 'vitest'
import {
  proyectarEquipo, proyectarFlota, type Cambio, type DatosPreventivo, type EquipoPrev, type OperacionPrev, type RepuestoPrev,
} from '../proyeccion-preventiva'
import { pedirAntesDeVisita, planDeCompras } from '../compras-preventivas'

const HOY = '2026-12-15'
const eq = (x: Partial<EquipoPrev> = {}): EquipoPrev => ({
  activo_id: 'a1', patente: 'AAAA-11', codigo: null, nombre: null, faena: 'Faena', estado: 'operativo',
  modelo_id: 'm', modelo: 'Volvo X', intervalo: 400, meses_max: 12, anio: 2024,
  horometro: 2300, horas_por_dia: 5, horas_30d: 150, ultima_lectura: HOY, plan_id: 'p', proxima_pauta: null,
  horas_faltan: 100, estado_preventiva: 'al_dia', ot_abierta: null, ultima_fecha: '2026-10-16', ultima_horas: 2000, ...x,
})
const op = (id: string, cada: number | null, x: Partial<OperacionPrev> = {}): OperacionPrev => ({
  id, modelo_id: 'm', orden: 1, operacion: id, accion: 'sustituir', cada_servicios: cada, cada_meses: null, sistema: null, nota: null, ...x,
})
const rep = (operacion_id: string, cod: string | null, x: Partial<RepuestoPrev> = {}): RepuestoPrev => ({
  id: `${operacion_id}-${cod}`, operacion_id, modelo_id: 'm', orden: 0, n_parte: null, descripcion: cod ?? 'x', cantidad: 1, unidad: 'un',
  producto_id: null, producto_codigo: null, producto_nombre: null, stock_total: 0, cod_softland: cod, cods_equivalentes: null,
  condicion: null, solo_patentes: null, confirmar_aplica: false, confirmar_parte: false, segun_indicador: false,
  dias_entrega: 15, contenido_envase: 1, nota: null, ...x,
})
const datos = (x: Partial<DatosPreventivo> = {}): DatosPreventivo =>
  ({ equipos: [], cambios: [], ots: [], registros: [], compras: [], softland_al: null, ...x })
const salida = (c: string, f: string, o: Cambio['o'] = 'bodega'): Cambio => ({ a: 'a1', c, o, f, q: 1 })

describe('cuándo toca', () => {
  it('por horas al ritmo real', () => {
    const p = proyectarEquipo(eq(), [op('aceite', 1)], [], datos(), HOY)
    expect(p).toMatchObject({ criterio: 'horas', vence: '2027-01-04', situacion: 'proxima' })
    expect(p.visitas[0].horas).toBe(2400)
    expect(p.visitas[1].fecha).toBe('2027-03-25')
  })
  it('el camión que trabaja poco vence por meses', () => {
    const p = proyectarEquipo(eq({ horas_por_dia: 0.2, ultima_fecha: '2026-02-10' }), [op('aceite', 1)], [], datos(), HOY)
    expect(p).toMatchObject({ criterio: 'meses', vence: '2027-02-10', situacion: 'al_dia' })
  })
  it('vencido: se planifica para hoy y conserva cuándo venció', () => {
    const p = proyectarEquipo(eq({ horas_faltan: -50 }), [op('aceite', 1)], [], datos(), HOY)
    expect(p).toMatchObject({ situacion: 'vencida', vence: '2026-12-05' })
    expect(p.visitas[0]).toMatchObject({ fecha: HOY, horas: 2300 })
  })
  it('camión nuevo sin primera mantención cuenta desde 0', () => {
    const p = proyectarEquipo(eq({ anio: 2026, horometro: 450, ultima_fecha: null, ultima_horas: null, horas_faltan: null }),
      [op('aceite', 1), op('cara', 8)], [], datos(), HOY)
    expect(p).toMatchObject({ situacion: 'vencida', horasFaltan: -50 })
    expect(p.visitas[0].operaciones.map((o) => o.op.id)).toEqual(['aceite'])
  })
  it('usado y sin última mantención: no inventa fecha', () => {
    const p = proyectarEquipo(eq({ ultima_fecha: null, ultima_horas: null, horas_faltan: null }), [op('aceite', 1)], [], datos(), HOY)
    expect(p).toMatchObject({ situacion: 'sin_base', visitas: [] })
  })
  it('detenido: sin visitas ni compras', () => {
    expect(proyectarEquipo(eq({ horas_por_dia: 0.01 }), [op('aceite', 1)], [], datos(), HOY)).toMatchObject({ situacion: 'parado', visitas: [] })
    expect(proyectarEquipo(eq({ estado: 'fuera_servicio', horas_por_dia: 0.3 }), [op('aceite', 1)], [], datos(), HOY).situacion).toBe('parado')
    const trabajando = proyectarEquipo(eq({ estado: 'fuera_servicio' }), [op('aceite', 1)], [], datos(), HOY)
    expect(trabajando.situacion).toBe('proxima')
    expect(trabajando.avisos.join()).toContain('fuera de servicio')
  })
  it('sin GPS proyecta solo por calendario, sin horas negativas ni NaN', () => {
    const p = proyectarEquipo(eq({ horas_por_dia: null }), [op('aceite', 1)], [], datos(), HOY)
    expect(p.criterio).toBe('meses')
    expect(p.visitas.length).toBe(1)
    expect(p.visitas[0].horas).toBeNull()
  })
})

describe('qué toca según lo que se hizo', () => {
  const ops = [op('aceite', 1), op('secador', 3)]
  const reps = [rep('secador', 'REPSEC')]
  const tocan = (cambios: Cambio[], x = {}) =>
    proyectarEquipo(eq(x), ops, reps, datos({ cambios }), HOY).visitas.map((v) => v.operaciones.some((o) => o.op.id === 'secador'))

  it('cambiado en la última mantención: vuelve tres servicios después', () => {
    expect(tocan([salida('REPSEC', '2026-10-10')]).slice(0, 4)).toEqual([false, false, true, false])
  })
  it('cambiado hace mucho: toca en la próxima', () => {
    expect(tocan([salida('REPSEC', '2025-06-01')])[0]).toBe(true)
  })
  it('un equivalente también cuenta', () => {
    const r = [rep('secador', 'REPSEC', { cods_equivalentes: ['REPOTRO'] })]
    const p = proyectarEquipo(eq(), ops, r, datos({ cambios: [salida('REPOTRO', '2026-10-16')] }), HOY)
    expect(p.visitas[0].operaciones.map((o) => o.op.id)).toEqual(['aceite'])
  })
  it('el lubricante compartido entre dos operaciones no prueba ninguna', () => {
    const o2 = [op('caja', 4), op('eje', 4)]
    const r2 = [rep('caja', 'CLUACE'), rep('eje', 'CLUACE')]
    const p = proyectarEquipo(eq(), o2, r2, datos({ cambios: [salida('CLUACE', '2026-10-16')] }), HOY)
    expect(p.operaciones.map((o) => o.ultima.fuente)).toEqual(['sin_registro', 'sin_registro'])
  })
  it('una OT mayor cerrada deja hechas las menores que divide', () => {
    const ots = [{ activo_id: 'a1', folio: 'OT-1', fecha: '2026-10-16', pauta: 'L', horas: 1200 }]
    const p = proyectarEquipo(eq(), [op('cada3', 3), op('cada2', 2)], [], datos({ ots }), HOY)
    expect(p.operaciones.map((o) => o.ultima.fuente)).toEqual(['ot', 'sin_registro'])
  })
  it('el registro a mano gana si es lo más reciente', () => {
    const registros = [{ id: 'r', activo_id: 'a1', operacion_id: 'secador', fecha: '2026-12-01', horas: 2240, nota: null, quien: 'Taller' }]
    const p = proyectarEquipo(eq(), ops, reps, datos({ registros, cambios: [salida('REPSEC', '2025-01-01')] }), HOY)
    expect(p.operaciones[1].ultima).toMatchObject({ fuente: 'registro', horas: 2240 })
    expect(p.visitas[0].operaciones).toHaveLength(1)
  })
  it('por meses: no deja pasar el límite hasta la visita siguiente', () => {
    const o = [op('refrigerante', null, { cada_meses: 24 })]
    const r = [rep('refrigerante', 'REPREF')]
    const p = proyectarEquipo(eq({ horas_por_dia: 0.2, ultima_fecha: '2026-02-10' }), o, r, datos({ cambios: [salida('REPREF', '2025-02-10')] }), HOY)
    expect(p.visitas[0].operaciones).toHaveLength(1)
  })
  it('avisa si el filtro de aceite salió después de la última preventiva', () => {
    const o = [op('Motor: aceite y filtro(s), sustituir', 1)]
    const p = proyectarEquipo(eq(), o, [rep(o[0].id, 'REPFIL')], datos({ cambios: [salida('REPFIL', '2026-12-11')] }), HOY)
    expect(p.avisos.join()).toContain('falta anotarla')
  })
})

describe('qué repuestos', () => {
  const ops = [op('aceite', 1)]
  const estado = (r: Partial<RepuestoPrev>, cambios: Cambio[] = []) =>
    proyectarEquipo(eq(), ops, [rep('aceite', 'REPX', r)], datos({ cambios }), HOY).visitas[0].operaciones[0].repuestos[0]

  it('solo para las patentes indicadas', () => {
    expect(estado({ solo_patentes: ['AAAA-11'] }).estado).toBe('comprar')
    expect(estado({ solo_patentes: ['BBBB-22'] })).toBeUndefined()
  })
  it('lo que depende del equipamiento se confirma, salvo que ya lo haya usado', () => {
    expect(estado({ confirmar_aplica: true }).estado).toBe('confirmar')
    expect(estado({ confirmar_aplica: true }, [salida('REPX', '2025-10-16')]).estado).toBe('comprar')
  })
  it('entre alternativas queda la que el camión usa', () => {
    const r = [rep('aceite', 'REPA', { confirmar_aplica: true }), rep('aceite', 'REPB', { confirmar_aplica: true })]
    const p = proyectarEquipo(eq(), ops, r, datos({ cambios: [salida('REPB', '2025-10-16')] }), HOY)
    expect(p.visitas[0].operaciones[0].repuestos.map((x) => x.rep.cod_softland)).toEqual(['REPB'])
  })
  it('OC reciente sin salida de bodega: ya comprado, solo para la próxima', () => {
    const p = proyectarEquipo(eq(), ops, [rep('aceite', 'REPX')], datos({ cambios: [salida('REPX', '2026-12-01', 'compra')] }), HOY)
    expect(p.visitas.slice(0, 2).map((v) => v.operaciones[0].repuestos[0].estado)).toEqual(['comprado', 'comprar'])
  })
  it('lo comprado y no instalado sigue pendiente, aunque sea poco frecuente', () => {
    const cambios = [salida('REPS', '2026-12-05', 'compra'), salida('REPS', '2025-01-10')]
    const p = proyectarEquipo(eq(), [op('secador', 3)], [rep('secador', 'REPS')], datos({ cambios }), HOY)
    expect(p.operaciones[0].ultima).toMatchObject({ fuente: 'bodega', fecha: '2025-01-10' })
    expect(p.visitas[0].operaciones[0].repuestos[0].estado).toBe('comprado')
  })
  it('poco frecuente y sin registro no se compra a ciegas', () => {
    const p = proyectarEquipo(eq(), [op('caja', 4)], [rep('caja', 'REPC')], datos(), HOY)
    expect(p.visitas[0].operaciones[0].repuestos[0].estado).toBe('confirmar')
  })
})

describe('horómetro congelado', () => {
  const p = (x: Partial<EquipoPrev>) => proyectarEquipo(eq(x), [op('aceite', 1)], [], datos(), HOY)
  it('suma el uso probable desde la última lectura y lo avisa', () => {
    const r = p({ ultima_lectura: '2026-12-05', ultima_fecha: '2026-10-16' })  // 10 días a 5 h/día
    expect(r.horasFaltan).toBe(50)
    expect(r.visitas[0].horas).toBe(2400)
    expect(r.avisos.join()).toContain('se sumaron 50 h')
  })
  it('no inventa horas con lectura al día, sin uso, fuera de servicio o recién mantenido', () => {
    expect(p({ ultima_lectura: '2026-12-13' }).horasFaltan).toBe(100)
    expect(p({ ultima_lectura: '2026-11-01', horas_por_dia: 0 }).horasFaltan).toBe(100)
    expect(p({ ultima_lectura: '2026-11-01', estado: 'fuera_servicio' }).horasFaltan).toBe(100)
    expect(p({ ultima_lectura: '2026-11-01', ultima_fecha: '2026-12-13' }).horasFaltan).toBe(100)
  })
  it('un camión nuevo sin mantenciones se cuenta desde 0 h aunque el plan no lo reconozca', () => {
    const r = p({ intervalo: 500, horometro: 497, anio: 2026, ultima_horas: null, ultima_fecha: null, horas_faltan: null, plan_id: null, estado_preventiva: 'sin_plan' })
    expect(r).toMatchObject({ situacion: 'proxima', horasFaltan: 3 })
  })
})

describe('orden de la lista', () => {
  it('parte por todo lo vencido, luego lo próximo a vencer, lo al día y lo detenido', () => {
    const e = (patente: string, x: Partial<EquipoPrev>) => eq({ activo_id: patente, patente, ...x })
    const ps = proyectarFlota(datos({ equipos: [
      e('DETENIDO', { horas_por_dia: 0 }), e('ALDIA', { horas_faltan: 300 }), e('VENCIDA', { horas_faltan: -30 }),
      e('EN20', { horas_faltan: 100 }), e('EN2', { horas_faltan: 10 }),
    ] }), [op('aceite', 1)], [], HOY)
    expect(ps.map((p) => p.equipo.patente)).toEqual(['VENCIDA', 'EN2', 'EN20', 'ALDIA', 'DETENIDO'])
  })
  it('si le quedan pocas horas y toca hoy, todavía no está vencido', () => {
    const s = (horas_faltan: number) => proyectarEquipo(eq({ horas_faltan }), [op('aceite', 1)], [], datos(), HOY).situacion
    expect(s(1)).toBe('proxima')
    expect(s(0)).toBe('vencida')
  })
})

describe('compras', () => {
  const compras = [{ cod: 'CLUBALDE', fecha: '2026-11-01', proveedor: 'P', precio: 100, oc: 1 }]
  const ops = [op('aceite', 1)]

  it('el stock cubre la primera visita y la fecha la fija la segunda', () => {
    const r = [rep('aceite', 'REPX', { stock_total: 1 })]
    const ps = proyectarFlota(datos({ equipos: [eq()] }), ops, r, HOY)
    const plan = planDeCompras(ps, [], HOY, 120)
    expect(plan.lineas[0]).toMatchObject({ necesita: 2, stock: 1, comprar: 1, pedirAntes: '2027-03-05', urgencia: 'despues' })
    expect(pedirAntesDeVisita(ps[0], plan)).toEqual({ faltan: 0, pedirAntes: null })
  })
  it('lubricante: litros a baldes completos', () => {
    const r = [rep('aceite', 'CLUBALDE', { cantidad: 35, unidad: 'L', contenido_envase: 19, dias_entrega: 7 })]
    const plan = planDeCompras(proyectarFlota(datos({ equipos: [eq()] }), ops, r, HOY), compras, HOY, 30)
    expect(plan.lineas[0]).toMatchObject({ falta: 35, comprar: 2, costo: 200, pedirAntes: '2026-12-23', urgencia: 'mes' })
  })
  it('dos equipos comparten stock en orden de fecha', () => {
    const r = [rep('aceite', 'REPX', { stock_total: 1 })]
    const ps = proyectarFlota(datos({ equipos: [eq(), eq({ activo_id: 'a2', patente: 'BBBB-22', horas_faltan: 10 })] }), ops, r, HOY)
    const plan = planDeCompras(ps, [], HOY, 30)
    const por = Object.fromEntries(ps.map((p) => [p.equipo.patente, pedirAntesDeVisita(p, plan).faltan]))
    expect(por).toEqual({ 'BBBB-22': 0, 'AAAA-11': 1 })
  })
  it('por zona: cada una pide lo suyo y el stock no se cuenta dos veces', () => {
    const r = [rep('aceite', 'REPX', { stock_total: 1 })]
    const ps = proyectarFlota(datos({ equipos: [
      eq({ zona: 'Calama' }), eq({ activo_id: 'a2', patente: 'BBBB-22', horas_faltan: 10, zona: 'Coquimbo' }),
    ] }), ops, r, HOY)
    const de = (z: string) => planDeCompras(ps, [], HOY, 30, (p) => p.equipo.zona === z)
    // El filtro en bodega lo ocupa antes el de Coquimbo: Calama tiene que pedir.
    expect(de('Coquimbo')).toMatchObject({ visitas: 1, lineas: [{ necesita: 1, comprar: 0, paraOtros: 0 }] })
    expect(de('Calama')).toMatchObject({ visitas: 1, lineas: [{ necesita: 1, comprar: 1, paraOtros: 1 }] })
    expect(de('Calama').lineas[0].usos.map((u) => u.patente)).toEqual(['AAAA-11'])
  })
  it('primero lo que espera un camión vencido, aunque otro repuesto demore más', () => {
    const ops2 = [op('aceite', 1), op('correa', 1, { modelo_id: 'otro' })]
    const r = [rep('aceite', 'RAPIDO', { dias_entrega: 7 }), rep('correa', 'LENTO', { dias_entrega: 60, modelo_id: 'otro' })]
    const ps = proyectarFlota(datos({ equipos: [eq({ horas_faltan: -5 }), eq({ activo_id: 'a2', modelo_id: 'otro', horas_faltan: 10 })] }), ops2, r, HOY)
    expect(planDeCompras(ps, [], HOY, 30).lineas.map((l) => [l.rep.cod_softland, l.paraVencida])).toEqual([['RAPIDO', true], ['LENTO', false]])
  })
  it('una zona sin camiones que ocupen el repuesto no lo lista', () => {
    const ps = proyectarFlota(datos({ equipos: [eq({ zona: 'Calama' })] }), ops, [rep('aceite', 'REPX')], HOY)
    expect(planDeCompras(ps, [], HOY, 30, (p) => p.equipo.zona === 'Coquimbo')).toMatchObject({ visitas: 0, lineas: [] })
  })
  it('el mismo aceite en dos trabajos de la visita se suma contra el stock', () => {
    const r = ['caja', 'eje'].map((o) => rep(o, 'CLUACE', { cantidad: 8, unidad: 'L', stock_total: 10 }))
    const ps = proyectarFlota(datos({ equipos: [eq()] }), [op('caja', 1), op('eje', 1)], r, HOY)
    expect(pedirAntesDeVisita(ps[0], planDeCompras(ps, [], HOY, 30)).faltan).toBe(1)
  })
  it('un camión de uso intenso se proyecta el año completo', () => {
    const p = proyectarEquipo(eq({ horas_por_dia: 24, horas_faltan: 1 }), [op('aceite', 1)], [], datos(), HOY)
    expect(p.visitas.at(-1)!.fecha > '2027-11-15').toBe(true)
  })
  it('lo por confirmar no entra a la compra', () => {
    const plan = planDeCompras(proyectarFlota(datos({ equipos: [eq()] }), ops, [rep('aceite', 'REPX', { confirmar_parte: true })], HOY), [], HOY, 30)
    expect(plan.lineas).toHaveLength(0)
    expect(plan.porConfirmar).toHaveLength(1)
  })
})
