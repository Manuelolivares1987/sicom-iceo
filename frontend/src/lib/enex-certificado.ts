// «Subir certificado firmado»: la calibración se hace en papel y ESM la devuelve
// firmada, muchas veces días después y en PDF. Ese archivo ES el certificado.

export const MAX_HOJAS = 10
export const MAX_PDF_BYTES = 15 * 1024 * 1024

/** Los mismos roles que acepta rpc_enex_registrar_ejecucion (fn_enex_puede_gestionar). */
const ROLES = ['administrador', 'subgerente_operaciones', 'jefe_operaciones', 'supervisor', 'planificador', 'jefe_mantenimiento']
export const puedeSubirCertificado = (rol: string | null | undefined): boolean => !!rol && ROLES.includes(rol)

/**
 * Cuando el servicio se cerró con el certificado en papel, la «firma del
 * mandante» guardada es ese mismo PDF (la firma está adentro), no una imagen.
 */
export const esCertificadoPdf = (url: string | null | undefined): boolean => !!url && /\.pdf($|\?)/i.test(url)

/** Por qué no sirven esos archivos, en palabras de terreno. null = sirven. */
export function motivoArchivosInvalidos(files: { type: string; name: string; size: number }[]): string | null {
  if (files.length === 0) return 'Elige el PDF o la foto del certificado firmado'
  const pdfs = files.filter(esPdf)
  if (pdfs.length > 0 && files.length > 1) return 'Sube un solo PDF, o solo fotos: no mezclados'
  if (pdfs.length === 1) {
    if (pdfs[0].size === 0) return 'El PDF está vacío'
    if (pdfs[0].size > MAX_PDF_BYTES) return 'El PDF pesa más de 15 MB: escanéalo más liviano o sácale fotos'
    return null
  }
  if (files.length > MAX_HOJAS) return `Máximo ${MAX_HOJAS} fotos por certificado`
  if (files.some((f) => f.type && !f.type.startsWith('image/'))) return 'Solo se acepta PDF o foto'
  return null
}

export function esPdf(f: { type: string; name?: string }): boolean {
  return f.type === 'application/pdf' || /\.pdf$/i.test(f.name ?? '')
}

/** Un archivo renombrado a .pdf no abre en ninguna parte: se mira por dentro. */
export async function tieneCabeceraPdf(b: Blob): Promise<boolean> {
  const t = new TextDecoder('latin1').decode(await b.slice(0, 1024).arrayBuffer())
  return t.includes('%PDF-')
}

/** Motivo por el que la fecha o la firma no sirven. null = sirven. */
export function motivoDatosInvalidos(p: { fecha: string; firmante: string; hoy: string }): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.fecha)) return 'Falta la fecha de la calibración'
  if (p.fecha > p.hoy) return 'La fecha de la calibración no puede ser futura'
  if (p.firmante.trim().length < 3) return 'Falta el nombre de quien firmó por ESM'
  return null
}

const A4 = { w: 595.28, h: 841.89 }

/** Junta las fotos de las hojas en un solo PDF, una hoja por página. */
export async function fotosAPdf(fotos: Blob[]): Promise<Blob> {
  const { PDFDocument } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  for (const f of fotos) {
    const bytes = new Uint8Array(await f.arrayBuffer())
    const esPng = bytes[0] === 0x89 && bytes[1] === 0x50
    const img = esPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes)
    const [w, h] = img.width > img.height ? [A4.h, A4.w] : [A4.w, A4.h]
    const k = Math.min((w - 24) / img.width, (h - 24) / img.height)
    doc.addPage([w, h]).drawImage(img, {
      x: (w - img.width * k) / 2, y: (h - img.height * k) / 2, width: img.width * k, height: img.height * k,
    })
  }
  return new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' })
}
