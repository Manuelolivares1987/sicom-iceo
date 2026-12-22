// Qué falta para pedir el visto bueno del Inicio Seguro (MIG735), cada cosa con
// la sección de la pantalla donde se arregla (1 tarea · 2 cuadrilla · 3 EDC ·
// 4 ART · 5 bloqueos). Puro, para probarlo sin pantalla.
//
// [MIG790] «Solo visita, no se interviene nada» (pedido de Hersaly, 22-12-2026):
// ESM pide ir a verificar y el equipo está funcionando normal. Ahí no se
// exigen EDC, controles críticos, ART ni bloqueos con foto; SÍ la descripción
// de la visita, la cuadrilla y el visto bueno de Hersaly.

import { faltantesBloqueos, type BloqueoLocal } from './bloqueos'

export const MIN_ART = 30
export const MIN_MOTIVO_SIN_BLOQUEO = 10

export type EstadoFormularioInicio = {
  tarea: string
  cuadrilla: string[]
  leyoArt: string[]
  art: string
  edc: string[]
  /** Controles críticos de las EDC marcadas que siguen sin respuesta. */
  sinResponder: number
  bloqueos: BloqueoLocal[]
  sinBloqueo: boolean
  sinBloqueoMotivo: string
  soloVisita?: boolean
}

export type FaltanteInicio = { s: number; t: string; id?: string }

export function faltantesInicio(b: EstadoFormularioInicio): FaltanteInicio[] {
  const base: (FaltanteInicio | false)[] = [
    !b.tarea.trim() && { s: 1, t: b.soloVisita ? 'qué se va a verificar en la visita' : 'qué tarea se hará' },
    b.cuadrilla.length === 0 && { s: 2, t: 'la cuadrilla' },
  ]
  if (b.soloVisita) return base.filter(Boolean) as FaltanteInicio[]

  const art = b.art.trim()
  const motivo = b.sinBloqueoMotivo.trim()
  const faltanBloqueos = b.sinBloqueo ? [] : faltantesBloqueos(b.bloqueos)
  return ([
    ...base,
    b.edc.length === 0 && { s: 3, t: 'las EDC que aplican' },
    b.sinResponder > 0 && { s: 3, t: `${b.sinResponder} control(es) crítico(s) sin responder` },
    art.length < MIN_ART && { s: 4, t: art ? `la ART (escribe al menos ${MIN_ART} letras, van ${art.length})` : 'la ART (escríbela o usa «Armar con el copiloto»)' },
    b.cuadrilla.some((id) => !b.leyoArt.includes(id)) && { s: 4, t: 'que toda la cuadrilla lea la ART' },
    b.sinBloqueo && motivo.length < MIN_MOTIVO_SIN_BLOQUEO &&
      { s: 5, t: `el motivo de por qué no hay bloqueo (al menos ${MIN_MOTIVO_SIN_BLOQUEO} letras${motivo ? `, van ${motivo.length}` : ''})` },
    !b.sinBloqueo && b.bloqueos.length === 0 && { s: 5, t: 'al menos un bloqueo con sus fotos' },
    ...faltanBloqueos.map((x) => ({ s: 5, t: x.texto, id: `bloqueo-${x.indice}-${x.campo}` })),
  ].filter(Boolean)) as FaltanteInicio[]
}
