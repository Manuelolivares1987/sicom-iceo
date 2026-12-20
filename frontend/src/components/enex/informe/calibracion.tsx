// Certificado de calibración ENEX/ESM (NCh1436 · PN.OM.DM.MN.F.01) con la marca
// Pillado: resultado primero, tabla de corridas, rango de aceptación,
// identificación y sellos y, si el mandante exigió papel, las hojas como anexo.

import { Document, Image, Text, View } from '@react-pdf/renderer'
import type { EnexReporteItem } from '@/lib/services/enex'
import {
  EMP, accionDeRequerimiento, corridasDe, promediables, esActividad, fmtFecha, litros, num, observacionUtil, porCodigo, porciento,
  sinMandante, tieneFotos, txt, type Corrida, type Datos, type Dictamen,
} from './datos'
import {
  ANCHO, Ficha, Firmas, Grilla, Hoja, MARCA, Recuadro, S, Seccion, Tabla, TablaAcciones, Titulo, colorTono,
} from './piezas'

const RES: Record<string, string> = { ok: 'Conforme', no_ok: 'No conforme', na: 'No aplica', si: 'Sí', no: 'No' }

export function dictamenCalibracion(corridas: Corrida[], hojas: number, items: EnexReporteItem[] = []): Dictamen {
  const fallas = items.filter((i) => (i.item?.codigo === 'CIE.SELLOS_OK' || i.item?.codigo?.startsWith('SEG.')) && (i.resultado === 'no_ok' || i.resultado === 'no'))
  const incompletas = [1, 2, 3, 4, 5, 6].filter((n) => (num(items, `C${n}.MED`) == null) !== (num(items, `C${n}.PAT`) == null))
  const malas = corridas.filter((c) => !c.cumple).length
  if (!corridas.length) return hojas > 0
    ? { titulo: 'Calibración registrada en papel', tono: 'aviso', detalle: `El resultado está en el certificado en papel llenado en terreno, adjunto como anexo (${hojas} hoja${hojas > 1 ? 's' : ''}).` }
    : { titulo: 'Sin mediciones registradas', tono: 'aviso', detalle: 'La visita no tiene corridas de medidor contra patrón.' }
  if (malas) return {
    titulo: 'Medidor fuera de tolerancia', tono: 'malo',
    detalle: `${malas} de ${corridas.length} pruebas superaron el error máximo permitido de ±0,5 %.`,
  }
  if (fallas.length || incompletas.length) return {
    titulo: 'Volumen conforme, con observaciones', tono: 'aviso',
    detalle: [
      `${corridas.length} prueba${corridas.length > 1 ? 's' : ''} dentro de la tolerancia de ±0,5 %.`,
      fallas.length ? `No conforme: ${fallas.map((i) => i.item?.descripcion).join('; ')}.` : '',
      incompletas.length ? `Sin lectura completa: prueba ${incompletas.join(', ')}.` : '',
    ].filter(Boolean).join(' '),
  }
  const peor = Math.max(...corridas.map((c) => Math.abs(c.pct)))
  return {
    titulo: corridas.length === 1 ? 'Medidor conforme en la prueba' : `Medidor conforme en las ${corridas.length} pruebas`, tono: 'ok',
    detalle: `La mayor desviación fue de ${porciento(peor).replace('+', '')}, dentro de la tolerancia de ±0,5 %.`,
  }
}

const promedio = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length

function Resultados({ corridas }: { corridas: Corrida[] }) {
  const conPromedio = promediables(corridas)
  const pct = promedio(corridas.map((c) => c.pct))
  const celda = (p: number, cumple: boolean) => ({ texto: porciento(p), negrita: true, color: colorTono(cumple ? 'ok' : 'malo') })
  return (
    <Seccion titulo="Resultados de la verificación volumétrica">
      <Tabla anchos={[18, 20, 20, 20, 22]} centrar={[1, 2, 3, 4]} cabeza={['Prueba', 'Medidor', 'Patrón', 'Diferencia', 'Desviación']}
        resaltarUltima={conPromedio}
        filas={[
          ...corridas.map((c) => [String(c.n), `${litros(c.med, 2)} L`, `${litros(c.pat, 2)} L`, `${litros(c.difMl, 0)} mL`, celda(c.pct, c.cumple)]),
          ...(conPromedio ? [['Promedio', `${litros(promedio(corridas.map((c) => c.med)), 2)} L`, `${litros(promedio(corridas.map((c) => c.pat)), 2)} L`,
            `${litros(promedio(corridas.map((c) => c.difMl)), 0)} mL`, celda(pct, Math.abs(pct) <= EMP)]] : []),
        ]} />
      <Rango corridas={corridas} />
    </Seccion>
  )
}

