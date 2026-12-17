// ENEX (supervisor/mantenedor en terreno): un servicio de mantención hecho de
// punta a punta SIN señal — actividad con fotos de antes y después, firma del
// mandante, cierre «cumplida» — y que suba una sola vez al volver la señal.
import { test, expect, prepararSinSenal, sinPantallaDeError } from './fixtures'
import { FOTO } from './datos-franke'
import type { FakeSupabase } from './fake-supabase'
import type { Page } from '@playwright/test'

const PROG = 'c0000000-0000-4000-8000-0000000000e1'
const PAUTA = 'c0000000-0000-4000-8000-0000000000a1'
const ITEM = 'c0000000-0000-4000-8000-0000000000b1'

function servidorEnex(fake: FakeSupabase) {
  const ahora = new Date()
  fake.comoPerfil({ rol: 'supervisor', app_terreno: '/m/enex', nombre_completo: 'Mantenedor ENEX' }, null)
  fake.tablas.v_enex_terreno_pendientes = [{
    programacion_id: PROG, periodo_anio: ahora.getFullYear(), periodo_mes: ahora.getMonth() + 1,
    tipo_servicio: 'mantencion', fecha_programada: null, instalacion_id: 'inst-1', instalacion: 'Estanque LB-01',
    instalacion_tipo: 'estanque', patente: null, linea: null, faena_id: 'f-lb', faena_codigo: 'LB', faena: 'Lomas Bayas',
    pauta_id: PAUTA, pauta_nombre: 'Mantención estanque', pauta_borrador: false, pauta_items: 1,
    ejecucion_id: null, estado: 'pendiente', cumplida: false, es_recobro: false, es_comodin: false, origen: 'plan',
    numero_servicio: 'MAN-100007',
  }]
  fake.tablas.enex_pauta_items = [{
    id: ITEM, pauta_id: PAUTA, bloque: 'Estanque', bloque_orden: 1, orden: 1, codigo: 'E-01',
    descripcion: 'Revisar válvula de despacho', periodicidad: 'mensual', tipo_campo: 'ok_nook', unidad: null,
    valor_referencia: null, tolerancia_min: null, tolerancia_max: null, requiere_foto: false, obligatorio: false,
    critico: false, activo: true,
  }]
  fake.tablas.v_enex_plan_tareas = []
  fake.tablas.v_enex_terreno_instalaciones = []
  fake.tablas.v_enex_pauta_lugar_items = []
  fake.tablas.ejecuciones_enex = []
  fake.rpcs.rpc_enex_ejecutar_pauta = (a, db) => {
    const ya = db.tablas.ejecuciones_enex.find((e) => e.client_uuid === a.p_client_uuid)
    if (!ya) db.tablas.ejecuciones_enex.push({ client_uuid: a.p_client_uuid, items: a.p_items, firma: a.p_firma_mandante_url, firmante: a.p_firmante_mandante })
    return { success: true, ejecucion_id: 'ej-enex-1', estado: 'cumplida' }
  }
  // [MIG735] Estos casos prueban la pauta: el inicio seguro ya tiene visto bueno.
  fake.rpcs.rpc_inicio_seguro_estado = () => INICIO_APROBADO
}

const INICIO_APROBADO = {
  id: 'is-1', client_uuid: 'c0000000-0000-4000-8000-0000000000f1', programacion_id: PROG, tarea: 'Mantención',
  cuadrilla: [], art: {}, psgcc: [], bloqueos: [], sin_bloqueo_motivo: 'Solo inspección visual', estado: 'aprobado',
  solicitado_at: new Date().toISOString(), decidido_at: new Date().toISOString(), decidido_por_nombre: 'Prevencionista Prueba',
  comentario: null, detenido_motivo: null, escalado_at: null, minutos_escalamiento: 10,
}

/** Sin señal la app lee el visto bueno guardado en el teléfono. */
async function inicioAprobadoEnTelefono(page: Page) {
  await page.addInitScript(([prog, v]) => {
    const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })
    localStorage.setItem(`inicio-seguro-estado:${prog}:${hoy}`, v)
  }, [PROG, JSON.stringify(INICIO_APROBADO)] as const)
}

