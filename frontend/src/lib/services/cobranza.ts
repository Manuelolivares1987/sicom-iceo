import { supabase } from '@/lib/supabase'
import { SinPermisoFinanzas, type DocumentoCxc } from '@/lib/services/cxc'
import { emailShell, seccionTitulo, tablaAbrir, tablaCerrar, celda, MARCA, tx } from '@/lib/email/plantilla'

// ============================================================================
// Cobranza activa y flujo de caja (MIG763)
// ----------------------------------------------------------------------------
// Sobre la cartera de Softland (MIG730-731): gestiones, promesas de pago,
// contactos extra, DSO, ficha 360 y flujo de caja proyectado. Todo pasa por RPC
// con permiso (fn_finanzas_puede_ver para leer, finanzas/create para registrar).
// SICOM no escribe en Softland y NO envía correos a clientes: «Preparar correo»
// arma un borrador para copiar o abrir con mailto:.
// ============================================================================

export type TipoGestion = 'llamada' | 'correo' | 'whatsapp' | 'nota' | 'promesa'
export type EstadoPromesa = 'pendiente' | 'cumplida' | 'incumplida' | 'reemplazada' | 'anulada'

export type Contactos = { correos: string[]; telefono: string | null }

export type ClienteHoy = {
  cod_aux: string
  cliente: string
  rut: string | null
  deuda: number
  vencido: number
  n_vencidas: number
  max_dias: number
  puntaje: number
  contactos: Contactos
  ultima_gestion: { fecha: string; tipo: TipoGestion; texto: string; quien: string } | null
  promesa: { id: string; monto: number; fecha: string; pagado_detectado: number } | null
}

export type PromesaHoy = {
  id: string
  cod_aux: string
  cliente: string
  monto: number
  fecha_comprometida: string
  pagado_detectado: number
  contactos?: Contactos
  deuda?: number
  vencido?: number
}

export type CobranzaHoy = {
  hoy: string
  sincronizado_at: string | null
  llamar_hoy: ClienteHoy[]
  promesas_hoy: PromesaHoy[]
  promesas_incumplidas: PromesaHoy[]
  promesas_pendientes: PromesaHoy[]
  sin_correo: { cod_aux: string; cliente: string; deuda: number }[]
  resumen: {
    deuda: number; vencido: number; clientes_vencidos: number
    dso: number | null; dias_pago: number | null
    promesas_pendientes_monto: number; gestiones_hoy: number; recordatorios_activos: number
  }
}

export type DiasPago = {
  promedio: number | null; n: number; ult90: number | null; n_ult90: number; prev90: number | null
  tendencia: 'mejora' | 'empeora' | 'estable' | 'sin_datos'
  serie?: { mes: string; dias: number; n: number }[]
}

export type DsoPunto = { fecha: string; mes?: string; cxc: number; ventas: number; dias_ventana: number; dso: number | null }

export type Gestion = {
  id: string; fecha: string; tipo: TipoGestion; texto: string; folio: number | null
  automatica: boolean; quien: string; contacto: string | null
}

export type Promesa = {
  id: string; monto: number; fecha_comprometida: string; folios: number[] | null; pagado_detectado: number
  cumplida_at: string | null; cumplida_tarde: boolean; cerrada_motivo: string | null; created_at: string
  estado: EstadoPromesa; quien: string
}

export type ContactoExtra = {
  id: string; cod_aux: string; nombre: string; correo: string | null; telefono: string | null
  rol: 'pagos' | 'contabilidad' | 'gerencia' | 'otro'
}

export type FacturaAbierta = Pick<DocumentoCxc, 'tipo' | 'folio' | 'emision' | 'vence' | 'monto' | 'saldo' | 'estado' | 'dias_vencida'>

export type Ficha360 = {
  cliente: { cod_aux: string; rut: string | null; nombre: string | null; email: string | null; email_dte: string | null; telefono: string | null; dia_plazo: number | null } | null
  contactos: Contactos
  contactos_extra: ContactoExtra[]
  cartera: { deuda: number; vencido: number; por_vencer: number; abiertas: number; facturado: number; max_dias_vencida: number }
  abiertas: FacturaAbierta[]
  dso: DsoPunto
  dso_serie: DsoPunto[]
  dias_pago: DiasPago
  gestiones: Gestion[]
  promesas: Promesa[]
  recordatorio: { activo: boolean; escalera: number[]; configurado: boolean }
  puede_gestionar: boolean
}

export type SemanaFlujo = { inicio: string; fin: string; promesa: number; esperado: number; en_riesgo: number; n: number }
export type LineaFlujo = {
  cod_aux: string; cliente: string; folio: number | null; folios: string | null; monto: number; fecha: string
  fuente: 'promesa' | 'historial' | 'plazo' | 'vencimiento' | 'supuesto_30'
  en_riesgo: boolean; dias_vencida: number; donde: 'semana' | 'riesgo_sin_fecha' | 'fuera_horizonte'; semana: string | null
}
export type FlujoCaja = {
  hoy: string; desde: string; hasta: string; semanas_n: number; sincronizado_at: string | null
  semanas: SemanaFlujo[]
  totales: {
    cartera_abierta: number; promesas: number; esperado: number; en_riesgo_horizonte: number
    en_riesgo_sin_fecha: number; fuera_horizonte: number; control: number
  }
  detalle: LineaFlujo[]
}

