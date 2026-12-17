import { beforeEach, describe, expect, test, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase', () => ({
  supabase: { rpc: (...a: unknown[]) => ({ abortSignal: (s: AbortSignal) => rpc(...a, s) as Promise<unknown> }) },
}))

const falta = (texto: string) => [{ codigo: 'fotos' as const, texto }]
const SERV = { programacion_id: 'p1', numero_servicio: 'MAN-1' }
const cargar = () => import('@/lib/offline/enex-cierre-frenado')

describe('cierres frenados', () => {
  beforeEach(() => {
    vi.resetModules()
    rpc.mockReset().mockResolvedValue({ error: null })
    const datos = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => datos.get(k) ?? null,
      setItem: (k: string, v: string) => { datos.set(k, v) },
      removeItem: (k: string) => { datos.delete(k) },
    })
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'prueba' })
  })

  test('sin señal se guarda; al volver se envía una vez', async () => {
    const m = await cargar()
    vi.stubGlobal('navigator', { onLine: false, userAgent: 'prueba' })
    m.anotarCierreFrenado(SERV, falta('x'))
    expect(await m.enviarCierresFrenados()).toBe(0)
    expect(rpc).not.toHaveBeenCalled()
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'prueba' })
    expect(await m.enviarCierresFrenados()).toBe(1)
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_tipo: 'cierre_enex', p_extra: { programacion_id: 'p1', online: false } })
    expect(await m.enviarCierresFrenados()).toBe(0)
  })

  test('repetir el mismo intento no duplica; si cambia lo que falta, sí se anota', async () => {
    const m = await cargar()
    m.anotarCierreFrenado(SERV, falta('x'))
    m.anotarCierreFrenado(SERV, falta('x'))
    m.anotarCierreFrenado(SERV, falta('y'))
    expect(await m.enviarCierresFrenados()).toBe(2)
  })

  test('si el servidor falla, queda para la próxima y no lanza error', async () => {
    const m = await cargar()
    m.anotarCierreFrenado(SERV, falta('x'))
    rpc.mockRejectedValueOnce(new Error('red'))
    expect(await m.enviarCierresFrenados()).toBe(0)
    expect(await m.enviarCierresFrenados()).toBe(1)
  })

  test('con señal mala no queda colgado: corta a los 10 s y reintenta después', async () => {
    vi.useFakeTimers()
    const m = await cargar()
    m.anotarCierreFrenado(SERV, falta('x'))
    rpc.mockImplementationOnce((_n: string, _a: unknown, s: AbortSignal) =>
      new Promise((resolve) => { s.addEventListener('abort', () => resolve({ error: { message: 'abort' } })) }))
    const envio = m.enviarCierresFrenados()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await envio).toBe(0)
    vi.useRealTimers()
    expect(await m.enviarCierresFrenados()).toBe(1)
  })
})
