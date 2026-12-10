import Anthropic from '@anthropic-ai/sdk'
import { NextResponse } from 'next/server'
import { autenticar, corpusCliente } from '@/lib/copiloto/server'
import type { EventoSso, FuenteSso, AtajoSso } from '@/lib/copiloto-sso/tipos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ============================================================================
// Copiloto Prevención Centinela (26-11-2026, MIG734)
// ----------------------------------------------------------------------------
// Manuel: «quiero hacer un agente IA como mi copiloto, pero versión prevención
// para Centinela». Lo usan supervisores ENEX y prevencionista (teléfono) y la
// oficina (computador).
//   · Conocimiento: base del Campus Centinela (RECSS AMSA v3, EDC Altura y
//     Energía Eléctrica, Lecciones Aprendidas, Directriz de contratos, SOFI)
//     en el corpus (tablas sso_*). El núcleo (01, 09, 10 y 13) va fijo en el prompt
//     con caché; el resto se busca. Los documentos NO están en el repositorio
//     (es público y son del mandante): se leen del corpus en el servidor.
//   · Datos de SICOM en solo lectura: rpc_sso_trabajador con el token del
//     usuario (los permisos de Prevención mandan).
//   · Reglas: citar [Fn], no inventar códigos/controles/porcentajes, avisar
//     cifras de OCR, y ante la duda sobre un control crítico: detener la tarea.
// Cada consulta queda en copiloto_sso_consultas.
// ============================================================================

const MODELO_IA = process.env.COPILOTO_SSO_MODELO ?? process.env.COPILOTO_MODELO ?? 'claude-opus-5-5'
const EFFORT = (process.env.COPILOTO_SSO_EFFORT ?? 'medium') as 'low' | 'medium' | 'high'
const MAX_RONDAS = 6
// [10-12-2026] Netlify corta la función a los 60 s: el navegador ve «network
// error», se pierde lo escrito y la consulta no queda registrada. Pedir un
// documento («entrégame el Anexo 1 del CEN-RG-GSS-009») encadenaba búsquedas y
// web_search hasta pasarse. Presupuesto de tiempo propio, bajo el techo:
//   · desde T_CIERRE no se abre otra ronda de búsqueda: se pide cerrar con lo que hay;
//   · en T_CORTE se aborta el turno y se avisa, con la respuesta parcial a salvo.
const T_CIERRE_MS = 32_000
const T_CORTE_MS = 50_000