/** Recta de aceptación en %: la zona verde es ±0,5 %; cada punto, una prueba. */
function Rango({ corridas }: { corridas: Corrida[] }) {
  const tope = Math.max(0.7, ...corridas.map((c) => Math.abs(c.pct) * 1.15))
  const x = (p: number) => ((p + tope) / (2 * tope)) * ANCHO
  const rotulo = (p: number, t: string) => (
    <Text style={{ position: 'absolute', top: 24, left: x(p) - 35, width: 70, textAlign: 'center', fontSize: 8, color: MARCA.gris }}>{t}</Text>
  )
  return (
    <View style={{ marginTop: 14 }} wrap={false}>
      <Text style={{ fontSize: 9.5, fontFamily: 'Helvetica-Bold' }}>Rango de aceptación (cada punto es una prueba)</Text>
      <View style={{ height: 38, width: ANCHO, marginTop: 4 }}>
        <View style={{ position: 'absolute', top: 13, left: 0, width: ANCHO, height: 1.5, backgroundColor: MARCA.linea }} />
        <View style={{ position: 'absolute', top: 12, left: x(-EMP), width: x(EMP) - x(-EMP), height: 3.5, backgroundColor: MARCA.verde }} />
        {[-EMP, 0, EMP].map((p) => <View key={p} style={{ position: 'absolute', top: 7, left: x(p) - 0.5, width: 1, height: 13, backgroundColor: MARCA.negro }} />)}
        {corridas.map((c) => (
          <View key={c.n} style={{ position: 'absolute', top: 9, left: x(c.pct) - 4.5, width: 9, height: 9, borderRadius: 4.5, backgroundColor: c.cumple ? MARCA.naranjo : '#C62828' }} />
        ))}
        {rotulo(-EMP, '-0,5 %')}{rotulo(0, '0 %')}{rotulo(EMP, '+0,5 %')}
      </View>
    </View>
  )
}

const valorDe = (i?: EnexReporteItem) => RES[i?.resultado ?? ''] ?? ''

