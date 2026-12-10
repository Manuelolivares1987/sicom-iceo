// El informe ENEX es el documento con el que el mandante da el trabajo por
// hecho: si react-pdf revienta al armarlo, el técnico se entera en terreno.
// Aquí se renderiza de verdad a PDF con datos como los que deja la app.
import { describe, it, expect, vi } from 'vitest'
import { renderToBuffer } from '@react-pdf/renderer'
import type { EnexReporte, EnexReporteItem } from '@/lib/services/enex'
import { OtMantenimiento, CertificadoCalibracion, sinMandante } from '@/components/enex/pdf-informe-enex'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

// PNG 1x1 transparente: basta para que react-pdf resuelva la imagen.
const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function item(p: Partial<EnexReporteItem> & { codigo: string; descripcion: string }): EnexReporteItem {
  return {
    id: p.codigo, resultado: p.resultado ?? null, valor_medicion: p.valor_medicion ?? null,
    dentro_tolerancia: p.dentro_tolerancia ?? null, foto_url: p.foto_url ?? null,
    fotos_antes: p.fotos_antes ?? null, fotos_despues: p.fotos_despues ?? null,
    observacion: p.observacion ?? null,
    item: {
      id: p.codigo, bloque: (p.item?.bloque ?? '2. Sala de microfiltrado'),
      bloque_orden: 2, orden: 1, codigo: p.codigo, descripcion: p.descripcion,
      tipo_campo: p.item?.tipo_campo ?? 'ok_nook', unidad: null, valor_referencia: null,
      tolerancia_min: null, tolerancia_max: null, periodicidad: 'trimestral',
      critico: false, requiere_foto: true,
    },
  }
}

const reporte: EnexReporte = {
  id: 'e1', estado: 'cumplida', fecha_ejecucion: '2026-08-05', ot_numero: null,
  ejecutor: 'Supervisor Combustible ENEX', observacion: null, evidencia_urls: null,
  firma_tecnico_url: PX, tecnico_nombre: 'Arnold Osandón',
  firma_mandante_url: PX, firmante_mandante_nombre: 'Oscar Campos',
  firmante_mandante_at: '2026-08-05T21:30:00Z',
  inicio_at: '2026-08-05T18:31:30Z', fin_at: '2026-08-05T21:30:24Z', duracion_segundos: 10734,
  pauta_id: 'p1',
  programacion: {
    tipo_servicio: 'mantencion', fecha_programada: '2026-08-05', periodo_anio: 2026, periodo_mes: 8,
    instalacion: {
      nombre: 'Truck Shop Lomas 2 - Rack 1', codigo: null, tipo: 'truck_shop',
      linea: 'lubricante', patente: null, faena: { nombre: 'Lomas Bayas', codigo: 'LB' },
    },
  },
  pauta: { codigo: 'PM-TS', nombre: 'Mantenimiento truck shop', tipo_servicio: 'mantencion', version: 1 },
}

const items: EnexReporteItem[] = [
  item({ codigo: 'DS.MOTIVO', descripcion: 'Motivo del llamado', observacion: 'Mantenimiento sala de microfiltrado', item: { bloque: '0. Datos del servicio', tipo_campo: 'texto' } as EnexReporteItem['item'] }),
  item({ codigo: '2.4', descripcion: 'Inspección de manómetros de presión', resultado: 'ok', fotos_antes: [PX, PX, PX], fotos_despues: [PX, PX] }),
  item({ codigo: '2.5', descripcion: 'Inspección sensores de temperatura', resultado: 'no_ok', observacion: 'Sensor 2 fuera de rango', fotos_antes: [PX], fotos_despues: [] }),
  item({ codigo: '2.6', descripcion: 'Inspección de calefactores', resultado: 'na' }),
]

