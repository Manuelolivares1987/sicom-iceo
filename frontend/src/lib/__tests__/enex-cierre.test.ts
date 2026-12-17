import { describe, expect, test } from 'vitest'
import { faltantesCierre, type ActividadCierre, type DatosCierre } from '@/lib/enex-cierre'

const act = (p: Partial<ActividadCierre> = {}): ActividadCierre => ({
  id: 'a1', descripcion: 'Limpieza de filtros', faltaAntes: false, faltaDespues: false, faltaDato: false, faltaDetalle: false, ...p,
})
const listo: DatosCierre = {
  faltaPatente: false, faltaHojaPapel: false, actividadesTrabajadas: 1, actividades: [act()], faltaRetiro: false, faltaFirma: false,
}

describe('faltantesCierre', () => {
  test('servicio completo: no falta nada', () => {
    expect(faltantesCierre(listo)).toEqual([])
  })

  // EDS Encuentro 17-12-2026: solo el encabezado lleno y sin firma guardada.
  test('solo encabezado y sin firma: dice las dos cosas de una vez', () => {
    const r = faltantesCierre({ ...listo, actividadesTrabajadas: 0, actividades: [], faltaFirma: true })
    expect(r.map((x) => x.codigo)).toEqual(['sin_actividad', 'firma_mandante'])
    expect(r[1].texto).toContain('Guardar firma')
  })

  test('nombra la foto exacta y lleva a su actividad', () => {
    const r = faltantesCierre({ ...listo, actividades: [act({ faltaDespues: true }), act({ id: 'a2', faltaAntes: true, faltaDespues: true })] })
    expect(r[0]).toEqual({ codigo: 'fotos', itemId: 'a1', texto: '«Limpieza de filtros»: falta la foto del después' })
    expect(r[1].texto).toBe('«Limpieza de filtros»: faltan las fotos del antes y del después')
    expect(r[1].itemId).toBe('a2')
  })

  test('un NO OK sin detalle pide describir, no marcar', () => {
    const r = faltantesCierre({ ...listo, actividades: [act({ faltaDato: true, faltaDetalle: true })] })
    expect(r.map((x) => x.codigo)).toEqual(['detalle_no_ok'])
  })

  test('calibración en papel sin hoja: pide la hoja y no habla de la pauta', () => {
    const r = faltantesCierre({ ...listo, faltaHojaPapel: true, actividadesTrabajadas: 0, actividades: [] })
    expect(r.map((x) => x.codigo)).toEqual(['hoja_papel'])
  })

  test('van en el orden de la pantalla, la firma al final', () => {
    const r = faltantesCierre({ ...listo, faltaPatente: true, actividades: [act({ faltaDato: true })], faltaRetiro: true, faltaFirma: true })
    expect(r.map((x) => x.codigo)).toEqual(['patente', 'dato', 'retiro_bloqueos', 'firma_mandante'])
  })
})
