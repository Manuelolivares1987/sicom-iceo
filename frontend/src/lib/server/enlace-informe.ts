// ============================================================================
// Enlace del informe de salida para el cliente — SOLO servidor.
// ----------------------------------------------------------------------------
// El enlace va firmado (HMAC) y dice qué auditoría abre y hasta cuándo: no se
// guarda nada en la base y no se puede fabricar ni cambiar por otra auditoría.
// Deja de servir al vencer o si la auditoría se anula o deja de estar aprobada
// (eso lo revisa la ruta cada vez que se abre).
// Lleva además la huella de la asignación (cliente, contrato, faena) del día en
// que se creó: el informe lee la asignación ACTUAL, y si el equipo pasó a otro
// cliente el enlace viejo no debe mostrar los datos del nuevo.
// Formato: 32 hex auditoría + 8 hex vencimiento (seg) + 16 hex huella + 32 hex firma.
// ============================================================================
import crypto from 'node:crypto'

export const VIGENCIA_ENLACE_DIAS = 90
const FORMATO = /^([0-9a-f]{32})([0-9a-f]{8})([0-9a-f]{16})([0-9a-f]{32})$/

const firma = (datos: string, clave: string) =>
  crypto.createHmac('sha256', clave).update(`informe-salida-cliente:v1:${datos}`).digest('hex').slice(0, 32)

type Asignacion = { cliente: string | null; contrato: string | null; faena: string | null }

export const huellaAsignacion = (e: Asignacion): string =>
  crypto.createHash('sha256').update(JSON.stringify([e.cliente, e.contrato, e.faena])).digest('hex').slice(0, 16)

export function firmarEnlace(auditoriaId: string, huella: string, clave: string, ahora = Date.now()): { token: string; vence: string } {
  const seg = Math.floor(ahora / 1000) + VIGENCIA_ENLACE_DIAS * 86_400
  const datos = auditoriaId.replace(/-/g, '').toLowerCase() + seg.toString(16).padStart(8, '0') + huella
  return { token: datos + firma(datos, clave), vence: new Date(seg * 1000).toISOString() }
}

export type EnlaceLeido = { ok: true; auditoriaId: string; huella: string } | { ok: false; motivo: 'invalido' | 'vencido' }

export function leerEnlace(token: string, clave: string, ahora = Date.now()): EnlaceLeido {
  const m = FORMATO.exec(token)
  if (!m) return { ok: false, motivo: 'invalido' }
  const [, id, exp, huella, recibida] = m
  if (!crypto.timingSafeEqual(Buffer.from(recibida), Buffer.from(firma(id + exp + huella, clave)))) {
    return { ok: false, motivo: 'invalido' }
  }
  if (parseInt(exp, 16) * 1000 < ahora) return { ok: false, motivo: 'vencido' }
  return { ok: true, huella, auditoriaId: id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') }
}
