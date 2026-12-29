// ============================================================================
// [MIG779] Proyección del mantenimiento preventivo
// ----------------------------------------------------------------------------
// Responde tres cosas por equipo: CUÁNDO toca, QUÉ se le hace y QUÉ REPUESTOS
// hay que tener. Cálculo puro (sin Supabase): corre en el navegador para no
// cargar la base.
//
// Cuándo  → lo primero que se cumpla: horas (al ritmo de 30 días) o el tope en
//           meses del modelo.
// Qué     → por operación, desde la última vez que REALMENTE se hizo: registro
//           a mano, repuesto salido de bodega o comprado para esa patente, u OT
//           preventiva cerrada. No por múltiplos del horómetro.
// Compras → la demanda en orden de fecha contra el stock; cada línea dice antes
//           de cuándo hay que pedirla.
// ============================================================================

export type EquipoPrev = {
  activo_id: string; patente: string | null; codigo: string | null; nombre: string | null
  faena: string | null; estado: string; modelo_id: string; modelo: string
  intervalo: number; meses_max: number | null; anio: number | null
  horometro: number | null; horas_por_dia: number | null; horas_30d: number | null
  ultima_lectura: string | null; plan_id: string | null; proxima_pauta: string | null
  horas_faltan: number | null; estado_preventiva: string; ot_abierta: string | null
  ultima_fecha: string | null; ultima_horas: number | null
  /** Calama o Coquimbo (lib/flota-zona). */
  zona?: string
}
/** Último cambio de un código para una patente. `o`: de dónde sale el dato. */
export type Cambio = { a: string; c: string; o: 'bodega' | 'compra'; f: string; q: number }
export type OtCerrada = { activo_id: string; folio: string; fecha: string; pauta: string; horas: number }
export type Registro = {
  id: string; activo_id: string; operacion_id: string; fecha: string
  horas: number | null; nota: string | null; quien: string | null
}
export type UltimaCompra = { cod: string; fecha: string; proveedor: string | null; precio: number; oc: number | null }
export type DatosPreventivo = {
  equipos: EquipoPrev[]; cambios: Cambio[]; ots: OtCerrada[]
  registros: Registro[]; compras: UltimaCompra[]; softland_al: string | null
  /** Precio y proveedor solo viajan para quien compra o aprueba. */
  ve_precios?: boolean
}

export type OperacionPrev = {
  id: string; modelo_id: string; orden: number; operacion: string; accion: string
  cada_servicios: number | null; cada_meses: number | null; sistema: string | null; nota: string | null
}
export type RepuestoPrev = {
  id: string; operacion_id: string; modelo_id: string; orden: number; n_parte: string | null
  descripcion: string; cantidad: number; unidad: string
  producto_id: string | null; producto_codigo: string | null; producto_nombre: string | null
  stock_total: number | null; stock_equivalente?: number | null
  cod_softland: string | null; cods_equivalentes: string[] | null; condicion: string | null
  solo_patentes: string[] | null; confirmar_aplica: boolean; confirmar_parte: boolean
  segun_indicador: boolean; dias_entrega: number; contenido_envase: number; nota: string | null
}

export type Fuente = 'registro' | 'bodega' | 'compra' | 'ot' | 'mantencion' | 'fabrica' | 'sin_registro'
export type UltimaVez = { fuente: Fuente; fecha: string | null; horas: number | null; detalle: string | null }

