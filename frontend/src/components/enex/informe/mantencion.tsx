// Informe de mantención ENEX/ESM. Reemplaza a la «OT Mantenimiento intermedio»
// con forma de planilla: mismo contenido de la pauta, contado como lo lee un
// supervisor de faena. Orden: resultado → seguridad → trabajo con fotos →
// pauta completa → cierre y acciones → firmas → registro fotográfico.

import { Document, Text, View } from '@react-pdf/renderer'
import { labelServicio } from '@/lib/enex-servicio'
import type { EnexReporteItem, EnexReporteSeguridad } from '@/lib/services/enex'
import {
  cuadrillaDe, esMalo, fmtDuracion, fmtFecha, fmtHora, horarioDe, observacionUtil, parrafoResumen,
  resumenMantencion, sinMandante, soloHora, textoEnergias, txt, type Datos, type Foto,
} from './datos'
import {
  Ficha, Firmas, Grilla, Hoja, Indicadores, MARCA, Recuadro, S, Seccion, Tabla, TablaAcciones, Titulo,
  altoPrimeraFila, colorTono, filasDeActividades, type Actividad,
} from './piezas'

const FOTOS_PORTADA = 3
const RESULTADO: Record<string, string> = { ok: 'Bueno', no_ok: 'Malo', na: 'No aplica', si: 'Sí', no: 'No' }

const medicion = (i: EnexReporteItem) =>
  i.valor_medicion != null ? `${i.valor_medicion.toLocaleString('es-CL')} ${i.item?.unidad ?? ''}`.trim() : ''

function estadoDe(i: EnexReporteItem): Pick<Actividad, 'estado' | 'tono'> {
  if (esMalo(i)) return { estado: medicion(i) ? `No conforme, medición ${medicion(i)}` : 'No conforme', tono: 'malo' }
  if (medicion(i)) return { estado: `Medición ${medicion(i)}`, tono: 'ok' }
  if (i.resultado === 'na') return { estado: 'No aplica', tono: 'aviso' }
  return i.resultado ? { estado: 'Conforme', tono: 'ok' } : { estado: 'Registrada', tono: 'aviso' }
}

const aTarjeta = (i: EnexReporteItem): Actividad => ({
  id: i.id, titulo: i.item?.descripcion ?? '', antes: i.fotos_antes ?? [], despues: i.fotos_despues ?? [],
  texto: observacionUtil(i.observacion), ...estadoDe(i),
})

/** Portada: vista general si hay; si no, el bloqueo y cómo quedó el trabajo. */
function fotosPortada(r: ReturnType<typeof resumenMantencion>): Foto[] {
  const trabajo = r.conFotos.map((i) => ({ url: i.fotos_despues?.[0] ?? i.fotos_antes![0], titulo: i.item?.descripcion ?? '' }))
  const candidatas = [...r.registro.slice(0, 1), ...r.fotosSeguridad.slice(0, 1), ...trabajo, ...r.registro.slice(1)]
  return candidatas.length >= FOTOS_PORTADA
    ? candidatas.slice(0, FOTOS_PORTADA).map((f) => ({ url: f.url, titulo: '', texto: f.titulo })) : []
}

function vistoBueno(s: EnexReporteSeguridad): string {
  if (s.estado === 'omitido') return 'Inicio seguro opcional en esta faena: no se solicitó'
  if (s.estado === 'rechazado') return 'Rechazado'
  if (s.estado === 'aprobado' && !s.decidido_at) return 'Aprobado, sin hora registrada'
  if (!s.decidido_at || !['aprobado', 'cerrado'].includes(s.estado)) return 'Solicitado, sin respuesta registrada'
  return `Aprobado${s.aprobador ? ` por ${s.aprobador}` : ''} el ${fmtFecha(s.decidido_at)} a las ${fmtHora(s.decidido_at)} hrs`
}

