// [MIG740] PDF del día: portada con el resumen + el informe de cada servicio de
// una faena en un día, en un solo archivo. Cada informe sigue existiendo
// suelto; este solo los junta para mandarlos de una vez.

import { PDFDocument } from 'pdf-lib'
import { Document, Page, Text, View, Image, StyleSheet, pdf } from '@react-pdf/renderer'
import { supabase } from '@/lib/supabase'
import type { EnexPanelRow } from '@/lib/services/enex'

const s = StyleSheet.create({
  page: { padding: 36, fontSize: 9, fontFamily: 'Helvetica', color: '#1f2937' },
  head: { flexDirection: 'row', alignItems: 'center', borderBottom: '1.5pt solid #1e3a8a', paddingBottom: 8 },
  logo: { width: 110, height: 34, objectFit: 'contain' },
  h1: { fontSize: 15, fontFamily: 'Helvetica-Bold', color: '#1e3a8a' },
  sub: { fontSize: 9, color: '#4b5563', marginTop: 2 },
  sec: { marginTop: 16, fontSize: 10, fontFamily: 'Helvetica-Bold', backgroundColor: '#e5e7eb', padding: 4 },
  row: { flexDirection: 'row', borderBottom: '0.5pt solid #d1d5db', paddingVertical: 4 },
  th: { fontFamily: 'Helvetica-Bold', color: '#374151' },
  nota: { marginTop: 14, fontSize: 8, color: '#4b5563', lineHeight: 1.4 },
  pie: { position: 'absolute', bottom: 20, left: 36, right: 36, fontSize: 7, color: '#9ca3af', textAlign: 'center' },
})

const fechaCL = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-'); return `${d}-${m}-${y}` }

function estadoFirmas(r: EnexPanelRow): string {
  if (r.cumplida && r.firma_tecnico_lista) return 'Recibido por ESM · técnico firmó'
  if (r.cumplida) return 'Recibido por ESM · falta técnico'
  return r.firma_tecnico_lista ? 'Falta recepción ESM' : 'Faltan las 2 firmas'
}

type Fila = { r: EnexPanelRow; desde: number; paginas: number }

function Portada({ faena, fecha, filas, logo }: { faena: string; fecha: string; filas: Fila[]; logo: string | null }) {
  const firmantes = Array.from(new Set(filas.map((f) => f.r.firmante_mandante_nombre).filter(Boolean)))
  return (
    <Document title={`Informe del día ${fechaCL(fecha)} · ${faena}`} author="Pillado y Cía. Ltda.">
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          {/* eslint-disable-next-line jsx-a11y/alt-text */}
          {logo && <Image src={logo} style={s.logo} />}
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={s.h1}>INFORME DEL DÍA</Text>
            <Text style={s.sub}>Contrato ENEX / ESM — Mantenimiento de instalaciones de combustibles y lubricantes</Text>
          </View>
        </View>
        <Text style={s.sec}>{faena} · {fechaCL(fecha)}</Text>
        <Text style={{ marginTop: 6 }}>
          {filas.length} servicio{filas.length !== 1 ? 's' : ''} ejecutado{filas.length !== 1 ? 's' : ''} este día.
          Cada uno conserva su propio informe, con actividades, fotos y requerimientos; van a continuación en este orden.
        </Text>
        <Text style={s.sec}>SERVICIOS</Text>
        <View style={[s.row, s.th]}>
          <Text style={{ width: 22 }}>N°</Text>
          <Text style={{ flex: 1 }}>Instalación</Text>
          <Text style={{ width: 120 }}>Responsable en terreno</Text>
          <Text style={{ width: 140 }}>Firmas</Text>
          <Text style={{ width: 40, textAlign: 'right' }}>Página</Text>
        </View>
        {filas.map((f, i) => (
          <View key={i} style={s.row}>
            <Text style={{ width: 22 }}>{i + 1}</Text>
            <Text style={{ flex: 1 }}>{f.r.instalacion}</Text>
            <Text style={{ width: 120 }}>{(f.r.ejecutor ?? '—').replace(/\b(ENEX|ESM)\b/gi, '').trim()}</Text>
            <Text style={{ width: 140 }}>{estadoFirmas(f.r)}</Text>
            <Text style={{ width: 40, textAlign: 'right' }}>{f.desde}</Text>
          </View>
        ))}
        {firmantes.length > 0 && (
          <Text style={s.nota}>Recepción conforme ESM / ENEX: {firmantes.join(', ')}.</Text>
        )}
        <Text style={s.nota}>
          La firma de cada servicio va en su propio informe. Un servicio sin recepción de ESM no cuenta como cumplido
          para el contrato.
        </Text>
        <Text style={s.pie} fixed>SICOM-ICEO · Pillado y Cía. Ltda. · Informe del día {fechaCL(fecha)} · {faena}</Text>
      </Page>
    </Document>
  )
}

/**
 * Arma el PDF del día. Los servicios sin PDF (o con el PDF invalidado por una
 * firma nueva) se generan primero. Devuelve la URL pública del archivo subido.
 */
export async function generarPdfDelDia(
  filas: EnexPanelRow[], onAvance?: (txt: string) => void,
): Promise<string> {
  const rows = filas.filter((r) => r.ejecucion_id)
  if (!rows.length) throw new Error('No hay servicios ese día')
  const { generarYGuardarInformeEnex, aDataUrl } = await import('@/components/enex/pdf-informe-enex')

  const bytes: ArrayBuffer[] = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    onAvance?.(`${i + 1}/${rows.length} informes`)
    const url = r.informe_pdf_url ?? await generarYGuardarInformeEnex(r.ejecucion_id!)
    const res = await fetch(url)
    if (!res.ok) throw new Error(`No se pudo bajar el informe de ${r.instalacion}`)
    bytes.push(await res.arrayBuffer())
  }

  onAvance?.('Uniendo…')
  const docs = await Promise.all(bytes.map((b) => PDFDocument.load(b)))
  let pag = 2
  const tabla: Fila[] = rows.map((r, i) => {
    const f = { r, desde: pag, paginas: docs[i].getPageCount() }
    pag += f.paginas
    return f
  })
  const logo = await aDataUrl(`${window.location.origin}/images/logo_empresa_2.png`)
  const r0 = rows[0]
  const fecha = (r0.fecha_ejecucion ?? '').slice(0, 10)
  const portada = await pdf(<Portada faena={r0.faena} fecha={fecha} filas={tabla} logo={logo} />).toBlob()

  const out = await PDFDocument.create()
  out.setTitle(`Informe del día ${fechaCL(fecha)} · ${r0.faena}`)
  out.setAuthor('Pillado y Cía. Ltda.')
  for (const d of [await PDFDocument.load(await portada.arrayBuffer()), ...docs]) {
    const pages = await out.copyPages(d, d.getPageIndices())
    pages.forEach((p) => out.addPage(p))
  }
  const blob = new Blob([(await out.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })

  const path = `enex-informes/dia/${fecha}_${r0.faena_codigo}_${Date.now()}.pdf`
  const { error } = await supabase.storage.from('documentos').upload(path, blob, {
    contentType: 'application/pdf', upsert: false,
  })
  if (error) throw error
  return supabase.storage.from('documentos').getPublicUrl(path).data.publicUrl
}
