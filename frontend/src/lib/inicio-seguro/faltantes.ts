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

/** Motivos de un toque; se pueden editar. Salen de los que ya escribía la faena. */
export const MOTIVOS_SIN_BLOQUEO = [
  'La tarea no interviene ninguna energía',
  'Calibración: las bombas deben quedar funcionando',
  'El bloqueo depende de la faena y hoy no se realizó',
] as const

export type EstadoFormularioInicio = {
  tarea: string
  cuadrilla: string[]
  leyoArt: string[]
  art: string
  edc: string[]
  /** «Ninguna aplica»: lo declara el supervisor y lo revisa quien da el visto bueno. */
  edcNinguna?: boolean
  /** Controles críticos de las EDC marcadas que siguen sin respuesta. */
  sinResponder: number
  bloqueos: BloqueoLocal[]
  sinBloqueo: boolean
  /** Ya respondió «¿Se bloqueó?». Nada viene premarcado (Roberto, 30-12-2026). */
  bloqueoDecidido: boolean
  sinBloqueoMotivo: string
  soloVisita?: boolean
}

/** Borradores de antes del 30-12-2026: cuenta como respondido si ya había algo llenado. */
export const bloqueoYaDecidido = (b: { sinBloqueo: boolean; bloqueos: BloqueoLocal[]; bloqueoDecidido?: boolean }): boolean =>
  b.bloqueoDecidido ?? (b.sinBloqueo || b.bloqueos.some((x) => !!(x.punto.trim() || x.fotoBloqueo || x.fotoCero)))

export type FaltanteInicio = { s: number; t: string; id?: string }

export function faltantesInicio(b: EstadoFormularioInicio): FaltanteInicio[] {
  const base: (FaltanteInicio | false)[] = [
    !b.tarea.trim() && { s: 1, t: b.soloVisita ? 'qué se va a verificar en la visita' : 'qué tarea se hará' },
    b.cuadrilla.length === 0 && { s: 2, t: 'la cuadrilla' },
  ]
  if (b.soloVisita) return base.filter(Boolean) as FaltanteInicio[]

  const art = b.art.trim()
  const motivo = b.sinBloqueoMotivo.trim()
  const faltanBloqueos = b.sinBloqueo || !b.bloqueoDecidido ? [] : faltantesBloqueos(b.bloqueos)
  return ([
    ...base,
    b.edc.length === 0 && !b.edcNinguna && { s: 3, t: 'las EDC que aplican (o «Ninguna aplica»)' },
    b.sinResponder > 0 && { s: 3, t: `${b.sinResponder} control(es) crítico(s) sin responder` },
    art.length < MIN_ART && { s: 4, t: art ? `la ART (escribe al menos ${MIN_ART} letras, van ${art.length})` : 'la ART (escríbela o usa «Armar con el copiloto»)' },
    b.cuadrilla.some((id) => !b.leyoArt.includes(id)) && { s: 4, t: 'que toda la cuadrilla lea la ART' },
    !b.bloqueoDecidido && { s: 5, t: 'indicar si se bloqueó o no' },
    b.bloqueoDecidido && b.sinBloqueo && motivo.length < MIN_MOTIVO_SIN_BLOQUEO &&
      { s: 5, t: `el motivo de por qué no hay bloqueo (al menos ${MIN_MOTIVO_SIN_BLOQUEO} letras${motivo ? `, van ${motivo.length}` : ''})` },
    b.bloqueoDecidido && !b.sinBloqueo && b.bloqueos.length === 0 && { s: 5, t: 'al menos un bloqueo con sus fotos' },
    ...faltanBloqueos.map((x) => ({ s: 5, t: x.texto, id: `bloqueo-${x.indice}-${x.campo}` })),
  ].filter(Boolean)) as FaltanteInicio[]
}