export function CertificadoCalibracion({ reporte, items, logoUrl, reqs = [] }: Datos) {
  const inst = reporte.programacion?.instalacion
  const corridas = corridasDe(items)
  // [MIG776] Calibración en papel (exigencia del mandante): el registro son las
  // fotos de las hojas. Si la oficina además digita las lecturas, salen arriba.
  const hojas = porCodigo(items, 'REG.PAPEL')?.fotos_despues ?? []
  const seguridad = items.filter((i) => i.item?.codigo?.startsWith('SEG.') && i.resultado)
  const obs = [observacionUtil(txt(items, 'CIE.OBS')), observacionUtil(reporte.observacion)].filter(Boolean).join(' · ')
  const fotos = items.filter((i) => esActividad(i) && tieneFotos(i)).flatMap((i) => [
    ...(i.fotos_antes ?? []).map((url) => ({ url, titulo: i.item?.descripcion ?? '', texto: 'Antes' })),
    ...(i.fotos_despues ?? []).map((url) => ({ url, titulo: i.item?.descripcion ?? '', texto: 'Después' })),
  ])
  const enLitros = (codigo: string) => { const v = num(items, codigo); return v != null ? `${litros(v)} L` : '' }
  const hoja = { reporte, logoUrl, antetitulo: 'Certificado de verificación de volúmenes' }

  return (
    <Document title={`Certificado ${reporte.numero_servicio ?? ''} · ${inst?.nombre ?? ''}`} author="Pillado y Cía. Ltda." subject="Verificación de volúmenes NCh1436 · PN.OM.DM.MN.F.01">
      <Hoja {...hoja}>
        <Titulo bajada={[inst?.nombre, inst?.faena?.nombre && `Faena ${inst.faena.nombre}`, 'Contratista Pillado', 'Mandante ESM / ENEX']}>Calibración de medidores</Titulo>
        <Recuadro {...dictamenCalibracion(corridas, hojas.length, items)} />
        {corridas.length > 0 && <Resultados corridas={corridas} />}

        <Seccion titulo="Identificación y sellos">
          <Ficha datos={[
            ['Instalación', [inst?.nombre, inst?.patente].filter(Boolean).join(' · ')],
            ['Fecha de verificación', fmtFecha(reporte.fecha_ejecucion)],
            ['Surtidor / boca', txt(items, 'ID.SURTIDOR')],
            ['Modelo medidor / N.º de serie', txt(items, 'ID.MODELO')],
            ['Combustible', txt(items, 'ID.COMBUSTIBLE')],
            ['Tanque N.º', txt(items, 'ID.TANQUE')],
            ['Totalizador inicial', enLitros('TOT.INI')],
            ['Totalizador final', enLitros('TOT.FIN')],
            ['Litros recirculados', enLitros('TOT.REC')],
            ['Sello de ajuste N.º', txt(items, 'ID.SELLO_AJUSTE')],
            ['Sellos del cabezal N.º', txt(items, 'ID.SELLOS_CAB')],
            ['Sellos cabezal y cuerpo del medidor', txt(items, 'ID.SELLOS_CPO')],
            ['Inspección de sellos', valorDe(porCodigo(items, 'CIE.SELLOS_OK'))],
            ['Sello nuevo instalado N.º', txt(items, 'CIE.SELLO_NVO')],
            ['Ajuste del medidor', txt(items, 'CIE.AJUSTE')],
          ]} />
        </Seccion>

        {seguridad.length > 0 && (
          <Seccion titulo="Verificación previa">
            <Tabla anchos={[78, 22]} centrar={[1]} cabeza={['Control', 'Estado']} filas={seguridad.map((i) => [
              i.item?.descripcion ?? '',
              { texto: valorDe(i), negrita: true, color: i.resultado === 'no_ok' ? colorTono('malo') : i.resultado === 'na' ? MARCA.grisClaro : colorTono('ok') },
            ])} />
          </Seccion>
        )}

        {(obs || reqs.length > 0) && (
          <Seccion titulo="Observaciones y acciones">
            {obs ? <Text style={[S.parrafo, { marginBottom: 6 }]}>{obs}</Text> : null}
            {reqs.length > 0 && <TablaAcciones acciones={reqs.map(accionDeRequerimiento)} />}
          </Seccion>
        )}

        {/* Juntos: las firmas nunca quedan solas en una hoja. */}
        <View wrap={false}>
        <Text style={{ fontSize: 7.5, color: MARCA.gris, marginTop: 10 }}>
          Criterio técnico: NCh1436. Formato PN.OM.DM.MN.F.01 «Movimientos internos en minería», control de sellos. Error máximo permitido: ±0,5 %.
        </Text>
        <Firmas firmas={[
          { url: reporte.firma_tecnico_url, nombre: sinMandante(reporte.tecnico_nombre ?? reporte.ejecutor ?? ''), cargo: 'Verificación realizada por · Pillado', fecha: reporte.fin_at },
          { cargo: 'Supervisor a cargo del proceso' },
          { url: reporte.firma_mandante_url, nombre: reporte.firmante_mandante_nombre, cargo: 'Representante del cliente', fecha: reporte.firmante_mandante_at },
        ]} />
        </View>
      </Hoja>

      {fotos.length > 0 && (
        <Hoja {...hoja}>
          <Titulo bajada={[inst?.nombre, fmtFecha(reporte.fecha_ejecucion)]}>Registro fotográfico</Titulo>
          <Grilla fotos={fotos} porFila={3} alto={190} />
        </Hoja>
      )}
      {hojas.map((u, k) => (
        <Hoja key={k} {...hoja}>
          <Titulo bajada={['Pillado', inst?.nombre, `Verificación del ${fmtFecha(reporte.fecha_ejecucion)}`, hojas.length > 1 && `Hoja ${k + 1} de ${hojas.length}`]}>Anexo · Certificado en papel</Titulo>
          <Image src={u} style={{ width: ANCHO, height: 560, objectFit: 'contain' }} />
        </Hoja>
      ))}
    </Document>
  )
}
