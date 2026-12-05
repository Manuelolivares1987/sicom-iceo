// ============================================================================
// Todas las colas sin subir del equipo, en una lista (Ola 0 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// La bandeja única (lib/offline/bandeja) es lo nuevo; las colas que ya existían
// (Calama, taller, pautas/despacho/bodega/bitácora/entrega de faena, ENEX)
// siguen con su lógica y su pantalla. «Pendientes» del panel las cuenta todas
// para que nadie cierre sesión o entregue el equipo con algo sin subir.
// Cada contador se carga perezoso: abrir el panel no arrastra el código de
// todas las apps de terreno.
// ============================================================================

export type ColaAntigua = { nombre: string; href: string; n: number }

const COLAS: Array<{ nombre: string; href: string; contar: () => Promise<number> }> = [
  { nombre: 'Operación Calama', href: '/m/calama', contar: async () => {
    const { calamaDB } = await import('@/lib/offline/calama-db')
    return calamaDB().sync_queue.where('status').anyOf('pending', 'error').count()
  } },
  { nombre: 'Taller (app del mecánico)', href: '/m/taller', contar: async () => {
    const { tallerDB } = await import('@/lib/offline/taller-db')
    const db = tallerDB()
    return (await db.pending.count()) + (await db.pendingPlan.count())
  } },
  { nombre: 'Revisión de equipos (pautas de faena)', href: '/m/franke/pauta',
    contar: async () => (await import('@/lib/offline/faena-pauta-offline')).pendientesCount() },
  { nombre: 'Despacho de combustible', href: '/m/franke/despacho', contar: async () => {
    const m = await import('@/lib/offline/combustible-faena-offline')
    return (await m.pendientesCount()) + (await m.movimientosPendientesCount())
  } },
  { nombre: 'Bodega de faena', href: '/m/franke/bodega',
    contar: async () => (await import('@/lib/offline/bodega-faena-offline')).pendientesCount() },
  { nombre: 'Bitácora del turno', href: '/m/franke/bitacora',
    contar: async () => (await import('@/lib/offline/faena-bitacora-offline')).pendientesCount() },
  { nombre: 'Entrega de turno', href: '/m/franke/entrega',
    contar: async () => (await import('@/lib/offline/faena-entrega-offline')).pendientesCount() },
  { nombre: 'ENEX terreno', href: '/m/enex',
    contar: async () => (await import('@/lib/offline/enex-offline')).getEnexPendingCount() },
]

/** Contadores de las colas antiguas (las que no son la bandeja). Una que falle cuenta 0. */
export async function contarColasAntiguas(): Promise<ColaAntigua[]> {
  return Promise.all(COLAS.map(async (c) => {
    let n = 0
    try { n = await c.contar() } catch { /* sin base o ilegible */ }
    return { nombre: c.nombre, href: c.href, n }
  }))
}
