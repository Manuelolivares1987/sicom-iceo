// Excel del resultado del mes (MIG769): una hoja por equipo, una por cada
// agrupación y la cuadratura con Softland. Montos en pesos, sin fórmulas ocultas.

import ExcelJS from 'exceljs'
import { agrupar, cuadrar, type EquipoResultado, type TotalesResultado } from '@/lib/finanzas/resultado'

const PESOS = '#,##0;[Red]-#,##0'
const PCT = '0.0'

export async function excelResultado(periodo: string, equipos: EquipoResultado[], totales: TotalesResultado, congelado: boolean) {
  const wb = new ExcelJS.Workbook()
  const eq = wb.addWorksheet('Por equipo')
  eq.columns = [
    { header: 'Patente', key: 'patente', width: 11 }, { header: 'Código', key: 'codigo', width: 12 },
    { header: 'Tipo', key: 'tipo_equipo', width: 16 }, { header: 'Contrato', key: 'contrato', width: 18 },
    { header: 'Cliente', key: 'cliente', width: 30 }, { header: 'Faena', key: 'faena', width: 20 },
    { header: 'Ingreso facturado', key: 'ingreso_facturado', width: 15 }, { header: 'Ingreso estimado (EP)', key: 'ingreso_estimado', width: 15 },
    { header: 'Ingreso usado', key: 'ingreso', width: 14 }, { header: 'Mantención', key: 'costo_mantencion', width: 13 },
    { header: 'Combustible', key: 'costo_combustible', width: 13 }, { header: 'Costo directo', key: 'costo_total', width: 13 },
    { header: 'Margen', key: 'margen', width: 13 }, { header: 'Margen %', key: 'margen_pct', width: 9 },
    { header: 'Horas', key: 'horas', width: 8 }, { header: 'Costo/h', key: 'costo_hora', width: 10 },
    { header: 'Días cobrables', key: 'dias_cobrables', width: 9 }, { header: 'Días disponibles', key: 'dias_disponibles', width: 9 },
    { header: 'Utilización tiempo %', key: 'utilizacion_tiempo', width: 11 }, { header: 'Valor equipo', key: 'valor_equipo', width: 14 },
    { header: 'Utilización $ %', key: 'utilizacion_dinero', width: 11 }, { header: 'Payback (años)', key: 'payback_anios', width: 10 },
  ]
  for (const e of equipos) eq.addRow({ ...e, valor_equipo: e.valor_equipo ?? 'falta valor del equipo' })
  for (const k of ['ingreso_facturado', 'ingreso_estimado', 'ingreso', 'costo_mantencion', 'costo_combustible', 'costo_total', 'margen', 'costo_hora', 'valor_equipo']) {
    eq.getColumn(k).numFmt = PESOS
  }
  for (const k of ['margen_pct', 'utilizacion_tiempo', 'utilizacion_dinero']) eq.getColumn(k).numFmt = PCT

  for (const [nombre, d] of [['Por contrato', 'contrato'], ['Por cliente', 'cliente'], ['Por faena', 'faena']] as const) {
    const ws = wb.addWorksheet(nombre)
    ws.columns = [
      { header: nombre.replace('Por ', '').replace(/^./, (c) => c.toUpperCase()), key: 'nombre', width: 32 },
      { header: 'Equipos', key: 'equipos', width: 8 }, { header: 'Ingreso', key: 'ingreso', width: 15 },
      { header: 'Costo directo', key: 'costo_total', width: 15 }, { header: 'Margen', key: 'margen', width: 15 },
      { header: 'Margen %', key: 'margen_pct', width: 9 }, { header: 'Costo/h', key: 'costo_hora', width: 10 },
      { header: 'Utilización tiempo %', key: 'utilizacion_tiempo', width: 11 },
    ]
    for (const g of agrupar(equipos, d)) ws.addRow(g)
    for (const k of ['ingreso', 'costo_total', 'margen', 'costo_hora']) ws.getColumn(k).numFmt = PESOS
    for (const k of ['margen_pct', 'utilizacion_tiempo']) ws.getColumn(k).numFmt = PCT
  }

  const c = cuadrar(equipos, totales)
  const cu = wb.addWorksheet('Cuadratura Softland')
  cu.columns = [{ header: 'Concepto', key: 'k', width: 44 }, { header: 'Monto', key: 'v', width: 16 }]
  cu.addRows([
    { k: 'Ingresos de equipos (facturado Softland)', v: c.ingreso_equipos },
    { k: 'Ingresos sin equipo', v: c.ingreso_sin_equipo },
    { k: 'Total facturado Softland del mes', v: c.ingreso_total },
    { k: 'Costos de equipos (OC con CC del equipo)', v: c.costo_equipos },
    { k: 'Costos sin equipo (taller, oficina, otros CC)', v: c.costo_sin_equipo },
    { k: 'Total costos Softland del mes', v: c.costo_total },
    { k: 'Estimado por estado de pago (aún no facturado, fuera del total)', v: totales.ingresos.estimado_no_facturado },
    { k: `Cobertura: % del ingreso ligado a equipo`, v: c.cobertura_pct },
  ])
  cu.getColumn('v').numFmt = PESOS
  cu.getCell('B9').numFmt = PCT
  cu.addRow({})
  cu.addRow({ k: congelado ? 'Mes CERRADO: foto tomada al aprobar el cierre.' : 'Mes abierto: cifras en vivo, pueden cambiar.' })
  cu.addRow({ k: 'Softland es la contabilidad oficial; esto es control de gestión.' })

  for (const ws of wb.worksheets) {
    ws.getRow(1).font = { bold: true }
    ws.views = [{ state: 'frozen', ySplit: 1 }]
  }
  wb.creator = 'SICOM'
  wb.title = `Resultado ${periodo.slice(0, 7)}`
  return wb.xlsx.writeBuffer()
}
