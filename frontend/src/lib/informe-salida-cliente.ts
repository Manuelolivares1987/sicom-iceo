import type { InformeSalida } from '@/lib/services/informe-salida'

// ============================================================================
// Informe de salida — versión para el cliente
// ----------------------------------------------------------------------------
// Decisión de Manuel (22-12-2026, JTYK-88): las observaciones de la auditoría
// son internas de Pillado. Al cliente le llega el informe del equipo liberado:
// los puntos conformes y los que no aplican, con su foto y sus mediciones, la
// documentación y la firma del auditor. Se omiten los NO OK, los hallazgos,
// los pendientes diferidos y todo comentario escrito por el taller o Calidad.
// La versión interna no cambia: lo omitido sigue completo en SICOM.
// ============================================================================

/** Solo un equipo liberado tiene versión cliente: un rechazo no sale de Pillado. */
export function admiteVersionCliente(inf: Pick<InformeSalida, 'resultado'>): boolean {
  return inf.resultado === 'aprobado' || inf.resultado === 'aprobado_con_observaciones'
}

/** Copia del informe sin lo interno. No toca el original. */
export function versionCliente(inf: InformeSalida): InformeSalida {
  const bloques = inf.bloques
    .map((b) => ({
      ...b,
      items: b.items
        .filter((it) => it.resultado === 'ok' || it.resultado === 'na')
        .map((it) => ({ ...it, observacion: null })),
    }))
    .filter((b) => b.items.length > 0)

  const items = bloques.flatMap((b) => b.items)
  const ok = items.filter((it) => it.resultado === 'ok').length
  const na = items.length - ok

  return {
    ...inf,
    // El cliente recibe el equipo liberado; las observaciones quedan en SICOM.
    resultado: admiteVersionCliente(inf) ? 'aprobado' : inf.resultado,
    observaciones: null,
    motivo_rechazo: null,
    bloques,
    hallazgos: [],
    pendientes: [],
    resumen: { total: items.length, ok, no_ok: 0, na },
  }
}

/** Papeles que no se muestran a un cliente (igual que el portal y el QR). */
const PAPELES_RESERVADOS = new Set(['factura_compra'])
/** Se filtra por el tipo de SICOM, antes de que el nombre propio lo reemplace. */
export const papelesParaCliente = <T extends { tipo: string }>(papeles: T[]): T[] =>
  papeles.filter((p) => !PAPELES_RESERVADOS.has(p.tipo))

/**
 * Lo que viaja al navegador de quien abre el enlace: la versión cliente, sin
 * identificadores internos, sin puntaje y sin papeles comerciales.
 */
export function informeParaEnlace(inf: InformeSalida): InformeSalida {
  const c = versionCliente(inf)
  return {
    ...c,
    auditoria_id: '',
    puntaje: null,
    calidad_tecnica_ok: null,
    documentacion_ok: null,
    equipo: { ...c.equipo, id: '' },
    documentos: papelesParaCliente(c.documentos),
  }
}

/** El equipo cambió de cliente después de crear el enlace: no se muestra el nuevo. */
export function sinAsignacion(inf: InformeSalida): InformeSalida {
  return {
    ...inf,
    equipo: { ...inf.equipo, cliente: null, contrato: null, faena: null, kilometraje: null, horas_uso: null },
  }
}
