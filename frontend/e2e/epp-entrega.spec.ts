// [MIG750] Entrega de EPP en el teléfono del prevencionista:
//   1. El mecánico de Coquimbo no está en la lista → se agrega ahí mismo
//      (RUT validado antes de guardar) y se le entrega EPP con su firma.
//   2. Sin señal: la entrega queda «⏳ Guardada en el teléfono» y se envía
//      sola al volver la señal, una vez, con la firma en la ruta del cliente_uuid.
import { test, expect, sinPantallaDeError } from './fixtures'
import type { Page } from '@playwright/test'
import type { FakeSupabase } from './fake-supabase'

const CQB = '75000000-0000-4000-8000-000000000001'
const ROM = '75000000-0000-4000-8000-000000000002'
const JUAN = '75000000-0000-4000-8000-0000000000aa'
const CAPT = process.env.E2E_CAPTURAS
const foto = async (page: Page, nombre: string) => { if (CAPT) await page.screenshot({ path: `${CAPT}/${nombre}.png`, fullPage: true }) }

const cat = (codigo: string, nombre: string, categoria: string, orden: number, extra: Record<string, unknown> = {}) => ({
  codigo, nombre, categoria, orden, requiere_talla: false, vida_util_meses: 12, tipo_talla: null, basico: false, activo: true, ...extra,
})

function servidorEpp(fake: FakeSupabase) {
  fake.comoPerfil({ rol: 'prevencionista', nombre_completo: 'APR de Prueba' }, null)
  fake.tablas.faenas.push(
    { id: CQB, codigo: 'FAE-TALLER-CQB', nombre: 'Taller Pillado — Coquimbo' },
    { id: ROM, codigo: 'FAE-CMP-ROMERAL', nombre: 'CMP — Romeral' },
  )
  fake.tablas.prevencion_faena_tipos = [{ faena_id: ROM }]
  fake.tablas.prevencion_reportabilidad_items = []
  fake.tablas.prevencion_epp_catalogo = [
    cat('casco', 'Casco de seguridad', 'Cabeza', 10, { basico: true }),
    cat('zapatos', 'Zapatos de seguridad', 'Pies', 60, { requiere_talla: true, tipo_talla: 'calzado', basico: true }),
  ]
  fake.tablas.prevencion_personal = [{
    id: JUAN, nombres: 'Juan', apellidos: 'Pérez Rojas', rut: '12345678-5', faena_codigo: 'ROMERAL', cargo: 'Operador',
    faena_id: ROM, tallas: { calzado: '41' }, activo: true,
  }]
  fake.tablas.prevencion_epp_entregas = [{ personal_id: JUAN, anulada: false }]
  fake.tablas.v_prevencion_epp_entregas = []
  fake.tablas.v_epp_estado_trabajador = []
  fake.rpcs.fn_prevencion_epp_agregar_trabajador = (a, db) => {
    const p = a.p as { id: string; nombre: string; rut: string; cargo: string | null; faena_id: string }
    const ya = db.tablas.prevencion_personal.find((x) => x.rut === p.rut)
    if (ya) return { ...ya, nombre: `${ya.nombres} ${ya.apellidos}`, ya_existia: true }
    const [nombres, ...resto] = p.nombre.split(' ')
    db.tablas.prevencion_personal.push({ id: p.id, nombres, apellidos: resto.join(' '), rut: p.rut, cargo: p.cargo,
      faena_codigo: 'COQUIMBO', faena_id: p.faena_id, tallas: {}, activo: true })
    return { id: p.id, nombre: p.nombre, rut: p.rut, cargo: p.cargo, faena_codigo: 'COQUIMBO', faena_id: p.faena_id, tallas: {}, ya_existia: false }
  }
  fake.tablas.__recibidas = []
  fake.rpcs.fn_prevencion_epp_registrar = (a, db) => {
    const p = a.p as { cliente_uuid: string }
    const ya = db.tablas.__recibidas.find((x) => (x.p as { cliente_uuid: string }).cliente_uuid === p.cliente_uuid)
    if (ya) return ya.id
    db.tablas.__recibidas.push({ id: `ent-${db.tablas.__recibidas.length + 1}`, p })
    return `ent-${db.tablas.__recibidas.length}`
  }
}

async function firmar(page: Page) {
  const lienzo = page.locator('canvas').last()
  await lienzo.scrollIntoViewIfNeeded()
  const b = (await lienzo.boundingBox())!
  await page.mouse.move(b.x + 20, b.y + 30); await page.mouse.down()
  await page.mouse.move(b.x + 160, b.y + 70, { steps: 10 }); await page.mouse.up()
  await expect(page.getByText('✓ Firma lista')).toBeVisible()
}

