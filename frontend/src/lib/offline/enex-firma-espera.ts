// Servicios que este teléfono mandó a firmar a ENEX. Cuando ENEX firma desde su
// enlace nadie se enteraba y el informe quedaba sin rehacer: al ver el servicio
// cumplido se avisa al supervisor y se pide el informe firmado con su correo.

import type { EnexPendiente } from '@/lib/services/enex'
import { enexDB } from './enex-db'

const PREFIJO = 'espera-firma:'

export async function anotarEsperaFirma(programacionId: string): Promise<void> {
  await enexDB().cache.put({ key: `${PREFIJO}${programacionId}`, value: true, updated_at: new Date().toISOString() })
}

/**
 * Los que ya firmó ENEX. Deja anotado el informe y el correo, y no los repite:
 * en una sola transacción, porque la lista se refresca varias veces seguidas.
 */
export async function recogerFirmados(servicios: EnexPendiente[]): Promise<EnexPendiente[]> {
  const db = enexDB()
  const cumplidos = new Map(servicios.filter((s) => s.cumplida).map((s) => [s.programacion_id, s]))
  if (cumplidos.size === 0) return []
  return db.transaction('rw', db.cache, db.drafts, async () => {
    const esperas = await db.cache.where('key').startsWith(PREFIJO).toArray()
    const firmados: EnexPendiente[] = []
    for (const e of esperas) {
      const s = cumplidos.get(e.key.slice(PREFIJO.length))
      if (!s) continue
      firmados.push(s)
      // El borrador que quedó de antes de mandar a firmar taparía lo ya firmado.
      const d = await db.drafts.get(s.programacion_id)
      if (d && d.updated_at <= e.updated_at) await db.drafts.delete(s.programacion_id)
      await db.cache.put({ key: `correo:${s.programacion_id}`,
        value: { programacion_id: s.programacion_id, cierre: true, intentos: 0 }, updated_at: new Date().toISOString() })
      await db.cache.delete(`${PREFIJO}${s.programacion_id}`)
    }
    return firmados
  })
}
