import { describe, expect, it } from 'vitest'
import { tiemposEnEstado } from '@/lib/fiabilidad/tiempo-en-estado'
import type { ActivoFiabilidadDetalle } from '@/lib/services/fiabilidad'
import { alternar, calcularIndicadores, libroComercial } from '@/lib/fiabilidad/excel-fiabilidad'

const celdas = (activo_id: string, desde: number, estados: string) =>
  Array.from(estados, (estado, i) => ({
    activo_id, estado, fecha: `2026-12-${String(desde + i).padStart(2, '0')}`,
  }))

describe('tiemposEnEstado', () => {
  it('separa las revisiones y distingue la que sigue en curso', () => {
    const r = tiemposEnEstado([...celdas('a', 1, 'MQQMQQQ'), ...celdas('b', 1, 'QDDDDDD')], 'Q')
    expect(r).toEqual([
      { activo_id: 'a', dias: 5, pasos: 2, promedio: 2.5, enCursoDesde: '2026-12-05', diasEnCurso: 3 },
      { activo_id: 'b', dias: 1, pasos: 1, promedio: 1, enCursoDesde: null, diasEnCurso: 0 },
    ])
  })

  it('no corta la racha al cambiar de mes', () => {
    const m = ['2026-11-30', '2026-12-01'].map((fecha) => ({ activo_id: 'a', fecha, estado: 'Q' }))
    expect(tiemposEnEstado(m, 'Q')[0]).toMatchObject({ dias: 2, pasos: 1 })
  })

  it('devuelve vacío si nadie estuvo en el estado', () => {
    expect(tiemposEnEstado(celdas('a', 1, 'AAA'), 'Q')).toEqual([])
  })
})

describe('control de calidad y fallas repetidas', () => {
  const calcular = (estados: string) => calcularIndicadores(
    [{ activo_id: 'a', dias_observados: estados.length, dias_a: 0, dias_l: 0 } as ActivoFiabilidadDetalle],
    celdas('a', 1, estados).map((c) => ({ ...c, estado_codigo: c.estado })),
  )[0]

  it.each([
    ['TTQT', 1, 0], // Calidad rechaza: misma reparación
    ['QQT', 1, 0],
    ['QQ', 0, 0], // revisar no es fallar
    ['TDT', 2, 1], // salió disponible y volvió a fallar
    ['TQDT', 2, 1],
  ])('%s → %i fallas, %i repetidas', (estados, fallas, repetidas) => {
    expect(calcular(estados)).toMatchObject({ fallas_taller: fallas, reincidencias: repetidas })
  })
})

describe('alternar', () => {
  it('suma y quita estados sin tocar la lista original', () => {
    const base = ['A']
    expect(alternar(base, 'D')).toEqual(['A', 'D'])
    expect(alternar(['A', 'D'], 'A')).toEqual(['D'])
    expect(base).toEqual(['A'])
  })
})

describe('Excel comercial', () => {
  const equipo = {
    activo_id: 'a', patente: 'DJKL-18', equipamiento: 'Aljibe', marca: 'Mercedes-Benz', modelo: 'Actros',
    anio: 2012, capacidad: '15.000 L', ubicacion: 'CMP, Romeral', cliente: 'CMP', ult_lugar: 'Romeral',
  }

  it('trae solo las columnas marcadas en amarillo, más Q', async () => {
    const ws = (await libroComercial([equipo], [])).getWorksheet('Equipos')!
    expect((ws.getRow(1).values as string[]).slice(1)).toEqual([
      'Patente', 'Equipamiento', 'Marca', 'Modelo', 'Año', 'Capacidad', 'Estado del día',
      'Ubicación (planificador)', 'Cliente actual', 'Últ. arriendo lugar',
      'A — Arrendado', 'C — En contrato', 'L — Leasing', 'U — Uso interno', 'D — Disponible',
      'M — Mantención', 'T — Taller', 'Q — Control de calidad', 'F — Fuera de servicio',
      'H — Habilitación', 'R — Recepción', 'V — Venta',
    ])
  })

  it('cuenta los días por estado y toma el estado del último día', async () => {
    const ws = (await libroComercial([equipo], celdas('a', 1, 'CCMQ'))).getWorksheet('Equipos')!
    const fila = (ws.getRow(2).values as unknown[]).slice(1)
    expect(fila.slice(0, 10)).toEqual([
      'DJKL-18', 'Aljibe', 'Mercedes-Benz', 'Actros', 2012, '15.000 L',
      'Q — Control de calidad', 'CMP, Romeral', 'CMP', 'Romeral',
    ])
    expect(fila.slice(10)).toEqual([0, 2, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0])
  })
})