function traducir(error: { code?: string; message: string }): never {
  if (error.code === '42501') throw new SinPermisoFinanzas(error.message)
  throw new Error(error.message)
}

async function rpc<T>(nombre: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(nombre, args)
  if (error) traducir(error)
  return data as T
}

export const getCobranzaHoy = () => rpc<CobranzaHoy | null>('rpc_cobranza_hoy')
export const getFicha360 = (codAux: string) => rpc<Ficha360 | null>('rpc_cobranza_ficha', { p_cod_aux: codAux })
export const getFlujoCaja = (semanas: number) => rpc<FlujoCaja | null>('rpc_cobranza_flujo_caja', { p_semanas: semanas })

export const registrarGestion = (a: { codAux: string; tipo: Exclude<TipoGestion, 'promesa'>; texto: string; folio?: number | null; contactoId?: string | null }) =>
  rpc<{ gestion_id: string }>('rpc_cobranza_registrar_gestion', {
    p_cod_aux: a.codAux, p_tipo: a.tipo, p_texto: a.texto, p_folio: a.folio ?? null, p_contacto_id: a.contactoId ?? null,
  })

export const registrarPromesa = (a: { codAux: string; monto: number; fecha: string; texto?: string; folios?: number[] | null; canal: Exclude<TipoGestion, 'promesa'> }) =>
  rpc<{ gestion_id: string; promesa_id: string; reemplazadas: number }>('rpc_cobranza_registrar_promesa', {
    p_cod_aux: a.codAux, p_monto: a.monto, p_fecha: a.fecha, p_texto: a.texto ?? null,
    p_folios: a.folios?.length ? a.folios : null, p_canal: a.canal,
  })

export const anularPromesa = (id: string, motivo: string) =>
  rpc<{ ok: boolean }>('rpc_cobranza_anular_promesa', { p_id: id, p_motivo: motivo })

export const guardarContacto = (a: { codAux: string; nombre: string; correo?: string; telefono?: string; rol: ContactoExtra['rol']; id?: string | null }) =>
  rpc<{ contacto_id: string }>('rpc_cobranza_contacto_guardar', {
    p_cod_aux: a.codAux, p_nombre: a.nombre, p_correo: a.correo || null, p_telefono: a.telefono || null, p_rol: a.rol, p_id: a.id ?? null,
  })

export const desactivarContacto = (id: string) => rpc<{ ok: boolean }>('rpc_cobranza_contacto_desactivar', { p_id: id })

/** Guarda la escalera APAGADA (la base rechaza activar hasta que el dueño apruebe). */
export const guardarEscalera = (codAux: string, escalera: number[]) =>
  rpc<{ escalera: number[]; activo: false }>('rpc_cobranza_recordatorio_guardar', { p_cod_aux: codAux, p_escalera: escalera, p_activo: false })

// ----------------------------------------------------------------------------
// Utilidades de pantalla
// ----------------------------------------------------------------------------

export const ETIQUETA_GESTION: Record<TipoGestion, string> = {
  llamada: 'Llamada', correo: 'Correo', whatsapp: 'WhatsApp', nota: 'Nota', promesa: 'Promesa de pago',
}

export const ETIQUETA_PROMESA: Record<EstadoPromesa, string> = {
  pendiente: 'Pendiente', cumplida: 'Cumplida', incumplida: 'Incumplida', reemplazada: 'Reemplazada', anulada: 'Anulada',
}

/** Fecha de hoy en Chile como AAAA-MM-DD (para el mínimo del selector de fecha). */
export function hoyChile(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date())
}

export function sumarDias(iso: string, dias: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

const CLP = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 })
const clp = (n: number) => CLP.format(Math.round(n))
const fechaLarga = (s: string | null) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '—')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export type BorradorCorreo = {
  para: string[]
  asunto: string
  texto: string
  html: string
  mailto: string
  folios: number[]
  total: number
  /** true si no había vencidas y se armó con las por vencer. */
  porVencer: boolean
}

/**
 * Borrador de correo de cobranza con la marca Pillado: facturas vencidas (o, si
 * no hay, las por vencer) con folio, emisión, vencimiento y saldo, y el total.
 * NO se envía: el usuario lo copia o lo abre en su correo (mailto:).
 */