function Seguridad({ s, fotos }: { s: EnexReporteSeguridad; fotos: Foto[] }) {
  return (
    <Seccion titulo="Seguridad antes de intervenir">
      <Ficha datos={[
        ['Tarea', s.tarea?.replace(/\s+/g, ' ')],
        ['Control de energías', textoEnergias(s)],
        ['Controles críticos (EDC)', s.controles > 0 ? `${s.controles} controles revisados antes de comenzar` : ''],
        ['Análisis de riesgo (ART)', s.art?.replace(/\s+/g, ' ')],
        ['Visto bueno de inicio', vistoBueno(s)],
      ]} />
      {fotos.length > 0 && (
        <View style={{ marginTop: 10 }}>
          <Grilla fotos={fotos} porFila={fotos.length === 4 ? 4 : 3} alto={fotos.length === 4 ? 150 : 190} />
        </View>
      )}
    </Seccion>
  )
}

function PautaCompleta({ actividades }: { actividades: EnexReporteItem[] }) {
  const bloques = Array.from(new Set(actividades.map((i) => i.item?.bloque ?? '')))
  return (
    <Seccion titulo="Pauta de mantenimiento" nota="Actividades registradas en la visita, con su resultado.">
      {bloques.map((b) => (
        <View key={b} style={{ marginBottom: 8 }}>
          <Tabla anchos={[50, 15, 35]} centrar={[1]} cabeza={[b.replace(/^\d+\.\s*/, ''), 'Estado', 'Observación']}
            filas={actividades.filter((i) => (i.item?.bloque ?? '') === b).map((i) => {
              const sinHacer = i.resultado === 'na' || (!i.resultado && i.valor_medicion == null)
              return [
                i.item?.descripcion ?? '',
                {
                  texto: medicion(i) || (RESULTADO[i.resultado ?? ''] ?? ''), negrita: true,
                  color: esMalo(i) ? colorTono('malo') : sinHacer ? MARCA.grisClaro : colorTono('ok'),
                },
                { texto: observacionUtil(i.observacion) || (sinHacer ? '' : 'Sin observaciones'), color: MARCA.gris },
              ]
            })} />
        </View>
      ))}
    </Seccion>
  )
}

