// ============================================================================
// Entrega de EPP sin señal (MIG750, 05-12-2026)
// ----------------------------------------------------------------------------
// Antes: si la firma no alcanzaba a subir (sin señal en faena), la entrega se
// perdía y el trabajador ya se había ido. Ahora toda entrega pasa primero por
// la bandeja del teléfono (IndexedDB, lib/offline/bandeja): la firma viaja
// como Blob y se sube sola cuando hay señal.
//   · Identificador = cliente_uuid de la entrega: reintentar nunca duplica
//     (fn_prevencion_epp_registrar lo revisa) y la firma cae en la misma ruta.
//   · Trabajador agregado sin señal: viaja junto a la entrega y se da de alta
//     primero (si el RUT ya existía, se usa esa persona).
// ============================================================================

import { encolar, registrarTipo, sincronizarBandeja, listarBandeja, descartar, type OperacionBandeja } from '@/lib/offline/bandeja'
import {
  agregarTrabajadorEpp, registrarEntregaEpp, subirFirmaEpp, type TrabajadorNuevo,
} from '@/lib/services/prevencion-epp'

export const TIPO_EPP = 'epp-entrega'

export interface EntregaEppLocal {
  cliente_uuid: string
  personal_id: string
  faena_id: string
  fecha: string
  motivo: string
  instruccion_uso: boolean
  observacion: string | null
  items: { epp_codigo: string, cantidad: number, talla: string | null }[]
  /** Solo para mostrar en «Por enviar». */
  trabajador_nombre: string
  elementos: string
  trabajador_nuevo?: TrabajadorNuevo | null
}

registrarTipo(TIPO_EPP, async (op, subirBlob) => {
  const p = op.payload as unknown as EntregaEppLocal
  let personalId = p.personal_id
  if (p.trabajador_nuevo) personalId = (await agregarTrabajadorEpp(p.trabajador_nuevo)).id
  const firma_path = await subirBlob('firma', (b) => subirFirmaEpp(b, p.faena_id, p.fecha, p.cliente_uuid))
  if (!firma_path) throw Object.assign(new Error('Falta la firma del trabajador.'), { code: 'P0001' })
  await registrarEntregaEpp({
    cliente_uuid: p.cliente_uuid, personal_id: personalId, faena_id: p.faena_id, fecha: p.fecha,
    motivo: p.motivo, instruccion_uso: p.instruccion_uso, observacion: p.observacion, firma_path, items: p.items,
  })
})

export type ResultadoEnvio = { estado: 'enviada' } | { estado: 'en_telefono' } | { estado: 'rechazada', error: string }

/**
 * Guarda la entrega en el teléfono y trata de enviarla en el acto.
 * - enviada: llegó a la oficina.
 * - en_telefono: sin señal; se envía sola cuando vuelva.
 * - rechazada: la base no la aceptó por una regla (se saca de la bandeja para
 *   que se corrija en el formulario y se vuelva a registrar).
 */
export async function guardarYEnviarEntregaEpp(e: EntregaEppLocal, firma: Blob): Promise<ResultadoEnvio> {
  await encolar({
    id: e.cliente_uuid, tipo: TIPO_EPP,
    resumen: `EPP · ${e.trabajador_nombre} · ${e.elementos}`,
    payload: e as unknown as Record<string, unknown>,
    blobs: { firma },
  })
  await sincronizarBandeja(true)
  const op = (await listarBandeja(TIPO_EPP)).find((o) => o.id === e.cliente_uuid)
  if (!op) return { estado: 'enviada' }
  if (op.estado === 'rechazada') {
    await descartar(op.id)
    return { estado: 'rechazada', error: op.error ?? 'No se pudo registrar la entrega' }
  }
  return { estado: 'en_telefono' }
}

/** Entregas que siguen en el teléfono (para mostrarlas con ⏳). */
export async function entregasEppEnTelefono(): Promise<(EntregaEppLocal & Pick<OperacionBandeja, 'estado' | 'error'>)[]> {
  return (await listarBandeja(TIPO_EPP)).map((o) => ({
    ...(o.payload as unknown as EntregaEppLocal), estado: o.estado, error: o.error,
  }))
}

export { sincronizarBandeja, descartar as descartarEntregaEpp }