export function armarCorreoCobranza(p: {
  cliente: string
  documentos: Pick<DocumentoCxc, 'folio' | 'emision' | 'vence' | 'saldo' | 'estado' | 'dias_vencida'>[]
  correos: string[]
  firmante?: string | null
}): BorradorCorreo {
  const abiertas = p.documentos.filter((d) => d.saldo > 0)
  const vencidas = abiertas.filter((d) => d.estado === 'vencida')
  const porVencer = vencidas.length === 0
  const lista = (porVencer ? abiertas : vencidas).slice().sort((a, b) => (a.vence ?? '').localeCompare(b.vence ?? '') || a.folio - b.folio)
  const total = lista.reduce((s, d) => s + d.saldo, 0)
  const firmante = p.firmante?.trim() || 'Equipo de Cobranza'

  const asunto = porVencer
    ? `Facturas por vencer — ${p.cliente} — Pillado Empresas`
    : `Facturas vencidas — ${p.cliente} — Pillado Empresas`

  const lineas = lista.map((d) =>
    `• Folio ${d.folio} · emitida ${fechaLarga(d.emision)} · ${porVencer ? 'vence' : 'venció'} ${fechaLarga(d.vence)} · ${clp(d.saldo)}`
    + (d.estado === 'vencida' ? ` (${d.dias_vencida} días vencida)` : ''))

  const texto = [
    `Estimados ${p.cliente}:`,
    '',
    porVencer
      ? 'Junto con saludar, les escribimos de Pillado Empresas para recordarles las siguientes facturas próximas a vencer:'
      : 'Junto con saludar, les escribimos de Pillado Empresas para informarles que, según nuestros registros, las siguientes facturas se encuentran vencidas:',
    '',
    ...lineas,
    '',
    `Total ${porVencer ? 'por vencer' : 'vencido'}: ${clp(total)}`,
    '',
    'Les agradeceremos confirmarnos la fecha de pago o, si ya pagaron, enviarnos el comprobante para registrarlo.',
    '',
    'Saludos cordiales,',
    firmante,
    'Cobranza · Pillado Empresas',
  ].join('\n')

  const filas = lista.map((d, i) => `<tr>
      ${celda(tx(String(d.folio), '#1f2937'), i % 2 === 1)}
      ${celda(tx(fechaLarga(d.emision), '#1f2937'), i % 2 === 1)}
      ${celda(tx(fechaLarga(d.vence), '#1f2937'), i % 2 === 1)}
      ${celda(tx(d.estado === 'vencida' ? `${d.dias_vencida} días` : '—', d.estado === 'vencida' ? MARCA.rojo : '#1f2937'), i % 2 === 1)}
      ${celda(tx(clp(d.saldo), '#1f2937'), i % 2 === 1, 'text-align:right')}
    </tr>`).join('')

  const html = emailShell({
    titulo: porVencer ? 'Facturas por vencer' : 'Facturas vencidas',
    subtitulo: esc(p.cliente),
    chips: [
      { n: lista.length, label: 'Facturas', color: MARCA.verdeOscuro, fondo: MARCA.verdeClaro },
      porVencer
        ? { n: clp(total), label: 'Por vencer', color: MARCA.ambar, fondo: MARCA.ambarFondo }
        : { n: clp(total), label: 'Total vencido', color: MARCA.rojo, fondo: MARCA.rojoFondo },
    ],
    cuerpo: `<p>${tx(`Estimados ${esc(p.cliente)}:`, '#1f2937')}</p>
      <p>${tx(porVencer
        ? 'Junto con saludar, les recordamos las siguientes facturas próximas a vencer:'
        : 'Junto con saludar, les informamos que, según nuestros registros, las siguientes facturas se encuentran vencidas:', '#1f2937')}</p>
      ${seccionTitulo('Detalle', MARCA.verdeOscuro, MARCA.verdeClaro)}
      ${tablaAbrir(['Folio', 'Emisión', porVencer ? 'Vence' : 'Venció', 'Atraso', 'Saldo'], [4])}
      ${filas}
      <tr>${celda('', false)}${celda('', false)}${celda('', false)}${celda(`<b>${tx('Total', '#1f2937')}</b>`, false)}${celda(`<b>${tx(clp(total), '#1f2937')}</b>`, false, 'text-align:right')}</tr>
      ${tablaCerrar}
      <p>${tx('Les agradeceremos confirmarnos la fecha de pago o, si ya pagaron, enviarnos el comprobante para registrarlo.', '#1f2937')}</p>
      <p>${tx(`Saludos cordiales,<br>${esc(firmante)}<br>Cobranza · Pillado Empresas`, '#1f2937')}</p>`,
    pie: 'Pillado Empresas · Cobranza. Si ya realizó el pago, por favor omita este mensaje.',
  })

  const mailto = `mailto:${p.correos.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(texto)}`
  return { para: p.correos, asunto, texto, html, mailto, folios: lista.map((d) => d.folio), total, porVencer }
}

/**
 * Qué recordatorios saldrían con la escalera (solo VISTA PREVIA: el envío
 * automático está apagado). Día relativo al vencimiento de cada factura.
 */
export function proximosRecordatorios(escalera: number[], abiertas: Pick<FacturaAbierta, 'folio' | 'vence'>[], hoy: string) {
  const res: { folio: number; fecha: string; dia: number }[] = []
  for (const f of abiertas) {
    if (!f.vence) continue
    const prox = escalera.slice().sort((a, b) => a - b).map((d) => ({ d, fecha: sumarDias(f.vence as string, d) })).find((x) => x.fecha >= hoy)
    if (prox) res.push({ folio: f.folio, fecha: prox.fecha, dia: prox.d })
  }
  return res.sort((a, b) => a.fecha.localeCompare(b.fecha))
}