export function OtMantenimiento(d: Datos) {
  const { reporte, items, logoUrl, seguridad = null } = d
  const r = resumenMantencion(d)
  const tipo = reporte.programacion?.tipo_servicio
  // [MIG790] OT de emergencia: mismo informe, con quién la pidió y qué se encontró.
  const esOt = tipo === 'ot_emergencia'
  const portada = fotosPortada(r)
  // El cronómetro de la app solo va si el técnico no declaró sus horas: los dos
  // juntos se contradicen cuando el registro se llenó después del trabajo.
  const horasDeclaradas = !!soloHora(txt(items, 'DS.HORA_INI')) && !!soloHora(txt(items, 'DS.HORA_FIN'))
  // Una foto general que ya está en la portada no necesita una hoja para ella sola.
  const hojaRegistro = r.registro.length > (portada.length > 0 ? 1 : 0)
  const actividades = r.conFotos.map(aTarjeta)
  const tarjetas = filasDeActividades(actividades)
  const hoja = { reporte, logoUrl, antetitulo: 'Informe técnico de terreno' }
  const responsable = sinMandante(reporte.tecnico_nombre ?? reporte.ejecutor ?? '')

  return (
    <Document title={`Informe ${reporte.numero_servicio ?? ''} · ${r.inst?.nombre ?? ''}`} author="Pillado y Cía. Ltda." subject="Contrato ENEX / ESM">
      <Hoja {...hoja}>
        <Titulo bajada={[r.inst?.nombre, r.inst?.faena?.nombre && `Faena ${r.inst.faena.nombre}`, 'Contratista Pillado', 'Mandante ESM / ENEX']}>
          {esOt ? 'Orden de trabajo de emergencia' : tipo === 'obra_civil' ? labelServicio(tipo) : `Mantenimiento de instalación${r.inst?.tipo === 'semimovil' ? ' semimóvil' : ''}`}
        </Titulo>
        {portada.length > 0 && <Grilla fotos={portada} porFila={FOTOS_PORTADA} alto={185} />}
        <Recuadro {...r.dictamen} />
        <Text style={[S.parrafo, { marginTop: 10 }]}>{parrafoResumen(d)}</Text>
        <Indicadores datos={[
          { valor: String(r.trabajadas.length), rotulo: 'Actividades intervenidas' },
          { valor: String(r.conformes.length), rotulo: 'Conformes', tono: 'ok' },
          { valor: String(r.noConformes.length), rotulo: 'No conformes', tono: r.noConformes.length ? 'malo' : undefined },
          { valor: String(r.totalFotos), rotulo: 'Fotos de evidencia' },
        ]} />

        <Seccion titulo="Datos del servicio">
          <Ficha datos={[
            ['Instalación', [r.inst?.nombre, r.inst?.patente].filter(Boolean).join(' · ')],
            ['Pedida por (ESM)', esOt ? observacionUtil(txt(items, 'DS.SOLICITANTE')) : ''],
            [esOt ? 'Qué pidió ESM' : 'Motivo del servicio', observacionUtil(txt(items, 'DS.MOTIVO')) || labelServicio(tipo)],
            ['Lo que se encontró', esOt ? observacionUtil(txt(items, 'DS.HALLAZGO')) : ''],
            ['Tarifa', esOt ? 'Emergencia: fuera del programa del contrato, se cobra aparte' : ''],
            ['Fecha y horario', [fmtFecha(reporte.fecha_ejecucion), horarioDe(items, reporte)].filter(Boolean).join(' · ')],
            ['Tiempo registrado en la app', horasDeclaradas ? '' : fmtDuracion(reporte.duracion_segundos)],
            ['Medidor', ['DS.MED_EQUIPO', 'DS.MED_MARCA', 'DS.MED_SERIE'].map((c) => observacionUtil(txt(items, c))).filter(Boolean).join(' · ')],
            ['Pauta aplicada', reporte.pauta ? `${reporte.pauta.codigo ? `${reporte.pauta.codigo} · ` : ''}${reporte.pauta.nombre}${reporte.pauta.version ? ` · versión ${reporte.pauta.version}` : ''}` : ''],
            ['Cuadrilla', cuadrillaDe(items, seguridad)],
            ['Responsable en terreno', responsable],
          ]} />
        </Seccion>

        {seguridad && <Seguridad s={seguridad} fotos={r.fotosSeguridad} />}
        {tarjetas.length > 0 && (
          <Seccion titulo="Trabajo realizado" aire={altoPrimeraFila(actividades)}
            nota={r.sinUnaFoto > 0 ? `${r.sinUnaFoto} de ${r.trabajadas.length} actividades no tienen foto del antes o del después.` : undefined}>
            {tarjetas}
          </Seccion>
        )}
        {r.actividades.length > 0 && <PautaCompleta actividades={r.actividades} />}

        <Seccion titulo="Cierre y acciones">
          {r.acciones.length > 0
            ? <TablaAcciones acciones={r.acciones} />
            : <Text style={S.parrafo}>Sin acciones pendientes: no se registraron hallazgos, observaciones ni requerimientos en la visita.</Text>}
          {r.pedidos > 0 && (
            <Text style={[S.parrafo, { fontSize: 8, marginTop: 6 }]}>
              Requerimientos a la espera de resolución del mandante: {r.pedidos}. Al firmar este informe, ESM / ENEX los da por informados.
            </Text>
          )}
        </Seccion>

        <Firmas firmas={[
          { url: reporte.firma_tecnico_url, nombre: responsable, cargo: 'Responsable en terreno · Pillado y Cía. Ltda.', fecha: reporte.fin_at },
          { url: reporte.firma_mandante_url, nombre: reporte.firmante_mandante_nombre, cargo: 'Revisado y recibido por · ESM / ENEX', fecha: reporte.firmante_mandante_at },
        ]} />
      </Hoja>

      {/* En hoja propia: intercalado con el cuerpo react-pdf dejaba fichas en blanco. */}
      {hojaRegistro && (
        <Hoja {...hoja}>
          <Titulo bajada={[r.inst?.nombre, fmtFecha(reporte.fecha_ejecucion), `${r.registro.length} foto${r.registro.length > 1 ? 's' : ''}`]}>Registro fotográfico</Titulo>
          <Grilla porFila={3} alto={190} fotos={r.registro.map((f, k) => ({ url: f.url, titulo: `Foto ${k + 1}`, texto: f.titulo }))} />
        </Hoja>
      )}
    </Document>
  )
}
