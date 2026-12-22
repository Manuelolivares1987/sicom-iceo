import { describe, expect, test, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { avanceDesdePapeles, conPapelesActuales, esPdf, papelDelPunto, type PapelSicom } from '../calidad-documentos'
import type { InformeSalida } from '../services/informe-salida'

const papel = (p: Partial<PapelSicom> = {}): PapelSicom => ({
  id: 'c1', tipo: 'soap', tipo_otro: null, numero_certificado: null, entidad_certificadora: null,
  fecha_vencimiento: '2027-09-30', estado_real: 'vigente', archivo_url: 'https://s/soap.pdf', bloqueante: true, ...p,
})
const punto = (p = {}) => ({
  id: 'i1', categoria: 'documentacion', descripcion: 'SOAP vigente', resultado: 'pendiente' as 'ok' | 'no_ok' | 'na' | 'pendiente',
  observacion: null as string | null, foto_url: null as string | null, referencia_cert_id: null as string | null, ...p,
})

describe('papelDelPunto', () => {
  test.each([
    ['Permiso de Circulacion vigente', 'permiso_circulacion'],
    ['Revision Tecnica vigente', 'revision_tecnica'],
    ['Emision de gases contaminantes (vigente)', 'analisis_gases'],
    ['Padron del vehiculo', 'padron'],
    ['Certificado de laminas de vidrios', 'laminas_seguridad'],
    ['Certificado de cabina', 'cert_cabina'],
    ['Certificado de mantencion al dia', 'mantencion'],
  ])('%s usa %s', (descripcion, tipo) => {
    expect(papelDelPunto(punto({ descripcion }), [papel({ tipo })])?.tipo).toBe(tipo)
  })

  test('sin papel equivalente no inventa uno', () => {
    const papeles = [papel({ tipo: 'tacografo' }), papel({ tipo: 'mant_hidraulico' })]
    expect(papelDelPunto(punto({ descripcion: 'Tarjeta GPS / Tacografo operativa' }), papeles)).toBeNull()
    expect(papelDelPunto(punto({ descripcion: 'Certificado de fabricacion del sistema hidraulico' }), papeles)).toBeNull()
  })

  test('un punto técnico nunca toma un papel', () => {
    expect(papelDelPunto(punto({ categoria: 'tecnica' }), [papel()])).toBeNull()
  })
})

describe('avanceDesdePapeles', () => {
  test('papel al día: OK con el archivo como respaldo', () => {
    for (const estado_real of ['vigente', 'por_vencer', 'no_aplica'] as const) {
      expect(avanceDesdePapeles([punto()], [papel({ estado_real })]))
        .toEqual([{ id: 'i1', resultado: 'ok', foto_url: 'https://s/soap.pdf' }])
    }
  })

  test('papel vencido: NO OK', () => {
    expect(avanceDesdePapeles([punto()], [papel({ estado_real: 'vencido' })])[0].resultado).toBe('no_ok')
  })

  test('corrige lo que llenó el sistema si el papel se renovó después (RSCY-85)', () => {
    const it = punto({ resultado: 'no_ok', referencia_cert_id: 'viejo' })
    expect(avanceDesdePapeles([it], [papel()])[0].resultado).toBe('ok')
  })

  test('sin archivo o sin fecha leída, decide el auditor', () => {
    expect(avanceDesdePapeles([punto()], [papel({ archivo_url: null })])).toEqual([])
    expect(avanceDesdePapeles([punto()], [papel({ estado_real: 'sin_fecha' })])).toEqual([])
  })

  test('no pisa lo que hizo el auditor', () => {
    const suyos = [
      punto({ foto_url: 'https://s/foto.jpg', resultado: 'ok' }),
      punto({ observacion: 'ilegible', resultado: 'no_ok', referencia_cert_id: 'c1' }),
      punto({ resultado: 'na' }),
      punto({ resultado: 'no_ok' }),
    ]
    expect(avanceDesdePapeles(suyos, [papel()])).toEqual([])
  })
})

test('el informe muestra el papel que rige y no imprime fechas ficticias', () => {
  const inf = { folio: 'F', documentos: [{ tipo: 'soap', estado: 'vencido' }] } as unknown as InformeSalida
  const r = conPapelesActuales(inf, [
    papel(), papel({ tipo: 'padron', estado_real: 'no_aplica', fecha_vencimiento: '2099-12-31' }),
  ])
  expect(r.documentos.map((d) => [d.tipo, d.estado, d.vence]))
    .toEqual([['soap', 'vigente', '2027-09-30'], ['padron', 'no_aplica', null]])
  expect(inf.documentos).toHaveLength(1)
})

test('esPdf distingue el archivo de una imagen', () => {
  expect(esPdf('https://s/a.PDF?x=1')).toBe(true)
  expect(esPdf('https://s/a.jpg')).toBe(false)
})
