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
