import { describe, expect, it } from 'vitest'
import { claveEsPersistible } from '@/lib/offline/consultas-persistentes'
import { fechaDeLaCarga, rutaEvidenciaSalida } from '@/lib/offline/bodega-panel-offline'
import { dataUrlABlob, esArchivoRepetido, extensionDe } from '@/lib/offline/operacion-con-archivos'

// [Ola 2 offline] Bodega y combustible del panel sin señal.
describe('bodega sin señal: qué se guarda', () => {
  it('las pantallas del grupo Bodega se guardan (stock en unidades, vales, conteo, combustible)', () => {
    for (const k of [
      ['bodega-mundos'], ['comb-auditoria', 'por_revisar'], ['bodega-hoy'],
      ['combustible', 'estanques-activos'], ['combustible', 'activos'], ['combustible', 'faenas'],
      ['combustible', 'externos-autorizados'], ['bodega-salida', 'ots-validas'], ['bodega-salida', 'cecos'],
      ['tickets', 'all'], ['ticket-items', 't1'], ['bodegas-tickets'], ['stock-productos', 'b1', 'p1,p2'],
      ['vales-disponibilidad'], ['bodega-solicitudes', 'pendiente'], ['materiales-pendientes-despacho'],
      ['stock-bodega', { below_minimum: true }], ['conteos', undefined], ['conteo-detalle', 'c1'],
      ['productos-conteo'], ['inventario-puede-aprobar'], ['bodega-envios', 'b1'], ['bodegas-lista'], ['ingresos-recientes'], ['seguimiento-repuestos'],
    ]) {
      expect(claveEsPersistible(k), JSON.stringify(k)).toBe(true)
    }
  })

  it('la valorización y lo de compras no se guardan', () => {
    for (const k of [['valorizacion-total', undefined], ['pendientes-compra', ['p1']], ['bodega-oc'], ['costos-fifo']]) {
      expect(claveEsPersistible(k), JSON.stringify(k)).toBe(false)
    }
  })
})

describe('carga de combustible encolada', () => {
  it('la ruta de cada foto es fija por client_uuid (reintentar no la duplica)', () => {
    expect(rutaEvidenciaSalida('e1', 'u1', 'foto_ini', 'jpg')).toBe('medidor/e1/offline-u1-foto_ini.jpg')
    expect(rutaEvidenciaSalida('e1', 'u1', 'foto_ini', 'jpg')).toBe(rutaEvidenciaSalida('e1', 'u1', 'foto_ini', 'jpg'))
  })

  it('si sube tarde, queda con la hora en que se hizo (no la de subida)', () => {
    const hecho = '2026-12-05T10:00:00.000Z'
    const t = Date.parse(hecho)
    expect(fechaDeLaCarga({ fecha_movimiento: null, hecho_at: hecho }, t + 30_000)).toBeNull()
    expect(fechaDeLaCarga({ fecha_movimiento: null, hecho_at: hecho }, t + 3 * 3600_000)).toBe(hecho)
    expect(fechaDeLaCarga({ fecha_movimiento: '2026-12-01T00:00:00Z', hecho_at: hecho }, t + 3 * 3600_000)).toBe('2026-12-01T00:00:00Z')
  })

  it('reconoce «ya estaba subido» de Storage', () => {
    expect(esArchivoRepetido({ statusCode: '409', message: 'x' })).toBe(true)
    expect(esArchivoRepetido({ message: 'The resource already exists' })).toBe(true)
    expect(esArchivoRepetido({ statusCode: '400', message: 'Bad' })).toBe(false)
  })

  it('la firma del lienzo se guarda como PNG', () => {
    const b = dataUrlABlob('data:image/png;base64,iVBORw0KGgo=')
    expect(b.type).toBe('image/png')
    expect(extensionDe(b)).toBe('png')
    expect(extensionDe(new Blob([], { type: 'image/jpeg' }))).toBe('jpg')
  })
})
