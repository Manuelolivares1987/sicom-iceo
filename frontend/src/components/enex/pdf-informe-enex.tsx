'use client'

// Informes ENEX con el formato del mandante (MIG231):
//  · Calibración → CERTIFICADO VERIFICACIÓN DE VOLÚMENES / CONTROL DE SELLOS
//    NCh1436 (PN.OM.DM.MN.F.01)
//  · Mantención  → OT MANTENIMIENTO INTERMEDIO (formato Kizeo del mandante)
// Los datos se llenan AUTOMÁTICAMENTE desde el checklist ejecutado en terreno,
// con las firmas del técnico y del mandante. El PDF se sube al bucket
// documentos/enex-informes y su URL queda en enex_ejecuciones.informe_pdf_url.

import { Document, Page, Text, View, StyleSheet, Image, pdf } from '@react-pdf/renderer'
import { esCertificadoPdf } from '@/lib/enex-certificado'
import { supabase } from '@/lib/supabase'
import {
  getEjecucionReporte,
  type EnexReporte, type EnexReporteItem, type EnexRequerimiento, type EnexReporteSeguridad,
} from '@/lib/services/enex'

const S = StyleSheet.create({
  page: { padding: 28, fontSize: 9, fontFamily: 'Helvetica', color: '#111827' },
  headerRow: { flexDirection: 'row', borderWidth: 1, borderColor: '#111', marginBottom: 8 },
  logoBox: { width: 110, padding: 6, borderRightWidth: 1, borderRightColor: '#111', justifyContent: 'center' },
  logo: { width: 90, height: 28, objectFit: 'contain' },
  titleBox: { flex: 1, padding: 6, justifyContent: 'center' },
  title: { fontSize: 11, fontWeight: 'bold', textAlign: 'center' },
  subtitle: { fontSize: 8, textAlign: 'center', marginTop: 2 },
  metaBox: { width: 110, borderLeftWidth: 1, borderLeftColor: '#111' },
  metaRow: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: '#111' },
  metaCell: { padding: 3, fontSize: 7 },
  sectionTitle: {
    backgroundColor: '#e5e7eb', fontWeight: 'bold', fontSize: 9,
    padding: 3, borderWidth: 0.5, borderColor: '#111', textAlign: 'center', marginTop: 6,
  },
  row: { flexDirection: 'row', borderBottomWidth: 0.5, borderLeftWidth: 0.5, borderRightWidth: 0.5, borderColor: '#444' },
  cellLabel: { width: '38%', padding: 3, fontSize: 8, color: '#374151', borderRightWidth: 0.5, borderRightColor: '#444' },
  cellValue: { flex: 1, padding: 3, fontSize: 8, fontWeight: 'bold' },
  th: { padding: 3, fontSize: 8, fontWeight: 'bold', backgroundColor: '#f3f4f6', borderRightWidth: 0.5, borderRightColor: '#444', textAlign: 'center' },
  td: { padding: 3, fontSize: 8, borderRightWidth: 0.5, borderRightColor: '#444', textAlign: 'center' },
  firmasRow: { flexDirection: 'row', marginTop: 8 },
  firmaCol: { flex: 1, alignItems: 'center', marginHorizontal: 6 },
  firmaImg: { height: 38, width: 120, objectFit: 'contain' },
  firmaLinea: { borderTopWidth: 1, borderTopColor: '#111', width: '100%', marginTop: 2, paddingTop: 3, alignItems: 'center' },
  firmaNombre: { fontSize: 8, fontWeight: 'bold' },
  firmaCargo: { fontSize: 7, color: '#4b5563' },
  obsBox: { borderWidth: 0.5, borderColor: '#444', minHeight: 30, padding: 4, fontSize: 8 },
  foto: { width: 150, height: 110, objectFit: 'cover', margin: 4, borderWidth: 0.5, borderColor: '#999' },
  fotosWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  footer: { position: 'absolute', bottom: 16, left: 28, right: 28, fontSize: 7, color: '#9ca3af', textAlign: 'center' },

  // ── Resumen de la intervención ──
  kpiRow: { flexDirection: 'row', marginTop: 4 },
  kpiBox: {
    flex: 1, borderWidth: 0.5, borderColor: '#444', padding: 4, marginRight: 3,
    alignItems: 'center', backgroundColor: '#f9fafb',
  },
  kpiNum: { fontSize: 12, fontWeight: 'bold' },
  kpiLbl: { fontSize: 6.5, color: '#4b5563', textAlign: 'center', marginTop: 1 },

  // ── Anexo antes/después ──
  fichaHead: {
    flexDirection: 'row', backgroundColor: '#1f2937', padding: 4, marginTop: 8,
    alignItems: 'center',
  },
  fichaNum: { fontSize: 8, fontWeight: 'bold', color: '#fff', width: 40 },
  fichaTitulo: { flex: 1, fontSize: 8, fontWeight: 'bold', color: '#fff' },
  fichaEstado: { fontSize: 7.5, fontWeight: 'bold', color: '#fff', paddingLeft: 6 },
  adRow: { flexDirection: 'row', borderWidth: 0.5, borderColor: '#444', borderTopWidth: 0 },
  adCol: { width: '50%', padding: 4 },
  adColSep: { borderRightWidth: 0.5, borderRightColor: '#444' },
  adTag: { fontSize: 7.5, fontWeight: 'bold', marginBottom: 3, textAlign: 'center', padding: 2 },
  adTagAntes: { backgroundColor: '#fef3c7', color: '#92400e' },
  adTagDespues: { backgroundColor: '#dcfce7', color: '#166534' },
  adFoto: { width: 74, height: 56, objectFit: 'cover', borderWidth: 0.5, borderColor: '#9ca3af' },
  adFotoCell: { width: 78, marginBottom: 3, alignItems: 'center' },
  adFotoLbl: { fontSize: 6.5, color: '#6b7280', marginTop: 0.5 },
  adVacio: { fontSize: 7, color: '#9ca3af', fontStyle: 'italic', textAlign: 'center', paddingVertical: 10 },
  adObs: {
    fontSize: 7.5, color: '#374151', paddingHorizontal: 4, paddingVertical: 3,
    borderWidth: 0.5, borderTopWidth: 0, borderColor: '#444', backgroundColor: '#f9fafb',
  },
  nota: { fontSize: 7, color: '#6b7280', marginTop: 3, fontStyle: 'italic' },
})

// ── helpers de datos ─────────────────────────────────────────────────────────
const porCodigo = (items: EnexReporteItem[], codigo: string): EnexReporteItem | undefined =>
  items.find((i) => i.item?.codigo === codigo)
const txt = (items: EnexReporteItem[], codigo: string): string =>
  porCodigo(items, codigo)?.observacion ?? ''
const num = (items: EnexReporteItem[], codigo: string): number | null =>
  porCodigo(items, codigo)?.valor_medicion ?? null

const RES_LABEL: Record<string, string> = { ok: 'Bueno', no_ok: 'Malo', na: 'N/A', si: 'Sí', no: 'No' }
const RES_CAL: Record<string, string> = { ok: 'OK', no_ok: 'NO OK', na: 'N/A', si: 'Sí', no: 'No' }

function fmtFecha(iso?: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}-${m}-${y}`
}

/** Hora local hh:mm de un timestamp (el que registró la app de terreno). */
function fmtHora(ts?: string | null): string {
  if (!ts) return ''
  const d = new Date(ts)
  if (isNaN(d.getTime())) return ''
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function fmtDuracion(seg?: number | null): string {
  if (!seg || seg <= 0) return ''
  const h = Math.floor(seg / 3600), m = Math.round((seg % 3600) / 60)
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`
}

