// El informe que acompaña al equipo: marca Pillado y sin el plazo de la
// conformidad en la declaración (Manuel, 23-12-2026).
import { test, expect, sinPantallaDeError } from './fixtures'

const ID = 'a0000000-0000-4000-8000-000000000791'
const CAPT = process.env.E2E_CAPTURAS
const punto = (n: number, extra = {}) => ({
  descripcion: `Punto ${n} del estándar`, resultado: 'ok', observacion: null, foto_url: null, critico: n === 1, aplica_tipo: true, ...extra,
})

for (const version of ['interna', 'cliente']) {
  test(`informe de salida (${version}): marca Pillado y declaración sin plazo`, async ({ page, conSesion, fake, erroresJs }) => {
    fake.comoPerfil({ rol: 'auditor_calidad', nombre_completo: 'Auditor Calidad' }, null)
    fake.rpcs.fn_informe_salida_arriendo = () => ({
      auditoria_id: ID, folio: 'INF-SAL-202612-0001', resultado: 'aprobado_con_observaciones', fecha: '2026-12-23',
      vigente_hasta: '2026-12-26', dias_vigencia: 3, observaciones: 'Observación interna', motivo_rechazo: null, puntaje: 98,
      calidad_tecnica_ok: true, documentacion_ok: true, auditor: { nombre: 'Auditor Calidad', firma_url: null },
      equipo: {
        id: 'c1', patente: 'AAAA-11', codigo: 'AAAA-11', nombre: 'Camión pluma', tipo: null, tipo_equipamiento: null, marca: 'Volvo',
        modelo: 'FMX', anio: 2021, kilometraje: 139433, horas_uso: 7895, cliente: 'Cliente', contrato: null, faena: 'Faena',
      },
      resumen: { total: 9, ok: 7, no_ok: 1, na: 1 },
      bloques: [
        { bloque: 'b01_cabina', orden: '1', categoria: 'tecnica', items: [punto(1), punto(2), punto(3), punto(4, { resultado: 'no_ok', observacion: 'Detalle' })] },
        { bloque: 'b02_motor', orden: '2', categoria: 'tecnica', items: [punto(5), punto(6), punto(7, { resultado: 'na' }), punto(8), punto(9)] },
      ],
      hallazgos: [{ descripcion: 'Punto 4 del estándar', observacion: 'Detalle', foto_url: null, critico: false, bloque: 'b01_cabina' }],
      pendientes: [], documentos: [{ tipo: 'permiso_circulacion', numero: '1', entidad: null, vence: '2027-03-31', estado: 'vigente', bloqueante: true }],
    })
    await conSesion()
    await page.goto(`/informe-salida/${ID}/${version === 'cliente' ? '?version=cliente' : ''}`)
    const logo = page.getByRole('img', { name: 'Pillado Empresas' })
    await expect(logo).toBeVisible({ timeout: 30_000 })
    expect(await logo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    await expect(page.getByText(/apto para su salida a arriendo/)).toBeVisible()
    await expect(page.getByText(/conformidad rige|volver a auditarse|Vigencia|26\/12\/2026/)).toHaveCount(0)
    if (CAPT) await page.pdf({ path: `${CAPT}/informe-${version}.pdf`, preferCSSPageSize: true, printBackground: true })
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })
}
