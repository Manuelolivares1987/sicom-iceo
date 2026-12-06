// ============================================================================
// Facturas de proveedores con el SII (MIG766) — reglas puras
// ----------------------------------------------------------------------------
// 1. Plazo legal (Ley 19.983): 8 días CORRIDOS desde la fecha-hora en que la
//    factura llegó al SII. Cuentan sábados, domingos y feriados. Pasado ese
//    instante el SII ya no registra aceptación ni reclamo: queda aceptada
//    tácitamente. La base guarda `plazo_vence` (fn_sii_plazo_vence); aquí se
//    calcula igual para mostrar cuántos días quedan y el semáforo.
// 2. Cruce 3 vías (factura ↔ OC ↔ recepción) explicado en palabras. Es el
//    espejo de fn_sii_calcular_cruce en la base: si cambia uno, cambia el otro
//    (las pruebas de ambos usan los mismos casos).
// ============================================================================

export const ZONA_CHILE = 'America/Santiago'
export const DIAS_PLAZO = 8
/** Tolerancia de monto contra la OC: ±1 %. */
export const TOLERANCIA = 0.01

// ── Fechas en hora de Chile ─────────────────────────────────────────────────

type Partes = { y: number; m: number; d: number; h: number; mi: number; s: number }

function partesChile(fecha: Date): Partes {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONA_CHILE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  const p: Record<string, number> = {}
  for (const x of f.formatToParts(fecha)) if (x.type !== 'literal') p[x.type] = Number(x.value)
  return { y: p.year, m: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second }
}

/** Instante UTC que corresponde a una hora «de pared» en Chile. */
function desdeHoraChile(p: Partes): Date {
  const comoUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s)
  // Dos pasadas: la primera estima el desfase, la segunda corrige si cruzó
  // un cambio de horario.
  let t = comoUtc
  for (let i = 0; i < 2; i++) {
    const q = partesChile(new Date(t))
    const desfase = Date.UTC(q.y, q.m - 1, q.d, q.h, q.mi, q.s) - t
    t = comoUtc - desfase
  }
  return new Date(t)
}

