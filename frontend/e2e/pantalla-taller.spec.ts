// [MIG773 · Fase 0] El televisor del taller (/pantalla-taller/<token>): sin sesión,
// con un token. Dibuja con la respuesta RECORTADA de la RPC (la misma lista
// blanca de fn_pantalla_taller_json), dice claro cuando el enlace no sirve y, si
// el PC arranca sin red, muestra lo último guardado con el sello de la hora.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { FakeSupabase } from './fake-supabase'

// Tokens de juguete (repo público): nada real.
const TOKEN = 'e2e0'.repeat(16)
const TOKEN_MALO = 'bad0'.repeat(16)

const CAPT = process.env.E2E_CAPTURAS

function fechasDeHoy() {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date())
  const d = new Date(`${hoy}T12:00:00Z`)
  const dow = d.getUTCDay()
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow))
  const desde = d.toISOString().slice(0, 10)
  d.setUTCDate(d.getUTCDate() + 12)
  return { hoy, desde, hasta: d.toISOString().slice(0, 10) }
}

/** Exactamente las claves que devuelve rpc_pantalla_taller después de MIG773. */
function respuestaRecortada() {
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

// Lo que el anon NUNCA debe recibir (mismo criterio que la prueba con rollback SQL).
const CLAVE_PROHIBIDA = /(foto|url|nota|motivo|tecnico|cert|folio|vence|rut|telefono|fono|bono|costo|hora|sueldo|eficiencia)/i
function clavesDe(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => clavesDe(x, out))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); clavesDe(x, out) }
  return out
}

function prepararPantalla(fake: FakeSupabase) {
  fake.rpcs.rpc_pantalla_taller = (args) =>
    args.p_token === TOKEN ? respuestaRecortada() : { valido: false }
}

test('Televisor: con token válido dibuja el taller solo con los campos recortados', async ({ page, fake, erroresJs }) => {
  // La respuesta preparada no trae nada prohibido: si la página la dibuja
  // completa, no necesita fotos, URL, notas, motivos, tecnico_id ni certificados.
  const prohibidas = Array.from(clavesDe(respuestaRecortada())).filter((k) => CLAVE_PROHIBIDA.test(k))
  expect(prohibidas).toEqual([])

  prepararPantalla(fake)
  const pedidos: string[] = []
  page.on('request', (r) => pedidos.push(r.url()))
  await page.goto(`/pantalla-taller/${TOKEN}/`)

  await expect(page.getByText('KVDK-20')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('heading', { name: /Taller Coquimbo/i })).toBeVisible()
  await expect(page.getByText('Preventiva')).toBeVisible()
  await expect(page.getByText('En curso', { exact: true })).toBeVisible()
  // De los mecánicos, solo el nombre en la barra en que trabaja.
  await expect(page.getByText('Joel Coo')).toBeVisible()
  await expect(page.getByText('RT venció hace 2 d')).toBeVisible()
  await expect(page.getByText('HHWB-44')).toBeVisible()
  await expect(page.getByText(/SIN CONEXIÓN/)).toHaveCount(0)

  // El token va en la ruta: sin Referer hacia nadie y sin Google Fonts.
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer')
  expect(pedidos.filter((u) => /fonts\.(googleapis|gstatic)\.com/.test(u))).toEqual([])

  // La RPC se llamó con el token de la ruta.
  expect(fake.llamadas.some((l) => l.ruta === 'rpc/rpc_pantalla_taller' && (l.cuerpo as { p_token?: string })?.p_token === TOKEN)).toBe(true)
  if (CAPT) await page.screenshot({ path: `${CAPT}/pantalla-taller.png` })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('Televisor: un token inválido o cambiado muestra que el enlace ya no sirve', async ({ page, fake }) => {
  prepararPantalla(fake)
  await page.goto(`/pantalla-taller/${TOKEN_MALO}/`)
  await expect(page.getByText('Este enlace de pantalla ya no es válido.')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/Pide el enlace nuevo/)).toBeVisible()
  await expect(page.getByText('KVDK-20')).toHaveCount(0)
})

test('Televisor: si arranca sin señal muestra lo último guardado con «SIN CONEXIÓN — datos de las HH:MM»', async ({ page, fake, modoAvion, erroresJs }) => {
  prepararPantalla(fake)
  const url = `/pantalla-taller/${TOKEN}/`
  await page.goto(url)
  await expect(page.getByText('KVDK-20')).toBeVisible({ timeout: 30_000 })

  // Con el service worker al mando, la página queda guardada en el PC.
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await expect(page.getByText('KVDK-20')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => page.evaluate(async (u) => {
    const c = await caches.open('pantalla-taller-paginas')
    return !!(await c.match(`${location.origin}${u}`))
  }, url), { timeout: 45_000, message: 'página del televisor guardada en el equipo' }).toBe(true)

  // Los datos se guardan en el equipo (no en la caché del SW) y recortados.
  const guardado = await page.evaluate(() => localStorage.getItem('sicom-pantalla-taller-v1'))
  expect(guardado).toBeTruthy()
  expect(guardado).not.toContain(TOKEN)
  expect(Array.from(clavesDe(JSON.parse(guardado!).datos)).filter((k) => CLAVE_PROHIBIDA.test(k))).toEqual([])

  // Se corta la red y el PC se reinicia (recarga).
  await modoAvion(true)
  await page.reload()
  await expect(page).toHaveURL(/\/pantalla-taller\//)
  await expect(page.getByText(/Sin conexión a internet|Reintentar/i)).toHaveCount(0)
  await expect(page.getByText('KVDK-20')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/SIN CONEXIÓN — datos de las \d{2}:\d{2}/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Joel Coo')).toBeVisible()
  if (CAPT) await page.screenshot({ path: `${CAPT}/pantalla-taller-sin-senal.png` })

  // Vuelve la señal: a la siguiente consulta el sello se va (no se espera el
  // minuto: se recarga, como haría un PC que se reinicia con red).
  await modoAvion(false)
  await page.reload()
  await expect(page.getByText('KVDK-20')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/SIN CONEXIÓN/)).toHaveCount(0, { timeout: 30_000 })
  expect(erroresJs).toEqual([])
})
