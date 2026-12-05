// Resultado por equipo (espejo de fn_resultado_mes_calcular, MIG769). Datos y montos INVENTADOS.
import { describe, expect, it } from 'vitest'
import {
  agrupar, cuadrar, margenPct, ordenar, paybackAnios, semaforoMargen, utilizacionDinero, utilizacionTiempo,
  type EquipoResultado, type TotalesResultado,
} from './resultado'
import { diaHabilN, esDiaHabil, habilDesde, hitosCierre } from './calendario-cierre'

function eq(p: Partial<EquipoResultado>): EquipoResultado {
  return {
    activo_id: 'a', patente: 'AAAA-11', codigo: 'EQ-1', tipo_equipo: 'aljibe', faena_id: 'f1', faena: 'Faena Norte',
    contrato_id: 'c1', contrato: 'CTR-1', contrato_nombre: 'Contrato uno', cliente: 'CLIENTE UNO',
    ingreso_facturado: 0, ingreso_estimado: 0, ingreso: 0, ingreso_es_estimado: false, n_facturas: 0,
    costo_mantencion: 0, costo_combustible: 0, costo_total: 0, margen: 0, margen_pct: null, horas: 0, costo_hora: null,
    dias_cobrables: 0, dias_disponibles: 0, utilizacion_tiempo: null, valor_equipo: null, ingreso_anual: 0, margen_anual: 0,
    utilizacion_dinero: null, payback_anios: null, ...p,
  }
}

describe('fórmulas por equipo', () => {
  it('margen % sobre el ingreso, con un decimal', () => {
    expect(margenPct(900_000, 400_000)).toBe(55.6)
    expect(margenPct(1_000_000, 1_250_000)).toBe(-25)
  })
  it('sin ingreso no hay margen % (no se divide por cero)', () => {
    expect(margenPct(0, 100_000)).toBeNull()
    expect(margenPct(-50_000, 0)).toBeNull()
  })
  it('utilización de tiempo = días A/C ÷ días disponibles (S y V ya vienen fuera)', () => {
    expect(utilizacionTiempo(20, 31)).toBe(64.5)
    expect(utilizacionTiempo(30, 30)).toBe(100)
    expect(utilizacionTiempo(0, 0)).toBeNull()
  })
  it('utilización $ y payback solo con valor del equipo', () => {
    expect(utilizacionDinero(10_800_000, 50_000_000)).toBe(21.6)
    expect(utilizacionDinero(10_800_000, null)).toBeNull()
    expect(paybackAnios(50_000_000, 6_000_000)).toBe(8.3)
    expect(paybackAnios(50_000_000, -1)).toBeNull()
    expect(paybackAnios(null, 6_000_000)).toBeNull()
  })
  it('semáforo: verde ≥ 25 %, amarillo bajo eso, rojo pérdida, gris sin ingreso', () => {
    expect(semaforoMargen(1_000_000, 250_000)).toBe('verde')
    expect(semaforoMargen(1_000_000, 249_999)).toBe('amarillo')
    expect(semaforoMargen(1_000_000, -1)).toBe('rojo')
    expect(semaforoMargen(0, -300_000)).toBe('rojo')
    expect(semaforoMargen(0, 0)).toBe('gris')
  })
})

describe('agrupar por contrato, cliente y faena', () => {
  const equipos = [
    eq({ activo_id: '1', ingreso: 1_000_000, ingreso_facturado: 1_000_000, costo_total: 400_000, costo_combustible: 100_000,
         costo_mantencion: 300_000, horas: 100, dias_cobrables: 30, dias_disponibles: 30 }),
    eq({ activo_id: '2', ingreso: 500_000, ingreso_estimado: 500_000, ingreso_es_estimado: true, costo_total: 600_000,
         costo_mantencion: 600_000, horas: 50, dias_cobrables: 10, dias_disponibles: 30 }),
    eq({ activo_id: '3', contrato_id: null, contrato: null, cliente: '  ', faena_id: null, faena: null, costo_total: 200_000 }),
  ]
  it('recalcula margen, costo/h y utilización sobre las sumas (no promedia porcentajes)', () => {
    const [c1, sin] = agrupar(equipos, 'contrato')
    expect(c1).toMatchObject({ nombre: 'CTR-1', equipos: 2, ingreso: 1_500_000, ingreso_estimado: 500_000, costo_total: 1_000_000,
      margen: 500_000, margen_pct: 33.3, horas: 150, costo_hora: 6667, utilizacion_tiempo: 66.7 })
    expect(sin).toMatchObject({ nombre: 'Sin contrato', equipos: 1, margen: -200_000, margen_pct: null, costo_hora: null })
  })
  it('cliente vacío o en blanco cae en «Sin cliente»; mayúsculas no separan', () => {
    const g = agrupar([...equipos, eq({ activo_id: '4', cliente: 'cliente uno', ingreso: 100 })], 'cliente')
    expect(g.map((x) => [x.nombre, x.equipos])).toEqual([['CLIENTE UNO', 3], ['Sin cliente', 1]])
  })
  it('por faena', () => {
    expect(agrupar(equipos, 'faena').map((x) => x.nombre)).toEqual(['Faena Norte', 'Sin faena'])
  })
})

