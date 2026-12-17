// Cálculos del portal ESM: filtros, conteos y fechas, sin pantalla ni red.
import type { CitaEsm, ServicioEsm } from '@/lib/services/portal-esm'

export type FiltroEsm = { faena: string; mes: string; tipo: string; estado: '' | 'firmado' | 'por_firmar'; texto: string }
export const FILTRO_VACIO: FiltroEsm = { faena: '', mes: '', tipo: '', estado: '', texto: '' }

const plano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
export const mesDe = (fecha: string) => fecha.slice(0, 7)

export function filtrarServicios(servicios: ServicioEsm[], f: FiltroEsm): ServicioEsm[] {
  const texto = plano(f.texto.trim())
  return servicios.filter((s) =>
    (!f.faena || s.faena === f.faena) &&
    (!f.mes || mesDe(s.fecha) === f.mes) &&
    (!f.tipo || s.tipo === f.tipo) &&
    (!f.estado || s.firmado === (f.estado === 'firmado')) &&
    (!texto || plano([s.numero, s.instalacion, s.patente, s.faena, s.tecnico, s.firmado_por].filter(Boolean).join(' ')).includes(texto)))
}

export type ConteoEsm = { clave: string; total: number; firmados: number; porFirmar: number }

export function contarPor(servicios: ServicioEsm[], clave: (s: ServicioEsm) => string): ConteoEsm[] {
  return Array.from(new Set(servicios.map(clave))).map((k) => {
    const filas = servicios.filter((s) => clave(s) === k)
    const firmados = filas.filter((s) => s.firmado).length
    return { clave: k, total: filas.length, firmados, porFirmar: filas.length - firmados }
  })
}

export function agendaPorDia(agenda: CitaEsm[]): { fecha: string; items: CitaEsm[] }[] {
  const dias = Array.from(new Set(agenda.map((a) => a.fecha))).sort()
  return dias.map((fecha) => ({ fecha, items: agenda.filter((a) => a.fecha === fecha) }))
}

const MES = new Intl.DateTimeFormat('es-CL', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const DIA = new Intl.DateTimeFormat('es-CL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** «2026-12» → «Diciembre de 2026». */
export const labelMes = (mes: string) => mayuscula(MES.format(new Date(`${mes}-01T12:00:00Z`)))
/** «2026-12-21» → «Lunes, 21 de diciembre». */
export const labelDia = (fecha: string) => mayuscula(DIA.format(new Date(`${fecha}T12:00:00Z`)))
