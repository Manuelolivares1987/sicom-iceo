// El televisor del taller (/pantalla-taller/<token>): sin sesión, con un token.
//  · [MIG774] Vista por defecto «AHORA»: una fila por camión con estado en
//    palabra de taller + ícono + color, quién (solo nombres), desde cuándo (reloj
//    real) y qué falta; franja de alertas fija; pie con plan de hoy y meta de
//    equipo; letras ≥ 55 px y patente ≥ 150 px en 1920×1080; si no caben, solo
//    las filas pasan de página cada 20 s.
//  · [MIG773] ?vista=gantt: el Gantt de siempre con la respuesta recortada.
//  · Token inválido → «ya no es válido». Sin red → lo último guardado con sello.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'

// Tokens de juguete (repo público): nada real.
const TOKEN = 'e2e0'.repeat(16)
const TOKEN_MALO = 'bad0'.repeat(16)

const CAPT = process.env.E2E_CAPTURAS

// Es un televisor: lienzo de 1920×1080 sin escalar (1 px CSS = 1 px del lienzo).
test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false })

function fechasDeHoy() {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date())
  const d = new Date(`${hoy}T12:00:00Z`)
  const dow = d.getUTCDay()
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow))
  const desde = d.toISOString().slice(0, 10)
  d.setUTCDate(d.getUTCDate() + 12)
  return { hoy, desde, hasta: d.toISOString().slice(0, 10) }
}

// ── Vista «AHORA» (rpc_pantalla_taller_ahora, MIG774) ──────────────────────
type Camion = {
  patente: string; estado: string; trabajo: string | null; mas_trabajos: number
  quien: { nombre: string; trabajando: boolean }[]; desde: string | null; falta: string[]; atrasado_dias: number | null
}
const cam = (patente: string, estado: string, extra: Partial<Camion> = {}): Camion => ({
  patente, estado, trabajo: 'Correctivo', mas_trabajos: 0, quien: [], desde: null, falta: [], atrasado_dias: null, ...extra,
})

/** Un camión por estado, como los arma la base (mismas claves de la lista blanca). */
const CAMIONES_AHORA: Camion[] = [
  cam('KVDK-20', 'atrasado', { atrasado_dias: 3, trabajo: 'Correctivo · Frenos' }),
  cam('HHWB-44', 'espera_repuesto', { falta: ['1 repuesto: bodega consiguiendo'], atrasado_dias: 2, quien: [{ nombre: 'Ana Ruiz', trabajando: false }] }),
  cam('FJTJ-60', 'espera_calidad', { falta: ['Calidad: falta la firma'] }),
  cam('RZPC-83', 'por_aprobar', { trabajo: 'Preventiva · PM 500 h', falta: ['Jefe debe aprobar el cierre'] }),
  cam('JDKH-31', 'en_trabajo', { desde: '08:15', mas_trabajos: 1, quien: [{ nombre: 'Joel Coo', trabajando: true }, { nombre: 'Luis Toro', trabajando: false }] }),
  cam('SVCZ-38', 'sin_empezar', { trabajo: 'Inspección', quien: [{ nombre: 'Luis Toro', trabajando: false }] }),
  cam('KCBY-30', 'listo', { trabajo: null }),
]
const PALABRA: Record<string, string> = {
  en_trabajo: 'EN TRABAJO', espera_repuesto: 'ESPERA REPUESTO', espera_calidad: 'ESPERA CALIDAD',
  por_aprobar: 'POR APROBAR', listo: 'LISTO PARA ENTREGAR', atrasado: 'ATRASADO', sin_empezar: 'SIN EMPEZAR',
}

function respuestaAhora(camiones: Camion[] = CAMIONES_AHORA, alertas = [
  { tipo: 'repuestos_jefe', texto: '1 repuesto espera al jefe hace más de 2 h' },
  { tipo: 'rt_sin_agendar', texto: 'RT sin agendar: TCRB-71' },
]) {
  return {
    valido: true, nombre: 'Taller Coquimbo', hoy: fechasDeHoy().hoy, camiones, alertas,
    plan_hoy: { trabajos: 5, terminados: 2 }, semana: { terminados: 4, a_tiempo: 3 },
  }
}

