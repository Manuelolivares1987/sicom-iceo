// [MIG790] Orden de trabajo de emergencia: fuera del KPI, número OT-, formulario
// mínimo y datos obligatorios para cerrar.
import { describe, expect, it } from 'vitest'
import { FILTRO_FUERA_KPI, esOtEmergencia, fueraDelKpi, labelServicio, prefijoServicio } from '@/lib/enex-servicio'
import { codigoCelda, enKpi, type ProgAvance } from '@/lib/enex-avance'
import {
  datosOtVacios, faenasDe, faltantesOt, motivoOt, pautaOtDe, puntosParaOt, type DatosOt, type PuntoOt,
} from '@/lib/enex-ot'
import { faltantesCierre } from '@/lib/enex-cierre'
import { textoEnergias } from '@/components/enex/informe/datos'
import type { EnexReporteSeguridad } from '@/lib/services/enex'

const prog = (id: string, tipo: string, extra: Partial<ProgAvance> = {}): ProgAvance => ({
  programacion_id: id, periodo_anio: 2026, periodo_mes: 12, fecha_programada: '2026-12-20', fecha_ejecucion: null,
  estado: null, cumplida: false, tipo_servicio: tipo, ...extra,
})

describe('OT de emergencia: nombre, número y KPI', () => {
  it('se llama «OT emergencia» y numera con OT-', () => {
    expect(labelServicio('ot_emergencia')).toBe('OT emergencia')
    expect(labelServicio('mantencion')).toBe('Mantención')
    expect(prefijoServicio('ot_emergencia')).toBe('OT')
    expect(prefijoServicio('calibracion')).toBe('CAL')
    expect(prefijoServicio('obra_civil')).toBe('OC')
    expect(prefijoServicio('mantencion')).toBe('MAN')
  })

  it('va fuera del KPI igual que la obra civil; mantención y calibración cuentan', () => {
    expect(fueraDelKpi('ot_emergencia')).toBe(true)
    expect(fueraDelKpi('obra_civil')).toBe(true)
    expect(fueraDelKpi('mantencion')).toBe(false)
    expect(fueraDelKpi('calibracion')).toBe(false)
    expect(fueraDelKpi(null)).toBe(false)
    expect(FILTRO_FUERA_KPI).toBe('(obra_civil,ot_emergencia)')
    expect(esOtEmergencia({ tipo_servicio: 'ot_emergencia' })).toBe(true)
    expect(esOtEmergencia({ tipo_servicio: 'mantencion' })).toBe(false)
  })

  it('enKpi saca la OT (aunque esté firmada) del avance del contrato', () => {
    const rows = [prog('m', 'mantencion'), prog('ot', 'ot_emergencia', { cumplida: true }), prog('oc', 'obra_civil')]
    expect(enKpi(rows).map((r) => r.programacion_id)).toEqual(['m'])
  })

  it('en la Gantt se ve «OT» sola o junto a lo programado', () => {
    expect(codigoCelda([{ tipo_servicio: 'ot_emergencia', esCamion: false }])).toBe('OT')
    expect(codigoCelda([{ tipo_servicio: 'mantencion', esCamion: false }, { tipo_servicio: 'ot_emergencia', esCamion: false }])).toBe('MP+OT')
    expect(codigoCelda([{ tipo_servicio: 'mantencion', esCamion: false }])).toBe('MP')
  })
})

const punto = (p: Partial<PuntoOt>): PuntoOt => ({
  instalacion_id: 'i1', instalacion: 'EDS Gasolina', instalacion_tipo: 'eess', es_comodin: false,
  faena_id: 'lb', faena: 'Lomas Bayas', pauta_ot_id: 'pauta-ot', ...p,
})
const datos = (d: Partial<DatosOt> = {}): DatosOt => ({
  faenaId: 'lb', instalacionId: 'i1', lugarNuevo: '', solicitante: 'Juan Pérez, supervisor ESM', pedido: 'Surtidor no despacha', ...d,
})

