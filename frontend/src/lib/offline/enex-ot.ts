// [MIG790] Crear una orden de trabajo de emergencia en terreno, con o sin señal.
// Se arma en el teléfono (id propio) y viaja por la misma cola que los servicios
// de «Cambio de programa». Lo que el supervisor escribió (quién pidió y qué
// pidió) queda ya cargado en la pauta de la OT.

import { newId } from './enex-db'
import { crearServicioTerreno, getPautaItemsOffline, guardarDraft } from './enex-offline'
import type { EnexTerrenoInstalacion } from '@/lib/services/enex'
import {
  CODIGO_PEDIDO, CODIGO_SOLICITANTE, faltantesOt, motivoOt, pautaOtDe, type DatosOt,
} from '@/lib/enex-ot'

export async function crearOtEmergencia(puntos: EnexTerrenoInstalacion[], d: DatosOt): Promise<string> {
  const falta = faltantesOt(d)
  if (falta.length) throw new Error(`Falta ${falta.join(', ')}`)
  const pautaOt = pautaOtDe(puntos)
  if (!pautaOt) throw new Error('La pauta de la orden de trabajo no está en el teléfono: abre la app con señal una vez')

  const elegido = d.instalacionId ? puntos.find((p) => p.instalacion_id === d.instalacionId) : undefined
  if (d.instalacionId && !elegido) throw new Error('Ese punto no está descargado en el teléfono')
  const deFaena = puntos.find((p) => p.faena_id === d.faenaId)
  if (!elegido && !deFaena) throw new Error('Esa faena no está descargada en el teléfono')

  const lugarNuevo = elegido ? null : d.lugarNuevo.trim()
  // Lugar escrito a mano: un punto «otro» con id del teléfono; el servidor lo crea.
  const punto: EnexTerrenoInstalacion = elegido ?? {
    ...deFaena!, instalacion_id: newId(), instalacion: lugarNuevo!, instalacion_tipo: 'otro', patente: null,
    area: null, es_comodin: false, pauta_mantencion_id: null, pauta_calibracion_id: null,
  }
  const id = await crearServicioTerreno({
    punto: { ...punto, pauta_ot_id: punto.pauta_ot_id ?? pautaOt },
    tipoServicio: 'ot_emergencia', motivo: motivoOt(d.solicitante, d.pedido), lugarNuevo,
  })

  // Lo escrito en el formulario ya queda en la pauta (no se escribe dos veces).
  const items = await getPautaItemsOffline(pautaOt).catch(() => [])
  const valor = (codigo: string, obs: string) => {
    const it = items.find((x) => x.codigo === codigo)
    return it ? { [it.id]: { obs: obs.trim(), antes: [], despues: [] } } : {}
  }
  await guardarDraft({
    programacion_id: id,
    items: { ...valor(CODIGO_SOLICITANTE, d.solicitante), ...valor(CODIGO_PEDIDO, d.pedido) },
  }).catch(() => undefined)
  return id
}