// ── Vista Gantt (rpc_pantalla_taller, MIG773) ──────────────────────────────
/** Exactamente las claves que devuelve rpc_pantalla_taller después de MIG773. */
function respuestaGantt() {
  const { hoy, desde, hasta } = fechasDeHoy()
  return {
    valido: true, nombre: 'Taller Coquimbo', hoy, desde, hasta,
    camiones: [{
      activo_id: 'a-kvdk-20', patente: 'KVDK-20', estado_codigo: 'M', dias: 3, en_taller: true,
      papeles: [{ tipo: 'revision_tecnica', etiqueta: 'Revisión técnica', estado: 'vencido', dias: -2 }],
      barras: [{
        id: 'b-1', origen: 'ot', titulo: 'Preventiva', corto: 'Prevent.', inicio: desde, fin: hasta,
        estado: 'en_ejecucion', vista: 'hoy', evidencia: null, responsable: 'Joel Coo',
      }],
    }],
    sin_agendar: [{ patente: 'HHWB-44', dias: 5 }],
  }
}

// Lo que el anon NUNCA debe recibir (mismo criterio que las pruebas con rollback SQL).
const CLAVE_PROHIBIDA = /(foto|url|nota|motivo|tecnico|cert|folio|vence|rut|telefono|fono|bono|costo|hora|sueldo|eficiencia|segundos|^id$)/i
const ID_EN_AHORA = /(^id$|_id$)/
// El Gantt (MIG773) conserva activo_id e id de barra como llaves internas de React: no dicen nada de nadie.
const CLAVE_PROHIBIDA_GANTT = /(foto|url|nota|motivo|tecnico|cert|folio|vence|rut|telefono|fono|bono|costo|hora|sueldo|eficiencia|segundos)/i
function clavesDe(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => clavesDe(x, out))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); clavesDe(x, out) }
  return out
}

function preparar(fake: FakeSupabase, ahora = respuestaAhora()) {
  fake.rpcs.rpc_pantalla_taller = (args) => (args.p_token === TOKEN ? respuestaGantt() : { valido: false })
  fake.rpcs.rpc_pantalla_taller_ahora = (args) => (args.p_token === TOKEN ? ahora : { valido: false })
}

/** Textos del lienzo más chicos que el mínimo, medidos como se verían en 1080p. */
async function letrasChicas(page: Page, minimo: number) {
  return page.evaluate((min) => {
    const lienzo = document.querySelector('[data-lienzo]') as HTMLElement
    const escala = lienzo.getBoundingClientRect().width / 1920
    const a1080 = 1080 / window.innerHeight
    const chicas: string[] = []
    const w = document.createTreeWalker(lienzo, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = (n.textContent ?? '').trim()
      const el = n.parentElement
      if (!t || !el || el.getClientRects().length === 0) continue
      const px = parseFloat(getComputedStyle(el).fontSize) * escala * a1080
      if (px < min - 0.5) chicas.push(`${t.slice(0, 30)} (${px.toFixed(1)} px)`)
    }
    return chicas
  }, minimo)
}