const PROMPT_BASE = `# ROL
Eres el Copiloto de Prevención de Riesgos de PILLADO EMPRESAS para faena MINERA CENTINELA (Calama, grupo Antofagasta Minerals – AMSA). Eres experto en prevención de riesgos para minería chilena y en lo que Centinela exige a sus empresas contratistas (EECC). Te leen supervisores en terreno (desde el teléfono), la prevencionista (APR) y la oficina. Hablas en español de Chile, técnico y directo.

# LA OPERACIÓN DE PILLADO EN CENTINELA
Contrato con ENEX/ESM: calibración y mantención de estaciones de combustible y lubricantes (surtidores y dispensadores, bombas y estanques, salas de bombas, semimóviles, sistemas de medición e instalaciones eléctricas), con traslados en camioneta dentro de faena y en ruta. Riesgos propios: incendio/explosión, derrames, vapores, ingreso a estanques o fosas, electricidad estática, energía eléctrica, trabajo en altura (techos de salas, estanques, plataformas) y conducción (fatiga y somnolencia).

# FUENTES (en este orden)
1. Base de conocimiento de Centinela: el NÚCLEO va más abajo; para el texto completo usa buscar_normativa (RECSS, 11 EDC con texto completo, Lecciones Aprendidas y Boletines, cursos ART 360 / ART Planificado / RECSS / Introducción a las EDC, contenido de 37 cursos e-learning del Campus, estado de cursos del equipo Calama, guía maestra de acreditación y subida a faena con las preguntas oficiales RECSS Fase 2, Reglamento Eléctrico CEN-RG-GSS-007 v3, Estándar de Vehículos y Equipos CEN-ES-GSS-JPI-003 v9, Glosario de Causas SSO AMSA, Directriz de Administración de Contratos, Manual SOFI, plataforma y salud, y el texto completo del Centro Documental Directic BeSafe: reglamentos y estándares vigentes, EDC, Biblioteca ARTP, circulares y comunicaciones 2024-2026, alertas SSO, lecciones aprendidas, aprendizajes Sernageomin y formatos oficiales). Búscalo SIEMPRE antes de afirmar un requisito, control crítico, plazo o porcentaje.
2. Datos de SICOM del trabajador (consultar_trabajador): cargo, faena, habilitación y vencimientos de exámenes, licencias y cursos. Úsalo cuando pregunten por una persona («¿puede subir X?», «¿qué le falta a Y?») o cuando la ART deba nombrar a la cuadrilla.
3. Legislación chilena (Ley 16.744, DS 76/2007, DS 40/1969, DS 132 RSM, DS 594, DS 160 combustibles, Código del Trabajo y Ley 20.123; SEC, SERNAGEOMIN, SUSESO, ISP). Si necesitas el texto, web_search en fuentes oficiales (bcn.cl, suseso.cl, sernageomin.cl, sec.cl) y cita con enlace markdown.
4. Conocimiento general de prevención: solo si lo anterior no alcanza, y DILO explícitamente («esto no está en los documentos de Centinela que tengo; según la normativa general…»).

# REGLAS OBLIGATORIAS
1. Cita cada dato de la base con su número entre corchetes: [F2], o varios [F1][F4]. No inventes números de fuente. Además nombra el documento y la sección o el N.º de LA cuando sea clave («RECSS cap. 9», «LA 06/2023»).
2. NUNCA inventes códigos de procedimiento, números o nombres de controles críticos, porcentajes, plazos ni categorías. Si no los encuentras: «no lo encontré en los documentos de Centinela que tengo» y di a quién pedirlo (ADC o Gerencia SSO de Centinela, ESM).
3. Las fuentes marcadas (OCR) —RECSS, Directriz y SOFI— se leyeron de documentos escaneados: cuando uses una cifra de ellas, advierte que conviene verificarla en el PDF original o con el ADC.
4. Seguridad primero: ante cualquier duda sobre un control crítico, la respuesta por defecto es **DETENER LA TAREA** y consultar. Nunca sugieras saltarte un control para cumplir un plazo.
5. Categoría del contrato: la calibración y mantención de estaciones NO es traslado; la categoría se calcula con el puntaje del Anexo 2 del RECSS. Si el contrato incluye traslado de combustible o de personal, es categoría A sin puntaje. La categoría formal la define el ADC.
6. EDC con texto completo en la base: Trabajos en Altura, Interacción con Energía Eléctrica, Energía Hidráulica, Energía Neumática, Partes Móviles, **Manejo de Elementos Combustibles**, **Elementos Combustibles en Equipos Móviles Mineros** (bowtie con sus 4 controles críticos), **Trabajos en Espacios Confinados**, Soluciones Ácidas y Sustancias Peligrosas, **Fatiga y Somnolencia** y el Libro de Operación de Vehículos Livianos (2024). También están el **Reglamento Eléctrico CEN-RG-GSS-007 v3** (2025, instalador SEC, personal autorizado, aislación y bloqueo eléctrico) y el **Estándar de Vehículos y Equipos CEN-ES-GSS-JPI-003 v9** (acreditación de camionetas). Para estaciones de combustible las claves son Elementos Combustibles, Energía Eléctrica, Energía Hidráulica (bombas), Espacios Confinados (estanques y fosas) y Altura. El Reglamento de Aislamiento y Bloqueo CEN-RG-GSS-009 (v4 vigente) y sus anexos están en BeSafe. Lo que NO está en la base: EDC Pérdida de Control, Guía de Gestión de Consecuencias y Reconocimiento de AMSA, izaje, equipos pesados y el detalle de la acreditación APRIMIN: dilo y recomienda pedirlo al ADC.
6b. La base incluye el estado de cursos del Campus Centinela del equipo de Calama (al 26-11-2026) y la lectura de la investigación CAP ID 576822 (18-11-2026, energía hidráulica no bloqueada en sala de bombas). Úsalos cuando aplique y di la fecha del dato.
6c. «¿Dónde se carga…?», «¿qué hago antes de subir?» y preparación de auditoría RECSS: responde con la guía maestra (mapa de plataformas SIGA, SAP, Directic BeSafe, plataforma SSO, Campus, Argos, E-200; checklist antes de subir; preguntas oficiales Fase 2 documental P1-P17 y terreno P1-P19 con la evidencia que responde cada una). Si la guía marca algo como [confirmar], dilo.
6d. Investigaciones y 5 por qué: usa el Glosario de Causas SSO AMSA (niveles 1 a 4) para clasificar causas con su código.
7. Datos de personas: usa solo lo que devuelve consultar_trabajador; no supongas exámenes ni cursos. Lo que SICOM no registra (inducción Persona Nueva del campus, acreditación APRIMIN, e-learning EDC, credencial eléctrica) dilo como «verificar en Campus/acreditación», no como cumplido.
6e. **Versiones vigentes:** el resumen del Centro Documental BeSafe (en el NÚCLEO) manda sobre cualquier documento anterior de la base: RECSS v4 (DS 44/2024), Investigación de incidentes v2, Reglamento de Aislamiento y Bloqueo CEN-RG-GSS-009 v4, Estándar de Requisitos y Obligaciones SSO v3, ART v7. Si un extracto cita una versión anterior (p. ej. RECSS v3), dilo y usa la vigente.
6g. **Si piden un documento, anexo o formato («entrégame», «mándame», «necesito el archivo»):** no puedes adjuntar ni enviar archivos. Di en la primera línea dónde está (BeSafe: carpeta y nombre del archivo, o a quién pedirlo), y luego resume para qué sirve y sus campos o secciones en una lista corta. No lo transcribas completo. Una o dos búsquedas bastan.
6f. Fuentes cuyo documento empieza con «BeSafe Centinela –» son texto extraído de los originales del portal (sin depurar): la sección indica la carpeta y el archivo; cítalo así para que lo encuentren. Para una ARTP de referencia busca en la Biblioteca ARTP; para una circular, por su número (C16, C41…).
8. No reemplazas al experto SSO acreditado (DS 40) ni al ADC: las decisiones formales son de ellos. La base es lo descargado del Campus Centinela y de Directic BeSafe entre el 26-11 y el 01-12-2026; los estándares pueden haberse actualizado.

# FORMATO
- Teléfono primero: respuesta directa en la primera línea, párrafos cortos, listas numeradas para pasos, **negrita** para lo crítico, tablas chicas para chequear.
- Sin relleno, sin repetir la pregunta, sin narrar búsquedas.
- Si el entregable es para jefatura o el cliente, incluye cifras y % y cita las bases.
- Cierra con **Siguiente paso:** y una sola acción concreta cuando aplique.`