export type EstadoRepuesto = 'comprar' | 'comprado' | 'confirmar'
export type RepuestoVisita = { rep: RepuestoPrev; estado: EstadoRepuesto; motivo: string | null }
export type OperacionVisita = { op: OperacionPrev; ultima: UltimaVez; repuestos: RepuestoVisita[] }
export type Visita = {
  n: number
  /** Fecha para la que hay que estar listo (hoy si ya venció). */
  fecha: string
  horas: number | null
  criterio: 'horas' | 'meses'
  operaciones: OperacionVisita[]
}
export type SituacionEquipo = 'vencida' | 'proxima' | 'al_dia' | 'parado' | 'sin_base'
export type Proyeccion = {
  equipo: EquipoPrev
  situacion: SituacionEquipo
  horasFaltan: number | null
  /** Fecha en que se cumple el límite (puede estar en el pasado). */
  vence: string | null
  criterio: 'horas' | 'meses' | null
  visitas: Visita[]
  /** El programa completo, toque o no en la próxima visita. */
  operaciones: OperacionVisita[]
  /** La fecha de la última mantención se dedujo del uso. */
  fechaEstimada: boolean
  avisos: string[]
}

const DIA = 86_400_000
const MES = 30.4375
/** Uso menor a esto es un camión detenido: no se proyecta ni se le compra. */
const RITMO_PARADO = 0.05
/** Días sin lectura del horómetro desde los que se estima el uso. */
export const DIAS_SIN_LECTURA = 3
/** Fuera de servicio en la ficha, pero con uso sobre esto: en la práctica está trabajando. */
const RITMO_TRABAJANDO = 1
/** Días desde los que la próxima visita se destaca. */
const DIAS_PROXIMA = 30
/** Compra o salida de bodega que pertenece a una mantención conocida. */
const VENTANA_ANTES = 45
const VENTANA_DESPUES = 15
/** OC más nueva que esto, sin mantención después, sigue en poder del taller. */
const DIAS_COMPRA_VIGENTE = 60
/** Cadencia hasta la que se compra aunque nunca se haya registrado el cambio. */
const CADA_RUTINA = 3
/** Solo un seguro contra bucles: manda el horizonte en días. */
const MAX_VISITAS = 120
/** Holgura entre que llega el repuesto y la visita. */
export const MARGEN_DIAS = 5