test('Televisor AHORA: una fila por camión con su estado, quién, desde y qué falta, legible a 8 m', async ({ page, fake, erroresJs }) => {
  // Lo preparado tiene solo claves de la lista blanca: si la página lo dibuja
  // completo, no necesita ids, horas por persona, costos, fotos ni URL.
  const claves = Array.from(clavesDe(respuestaAhora()))
  expect(claves.filter((k) => CLAVE_PROHIBIDA.test(k) || ID_EN_AHORA.test(k))).toEqual([])

  preparar(fake)
  const pedidos: string[] = []
  page.on('request', (r) => pedidos.push(r.url()))
  await page.goto(`/pantalla-taller/${TOKEN}/`)

  await expect(page.locator('[data-lienzo][data-vista="ahora"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('heading', { name: /Taller Coquimbo/i })).toBeVisible()
  await expect(page.getByText('EN TALLER 7')).toBeVisible()

  // Con 2 alertas caben 5 filas: la primera página muestra los 5 primeros.
  await expect(page.locator('[data-pagina]')).toHaveText('1/2')
  const primera = CAMIONES_AHORA.slice(0, 5)
  for (const c of primera) {
    const fila = page.locator(`[data-camion="${c.patente}"]`)
    await expect(fila).toBeVisible()
    await expect(fila).toHaveAttribute('data-estado', c.estado)
    await expect(fila.locator('[data-palabra]')).toHaveText(PALABRA[c.estado])
    await expect(fila.locator('svg')).toHaveCount(1) // ícono, no solo color
  }
  // El rojo va primero y dice hace cuánto.
  await expect(page.locator('[data-camion]').first()).toHaveAttribute('data-camion', 'KVDK-20')
  await expect(page.locator('[data-camion="KVDK-20"]')).toContainText('hace 3 días')
  // Esperando repuesto Y atrasado: el estado dice el motivo y la marca roja el atraso.
  await expect(page.locator('[data-camion="HHWB-44"]')).toContainText('ATRASADO 2 d')
  await expect(page.locator('[data-camion="HHWB-44"] [data-falta]')).toHaveText('1 repuesto: bodega consiguiendo')
  await expect(page.locator('[data-camion="FJTJ-60"]')).toContainText('Calidad: falta la firma')
  await expect(page.locator('[data-camion="RZPC-83"]')).toContainText('Preventiva · PM 500 h')
  // En trabajo: el reloj real («desde 08:15») y solo nombres (cortos), con ▶ quien tiene el reloj.
  const enTrabajo = page.locator('[data-camion="JDKH-31"]')
  await expect(enTrabajo).toContainText('desde 08:15')
  await expect(enTrabajo.locator('[data-quien]')).toHaveText('▶ Joel C., Luis T.')
  await expect(enTrabajo).toContainText('Correctivo +1')

  // El rojo es solo para lo atrasado.
  const bordes = await page.locator('[data-camion]').evaluateAll((els) =>
    els.map((e) => ({ p: e.getAttribute('data-camion'), c: getComputedStyle(e).borderLeftColor })))
  for (const b of bordes) {
    const atrasado = ['KVDK-20', 'HHWB-44'].includes(b.p ?? '')
    expect(b.c === 'rgb(215, 25, 28)', `${b.p} borde ${b.c}`).toBe(atrasado)
  }

  // Alertas fijas arriba y pie con el plan de hoy y la meta de equipo.
  await expect(page.locator('[data-alerta="repuestos_jefe"]')).toHaveText('1 repuesto espera al jefe hace más de 2 h')
  await expect(page.locator('[data-alerta="rt_sin_agendar"]')).toHaveText('RT sin agendar: TCRB-71')
  await expect(page.locator('[data-plan]')).toHaveText('Plan de hoy: 5 trabajos · 2 terminados')
  await expect(page.locator('[data-meta]')).toHaveText('Semana: 3 de 4 a tiempo')

  // Legible a 8 m: ningún texto bajo 55 px y la patente ≥ 150 px (en 1080p).
  expect(await letrasChicas(page, 55)).toEqual([])
  const patente = await page.locator('[data-patente]').first().evaluate((el) => {
    const escala = (document.querySelector('[data-lienzo]') as HTMLElement).getBoundingClientRect().width / 1920
    return parseFloat(getComputedStyle(el).fontSize) * escala * (1080 / window.innerHeight)
  })
  expect(patente).toBeGreaterThanOrEqual(150)

  // Sin datos de personas más allá del nombre.
  await expect(page.getByText(/\d+\s*h\s*\d*\s*min|eficiencia|bono|\$/i)).toHaveCount(0)

  // El token va en la ruta: sin Referer hacia nadie y sin Google Fonts.
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer')
  expect(pedidos.filter((u) => /fonts\.(googleapis|gstatic)\.com/.test(u))).toEqual([])
  expect(fake.llamadas.some((l) => l.ruta === 'rpc/rpc_pantalla_taller_ahora' && (l.cuerpo as { p_token?: string })?.p_token === TOKEN)).toBe(true)
  expect(fake.llamadas.some((l) => l.ruta === 'rpc/rpc_pantalla_taller')).toBe(false)

  // Lo guardado en el equipo también va recortado y sin el token.
  const guardado = await page.evaluate(() => localStorage.getItem('sicom-pantalla-taller-ahora-v1'))
  expect(guardado).toBeTruthy()
  expect(guardado).not.toContain(TOKEN)
  expect(Array.from(clavesDe(JSON.parse(guardado!).datos)).filter((k) => CLAVE_PROHIBIDA.test(k) || ID_EN_AHORA.test(k))).toEqual([])

  if (CAPT) await page.screenshot({ path: `${CAPT}/pantalla-ahora.png` })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Televisor AHORA: con 13 camiones pasan de página SOLO las filas, cada 20 s, y las alertas no rotan', async ({ page, fake, erroresJs }) => {
  const estados = Object.keys(PALABRA)
  const camiones = Array.from({ length: 13 }, (_, i) =>
    cam(`ZZ${String(i + 10).padStart(2, '0')}-${String(i + 10).padStart(2, '0')}`, estados[i % estados.length]))
  const alertas = [
    { tipo: 'repuestos_jefe', texto: '3 repuestos esperan al jefe hace más de 2 h' },
    { tipo: 'sin_informe_salida', texto: '2 camiones terminados sin informe de salida' },
    { tipo: 'preventivas_vencidas', texto: '4 preventivas vencidas sin orden de trabajo' },
    { tipo: 'rt_sin_agendar', texto: 'RT sin agendar: TCRB-71 · KVWD-27 +3' },
  ]
  preparar(fake, respuestaAhora(camiones, alertas))
  await page.clock.install({ time: new Date() })
  await page.goto(`/pantalla-taller/${TOKEN}/`)
  await expect(page.locator('[data-camion]').first()).toBeVisible({ timeout: 30_000 })

  // Con 4 alertas caben 4 filas: 13 camiones = 4 páginas.
  const pagina = page.locator('[data-pagina]')
  await expect(pagina).toHaveText('1/4')
  await expect(page.locator('[data-camion]')).toHaveCount(4)
  const alertasAntes = await page.locator('[data-alerta]').allTextContents()
  expect(alertasAntes).toEqual(alertas.map((a) => a.texto))
  const filasAntes = await page.locator('[data-camion]').evaluateAll((e) => e.map((x) => x.getAttribute('data-camion')))
  expect(filasAntes).toEqual(camiones.slice(0, 4).map((c) => c.patente))

  // A los 19 s sigue igual; a los 20 s cambia de página.
  await page.clock.fastForward(19_000)
  await expect(pagina).toHaveText('1/4')
  await page.clock.fastForward(1_500)
  await expect(pagina).toHaveText('2/4')
  const filasDespues = await page.locator('[data-camion]').evaluateAll((e) => e.map((x) => x.getAttribute('data-camion')))
  expect(filasDespues).toEqual(camiones.slice(4, 8).map((c) => c.patente))
  // Las alertas no rotan: las mismas 4, en el mismo orden.
  expect(await page.locator('[data-alerta]').allTextContents()).toEqual(alertasAntes)

  // Vuelta completa: la última página trae el camión 13 y después vuelve a la 1.
  await page.clock.fastForward(20_500)
  await page.clock.fastForward(20_500)
  await expect(pagina).toHaveText('4/4')
  await expect(page.locator('[data-camion]')).toHaveCount(1)
  await page.clock.fastForward(20_500)
  await expect(pagina).toHaveText('1/4')
  expect(await letrasChicas(page, 55)).toEqual([])
  expect(erroresJs).toEqual([])
})

test('Televisor ?vista=gantt: el Gantt de siempre, solo con los campos recortados', async ({ page, fake, erroresJs }) => {
  const prohibidas = Array.from(clavesDe(respuestaGantt())).filter((k) => CLAVE_PROHIBIDA_GANTT.test(k))
  expect(prohibidas).toEqual([])

  preparar(fake)
  await page.goto(`/pantalla-taller/${TOKEN}/?vista=gantt`)

  await expect(page.locator('[data-lienzo][data-vista="gantt"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('KVDK-20')).toBeVisible()
  await expect(page.getByRole('heading', { name: /Taller Coquimbo/i })).toBeVisible()
  await expect(page.getByText('Preventiva')).toBeVisible()
  await expect(page.getByText('En curso', { exact: true })).toBeVisible()
  // De los mecánicos, solo el nombre en la barra en que trabaja.
  await expect(page.getByText('Joel Coo')).toBeVisible()
  await expect(page.getByText('RT venció hace 2 d')).toBeVisible()
  await expect(page.getByText('HHWB-44')).toBeVisible()
  await expect(page.getByText(/SIN CONEXIÓN/)).toHaveCount(0)
  await expect(page.locator('[data-alertas]')).toHaveCount(0)

  expect(fake.llamadas.some((l) => l.ruta === 'rpc/rpc_pantalla_taller' && (l.cuerpo as { p_token?: string })?.p_token === TOKEN)).toBe(true)
  expect(fake.llamadas.some((l) => l.ruta === 'rpc/rpc_pantalla_taller_ahora')).toBe(false)
  if (CAPT) await page.screenshot({ path: `${CAPT}/pantalla-taller-gantt.png` })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Televisor: un token inválido o cambiado muestra que el enlace ya no sirve (en las dos vistas)', async ({ page, fake }) => {
  preparar(fake)
  for (const url of [`/pantalla-taller/${TOKEN_MALO}/`, `/pantalla-taller/${TOKEN_MALO}/?vista=gantt`]) {
    await page.goto(url)
    await expect(page.getByText('Este enlace de pantalla ya no es válido.')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/Pide el enlace nuevo/)).toBeVisible()
    await expect(page.getByText('KVDK-20')).toHaveCount(0)
  }
})

test('Televisor AHORA: si arranca sin señal muestra lo último guardado con «SIN CONEXIÓN — datos de las HH:MM»', async ({ page, fake, modoAvion, erroresJs }) => {
  preparar(fake)
  const url = `/pantalla-taller/${TOKEN}/`
  await page.goto(url)
  await expect(page.locator('[data-camion="KVDK-20"]')).toBeVisible({ timeout: 30_000 })

  // Con el service worker al mando, la página queda guardada en el PC.
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await expect(page.locator('[data-camion="KVDK-20"]')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => page.evaluate(async (u) => {
    const c = await caches.open('pantalla-taller-paginas')
    return !!(await c.match(`${location.origin}${u}`))
  }, url), { timeout: 45_000, message: 'página del televisor guardada en el equipo' }).toBe(true)

  // Se corta la red y el PC se reinicia (recarga).
  await modoAvion(true)
  await page.reload()
  await expect(page).toHaveURL(/\/pantalla-taller\//)
  await expect(page.getByText(/Sin conexión a internet|Reintentar/i)).toHaveCount(0)
  await expect(page.locator('[data-camion="KVDK-20"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/SIN CONEXIÓN — datos de las \d{2}:\d{2}/)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-alerta="repuestos_jefe"]')).toBeVisible()
  await expect(page.locator('[data-camion="JDKH-31"] [data-quien]')).toHaveText('▶ Joel C., Luis T.')
  expect(await letrasChicas(page, 55)).toEqual([])
  if (CAPT) await page.screenshot({ path: `${CAPT}/pantalla-ahora-sin-senal.png` })

  // Vuelve la señal: a la siguiente consulta el sello se va.
  await modoAvion(false)
  await page.reload()
  await expect(page.locator('[data-camion="KVDK-20"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/SIN CONEXIÓN/)).toHaveCount(0, { timeout: 30_000 })
  expect(erroresJs).toEqual([])
})
