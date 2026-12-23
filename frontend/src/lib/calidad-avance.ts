// ============================================================================
// Aviso a Operaciones mientras la auditoría de calidad avanza
// ----------------------------------------------------------------------------
// Antes los hallazgos llegaban al taller recién al cerrar la auditoría. Ahora
// el auditor los informa cuando quiere: cada aviso lleva solo lo nuevo.
// ============================================================================
import { emailShell, seccionTitulo, chipEstado, MARCA } from '@/lib/email/plantilla'

/** Queda en la NC que Calidad cerró al verificar el punto; permite reabrirla si vuelve a fallar. */
export const NOTA_VERIFICADO = 'Verificado OK por Calidad en la auditoría'

export type NcDeAuditoria = {
  id: string
  auditoria_item_id: string | null
  email_notificada_at: string | null
  resuelto: boolean | null
  accion_correctiva?: string | null
  plan_ot_id?: string | null
}

type PuntoAuditoria = { id: string; resultado: string }

/** Hallazgos NO OK que Operaciones todavía no recibe. */
export function hallazgosPorInformar<T extends PuntoAuditoria>(items: T[], ncs: NcDeAuditoria[]): T[] {
  const porItem = new Map(ncs.map((n) => [n.auditoria_item_id, n]))
  return items.filter((it) => {
    if (it.resultado !== 'no_ok') return false
    const nc = porItem.get(it.id)
    if (!nc) return true
    return nc.resuelto ? cerradaPorCalidad(nc) : !nc.email_notificada_at
  })
}

/** NC abiertas cuyo punto el auditor ya marcó OK: el arreglo está verificado. */
export function ncPorCerrar(items: PuntoAuditoria[], ncs: NcDeAuditoria[]): string[] {
  const ok = new Set(items.filter((i) => i.resultado === 'ok').map((i) => i.id))
  return ncs.filter((n) => !n.resuelto && n.auditoria_item_id && ok.has(n.auditoria_item_id)).map((n) => n.id)
}

/** NC que Calidad cerró por OK y cuyo punto volvió a NO OK. Las que cerró el taller no se tocan. */
export function ncPorReabrir(items: PuntoAuditoria[], ncs: NcDeAuditoria[]): string[] {
  const malos = new Set(items.filter((i) => i.resultado === 'no_ok').map((i) => i.id))
  return ncs.filter((n) => n.resuelto && cerradaPorCalidad(n) && n.auditoria_item_id && malos.has(n.auditoria_item_id))
    .map((n) => n.id)
}

/** Estados en que la OT ya no va a ejecutar más trabajo. */
const OT_TERMINADA = ['ejecutada_ok', 'ejecutada_con_observaciones', 'cerrada', 'cancelada', 'no_ejecutada']

/**
 * Cómo queda la NC al reabrirla. Conserva lo que escribió el taller y, si su OT
 * sigue viva, el vínculo con ella; con la OT terminada hay que planificarla de nuevo.
 */
export function datosReapertura(nc: NcDeAuditoria, estadoOt: string | null) {
  const nota = (nc.accion_correctiva ?? '').split(' · ').filter((t) => t !== NOTA_VERIFICADO).join(' · ')
  const otViva = Boolean(nc.plan_ot_id && estadoOt && !OT_TERMINADA.includes(estadoOt))
  return {
    resuelto: false, resuelto_en: null, resuelto_por: null, email_notificada_at: null,
    accion_correctiva: nota || null,
    plan_ot_id: otViva ? nc.plan_ot_id! : null,
    estado_planificacion: otViva ? 'planificada' : 'registrada',
  }
}

function cerradaPorCalidad(nc: NcDeAuditoria): boolean {
  return (nc.accion_correctiva ?? '').includes(NOTA_VERIFICADO)
}

