// Piezas visuales del informe ENEX con la marca Pillado (manual de normas:
// naranjo #FF6A00, verde #00953A, negro #232121 y sus grises). Una sola fuente
// de estilo para mantención y calibración.

import type { ReactNode } from 'react'
import { Font, Page, Text, View, Image, StyleSheet } from '@react-pdf/renderer'
import type { EnexReporte } from '@/lib/services/enex'
import { fechaLarga, fmtFecha, fmtHora, type Accion, type Dictamen, type Foto, type Tono } from './datos'

export const MARCA = {
  naranjo: '#FF6A00', naranjoTexto: '#B84A00', verde: '#00953A', verdeTexto: '#00712C', negro: '#232121',
  gris: '#5A5858', grisClaro: '#757373', linea: '#D9D8D8', fondo: '#F4F4F4',
}
const TONOS: Record<Tono, { fondo: string; borde: string; texto: string }> = {
  ok: { fondo: '#E9F6EE', borde: MARCA.verde, texto: MARCA.verdeTexto },
  aviso: { fondo: '#FFF2E8', borde: MARCA.naranjo, texto: MARCA.naranjoTexto },
  malo: { fondo: '#FDECEA', borde: '#C62828', texto: '#A31515' },
}
export const colorTono = (t: Tono) => TONOS[t].texto

// react-pdf corta palabras con reglas del inglés («ar-ranque»): se apaga.
Font.registerHyphenationCallback((palabra) => [palabra])

const NEGRITA = 'Helvetica-Bold'
/** Ancho útil de la hoja carta con márgenes de 40. */
export const ANCHO = 532
const SEPARACION = 12
const ANCHO_MEDIA = (ANCHO - SEPARACION) / 2

export const S = StyleSheet.create({
  page: { paddingTop: 98, paddingBottom: 52, paddingHorizontal: 40, fontSize: 9, fontFamily: 'Helvetica', color: MARCA.negro },
  cabecera: { position: 'absolute', top: 0, left: 0, right: 0 },
  // Como la hoja carta del manual: franja naranjo/verde abajo, y el logo sobre
  // blanco (el manual no permite ponerlo en un plano de color).
  franja: { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', height: 7 },
  banda: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    height: 60, marginHorizontal: 40, borderBottomWidth: 0.5, borderBottomColor: MARCA.linea,
  },
  logo: { width: 112, height: 36, objectFit: 'contain' },
  antetitulo: { paddingHorizontal: 40, marginTop: 10, fontSize: 8, fontFamily: NEGRITA, color: MARCA.naranjoTexto },
  pie: {
    position: 'absolute', bottom: 22, left: 40, right: 40, flexDirection: 'row', justifyContent: 'space-between',
    borderTopWidth: 0.5, borderTopColor: MARCA.linea, paddingTop: 7, fontSize: 7, color: MARCA.gris,
  },
  h1: { fontSize: 21, fontFamily: NEGRITA },
  bajada: { fontSize: 9.5, fontFamily: NEGRITA, color: MARCA.gris, marginTop: 5 },
  h2: { fontSize: 12.5, fontFamily: NEGRITA, marginTop: 16, marginBottom: 6 },
  parrafo: { fontSize: 9, lineHeight: 1.45, color: MARCA.gris },
  fila: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: MARCA.linea },
  th: { paddingVertical: 5, paddingHorizontal: 7, fontSize: 8, fontFamily: NEGRITA, color: '#FFFFFF' },
  td: { paddingVertical: 5, paddingHorizontal: 7, fontSize: 8.5, lineHeight: 1.3 },
  negrita: { fontFamily: NEGRITA },
})

/** Reparto exacto de columnas: con % + padding Yoga pisa una celda con la otra. */
export const col = (n: number) => ({ flexGrow: n, flexBasis: 0, flexShrink: 1 })

