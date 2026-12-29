import type { Worksheet } from 'exceljs'
import type { PlanCompras } from '@/lib/compras-preventivas'
import { textoSoftland, type DescripcionesSoftland } from '@/lib/descripciones-softland'
import type { FiltroZona } from '@/lib/flota-zona'
import { diasEntre, type Proyeccion } from '@/lib/proyeccion-preventiva'
import { descargarExcel } from './descargar-excel'

// Excel para comprar: la lista completa, lo que falta confirmar y el
// calendario de mantenciones. Filtrable por proveedor y por fecha límite.

const FORMATO_PESOS = '"$"#,##0'
const FORMATO_FECHA = 'dd-mm-yyyy'
const alDia = (iso: string | null | undefined) => (iso ? new Date(iso.slice(0, 10) + 'T12:00:00Z') : null)

function encabezar(ws: Worksheet) {
  ws.getRow(1).font = { bold: true }
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } }
}

export async function exportarCompras({ plan, proyecciones, hoy, horizonte, precios, zona, descripciones }: {
  plan: PlanCompras; zona: FiltroZona; proyecciones: Proyeccion[]; hoy: string; horizonte: number; precios: boolean
  descripciones: DescripcionesSoftland | null
}) {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const patentes = (usos: { patente: string }[]) => Array.from(new Set(usos.map((u) => u.patente))).join(', ')

  const ws = wb.addWorksheet('Comprar')
  ws.columns = [
    { header: 'Pedir antes de', key: 'f', width: 14, style: { numFmt: FORMATO_FECHA } },
    { header: 'Repuesto', key: 'd', width: 48 }, { header: 'N° parte', key: 'np', width: 18 },
    { header: 'Código Softland', key: 'c', width: 16 },
    { header: 'Descripción en Softland', key: 'ds', width: 60, style: { alignment: { wrapText: true, vertical: 'top' } } }, { header: 'Se necesita', key: 'n', width: 12 },
    { header: 'En bodega', key: 's', width: 11 }, { header: 'Unidad', key: 'u', width: 8 },
    { header: 'Comprar', key: 'q', width: 10 }, { header: 'Contenido envase', key: 'e', width: 11 },
    { header: 'Para', key: 'p', width: 44 }, { header: 'Nota', key: 'nt', width: 40 },
    ...(precios ? [
      { header: 'Último proveedor', key: 'pr', width: 34 },
      { header: 'Precio neto', key: 'v', width: 12, style: { numFmt: FORMATO_PESOS } },
      { header: 'Fecha precio', key: 'fp', width: 12, style: { numFmt: FORMATO_FECHA } },
      { header: 'Total neto', key: 't', width: 13, style: { numFmt: FORMATO_PESOS } },
    ] : []),
  ]
  for (const l of plan.lineas.filter((x) => x.comprar > 0)) {
    ws.addRow({
      f: alDia(l.pedirAntes), d: l.rep.descripcion, np: l.rep.n_parte, c: l.rep.cod_softland, ds: textoSoftland(l.rep, descripciones), n: l.necesita,
      s: l.rep.producto_id ? l.stock - l.paraOtros : 'sin ficha', u: l.rep.unidad, q: l.comprar, e: Number(l.rep.contenido_envase),
      p: patentes(l.usos), nt: l.rep.nota, pr: l.ultimaCompra?.proveedor, v: l.ultimaCompra?.precio,
      fp: alDia(l.ultimaCompra?.fecha), t: l.costo,
    })
  }
  encabezar(ws)

  const wc = wb.addWorksheet('Confirmar antes')
  wc.columns = [
    { header: 'Repuesto', key: 'd', width: 48 }, { header: 'N° parte', key: 'np', width: 18 },
    { header: 'Código Softland', key: 'c', width: 16 }, { header: 'Descripción en Softland', key: 'ds', width: 60, style: { alignment: { wrapText: true, vertical: 'top' } } },
    { header: 'Qué falta confirmar', key: 'm', width: 46 }, { header: 'Equipos', key: 'p', width: 44 },
  ]
  plan.porConfirmar.forEach((x) => wc.addRow({ d: x.rep.descripcion, np: x.rep.n_parte, c: x.rep.cod_softland, ds: textoSoftland(x.rep, descripciones), m: x.motivo, p: patentes(x.usos) }))
  encabezar(wc)

  const wm = wb.addWorksheet('Mantenciones')
  wm.columns = [
    { header: 'Fecha', key: 'f', width: 12, style: { numFmt: FORMATO_FECHA } }, { header: 'Zona', key: 'z', width: 11 },
    { header: 'Equipo', key: 'p', width: 11 }, { header: 'Modelo', key: 'm', width: 28 }, { header: 'Dónde está', key: 'fa', width: 34 },
    { header: 'Horómetro', key: 'h', width: 11 }, { header: 'Qué se hace', key: 'o', width: 90 },
  ]
  proyecciones
    .flatMap((p) => p.visitas.filter((v) => diasEntre(hoy, v.fecha) <= horizonte).map((v) => ({ p, v })))
    .sort((a, b) => a.v.fecha.localeCompare(b.v.fecha))
    .forEach(({ p, v }) => wm.addRow({
      f: alDia(v.fecha), z: p.equipo.zona, p: p.equipo.patente ?? p.equipo.codigo, m: p.equipo.modelo, fa: p.equipo.faena,
      h: v.horas == null ? null : Math.round(v.horas), o: v.operaciones.map((o) => o.op.operacion).join(' · '),
    }))
  encabezar(wm)

  await descargarExcel(wb, `compras-preventivo-${zona === 'todas' ? '' : `${zona.toLowerCase()}-`}${hoy}-${horizonte}-dias.xlsx`)
}
