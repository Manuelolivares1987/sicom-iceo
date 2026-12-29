import type { Workbook } from 'exceljs'
import { cadencia } from '@/lib/services/programa-servicio'
import type { Proyeccion, Visita } from '@/lib/proyeccion-preventiva'
import { estadoRepuesto, fecha, n0, notasRepuesto, textoUltimaVez } from './comun'
import { textoSoftland, type DescripcionesSoftland } from '@/lib/descripciones-softland'
import { descargarExcel } from './descargar-excel'

// La pauta de un equipo en Excel, para editarla: una fila por repuesto, sin
// celdas combinadas ni bloqueadas, así se agregan, borran o mueven filas.

const COLUMNAS: [titulo: string, ancho: number][] = [
  ['Trabajo', 48], ['Cada', 16], ['Última vez', 34], ['Repuesto', 42], ['N° parte', 18], ['Código Softland', 16],
  ['Descripción en Softland', 46],  ['Cantidad', 10], ['Unidad', 9], ['Estado del repuesto', 38], ['Hecho', 9], ['Observaciones', 36],
]
const COL_HECHO = 11
const FILAS_EXTRA = 15
const BORDE = { style: 'thin', color: { argb: 'FFD1D5DB' } } as const
const GRIS = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } } as const

/** Sin `visita`, el programa completo del equipo (p. ej. uno detenido). */
export async function libroPauta(p: Proyeccion, visita?: Visita, descripciones: DescripcionesSoftland | null = null): Promise<Workbook> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Pauta', { pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } })
  COLUMNAS.forEach(([, ancho], i) => { ws.getColumn(i + 1).width = ancho })

  const { equipo } = p
  const vencida = visita?.n === 1 && p.situacion === 'vencida'
  ws.addRow([`${visita ? 'Pauta de mantención preventiva' : 'Programa completo de mantención'} · ${equipo.patente ?? equipo.codigo}`])
    .font = { bold: true, size: 14 }
  const ficha: [string, string | null][] = [
    ['Modelo', equipo.modelo],
    ['Dónde está', [equipo.zona, equipo.faena].filter(Boolean).join(' · ')],
    ['Horómetro actual', equipo.horometro == null ? null : `${n0(equipo.horometro)} h`],
    ['Última mantención', equipo.ultima_horas
      ? `${equipo.ultima_fecha ? `${fecha(equipo.ultima_fecha)}${p.fechaEstimada ? ' (fecha estimada)' : ''} · ` : ''}${n0(equipo.ultima_horas)} h` : 'Sin registro'],
    ...(visita ? [['Toca', `${fecha(visita.fecha)}${visita.horas == null ? '' : ` · a las ${n0(visita.horas)} h`}${vencida ? ` · vencida desde el ${fecha(p.vence)}` : ''}`] as [string, string]] : []),
    ['OT', visita?.n === 1 ? equipo.ot_abierta : null],
    ...p.avisos.map((a): [string, string] => ['Aviso', a]),
  ]
  ficha.filter(([, v]) => v).forEach(([k, v]) => { ws.addRow([k, v]).getCell(1).font = { bold: true } })
  ws.addRow([])

  const titulos = ws.addRow(COLUMNAS.map(([t]) => t))
  titulos.eachCell((c) => { c.font = { bold: true }; c.fill = GRIS; c.border = { top: BORDE, bottom: BORDE } })

  // En las visitas siguientes «última vez» viene proyectada: se escribe la real.
  const reales = new Map(p.operaciones.map((o) => [o.op.id, o.ultima]))
  for (const o of visita?.operaciones ?? p.operaciones) {
    const trabajo = [[o.op.operacion, o.op.nota].filter(Boolean).join('\n'), cadencia(o.op), textoUltimaVez(reales.get(o.op.id) ?? o.ultima).replace(/^Última vez: /, '')]
    const filas = o.repuestos.length
      ? o.repuestos.map((r) => [r.rep.descripcion, r.rep.n_parte, r.rep.cod_softland, textoSoftland(r.rep, descripciones), Number(r.rep.cantidad), r.rep.unidad, [estadoRepuesto(r)?.texto, ...notasRepuesto(r)].filter(Boolean).join(' · ') || null])
      : [['Sin repuestos en la lista']]
    filas.forEach((f, i) => {
      const fila = ws.addRow([...(i === 0 ? trabajo : [null, null, null]), ...f])
      if (i === 0) for (let c = 1; c <= COLUMNAS.length; c++) fila.getCell(c).border = { top: BORDE }
    })
  }

  for (let n = titulos.number + 1; n <= ws.rowCount; n++) ws.getRow(n).alignment = { vertical: 'top', wrapText: true }
  const ultima = ws.rowCount + FILAS_EXTRA
  for (let n = titulos.number + 1; n <= ultima; n++) {
    ws.getCell(n, COL_HECHO).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Sí,No"'] }
  }
  ws.views = [{ state: 'frozen', ySplit: titulos.number }]
  ws.pageSetup.printTitlesRow = `${titulos.number}:${titulos.number}`
  return wb
}

export async function exportarPauta(p: Proyeccion, visita: Visita | undefined, hoy: string, descripciones: DescripcionesSoftland | null) {
  const patente = (p.equipo.patente ?? p.equipo.codigo ?? 'equipo').replace(/[^\w-]/g, '-')
  await descargarExcel(await libroPauta(p, visita, descripciones), visita
    ? `pauta-${patente}-${visita.fecha}.xlsx` : `programa-${patente}-${hoy}.xlsx`)
}