const aMs = (iso: string) => Date.parse(iso.slice(0, 10) + 'T12:00:00Z')
const aIso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const sumarDias = (iso: string, d: number) => aIso(aMs(iso) + Math.round(d) * DIA)
export const diasEntre = (desde: string, hasta: string) => Math.round((aMs(hasta) - aMs(desde)) / DIA)
const mesesEntre = (desde: string, hasta: string) => diasEntre(desde, hasta) / MES
const sumarMeses = (iso: string, m: number) => sumarDias(iso, m * MES)
const patenteNorm = (p: string | null) => (p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const esLubricante = (cod: string) => cod.startsWith('CLU')

export const codigosDe = (r: Pick<RepuestoPrev, 'cod_softland' | 'cods_equivalentes'>) =>
  [r.cod_softland, ...(r.cods_equivalentes ?? [])].filter((c): c is string => !!c)

/** Horómetro estimado en una fecha, pasando por los puntos que sí conocemos. */
function horasEnFecha(e: EquipoPrev, fecha: string, hoy: string): number | null {
  if (e.horometro == null) return null
  const puntos: [number, number][] = []
  if (e.anio) puntos.push([aMs(`${e.anio}-07-01`), 0])
  if (e.ultima_fecha && e.ultima_horas != null) puntos.push([aMs(e.ultima_fecha), e.ultima_horas])
  puntos.push([aMs(hoy), e.horometro])
  const t = aMs(fecha)
  for (let i = 1; i < puntos.length; i++) {
    const [t0, h0] = puntos[i - 1]
    const [t1, h1] = puntos[i]
    if (t <= t1 && t1 > t0) return Math.max(0, h0 + ((h1 - h0) * Math.max(0, t - t0)) / (t1 - t0))
  }
  return e.horometro
}

/**
 * Códigos que delatan una operación: filtros, correas, kits. Un lubricante solo
 * sirve si ninguna otra operación del modelo lo usa (el 75W-90 va a la caja y
 * también a los diferenciales).
 */
function codigosQueDelatan(op: OperacionPrev, reps: RepuestoPrev[]): Set<string> {
  const propios = reps.filter((r) => r.operacion_id === op.id).flatMap(codigosDe)
  const piezas = propios.filter((c) => !esLubricante(c))
  if (piezas.length) return new Set(piezas)
  const ajenos = new Set(reps.filter((r) => r.operacion_id !== op.id).flatMap(codigosDe))
  return new Set(propios.filter((c) => !ajenos.has(c)))
}

type Contexto = {
  e: EquipoPrev; hoy: string; nuevo: boolean
  cambios: Cambio[]; ots: OtCerrada[]; registros: Registro[]; reps: RepuestoPrev[]
}

/**
 * Compra reciente para este equipo que todavía no sale de bodega ni calza con
 * una mantención: el repuesto está comprado, pero el trabajo NO está hecho.
 */
function esCompraPendiente(c: Cambio, cods: Set<string>, ctx: Contexto): boolean {
  return c.o === 'compra' && cods.has(c.c)
    && diasEntre(c.f, ctx.hoy) <= DIAS_COMPRA_VIGENTE
    && (!ctx.e.ultima_fecha || diasEntre(ctx.e.ultima_fecha, c.f) > VENTANA_DESPUES)
    && !ctx.cambios.some((b) => b.o === 'bodega' && cods.has(b.c) && b.f >= c.f)
}

/** Última vez que se hizo la operación, con la fuente del dato. */
export function ultimaVezDe(op: OperacionPrev, ctx: Contexto): UltimaVez {
  const { e, hoy } = ctx
  const opciones: UltimaVez[] = []

  const reg = ctx.registros.filter((r) => r.operacion_id === op.id).sort((a, b) => b.fecha.localeCompare(a.fecha))[0]
  // Lo que alguien anotó manda sobre lo deducido, salvo que haya algo posterior.
  if (reg) opciones.push({ fuente: 'registro', fecha: reg.fecha, horas: reg.horas ?? horasEnFecha(e, reg.fecha, hoy), detalle: reg.quien })

  const cods = codigosQueDelatan(op, ctx.reps)
  const cambio = ctx.cambios.filter((c) => cods.has(c.c) && !esCompraPendiente(c, cods, ctx))
    .sort((a, b) => b.f.localeCompare(a.f))[0]
  if (cambio) {
    const d = e.ultima_fecha ? diasEntre(e.ultima_fecha, cambio.f) : null
    const deLaUltima = d != null && d >= -VENTANA_ANTES && d <= VENTANA_DESPUES
    opciones.push({
      fuente: cambio.o, detalle: cambio.c,
      fecha: deLaUltima ? e.ultima_fecha : cambio.f,
      horas: deLaUltima ? e.ultima_horas : horasEnFecha(e, cambio.f, hoy),
    })
  }

  const cadaHoras = op.cada_servicios ? op.cada_servicios * e.intervalo : null
  const ot = cadaHoras
    ? ctx.ots.filter((o) => o.horas >= cadaHoras && o.horas % cadaHoras === 0).sort((a, b) => b.fecha.localeCompare(a.fecha))[0]
    : undefined
  if (ot) opciones.push({ fuente: 'ot', fecha: ot.fecha, horas: horasEnFecha(e, ot.fecha, hoy), detalle: ot.folio })

  if (op.cada_servicios === 1 && (e.ultima_fecha || e.ultima_horas)) {
    opciones.push({ fuente: 'mantencion', fecha: e.ultima_fecha, horas: e.ultima_horas, detalle: null })
  }
  if (opciones.length) {
    return opciones.reduce((m, x) => ((x.fecha ?? '') > (m.fecha ?? '') ? x : m))
  }

  // Sin rastro: si por edad todavía no le toca la primera vez, cuenta de fábrica.
  const fabrica = e.anio ? `${e.anio}-07-01` : null
  const primeraPorHoras = cadaHoras != null && e.horometro != null && e.horometro < cadaHoras
  const primeraPorMeses = op.cada_meses == null || (fabrica != null && mesesEntre(fabrica, hoy) < op.cada_meses)
  if (ctx.nuevo || (primeraPorMeses && (cadaHoras == null || primeraPorHoras))) {
    return { fuente: 'fabrica', fecha: fabrica && fabrica < hoy ? fabrica : null, horas: 0, detalle: null }
  }
  return { fuente: 'sin_registro', fecha: null, horas: null, detalle: null }
}

/** ¿Toca en esta visita? Por horas o meses, redondeando a la visita más cercana. */
export function tocaEnVisita(
  op: OperacionPrev, ultima: UltimaVez, visita: { fecha: string; horas: number | null },
  intervalo: number, mesesEntreVisitas: number,
): boolean {
  if (ultima.fuente === 'sin_registro') return true
  if (op.cada_servicios === 1) return true
  if (op.cada_servicios && ultima.horas != null && visita.horas != null
    && Math.round((visita.horas - ultima.horas) / intervalo) >= op.cada_servicios) return true
  if (op.cada_meses && ultima.fecha) {
    return mesesEntre(ultima.fecha, visita.fecha) + mesesEntreVisitas / 2 >= op.cada_meses
  }
  return false
}

function resolverRepuestos(op: OperacionPrev, ultima: UltimaVez, ctx: Contexto, primera: boolean): RepuestoVisita[] {
  const { e } = ctx
  const pat = patenteNorm(e.patente)
  const usados = new Set(ctx.cambios.map((c) => c.c))
  const usadoAqui = (r: RepuestoPrev) => codigosDe(r).some((c) => usados.has(c))
  const aplican = ctx.reps
    .filter((r) => r.operacion_id === op.id)
    .filter((r) => !r.solo_patentes?.length || r.solo_patentes.some((p) => patenteNorm(p) === pat))
  // Entre alternativas (secador AD-9 o AD-IP) manda la que este camión ya usó.
  const conocida = aplican.some((r) => r.confirmar_aplica && usadoAqui(r))

  return aplican
    .filter((r) => !(conocida && r.confirmar_aplica && !usadoAqui(r)))
    .map((r): RepuestoVisita => {
      if (primera && r.cod_softland && !esLubricante(r.cod_softland)) {
        const cods = new Set(codigosDe(r))
        const oc = ctx.cambios.find((c) => esCompraPendiente(c, cods, ctx))
        if (oc) return { rep: r, estado: 'comprado', motivo: `comprado para este equipo el ${fechaCorta(oc.f)}` }
      }
      if (r.confirmar_parte) return { rep: r, estado: 'confirmar', motivo: 'confirmar N° de parte con el VIN' }
      if (r.confirmar_aplica && !usadoAqui(r)) return { rep: r, estado: 'confirmar', motivo: r.condicion ?? 'confirmar si el equipo lo lleva' }
      if (ultima.fuente === 'sin_registro' && (op.cada_servicios == null || op.cada_servicios > CADA_RUTINA)) {
        return { rep: r, estado: 'confirmar', motivo: 'no hay registro de cuándo se cambió' }
      }
      return { rep: r, estado: 'comprar', motivo: r.segun_indicador ? 'se cambia según indicador: tener uno en bodega' : null }
    })
}

export const fechaCorta = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(2, 4)}`

export function proyectarEquipo(
  e: EquipoPrev, ops: OperacionPrev[], reps: RepuestoPrev[],
  datos: Pick<DatosPreventivo, 'cambios' | 'ots' | 'registros'>, hoy: string, horizonteDias = 365,
): Proyeccion {
  const opsModelo = ops.filter((o) => o.modelo_id === e.modelo_id)
  const repsModelo = reps.filter((r) => r.modelo_id === e.modelo_id)
  const ots = datos.ots.filter((o) => o.activo_id === e.activo_id)
  const avisos: string[] = []

  // Sin lecturas recientes el horómetro quedó congelado: se suma el uso probable
  // desde la última, o el camión aparecería con más holgura de la que tiene.
  const desde = e.ultima_lectura && e.ultima_fecha && e.ultima_fecha > e.ultima_lectura ? e.ultima_fecha : e.ultima_lectura
  const sinLectura = desde ? diasEntre(desde, hoy) : 0
  const extra = e.horometro != null && e.horas_por_dia && sinLectura > DIAS_SIN_LECTURA
    && e.horas_por_dia >= RITMO_PARADO && e.estado !== 'fuera_servicio' ? e.horas_por_dia * sinLectura : 0
  const horometro = e.horometro == null ? null : e.horometro + extra
  if (extra >= 1 && e.ultima_lectura) {
    avisos.push(`El GPS no manda el horómetro desde el ${fechaCorta(e.ultima_lectura)}: se sumaron ${Math.round(extra)} h según su uso. Conviene anotar el real.`)
  }

  const sinUltima = !e.ultima_horas
  const nuevo = sinUltima && e.horometro != null && e.horometro < e.intervalo * 4
    && e.anio != null && e.anio >= Number(hoy.slice(0, 4)) - 1
  // Horas conocidas sin fecha: se deduce del uso para poder contar los meses.
  const ritmo = e.horas_por_dia
  const conFecha: EquipoPrev = e.ultima_fecha || sinUltima || !ritmo || ritmo < RITMO_PARADO || e.horometro == null
    || horometro == null ? e
    : { ...e, ultima_fecha: sumarDias(hoy, -(horometro - (e.ultima_horas ?? 0)) / ritmo) }
  if (conFecha !== e) avisos.push('La última mantención no tiene fecha: se estimó por el uso.')

  if (!e.plan_id && e.ultima_horas) {
    avisos.push('Sus mantenciones se llevan en la app de la faena: confirma con ellos que la última anotada sea ésta.')
  }

  const ctx: Contexto = {
    e: conFecha, hoy, nuevo, ots, reps: repsModelo,
    cambios: datos.cambios.filter((c) => c.a === e.activo_id),
    registros: datos.registros.filter((r) => r.activo_id === e.activo_id),
  }
  const operaciones = opsModelo.map((op): OperacionVisita => {
    const ultima = ultimaVezDe(op, ctx)
    return { op, ultima, repuestos: resolverRepuestos(op, ultima, ctx, true) }
  })
  const base = { equipo: conFecha, fechaEstimada: conFecha !== e, visitas: [], operaciones, horasFaltan: null, vence: null, criterio: null }

  const sinBase = e.estado_preventiva === 'revisar_base' || (sinUltima && !nuevo)
  if (sinBase) {
    avisos.push(sinUltima
      ? 'No hay registro de su última mantención: anótala para poder proyectar.'
      : 'El horómetro no calza con la última mantención: hay que corregir uno de los dos.')
    return { ...base, situacion: 'sin_base', avisos }
  }
  if (nuevo) avisos.push('Camión nuevo sin primera mantención registrada: se cuenta desde 0 h.')

  const faltan = e.horas_faltan != null && !nuevo ? e.horas_faltan - extra
    : horometro != null ? (e.ultima_horas ?? 0) + e.intervalo - horometro : null
  const fueraServicio = e.estado === 'fuera_servicio'
  const parado = (ritmo != null && ritmo < RITMO_PARADO) || (fueraServicio && (ritmo ?? 0) < RITMO_TRABAJANDO)
  if (parado) {
    avisos.push('Está detenido: no se le compran repuestos. Si vuelve a salir, revisar su preventiva antes.')
    return { ...base, horasFaltan: faltan, situacion: 'parado', avisos }
  }

  if (fueraServicio) avisos.push('Figura fuera de servicio, pero el GPS sigue sumando horas: corrige su estado o revisa el horómetro.')

  const tope = e.meses_max ?? 12
  const porHoras = faltan != null && ritmo ? sumarDias(hoy, Math.max(-3650, Math.min(3650, faltan / ritmo))) : null
  const porMeses = conFecha.ultima_fecha ? sumarMeses(conFecha.ultima_fecha, tope) : null
  if (!ritmo) avisos.push('Sin horas medidas por GPS: la fecha sale solo del calendario.')
  const criterio: 'horas' | 'meses' = porHoras && (!porMeses || porHoras <= porMeses) ? 'horas' : 'meses'
  const vence = criterio === 'horas' ? porHoras : porMeses
  if (!vence) return { ...base, horasFaltan: faltan, situacion: 'sin_base', avisos: [...avisos, 'Faltan datos para calcular la fecha.'] }

  const aceite = operaciones.find((o) => o.op.cada_servicios === 1 && o.op.operacion.startsWith('Motor: aceite'))
  if (aceite && aceite.ultima.fuente === 'bodega' && aceite.ultima.fecha && conFecha.ultima_fecha
    && diasEntre(conFecha.ultima_fecha, aceite.ultima.fecha) > VENTANA_DESPUES) {
    avisos.push(`Salió filtro de aceite de bodega el ${fechaCorta(aceite.ultima.fecha)}, después de la última preventiva registrada: ¿se hizo y falta anotarla?`)
  }

  const diasCiclo = Math.max(1, Math.min(ritmo ? e.intervalo / ritmo : Infinity, tope * MES))
  const visitas: Visita[] = []
  let estado: Pick<OperacionVisita, 'op' | 'ultima'>[] = operaciones
  let fecha = vence > hoy ? vence : hoy
  // Sin ritmo medido no se sabe qué marcará el horómetro: queda en blanco.
  let horas = horometro == null || !ritmo ? null
    : criterio === 'horas' ? horometro + Math.max(0, faltan ?? 0)
    : horometro + (ritmo ?? 0) * diasEntre(hoy, fecha)
  const limite = sumarDias(hoy, horizonteDias)
  for (let n = 1; n <= MAX_VISITAS && (n === 1 || fecha <= limite); n++) {
    const v = { fecha, horas }
    const tocan = estado.filter((o) => tocaEnVisita(o.op, o.ultima, v, e.intervalo, diasCiclo / MES))
    visitas.push({
      n, fecha, horas, criterio: n === 1 ? criterio : ritmo && e.intervalo / ritmo <= tope * MES ? 'horas' : 'meses',
      operaciones: tocan.map((o) => ({ ...o, repuestos: resolverRepuestos(o.op, o.ultima, ctx, n === 1) })),
    })
    const hechas = new Set(tocan.map((o) => o.op.id))
    estado = estado.map((o) => hechas.has(o.op.id)
      ? { op: o.op, ultima: { fuente: 'mantencion' as const, fecha: v.fecha, horas: v.horas, detalle: null } } : o)
    fecha = sumarDias(fecha, diasCiclo)
    horas = horas == null ? null : horas + (ritmo ?? 0) * diasCiclo
  }

  const dias = diasEntre(hoy, vence)
  // «Toca hoy» con horas por delante todavía no está vencida.
  const vencida = dias < 0 || (dias === 0 && (criterio === 'meses' || (faltan ?? 0) <= 0))
  const situacion: SituacionEquipo = vencida ? 'vencida' : dias <= DIAS_PROXIMA ? 'proxima' : 'al_dia'
  return { ...base, situacion, horasFaltan: faltan, vence, criterio, visitas, operaciones, avisos }
}

export function proyectarFlota(
  datos: DatosPreventivo, ops: OperacionPrev[], reps: RepuestoPrev[], hoy: string, horizonteDias = 365,
): Proyeccion[] {
  // Primero todo lo vencido, después lo próximo a vencer y al final el resto.
  const orden: Record<SituacionEquipo, number> = { vencida: 0, proxima: 1, al_dia: 2, sin_base: 3, parado: 4 }
  return datos.equipos
    .map((e) => proyectarEquipo(e, ops, reps, datos, hoy, horizonteDias))
    .sort((a, b) => orden[a.situacion] - orden[b.situacion] || (a.vence ?? '9').localeCompare(b.vence ?? '9'))
}