/**
 * Ancho de columna a prueba de bordes: con width en % los bordes y el padding
 * suman de más y Yoga termina imprimiendo una celda encima de la otra. Con
 * flexGrow/flexBasis el reparto es exacto sea cual sea el número de columnas.
 */
const col = (n: number) => ({ flexGrow: n, flexBasis: 0, flexShrink: 1, width: undefined })

const nAntes = (i: EnexReporteItem) => i.fotos_antes?.length ?? 0
const nDespues = (i: EnexReporteItem) => i.fotos_despues?.length ?? 0

/** ¿La actividad fue realmente intervenida? Los datos del servicio (bloque 0)
 *  y el registro fotográfico general no son actividades de pauta. */
const esActividad = (i: EnexReporteItem): boolean => {
  const b = i.item?.bloque ?? ''
  const cod = i.item?.codigo ?? ''
  return !b.startsWith('0.') && !cod.startsWith('DS.') && !cod.startsWith('FOT.') && cod !== 'REG.PAPEL'
}

const ESTADO_TXT: Record<string, string> = {
  ok: 'CONFORME', no_ok: 'NO CONFORME', na: 'NO APLICA', si: 'SÍ', no: 'NO',
}

type Datos = {
  reporte: EnexReporte; items: EnexReporteItem[]; logoUrl: string
  // [MIG287] Lo que se le pide al mandante y va impreso en lo que él firma.
  reqs?: EnexRequerimiento[]
  // [03-12-2026] Inicio seguro del servicio: cuadrilla, ART, energías, visto bueno.
  seguridad?: EnexReporteSeguridad | null
}

// ── Comentarios y requerimientos al mandante (MIG287) ───────────────────────
// El resto del informe dice lo que se hizo. Esto dice lo que hace falta y que
// nadie puede resolver en terreno: comprar, autorizar, coordinar. Va antes de
// las firmas, porque es lo que el mandante está dando por informado al firmar.
const REQ_PRIO_COLOR: Record<string, string> = { alta: '#b91c1c', media: '#92400e', baja: '#4b5563' }

function BloqueRequerimientos({ reqs }: { reqs: EnexRequerimiento[] }) {
  if (!reqs.length) return null
  const pedidos = reqs.filter((r) => r.tipo === 'requerimiento')
  // Una lista corta salta entera a la página siguiente si no cabe; una larga se
  // deja fluir, porque entera no cabría en ninguna.
  return (
    <View wrap={reqs.length > 6}>
      <Text style={[S.sectionTitle, { backgroundColor: '#dbeafe' }]}>
        COMENTARIOS Y REQUERIMIENTOS AL MANDANTE ({reqs.length})
      </Text>
      <View style={[S.row, { borderTopWidth: 0.5, borderTopColor: '#444' }]}>
        <Text style={[S.th, col(8)]}>N°</Text>
        <Text style={[S.th, col(18)]}>TIPO</Text>
        <Text style={[S.th, col(54), { textAlign: 'left' }]}>DETALLE</Text>
        <Text style={[S.th, col(20), { borderRightWidth: 0 }]}>ORIGEN / PLAZO</Text>
      </View>
      {reqs.map((r, k) => (
        <View key={r.id} style={S.row}>
          <Text style={[S.td, col(8)]}>{k + 1}</Text>
          <Text style={[S.td, col(18), { fontWeight: 'bold', color: r.tipo === 'requerimiento' ? REQ_PRIO_COLOR[r.prioridad] ?? '#111' : '#4b5563' }]}>
            {r.tipo === 'requerimiento' ? `REQUERIMIENTO\nPrioridad ${r.prioridad}` : 'COMENTARIO'}
          </Text>
          <Text style={[S.cellValue, col(54), { fontWeight: 'normal', fontSize: 7.5, borderRightWidth: 0.5, borderRightColor: '#444' }]}>
            {r.titulo ? `${r.titulo}\n` : ''}{r.descripcion}
          </Text>
          <Text style={[S.td, col(20), { fontSize: 6.5, borderRightWidth: 0 }]}>
            {r.item_codigo ? `Ítem ${r.item_codigo}` : '—'}
            {r.plazo ? `\nAntes del ${fmtFecha(r.plazo)}` : ''}
          </Text>
        </View>
      ))}
      {pedidos.length > 0 && (
        <Text style={S.nota}>
          {pedidos.length} requerimiento(s) quedan a la espera de resolución del mandante. Al firmar este
          informe, ESM / ENEX los da por informados.
        </Text>
      )}
    </View>
  )
}

