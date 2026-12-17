import type { Workbook } from 'exceljs'

export async function descargarExcel(wb: Workbook, nombre: string) {
  const url = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a')
  a.href = url; a.download = nombre; a.click()
  URL.revokeObjectURL(url)
}
