// Un recobro, una pantalla (18-12-2026): el de una OT se arma y se emite en la
// pestaña Recobro de esa OT; el de una recepción de arriendo, en Flota →
// Recepción. Antes las listas mandaban todo a la pantalla antigua.

export type InformeParaRuta = {
  id: string
  estado: string
  ot_correctiva_id: string | null
  ok_jefe_at?: string | null
  total_cobrable_cliente?: number | null
}

export function rutaRecobro(i: Pick<InformeParaRuta, 'id' | 'ot_correctiva_id'>): string {
  return i.ot_correctiva_id
    ? `/dashboard/ordenes-trabajo/ver/?id=${i.ot_correctiva_id}&tab=recobro`
    : `/dashboard/flota/recepcion/${i.id}/emitir`
}

/** En qué va y quién lo tiene que mover, en una frase. */
export function etapaRecobro(i: InformeParaRuta): { texto: string; quien: string } {
  if (i.estado === 'emitido') return { texto: 'Emitido', quien: 'listo para enviar al cliente' }
  if (i.estado === 'en_inspeccion') return { texto: 'En inspección', quien: 'el inspector termina la recepción' }
  if (!i.ot_correctiva_id) {
    return Number(i.total_cobrable_cliente ?? 0) > 0
      ? { texto: 'Con precios', quien: 'cobranza lo firma y emite' }
      : { texto: 'Sin precios', quien: 'falta poner los precios' }
  }
  return i.ok_jefe_at
    ? { texto: 'Con OK', quien: 'falta revisar precios y emitir' }
    : { texto: 'Armando partidas', quien: 'el jefe de taller arma las partidas y da el OK' }
}

type Perfil = 'admin' | 'planificador' | 'jefe' | null

/** Lo que le toca a quien está mirando el recobro de la OT. */
export function teToca(p: {
  perfil: Perfil; estado: string | null; conOk: boolean; partidas: number; sinPrecio: number; tieneInforme: boolean
  /** Quien mira dio el OK: por doble firma, emite otra persona. */
  yoDiElOk?: boolean
  /** El informe no tiene cliente real («Sin contrato» o vacío). */
  sinCliente?: boolean
}): string | null {
  if (!p.tieneInforme) return p.perfil ? 'Inicia el recobro: trae las NC cobrables de la OT.' : null
  if (p.estado === 'emitido') return 'Emitido. Descarga el Word y envíalo al cliente.'
  if (!p.conOk) {
    if (p.perfil === 'jefe' || p.perfil === 'admin') {
      return p.partidas === 0
        ? 'Agrega lo que se le cobra al cliente: partidas, tareas del checklist o NC.'
        : 'Revisa las partidas y da el OK para que el planificador ponga los precios.'
    }
    return 'Espera el OK del jefe de taller.'
  }
  if (p.sinCliente && (p.perfil === 'planificador' || p.perfil === 'admin')) {
    return 'Falta el cliente: corrígelo arriba (se sugiere el del último contrato).'
  }
  if (p.yoDiElOk) {
    return p.sinPrecio > 0
      ? `Diste el OK. Puedes ajustar precios (${p.sinPrecio} sin precio), pero lo emite otra persona.`
      : 'Diste el OK: lo emite otra persona (planificador, jefe, Calidad o gerencia).'
  }
  if (p.perfil === 'planificador' || p.perfil === 'admin') {
    return p.sinPrecio > 0
      ? `Pon los precios que faltan (${p.sinPrecio}): usa «Valores de Softland» o escríbelos.`
      : 'Todo tiene precio: revisa el borrador en Word y emite.'
  }
  return 'Ya diste el OK: ahora el planificador pone los precios y emite.'
}
