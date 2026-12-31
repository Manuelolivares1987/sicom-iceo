import { describe, it, expect, beforeEach, vi } from 'vitest'
import { esCertificadoPdf, fotosAPdf, motivoArchivosInvalidos, motivoDatosInvalidos, puedeSubirCertificado, tieneCabeceraPdf } from '@/lib/enex-certificado'
import type { EnexPendiente } from '@/lib/services/enex'

// Certificado de calibración firmado en papel: viaja por la cola «Por enviar».
// Base simulada igual que enex-offline-cola.test.ts.
//
// Cola «Por enviar» de la app ENEX con señal de faena: intermitente, o antena
// que acepta la conexión y no cursa datos. Lo que se prueba es lo que hacía
// inservible la app: el envío que se corta y vuelve a subir todo, el botón
// Guardar que queda girando, y fotos borradas del teléfono que la pantalla
// todavía usa.

type Row = Record<string, unknown>
function tabla(pk: string) {
  const m = new Map<string, Row>()
  return {
    m,
    get: async (k: string) => (m.has(k) ? { ...m.get(k)! } : undefined),
    put: async (r: Row) => { m.set(r[pk] as string, { ...r }) },
    update: async (k: string, patch: Row) => { if (m.has(k)) m.set(k, { ...m.get(k)!, ...patch }); return m.has(k) ? 1 : 0 },
    delete: async (k: string) => { m.delete(k) },
    toArray: async () => Array.from(m.values()).map((r) => ({ ...r })),
    bulkGet: async (ks: string[]) => ks.map((k) => (m.has(k) ? { ...m.get(k)! } : undefined)),
    bulkDelete: async (ks: string[]) => { ks.forEach((k) => m.delete(k)) },
    each: async (fn: (r: Row) => void) => { Array.from(m.values()).forEach((r) => fn(r)) },
    count: async () => m.size,
    where: (campo: string) => ({
      equals: (v: string) => ({
        delete: async () => { for (const [k, r] of Array.from(m.entries())) if (r[campo] === v) m.delete(k) },
        first: async () => Array.from(m.values()).find((r) => r[campo] === v),
      }),
      startsWith: (pre: string) => ({ count: async () => Array.from(m.values()).filter((r) => String(r[campo]).startsWith(pre)).length, toArray: async () => Array.from(m.values()).filter((r) => String(r[campo]).startsWith(pre)) }),
    }),
  }
}

const db = { pending: tabla('local_id'), blobs: tabla('blob_id'), drafts: tabla('programacion_id'), cache: tabla('key') }
let seq = 0
vi.mock('@/lib/offline/enex-db', () => ({ enexDB: () => db, newId: () => `id${++seq}` }))

// La cola solo sube con sesión válida (20-11-2026): acá se simula que la hay.
vi.mock('@/lib/supabase', () => ({ haySesionServidor: () => true, supabase: {} }))

const subirEvidenciaEnex = vi.fn()
const ejecutarPauta = vi.fn()
const guardarRepuestosEnex = vi.fn()
const subirCertificadoFirmado = vi.fn()
const cerrarConCertificado = vi.fn()
const terrenoCamion = vi.fn()
const omitirInicioSeguro = vi.fn()
vi.mock('@/lib/services/enex', () => ({
  getTerrenoPendientes: vi.fn(), getPautaItems: vi.fn(), getEjecucionItems: vi.fn(),
  getPendientePorId: vi.fn(), getPlanTareasDia: vi.fn(), guardarRepuestosEnex: (...a: unknown[]) => guardarRepuestosEnex(...a),
  subirEvidenciaEnex: (...a: unknown[]) => subirEvidenciaEnex(...a),
  subirFirmaEnex: vi.fn(async () => 'https://s/firma.png'),
  ejecutarPauta: (...a: unknown[]) => ejecutarPauta(...a),
  subirCertificadoFirmado: (...a: unknown[]) => subirCertificadoFirmado(...a),
  cerrarConCertificado: (...a: unknown[]) => cerrarConCertificado(...a),
  terrenoCamion: (...a: unknown[]) => terrenoCamion(...a),
  omitirInicioSeguro: (...a: unknown[]) => omitirInicioSeguro(...a),
}))


const PROG = { programacion_id: 'prog-1', instalacion: 'EESS Encuentro', faena: 'Centinela', cumplida: false, estado: null } as unknown as EnexPendiente
const pdf = () => new Blob(['%PDF-1.4 firmado'], { type: 'application/pdf' })
const encolar = async (archivos = [pdf()], prog = PROG) => {
  const { queueCertificado } = await import('@/lib/offline/enex-offline')
  return queueCertificado({ prog, archivos, fecha: '2026-12-16', firmante: 'Encargado ESM', ejecutor: 'Técnico Uno' })
}
const enLinea = (onLine: boolean) => vi.stubGlobal('navigator', { onLine })
const ops = () => Array.from(db.cache.m.values()).filter((r) => String(r.key).startsWith('op:'))

