import { describe, expect, test } from 'vitest'
import { asuntoFirma, enlaceCorreo, mensajeLinkPanel } from '@/lib/enex-enviar-firma'

describe('envío por correo y desde el panel', () => {
  test('el correo lleva asunto y texto completos, con saltos de línea', () => {
    const texto = 'Hola\nfirme aquí: https://x.cl/firma-enex/a?b=1&c=2'
    const u = new URL(enlaceCorreo('Firma · EESS Sulfuro', texto))
    expect(u.protocol).toBe('mailto:')
    expect(u.searchParams.get('subject')).toBe('Firma · EESS Sulfuro')
    expect(u.searchParams.get('body')).toBe(texto)
  })
  test('el asunto dice el servicio y el número', () => {
    expect(asuntoFirma({ servicio: 'Mantención', instalacion: 'EESS Sulfuro', numero: 'MAN-100026' }))
      .toBe('Firma de informe ENEX · Mantención · EESS Sulfuro · N° MAN-100026')
  })
  test('el link del día explica que se firma una vez; el suelto no', () => {
    const dia = mensajeLinkPanel({ rol: 'mandante', titulo: 'Día 17-12 · Centinela', url: 'https://x.cl/d', dia: true })
    const uno = mensajeLinkPanel({ rol: 'mandante', titulo: 'EESS Sulfuro', url: 'https://x.cl/u' })
    expect(dia).toContain('una sola vez')
    expect(uno).not.toContain('una sola vez')
    expect(uno.split('\n').at(-1)).toBe('https://x.cl/u')
  })
  test('el técnico recibe un saludo distinto al de ESM', () => {
    expect(mensajeLinkPanel({ rol: 'tecnico', titulo: 'X', url: 'u' })).toContain('técnico')
    expect(mensajeLinkPanel({ rol: 'mandante', titulo: 'X', url: 'u' })).not.toContain('técnico')
  })
})