describe('cuadratura con el total de Softland', () => {
  const totales: TotalesResultado = {
    ingresos: { total_softland: 1_200_000, equipos_tabla: 900_000, sin_equipo: 300_000, sin_patente: 300_000, patente_no_sicom: 0,
      estimado_no_facturado: 500_000, cobertura_pct: 75, sin_equipo_por_cliente: [] },
    costos: { total_softland: 1_000_000, equipos_tabla: 400_000, sin_equipo: 600_000, sin_equipo_por_area: [] },
  }
  it('equipos facturados + sin equipo = total; lo estimado NO entra a la cuadratura', () => {
    const c = cuadrar([
      eq({ ingreso_facturado: 900_000, ingreso: 900_000, costo_total: 400_000 }),
      eq({ activo_id: 'b', ingreso_estimado: 500_000, ingreso: 500_000, ingreso_es_estimado: true }),
    ], totales)
    expect(c).toMatchObject({ ingreso_equipos: 900_000, ingreso_total: 1_200_000, ingreso_cuadra: true, costo_cuadra: true,
      margen_total: 200_000, cobertura_pct: 75 })
  })
  it('si falta un peso, avisa que no cuadra', () => {
    const c = cuadrar([eq({ ingreso_facturado: 899_999, costo_total: 400_000 })], totales)
    expect(c.ingreso_cuadra).toBe(false)
  })
  it('mes sin facturas: cobertura vacía, no cero dividido', () => {
    const vacio: TotalesResultado = { ...totales, ingresos: { ...totales.ingresos, total_softland: 0, sin_equipo: 0 } }
    expect(cuadrar([], vacio).cobertura_pct).toBeNull()
  })
})

describe('ordenar', () => {
  it('los vacíos van al final en ambos sentidos', () => {
    const f = [{ id: 'a', costo_hora: null }, { id: 'b', costo_hora: 10 }, { id: 'c', costo_hora: 30 }]
    expect(ordenar(f, 'costo_hora', true).map((x) => x.id)).toEqual(['b', 'c', 'a'])
    expect(ordenar(f, 'costo_hora', false).map((x) => x.id)).toEqual(['c', 'b', 'a'])
  })
})

describe('calendario del cierre (Chile)', () => {
  it('feriados y fines de semana no son hábiles', () => {
    expect(esDiaHabil('2026-12-25')).toBe(false)
    expect(esDiaHabil('2026-12-26')).toBe(false) // sábado
    expect(esDiaHabil('2026-12-28')).toBe(true)
    expect(esDiaHabil('2026-04-03')).toBe(false) // Viernes Santo 2026
  })
  it('noviembre 2026 → libro en el día hábil 5 de diciembre (el 8 es feriado)', () => {
    expect(diaHabilN('2026-12-01', 5)).toBe('2026-12-07')
    expect(diaHabilN('2027-01-01', 5)).toBe('2027-01-08')
  })
  it('F29 el 20; si cae en fin de semana pasa al hábil siguiente', () => {
    expect(habilDesde('2026-12-20')).toBe('2026-12-21') // domingo → lunes
    const h = hitosCierre('2026-11-01', '2026-12-05')
    expect(h.map((x) => [x.clave, x.fecha, x.estado])).toEqual([
      ['libro', '2026-12-07', 'pronto'], ['lre', '2026-12-15', 'futuro'], ['f29', '2026-12-21', 'futuro'],
    ])
    expect(hitosCierre('2026-10-01', '2026-12-05').every((x) => x.estado === 'vencido')).toBe(true)
  })
})