beforeEach(() => {
  Object.values(db).forEach((t) => t.m.clear())
  for (const f of [subirCertificadoFirmado, cerrarConCertificado, terrenoCamion, ejecutarPauta, subirEvidenciaEnex]) f.mockReset()
  subirCertificadoFirmado.mockResolvedValue('https://s/cert.pdf')
  cerrarConCertificado.mockResolvedValue(undefined)
  enLinea(false)
})

describe('validaciones del certificado', () => {
  const f = (type: string, name = 'a', size = 10) => ({ type, name, size })
  it('acepta un PDF o varias fotos; rechaza mezclas, vacíos y otros formatos', () => {
    expect(motivoArchivosInvalidos([f('application/pdf')])).toBeNull()
    expect(motivoArchivosInvalidos([f('', 'cert.PDF')])).toBeNull()
    expect(motivoArchivosInvalidos([f('image/jpeg'), f('image/heic')])).toBeNull()
    expect(motivoArchivosInvalidos([])).toMatch(/Elige/)
    expect(motivoArchivosInvalidos([f('application/pdf'), f('image/jpeg')])).toMatch(/mezclados/)
    expect(motivoArchivosInvalidos([f('application/pdf', 'a', 16 * 1024 * 1024)])).toMatch(/15 MB/)
    expect(motivoArchivosInvalidos([f('application/vnd.ms-excel', 'x.xls')])).toMatch(/Solo se acepta/)
    expect(motivoArchivosInvalidos(Array.from({ length: 11 }, () => f('image/jpeg')))).toMatch(/Máximo/)
  })
  it('exige fecha no futura y quién firmó', () => {
    const b = { fecha: '2026-12-16', firmante: 'Ana Soto', hoy: '2026-12-17' }
    expect(motivoDatosInvalidos(b)).toBeNull()
    expect(motivoDatosInvalidos({ ...b, fecha: '2026-12-18' })).toMatch(/futura/)
    expect(motivoDatosInvalidos({ ...b, fecha: '' })).toMatch(/fecha/)
    expect(motivoDatosInvalidos({ ...b, firmante: '  ' })).toMatch(/firmó/)
  })
  it('detecta un archivo que no es PDF por dentro, el rol y el certificado en papel', async () => {
    expect(await tieneCabeceraPdf(pdf())).toBe(true)
    expect(await tieneCabeceraPdf(new Blob(['hola']))).toBe(false)
    expect(puedeSubirCertificado('supervisor')).toBe(true)
    expect(puedeSubirCertificado('operador_calama')).toBe(false)
    expect(esCertificadoPdf('https://s/x.pdf')).toBe(true)
    expect(esCertificadoPdf('https://s/firma.png')).toBe(false)
  })
  it('junta las fotos en un PDF, una hoja por página', async () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
    const out = await fotosAPdf([new Blob([png]), new Blob([png])])
    const { PDFDocument } = await import('pdf-lib')
    expect((await PDFDocument.load(await out.arrayBuffer())).getPageCount()).toBe(2)
  })
})

