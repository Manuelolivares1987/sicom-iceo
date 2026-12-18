// Medidas reales de una foto, para que en el Word no salga estirada: las
// verticales del teléfono se deformaban al forzarlas a 380 × 285.

export type Medidas = { width: number; height: number }

const MARCAS_SIN_MEDIDA = [0xc4, 0xc8, 0xcc]

function medidasJpeg(v: DataView): Medidas | null {
  let i = 2
  while (i + 9 < v.byteLength) {
    if (v.getUint8(i) !== 0xff) { i++; continue }
    const marca = v.getUint8(i + 1)
    if (marca === 0xff) { i++; continue }
    if (marca >= 0xc0 && marca <= 0xcf && !MARCAS_SIN_MEDIDA.includes(marca)) {
      return { height: v.getUint16(i + 5), width: v.getUint16(i + 7) }
    }
    i += 2 + v.getUint16(i + 2)
  }
  return null
}

/** Lee ancho y alto de un JPEG o PNG; null si no se reconocen. */
export function medidasImagen(data: ArrayBuffer): Medidas | null {
  const v = new DataView(data)
  if (v.byteLength < 24) return null
  const m = v.getUint32(0) === 0x89504e47
    ? { width: v.getUint32(16), height: v.getUint32(20) }
    : v.getUint16(0) === 0xffd8 ? medidasJpeg(v) : null
  return m && m.width > 0 && m.height > 0 ? m : null
}

/** Encaja la foto en el marco sin cambiar su proporción. */
export function encajarFoto(data: ArrayBuffer, marco: Medidas): Medidas {
  const m = medidasImagen(data)
  if (!m) return marco
  const k = Math.min(marco.width / m.width, marco.height / m.height)
  return { width: Math.round(m.width * k), height: Math.round(m.height * k) }
}
