import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { encajarFoto, medidasImagen } from '@/lib/docx/medidas-imagen'
import { generarInformeRecobroWord, type InformeWord } from '@/lib/docx/informe-recobro-word'
import { sePuedeCobrar, totalElegido, type LineaSoftland } from '@/lib/services/recobro-softland'

function png(width: number, height: number): ArrayBuffer {
  const b = new ArrayBuffer(24)
  const v = new DataView(b)
  v.setUint32(0, 0x89504e47)
  v.setUint32(16, width)
  v.setUint32(20, height)
  return b
}

function jpeg(width: number, height: number): ArrayBuffer {
  const b = new ArrayBuffer(40)
  const v = new DataView(b)
  v.setUint16(0, 0xffd8)
  v.setUint16(2, 0xffe0) // APP0 de 8 bytes antes de la marca con la medida
  v.setUint16(4, 8)
  v.setUint16(12, 0xffc0)
  v.setUint16(14, 17)
  v.setUint16(17, height)
  v.setUint16(19, width)
  return b
}

const linea = (o: Partial<LineaSoftland>): LineaSoftland => ({
  clave: 'B|S|02|1|1', fuente: 'bodega', fecha: '2026-09-11', numero: 1, origen: null, cod_prod: 'X',
  descripcion: 'Válvula', cantidad: 1, precio_unit: 100, total: 100, aviso: null, ya_en: null, ...o,
})

describe('foto en el Word', () => {
  it('lee la medida de PNG y JPEG', () => {
    expect(medidasImagen(png(3000, 4000))).toEqual({ width: 3000, height: 4000 })
    expect(medidasImagen(jpeg(1200, 1600))).toEqual({ width: 1200, height: 1600 })
    expect(medidasImagen(new ArrayBuffer(30))).toBeNull()
  })

  it('una foto vertical no se estira', () => {
    expect(encajarFoto(png(3000, 4000), { width: 380, height: 285 })).toEqual({ width: 214, height: 285 })
  })
})

describe('valores de Softland', () => {
  it('lo cobrado en otro informe no se puede volver a marcar', () => {
    expect(sePuedeCobrar(linea({}))).toBe(true)
    expect(sePuedeCobrar(linea({ ya_en: 'IR-202609-00001' }))).toBe(false)
  })

  it('suma solo lo elegido', () => {
    const ls = [linea({ clave: 'a', total: 47444 }), linea({ clave: 'b', total: 23400 })]
    expect(totalElegido(ls, new Set(['a']))).toBe(47444)
  })
})

describe('Word del recobro con informe de salida', () => {
  const informe = { folio: 'IR-1', patente: 'SVCZ-38', cliente_nombre: 'Rentamaq' } as InformeWord
  const foto = `data:image/png;base64,${Buffer.from(png(3000, 4000)).toString('base64')}`
  const textoDe = async (salida: boolean) => {
    const blob = await generarInformeRecobroWord(informe, [{
      descripcion: 'Espejo quebrado', diagnostico: null, medida_correctiva: null, amerita_recobro: null,
      observacion: null, fotos: [foto], foto_salida: salida ? foto : null,
    }], {
      titulo: 'RECOBRO', ot_folio: 'OT-1', partidas: [], subtotal: 0, iva: 0, total: 0, emisor_nombre: null,
      salida: salida ? { folio: 'INF-SAL-202612-0001', fecha: '2026-12-01', fotos: [{ descripcion: 'Vista trasera', foto_url: foto }] } : null,
    })
    const zip = await JSZip.loadAsync(Buffer.from(await blob.arrayBuffer()))
    return zip.file('word/document.xml')!.async('string')
  }

  it('pone lado a lado cómo salió y cómo volvió', async () => {
    const xml = await textoDe(true)
    for (const t of ['ASÍ SALIÓ', 'ASÍ VOLVIÓ', 'INF-SAL-202612-0001 del 01-12-2026', 'Vista trasera']) expect(xml).toContain(t)
  })

  it('sin informe de salida no inventa la comparación', async () => {
    const xml = await textoDe(false)
    expect(xml).not.toContain('ASÍ SALIÓ')
    expect(xml).not.toContain('ESTADO DEL EQUIPO AL SER ENTREGADO')
  })
})
