// Inicio Seguro ENEX (MIG735): sin visto bueno de prevención no se toca la
// pauta. Datos ficticios.
import { test, expect, sinPantallaDeError } from './fixtures'
import { FOTO } from './datos-franke'
import type { FakeSupabase } from './fake-supabase'

const PROG = 'c0000000-0000-4000-8000-0000000000e2'
const PAUTA = 'c0000000-0000-4000-8000-0000000000a2'

function servidor(fake: FakeSupabase) {
  const ahora = new Date()
  fake.comoPerfil({ rol: 'supervisor', app_terreno: '/m/enex', nombre_completo: 'Supervisor Prueba' }, null)
  fake.tablas.v_enex_terreno_pendientes = [{
    programacion_id: PROG, periodo_anio: ahora.getFullYear(), periodo_mes: ahora.getMonth() + 1,
    tipo_servicio: 'mantencion', fecha_programada: null, instalacion_id: 'inst-2', instalacion: 'Sala de bombas SB-01',
    instalacion_tipo: 'estanque', patente: null, linea: null, faena_id: 'f-x', faena_codigo: 'FX', faena: 'Faena Prueba',
    pauta_id: PAUTA, pauta_nombre: 'Mantención sala', pauta_borrador: false, pauta_items: 1,
    ejecucion_id: null, estado: 'pendiente', cumplida: false, es_recobro: false, es_comodin: false, origen: 'plan',
  }]
  fake.tablas.enex_pauta_items = [{
    id: 'c0000000-0000-4000-8000-0000000000b2', pauta_id: PAUTA, bloque: 'Bombas', bloque_orden: 1, orden: 1, codigo: 'B-01',
    descripcion: 'Cambiar filtro de bomba', periodicidad: 'mensual', tipo_campo: 'ok_nook', unidad: null,
    valor_referencia: null, tolerancia_min: null, tolerancia_max: null, requiere_foto: false, obligatorio: false,
    critico: false, activo: true,
  }]
  for (const t of ['v_enex_plan_tareas', 'v_enex_terreno_instalaciones', 'v_enex_pauta_lugar_items', 'ejecuciones_enex']) fake.tablas[t] = []
  fake.rpcs.fn_prevencion_habilitacion = () => ({ personas: [
    { personal_id: 'p1', nombre: 'Técnico Uno', cargo: 'Mantenedor', habilitado: true, requisitos: [] },
    { personal_id: 'p2', nombre: 'Técnico Dos', cargo: 'Mantenedor', habilitado: false,
      requisitos: [{ nombre: 'Curso EDC Energía Eléctrica', ok: false, aplica_a: 'todos' }] },
  ] })
  let fila: Record<string, unknown> | null = null
  fake.rpcs.rpc_inicio_seguro_estado = () => fila
  fake.rpcs.rpc_inicio_seguro_solicitar = (a) => {
    const p = a.p as Record<string, unknown>
    fila ??= { ...p, id: 'is-9', estado: 'pendiente', solicitado_at: new Date().toISOString(), escalado_at: null, minutos_escalamiento: 10 }
    return fila
  }
  fake.rpcs.rpc_inicio_seguro_detener = (a) => { Object.assign(fila!, { estado: 'detenido', detenido_motivo: a.p_motivo }); return null }
  return {
    aprobar: () => { Object.assign(fila!, { estado: 'aprobado', decidido_por_nombre: 'Prevencionista Prueba', decidido_at: new Date().toISOString() }) },
    fila: () => fila,
  }
}