export type HallazgoCorreo = {
  descripcion: string
  observacion: string | null
  foto_url: string | null
  critico: boolean
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

export function correoHallazgos(p: {
  equipo: string
  auditor: string
  hallazgos: HallazgoCorreo[]
  marcados: number
  total: number
  yaInformados: number
  cerrada: boolean
  url: string
  /** Informe de salida ya emitido: el correo lo entrega completo, no solo lo nuevo. */
  informe?: { folio: string; url: string }
}): { asunto: string; html: string } {
  const criticos = p.hallazgos.filter((h) => h.critico)
  const otros = p.hallazgos.filter((h) => !h.critico)
  const n = p.hallazgos.length
  const fila = (h: HallazgoCorreo) => `
    <tr>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;vertical-align:top">
        <div style="font-size:14px;font-weight:700;color:#111827">${esc(h.descripcion)}</div>
        ${h.observacion ? `<div style="margin-top:3px;font-size:13px;color:#374151">${esc(h.observacion)}</div>` : ''}
        ${h.critico ? `<div style="margin-top:5px">${chipEstado('Crítico', MARCA.rojo, MARCA.rojoFondo)}</div>` : ''}
      </td>
      <td style="width:120px;padding:10px 12px;border-bottom:1px solid #e5e7eb;vertical-align:top;text-align:right">
        ${h.foto_url ? `<a href="${esc(h.foto_url)}"><img src="${esc(h.foto_url)}" alt="Foto del hallazgo" width="110" style="width:110px;border-radius:6px;border:1px solid #e5e7eb" /></a>` : ''}
      </td>
    </tr>`
  const tabla = (l: HallazgoCorreo[]) =>
    `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse">${l.map(fila).join('')}</table>`

  if (p.informe) {
    const obs = n === 0 ? 'sin observaciones' : `${n} ${n === 1 ? 'observación' : 'observaciones'}`
    return {
      asunto: `Calidad · ${p.equipo}: informe de salida ${p.informe.folio} (${obs})`,
      html: emailShell({
        titulo: `${p.equipo}: informe de salida`,
        subtitulo: `${esc(p.informe.folio)} · equipo liberado, ${obs} · informa ${esc(p.auditor)}`,
        cuerpo: n > 0
          ? seccionTitulo('Observaciones por corregir', MARCA.ambar, MARCA.ambarFondo) + tabla([...criticos, ...otros])
          : '<p style="font-size:14px;color:#111827">La auditoría terminó sin observaciones.</p>',
        ctaUrl: p.informe.url,
        ctaTexto: 'Ver el informe completo',
        ctaExtra: n > 0
          ? `<p style="text-align:center;font-size:13px"><a href="${esc(p.url)}" style="color:${MARCA.verdeOscuro}">Planificar las correcciones en SICOM</a></p>` : '',
        pie: 'Informe enviado por Calidad desde SICOM. Para abrirlo, entre con su cuenta.',
      }),
    }
  }

  return {
    asunto: `Calidad · ${p.equipo}: ${n} hallazgo${n === 1 ? '' : 's'} por corregir`
      + (criticos.length > 0 ? ` (${criticos.length} crítico${criticos.length === 1 ? '' : 's'})` : ''),
    html: emailShell({
      titulo: `${p.equipo}: hallazgos de Calidad`,
      subtitulo: p.cerrada
        ? `Auditoría cerrada · informa ${esc(p.auditor)}`
        : `Auditoría en curso, ${p.marcados} de ${p.total} puntos revisados · informa ${esc(p.auditor)}`,
      chips: [
        { n, label: n === 1 ? 'nuevo' : 'nuevos', color: MARCA.ambar, fondo: MARCA.ambarFondo },
        { n: criticos.length, label: 'críticos', color: MARCA.rojo, fondo: MARCA.rojoFondo },
        { n: p.yaInformados, label: 'ya informados', color: MARCA.verdeOscuro, fondo: MARCA.verdeClaro },
      ],
      cuerpo:
        (criticos.length > 0
          ? seccionTitulo('Críticos: impiden liberar el equipo', MARCA.rojo, MARCA.rojoFondo) + tabla(criticos) : '')
        + (otros.length > 0 ? seccionTitulo('Por corregir', MARCA.ambar, MARCA.ambarFondo) + tabla(otros) : ''),
      ctaUrl: p.url,
      ctaTexto: 'Ver y planificar en SICOM',
      pie: 'Aviso enviado por Calidad desde SICOM. Cada aviso trae solo los hallazgos nuevos.',
    }),
  }
}