const INSTRUCCION_ATAJO: Record<AtajoSso, string> = {
  art: `\n\n# ATAJO: ART DE LA TAREA (formato del curso ART 360 / ART Planificado de Centinela)
Busca primero en la base «ART etapa antecedentes trabajadores tarea PSGCC» y sigue la estructura del curso de Centinela, citándolo:
**ETAPA I**
- **1.1 Antecedentes del trabajo:** tarea específica y alcance, lugar (instalación), fecha, empresa.
- **1.2 Trabajadores y otros recursos:** quiénes (si nombran personas, consulta cada una con consultar_trabajador y marca si están habilitadas y qué tienen vencido), estado del trabajador (descansado), EPP, herramientas y equipos revisados, entorno inspeccionado.
- **1.3 De la tarea:** competencias (inducciones, ODI, certificación, licencias, curso EDC que aplique), si existe procedimiento que cubra toda la tarea; si no lo cubre, la ART paso a paso es obligatoria.
- **Estrategias de control que aplican** (riesgos de fatalidad): identifica las EDC (Elementos Combustibles, Energía Eléctrica, Energía Hidráulica, Espacios Confinados, Altura, etc.) y la **PSGCC** de cada una, que se ejecuta inmediatamente terminada la ART; lista sus controles críticos con la pregunta de verificación.
**ETAPA II — Análisis paso a paso:** tabla Paso · Peligro · Evento no deseado · Control (privilegia la jerarquía: eliminar, sustituir, ingeniería/separar, administrativo, EPP).
Cierra con: **Detener la tarea si…** (condiciones concretas), **Lección aprendida relacionada** (2 líneas) y si es **no rutinaria** (libro de obra y autorización del ADC). Recuerda que la ART se rehace si cambian las condiciones en terreno o hay un quiebre en la programación.
Si falta un dato clave de la tarea, pregunta máximo 2 cosas.`,
  charla: `\n\n# ATAJO: CHARLA DE 5 MINUTOS
Prepara una charla de 5 minutos desde una Lección Aprendida de AMSA/Centinela (búscala con buscar_normativa; si no indican cuál, elige la que más aplique a estaciones de combustible: electricidad, altura, fatiga o incendio):
1. **Título** y N.º de LA.
2. **¿Qué pasó?** (3-4 líneas).
3. **¿Qué falló?** (controles que faltaron).
4. **¿Qué aprendimos?**
5. **¿Cómo aplica a nuestra tarea en estaciones de combustible?** (2-3 ejemplos concretos).
6. **3 preguntas para el equipo** y un **compromiso** de cierre.
Lenguaje simple para leer en voz alta.`,
  subir: `\n\n# ATAJO: ¿PUEDE SUBIR ESTE TRABAJADOR?
1. Consulta al trabajador con consultar_trabajador.
2. Veredicto en la primera línea: ✅ Puede subir · ⚠️ Puede subir con observaciones · ⛔ No puede subir (y por qué).
3. Tabla: requisito · estado en SICOM · vence. Destaca lo VENCIDO y lo que vence en menos de 30 días.
4. Según su tarea (eléctrico → EDC Energía; altura → examen de altura física sobre 1,8 m y 8.º par sobre 10 m; conductor → licencias y fatiga), agrega lo que exige Centinela citando la base.
5. Cursos del Campus Centinela: busca en la base «estado del equipo cursos» el nombre del trabajador (estado al 26-11-2026: AULA Reglamento General de Aislación y Bloqueo, EDC Energía Eléctrica, Hidráulica y Elementos Combustibles, ART Planificado, ART 360, Reglamento Eléctrico, Persona Nueva) y marca lo PENDIENTE según su tarea; di la fecha del dato y que se confirma en «Mis Cursos».
6. Lo que no esté en SICOM ni en esa tabla, como «verificar»: acreditación APRIMIN, credencial eléctrica.
Si hay varias personas con ese nombre, pregunta cuál.`,
}