// ── Hoja ─────────────────────────────────────────────────────────────────────
export function Hoja({ reporte, logoUrl, antetitulo, children }: {
  reporte: EnexReporte; logoUrl: string; antetitulo: string; children: ReactNode
}) {
  const inst = reporte.programacion?.instalacion
  return (
    <Page size="LETTER" style={S.page}>
      <View style={S.cabecera} fixed>
        <View style={S.banda}>
          {logoUrl ? <Image src={logoUrl} style={S.logo} /> : <Text style={S.negrita}>PILLADO EMPRESAS</Text>}
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ fontSize: 9.5, fontFamily: NEGRITA }}>{fechaLarga(reporte.fecha_ejecucion)}</Text>
            <Text style={{ fontSize: 8, color: MARCA.gris, marginTop: 3 }}>
              {[reporte.numero_servicio ? `N.º ${reporte.numero_servicio}` : `Doc. ENEX-${reporte.id.slice(0, 8).toUpperCase()}`, reporte.ot_numero ? `OT ${reporte.ot_numero}` : ''].filter(Boolean).join('  ·  ')}
            </Text>
          </View>
        </View>
        <Text style={S.antetitulo}>{[antetitulo, inst?.nombre, inst?.patente].filter(Boolean).join('   /   ').toUpperCase()}</Text>
      </View>
      {children}
      <View style={S.franja} fixed>
        <View style={[col(1), { backgroundColor: MARCA.naranjo }]} /><View style={[col(1), { backgroundColor: MARCA.verde }]} />
      </View>
      <View style={S.pie} fixed>
        <Text>Pillado y Cía. Ltda.   /   Contrato ENEX-ESM VA_24_068   /   SICOM-ICEO</Text>
        <Text style={S.negrita} render={({ pageNumber, totalPages }) => `${pageNumber}  /  ${totalPages}`} />
      </View>
    </Page>
  )
}

export function Titulo({ children, bajada }: { children: ReactNode; bajada: (string | null | undefined | false)[] }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={S.h1}>{children}</Text>
      <Text style={S.bajada}>{bajada.filter(Boolean).join('   /   ')}</Text>
    </View>
  )
}

/**
 * Sección: el título pide `aire` puntos debajo, para no quedar solo al final de
 * la hoja. El contenido fluye: dentro de un wrap={false}, lo que no cabe en una
 * hoja react-pdf lo recorta y se pierden fotos. Va como fragmento porque
 * minPresenceAhead solo mira a los hermanos dentro del mismo contenedor.
 */
export function Seccion({ titulo, nota, aire = 90, children }: { titulo: string; nota?: string; aire?: number; children: ReactNode }) {
  return (
    <>
      <View wrap={false} minPresenceAhead={aire}>
        <Text style={S.h2}>{titulo}</Text>
        {nota ? <Text style={[S.parrafo, { marginTop: -2, marginBottom: 6 }]}>{nota}</Text> : null}
      </View>
      {children}
    </>
  )
}

export function Recuadro({ titulo, detalle, tono }: Dictamen) {
  const t = TONOS[tono]
  return (
    <View wrap={false} style={{ backgroundColor: t.fondo, borderLeftWidth: 4, borderLeftColor: t.borde, paddingVertical: 9, paddingHorizontal: 11, marginTop: 10 }}>
      <Text style={{ fontSize: 14, fontFamily: NEGRITA, color: t.texto }}>{titulo}</Text>
      {detalle ? <Text style={{ fontSize: 9, marginTop: 5, lineHeight: 1.35 }}>{detalle}</Text> : null}
    </View>
  )
}

export function Indicadores({ datos }: { datos: { valor: string; rotulo: string; tono?: Tono }[] }) {
  return (
    <View style={{ flexDirection: 'row', marginTop: 12 }} wrap={false}>
      {datos.map((d, i) => (
        <View key={d.rotulo} style={[col(1), { borderTopWidth: 1.5, borderTopColor: MARCA.negro, paddingTop: 6, marginRight: i < datos.length - 1 ? 10 : 0 }]}>
          <Text style={{ fontSize: 17, fontFamily: NEGRITA, color: d.tono ? colorTono(d.tono) : MARCA.negro }}>{d.valor}</Text>
          <Text style={{ fontSize: 7.5, color: MARCA.gris, marginTop: 4 }}>{d.rotulo}</Text>
        </View>
      ))}
    </View>
  )
}

