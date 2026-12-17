import { describe, expect, test } from 'vitest'
import { enlaceWhatsApp, mensajeFirma } from '@/lib/enex-enviar-firma'
import { faltantesParaFirma } from '@/lib/enex-cierre'

const base = { instalacion: 'EESS Sulfuro', faena: 'Centinela', servicio: 'Mantención', numero: 'MAN-100026', url: 'https://x.cl/firma-enex/abc' }

describe('mensaje para firmar a distancia', () => {
  test('dice qué servicio es y termina en el enlace solo, para que se pueda tocar', () => {
    const lineas = mensajeFirma(base).split('\n')
    expect(lineas[1]).toBe('Mantención · EESS Sulfuro · Centinela · N° MAN-100026')
    expect(lineas.at(-1)).toBe(base.url)
  })
  test('la patente va una sola vez y sin número no deja un hueco', () => {
    const m = mensajeFirma({ ...base, instalacion: 'Aljibe SZBD35', patente: 'SZBD35', numero: null })
    expect(m.match(/SZBD35/g)).toHaveLength(1)
    expect(m).not.toContain('N°')
  })
  test('WhatsApp recibe el texto completo', () => {
    expect(decodeURIComponent(enlaceWhatsApp(mensajeFirma(base)).split('text=')[1])).toBe(mensajeFirma(base))
  })
  test('para firmar a distancia no se pide la firma, pero sí lo demás', () => {
    expect(faltantesParaFirma([{ codigo: 'fotos', texto: 'a' }, { codigo: 'firma_mandante', texto: 'b' }]).map((f) => f.codigo)).toEqual(['fotos'])
  })
})