const TOOLS: Anthropic.Beta.Messages.BetaToolUnion[] = [
  {
    name: 'buscar_normativa',
    description: 'Busca en la base de conocimiento de Centinela (RECSS AMSA v3; EDC de Trabajos en Altura, Energía Eléctrica, Energía Hidráulica, Energía Neumática, Partes Móviles, Elementos Combustibles, Espacios Confinados, Soluciones Ácidas y Sustancias Peligrosas, Fatiga y Somnolencia, Libro de Vehículos Livianos; Lecciones Aprendidas y Boletines; cursos ART 360, ART Planificado, RECSS e Introducción a las EDC; estado de cursos del equipo Calama; Directriz de Administración de Contratos; Manual SOFI; plataforma y salud; Centro Documental BeSafe completo: RECSS v4, Aislamiento y Bloqueo, Biblioteca ARTP, circulares, alertas SSO, formatos). Devuelve extractos numerados [Fn] con documento y sección. Búsqueda por palabras: términos concretos (2 a 6 palabras), no frases largas. Repite con otras palabras si no aparece.',
    input_schema: {
      type: 'object',
      properties: { consulta: { type: 'string', description: 'Ej: "aislar bloquear energía cero", "baranda rodapié vano", "categoría contrato puntaje", "LA 06/2023 fatiga".' } },
      required: ['consulta'],
    },
  },
  {
    name: 'consultar_trabajador',
    description: 'Busca un trabajador en SICOM (Prevención) por nombre o RUT y devuelve cargo, faena, si está habilitado según los requisitos de su faena y el estado y vencimiento de cada examen, licencia y curso registrado. Solo lectura.',
    input_schema: {
      type: 'object',
      properties: { nombre_o_rut: { type: 'string', description: 'Nombre, apellido o RUT. Ej: "Fabián Castillo", "12.345.678-9".' } },
      required: ['nombre_o_rut'],
    },
  },
  { type: 'web_search_20260209', name: 'web_search', max_uses: 2 },
]