// ── Anexo: ficha de antes/después por actividad ──────────────────────────────
// Es la evidencia con la que el mandante da el trabajo por hecho: cada punto
// intervenido en su propia ficha, con las dos columnas enfrentadas y las fotos
// numeradas para poder citarlas ("ficha 3, foto D2").
function FichaAntesDespues({ it, n }: { it: EnexReporteItem; n: number }) {
  const antes = it.fotos_antes ?? []
  const despues = it.fotos_despues ?? []
  // Una ficha partida a la mitad sale en blanco y se lleva por delante lo que
  // venía después: si no cabe, que salte entera a la página siguiente. Las muy
  // cargadas se dejan fluir, porque no caben enteras en ninguna página.
  const cabeEntera = Math.max(antes.length, despues.length) <= 6
  const estado = it.item?.tipo_campo === 'medicion' && it.valor_medicion != null
    ? `${it.valor_medicion} ${it.item?.unidad ?? ''}`
    : (ESTADO_TXT[it.resultado ?? ''] ?? 'SIN ESTADO')
  const malo = it.resultado === 'no_ok' || it.resultado === 'no' || it.dentro_tolerancia === false
  // Fotos legibles: una sola ocupa la columna; dos a cuatro, de a dos; más, de a tres.
  const mx = Math.max(antes.length, despues.length)
  const tam = mx <= 1 ? { w: 258, h: 194 } : mx <= 4 ? { w: 126, h: 95 } : { w: 82, h: 62 }

  return (
    <View wrap={!cabeEntera}>
      <View style={S.fichaHead} wrap={false}>
        <Text style={S.fichaNum}>N° {n}</Text>
        <Text style={S.fichaTitulo}>
          {it.item?.codigo ? `${it.item.codigo} · ` : ''}{it.item?.descripcion ?? ''}
        </Text>
        <Text style={[S.fichaEstado, { color: malo ? '#fca5a5' : '#86efac' }]}>{estado}</Text>
      </View>
      <View style={S.adRow}>
        {([['ANTES', antes, 'A'], ['DESPUÉS', despues, 'D']] as const).map(([tag, fotos, pre]) => (
          <View key={tag} style={[S.adCol, pre === 'A' ? S.adColSep : {}]}>
            <Text style={[S.adTag, pre === 'A' ? S.adTagAntes : S.adTagDespues]}>
              {tag}{fotos.length > 0 ? ` — ${fotos.length} foto${fotos.length !== 1 ? 's' : ''}` : ''}
            </Text>
            {fotos.length === 0 ? (
              <Text style={S.adVacio}>Sin registro fotográfico</Text>
            ) : (
              <View style={S.fotosWrap}>
                {fotos.map((u, k) => (
                  <View key={k} style={[S.adFotoCell, { width: tam.w + 4 }]}>
                    <Image src={u} style={[S.adFoto, { width: tam.w, height: tam.h }]} />
                    <Text style={S.adFotoLbl}>{pre}{k + 1}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ))}
      </View>
      {it.observacion ? (
        <Text style={S.adObs}>Observación del técnico: {it.observacion}</Text>
      ) : null}
    </View>
  )
}

// ── CERTIFICADO DE CALIBRACIÓN (NCh1436 · PN.OM.DM.MN.F.01) ─────────────────
export function CertificadoCalibracion({ reporte, items, logoUrl, reqs = [] }: Datos) {
  const inst = reporte.programacion?.instalacion
  const conAntesDespues = items.filter((i) => esActividad(i) && (nAntes(i) > 0 || nDespues(i) > 0))
  const corridas = Array.from({ length: 6 }, (_, k) => {
    const med = num(items, `C${k + 1}.MED`)
    const pat = num(items, `C${k + 1}.PAT`)
    const pct = med != null && pat != null && pat !== 0 ? ((med - pat) / pat) * 100 : null
    return { n: k + 1, med, pat, pct }
  })
  const conValores = corridas.filter((c) => c.pct != null)
  const seguridad = items.filter((i) => i.item?.codigo?.startsWith('SEG.'))
  const sellosOk = porCodigo(items, 'CIE.SELLOS_OK')
  // [MIG776] Calibración en papel (exigencia del mandante): el registro son las
  // fotos de las hojas. Reemplazan a las tablas digitales, que quedan vacías.
  const hojas = porCodigo(items, 'REG.PAPEL')?.fotos_despues ?? []
  const enPapel = hojas.length > 0

  return (
    <Document>
      <Page size="LETTER" style={S.page}>
        {/* Encabezado con código de formato del mandante */}
        <View style={S.headerRow}>
          <View style={S.logoBox}>{logoUrl ? <Image src={logoUrl} style={S.logo} /> : <Text>PILLADO</Text>}</View>
          <View style={S.titleBox}>
            <Text style={S.title}>CERTIFICADO VERIFICACIÓN DE VOLÚMENES DE MEDIDORES DE COMBUSTIBLES</Text>
            <Text style={S.title}>CONTROL DE SELLOS NCh1436</Text>
            <Text style={S.subtitle}>PN.OM.DM.MN.F.01 Movimientos Internos en Minería</Text>
          </View>
          <View style={S.metaBox}>
            <View style={S.metaRow}><Text style={[S.metaCell, { width: 45, fontWeight: 'bold' }]}>N° Cert.</Text><Text style={[S.metaCell, { fontWeight: 'bold' }]}>{reporte.numero_servicio || '—'}</Text></View>
            <View style={S.metaRow}><Text style={[S.metaCell, { width: 45, fontWeight: 'bold' }]}>Versión</Text><Text style={S.metaCell}>1</Text></View>
            <View style={S.metaRow}><Text style={[S.metaCell, { width: 45, fontWeight: 'bold' }]}>Fecha</Text><Text style={S.metaCell}>{fmtFecha(reporte.fecha_ejecucion)}</Text></View>
            <View style={S.metaRow}><Text style={[S.metaCell, { width: 45, fontWeight: 'bold' }]}>Faena</Text><Text style={S.metaCell}>{inst?.faena?.nombre ?? ''}</Text></View>
          </View>
        </View>

        {enPapel ? (<>
          <Text style={S.sectionTitle}>REGISTRO DE CALIBRACIÓN EN PAPEL</Text>
          {[
            ['Surtidor / Camión / Petrolera', `${inst?.nombre ?? ''}${inst?.patente ? ' · ' + inst.patente : ''}`],
            ['Registro', `Formato en papel del mandante · ${hojas.length} hoja${hojas.length !== 1 ? 's' : ''} fotografiada${hojas.length !== 1 ? 's' : ''} en terreno`],
          ].map(([l, v], i) => (
            <View key={i} style={[S.row, i === 0 ? { borderTopWidth: 0.5, borderTopColor: '#444' } : {}]}>
              <Text style={S.cellLabel}>{l}</Text><Text style={S.cellValue}>{v || ' '}</Text>
            </View>
          ))}
          <Text style={[S.sectionTitle, { marginTop: 6 }]}>OBSERVACIONES</Text>
          <Text style={S.obsBox}>{reporte.observacion || ' '}</Text>
          <BloqueRequerimientos reqs={reqs} />
          {hojas.map((u, k) => (
            <View key={`hoja-${k}`} break wrap={false}>
              <Text style={S.sectionTitle}>HOJA {k + 1} DE {hojas.length} — FORMATO DE CALIBRACIÓN EN PAPEL</Text>
              <Image src={u} style={{ width: '100%', height: 600, objectFit: 'contain' }} />
            </View>
          ))}
        </>) : (<>
        {/* Identificación del surtidor */}
        <Text style={S.sectionTitle}>IDENTIFICACIÓN DEL SURTIDOR</Text>
        {[
          ['Surtidor N° Serie / Camión / Petrolera', `${inst?.nombre ?? ''}${inst?.patente ? ' · ' + inst.patente : ''}${txt(items, 'ID.SURTIDOR') ? ' · ' + txt(items, 'ID.SURTIDOR') : ''}`],
          ['Sello ajuste N°', txt(items, 'ID.SELLO_AJUSTE')],
          ['Sellos cabezal N°', txt(items, 'ID.SELLOS_CAB')],
          ['Sellos cabezal cuerpo medidor', txt(items, 'ID.SELLOS_CPO')],
          ['Modelo medidor / N° serie', txt(items, 'ID.MODELO')],
          ['Tipo de combustible', txt(items, 'ID.COMBUSTIBLE')],
          ['Tanque N°', txt(items, 'ID.TANQUE')],
          ['Totalizador inicio (L)', num(items, 'TOT.INI')?.toLocaleString('es-CL') ?? ''],
          ['Totalizador final (L)', num(items, 'TOT.FIN')?.toLocaleString('es-CL') ?? ''],
          ['Litros recirculados', num(items, 'TOT.REC')?.toLocaleString('es-CL') ?? ''],
        ].map(([l, v], i) => (
          <View key={i} style={[S.row, i === 0 ? { borderTopWidth: 0.5, borderTopColor: '#444' } : {}]}>
            <Text style={S.cellLabel}>{l}</Text><Text style={S.cellValue}>{v || ' '}</Text>
          </View>
        ))}

        {/* Corridas */}
        <Text style={S.sectionTitle}>RESULTADOS — CORRIDAS MEDIDOR vs PATRÓN</Text>
        <View style={[S.row, { borderTopWidth: 0.5, borderTopColor: '#444' }]}>
          <Text style={[S.th, { width: '10%' }]}>N°</Text>
          <Text style={[S.th, { width: '30%' }]}>Lectura Litros Medidor</Text>
          <Text style={[S.th, { width: '30%' }]}>Lectura Litros Patrón</Text>
          <Text style={[S.th, { width: '15%' }]}>Error %</Text>
          <Text style={[S.th, { width: '15%', borderRightWidth: 0 }]}>EMP ±0,5%</Text>
        </View>
        {corridas.map((c) => (
          <View key={c.n} style={S.row}>
            <Text style={[S.td, { width: '10%' }]}>{c.n}</Text>
            <Text style={[S.td, { width: '30%' }]}>{c.med != null ? c.med.toLocaleString('es-CL', { minimumFractionDigits: 1 }) : ''}</Text>
            <Text style={[S.td, { width: '30%' }]}>{c.pat != null ? c.pat.toLocaleString('es-CL', { minimumFractionDigits: 1 }) : ''}</Text>
            <Text style={[S.td, { width: '15%' }]}>{c.pct != null ? `${c.pct >= 0 ? '+' : ''}${c.pct.toFixed(2)}%` : ''}</Text>
            <Text style={[S.td, { width: '15%', borderRightWidth: 0, fontWeight: 'bold', color: c.pct == null ? '#111' : Math.abs(c.pct) <= 0.5 ? '#166534' : '#b91c1c' }]}>
              {c.pct != null ? (Math.abs(c.pct) <= 0.5 ? 'CUMPLE' : 'NO CUMPLE') : ''}
            </Text>
          </View>
        ))}
        {conValores.length > 0 && (
          <View style={[S.row, { backgroundColor: '#f9fafb' }]}>
            <Text style={[S.td, { width: '70%', textAlign: 'right', fontWeight: 'bold' }]}>RESULTADO FINAL</Text>
            <Text style={[S.td, { width: '30%', borderRightWidth: 0, fontWeight: 'bold', color: conValores.every((c) => Math.abs(c.pct!) <= 0.5) ? '#166534' : '#b91c1c' }]}>
              {conValores.every((c) => Math.abs(c.pct!) <= 0.5) ? 'CONFORME' : 'NO CONFORME'}
            </Text>
          </View>
        )}

        {/* Seguridad previa + sellos */}
        <Text style={S.sectionTitle}>VERIFICACIÓN PREVIA E INSPECCIÓN DE SELLOS</Text>
        {seguridad.map((i, k) => (
          <View key={k} style={[S.row, k === 0 ? { borderTopWidth: 0.5, borderTopColor: '#444' } : {}]}>
            <Text style={[S.cellLabel, { width: '78%' }]}>{i.item?.descripcion}</Text>
            <Text style={S.cellValue}>{RES_CAL[i.resultado ?? ''] ?? '—'}</Text>
          </View>
        ))}
        {[
          ['Inspección de sellos conforme', RES_CAL[sellosOk?.resultado ?? ''] ?? '—'],
          ['Sello nuevo instalado N°', txt(items, 'CIE.SELLO_NVO')],
          ['¿Requirió ajuste?', txt(items, 'CIE.AJUSTE')],
        ].map(([l, v], i) => (
          <View key={`c${i}`} style={S.row}><Text style={S.cellLabel}>{l}</Text><Text style={S.cellValue}>{v || ' '}</Text></View>
        ))}
        <Text style={[S.sectionTitle, { marginTop: 6 }]}>OBSERVACIONES</Text>
        <Text style={S.obsBox}>{[txt(items, 'CIE.OBS'), reporte.observacion].filter(Boolean).join(' · ') || ' '}</Text>

        <BloqueRequerimientos reqs={reqs} />
        </>)}

        {/* La calibración también deja evidencia por punto (sellos, cabezal):
            va en el mismo formato de ficha que la mantención. */}
        {conAntesDespues.length > 0 && (
          <View break>
            <Text style={S.sectionTitle}>ANEXO FOTOGRÁFICO — ANTES Y DESPUÉS POR PUNTO VERIFICADO</Text>
            {conAntesDespues.map((i, k) => <FichaAntesDespues key={`ad-${i.id}`} it={i} n={k + 1} />)}
          </View>
        )}

        {/* Firmas */}
        <View style={S.firmasRow} wrap={false}>
          <View style={S.firmaCol}>
            {reporte.firma_tecnico_url ? <Image src={reporte.firma_tecnico_url} style={S.firmaImg} /> : <View style={{ height: 42 }} />}
            <View style={S.firmaLinea}>
              <Text style={S.firmaNombre}>{sinMandante(reporte.tecnico_nombre ?? reporte.ejecutor ?? '')}</Text>
              <Text style={S.firmaCargo}>Verificación realizada por{'\n'}Nombre / Cargo / Firma</Text>
            </View>
          </View>
          <View style={S.firmaCol}>
            <View style={{ height: 42 }} />
            <View style={S.firmaLinea}>
              <Text style={S.firmaNombre}> </Text>
              <Text style={S.firmaCargo}>Supervisor a cargo del Proceso{'\n'}Nombre / Cargo / Firma</Text>
            </View>
          </View>
          <View style={S.firmaCol}>
            {reporte.firma_mandante_url ? <Image src={reporte.firma_mandante_url} style={S.firmaImg} /> : <View style={{ height: 42 }} />}
            <View style={S.firmaLinea}>
              <Text style={S.firmaNombre}>{reporte.firmante_mandante_nombre ?? ''}</Text>
              <Text style={S.firmaCargo}>Representante del Cliente{'\n'}Nombre / Cargo / Firma</Text>
            </View>
          </View>
        </View>
        <Text style={S.footer} fixed render={({ pageNumber, totalPages }) => (
          `SICOM-ICEO · Pillado y Cía. Ltda. · Contrato ENEX/ESM VA_24_068 · ` +
          `${inst?.nombre ?? ''} · ${fmtFecha(reporte.fecha_ejecucion)} · Página ${pageNumber} de ${totalPages}`
        )} />
      </Page>
    </Document>
  )
}

// ── OT MANTENIMIENTO INTERMEDIO (formato Kizeo del mandante) ────────────────
// [03-12-2026] Reescrita al estándar de un informe técnico de servicio: el
// primer informe de Roberto (Lomas 1 - Rack 2) salió «pobre». Decía 9
// actividades intervenidas cuando 8 eran N/A, tenía horas que no cuadraban con la
// duración, ponía tres RUT en lugar de los nombres de la cuadrilla y escondía
// las fugas que el técnico sí anotó al final de la página. Ahora el orden es el
// que lee un supervisor:
//   dictamen → identificación → resumen → seguridad → hallazgos →
//   actividades → conclusión → firmas → anexo fotográfico.
// Nada se inventa: todo sale de lo que se registró en terreno.

type Dictamen = { titulo: string; detalle: string; fondo: string; borde: string; color: string }

function dictamenDe(noOk: number, observaciones: boolean, reqs: number): Dictamen {
  if (noOk > 0) return {
    titulo: 'CON HALLAZGOS NO CONFORMES',
    detalle: `${noOk} actividad${noOk !== 1 ? 'es' : ''} no conforme${noOk !== 1 ? 's' : ''}: requiere${noOk !== 1 ? 'n' : ''} acción correctiva (ver sección 4).`,
    fondo: '#fee2e2', borde: '#b91c1c', color: '#991b1b',
  }
  if (observaciones || reqs > 0) return {
    titulo: 'CONFORME CON OBSERVACIONES',
    detalle: 'Las actividades intervenidas quedaron conformes. Hay observaciones del técnico o requerimientos al mandante (ver sección 4).',
    fondo: '#fef3c7', borde: '#b45309', color: '#92400e',
  }
  return {
    titulo: 'CONFORME',
    detalle: 'Todas las actividades intervenidas quedaron conformes según la pauta aplicada.',
    fondo: '#dcfce7', borde: '#15803d', color: '#166534',
  }
}

export const sinMandante = (nombre: string): string =>
  nombre.replace(/\b(ENEX|ESM)\b/gi, '').replace(/\s{2,}/g, ' ').replace(/[\s·\-–/]+$/, '').trim()

const esMalo = (i: EnexReporteItem) => i.resultado === 'no_ok' || i.resultado === 'no' || i.dentro_tolerancia === false

/** Intervenida = tiene resultado distinto de N/A, una medición o una anotación. */
const intervenida = (i: EnexReporteItem) =>
  (!!i.resultado && i.resultado !== 'na') || i.valor_medicion != null || !!i.observacion?.trim()

function Seccion({ n, titulo, color }: { n: number; titulo: string; color?: string }) {
  return <Text style={[S.sectionTitle, color ? { backgroundColor: color } : {}]}>{n}. {titulo}</Text>
}

export function OtMantenimiento({ reporte, items, logoUrl, reqs = [], seguridad = null }: Datos) {
  const inst = reporte.programacion?.instalacion
  // [03-12-2026] El bloque «9. Registro fotográfico» (FOT.*) guarda sus fotos en
  // fotos_antes/fotos_despues, y como no es actividad de pauta el informe las
  // botaba: Roberto sacó 20 fotos el 03-12 y el PDF mostró 3. Ahora van todas al
  // registro fotográfico del servicio.
  const fotos = [
    ...items.filter((i) => i.foto_url).map((i) => i.foto_url!),
    ...items.filter((i) => (i.item?.codigo ?? '').startsWith('FOT.'))
      .flatMap((i) => [...(i.fotos_antes ?? []), ...(i.fotos_despues ?? [])]),
    ...(reporte.evidencia_urls ?? []),
  ]
  const actividades = items.filter(esActividad)
  // [MIG265] La ficha del anexo se numera una sola vez y la tabla la cita.
  const conAntesDespues = actividades.filter((i) => nAntes(i) > 0 || nDespues(i) > 0)
  const fichaDe = new Map(conAntesDespues.map((i, k) => [i.id, k + 1]))

  // Lo intervenido va en la tabla; lo que no aplicó se lista en una línea. Una
  // N/A con fotos se muestra igual: el mandante tiene que poder ver esa evidencia.
  const enTabla = actividades.filter((i) => intervenida(i) || fichaDe.has(i.id))
  const noAplicaron = actividades.filter((i) => !enTabla.includes(i))
  const bloques: { bloque: string; items: EnexReporteItem[] }[] = []
  for (const it of enTabla) {
    const b = it.item?.bloque ?? ''
    let g = bloques.find((x) => x.bloque === b)
    if (!g) { g = { bloque: b, items: [] }; bloques.push(g) }
    g.items.push(it)
  }

  const intervenidas = actividades.filter(intervenida)
  const noConformes = intervenidas.filter(esMalo)
  const cta = {
    intervenidas: intervenidas.length,
    ok: intervenidas.filter((i) => !esMalo(i)).length,
    noOk: noConformes.length,
    na: actividades.filter((i) => i.resultado === 'na').length,
    antes: actividades.reduce((s, i) => s + nAntes(i), 0),
    despues: actividades.reduce((s, i) => s + nDespues(i), 0),
  }
  const totalFotos = cta.antes + cta.despues + fotos.length
  // Trabajadas sin las dos caras de la evidencia: el mandante puede objetarlas.
  const evidenciaIncompleta = intervenidas.filter((i) => nAntes(i) === 0 || nDespues(i) === 0)
  const pedidos = reqs.filter((r) => r.tipo === 'requerimiento')
  const obsGeneral = reporte.observacion?.trim() ?? ''
  const dict = dictamenDe(cta.noOk, !!obsGeneral, reqs.length)

  // Horario: el declarado por el técnico y el que midió la app, los dos a la
  // vista. Antes salía «09:00 a 11:00» con «50 min» al lado y no cuadraba.
  const declIni = txt(items, 'DS.HORA_INI'), declFin = txt(items, 'DS.HORA_FIN')
  const appIni = fmtHora(reporte.inicio_at), appFin = fmtHora(reporte.fin_at)
  const duracion = fmtDuracion(reporte.duracion_segundos)
  const horario = declIni || declFin ? `${declIni || '—'} a ${declFin || '—'} hrs` : appIni ? `${appIni} a ${appFin || '—'} hrs` : ''
  const registroApp = appIni ? `${appIni} a ${appFin || '—'} hrs${duracion ? ` · ${duracion} de trabajo registrado` : ''}` : duracion

  const ruts = txt(items, 'DS.RUT_TEC')
  const cuadrilla = seguridad?.cuadrilla.map((c) => c.nombre).join(' · ') ?? ''
  // [03-12-2026] El pie de firma de Pillado habla solo de Pillado: la cuenta
  // genérica de terreno se llama «Supervisor Terreno Calama ENEX», y ese «ENEX»
  // quedaba bajo la firma de nuestro técnico como si fuera del mandante.
  const responsable = sinMandante(reporte.tecnico_nombre ?? reporte.ejecutor ?? '')
  const docId = `ENEX-${reporte.id.slice(0, 8).toUpperCase()}`
  const pauta = `${reporte.pauta?.codigo ?? ''} ${reporte.pauta?.nombre ?? ''}${reporte.pauta?.version ? ' · v' + reporte.pauta.version : ''}`.trim()

  // Próximos pasos: solo lo que se desprende de lo registrado.
  const pasos: string[] = []
  if (cta.noOk > 0) pasos.push(`Programar la corrección de ${cta.noOk === 1 ? 'el hallazgo no conforme' : `los ${cta.noOk} hallazgos no conformes`} de la sección 4.`)
  if (obsGeneral) pasos.push('Definir con el mandante la acción sobre las observaciones del técnico de la sección 4.')
  if (pedidos.length > 0) pasos.push(`${pedidos.length} requerimiento(s) quedan a resolución de ESM / ENEX.`)
  if (evidenciaIncompleta.length > 0) pasos.push(`${evidenciaIncompleta.length} actividad(es) intervenida(s) quedaron sin foto del antes o del después.`)
  if (pasos.length === 0) pasos.push('Sin acciones pendientes: las actividades intervenidas quedaron conformes.')

  const fila = (l: string, v: string, i: number) => (
    <View key={l} style={[S.row, i === 0 ? { borderTopWidth: 0.5, borderTopColor: '#444' } : {}]}>
      <Text style={S.cellLabel}>{l}</Text><Text style={S.cellValue}>{v || '—'}</Text>
    </View>
  )

  return (
    <Document title={`Informe ${docId} · ${inst?.nombre ?? ''}`} author="Pillado y Cía. Ltda." subject="OT Mantenimiento intermedio ENEX / ESM">
      <Page size="LETTER" style={S.page}>
        <View style={S.headerRow}>
          <View style={S.logoBox}>{logoUrl ? <Image src={logoUrl} style={S.logo} /> : <Text>PILLADO</Text>}</View>
          <View style={S.titleBox}>
            <Text style={S.title}>OT MANTENIMIENTO INTERMEDIO {inst?.tipo === 'semimovil' ? 'SM' : ''}</Text>
            <Text style={S.subtitle}>Contrato ENEX / ESM — Mantenimiento de instalaciones de combustibles y lubricantes</Text>
          </View>
          <View style={S.metaBox}>
            <View style={S.metaRow}><Text style={[S.metaCell, { width: 45, fontWeight: 'bold' }]}>Fecha</Text><Text style={S.metaCell}>{fmtFecha(reporte.fecha_ejecucion)}</Text></View>
            <View style={S.metaRow}><Text style={[S.metaCell, { width: 45, fontWeight: 'bold' }]}>N° Serv.</Text><Text style={[S.metaCell, { fontWeight: 'bold' }]}>{reporte.numero_servicio || '—'}</Text></View>
            <View style={S.metaRow}><Text style={[S.metaCell, { width: 45, fontWeight: 'bold' }]}>N° OT</Text><Text style={S.metaCell}>{reporte.ot_numero || 'No informada'}</Text></View>
            <View style={S.metaRow}><Text style={[S.metaCell, { width: 45, fontWeight: 'bold' }]}>Doc.</Text><Text style={S.metaCell}>{docId}</Text></View>
          </View>
        </View>

        {/* Dictamen: lo primero que lee el supervisor del mandante. */}
        <View style={{ borderWidth: 1, borderColor: dict.borde, backgroundColor: dict.fondo, padding: 5, flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: 200 }}>
            <Text style={{ fontSize: 6.5, color: dict.color }}>RESULTADO DEL SERVICIO</Text>
            <Text style={{ fontSize: 10.5, fontWeight: 'bold', color: dict.color }}>{dict.titulo}</Text>
          </View>
          <Text style={{ flex: 1, fontSize: 8, color: dict.color }}>{dict.detalle}</Text>
        </View>

        <Seccion n={1} titulo={`IDENTIFICACIÓN DEL SERVICIO — ${inst?.faena?.nombre?.toUpperCase() ?? ''}`} />
        {([
          ['DIVISIÓN / CLIENTE', `${inst?.faena?.nombre ?? ''} · ESM / ENEX`],
          ['INSTALACIÓN', `${inst?.nombre ?? ''}${inst?.patente ? ' · ' + inst.patente : ''}`],
          ['FECHA Y HORARIO', `${fmtFecha(reporte.fecha_ejecucion)}${horario ? ` · ${horario}` : ''}`],
          ['REGISTRO EN APP', registroApp],
          ['MOTIVO / ALCANCE', txt(items, 'DS.MOTIVO')],
          ['PAUTA APLICADA', pauta],
          ...(cuadrilla || ruts ? [['CUADRILLA', [cuadrilla, ruts ? `RUT ${ruts}` : ''].filter(Boolean).join('\n')]] : []),
          ['RESPONSABLE EN TERRENO', responsable],
        ] as [string, string][]).map(([l, v], i) => fila(l, v, i))}

        <Seccion n={2} titulo="RESUMEN DE LA INTERVENCIÓN" />
        <View style={S.kpiRow}>
          {[
            { n: String(cta.intervenidas), l: 'Actividades\nintervenidas', c: '#111827' },
            { n: String(cta.ok), l: 'Conformes', c: '#166534' },
            { n: String(cta.noOk), l: 'No conformes', c: cta.noOk > 0 ? '#b91c1c' : '#111827' },
            { n: String(cta.na), l: 'No aplicaron\nen esta visita', c: '#6b7280' },
            { n: String(totalFotos), l: 'Fotos de\nevidencia', c: '#1d4ed8' },
            { n: duracion || '—', l: 'Tiempo de trabajo\nregistrado', c: '#111827' },
          ].map((k, i) => (
            <View key={i} style={[S.kpiBox, i === 5 ? { marginRight: 0 } : {}]}>
              <Text style={[S.kpiNum, { color: k.c, fontSize: k.n.length > 6 ? 10 : 13 }]}>{k.n}</Text>
              <Text style={S.kpiLbl}>{k.l}</Text>
            </View>
          ))}
        </View>

        {seguridad && (<>
          <Seccion n={3} titulo="SEGURIDAD — INICIO SEGURO" />
          {([
            ['TAREA Y ANÁLISIS DE RIESGO', [seguridad.tarea, seguridad.art ? `ART: ${seguridad.art}` : ''].filter(Boolean).join('\n')],
            ['CONTROL DE ENERGÍAS Y EDC', (seguridad.bloqueos > 0
              ? `${seguridad.bloqueos} bloqueo(s) con foto · ${seguridad.retiros > 0 ? `retiro registrado (${seguridad.retiros})` : 'retiro sin registro'}`
              : `Sin bloqueo: ${seguridad.sin_bloqueo_motivo ?? 'sin motivo registrado'}`) +
              (seguridad.controles > 0 ? ` · ${seguridad.controles} controles EDC combustibles revisados` : '')],
            ['VISTO BUENO', seguridad.estado === 'aprobado'
              ? `Aprobado${seguridad.aprobador ? ` por ${seguridad.aprobador}` : ''}${seguridad.decidido_at ? ` el ${fmtFecha(seguridad.decidido_at)} a las ${fmtHora(seguridad.decidido_at)} hrs` : ''}`
              : seguridad.estado === 'omitido' ? 'Inicio seguro opcional en esta faena: no se solicitó' : seguridad.estado],
          ] as [string, string][]).map(([l, v], i) => fila(l, v, i))}
        </>)}

        {/* Hallazgos: si algo quedó no conforme u observado, va arriba y no
            enterrado al final — es lo que dispara la siguiente OT. */}
        <Seccion n={4} titulo="HALLAZGOS Y OBSERVACIONES" color={cta.noOk > 0 ? '#fee2e2' : obsGeneral ? '#fef3c7' : undefined} />
        {noConformes.length > 0 && (<>
          <View style={[S.row, { borderTopWidth: 0.5, borderTopColor: '#444' }]}>
            <Text style={[S.th, col(6)]}>N°</Text>
            <Text style={[S.th, col(36), { textAlign: 'left' }]}>ACTIVIDAD</Text>
            <Text style={[S.th, col(44), { textAlign: 'left' }]}>HALLAZGO REGISTRADO EN TERRENO</Text>
            <Text style={[S.th, col(14), { borderRightWidth: 0 }]}>EVIDENCIA</Text>
          </View>
          {noConformes.map((i, k) => (
            <View key={`nc-${i.id}`} style={S.row} wrap={false}>
              <Text style={[S.td, col(6)]}>H{k + 1}</Text>
              <Text style={[S.cellLabel, col(36)]}>{i.item?.codigo ? `${i.item.codigo} · ` : ''}{i.item?.descripcion}</Text>
              <Text style={[S.cellValue, col(44), { fontWeight: 'normal', fontSize: 7.5, color: '#b91c1c', borderRightWidth: 0.5, borderRightColor: '#444' }]}>
                {i.item?.tipo_campo === 'medicion' && i.valor_medicion != null ? `Medición ${i.valor_medicion} ${i.item?.unidad ?? ''} fuera de tolerancia. ` : ''}
                {i.observacion ?? 'Sin detalle registrado en terreno'}
              </Text>
              <Text style={[S.td, col(14), { borderRightWidth: 0, fontSize: 7 }]}>{fichaDe.get(i.id) ? `Ficha ${fichaDe.get(i.id)}` : '—'}</Text>
            </View>
          ))}
        </>)}
        {obsGeneral ? (<>
          <Text style={[S.nota, { fontStyle: 'normal', fontWeight: 'bold', color: '#374151', marginTop: 4 }]}>Observaciones del técnico:</Text>
          <Text style={S.obsBox}>{obsGeneral}</Text>
        </>) : null}
        {noConformes.length === 0 && !obsGeneral && (
          <Text style={S.obsBox}>Sin hallazgos ni observaciones registradas en terreno.</Text>
        )}

        {/* [MIG287] Junto a los hallazgos: es lo que el mandante tiene que resolver. */}
        <BloqueRequerimientos reqs={reqs} />

        <Seccion n={5} titulo="ACTIVIDADES EJECUTADAS SEGÚN PAUTA" />
        {bloques.map((g) => (
          <View key={g.bloque} wrap={g.items.length > 18}>
            <Text style={[S.sectionTitle, { backgroundColor: '#f3f4f6', marginTop: 4 }]}>{g.bloque.replace(/^\d+\.\s*/, '').toUpperCase()}</Text>
            {/* Columnas por flexGrow, no por %: los bordes hacían que la última
                celda terminara impresa encima de la del estado. */}
            <View style={[S.row, { borderTopWidth: 0.5, borderTopColor: '#444' }]}>
              <Text style={[S.th, col(46), { textAlign: 'left' }]}>ACTIVIDAD</Text>
              <Text style={[S.th, col(13)]}>RESULTADO</Text>
              <Text style={[S.th, col(25)]}>OBSERVACIÓN</Text>
              <Text style={[S.th, col(16), { borderRightWidth: 0 }]}>EVIDENCIA</Text>
            </View>
            {g.items.map((i, k) => {
              const a = nAntes(i), d = nDespues(i), ficha = fichaDe.get(i.id)
              return (
                <View key={k} style={S.row} wrap={false}>
                  <Text style={[S.cellLabel, col(46)]}>
                    {i.item?.codigo ? `${i.item.codigo}  ` : ''}{i.item?.descripcion}
                  </Text>
                  <Text style={[S.cellValue, col(13), { textAlign: 'center', borderRightWidth: 0.5, borderRightColor: '#444', color: esMalo(i) ? '#b91c1c' : '#111' }]}>
                    {i.item?.tipo_campo === 'medicion'
                      ? (i.valor_medicion != null ? `${i.valor_medicion} ${i.item?.unidad ?? ''}` : '—')
                      : (RES_LABEL[i.resultado ?? ''] ?? '—')}
                  </Text>
                  <Text style={[S.cellValue, col(25), { fontWeight: 'normal', fontSize: 7, color: '#4b5563', borderRightWidth: 0.5, borderRightColor: '#444' }]}>
                    {i.observacion ?? '—'}
                  </Text>
                  <Text style={[S.cellValue, col(16), { textAlign: 'center', fontSize: 6.5, fontWeight: 'normal', color: a > 0 && d > 0 ? '#166534' : a + d > 0 ? '#92400e' : '#9ca3af' }]}>
                    {a + d === 0 ? 'sin fotos' : `Antes ${a} · Después ${d}${ficha ? `\nFicha ${ficha}` : ''}`}
                  </Text>
                </View>
              )
            })}
          </View>
        ))}
        {bloques.length === 0 && <Text style={S.obsBox}>No se registraron actividades de la pauta.</Text>}
        {noAplicaron.length > 0 && (
          <Text style={[S.nota, { fontStyle: 'normal' }]}>
            No aplicaron en esta visita ({noAplicaron.length}):{' '}
            {noAplicaron.map((i) => `${i.item?.codigo ?? ''} ${i.item?.descripcion ?? ''}`.trim()).join(' · ')}.
          </Text>
        )}

        {fotos.length > 0 && (
          <Text style={[S.nota, { fontStyle: 'normal' }]}>
            Registro fotográfico del servicio: {fotos.length} foto{fotos.length !== 1 ? 's' : ''} en el anexo (F1 a F{fotos.length}).
          </Text>
        )}

        <View wrap={false}>
          <Seccion n={6} titulo="CONCLUSIÓN Y PRÓXIMOS PASOS" />
          <View style={[S.obsBox, { minHeight: 0 }]}>
            {pasos.map((p, k) => <Text key={k} style={{ fontSize: 8, marginBottom: 1.5 }}>• {p}</Text>)}
          </View>
        </View>

        <View style={S.firmasRow} wrap={false}>
          <View style={S.firmaCol}>
            {reporte.firma_tecnico_url ? <Image src={reporte.firma_tecnico_url} style={S.firmaImg} /> : <View style={{ height: 42 }} />}
            <View style={S.firmaLinea}>
              <Text style={S.firmaNombre}>{responsable}</Text>
              <Text style={S.firmaCargo}>RESPONSABLE EN TERRENO · PILLADO Y CÍA. LTDA.</Text>
              {reporte.fin_at ? <Text style={S.firmaCargo}>{fmtFecha(reporte.fin_at)} {fmtHora(reporte.fin_at)} hrs</Text> : null}
            </View>
          </View>
          <View style={S.firmaCol}>
            {reporte.firma_mandante_url ? <Image src={reporte.firma_mandante_url} style={S.firmaImg} /> : <View style={{ height: 42 }} />}
            <View style={S.firmaLinea}>
              <Text style={S.firmaNombre}>{reporte.firmante_mandante_nombre ?? ''}</Text>
              <Text style={S.firmaCargo}>REVISADO Y RECIBIDO POR (ESM / ENEX)</Text>
              {reporte.firmante_mandante_at ? <Text style={S.firmaCargo}>{fmtFecha(reporte.firmante_mandante_at)} {fmtHora(reporte.firmante_mandante_at)} hrs</Text> : null}
            </View>
          </View>
        </View>

        <Text style={S.footer} fixed render={({ pageNumber, totalPages }) => (
          `${docId} · SICOM-ICEO · Pillado y Cía. Ltda. · Contrato ENEX/ESM VA_24_068 · ` +
          `${inst?.nombre ?? ''} · ${fmtFecha(reporte.fecha_ejecucion)} · Página ${pageNumber} de ${totalPages}`
        )} />
      </Page>

      {/* [MIG265] Antes y después de cada actividad: la evidencia que respalda
          el trabajo ante el mandante. Va en páginas propias — como anexo, y
          porque intercalarlo con el cuerpo dejaba fichas impresas en blanco. */}
      {(conAntesDespues.length > 0 || fotos.length > 0) && (
        <Page size="LETTER" style={S.page}>
          <Text style={[S.sectionTitle, { marginTop: 0 }]}>ANEXO FOTOGRÁFICO{conAntesDespues.length > 0 ? ' — ANTES Y DESPUÉS POR ACTIVIDAD' : ''}</Text>
          {conAntesDespues.length > 0 && <Text style={S.nota}>
            {inst?.nombre ?? ''} · {fmtFecha(reporte.fecha_ejecucion)} ·
            {' '}{conAntesDespues.length} actividad{conAntesDespues.length !== 1 ? 'es' : ''} con evidencia ·
            {' '}{cta.antes} foto(s) del antes y {cta.despues} del después, en el orden en que las capturó el
            técnico en terreno. Las fotos se citan como «Ficha N, foto A1 / D1».
          </Text>}
          {conAntesDespues.map((i, k) => <FichaAntesDespues key={`ad-${i.id}`} it={i} n={k + 1} />)}
          {evidenciaIncompleta.length > 0 && (
            <Text style={[S.nota, { marginTop: 6 }]}>
              Nota: {evidenciaIncompleta.length} actividad(es) intervenida(s) quedaron sin una de las dos
              caras de la evidencia (antes o después).
            </Text>
          )}
          {fotos.length > 0 && (<>
            <Text style={S.sectionTitle}>REGISTRO FOTOGRÁFICO DEL SERVICIO ({fotos.length})</Text>
            <View style={S.fotosWrap}>
              {fotos.map((u, i) => (
                <View key={i} style={{ width: 182, alignItems: 'center', marginBottom: 4 }} wrap={false}>
                  <Image src={u} style={{ width: 176, height: 132, objectFit: 'cover', borderWidth: 0.5, borderColor: '#9ca3af' }} />
                  <Text style={S.adFotoLbl}>F{i + 1}</Text>
                </View>
              ))}
            </View>
          </>)}
          <Text style={S.footer} fixed render={({ pageNumber, totalPages }) => (
            `${docId} · Anexo fotográfico · ` +
            `${inst?.nombre ?? ''} · ${fmtFecha(reporte.fecha_ejecucion)} · Página ${pageNumber} de ${totalPages}`
          )} />
        </Page>
      )}
    </Document>
  )
}

// ── Generación + almacenamiento del PDF ─────────────────────────────────────

// react-pdf se cuelga (promesa que nunca resuelve) si su fetch interno de una
// imagen remota falla: convertimos TODO a data URL nosotros, con timeout.
export async function aDataUrl(url: string | null | undefined, timeoutMs = 8000): Promise<string | null> {
  if (!url) return null
  try {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), timeoutMs)
    const res = await fetch(url, { signal: ctl.signal })
    clearTimeout(t)
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise((resolve) => {
      const fr = new FileReader()
      fr.onload = () => resolve(fr.result as string)
      fr.onerror = () => resolve(null)
      fr.readAsDataURL(blob)
    })
  } catch { return null }
}

/** Bytes reales de un data URL (base64 infla ~4/3). */
const pesoDataUrl = (s: string) => Math.round((s.length - (s.indexOf(',') + 1)) * 0.75)

/**
 * Las fotos de cámara llegan sin comprimir (~2,3 MB cada una) y una visita trae
 * decenas: embebidas tal cual el PDF se va sobre los 100 MB. Se reescalan.
 *
 * Pero comprimir cuesta caro: `toDataURL` es SÍNCRONO y con 35 fotos dejaba la
 * pestaña congelada varios minutos — el técnico creía que la app se colgó, y el
 * timeout de seguridad ni siquiera saltaba porque el hilo estaba tomado. Así
 * que: lo que ya viene liviano (WhatsApp deja ~200 KB) pasa directo sin tocar
 * canvas, y lo que hay que comprimir se hace con OffscreenCanvas, que sí es
 * asíncrono. react-pdf, medido, arma el documento en ~1 s: nunca fue el cuello.
 */
const LIVIANA_BYTES = 500_000

async function aDataUrlComprimida(
  url: string | null | undefined, maxPx = 1400, calidad = 0.72,
): Promise<string | null> {
  const original = await aDataUrl(url, 20_000)
  if (!original) return null
  if (pesoDataUrl(original) <= LIVIANA_BYTES) return original

  let bitmap: ImageBitmap | null = null
  try {
    const blob = await (await fetch(original)).blob()
    bitmap = await createImageBitmap(blob)
    const escala = Math.min(1, maxPx / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * escala))
    const h = Math.max(1, Math.round(bitmap.height * escala))

    if (typeof OffscreenCanvas !== 'undefined') {
      const cv = new OffscreenCanvas(w, h)
      const ctx = cv.getContext('2d')
      if (!ctx) return original
      ctx.drawImage(bitmap, 0, 0, w, h)
      const out = await cv.convertToBlob({ type: 'image/jpeg', quality: calidad })
      return await new Promise<string>((resolve) => {
        const fr = new FileReader()
        fr.onload = () => resolve(fr.result as string)
        fr.onerror = () => resolve(original)
        fr.readAsDataURL(out)
      })
    }

    // Sin OffscreenCanvas (Safari antiguo): canvas normal, asumiendo el bloqueo.
    const cv = document.createElement('canvas')
    cv.width = w; cv.height = h
    const ctx = cv.getContext('2d')
    if (!ctx) return original
    ctx.drawImage(bitmap, 0, 0, w, h)
    return cv.toDataURL('image/jpeg', calidad)
  } catch {
    return original   // si el canvas falla, mejor pesada que ausente
  } finally {
    bitmap?.close()
  }
}

/**
 * Descarga en paralelo con tope: 40 fotos de una vez tumban el teléfono. Entre
 * foto y foto se cede el hilo, para que la pantalla siga respondiendo mientras
 * se arma el informe.
 */
async function enLotes<T, R>(
  xs: T[], n: number, fn: (x: T) => Promise<R>, avance?: (hechas: number, total: number) => void,
): Promise<R[]> {
  const out: R[] = new Array(xs.length)
  let i = 0, hechas = 0
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => {
    while (i < xs.length) {
      const k = i++
      out[k] = await fn(xs[k])
      avance?.(++hechas, xs.length)
      await new Promise((r) => setTimeout(r, 0))
    }
  }))
  return out
}