/** 'AAAA-MM-DD' del día en Chile. */
export function diaChile(fecha: Date): string {
  const p = partesChile(fecha)
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

/**
 * Vencimiento legal: recepción en el SII + 8 días corridos, a la misma hora
 * local (un cambio de horario no corre el plazo una hora).
 */
export function plazoVence(recepcionSii: Date): Date {
  const p = partesChile(recepcionSii)
  const dia = new Date(Date.UTC(p.y, p.m - 1, p.d + DIAS_PLAZO))
  return desdeHoraChile({ ...p, y: dia.getUTCFullYear(), m: dia.getUTCMonth() + 1, d: dia.getUTCDate() })
}

export type NivelPlazo = 'sin_fecha' | 'vencido' | 'hoy' | 'manana' | 'pronto' | 'holgado'

export type EstadoPlazo = {
  nivel: NivelPlazo
  /** Días de calendario (en Chile) entre hoy y el día del vencimiento. */
  diasRestantes: number | null
  /** Hoy y mañana van en rojo; 2-3 días en ámbar. */
  tono: 'rojo' | 'ambar' | 'verde' | 'gris'
  etiqueta: string
}

const hhmm = (d: Date) => {
  const p = partesChile(d)
  return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`
}
const ddmm = (d: Date) => {
  const p = partesChile(d)
  return `${String(p.d).padStart(2, '0')}-${String(p.m).padStart(2, '0')}`
}

export function estadoPlazo(vence: string | Date | null | undefined, ahora: Date = new Date()): EstadoPlazo {
  if (!vence) return { nivel: 'sin_fecha', diasRestantes: null, tono: 'gris', etiqueta: 'Sin fecha de recepción SII' }
  const v = typeof vence === 'string' ? new Date(vence) : vence
  if (ahora.getTime() >= v.getTime()) {
    return { nivel: 'vencido', diasRestantes: diasEntre(diaChile(ahora), diaChile(v)), tono: 'gris', etiqueta: `Venció el ${ddmm(v)}` }
  }
  const dias = diasEntre(diaChile(ahora), diaChile(v))
  if (dias <= 0) return { nivel: 'hoy', diasRestantes: 0, tono: 'rojo', etiqueta: `Vence hoy a las ${hhmm(v)}` }
  if (dias === 1) return { nivel: 'manana', diasRestantes: 1, tono: 'rojo', etiqueta: `Vence mañana a las ${hhmm(v)}` }
  if (dias <= 3) return { nivel: 'pronto', diasRestantes: dias, tono: 'ambar', etiqueta: `Quedan ${dias} días (vence el ${ddmm(v)})` }
  return { nivel: 'holgado', diasRestantes: dias, tono: 'verde', etiqueta: `Quedan ${dias} días (vence el ${ddmm(v)})` }
}

// ── Cruce 3 vías ────────────────────────────────────────────────────────────

/** Hechos que arma la base (columna `cruce` de sii_dte_recibido). */
export type HechosCruce = {
  via: 'referencia' | 'monto' | null
  ref_oc: number | null
  num_oc: number | null
  oc_estado: string | null
  oc_neto: number | null
  oc_otro_proveedor: boolean | null
  facturado_otras: number | null
  recibido_valor: number | null
  recepcion_sicom: { folio?: string; fecha: string; documento?: string } | null
  oc_abiertas_proveedor: number | null
  /** Neto + exento de la factura. */
  base: number
}

export type EstadoCruce = 'calza' | 'diferencia' | 'sin_oc'

const pct = (x: number) => Math.round(x * 100)
const fechaCorta = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}`

export function evaluarCruce(h: HechosCruce): { estado: EstadoCruce; razon: string } {
  const base = h.base ?? 0
  const otras = h.facturado_otras ?? 0
  const total = base + otras
  const neto = h.oc_neto ?? 0

  if (!h.via) {
    if (h.ref_oc != null) return { estado: 'sin_oc', razon: `Cita la OC ${h.ref_oc}, pero esa OC no está en Softland` }
    if ((h.oc_abiertas_proveedor ?? 0) > 0) {
      return { estado: 'sin_oc', razon: `Sin OC: el proveedor tiene ${h.oc_abiertas_proveedor} OC aprobadas y ninguna calza con este monto` }
    }
    return { estado: 'sin_oc', razon: 'Sin OC' }
  }
  if (h.oc_otro_proveedor) return { estado: 'diferencia', razon: `La OC ${h.num_oc} es de otro proveedor` }
  if (h.oc_estado !== 'AP') return { estado: 'diferencia', razon: `La OC ${h.num_oc} no está aprobada en Softland` }
  if (neto > 0 && base > neto * (1 + TOLERANCIA)) {
    return { estado: 'diferencia', razon: `Monto ${pct((base - neto) / neto)} % mayor que la OC ${h.num_oc}` }
  }
  if (neto > 0 && total > neto * (1 + TOLERANCIA)) {
    return { estado: 'diferencia', razon: `Con otras facturas, la OC ${h.num_oc} queda facturada ${pct((total - neto) / neto)} % de más` }
  }
  const recibido = h.recibido_valor ?? 0
  const tieneRecepcion = !!h.recepcion_sicom || (recibido > 0 && recibido >= total * (1 - TOLERANCIA))
  if (!tieneRecepcion) {
    if (recibido > 0 && total > 0) {
      return { estado: 'diferencia', razon: `OC ${h.num_oc} recibida solo en ${pct(recibido / total)} % de lo facturado` }
    }
    return { estado: 'diferencia', razon: `Calza con OC ${h.num_oc}, pero no hay recepción registrada` }
  }
  const parcial = neto > 0 && base < neto * (1 - TOLERANCIA) ? ` (factura parcial: ${pct(base / neto)} % de la OC)` : ''
  const rec = h.recepcion_sicom ? ` y recepción del ${fechaCorta(h.recepcion_sicom.fecha)}` : ' y recepción en Softland'
  return { estado: 'calza', razon: `Calza con OC ${h.num_oc}${parcial}${rec}` }
}

// ── Acciones ante el SII ────────────────────────────────────────────────────

export type AccionSii = 'ACD' | 'ERM' | 'RCD' | 'RFP' | 'RFT'

export type AccionAceptar = 'ACD' | 'ERM'
export type AccionReclamo = 'RCD' | 'RFP' | 'RFT'

export const ACCIONES_ACEPTAR: { id: AccionAceptar; titulo: string; ayuda: string }[] = [
  { id: 'ACD', titulo: 'Aceptar el contenido', ayuda: 'Montos y datos de la factura están correctos.' },
  { id: 'ERM', titulo: 'Acuse de recibo de mercaderías o servicios', ayuda: 'Además confirma que llegó lo facturado (Ley 19.983). La factura queda aceptada sin vuelta atrás.' },
]

export const ACCIONES_RECLAMO: { id: AccionReclamo; titulo: string; ayuda: string }[] = [
  { id: 'RCD', titulo: 'Reclamo al contenido', ayuda: 'Precio, monto, cantidades o datos de la factura no corresponden.' },
  { id: 'RFP', titulo: 'Falta parcial de mercadería', ayuda: 'Llegó solo una parte de lo facturado.' },
  { id: 'RFT', titulo: 'Falta total de mercadería', ayuda: 'No llegó nada de lo facturado.' },
]

export const NOMBRE_ACCION: Record<string, string> = {
  ACD: 'Aceptación', ERM: 'Recibo de mercadería', RCD: 'Reclamo al contenido',
  RFP: 'Reclamo por falta parcial', RFT: 'Reclamo por falta total',
}

/** Solo facturas (33, 34, 43) se aceptan o reclaman en el Registro de Reclamo del SII. */
export const tipoConPlazo = (tipo: number) => tipo === 33 || tipo === 34 || tipo === 43

export const NOMBRE_TIPO_DTE: Record<number, string> = {
  33: 'Factura', 34: 'Factura exenta', 43: 'Liquidación factura', 46: 'Factura de compra',
  56: 'Nota de débito', 61: 'Nota de crédito',
}

export const MOTIVO_MINIMO = 10

// ── Origen: ¿llegó a Softland? ¿tenemos el XML? ─────────────────────────────
// La fuente de verdad de qué facturas existen es el RCV del SII. Algunas solo
// llegan al SII: no entran al buzón DTE de Softland ni nos mandan el XML. Son
// las que se pierden, quedan tácitas y arriesgan el crédito fiscal.

export type OrigenDte = {
  tiene_xml?: boolean | null
  en_softland?: boolean | null
  cruce?: Pick<HechosCruce, 'via'> | null
  /** MIG772: el XML trae otro total que el RCV; los montos son los del SII. */
  xml_no_coincide?: boolean | null
  xml_total?: number | null
}

export function avisosOrigen(d: OrigenDte): { tono: 'rojo' | 'ambar'; texto: string }[] {
  const avisos: { tono: 'rojo' | 'ambar'; texto: string }[] = []
  if (d.en_softland === false) avisos.push({ tono: 'rojo', texto: 'Solo en el SII: no llegó a Softland' })
  if (d.xml_no_coincide) {
    const t = d.xml_total != null ? ` (el XML dice $${Math.round(d.xml_total).toLocaleString('es-CL')})` : ''
    avisos.push({ tono: 'rojo', texto: `XML no coincide con el SII${t}: se usan los montos del SII` })
  }
  if (d.tiene_xml === false) {
    avisos.push({ tono: 'ambar', texto: 'Sin XML: pídela al proveedor o descárgala del SII' })
    if (d.cruce?.via !== 'referencia') avisos.push({ tono: 'ambar', texto: 'Cruce aproximado, sin XML (por RUT del proveedor y monto)' })
  }
  return avisos
}
