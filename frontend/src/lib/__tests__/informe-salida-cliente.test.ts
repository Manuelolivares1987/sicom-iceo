import { describe, expect, it } from 'vitest'
import { admiteVersionCliente, informeParaEnlace, papelesParaCliente, versionCliente } from '@/lib/informe-salida-cliente'
import type { InformeSalida, InformeSalidaItem } from '@/lib/services/informe-salida'

const item = (resultado: InformeSalidaItem['resultado'], descripcion: string, observacion: string | null = null): InformeSalidaItem => ({
  descripcion, resultado, observacion, foto_url: `https://x/${descripcion}.jpg`, critico: false, aplica_tipo: true,
  mediciones: null,
})

const base = (): InformeSalida => ({
  auditoria_id: 'a1', folio: 'INF-SAL-202612-0001', resultado: 'aprobado_con_observaciones',
  fecha: '2026-12-22', vigente_hasta: '2026-12-25', dias_vigencia: 3,
  observaciones: 'Se recomienda pintar el estanque', motivo_rechazo: null, puntaje: null,
  calidad_tecnica_ok: true, documentacion_ok: true,
  auditor: { nombre: 'Auditor', firma_url: 'https://x/firma.png' },
  equipo: {
    id: 'e1', patente: 'JTYK-88', codigo: null, nombre: null, tipo: null, tipo_equipamiento: null,
    marca: null, modelo: null, anio: null, kilometraje: null, horas_uso: null,
    cliente: null, contrato: null, faena: null,
  },
  resumen: { total: 5, ok: 2, no_ok: 2, na: 1 },
  bloques: [
    { bloque: 'b2_estado_exterior', orden: '2', categoria: 'tecnica', items: [
      item('ok', 'Parabrisas', 'nota interna del taller'),
      item('no_ok', 'Pintura estanque', 'Mejorar pintura'),
    ] },
    { bloque: 'b7_cierre_recepcion', orden: '7', categoria: 'tecnica', items: [
      item('no_ok', 'Observaciones del operador', 'Pintar estanque'),
    ] },
    { bloque: 'b1_documentacion', orden: '1', categoria: 'documentacion', items: [
      item('ok', 'SOAP'), item('na', 'Mobileye'),
    ] },
  ],
  hallazgos: [{ descripcion: 'Pintura estanque', observacion: 'Mejorar pintura', foto_url: null, critico: false, bloque: 'b2_estado_exterior' }],
  pendientes: [{ descripcion: 'Pintar', sistema: null, severidad: 'baja', diferible: true, plazo: null, estado: 'pendiente' }],
  documentos: [{ tipo: 'SOAP', numero: '1', entidad: null, vence: '2027-03-31', estado: 'vigente', bloqueante: false }],
})

describe('versionCliente', () => {
  it('omite los NO OK y deja los conformes y los que no aplican, con su foto', () => {
    const c = versionCliente(base())
    const descs = c.bloques.flatMap((b) => b.items.map((i) => i.descripcion))
    expect(descs).toEqual(['Parabrisas', 'SOAP', 'Mobileye'])
    expect(c.bloques.flatMap((b) => b.items).every((i) => i.foto_url)).toBe(true)
  })

  it('quita el bloque que solo tenía observaciones internas', () => {
    expect(versionCliente(base()).bloques.map((b) => b.bloque)).not.toContain('b7_cierre_recepcion')
  })

  it('no lleva hallazgos, pendientes ni comentarios internos', () => {
    const c = versionCliente(base())
    expect(c.hallazgos).toEqual([])
    expect(c.pendientes).toEqual([])
    expect(c.observaciones).toBeNull()
    expect(c.bloques.flatMap((b) => b.items).every((i) => i.observacion === null)).toBe(true)
  })

  it('recalcula el resumen con lo que se muestra', () => {
    expect(versionCliente(base()).resumen).toEqual({ total: 3, ok: 2, no_ok: 0, na: 1 })
  })

  it('el equipo liberado con observaciones sale como aprobado', () => {
    expect(versionCliente(base()).resultado).toBe('aprobado')
  })

  it('conserva documentación, firma y folio', () => {
    const c = versionCliente(base())
    expect(c.documentos).toHaveLength(1)
    expect(c.auditor.firma_url).toBe('https://x/firma.png')
    expect(c.folio).toBe('INF-SAL-202612-0001')
  })

  it('no modifica el informe interno', () => {
    const inf = base()
    versionCliente(inf)
    expect(inf.hallazgos).toHaveLength(1)
    expect(inf.bloques[0].items[0].observacion).toBe('nota interna del taller')
  })
})

describe('admiteVersionCliente', () => {
  it('solo para equipos liberados', () => {
    expect(admiteVersionCliente({ resultado: 'aprobado' })).toBe(true)
    expect(admiteVersionCliente({ resultado: 'aprobado_con_observaciones' })).toBe(true)
    expect(admiteVersionCliente({ resultado: 'rechazado' })).toBe(false)
    expect(admiteVersionCliente({ resultado: 'pendiente' })).toBe(false)
  })
})

describe('informeParaEnlace', () => {
  it('no manda al cliente nada interno', () => {
    const texto = JSON.stringify(informeParaEnlace(base()))
    for (const interno of ['no_ok":"', 'Pintura estanque', 'Mejorar pintura', 'nota interna', 'recomienda pintar', '"a1"', '"e1"']) {
      expect(texto).not.toContain(interno)
    }
    expect(texto).toContain('Parabrisas')
  })
  it('deja fuera la factura de compra aunque tenga nombre propio', () => {
    expect(papelesParaCliente([{ tipo: 'factura_compra', tipo_otro: 'Factura Volvo' }, { tipo: 'soap', tipo_otro: null }]))
      .toEqual([{ tipo: 'soap', tipo_otro: null }])
  })
})