/** Abre (si hace falta) la actividad y la marca OK. Bloque y actividad pueden venir abiertos. */
async function marcarOk(page: Page) {
  const ok = page.getByRole('button', { name: /^OK$/ })
  const actividad = page.getByText('Revisar válvula de despacho')
  if (!(await actividad.isVisible().catch(() => false))) await page.getByRole('button', { name: /Estanque/ }).first().click()
  if (!(await ok.isVisible().catch(() => false))) await actividad.click()
  await ok.click()
}

async function firmar(page: Page, n: number) {
  const canvas = page.locator('canvas').nth(n)
  await canvas.scrollIntoViewIfNeeded()
  const b = (await canvas.boundingBox())!
  await page.mouse.move(b.x + 20, b.y + 20)
  await page.mouse.down()
  await page.mouse.move(b.x + 120, b.y + 60, { steps: 8 })
  await page.mouse.move(b.x + 200, b.y + 30, { steps: 8 })
  await page.mouse.up()
  await page.getByRole('button', { name: 'Guardar firma' }).nth(n).click()
}

test('ENEX: servicio completo en modo avión (fotos antes/después + firma) y sube una vez', async ({ page, modoAvion, conSesion, fake, erroresJs }) => {
  servidorEnex(fake)
  await inicioAprobadoEnTelefono(page)
  await conSesion()
  await prepararSinSenal(page, '/m/enex/')
  await expect(page.getByText(/disponibles sin internet|listo para trabajar sin señal/)).toBeVisible({ timeout: 30_000 })

  await modoAvion(true)
  await page.goto('/m/enex/')
  await page.getByRole('button', { name: /Agenda del mes/ }).click()
  await page.getByText('Estanque LB-01').first().click()
  await expect(page).toHaveURL(new RegExp(`/m/enex/servicio/\\?id=${PROG}`))
  // [MIG777] El número único del servicio se ve en la cabecera (también sin señal).
  await expect(page.getByTestId('numero-servicio')).toHaveText('N° MAN-100007')
  await marcarOk(page)
  const fotos = page.locator('input[type="file"]')
  await fotos.nth(0).setInputFiles(FOTO)                                       // antes
  await fotos.nth(1).setInputFiles(FOTO)                                       // después
  await expect(page.getByRole('button', { name: /Antes \(1\)/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Después \(1\)/ })).toBeVisible()

  await firmar(page, 0)                                                        // técnico
  await page.getByPlaceholder('Nombre de quien firma (ESM/ENEX)').fill('Encargado ESM')
  await firmar(page, 0)                                                        // mandante (el del técnico ya es imagen)
  await page.getByRole('button', { name: /Cerrar \(cumplida\)/ }).click()
  await expect(page.getByText(/Guardado en el teléfono/).first()).toBeVisible()
  expect(fake.tablas.ejecuciones_enex).toHaveLength(0)

  await modoAvion(false)
  await expect.poll(() => fake.tablas.ejecuciones_enex.length, { timeout: 40_000 }).toBe(1)
  const e = fake.tablas.ejecuciones_enex[0]
  expect(e.firmante).toBe('Encargado ESM')
  expect(String(e.firma)).toContain('http')
  const it = (e.items as { pauta_item_id: string; resultado: string; fotos_antes?: string[]; fotos_despues?: string[] }[])[0]
  expect(it.resultado).toBe('ok')
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('ENEX: se pierde la respuesta al cerrar → no se duplica', async ({ page, conSesion, fake }) => {
  test.slow()
  servidorEnex(fake)
  await conSesion()
  await prepararSinSenal(page, '/m/enex/')
  await expect(page.getByText(/disponibles sin internet|listo para trabajar sin señal/)).toBeVisible({ timeout: 30_000 })
  fake.perderRespuesta.add('rpc_enex_ejecutar_pauta')
  await page.goto(`/m/enex/servicio/?id=${PROG}`)
  await marcarOk(page)
  const fotos = page.locator('input[type="file"]')
  await fotos.nth(0).setInputFiles(FOTO)
  await fotos.nth(1).setInputFiles(FOTO)
  await firmar(page, 0)
  await page.getByPlaceholder('Nombre de quien firma (ESM/ENEX)').fill('Encargado ESM')
  await firmar(page, 0)
  await page.getByRole('button', { name: /Cerrar \(cumplida\)/ }).click()
  // El agente de ENEX reintenta solo cada minuto.
  await expect.poll(() => fake.rpcLlamadas('rpc_enex_ejecutar_pauta').length, { timeout: 80_000 }).toBeGreaterThanOrEqual(2)
  expect(fake.tablas.ejecuciones_enex).toHaveLength(1)
  // Las 2 fotos y las 2 firmas subieron una sola vez (el reintento no las repite).
  const subidas = (fake.tablas.__storage ?? []).map((f) => String(f.path))
  expect(subidas.filter((x) => x.includes('/enex/'))).toHaveLength(2)
  expect(subidas.filter((x) => x.includes('enex-firmas/'))).toHaveLength(2)
})

// [MIG776] El mandante exige la calibración en PAPEL: la pauta trae el paso
// REG.PAPEL y la app, en vez de la pauta digital, pide la foto de las hojas.
// Sin foto no cierra; con foto cierra sin señal y la foto viaja como registro.
test('ENEX: calibración en papel — sin foto de la hoja no cierra; con foto sube como registro', async ({ page, modoAvion, conSesion, fake, erroresJs }) => {
  servidorEnex(fake)
  const p = fake.tablas.v_enex_terreno_pendientes[0]
  Object.assign(p, { tipo_servicio: 'calibracion', instalacion: 'Surtidor EDS-01', instalacion_tipo: 'surtidor', pauta_nombre: 'Pauta Calibración EESS', pauta_items: 2 })
  fake.tablas.enex_pauta_items = [
    { ...fake.tablas.enex_pauta_items[0], descripcion: 'Corrida 1 medidor (L)', tipo_campo: 'medicion', codigo: 'C1.MED', bloque: '3. Corridas medidor vs patrón', bloque_orden: 3 },
    { ...fake.tablas.enex_pauta_items[0], id: 'c0000000-0000-4000-8000-0000000000b2', codigo: 'REG.PAPEL', bloque: '5. Registro de calibración en papel', bloque_orden: 5,
      descripcion: 'Foto de la hoja de calibración en papel (completa, legible y firmada)', requiere_foto: true, obligatorio: true },
  ]
  await inicioAprobadoEnTelefono(page)
  await conSesion()
  await prepararSinSenal(page, '/m/enex/')
  await expect(page.getByText(/disponibles sin internet|listo para trabajar sin señal/)).toBeVisible({ timeout: 30_000 })

  await modoAvion(true)
  await page.goto(`/m/enex/servicio/?id=${PROG}`)
  const papel = page.getByTestId('calibracion-papel')
  await expect(papel).toBeVisible({ timeout: 20_000 })
  // La pauta digital no aparece: la calibración se llena en papel.
  await expect(page.getByText('Corrida 1 medidor (L)')).toHaveCount(0)

  await firmar(page, 0)
  await page.getByPlaceholder('Nombre de quien firma (ESM/ENEX)').fill('Encargado ESM')
  await firmar(page, 0)
  await page.getByRole('button', { name: /Cerrar \(cumplida\)/ }).click()
  await expect(page.getByText(/Falta la foto de la hoja de calibración en papel/).first()).toBeVisible()

  await page.getByTestId('papel-camara').setInputFiles(FOTO)
  await expect(papel.getByText('Hoja 1')).toBeVisible()
  await page.getByRole('button', { name: /Cerrar \(cumplida\)/ }).click()
  await expect(page.getByText(/Guardado en el teléfono/).first()).toBeVisible()

  await modoAvion(false)
  await expect.poll(() => fake.tablas.ejecuciones_enex.length, { timeout: 40_000 }).toBe(1)
  const its = fake.tablas.ejecuciones_enex[0].items as { pauta_item_id: string; resultado: string; fotos_despues?: string[] }[]
  const hoja = its.find((i) => i.pauta_item_id === 'c0000000-0000-4000-8000-0000000000b2')!
  expect(hoja.resultado).toBe('ok')
  expect(hoja.fotos_despues?.length).toBe(1)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

// 17-12-2026: ESM devuelve la hoja firmada en PDF, a veces días después. Antes no
// había dónde subirla: la app solo aceptaba fotos.
test('ENEX: subir el certificado firmado en PDF sin señal → queda cumplida y sube una vez', async ({ page, modoAvion, conSesion, fake, erroresJs }) => {
  servidorEnex(fake)
  // Sin inicio seguro: el trabajo ya se hizo, solo falta el papel.
  fake.rpcs.rpc_inicio_seguro_estado = () => null
  Object.assign(fake.tablas.v_enex_terreno_pendientes[0], { tipo_servicio: 'calibracion', instalacion: 'EESS Encuentro', faena: 'Centinela', instalacion_tipo: 'eess' })
  fake.tablas.enex_ejecuciones = []
  fake.rpcs.rpc_enex_registrar_ejecucion = (a, db) => {
    const ya = db.tablas.enex_ejecuciones.find((x) => x.programacion_id === a.p_programacion_id)
    const fila = { programacion_id: a.p_programacion_id, firma_mandante_url: a.p_firma_mandante_url, firmante: a.p_firmante_mandante, fecha: a.p_fecha }
    if (ya) Object.assign(ya, fila); else db.tablas.enex_ejecuciones.push({ id: 'ej-cert', ...fila })
    return { success: true, estado: 'cumplida', cumplida: true }
  }
  fake.rpcs.rpc_enex_guardar_informe_pdf = (a, db) => {
    Object.assign(db.tablas.enex_ejecuciones.find((x) => x.id === a.p_ejecucion_id)!, { informe_pdf_url: a.p_url })
    return { success: true }
  }
  await conSesion()
  await prepararSinSenal(page, '/m/enex/')
  await expect(page.getByText(/disponibles sin internet|listo para trabajar sin señal/)).toBeVisible({ timeout: 30_000 })

  await modoAvion(true)
  await page.goto(`/m/enex/servicio/?id=${PROG}`)
  await page.getByRole('button', { name: /Subir certificado firmado/ }).click()
  const modal = page.getByTestId('certificado-firmado')
  await modal.getByRole('button', { name: 'Guardar' }).click()
  await expect(modal.getByRole('alert')).toContainText('Elige el PDF o la foto')
  // Un archivo cualquiera renombrado a .pdf no pasa.
  await page.getByTestId('certificado-archivo').setInputFiles({ name: 'malo.pdf', mimeType: 'application/pdf', buffer: Buffer.from('hola') })
  await expect(modal.getByRole('alert')).toContainText('no es un PDF válido')
  await page.getByTestId('certificado-archivo').setInputFiles({ name: 'Cert firmado.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 firmado') })
  await expect(modal.getByText('Cert firmado.pdf')).toBeVisible()
  await modal.getByRole('button', { name: 'Guardar' }).click()
  await expect(modal.getByRole('alert')).toContainText('quien firmó por ESM')
  await modal.getByLabel('¿Quién firmó por ESM?').fill('Encargado ESM')
  // En un teléfono chico nada se sale de la pantalla.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/certificado-firmado.png' })
  await modal.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText(/Guardado en el teléfono/).first()).toBeVisible()
  await expect(page.getByText('Por enviar (1)')).toBeVisible()
  expect(fake.tablas.enex_ejecuciones).toHaveLength(0)

  await modoAvion(false)
  await expect.poll(() => fake.tablas.enex_ejecuciones[0]?.informe_pdf_url, { timeout: 40_000 }).toContain('certificado-firmado_')
  const e = fake.tablas.enex_ejecuciones[0]
  expect(fake.tablas.enex_ejecuciones).toHaveLength(1)
  expect(e.firmante).toBe('Encargado ESM')
  expect(e.firma_mandante_url).toBe(e.informe_pdf_url)
  const certs = (fake.tablas.__storage ?? []).map((x) => String(x.path)).filter((x) => x.includes('certificado-firmado_'))
  expect(certs).toHaveLength(1)
  await expect(page.getByText(/Por enviar/)).toHaveCount(0, { timeout: 20_000 })
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('ENEX: desde el panel se sube la foto del certificado de un camión por asignar', async ({ page, conSesion, fake }) => {
  const hoy = new Date()
  const dia = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-01`
  fake.comoPerfil({ rol: 'administrador', app_terreno: null, nombre_completo: 'Oficina' }, null)
  const inst = { id: 'i-cam', faena_id: 'f-cen', nombre: 'Camión por asignar', tipo: 'camion', patente: null, linea: 'combustible', activo: true, es_comodin: true }
  fake.tablas.enex_faenas = [{ id: 'f-cen', codigo: 'CENTINELA', nombre: 'Centinela', activo: true, trimestre_ancla: 1 }]
  fake.tablas.enex_instalaciones = [inst]
  fake.tablas.v_enex_kpi_mensual = []
  fake.tablas.v_enex_panel_mensual = [{
    programacion_id: PROG, periodo_anio: hoy.getFullYear(), periodo_mes: hoy.getMonth() + 1, tipo_servicio: 'calibracion',
    fecha_programada: dia, instalacion_id: 'i-cam', instalacion: 'Camión por asignar', instalacion_tipo: 'camion', patente: null,
    faena_id: 'f-cen', faena_codigo: 'CENTINELA', faena: 'Centinela', ejecucion_id: null, estado: null, cumplida: false,
    es_comodin: true, evidencia_urls: null, firma_mandante_url: null, informe_pdf_url: null,
  }]
  fake.tablas.enex_ejecuciones = []
  const pasos: string[] = []
  fake.rpcs.rpc_enex_terreno_camion = (a) => { pasos.push(`patente ${a.p_patente}`); return { success: true } }
  fake.rpcs.rpc_enex_registrar_ejecucion = (a, db) => {
    pasos.push('registro')
    db.tablas.enex_ejecuciones.push({ id: 'ej-1', programacion_id: a.p_programacion_id, firma_mandante_url: a.p_firma_mandante_url })
    return { success: true, estado: 'cumplida', cumplida: true }
  }
  fake.rpcs.rpc_enex_guardar_informe_pdf = (a) => { pasos.push(`informe ${String(a.p_url).split('.').pop()}`); return { success: true } }
  await conSesion()
  await page.goto('/dashboard/enex/')
  await page.getByRole('button', { name: /Prog\./ }).first().click({ timeout: 30_000 })
  await page.getByRole('button', { name: /Subir certificado firmado/ }).click()
  const modal = page.getByTestId('certificado-firmado')
  await page.getByTestId('certificado-archivo').setInputFiles(FOTO)
  await expect(modal.getByText('Hoja 1')).toBeVisible()
  await modal.getByLabel('¿Quién firmó por ESM?').fill('Encargado ESM')
  await modal.getByRole('button', { name: 'Guardar' }).click()
  await expect(modal.getByRole('alert')).toContainText('Falta la patente')
  await modal.getByLabel('Patente del camión calibrado').fill('tbgj-72')
  await modal.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText(/Certificado guardado/).first()).toBeVisible({ timeout: 20_000 })
  expect(pasos).toEqual(['patente TBGJ72', 'registro', 'informe pdf'])
})

test('ENEX: en una mantención no se ofrece subir certificado', async ({ page, conSesion, fake }) => {
  servidorEnex(fake)
  await conSesion()
  await page.goto(`/m/enex/servicio/?id=${PROG}`)
  await expect(page.getByText('Estanque LB-01').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('button', { name: /Subir certificado firmado/ })).toHaveCount(0)
})

// 16-12-2026: «Hoy» decía «No tienes tareas» con 23 servicios vencidos sin cerrar.
test('ENEX: «Hoy» avisa lo atrasado y lleva a la agenda', async ({ page, conSesion, fake }) => {
  servidorEnex(fake)
  const iso = (dias: number) => new Date(Date.now() + dias * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })
  const base = fake.tablas.v_enex_terreno_pendientes[0]
  fake.tablas.v_enex_terreno_pendientes = [
    { ...base, instalacion: 'Semimóvil atrasado', fecha_programada: iso(-3) },
    { ...base, programacion_id: PROG.replace('e1', 'e2'), instalacion: 'Rack por firmar', fecha_programada: iso(-1), ejecucion_id: 'ej-2', estado: 'ejecutada' },
    { ...base, programacion_id: PROG.replace('e1', 'e3'), instalacion: 'Por reprogramar', fecha_programada: iso(-2), por_reprogramar_motivo: 'Lo pidió ESM' },
  ]
  await conSesion()
  await page.goto('/m/enex/')
  const tarjeta = page.getByTestId('enex-atrasados')
  await expect(tarjeta).toContainText('1 servicio atrasado · 1 espera firma')
  await tarjeta.click()
  await expect(page.getByText('Semimóvil atrasado').first()).toBeVisible()
  await expect(page.getByText('ATRASADO', { exact: true }).first()).toBeVisible()
})