// Genera el informe (formato según tipo de servicio), lo sube al bucket
// documentos/enex-informes y guarda la URL en la ejecución. Devuelve la URL.
export async function generarYGuardarInformeEnex(
  ejecucionId: string,
  onAvance?: (hechas: number, total: number) => void,
): Promise<string> {
  const { reporte, items, requerimientos, seguridad } = await getEjecucionReporte(ejecucionId)
  if (!reporte) throw new Error('Ejecución no encontrada')

  // Cerrado con el certificado en papel firmado: ese PDF es el informe oficial.
  // Rehacerlo dejaría un certificado digital vacío en lugar del que firmó ESM.
  if (esCertificadoPdf(reporte.firma_mandante_url)) {
    const firmado = reporte.firma_mandante_url!
    if (reporte.informe_pdf_url !== firmado) {
      const { error } = await supabase.rpc('rpc_enex_guardar_informe_pdf', { p_ejecucion_id: ejecucionId, p_url: firmado })
      if (error) throw error
    }
    return firmado
  }

  // Pre-cargar imágenes como data URLs (logo, firmas, fotos de ítems, evidencias)
  const logoUrl = await aDataUrl(`${window.location.origin}/images/logo_empresa_2.png`)
  reporte.firma_tecnico_url = await aDataUrl(reporte.firma_tecnico_url)
  reporte.firma_mandante_url = await aDataUrl(reporte.firma_mandante_url)

  // [MIG265] Las galerías también: react-pdf necesita data URLs. Se resuelven
  // todas juntas (antes era una tras otra: con 40 fotos se iba al timeout).
  type Slot = { set: (v: string | null) => void; url: string; hoja?: boolean }
  const slots: Slot[] = []
  for (const it of items) {
    if (it.foto_url) slots.push({ url: it.foto_url, set: (v) => { it.foto_url = v } })
    for (const campo of ['fotos_antes', 'fotos_despues'] as const) {
      const arr = it[campo]
      if (!arr?.length) continue
      const resueltas: (string | null)[] = new Array(arr.length)
      // La hoja de calibración en papel va con más resolución: se lee escrita a mano.
      const hoja = it.item?.codigo === 'REG.PAPEL'
      arr.forEach((u, k) => slots.push({ url: u, hoja, set: (v) => { resueltas[k] = v } }))
      // El array final se arma después de resolver todos los slots.
      ;(it as unknown as Record<string, unknown>)[`__${campo}`] = resueltas
    }
  }
  const evidResueltas: (string | null)[] = new Array((reporte.evidencia_urls ?? []).length)
  ;(reporte.evidencia_urls ?? []).forEach((u, k) => slots.push({ url: u, set: (v) => { evidResueltas[k] = v } }))

  await enLotes(slots, 4, async (s) => s.set(await (s.hoja ? aDataUrlComprimida(s.url, 2200, 0.8) : aDataUrlComprimida(s.url))), onAvance)

  for (const it of items) {
    for (const campo of ['fotos_antes', 'fotos_despues'] as const) {
      const pend = (it as unknown as Record<string, unknown>)[`__${campo}`] as (string | null)[] | undefined
      if (pend) {
        it[campo] = pend.filter(Boolean) as string[]
        delete (it as unknown as Record<string, unknown>)[`__${campo}`]
      }
    }
  }
  reporte.evidencia_urls = evidResueltas.filter(Boolean) as string[]

  const esCalibracion = reporte.programacion?.tipo_servicio === 'calibracion'
  const doc = esCalibracion
    ? <CertificadoCalibracion reporte={reporte} items={items} logoUrl={logoUrl ?? ''} reqs={requerimientos} />
    : <OtMantenimiento reporte={reporte} items={items} logoUrl={logoUrl ?? ''} reqs={requerimientos} seguridad={seguridad} />
  // Timeout de seguridad: si react-pdf se cuelga, avisar en vez de esperar eterno.
  // Un anexo de decenas de fotos toma su tiempo, de ahí el margen amplio.
  const blob = await Promise.race([
    pdf(doc).toBlob(),
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('La generación del PDF tardó demasiado — reintenta')), 120_000)),
  ])

  const fecha = (reporte.fecha_ejecucion ?? new Date().toISOString()).slice(0, 10)
  const nombre = esCalibracion ? 'certificado-calibracion' : 'ot-mantenimiento'
  // Nombre único por generación (sin upsert: el x-upsert de Storage exige
  // políticas extra y falla con RLS; además así queda histórico de versiones).
  const num = reporte.numero_servicio ? `${reporte.numero_servicio}_` : ''
  const path = `enex-informes/${fecha.slice(0, 4)}/${num}${nombre}_${fecha}_${ejecucionId}_${Date.now()}.pdf`
  const { error } = await supabase.storage.from('documentos').upload(path, blob, {
    contentType: 'application/pdf', upsert: false,
  })
  if (error) throw error
  const url = supabase.storage.from('documentos').getPublicUrl(path).data.publicUrl

  const { error: e2 } = await supabase.rpc('rpc_enex_guardar_informe_pdf', {
    p_ejecucion_id: ejecucionId, p_url: url,
  })
  if (e2) throw e2
  return url
}
