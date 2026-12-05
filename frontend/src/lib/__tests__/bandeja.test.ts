import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as B from '@/lib/offline/bandeja'

let enLinea = true
let conSesion = true
vi.mock('@/lib/conectividad', () => ({ estaEnLinea: () => enLinea }))
vi.mock('@/lib/supabase', () => ({
  haySesionServidor: () => conSesion,
  leerSesionPersistida: () => ({ user: { id: 'u1' } }),
}))


const errorPg = (code: string, message: string) => Object.assign(new Error(message), { code })

describe('bandeja de salida de terreno', () => {
  beforeEach(async () => {
    enLinea = true; conSesion = true
    for (const o of await B.listarBandeja()) await B.descartar(o.id)
  })

  it('clasifica errores: señal/sesión esperan, duplicado = subido, regla = rechazo', () => {
    expect(B.esTransitorio(new TypeError('Failed to fetch'))).toBe(true)
    expect(B.esTransitorio(errorPg('42501', 'No autorizado'))).toBe(true)
    expect(B.esTransitorio(errorPg('PGRST301', 'JWT expired'))).toBe(true)
    expect(B.esDuplicado(errorPg('23505', 'duplicate key'))).toBe(true)
    expect(B.esTransitorio(errorPg('P0001', 'El folio ya fue usado en otra carga'))).toBe(false)
  })

  it('sube, no duplica el mismo identificador y no re-sube la foto ya subida', async () => {
    let intentos = 0
    const subirFoto = vi.fn(async () => 'https://s/foto.jpg')
    B.registrarTipo('t-ok', async (_op, subirBlob) => {
      await subirBlob('foto', subirFoto)
      intentos++
      if (intentos === 1) throw new TypeError('Failed to fetch') // se corta después de subir la foto
    })
    await B.encolar({ id: 'x1', tipo: 't-ok', resumen: 'r', payload: {}, blobs: { foto: new Blob(['a']) } })
    await B.encolar({ id: 'x1', tipo: 't-ok', resumen: 'r', payload: {} })
    expect((await B.listarBandeja()).length).toBe(1)

    expect(await B.sincronizarBandeja()).toBe(0)
    const tras = (await B.listarBandeja())[0]
    expect(tras.estado).toBe('pendiente')
    expect(tras.proximo_at).toBeGreaterThan(Date.now()) // espera antes de reintentar

    expect(await B.sincronizarBandeja(true)).toBe(1)
    expect(await B.contarBandeja()).toBe(0)
    expect(subirFoto).toHaveBeenCalledTimes(1)
  })

  it('sin sesión no intenta nada (no se marca rechazado)', async () => {
    const m = vi.fn(async () => undefined)
    B.registrarTipo('t-ses', m)
    await B.encolar({ id: 's1', tipo: 't-ses', resumen: 'r', payload: {} })
    conSesion = false
    expect(await B.sincronizarBandeja(true)).toBe(0)
    expect(m).not.toHaveBeenCalled()
    expect((await B.listarBandeja())[0].estado).toBe('pendiente')
  })

  it('duplicado en el servidor = ya estaba: se da por subido', async () => {
    B.registrarTipo('t-dup', async () => { throw errorPg('23505', 'duplicate key') })
    await B.encolar({ id: 'd1', tipo: 't-dup', resumen: 'r', payload: {} })
    expect(await B.sincronizarBandeja(true)).toBe(1)
    expect(await B.contarBandeja()).toBe(0)
  })

  it('regla de negocio: queda rechazada con el motivo, sin reintentos', async () => {
    B.registrarTipo('t-rech', async () => { throw errorPg('P0001', 'El camión no existe') })
    await B.encolar({ id: 'r1', tipo: 't-rech', resumen: 'r', payload: {} })
    await B.sincronizarBandeja(true)
    const o = (await B.listarBandeja())[0]
    expect(o.estado).toBe('rechazada')
    expect(o.error).toContain('El camión no existe')
  })

  it('sin permiso (42501) con sesión: espera, pero a los 10 intentos queda rechazada', async () => {
    B.registrarTipo('t-perm', async () => { throw errorPg('42501', 'permission denied') })
    await B.encolar({ id: 'p1', tipo: 't-perm', resumen: 'r', payload: {} })
    for (let i = 1; i < B.MAX_INTENTOS_SIN_PERMISO; i++) {
      await B.sincronizarBandeja(true)
      expect((await B.listarBandeja())[0].estado).toBe('pendiente')
    }
    await B.sincronizarBandeja(true)
    const o = (await B.listarBandeja())[0]
    expect(o.estado).toBe('rechazada')
    expect(o.error).toContain('Sin permiso')
    expect(await B.contarBandeja({ sinRechazadas: true })).toBe(0)
  })

  it('no sube lo que dejó otra persona en el equipo', async () => {
    const m = vi.fn(async () => undefined)
    B.registrarTipo('t-otro', m)
    await B.encolar({ id: 'o1', tipo: 't-otro', resumen: 'r', payload: {} })
    const { default: Dexie } = await import('dexie')
    const d = new Dexie('sicom-bandeja'); d.version(1).stores({ ops: 'id, tipo, estado, proximo_at, creado_at' })
    await d.table('ops').update('o1', { usuario_id: 'otra' }); d.close()
    expect(await B.sincronizarBandeja(true)).toBe(0)
    expect(m).not.toHaveBeenCalled()
  })
})