describe('formulario de la OT', () => {
  it('lista los puntos sin comodines ni obra civil, por faena', () => {
    const lista = puntosParaOt([
      punto({ instalacion_id: 'c', instalacion: 'Camión por asignar', instalacion_tipo: 'camion', es_comodin: true }),
      punto({ instalacion_id: 'oc', instalacion: 'Piso taller', instalacion_tipo: 'obra_civil', faena: 'Spence', faena_id: 'sp' }),
      punto({ instalacion_id: 'b', instalacion: 'Petrolera 2', faena: 'Centinela', faena_id: 'cen' }),
      punto({}),
    ])
    expect(lista.map((p) => p.instalacion_id)).toEqual(['b', 'i1'])
    expect(faenasDe(lista)).toEqual([{ id: 'cen', nombre: 'Centinela' }, { id: 'lb', nombre: 'Lomas Bayas' }])
  })

  it('la pauta de la OT se toma de cualquier punto descargado', () => {
    expect(pautaOtDe([punto({ pauta_ot_id: null }), punto({ pauta_ot_id: 'p9' })])).toBe('p9')
    expect(pautaOtDe([punto({ pauta_ot_id: null })])).toBeNull()
  })

  it('pide faena, punto (o lugar escrito), quién pidió y qué pidió', () => {
    expect(faltantesOt(datos())).toEqual([])
    expect(faltantesOt(datos({ faenaId: '', instalacionId: '', solicitante: '', pedido: 'x' })))
      .toEqual(['la faena', 'el punto o el lugar', 'quién la pidió en ESM', 'qué pidió ESM'])
    // Lugar que no está en la lista: basta con escribirlo.
    expect(faltantesOt(datos({ instalacionId: '', lugarNuevo: 'Bodega' }))).toEqual([])
    expect(faltantesOt(datos({ instalacionId: '', lugarNuevo: ' a ' }))).toEqual(['el punto o el lugar'])
  })

  it('el motivo dice quién la pidió y qué pidió', () => {
    expect(motivoOt('  Juan ', ' revisar surtidor ')).toBe('OT emergencia · pedida por Juan: revisar surtidor')
  })
})

describe('cierre de la OT', () => {
  const items = [
    { id: 'a', codigo: 'DS.SOLICITANTE', descripcion: 'Quién la pidió', bloque_orden: 0, obligatorio: true },
    { id: 'b', codigo: 'DS.HORA_INI', descripcion: 'Hora de llegada', bloque_orden: 0, obligatorio: false },
    { id: 'c', codigo: 'DS.HALLAZGO', descripcion: 'Qué se encontró', bloque_orden: 0, obligatorio: true },
    { id: 'd', codigo: '1.1', descripcion: 'Qué se hizo', bloque_orden: 1, obligatorio: true },
  ]
  it('los datos obligatorios del encabezado en blanco frenan el cierre', () => {
    const obs: Record<string, string> = { a: 'Juan', c: '  ' }
    const vacios = datosOtVacios(items, (id) => obs[id])
    expect(vacios.map((x) => x.id)).toEqual(['c'])
    const f = faltantesCierre({
      faltaPatente: false, faltaHojaPapel: false, actividadesTrabajadas: 1, actividades: [], faltaRetiro: false, faltaFirma: false,
      datosFaltantes: vacios.map((x) => ({ id: x.id, descripcion: x.descripcion })),
    })
    expect(f).toEqual([{ codigo: 'dato_servicio', itemId: 'c', texto: 'Falta llenar «Qué se encontró»' }])
  })
})

describe('informe: solo visita', () => {
  it('no habla de bloqueos cuando fue solo visita de verificación', () => {
    const s = { cuadrilla: [], bloqueos: 0, retiros: 0, sin_bloqueo_motivo: 'x', solo_visita: true } as unknown as EnexReporteSeguridad
    expect(textoEnergias(s)).toBe('Solo visita de verificación: no se intervino nada (sin bloqueos ni controles críticos)')
  })
})
