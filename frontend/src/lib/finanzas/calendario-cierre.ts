// ============================================================================
// Calendario del cierre en Chile (recordatorio, no reemplaza al contador)
// ----------------------------------------------------------------------------
// Para el mes P, en el mes siguiente:
//   · Libro cerrado: día hábil 5 (meta realista de cierre, investigación 05-12).
//   · Libro de Remuneraciones Electrónico (DT): hasta el día 15.
//   · F29 (SII): día 20 para quien factura electrónicamente y declara por
//     internet; si cae en sábado, domingo o feriado, pasa al día hábil siguiente.
// Feriados: lista fija 2026-2027 (los que se mueven ya van en su fecha) y, para
// otros años, solo los de fecha fija. Por eso la pantalla dice «aprox.».
// ============================================================================

const FERIADOS_MOVILES: Record<number, string[]> = {
  2026: ['04-03', '04-04', '06-21', '06-29', '10-12', '10-31'],
  2027: ['03-26', '03-27', '06-21', '06-28', '10-11', '10-31'],
}
const FERIADOS_FIJOS = ['01-01', '05-01', '05-21', '07-16', '08-15', '09-18', '09-19', '11-01', '12-08', '12-25']

const iso = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
const fecha = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00Z`)

export function esFeriado(s: string): boolean {
  const md = s.slice(5, 10)
  return FERIADOS_FIJOS.includes(md) || (FERIADOS_MOVILES[Number(s.slice(0, 4))] ?? []).includes(md)
}

export function esDiaHabil(s: string): boolean {
  const dow = fecha(s).getUTCDay()
  return dow !== 0 && dow !== 6 && !esFeriado(s)
}

/** El mismo día si es hábil; si no, el hábil siguiente. */
export function habilDesde(s: string): string {
  const d = fecha(s)
  while (!esDiaHabil(iso(d))) d.setUTCDate(d.getUTCDate() + 1)
  return iso(d)
}

/** n-ésimo día hábil del mes que empieza en `inicioMes` (YYYY-MM-01). */
export function diaHabilN(inicioMes: string, n: number): string {
  const d = fecha(inicioMes)
  let k = 0
  for (;;) {
    if (esDiaHabil(iso(d)) && ++k === n) return iso(d)
    d.setUTCDate(d.getUTCDate() + 1)
  }
}

export function mesSiguiente(periodo: string): string {
  const d = fecha(periodo)
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1)
  return iso(d)
}

export type Hito = {
  clave: 'libro' | 'lre' | 'f29'
  titulo: string
  detalle: string
  fecha: string
  /** Días desde hoy (negativo = ya pasó). */
  dias: number
  estado: 'vencido' | 'pronto' | 'futuro'
}

export function hitosCierre(periodo: string, hoy: string): Hito[] {
  const sig = mesSiguiente(periodo)
  const base = [
    { clave: 'libro' as const, titulo: 'Libro del mes cerrado', fecha: diaHabilN(sig, 5),
      detalle: 'Día hábil 5: conciliaciones firmadas y resultado revisado.' },
    { clave: 'lre' as const, titulo: 'Libro de Remuneraciones (DT)', fecha: `${sig.slice(0, 8)}15`,
      detalle: 'Hasta el día 15 en el portal de la Dirección del Trabajo.' },
    { clave: 'f29' as const, titulo: 'F29 (IVA y PPM)', fecha: habilDesde(`${sig.slice(0, 8)}20`),
      detalle: 'Día 20 para facturador electrónico que declara y paga por internet.' },
  ]
  const h = fecha(hoy).getTime()
  return base.map((b) => {
    const dias = Math.round((fecha(b.fecha).getTime() - h) / 86_400_000)
    return { ...b, dias, estado: dias < 0 ? 'vencido' : dias <= 3 ? 'pronto' : 'futuro' }
  })
}