describe('informe ENEX', () => {
  it('arma la OT de mantención con el anexo de antes y después', async () => {
    const buf = await renderToBuffer(<OtMantenimiento reporte={reporte} items={items} logoUrl={PX} />)
    expect(buf.length).toBeGreaterThan(1000)
  }, 30_000)

  it('arma la OT aunque la visita no traiga ninguna foto', async () => {
    const secos = items.map((i) => ({ ...i, fotos_antes: null, fotos_despues: null }))
    const buf = await renderToBuffer(<OtMantenimiento reporte={reporte} items={secos} logoUrl={PX} />)
    expect(buf.length).toBeGreaterThan(1000)
  }, 30_000)

  // [03-12-2026] Las fotos del bloque «Registro fotográfico» (FOT.*) se perdían:
  // Roberto sacó 20 y el PDF mostró 3. Ahora van al anexo, numeradas F1..Fn.
  it('incluye las fotos del registro fotográfico y la sección de seguridad', async () => {
    const conRegistro = [...items, item({
      codigo: 'FOT.1', descripcion: 'Foto de trabajos 1', resultado: 'ok',
      fotos_antes: Array(16).fill(PX), fotos_despues: [PX],
      item: { bloque: '9. Registro fotográfico' } as EnexReporteItem['item'],
    })]
    const seguridad = {
      estado: 'aprobado', tarea: 'Inspección', cuadrilla: [{ nombre: 'Persona Uno' }], art: 'Ingreso al área',
      bloqueos: 0, retiros: 0, sin_bloqueo_motivo: 'Sin energías', controles: 5,
      solicitado_at: '2026-12-03T13:23:30Z', decidido_at: '2026-12-03T13:31:08Z', aprobador: 'Aprobadora',
    }
    const buf = await renderToBuffer(
      <OtMantenimiento reporte={{ ...reporte, observacion: 'Fuga en ducto 15W40', tecnico_nombre: 'Supervisor Terreno Calama ENEX' }}
        items={conRegistro} logoUrl={PX} seguridad={seguridad} />)
    const texto = buf.toString('latin1')
    expect(buf.length).toBeGreaterThan(1000)
    // El anexo (página propia) existe aunque el único respaldo sea el registro general.
    expect((texto.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThanOrEqual(2)
  }, 30_000)

  // [03-12-2026] Bajo la firma de Pillado no va el nombre del mandante.
  it('saca ENEX / ESM del nombre bajo la firma de Pillado', () => {
    expect(sinMandante('Supervisor Terreno Calama ENEX')).toBe('Supervisor Terreno Calama')
    expect(sinMandante('Técnico ESM / ENEX')).toBe('Técnico')
    expect(sinMandante('Roberto Cáceres García')).toBe('Roberto Cáceres García')
    expect(sinMandante('Enexa Pérez')).toBe('Enexa Pérez')
  })

  it('arma el certificado de calibración', async () => {
    const cal = { ...reporte, programacion: { ...reporte.programacion!, tipo_servicio: 'calibracion' } }
    const buf = await renderToBuffer(
      <CertificadoCalibracion reporte={cal as EnexReporte} items={items} logoUrl={PX} />)
    expect(buf.length).toBeGreaterThan(1000)
  }, 30_000)

  // [MIG776] El mandante exige la calibración en papel: el certificado lleva las
  // fotos de las hojas en vez de las tablas digitales vacías.
  it('arma el certificado de calibración con las hojas en papel', async () => {
    const cal = { ...reporte, programacion: { ...reporte.programacion!, tipo_servicio: 'calibracion' } } as EnexReporte
    const papel = [item({
      codigo: 'REG.PAPEL', descripcion: 'Foto de la hoja de calibración en papel', resultado: 'ok',
      fotos_despues: [PX, PX],
      item: { bloque: '5. Registro de calibración en papel' } as EnexReporteItem['item'],
    })]
    const buf = await renderToBuffer(<CertificadoCalibracion reporte={cal} items={papel} logoUrl={PX} />)
    const sinPapel = await renderToBuffer(<CertificadoCalibracion reporte={cal} items={[]} logoUrl={PX} />)
    expect(buf.length).toBeGreaterThan(1000)
    // Dos hojas = dos páginas más que el certificado digital vacío.
    const paginas = (b: Buffer) => (b.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length
    expect(paginas(buf)).toBeGreaterThan(paginas(sinPapel))
  }, 30_000)
})
