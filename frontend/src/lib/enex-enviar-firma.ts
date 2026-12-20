// Texto y enlaces con que el supervisor de terreno manda un servicio a firmar.
// 17-12-2026: el enlace de firma solo se generaba en el panel de oficina.

export type DatosEnvioFirma = {
  instalacion: string
  patente?: string | null
  faena: string
  servicio: string
  numero?: string | null
  url: string
}

export function mensajeFirma(d: DatosEnvioFirma): string {
  return [
    'Hola, le envío el informe del servicio para su revisión y firma:',
    `${d.servicio} · ${d.instalacion}${d.patente && !d.instalacion.includes(d.patente) ? ` · ${d.patente}` : ''} · ${d.faena}${d.numero ? ` · N° ${d.numero}` : ''}`,
    'Se abre en el teléfono, sin clave. Al final escriba su nombre y firme con el dedo:',
    d.url,
  ].join('\n')
}

/** WhatsApp sin número: cada supervisor elige el contacto. */
export const enlaceWhatsApp = (texto: string): string => `https://wa.me/?text=${encodeURIComponent(texto)}`

/**
 * Correo con asunto y texto listos (20-12-2026): se abre la app de correo del
 * teléfono o del PC y solo falta elegir el destinatario.
 */
export const enlaceCorreo = (asunto: string, texto: string): string =>
  `mailto:?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(texto)}`

export const asuntoFirma = (d: Pick<DatosEnvioFirma, 'servicio' | 'instalacion' | 'numero'>): string =>
  `Firma de informe ENEX · ${d.servicio} · ${d.instalacion}${d.numero ? ` · N° ${d.numero}` : ''}`

export type LinkPanel = { rol: 'tecnico' | 'mandante'; titulo: string; url: string; dia?: boolean }

/** Mensaje de los links que se generan en el panel de oficina (uno por firmante). */
export function mensajeLinkPanel(l: LinkPanel): string {
  const que = l.dia ? 'los informes de los servicios del día' : 'el informe del servicio'
  const quien = l.rol === 'tecnico' ? 'Como técnico que ejecutó el trabajo, revise' : 'Le envío para su revisión y firma'
  return [
    `Hola. ${quien} ${que}:`,
    l.titulo,
    l.dia ? 'Se firma una sola vez y queda en cada servicio. Si alguno no corresponde, puede desmarcarlo indicando el motivo.' : null,
    'Se abre en el teléfono, sin clave. Al final escriba su nombre y firme con el dedo:',
    l.url,
  ].filter((x): x is string => x !== null).join('\n')
}

export const asuntoLinkPanel = (l: LinkPanel): string =>
  `Firma de informe ENEX · ${l.titulo}`
