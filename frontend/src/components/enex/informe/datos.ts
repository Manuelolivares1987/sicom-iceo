// Lo que el informe ENEX dice, sin dibujarlo: lectura de los ítems de la pauta,
// limpieza de lo que se escribe a mano en terreno y textos que se desprenden de
// lo registrado. Nada se inventa: si un dato no está, no sale.

import type { EnexReporte, EnexReporteItem, EnexRequerimiento, EnexReporteSeguridad } from '@/lib/services/enex'

export type Datos = {
  reporte: EnexReporte; items: EnexReporteItem[]; logoUrl: string
  /** [MIG287] Lo que se le pide al mandante y va impreso en lo que él firma. */
  reqs?: EnexRequerimiento[]
  /** [03-12-2026] Inicio seguro del servicio: cuadrilla, ART, energías, visto bueno. */
  seguridad?: EnexReporteSeguridad | null
}

// ── Lectura de ítems ─────────────────────────────────────────────────────────
export const porCodigo = (items: EnexReporteItem[], codigo: string) => items.find((i) => i.item?.codigo === codigo)
export const txt = (items: EnexReporteItem[], codigo: string): string => porCodigo(items, codigo)?.observacion?.trim() ?? ''
export const num = (items: EnexReporteItem[], codigo: string): number | null => porCodigo(items, codigo)?.valor_medicion ?? null

const nFotos = (i: EnexReporteItem) => (i.fotos_antes?.length ?? 0) + (i.fotos_despues?.length ?? 0)
export const tieneFotos = (i: EnexReporteItem) => nFotos(i) > 0

/** Los datos del servicio (bloque 0), el registro fotográfico general y la hoja
 *  en papel no son actividades de la pauta. */
export const esActividad = (i: EnexReporteItem): boolean => {
  const cod = i.item?.codigo ?? ''
  return !(i.item?.bloque ?? '').startsWith('0.') && !/^(DS|EQ|FOT)\./.test(cod) && cod !== 'REG.PAPEL'
}

export const esMalo = (i: EnexReporteItem) =>
  i.resultado === 'no_ok' || i.resultado === 'no' || i.dentro_tolerancia === false

/** Intervenida = tiene resultado distinto de N/A, una medición o una anotación. */
export const intervenida = (i: EnexReporteItem) =>
  (!!i.resultado && i.resultado !== 'na') || i.valor_medicion != null || (i.resultado !== 'na' && !!i.observacion?.trim())

// ── Fechas y horas ───────────────────────────────────────────────────────────
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export function fmtFecha(iso?: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}-${m}-${y}`
}

export function fechaLarga(iso?: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${d} de ${MESES[m - 1] ?? ''} de ${y}`
}

