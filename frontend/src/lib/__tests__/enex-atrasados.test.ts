import { expect, test } from 'vitest'
import { resumenAtrasados } from '@/lib/enex-atrasados'

const s = (fecha: string | null, extra = {}) => ({ fecha_programada: fecha, cumplida: false, estado: null, por_reprogramar_motivo: null, ...extra })

test('cuenta lo vencido sin cerrar y separa lo que solo espera firma', () => {
  const r = resumenAtrasados([s('2026-12-09', { estado: 'ejecutada' }), s('2026-12-02'), s('2026-12-01')], '2026-12-16')
  expect(r).toMatchObject({ total: 3, sinHacer: 2, porFirmar: 1, masAntigua: '2026-12-01', titulo: '2 servicios atrasados · 1 espera firma' })
})

test('no cuenta hoy, lo futuro, lo cumplido, lo sin fecha ni lo que quedó por reprogramar', () => {
  const r = resumenAtrasados([
    s('2026-12-16'), s('2026-12-21'), s(null), s('2026-12-01', { cumplida: true }), s('2026-12-01', { por_reprogramar_motivo: 'ESM' }),
  ], '2026-12-16')
  expect(r.total).toBe(0)
})

test('sin la fecha del teléfono todavía no hay atrasados', () => expect(resumenAtrasados([s('2026-12-01')], '').total).toBe(0))