describe('certificado firmado en la cola', () => {
  it('sin señal queda guardado; al volver sube, cierra una vez y limpia el teléfono', async () => {
    expect(await encolar()).toEqual({ synced: false })
    const { getBandejaEnex, getEnexPendingCount, syncEnexPending } = await import('@/lib/offline/enex-offline')
    expect(await getEnexPendingCount()).toBe(1)
    expect((await getBandejaEnex())[0]).toMatchObject({ etiqueta: 'Certificado', estado: 'en_espera' })
    enLinea(true)
    expect(await syncEnexPending()).toEqual({ ok: 1, failed: 0 })
    expect(cerrarConCertificado).toHaveBeenCalledWith(expect.objectContaining({
      programacionId: 'prog-1', url: 'https://s/cert.pdf', fecha: '2026-12-16', firmante: 'Encargado ESM' }))
    expect(ops()).toHaveLength(0)
    expect(db.blobs.m.size).toBe(0)
    expect(db.cache.m.has('correo:prog-1')).toBe(true)
    await syncEnexPending()
    expect(cerrarConCertificado).toHaveBeenCalledTimes(1)
  })

  it('un motivo de inicio seguro rechazado no frena el certificado ni se puede descartar', async () => {
    const { registrarInicioOmitido, syncEnexPending, getBandejaEnex, descartarEnex } = await import('@/lib/offline/enex-offline')
    omitirInicioSeguro.mockRejectedValue(new Error('Sin permiso.'))
    await registrarInicioOmitido(PROG, 'ESM pidió calibrar otro camión')
    await encolar()
    enLinea(true)
    expect(await syncEnexPending()).toEqual({ ok: 1, failed: 1 })
    expect(cerrarConCertificado).toHaveBeenCalledTimes(1)
    const [fila] = await getBandejaEnex()
    expect(fila).toMatchObject({ etiqueta: 'Inicio seguro saltado', estado: 'error', no_descartable: true })
    await expect(descartarEnex(fila.local_id)).rejects.toThrow(/no se puede descartar/)
    omitirInicioSeguro.mockResolvedValue(undefined)
    await syncEnexPending()
    expect(omitirInicioSeguro).toHaveBeenLastCalledWith(expect.objectContaining({ programacionId: 'prog-1', motivo: 'ESM pidió calibrar otro camión' }))
    expect(ops()).toHaveLength(0)
  })

  it('si se corta después de subir el archivo, el reintento no lo vuelve a subir', async () => {
    await encolar()
    const { syncEnexPending, getBandejaEnex } = await import('@/lib/offline/enex-offline')
    enLinea(true)
    cerrarConCertificado.mockRejectedValueOnce(new Error('Failed to fetch'))
    expect(await syncEnexPending()).toEqual({ ok: 0, failed: 1 })
    expect((await getBandejaEnex())[0]).toMatchObject({ estado: 'error', motivo: 'Señal insuficiente para terminar el envío' })
    expect(await syncEnexPending()).toEqual({ ok: 1, failed: 0 })
    expect(subirCertificadoFirmado).toHaveBeenCalledTimes(1)
  })

  it('espera a que llegue la patente del camión antes de cerrar', async () => {
    await encolar()
    db.cache.m.set('op:0', { key: 'op:0', value: { id: 'o0', tipo: 'camion', titulo: 't', programacion_id: 'prog-1', patente: 'TBGJ72', created_at: '0' } })
    terrenoCamion.mockRejectedValueOnce(new Error('Failed to fetch'))
    const { syncEnexPending } = await import('@/lib/offline/enex-offline')
    enLinea(true)
    await syncEnexPending()
    expect(cerrarConCertificado).not.toHaveBeenCalled()
    terrenoCamion.mockResolvedValue({})
    await syncEnexPending()
    expect(cerrarConCertificado).toHaveBeenCalledTimes(1)
  })

  it('subirlo de nuevo reemplaza el archivo que esperaba; descartarlo lo borra y el servicio vuelve a pendiente', async () => {
    await encolar()
    await encolar()
    expect(ops()).toHaveLength(1)
    expect(db.blobs.m.size).toBe(1)
    expect(db.cache.m.get('patch:prog-1')?.value).toMatchObject({ cumplida: true })
    const { descartarEnex } = await import('@/lib/offline/enex-offline')
    await descartarEnex((ops()[0].value as { id: string }).id)
    expect(ops()).toHaveLength(0)
    expect(db.blobs.m.size).toBe(0)
    expect(db.cache.m.has('patch:prog-1')).toBe(false)
  })

  it('cambiado mientras se registraba: el nuevo corrige al anterior y sigue viéndose cerrado', async () => {
    await encolar()
    const { syncEnexPending } = await import('@/lib/offline/enex-offline')
    enLinea(true)
    subirCertificadoFirmado.mockResolvedValueOnce('https://s/viejo.pdf').mockResolvedValueOnce('https://s/nuevo.pdf')
    cerrarConCertificado.mockImplementationOnce(async () => { enLinea(false); await encolar(); enLinea(true) })
    await syncEnexPending()
    expect(ops()).toHaveLength(1)
    expect(db.cache.m.get('patch:prog-1')?.value).toMatchObject({ cumplida: true })
    await syncEnexPending()
    expect(cerrarConCertificado).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'https://s/nuevo.pdf', previas: ['https://s/viejo.pdf'] }))
    expect(ops()).toHaveLength(0)
  })

  it('descartado mientras salía otro envío: no se registra', async () => {
    await encolar()
    await encolar([pdf()], { ...PROG, programacion_id: 'prog-2' })
    const { syncEnexPending, descartarEnex } = await import('@/lib/offline/enex-offline')
    const segundo = ops().find((o) => (o.value as { programacion_id: string }).programacion_id === 'prog-2')!
    enLinea(true)
    const salieron: string[] = []
    cerrarConCertificado.mockImplementation(async (a: { programacionId: string }) => {
      salieron.push(a.programacionId)
      await descartarEnex((segundo.value as { id: string }).id)
    })
    await syncEnexPending()
    expect(salieron).toEqual(['prog-1'])
  })
})