/** Hora local hh:mm de un timestamp (el que registró la app de terreno). */
export function fmtHora(ts?: string | null): string {
  if (!ts) return ''
  const d = new Date(ts)
  if (isNaN(d.getTime())) return ''
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function fmtDuracion(seg?: number | null): string {
  if (!seg || seg <= 0) return ''
  const total = Math.round(seg / 60)
  const h = Math.floor(total / 60), m = total % 60
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`
}

// ── Limpieza de lo escrito a mano ────────────────────────────────────────────
/**
 * [19-12-2026] EDS Sulfuro: el técnico escribió «Sin observaciones» y el
 * informe salió CONFORME CON OBSERVACIONES, pidiendo «definir con el mandante
 * la acción». Decir que no hay nada que decir no es una observación.
 */
const NEGACION = String.raw`(sin|no hay|no se (encuentran?|encontraron|detectan?|detectaron|registran?|registraron))`
const COSA = String.raw`(observaci[oó]n(es)?|novedad(es)?|desviaci[oó]n(es)?|comentarios?|hallazgos?|problemas?)`
const ESTADO_BUENO = String.raw`(todo )?(ok|bien|buen[oa]s?|conforme|en buen estado)`
const SIN_NOVEDAD = new RegExp(String.raw`^(${NEGACION}\s+(ninguna?\s+)?${COSA}|ningun[oa]?|n\/?a|s\/?o|${ESTADO_BUENO}|x+|-+)[\s.]*$`, 'i')

export const observacionUtil = (s?: string | null): string => {
  const t = (s ?? '').trim()
  // «No sé encuentran»: la tilde mal puesta es lo habitual en el teléfono.
  return !t || SIN_NOVEDAD.test(t.replace(/\bsé(?=\s)/gi, 'se')) ? '' : t
}

const HORA = /^([01]?\d|2[0-3])[:.]([0-5]\d)(\s*h(rs?)?\.?)?$/i
/** «9:05 hrs» -> «09:05»; lo que no es una hora, vacío. */
export const soloHora = (s: string): string => {
  const m = HORA.exec(s.trim())
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''
}

/**
 * Horario del servicio. El declarado por el técnico vale solo si son dos horas
 * de verdad: en EDS Sulfuro los datos quedaron corridos un campo y el informe
 * decía «Mantenimiento a 12:00 hrs». Si no, el que midió la app.
 */
export function horarioDe(items: EnexReporteItem[], r: Pick<EnexReporte, 'inicio_at' | 'fin_at'>): string {
  const ini = soloHora(txt(items, 'DS.HORA_INI')), fin = soloHora(txt(items, 'DS.HORA_FIN'))
  if (ini && fin) return `${ini} a ${fin} hrs`
  const a = fmtHora(r.inicio_at), b = fmtHora(r.fin_at)
  return a && b ? `${a} a ${b} hrs` : ''
}

/** Quiénes trabajaron: la cuadrilla del inicio seguro o, si no hubo, lo escrito a mano. */
export function cuadrillaDe(items: EnexReporteItem[], seg?: EnexReporteSeguridad | null): string {
  const nombres = seg?.cuadrilla.map((c) => c.nombre.trim()).filter(Boolean) ?? []
  if (nombres.length) return nombres.join(' · ')
  const escrito = txt(items, 'DS.RUT_TEC')
  // Una hora o dos letras no identifican a nadie.
  return soloHora(escrito) || escrito.length < 6 ? '' : escrito
}

export const sinMandante = (nombre: string): string =>
  nombre.replace(/\b(ENEX|ESM)\b/gi, '').replace(/\s{2,}/g, ' ').replace(/[\s·\-–/]+$/, '').trim()

// ── Dictamen ─────────────────────────────────────────────────────────────────
export type Tono = 'ok' | 'aviso' | 'malo'
export type Dictamen = { titulo: string; detalle: string; tono: Tono }

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

export function dictamenDe(ok: number, noOk: number, conSeguimiento: boolean): Dictamen {
  if (noOk > 0) return {
    titulo: 'Servicio con hallazgos no conformes', tono: 'malo',
    detalle: `${plural(noOk, 'actividad quedó no conforme y requiere', 'actividades quedaron no conformes y requieren')} acción correctiva. El detalle está en «Cierre y acciones».`,
  }
  if (ok === 0) return {
    titulo: 'Servicio realizado', tono: 'aviso',
    detalle: 'La visita no tiene actividades de la pauta con resultado registrado.',
  }
  const conformes = plural(ok, 'actividad intervenida quedó conforme', 'actividades intervenidas quedaron conformes')
  if (conSeguimiento) return {
    titulo: 'Servicio conforme con observaciones', tono: 'aviso',
    detalle: `${conformes}. Hay puntos que requieren seguimiento en «Cierre y acciones».`,
  }
  return { titulo: 'Servicio conforme', tono: 'ok', detalle: `${conformes} según la pauta aplicada, sin observaciones pendientes.` }
}

// ── Mantención: todo lo que necesita el informe, ya resuelto ─────────────────
export type Foto = { url: string; titulo: string; texto?: string }
export type Accion = { punto: string; estado: string; tono: Tono; seguimiento: string }

export function accionDeRequerimiento(r: EnexRequerimiento): Accion {
  const pedido = r.tipo === 'requerimiento'
  return {
    punto: r.titulo || r.item_descripcion || (pedido ? 'Requerimiento al mandante' : 'Comentario al mandante'),
    estado: pedido ? `Requerimiento, prioridad ${r.prioridad}` : 'Comentario',
    tono: pedido && r.prioridad === 'alta' ? 'malo' : 'aviso',
    seguimiento: `${r.descripcion}${r.plazo ? ` Plazo: ${fmtFecha(r.plazo)}.` : ''}`,
  }
}

const accionDeHallazgo = (i: EnexReporteItem): Accion => ({
  punto: i.item?.descripcion ?? '', estado: 'No conforme', tono: 'malo',
  seguimiento: [
    i.valor_medicion != null ? `Medición ${i.valor_medicion.toLocaleString('es-CL')} ${i.item?.unidad ?? ''}`.trim() + (i.dentro_tolerancia === false ? ', fuera de tolerancia.' : '.') : '',
    i.observacion?.trim() || 'Sin detalle registrado en terreno.',
  ].filter(Boolean).join(' '),
})

/** Estado de cada equipo al terminar (EQ.*): se guarda «Fuera de servicio · motivo». */
export const ESTADOS_EQUIPO = ['Operativo', 'Con observación', 'Fuera de servicio'] as const
export const esEstadoEquipo = (codigo: string | null | undefined): boolean => (codigo ?? '').startsWith('EQ.')

export function leerEstadoEquipo(texto: string): { estado: string; detalle: string } {
  const estado = ESTADOS_EQUIPO.find((e) => texto === e || texto.startsWith(`${e} · `))
  if (estado) return { estado, detalle: texto.slice(estado.length + 3) }
  // Escrito a mano, sin los botones: «operativo», «Fuera de servicio, sin energía».
  const aMano = /^(operativ[oa]|con observaci[oó]n|fuera de servicio)(?:[\s·.,:;-]+(.*))?$/i.exec(texto.trim())
  if (!aMano) return { estado: '', detalle: texto }
  const inicial = aMano[1][0].toLowerCase()
  return { estado: ESTADOS_EQUIPO.find((e) => e[0].toLowerCase() === inicial)!, detalle: aMano[2] ?? '' }
}
export const escribirEstadoEquipo = (estado: string, detalle: string): string =>
  [estado, detalle].filter(Boolean).join(' · ')

function accionDeEquipo(i: EnexReporteItem): Accion {
  const { estado, detalle } = leerEstadoEquipo((i.observacion ?? '').trim())
  const ok = estado === 'Operativo'
  return {
    punto: (i.item?.descripcion ?? '').split(':')[0], estado: estado || 'Observado', tono: ok ? 'ok' : 'aviso',
    seguimiento: detalle.trim() || (ok ? 'Sin acciones pendientes.' : 'Sin detalle registrado en terreno.'),
  }
}

export function resumenMantencion({ reporte, items, reqs = [], seguridad = null }: Datos) {
  const actividades = items.filter(esActividad)
  const trabajadas = actividades.filter(intervenida)
  const noConformes = trabajadas.filter(esMalo)
  const conformes = trabajadas.filter(esConforme)
  // Una N/A con fotos se muestra igual: el mandante tiene que poder ver esa evidencia.
  const conFotos = actividades.filter(tieneFotos)
  const sinUnaFoto = trabajadas.filter((i) => !i.fotos_antes?.length || !i.fotos_despues?.length).length
  const obsGeneral = observacionUtil(reporte.observacion)

  // [03-12-2026] El bloque «Registro fotográfico» (FOT.*) guarda sus fotos en
  // fotos_antes/fotos_despues: si no van aquí, el informe las bota.
  const registro: Foto[] = [
    ...items.filter((i) => (i.item?.codigo ?? '').startsWith('FOT.')).flatMap((i) =>
      [...(i.fotos_antes ?? []), ...(i.fotos_despues ?? [])].map((url) => ({ url, titulo: observacionUtil(i.observacion) }))),
    ...items.filter((i) => i.foto_url && !tieneFotos(i)).map((i) => ({ url: i.foto_url!, titulo: i.item?.descripcion ?? '' })),
    ...(reporte.evidencia_urls ?? []).map((url) => ({ url, titulo: '' })),
  ]
  const fotosSeguridad: Foto[] = seguridad?.fotos ?? []

  const equipos = items.filter((i) => esEstadoEquipo(i.item?.codigo) && i.observacion?.trim()).map(accionDeEquipo)
  const acciones: Accion[] = [
    ...equipos,
    ...noConformes.map(accionDeHallazgo),
    ...(obsGeneral ? [{ punto: 'Observación general', estado: 'Observado', tono: 'aviso' as const, seguimiento: obsGeneral }] : []),
    ...reqs.map(accionDeRequerimiento),
  ]
  return {
    inst: reporte.programacion?.instalacion, actividades, trabajadas, conformes, noConformes, conFotos, sinUnaFoto, registro, fotosSeguridad, acciones,
    totalFotos: conFotos.reduce((s, i) => s + nFotos(i), 0) + registro.length + fotosSeguridad.length,
    dictamen: dictamenDe(conformes.length, noConformes.length, acciones.some((a) => a.tono !== 'ok')),
    pedidos: reqs.filter((r) => r.tipo === 'requerimiento').length,
  }
}

const esConforme = (i: EnexReporteItem) =>
  !esMalo(i) && (i.resultado === 'ok' || i.resultado === 'si' || i.dentro_tolerancia === true)

/**
 * Control de energías con lo que está respaldado: «energía cero» solo se afirma
 * de los bloqueos que tienen su foto, y el retiro se compara con los bloqueos.
 */
export function textoEnergias(s: EnexReporteSeguridad): string {
  if (s.solo_visita) return 'Solo visita de verificación: no se intervino nada (sin bloqueos ni controles críticos)'
  if (s.bloqueos === 0) return `Sin bloqueo: ${s.sin_bloqueo_motivo ?? 'sin motivo registrado'}`
  const cero = s.energia_cero ?? 0
  return [
    `${s.bloqueos} bloqueo${s.bloqueos > 1 ? 's' : ''}`,
    cero === 0 ? '' : cero >= s.bloqueos ? 'energía cero verificada' : `energía cero verificada en ${cero} de ${s.bloqueos}`,
    s.retiros >= s.bloqueos ? 'retiro registrado al terminar' : s.retiros > 0 ? `retiro registrado en ${s.retiros} de ${s.bloqueos}` : 'retiro sin registro',
  ].filter(Boolean).join(' · ')
}

const MAX_PUNTOS_PARRAFO = 4

/** Párrafo de entrada: qué se hizo, dónde y cómo quedó, con datos registrados. */
export function parrafoResumen(d: Datos): string {
  const { inst, trabajadas } = resumenMantencion(d)
  const bloqueos = d.seguridad?.bloqueos ?? 0
  const ceroEnTodos = bloqueos > 0 && (d.seguridad?.energia_cero ?? 0) >= bloqueos
  const puntos = trabajadas.map((i) => (i.item?.descripcion ?? '').replace(/^./, (c) => c.toLowerCase()))
  return [
    `Pillado realizó el servicio en ${inst?.nombre ?? 'la instalación'}${inst?.faena?.nombre ? `, faena ${inst.faena.nombre}` : ''}, el ${fechaLarga(d.reporte.fecha_ejecucion)}.`,
    puntos.length > 0 && puntos.length <= MAX_PUNTOS_PARRAFO ? `El trabajo comprendió: ${puntos.join('; ')}.` : '',
    bloqueos > 0 ? `Antes de intervenir se ${bloqueos === 1 ? 'bloqueó 1 punto' : `bloquearon ${bloqueos} puntos`} de energía${ceroEnTodos ? ' y se verificó energía cero' : ''}.` : '',
  ].filter(Boolean).join(' ')
}

// ── Calibración ──────────────────────────────────────────────────────────────
/** Error máximo permitido (%), NCh1436. */
export const EMP = 0.5

export type Corrida = { n: number; med: number; pat: number; pct: number; difMl: number; cumple: boolean }

export function corridasDe(items: EnexReporteItem[]): Corrida[] {
  return [1, 2, 3, 4, 5, 6].flatMap((n) => {
    const med = num(items, `C${n}.MED`), pat = num(items, `C${n}.PAT`)
    if (med == null || !pat) return []
    // Redondeado a 4 decimales: 0,5 % exacto no puede salir «no cumple» por coma flotante.
    const pct = Number((((med - pat) / pat) * 100).toFixed(4))
    return [{ n, med, pat, pct, difMl: Math.round((med - pat) * 1000), cumple: Math.abs(pct) <= EMP }]
  })
}

/** Promediar 10 L con 20 L no dice nada: solo corridas del mismo volumen (±5 %). */
export const promediables = (cs: Corrida[]): boolean =>
  cs.length > 1 && cs.every((c) => Math.abs(c.pat - cs[0].pat) <= cs[0].pat * 0.05)

export const litros = (v: number, dec = 1): string => v.toLocaleString('es-CL', { maximumFractionDigits: dec })
export const porciento = (v: number): string =>
  `${v > 0 ? '+' : ''}${v.toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`