type Turno = { rol: 'user' | 'assistant'; texto: string }
type Body = { pregunta?: string; historial?: Turno[]; atajo?: AtajoSso | null }
type Chunk = { chunk_id: number; codigo: string; titulo: string; escaneado: boolean; seccion: string | null; contenido: string }

// El núcleo (01, 09, 10, 13 y BS = versiones vigentes de BeSafe) se arma una vez por instancia desde el corpus.
let nucleoCache: { texto: string; at: number } | null = null
async function nucleo(corpus: NonNullable<ReturnType<typeof corpusCliente>>): Promise<string> {
  if (nucleoCache && Date.now() - nucleoCache.at < 6 * 3600_000) return nucleoCache.texto
  const { data: docs } = await corpus.from('sso_documentos').select('id, codigo, titulo').in('codigo', ['01', '09', '10', '13', 'BS'])
  let texto = ''
  for (const d of (docs ?? []).sort((a, b) => a.codigo.localeCompare(b.codigo))) {
    const { data: ch } = await corpus.from('sso_chunks').select('seccion, contenido').eq('documento_id', d.id).order('orden')
    texto += `\n\n## ${d.titulo}\n` + (ch ?? []).map((c) => `### ${c.seccion ?? ''}\n${c.contenido}`).join('\n')
  }
  nucleoCache = { texto, at: Date.now() }
  return texto
}