/** Ficha de datos en dos columnas; un dato vacío no se imprime. */
export function Ficha({ datos }: { datos: [string, string | null | undefined][] }) {
  const llenos = datos.filter((d): d is [string, string] => !!d[1]?.trim())
  const filas = Array.from({ length: Math.ceil(llenos.length / 2) }, (_, k) => llenos.slice(k * 2, k * 2 + 2))
  return (
    <View>
      {filas.map((f, k) => (
        <View key={k} style={{ flexDirection: 'row' }} wrap={false}>
          {f.map(([rotulo, valor], j) => (
            <View key={rotulo} style={{
              width: f.length === 1 ? ANCHO : ANCHO_MEDIA, marginRight: j === 0 && f.length === 2 ? SEPARACION : 0,
              borderBottomWidth: 0.5, borderBottomColor: MARCA.linea, paddingVertical: 5,
            }}>
              <Text style={{ fontSize: 7.5, color: MARCA.grisClaro }}>{rotulo}</Text>
              <Text style={{ fontSize: 9, marginTop: 2, lineHeight: 1.3 }}>{valor}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}

// ── Tablas ───────────────────────────────────────────────────────────────────
export type Celda = { texto: string; color?: string; negrita?: boolean }
export function Tabla({ anchos, cabeza, filas, centrar = [], resaltarUltima = false }: {
  anchos: number[]; cabeza: string[]; filas: (string | Celda)[][]; centrar?: number[]; resaltarUltima?: boolean
}) {
  const alinear = (k: number) => (centrar.includes(k) ? { textAlign: 'center' as const } : {})
  return (
    <View>
      <View style={{ flexDirection: 'row', backgroundColor: MARCA.negro }} minPresenceAhead={40}>
        {cabeza.map((c, k) => <Text key={k} style={[S.th, col(anchos[k]), alinear(k)]}>{c}</Text>)}
      </View>
      {filas.map((f, i) => {
        const ultima = resaltarUltima && i === filas.length - 1
        return (
          <View key={i} wrap={false} style={[S.fila, { backgroundColor: ultima ? '#E4E3E3' : i % 2 ? MARCA.fondo : '#FFFFFF' }]}>
            {f.map((x, k) => {
              const c: Celda = typeof x === 'string' ? { texto: x } : x
              return (
                <Text key={k} style={[S.td, col(anchos[k]), alinear(k), c.negrita || ultima ? S.negrita : {}, c.color ? { color: c.color } : {}]}>
                  {c.texto || '—'}
                </Text>
              )
            })}
          </View>
        )
      })}
    </View>
  )
}

export function TablaAcciones({ acciones }: { acciones: Accion[] }) {
  return (
    <Tabla anchos={[30, 22, 48]} cabeza={['Equipo o punto', 'Estado en la visita', 'Seguimiento']}
      filas={acciones.map((a) => [
        { texto: a.punto, negrita: true }, { texto: a.estado, negrita: true, color: colorTono(a.tono) }, a.seguimiento,
      ])} />
  )
}

// ── Fotos ────────────────────────────────────────────────────────────────────
function Marco({ url, w, h }: { url: string; w: number; h: number }) {
  return <Image src={url} style={{ width: w, height: h, objectFit: 'cover' }} />
}

/** Fotos en filas iguales con su título debajo. */
export function Grilla({ fotos, porFila, alto }: { fotos: Foto[]; porFila: number; alto: number }) {
  const w = (ANCHO - SEPARACION * (porFila - 1)) / porFila
  const filas = Array.from({ length: Math.ceil(fotos.length / porFila) }, (_, k) => fotos.slice(k * porFila, (k + 1) * porFila))
  return (
    <View>
      {filas.map((fila, k) => (
        <View key={k} wrap={false} style={{ flexDirection: 'row', marginBottom: 12 }}>
          {fila.map((f, j) => (
            <View key={j} style={{ width: w, marginRight: j < porFila - 1 ? SEPARACION : 0 }}>
              <Marco url={f.url} w={w} h={alto} />
              {f.titulo ? <Text style={{ fontSize: 8.5, fontFamily: NEGRITA, marginTop: 5 }}>{f.titulo}</Text> : null}
              {f.texto ? <Text style={[S.parrafo, { fontSize: 8, marginTop: 2 }]}>{f.texto}</Text> : null}
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}

export type Actividad = { id: string; titulo: string; texto: string; estado: string; tono: Tono; antes: string[]; despues: string[] }

const ETIQUETA = { antes: 'Antes', despues: 'Después' } as const

function PieActividad({ a }: { a: Actividad }) {
  return (
    <View style={{ marginTop: 6 }}>
      <Text style={{ fontSize: 10.5, fontFamily: NEGRITA, lineHeight: 1.2 }}>{a.titulo}</Text>
      <Text style={{ fontSize: 8, marginTop: 3, lineHeight: 1.4, color: MARCA.gris }}>
        <Text style={{ fontFamily: NEGRITA, color: colorTono(a.tono) }}>{a.estado}. </Text>{a.texto}
      </Text>
    </View>
  )
}

/** Una sola foto: vertical como sale del teléfono, con el texto al lado. */
function TarjetaUnaFoto({ a }: { a: Actividad }) {
  const ancho = (ANCHO_MEDIA - 4) / 2
  return (
    <View style={{ width: ANCHO_MEDIA, flexDirection: 'row' }}>
      <Marco url={a.antes[0] ?? a.despues[0]} w={ancho} h={150} />
      <View style={{ width: ANCHO_MEDIA - ancho, paddingLeft: 10 }}><PieActividad a={a} /></View>
    </View>
  )
}

/** Media hoja: antes a la izquierda, después a la derecha. */
function TarjetaMedia({ a }: { a: Actividad }) {
  if (a.antes.length + a.despues.length === 1) return <TarjetaUnaFoto a={a} />
  // Con una sola cara de la evidencia, sus fotos ocupan la tarjeta completa.
  const caras = (['antes', 'despues'] as const).filter((c) => a[c].length > 0)
  const porFila = caras.length === 1 ? a[caras[0]].length : 2
  const ancho = (ANCHO_MEDIA - 4 * (porFila - 1)) / porFila
  return (
    <View style={{ width: ANCHO_MEDIA }}>
      <View style={{ flexDirection: 'row' }}>
        {caras.map((c, k) => (
          <View key={c} style={{ marginRight: k < caras.length - 1 ? 4 : 0, flexDirection: caras.length === 1 ? 'row' : 'column' }}>
            {a[c].map((u, i) => (
              <View key={i} style={caras.length === 1 ? { marginRight: i < a[c].length - 1 ? 4 : 0 } : { marginBottom: 4 }}><Marco url={u} w={ancho} h={150} /></View>
            ))}
            {caras.length > 1 ? <Text style={{ fontSize: 7.5, color: MARCA.gris }}>{ETIQUETA[c]}</Text> : null}
          </View>
        ))}
      </View>
      <PieActividad a={a} />
    </View>
  )
}

/** Muchas fotos: ancho completo, cuatro por fila, cada una con su etiqueta. */
function TarjetaCompleta({ a }: { a: Actividad }) {
  const fotos = (['antes', 'despues'] as const).flatMap((c) => a[c].map((url, k) => ({ url, titulo: '', texto: `${ETIQUETA[c]} ${k + 1}` })))
  return (
    <View style={{ marginBottom: 8 }}>
      <View style={{ marginBottom: 8 }} wrap={false} minPresenceAhead={150}><PieActividad a={a} /></View>
      <Grilla fotos={fotos} porFila={4} alto={140} />
    </View>
  )
}

const MAX_MEDIA = 3
/** Más texto que esto, en media hoja y con tres fotos apiladas, no cabe en la página. */
const MAX_TEXTO_MEDIA = 400
const cabeEnMedia = (a: Actividad) =>
  Math.max(a.antes.length, a.despues.length) <= MAX_MEDIA && a.texto.length <= MAX_TEXTO_MEDIA

/** Alto aproximado de la primera fila, para que el título no se quede sin ella. */
export function altoPrimeraFila(acts: Actividad[]): number {
  const medias = acts.filter(cabeEnMedia).slice(0, 2)
  const apiladas = Math.max(1, ...medias.filter((a) => a.antes.length > 0 && a.despues.length > 0).map((a) => Math.max(a.antes.length, a.despues.length)))
  return apiladas * 154 + 50
}

export function filasDeActividades(acts: Actividad[]): ReactNode[] {
  const medias = acts.filter(cabeEnMedia), completas = acts.filter((a) => !cabeEnMedia(a))
  const filas = Array.from({ length: Math.ceil(medias.length / 2) }, (_, k) => medias.slice(k * 2, k * 2 + 2))
  return [
    ...filas.map((f, k) => (
      <View key={`m${k}`} wrap={false} style={{ flexDirection: 'row', marginBottom: 14 }}>
        {f.map((a, j) => <View key={a.id} style={{ marginRight: j === 0 ? SEPARACION : 0 }}><TarjetaMedia a={a} /></View>)}
      </View>
    )),
    ...completas.map((a) => <TarjetaCompleta key={a.id} a={a} />),
  ]
}

// ── Firmas ───────────────────────────────────────────────────────────────────
export type Firma = { url?: string | null; nombre?: string | null; cargo: string; fecha?: string | null }
export function Firmas({ firmas }: { firmas: Firma[] }) {
  return (
    <View style={{ flexDirection: 'row', marginTop: 12 }} wrap={false}>
      {firmas.map((f, k) => (
        <View key={f.cargo} style={[col(1), { marginRight: k < firmas.length - 1 ? 20 : 0 }]}>
          <View style={{ height: 50, alignItems: 'center', justifyContent: 'flex-end' }}>
            {f.url ? <Image src={f.url} style={{ width: 140, height: 46, objectFit: 'contain' }} /> : null}
          </View>
          <View style={{ borderTopWidth: 1, borderTopColor: MARCA.negro, paddingTop: 5, alignItems: 'center' }}>
            <Text style={{ fontSize: 9, fontFamily: NEGRITA }}>{f.nombre || ' '}</Text>
            <Text style={{ fontSize: 7.5, color: MARCA.gris, marginTop: 2, textAlign: 'center' }}>{f.cargo}</Text>
            {f.url && f.fecha ? <Text style={{ fontSize: 7.5, color: MARCA.gris, marginTop: 1 }}>{fmtFecha(f.fecha)} · {fmtHora(f.fecha)} hrs</Text> : null}
          </View>
        </View>
      ))}
    </View>
  )
}