test('EPP: agrega a un mecánico de Coquimbo que no estaba y le entrega EPP con firma', async ({ page, conSesion, fake, erroresJs }) => {
  servidorEpp(fake)
  await conSesion()
  await page.goto('/m/prevencion/epp/')
  await page.getByRole('button', { name: /Nueva entrega/ }).click()
  await page.getByLabel('Buscar trabajador').fill('Pedro')
  await expect(page.getByText(/No aparece nadie con «Pedro»/)).toBeVisible()
  await page.getByRole('button', { name: /Agregar trabajador/ }).click()

  // Lo que falta se dice antes de guardar: RUT con dígito malo.
  await expect(page.getByLabel('Nombre y apellido')).toHaveValue('Pedro')
  await page.getByLabel('Nombre y apellido').fill('Pedro Mecánico Soto')
  await page.getByLabel('RUT', { exact: true }).fill('11.111.111-2')
  await expect(page.getByText(/El RUT no es válido/)).toBeVisible()
  await page.getByRole('button', { name: 'Agregar y seguir' }).click()
  expect(fake.rpcLlamadas('fn_prevencion_epp_agregar_trabajador')).toHaveLength(0)
  await page.getByLabel('RUT', { exact: true }).fill('11.111.111-1')
  await page.getByLabel('Cargo (opcional)').fill('Mecánico')
  await page.getByLabel('Faena donde trabaja').selectOption(CQB)
  await foto(page, 'epp-01-agregar-trabajador')
  await page.getByRole('button', { name: 'Agregar y seguir' }).click()
  await expect(page.getByText(/Trabajador agregado: Pedro Mecánico Soto/)).toBeVisible()

  // Faena del trabajador (no se elige aparte) y motivo «Primera entrega».
  await expect(page.getByText(/Faena: Taller Pillado — Coquimbo/)).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Primera entrega' })).toHaveAttribute('aria-checked', 'true')
  const instruccion = page.getByRole('checkbox', { name: /Le expliqué cómo usar/ })
  await expect(instruccion).not.toBeChecked()

  await page.getByRole('button', { name: /Casco de seguridad/ }).click()
  await page.getByRole('button', { name: /Zapatos de seguridad/ }).click()
  await expect(page.getByText(/Talla de: Zapatos de seguridad/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Registrar entrega' })).toBeDisabled()
  await page.getByRole('group', { name: /Talla de Zapatos/ }).getByRole('button', { name: '42', exact: true }).click()
  await instruccion.check()
  await firmar(page)
  await expect(page.getByText(/^Falta:/)).toHaveCount(0)
  await foto(page, 'epp-02-lista-para-registrar')
  await page.getByRole('button', { name: 'Registrar entrega' }).click()
  await expect(page.getByText(/Entrega registrada: Pedro Mecánico Soto/)).toBeVisible()

  const llamadas = fake.rpcLlamadas('fn_prevencion_epp_registrar')
  expect(llamadas).toHaveLength(1)
  const p = (llamadas[0].cuerpo as { p: Record<string, unknown> }).p
  const nuevo = fake.tablas.prevencion_personal.find((x) => x.rut === '11111111-1')!
  expect(p.personal_id).toBe(nuevo.id)
  expect(p.faena_id).toBe(CQB)
  expect(p.motivo).toBe('ingreso')
  expect(p.instruccion_uso).toBe(true)
  expect(p.items).toEqual(expect.arrayContaining([{ epp_codigo: 'zapatos', cantidad: 1, talla: '42' }]))
  expect(String(p.firma_path)).toContain(`${p.cliente_uuid}-firma.png`)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})

test('EPP sin señal: queda guardada en el teléfono y se envía sola al volver la señal', async ({ page, conSesion, fake, modoAvion, erroresJs }) => {
  servidorEpp(fake)
  await conSesion()
  await page.goto('/m/prevencion/epp/')
  await page.getByRole('button', { name: /Nueva entrega/ }).click()
  await expect(page.getByText('Juan Pérez Rojas')).toBeVisible()

  await modoAvion(true)
  await page.getByLabel('Buscar trabajador').fill('juan')
  await page.getByRole('button', { name: /Juan Pérez Rojas/ }).click()
  // Ya recibió antes → «Reposición»; la talla de zapatos se recuerda.
  await expect(page.getByRole('radio', { name: 'Reposición' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('button', { name: /Zapatos de seguridad/ }).click()
  await expect(page.getByRole('group', { name: /Talla de Zapatos/ }).getByRole('button', { name: '41', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await firmar(page)
  await page.getByRole('button', { name: 'Registrar entrega' }).click()
  await expect(page.getByText(/Guardada en el teléfono, se envía sola cuando haya señal/)).toBeVisible()
  await expect(page.getByText('1 entrega guardada en el teléfono')).toBeVisible()
  await foto(page, 'epp-03-guardada-sin-senal')
  expect(fake.rpcLlamadas('fn_prevencion_epp_registrar')).toHaveLength(0)

  // Vuelve la señal y nadie aprieta nada: se envía sola, una vez.
  await modoAvion(false)
  await expect.poll(() => fake.tablas.__recibidas.length, { timeout: 60_000 }).toBe(1)
  await expect(page.getByText('1 entrega guardada en el teléfono')).toHaveCount(0)
  const p = fake.tablas.__recibidas[0].p as Record<string, unknown>
  expect(p.personal_id).toBe(JUAN)
  expect(p.faena_id).toBe(ROM)
  expect(p.motivo).toBe('reposicion')
  expect(p.instruccion_uso).toBe(false)
  const firmas = (fake.tablas.__storage ?? []).filter((f) => String(f.path).includes('/epp/'))
  expect(firmas).toHaveLength(1)
  expect(String(firmas[0].path)).toContain(`${p.cliente_uuid}-firma.png`)
  await sinPantallaDeError(page)
  expect(erroresJs).toEqual([])
})