test('Inicio seguro: sin visto bueno no se ve la pauta; con visto bueno aparece y se puede detener', async ({ page, conSesion, fake, erroresJs }) => {
  test.slow()
  const srv = servidor(fake)
  const correos: string[] = []
  await page.route('**/api/inicio-seguro/correo/**', async (r) => {
    correos.push(r.request().postDataJSON().tipo)
    await r.fulfill({ json: { ok: true } })
  })
  await conSesion()
  await page.goto(`/m/enex/servicio/?id=${PROG}`)

  await expect(page.getByTestId('inicio-seguro')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Cambiar filtro de bomba')).toHaveCount(0)
  const pedir = page.getByRole('button', { name: /Pedir visto bueno/ })
  // Incompleto: el botón responde (no queda mudo), dice qué falta y no envía nada.
  await pedir.click()
  await expect(page.getByText(/Antes de pedir el visto bueno falta: qué tarea se hará/)).toBeVisible()
  expect(srv.fila()).toBeFalsy()

  await page.getByPlaceholder(/Cambio de filtro/).fill('Cambio de filtro en bomba 1')
  await page.getByText('Técnico Uno', { exact: true }).click()
  await page.getByText('Técnico Dos', { exact: true }).click()
  // Le falta el curso: solo un aviso, no bloquea.
  await expect(page.getByText(/Aviso: le falta Curso EDC Energía Eléctrica/)).toBeVisible()

  await page.getByText('Interacción con Energía Hidráulica').click()
  const si = page.getByRole('radio', { name: 'Sí' })
  await expect(si).toHaveCount(5)
  // Un «No» detiene: no se puede pedir visto bueno.
  await page.getByRole('radio', { name: 'No', exact: true }).first().click()
  await expect(page.getByText(/control crítico NO está implementado/)).toBeVisible()
  for (let i = 0; i < 5; i++) await si.nth(i).click()

  await page.getByPlaceholder(/Pasos de la tarea/).fill('1. Aislar y bloquear la bomba. 2. Despresurizar y verificar cero en el manómetro. 3. Cambiar el filtro.')
  const leyo = page.locator('section', { hasText: 'Leyó y entendió la ART' })
  await leyo.getByRole('checkbox', { name: 'Técnico Uno' }).check()
  await leyo.getByRole('checkbox', { name: 'Técnico Dos' }).check()

  await page.getByRole('radio', { name: 'Se bloqueó', exact: true }).click()
  await page.getByLabel('Energía', { exact: true }).selectOption('hidraulica')
  await page.getByLabel('Punto de bloqueo').fill('Válvula de bola bomba 1')
  await page.locator('label', { hasText: 'Candado y tarjeta' }).locator('input[type="file"]').setInputFiles(FOTO)
  // La segunda desde la galería (no tiene que ser del instante).
  await page.getByLabel('Energía cero (medición) desde la galería').setInputFiles(FOTO)
  await expect(page.getByAltText('Candado y tarjeta')).toBeVisible()
  await expect(page.getByAltText('Energía cero (medición)')).toBeVisible()

  await expect(pedir).toBeEnabled()
  await pedir.click()
  await expect(page.getByTestId('inicio-seguro-esperando')).toBeVisible()
  await expect(page.getByText('NO inicies la tarea todavía.')).toBeVisible()
  const f = srv.fila()!
  expect((f.bloqueos as { foto_bloqueo: string }[])[0].foto_bloqueo).toContain('inicio-seguro/')
  expect((f.cuadrilla as { habilitado: boolean }[]).map((c) => c.habilitado)).toEqual([true, false])
  await expect.poll(() => correos).toContain('solicitud')

  srv.aprobar()
  await expect(page.getByRole('button', { name: /Detener tarea/ })).toBeVisible({ timeout: 25_000 })
  await expect(page.getByTestId('retiro-bloqueos')).toBeVisible()
  await expect(page.getByTestId('inicio-seguro')).toHaveCount(0)

  await page.getByRole('button', { name: /Detener tarea/ }).click()
  await page.getByLabel('Motivo de la detención').fill('Manómetro no marca cero')
  await page.getByRole('button', { name: 'Detener', exact: true }).click()
  await expect(page.getByText('Tarea DETENIDA', { exact: true })).toBeVisible()
  await expect.poll(() => correos).toContain('detencion')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

// Faena 16-12-2026: dos bloqueos con sus 4 fotos y la app insistía en «faltan
// los bloqueos con sus 2 fotos». Faltaba el punto, pero su campo se veía como un
// cuadrito en blanco al lado del basurero (que sale recién con el 2.º bloqueo).
test('Inicio seguro: dos bloqueos en teléfono angosto — el punto se ve, dice qué falta y envía los dos', async ({ page, conSesion, fake, erroresJs }) => {
  test.slow()
  const srv = servidor(fake)
  await page.route('**/api/inicio-seguro/correo/**', (r) => r.fulfill({ json: { ok: true } }))
  await page.setViewportSize({ width: 360, height: 760 })
  await conSesion()
  await page.goto(`/m/enex/servicio/?id=${PROG}`)
  await expect(page.getByTestId('inicio-seguro')).toBeVisible({ timeout: 30_000 })

  await page.getByPlaceholder(/Cambio de filtro/).fill('Cambio de contactor en tablero')
  await page.getByText('Técnico Uno', { exact: true }).click()
  await page.getByText('Interacción con Energía Hidráulica').click()
  const si = page.getByRole('radio', { name: 'Sí' })
  for (let i = 0; i < await si.count(); i++) await si.nth(i).click()
  await page.getByPlaceholder(/Pasos de la tarea/).fill('1. Cortar y bloquear el tablero. 2. Medir energía cero. 3. Cambiar el contactor.')
  await page.locator('section', { hasText: 'Leyó y entendió la ART' }).getByRole('checkbox', { name: 'Técnico Uno' }).check()

  await page.getByRole('radio', { name: 'Se bloqueó', exact: true }).click()
  await page.getByRole('button', { name: /Otro punto de bloqueo/ }).click()
  const puntos = page.getByLabel(/Punto de bloqueo/)
  await expect(puntos).toHaveCount(2)
  for (const i of [0, 1]) expect((await puntos.nth(i).boundingBox())!.width).toBeGreaterThan(200)
  // Al poner una foto su selector desaparece: el siguiente pasa a ser el primero.
  for (const n of [1, 2]) {
    await page.getByLabel('Candado y tarjeta desde la galería').first().setInputFiles(FOTO)
    await expect(page.getByAltText('Candado y tarjeta')).toHaveCount(n)
    await page.getByLabel('Energía cero (medición) desde la galería').first().setInputFiles(FOTO)
    await expect(page.getByAltText('Energía cero (medición)')).toHaveCount(n)
  }

  const pedir = page.getByRole('button', { name: /Pedir visto bueno/ })
  await pedir.click()
  await expect(page.getByText(/falta: bloqueo 1: escribir dónde está el bloqueo · bloqueo 2: escribir dónde está el bloqueo$/i).first()).toBeVisible()
  await expect(page.getByText(/sus 2 fotos|Falta esta foto/)).toHaveCount(0)
  await expect(puntos.nth(0)).toBeFocused()
  await expect(puntos.nth(0)).toHaveAttribute('aria-invalid', 'true')
  await page.screenshot({ path: 'test-results/capturas-inicio-seguro/09-dos-bloqueos-sin-punto.png' })
  expect(srv.fila()).toBeFalsy()

  await puntos.nth(0).fill('Tablero TG-1, automático 3')
  await expect(page.getByText('Escribe dónde está puesto el candado.')).toHaveCount(1)
  // Cambiar una foto y escribir mientras se guarda: no se pierde lo escrito.
  await page.getByRole('button', { name: 'Quitar foto Candado y tarjeta' }).nth(1).click()
  await page.getByLabel('Candado y tarjeta desde la galería').setInputFiles(FOTO)
  await puntos.nth(1).fill('Tablero TG-2, general')
  await expect(page.getByAltText('Candado y tarjeta')).toHaveCount(2)
  await expect(puntos.nth(1)).toHaveValue('Tablero TG-2, general')

  await pedir.click()
  await expect(page.getByTestId('inicio-seguro-esperando')).toBeVisible()
  const enviados = srv.fila()!.bloqueos as { punto: string; foto_bloqueo: string; foto_energia_cero: string }[]
  expect(enviados.map((x) => x.punto)).toEqual(['Tablero TG-1, automático 3', 'Tablero TG-2, general'])
  expect(enviados.every((x) => x.foto_bloqueo && x.foto_energia_cero)).toBe(true)
  expect(erroresJs).toEqual([])
})

test('Inicio seguro: quitar un bloqueo mientras se guarda la foto de otro no la deja en el equivocado', async ({ page, conSesion, fake }) => {
  servidor(fake)
  await conSesion()
  await page.goto(`/m/enex/servicio/?id=${PROG}`)
  await expect(page.getByTestId('inicio-seguro')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('radio', { name: 'Se bloqueó', exact: true }).click()
  const otro = page.getByRole('button', { name: /Otro punto de bloqueo/ })
  await otro.click()
  await otro.click()
  const puntos = page.getByLabel(/Punto de bloqueo/)
  for (const [i, t] of ['A', 'B', 'C'].entries()) await puntos.nth(i).fill(`Tablero ${t}`)

  // Foto para B y quitar A en el mismo instante: la foto todavía se está guardando.
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const dt = new DataTransfer()
    dt.items.add(new File([bytes], 'candado.jpg', { type: 'image/jpeg' }))
    const entrada = document.querySelectorAll<HTMLInputElement>('input[aria-label="Candado y tarjeta desde la galería"]')[1]
    entrada.files = dt.files
    entrada.dispatchEvent(new Event('change', { bubbles: true }))
    document.querySelector<HTMLButtonElement>('button[aria-label="Quitar bloqueo 1"]')!.click()
  }, FOTO.buffer.toString('base64'))

  await expect(puntos).toHaveCount(2)
  await expect(page.locator('#bloqueo-0-fotoBloqueo').getByAltText('Candado y tarjeta')).toBeVisible()
  await expect(puntos.nth(0)).toHaveValue('Tablero B')
  await expect(page.locator('#bloqueo-1-fotoBloqueo').getByAltText('Candado y tarjeta')).toHaveCount(0)
})

// Roberto (Lomas Bayas, 29 y 30-12-2026): le cambiaron el programa, ese día no se
// bloqueó nada y la app no lo dejaba seguir sin elegir una energía o un peligro.
test('Inicio seguro: sin bloqueo ese día se puede pedir el visto bueno sin elegir energía ni peligro', async ({ page, conSesion, fake, erroresJs }) => {
  test.slow()
  const srv = servidor(fake)
  await page.route('**/api/inicio-seguro/correo/**', (r) => r.fulfill({ json: { ok: true } }))
  await page.setViewportSize({ width: 360, height: 760 })
  await conSesion()
  await page.goto(`/m/enex/servicio/?id=${PROG}`)
  await expect(page.getByTestId('inicio-seguro')).toBeVisible({ timeout: 30_000 })

  // Nada viene premarcado: no aparece una energía que nadie eligió.
  await expect(page.getByLabel('Energía', { exact: true })).toHaveCount(0)
  await page.getByPlaceholder(/Cambio de filtro/).fill('Calibración de camión cero kilómetros')
  await page.getByText('Técnico Uno', { exact: true }).click()
  // Un «No» en un control crítico no se tapa con «Ninguna aplica», ni desmarcando la EDC.
  const hidraulica = page.getByText('Interacción con Energía Hidráulica')
  await hidraulica.click()
  await page.getByRole('radio', { name: 'No', exact: true }).first().click()
  await expect(page.getByTestId('edc-ninguna')).toBeDisabled()
  await hidraulica.click()
  await expect(page.getByTestId('edc-ninguna')).toBeDisabled()
  await hidraulica.click()
  await page.getByRole('radio', { name: 'No aplica' }).first().click()
  await page.getByTestId('edc-ninguna').check()
  await expect(page.getByRole('radio', { name: 'No aplica' })).toHaveCount(0)
  await page.getByPlaceholder(/Pasos de la tarea/).fill('1. Delimitar el área. 2. Recircular. 3. Tres pasadas contra el patrón. 4. Sellar.')
  await page.locator('section', { hasText: 'Leyó y entendió la ART' }).getByRole('checkbox', { name: 'Técnico Uno' }).check()

  const pedir = page.getByRole('button', { name: /Pedir visto bueno/ })
  await pedir.click()
  await expect(page.getByText(/falta: indicar si se bloqueó o no$/i).first()).toBeVisible()
  await page.getByRole('radio', { name: 'No se bloqueó' }).click()
  await pedir.click()
  await expect(page.getByText(/falta: el motivo de por qué no hay bloqueo/i).first()).toBeVisible()
  expect(srv.fila()).toBeFalsy()

  await page.getByRole('button', { name: 'Calibración: las bombas deben quedar funcionando' }).click()
  await page.locator('#inicio-seccion-5').screenshot({ path: 'test-results/capturas-inicio-seguro/10-no-se-bloqueo.png' })
  await page.locator('#inicio-seccion-3').screenshot({ path: 'test-results/capturas-inicio-seguro/11-ninguna-edc.png' })
  await pedir.click()
  await expect(page.getByTestId('inicio-seguro-esperando')).toBeVisible()
  const f = srv.fila()!
  expect(f.bloqueos).toEqual([])
  expect(f.psgcc).toEqual([])
  expect(f.sin_bloqueo_motivo).toBe('Calibración: las bombas deben quedar funcionando')

  srv.aprobar()
  await expect(page.getByRole('button', { name: /Detener tarea/ })).toBeVisible({ timeout: 25_000 })
  await expect(page.getByTestId('retiro-bloqueos')).toHaveCount(0)
  expect(erroresJs).toEqual([])
})