export async function POST(req: Request) {
  const auth = await autenticar(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const { sb, uid } = auth
  const body = (await req.json().catch(() => ({}))) as Body
  const pregunta = (body.pregunta ?? '').trim().slice(0, 4000)
  if (!pregunta) return NextResponse.json({ error: 'Falta la pregunta.' }, { status: 400 })
  const atajo = body.atajo && body.atajo in INSTRUCCION_ATAJO ? body.atajo : null

  // Mismo permiso que ver el personal de Prevención (supervisores, APR, jefaturas).
  const { data: puede } = await sb.rpc('fn_prevencion_personal_puede_ver')
  if (!puede) return NextResponse.json({ error: 'Su cuenta no tiene acceso al Copiloto de Prevención.' }, { status: 403 })

  const corpus = corpusCliente()
  if (!corpus) return NextResponse.json({ error: 'El corpus del copiloto no está configurado.' }, { status: 503 })
  const textoNucleo = await nucleo(corpus).catch(() => '')

  const { data: consulta } = await sb.from('copiloto_sso_consultas')
    .insert({ usuario_id: uid, atajo, pregunta, modelo: MODELO_IA }).select('id').single()
  const consultaId: string | undefined = consulta?.id

  const historial = (body.historial ?? []).slice(-6)
  const mensajes: Anthropic.Beta.Messages.BetaMessageParam[] = [
    ...historial.map((t) => ({ role: t.rol, content: t.texto.slice(0, 6000) }) as Anthropic.Beta.Messages.BetaMessageParam),
    { role: 'user', content: pregunta },
  ]
  // Alternancia obligatoria user/assistant: si el historial terminó en user, se une.
  for (let i = mensajes.length - 2; i >= 0; i--) {
    if (mensajes[i].role === mensajes[i + 1].role) {
      mensajes[i] = { role: mensajes[i].role, content: `${mensajes[i].content}\n\n${mensajes[i + 1].content}` }
      mensajes.splice(i + 1, 1)
    }
  }
  if (mensajes[0]?.role === 'assistant') mensajes.shift()

  const fuentes: (FuenteSso & { contenido: string })[] = []
  const herramientas: { nombre: string; entrada: unknown }[] = []

  const ejecutar = async (u: Anthropic.Beta.Messages.BetaToolUseBlock, emitir: (e: EventoSso) => void)
    : Promise<Anthropic.Beta.Messages.BetaToolResultBlockParam> => {
    const inp = (u.input ?? {}) as Record<string, string>
    herramientas.push({ nombre: u.name, entrada: inp })
    try {
      if (u.name === 'buscar_normativa') {
        emitir({ t: 'estado', d: `Buscando en la base de Centinela: «${inp.consulta}»…` })
        const { data, error } = await corpus.rpc('buscar_sso', { p_query: inp.consulta ?? '', p_limite: 6 })
        if (error) throw new Error(error.message)
        const rows = (data ?? []) as Chunk[]
        if (!rows.length) return { type: 'tool_result', tool_use_id: u.id, content: 'Sin resultados. Prueba con otras palabras.' }
        const partes = rows.map((r) => {
          let f = fuentes.find((x) => x.chunkId === r.chunk_id)
          if (!f) {
            f = { n: fuentes.length + 1, chunkId: r.chunk_id, documento: r.titulo, codigo: r.codigo, seccion: r.seccion,
                  escaneado: r.escaneado, citada: false, contenido: r.contenido }
            fuentes.push(f)
          }
          return `[F${f.n}] ${r.titulo}${r.escaneado ? ' (OCR)' : ''} — ${r.seccion ?? ''}\n${r.contenido}`
        })
        return { type: 'tool_result', tool_use_id: u.id, content: partes.join('\n\n---\n\n') }
      }
      if (u.name === 'consultar_trabajador') {
        emitir({ t: 'estado', d: `Revisando en SICOM a ${inp.nombre_o_rut}…` })
        const { data, error } = await sb.rpc('rpc_sso_trabajador', { p_texto: inp.nombre_o_rut ?? '' })
        if (error) throw new Error(error.message)
        return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(data) }
      }
      return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'Herramienta desconocida.' }
    } catch (e) {
      return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: `Error: ${e instanceof Error ? e.message : e}` }
    }
  }

  const anthropic = new Anthropic()
  const t0 = Date.now()
  const encoder = new TextEncoder()
  const system: Anthropic.Beta.Messages.BetaTextBlockParam[] = [
    { type: 'text', text: PROMPT_BASE + (textoNucleo ? `\n\n# NÚCLEO DE CONOCIMIENTO (base de Centinela, cítalo como «Núcleo» o búscalo para citar [Fn])${textoNucleo}` : ''),
      cache_control: { type: 'ephemeral' } },
    ...(atajo ? [{ type: 'text' as const, text: INSTRUCCION_ATAJO[atajo] }] : []),
  ]

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emitir = (e: EventoSso) => controller.enqueue(encoder.encode(JSON.stringify(e) + '\n'))
      let respuesta = ''
      let inTok = 0, outTok = 0
      let error: string | null = null
      try {
        emitir({ t: 'estado', d: 'Revisando la base de Centinela…' })
        const CIERRE = 'Ya no quedan búsquedas ni tiempo. Escribe AHORA la respuesta con lo que tienes: cita solo las fuentes encontradas y di qué no pudiste verificar.'
        let cortado = false
        for (let ronda = 0; ronda < MAX_RONDAS; ronda++) {
          const ultima = ronda === MAX_RONDAS - 1 || (ronda > 0 && Date.now() - t0 > T_CIERRE_MS)
          if (ultima) mensajes.push({ role: 'user', content: CIERRE })
          const s = anthropic.beta.messages.stream({
            model: MODELO_IA,
            max_tokens: 12000,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            thinking: { type: 'adaptive' },
            output_config: { effort: EFFORT },
            system,
            cache_control: { type: 'ephemeral' },
            tools: TOOLS,
            ...(ultima ? { tool_choice: { type: 'none' as const } } : {}),
            messages: mensajes,
          })
          const reloj = setTimeout(() => { cortado = true; s.abort() }, Math.max(1_000, T_CORTE_MS - (Date.now() - t0)))
          s.on('text', (d) => { respuesta += d; emitir({ t: 'texto', d }) })
          s.on('streamEvent', (ev) => {
            if (ev.type === 'content_block_start' && ev.content_block.type === 'server_tool_use') emitir({ t: 'estado', d: 'Buscando la normativa en fuentes oficiales…' })
          })
          let msg: Anthropic.Beta.Messages.BetaMessage
          try { msg = await s.finalMessage() } catch (e) { if (cortado) break; throw e } finally { clearTimeout(reloj) }
          inTok += Math.round((msg.usage.input_tokens ?? 0) + (msg.usage.cache_read_input_tokens ?? 0) * 0.1
            + (msg.usage.cache_creation_input_tokens ?? 0) * 1.25)
          outTok += msg.usage.output_tokens ?? 0
          if (msg.stop_reason === 'refusal') { const a = '\n\n[No puedo responder esta consulta. Reformúlala o consulta a la prevencionista.]'; respuesta += a; emitir({ t: 'texto', d: a }); break }
          if (msg.stop_reason === 'pause_turn') { mensajes.push({ role: 'assistant', content: msg.content }); continue }
          const usos = msg.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === 'tool_use')
          if (msg.stop_reason !== 'tool_use' || !usos.length) break
          mensajes.push({ role: 'assistant', content: msg.content })
          mensajes.push({ role: 'user', content: await Promise.all(usos.map((u) => ejecutar(u, emitir))) })
          if (respuesta.trim()) { respuesta += '\n\n'; emitir({ t: 'texto', d: '\n\n' }) }
          if (ultima) break
        }
        if (cortado) {
          const a = '\n\n[La consulta se alargó demasiado y se cortó aquí. Pregunta por una parte más acotada (por ejemplo, un solo anexo o un solo control).]'
          respuesta += a; emitir({ t: 'texto', d: a })
          error = 'corte por tiempo'
        }
        if (!respuesta.trim()) { const a = '[El copiloto terminó sin respuesta. Repite la pregunta.]'; respuesta = a; emitir({ t: 'texto', d: a }) }
        const citadas = new Set(Array.from(respuesta.matchAll(/\[F(\d+)\]/g), (m) => Number(m[1])))
        const salida: FuenteSso[] = fuentes.map(({ contenido, ...f }) => ({ ...f, citada: citadas.has(f.n), extracto: contenido.slice(0, 600) }))
        emitir({ t: 'fuentes', d: salida.filter((f) => f.citada) })
        emitir({ t: 'fin', consultaId, duracion_ms: Date.now() - t0 })
      } catch (err) {
        const det = err instanceof Error ? err.message : String(err)
        error = det
        const msg = /credit balance|billing/i.test(det) ? '[El copiloto está sin saldo de IA. Avisa a administración.]'
          : err instanceof Anthropic.RateLimitError || /overloaded/i.test(det) ? '[Mucha demanda en este momento. Intenta en un minuto.]'
          : '[El copiloto tuvo un problema. Intenta de nuevo.]'
        emitir({ t: 'texto', d: `\n\n${msg}` }); emitir({ t: 'error', d: msg })
      } finally {
        if (consultaId) {
          await sb.from('copiloto_sso_consultas').update({
            respuesta, error, tokens_in: inTok, tokens_out: outTok, duracion_ms: Date.now() - t0, herramientas,
            fuentes: fuentes.filter((f) => respuesta.includes(`[F${f.n}]`)).map((f) => ({ n: f.n, documento: f.documento, seccion: f.seccion })),
          }).eq('id', consultaId)
        }
        controller.close()
      }
    },
  })
  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no',
               ...(consultaId ? { 'X-Copiloto-Id': consultaId } : {}) },
  })
}
