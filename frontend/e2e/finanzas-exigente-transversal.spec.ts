// VERIFICACIÓN INDEPENDIENTE «exigente» de contabilidad/finanzas — lo que vale
// para TODAS las pantallas: permisos, sin señal (y nada financiero guardado en
// el equipo), accesibilidad axe con sus modales, teclado, y teléfono de 360 px
// contra escritorio. Datos INVENTADOS.
import type { Locator, Page } from '@playwright/test'
import { test, expect, sinPantallaDeError } from './fixtures'
import type { FakeSupabase } from './fake-supabase'
import {
  botonesDeDedo, comoFinanzas, guardadoConsultas, MARCA, montarCierre, montarCobranza, montarConciliacion,
  montarEstadosPago, montarFlujoCaja, montarProveedores, montarPublico, montarResultado, montarTarifas, sinPermiso,
  sinScrollHorizontal, sinViolacionesGraves, CTR_T, TITULOS_CIERRE, TOKEN,
} from './finanzas-exigente-datos'

type Pantalla = {
  nombre: string
  ruta: string
  montar: (f: FakeSupabase) => unknown
  listo: (p: Page) => Locator
  /** RPC con que la pantalla pregunta (el servidor decide el permiso). */
  puerta: string[]
  aviso: string
  /** Botones de dinero que, sin señal, deben quedar «Necesita señal» y deshabilitados. */
  dinero?: (p: Page) => Locator
  /** El aviso «Necesita señal» va junto al botón y no dentro (proveedores). */
  senalAlLado?: boolean
  preparar?: (p: Page) => Promise<void>
}

const SENAL = /Necesita señal/
const PANTALLAS: Pantalla[] = [
  { nombre: 'conciliación', ruta: '/dashboard/finanzas/conciliacion/', montar: montarConciliacion, puerta: ['rpc_banco_bandeja'],
    listo: (p) => p.getByRole('heading', { name: 'Conciliación bancaria' }), aviso: 'No tiene permiso para ver la conciliación bancaria',
    dinero: (p) => p.getByRole('button', { name: SENAL }) },
  { nombre: 'cobranza', ruta: '/dashboard/finanzas/cobranza/', montar: montarCobranza, puerta: ['rpc_cxc_cartera', 'rpc_cobranza_hoy'],
    listo: (p) => p.getByText('Hoy en cobranza'), aviso: 'No tiene permiso para ver la cobranza',
    dinero: (p) => p.getByRole('group', { name: /^Acciones para/ }).getByRole('button', { name: /Registrar gestión|Promesa de pago/ }) },
  { nombre: 'flujo de caja', ruta: '/dashboard/finanzas/flujo-caja/', montar: montarFlujoCaja, puerta: ['rpc_cobranza_flujo_caja'],
    listo: (p) => p.getByRole('heading', { name: 'Flujo de caja: cobros esperados' }), aviso: 'No tiene permiso para ver el flujo de caja' },
  { nombre: 'estados de pago', ruta: '/dashboard/finanzas/estados-pago/', montar: (f) => montarEstadosPago(f), puerta: ['rpc_estado_pago_lista'],
    listo: (p) => p.getByRole('heading', { name: 'Estados de pago' }), aviso: 'No tiene permiso para ver los estados de pago',
    dinero: (p) => p.getByRole('button', { name: SENAL }) },
  { nombre: 'tarifas', ruta: '/dashboard/comercial/tarifas/', montar: montarTarifas, puerta: ['rpc_tarifas_panel'],
    listo: (p) => p.getByRole('heading', { name: 'Tarifas de arriendo' }), aviso: 'No tiene permiso para ver las tarifas',
    preparar: async (p) => { await p.getByLabel('Contrato').selectOption(CTR_T) },
    dinero: (p) => p.getByRole('button', { name: SENAL }) },
  { nombre: 'proveedores', ruta: '/dashboard/finanzas/proveedores/', montar: montarProveedores, puerta: ['rpc_sii_bandeja'],
    listo: (p) => p.getByRole('heading', { name: 'Facturas de proveedores' }), aviso: 'No tiene permiso para ver las facturas de proveedores',
    dinero: (p) => p.getByRole('button', { name: /^(Aceptar|Reclamar) factura 1002$/ }), senalAlLado: true },
  { nombre: 'resultado', ruta: '/dashboard/gerencia/resultado/', montar: montarResultado, puerta: ['rpc_resultado_mes'],
    listo: (p) => p.getByRole('heading', { name: 'Resultado por equipo' }), aviso: 'No tiene permiso para ver el resultado por equipo' },
  { nombre: 'cierre', ruta: '/dashboard/finanzas/cierre/', montar: (f) => montarCierre(f), puerta: ['rpc_cierre_mes'],
    listo: (p) => p.getByRole('heading', { name: 'Cierre del mes' }), aviso: 'No tiene permiso para ver el cierre del mes',
    dinero: (p) => p.getByRole('button', { name: SENAL }) },
]

/** Todas las RPC financieras (lectura y escritura) que conoce SICOM. */
const RPC_FINANZAS = /^rpc_(banco|cxc|cobranza|estado_pago|tarifa|contrato_condicion|cliente_regla|reglas_referencia|sii|resultado|cierre)/
const rpcsFinancieras = (fake: FakeSupabase) => fake.llamadas.filter((l) => l.ruta.startsWith('rpc/')).map((l) => l.ruta.slice(4)).filter((n) => RPC_FINANZAS.test(n))

// ══ 2. Permisos ═════════════════════════════════════════════════════════════

for (const p of PANTALLAS) {
  test(`permisos · ${p.nombre}: sin permiso ve el aviso, ningún dato ni botón, y solo se pregunta al servidor`, async ({ page, fake, conSesion, erroresJs }) => {
    p.montar(fake) // si la pantalla pidiera algo más que la «puerta», contestaría con datos y se notaría
    fake.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Bodega Ficticia' }, null)
    for (const r of p.puerta) fake.rpcs[r] = sinPermiso()
    await conSesion()
    await page.goto(p.ruta)
    await expect(page.getByText(p.aviso)).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText(MARCA)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Necesita señal|Subir cartola|Archivo para Softland|Generar|Firmar|Aceptar|Reclamar|Promesa|Nueva tarifa|Importar/ })).toHaveCount(0)
    const llamadas = rpcsFinancieras(fake)
    expect(llamadas.filter((n) => !p.puerta.includes(n)), 'RPC de datos o de escritura llamadas sin permiso').toEqual([])
    // La puerta se pregunta, a lo más con el reintento de React Query: no se martilla el servidor.
    for (const r of p.puerta) expect(llamadas.filter((n) => n === r).length, r).toBeLessThanOrEqual(2)
    await sinPantallaDeError(page)
    expect(erroresJs).toEqual([])
  })
}

test('permisos · solo lectura: quien ve finanzas pero no opera no tiene botones de dinero', async ({ page, fake, conSesion }) => {
  fake.comoPerfil({ rol: 'gerencia', nombre_completo: 'Gerencia Ficticia' }, null)
  montarConciliacion(fake)
  const b = fake.rpcs.rpc_banco_bandeja
  fake.rpcs.rpc_banco_bandeja = (a, db) => ({ ...(b(a, db) as object), puede_operar: false })
  montarEstadosPago(fake)
  const l = fake.rpcs.rpc_estado_pago_lista
  fake.rpcs.rpc_estado_pago_lista = (a, db) => ({ ...(l(a, db) as object), puede_gestionar: false })
  const bandeja = montarProveedores(fake)
  bandeja.puede_decidir = false
  await conSesion()

  await page.goto('/dashboard/finanzas/conciliacion/')
  await expect(page.getByText(/DEPOSITO FACTURA 9001/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Subir cartola|Archivo para Softland|Confirmar|Ignorar|Cambiar/ })).toHaveCount(0)
  await page.goto('/dashboard/finanzas/estados-pago/')
  await expect(page.getByRole('cell', { name: /^CTR-FICT-A/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Generar|Archivo para Softland|Cruzar/ })).toHaveCount(0)
  await page.goto('/dashboard/finanzas/proveedores/')
  await expect(page.getByRole('heading', { name: 'Facturas de proveedores' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Aceptar|Reclamar) factura/ })).toHaveCount(0)
  expect(rpcsFinancieras(fake).filter((n) => !/bandeja|lista|fuga|detalle/.test(n))).toEqual([])
})

// ══ 3. Sin señal + nada financiero en IndexedDB ═════════════════════════════

for (const p of PANTALLAS) {
  test(`sin señal · ${p.nombre}: los botones de dinero dicen «Necesita señal» y no ejecutan; nada financiero queda en sicom-consultas`,
    async ({ page, fake, conSesion, modoAvion, erroresJs }) => {
      comoFinanzas(fake)
      p.montar(fake)
      // Hora en que el servidor entregó los datos financieros (el guardado del equipo va 1 s después de cada cambio).
      let entregado = 0
      for (const r of p.puerta) {
        const h = fake.rpcs[r]
        fake.rpcs[r] = (a, db) => { entregado = Date.now(); return h(a, db) }
      }
      await conSesion()
      await page.goto(p.ruta)
      await expect(p.listo(page)).toBeVisible({ timeout: 20_000 })
      await p.preparar?.(page)
      // Esperar a que el equipo haya guardado DESPUÉS de tener los datos financieros (y pasado el segundo de espera).
      await expect.poll(async () => {
        const g = await guardadoConsultas(page)
        return !!g && g.guardado_at > entregado && Date.now() > entregado + 1500
      }, { timeout: 20_000, message: 'la app guardó sus consultas en el equipo tras cargar la pantalla' }).toBe(true)
      const g = (await guardadoConsultas(page))!
      expect(g.json.includes(MARCA), 'datos financieros escritos en IndexedDB').toBe(false)
      expect(g.claves.filter((k) => /banco|cxc|cobranza|estado|tarifa|sii|resultado|cierre|referencia|finanz/i.test(k))).toEqual([])

      const escriturasAntes = rpcsFinancieras(fake).length
      await modoAvion(true)
      if (p.dinero) {
        const botones = p.dinero(page)
        await expect(botones.first()).toBeVisible()
        const n = await botones.count()
        for (let i = 0; i < n; i++) {
          await expect(botones.nth(i)).toBeDisabled()
          // Nunca un botón mudo: «Necesita señal» en el botón o, en proveedores, escrito al lado (con el motivo en el title).
          if (p.senalAlLado) await expect(botones.nth(i)).toHaveAttribute('title', 'Necesita señal')
          else await expect(botones.nth(i)).toContainText('Necesita señal')
        }
        if (p.senalAlLado) await expect(page.getByText('Necesita señal', { exact: true }).first()).toBeVisible()
        await botones.first().click({ force: true }).catch(() => undefined)
      }
      await expect(page.getByTestId('estado-conexion')).toContainText('Sin señal', { timeout: 30_000 })
      // Lo que estaba en pantalla sigue ahí; nada financiero salió.
      await expect(p.listo(page)).toBeVisible()
      expect(rpcsFinancieras(fake).length).toBe(escriturasAntes)
      await modoAvion(false)
      await sinPantallaDeError(page)
      expect(erroresJs).toEqual([])
    })
}

// ══ 6. Accesibilidad (axe) y teclado ════════════════════════════════════════

test.describe('accesibilidad', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    await conSesion()
  })

  test('axe · conciliación y sus 4 modales', async ({ page, fake }) => {
    montarConciliacion(fake)
    await page.goto('/dashboard/finanzas/conciliacion/')
    await expect(page.getByText(/DEPOSITO FACTURA 9001/)).toBeVisible()
    await sinViolacionesGraves(page, 'conciliación')
    await page.getByRole('region', { name: /Sin pista/ }).getByRole('button', { name: 'Ignorar', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Ignorar movimiento' })).toBeVisible()
    await sinViolacionesGraves(page, 'conciliación · ignorar', '[role="dialog"]')
    await page.keyboard.press('Escape')
    await page.getByRole('region', { name: /Revisar/ }).getByRole('button', { name: 'Cambiar' }).click()
    await expect(page.getByRole('dialog', { name: 'Conciliar movimiento' }).getByText(/Factura 9002/).first()).toBeVisible()
    await sinViolacionesGraves(page, 'conciliación · conciliar a mano', '[role="dialog"]')
    await page.keyboard.press('Escape')
    await page.getByRole('region', { name: /Sin pista/ }).getByRole('button', { name: 'Crear regla' }).click()
    await expect(page.getByRole('dialog', { name: 'Crear regla' })).toBeVisible()
    await sinViolacionesGraves(page, 'conciliación · regla', '[role="dialog"]')
    await page.keyboard.press('Escape')
    const csv = ['Fecha;Detalle;N° Documento;Cargo;Abono', '02-12-2026;DEPOSITO FICTICIO;;;1.000'].join('\r\n')
    await page.locator('#archivo-cartola').setInputFiles({ name: 'cartola.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') })
    await expect(page.getByRole('dialog', { name: 'Subir cartola' })).toBeVisible()
    await sinViolacionesGraves(page, 'conciliación · subir cartola', '[role="dialog"]')
  })

  test('axe · cobranza, flujo de caja y los modales de promesa, gestión, correo y ficha', async ({ page, fake }) => {
    montarCobranza(fake)
    montarFlujoCaja(fake)
    await page.goto('/dashboard/finanzas/cobranza/')
    await expect(page.getByText('Hoy en cobranza')).toBeVisible()
    await sinViolacionesGraves(page, 'cobranza')
    for (const [boton, dialogo] of [
      [`Promesa de pago de MINERA FICTICIA SUR SPA`, /Promesa de pago —/],
      [`Registrar gestión con MINERA FICTICIA SUR SPA`, /Registrar gestión —/],
      [`Preparar correo a MINERA FICTICIA SUR SPA`, /Preparar correo —/],
    ] as const) {
      await page.getByRole('button', { name: boton }).click()
      await expect(page.getByRole('dialog', { name: dialogo })).toBeVisible()
      await sinViolacionesGraves(page, `cobranza · ${boton.split(' ')[0]}`, '[role="dialog"]')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    await page.getByRole('button', { name: 'MINERA FICTICIA SUR SPA', exact: true }).first().click()
    await expect(page.getByRole('dialog', { name: 'MINERA FICTICIA SUR SPA' }).getByText('128 días')).toBeVisible()
    await sinViolacionesGraves(page, 'cobranza · ficha 360', '[role="dialog"]')
    await page.keyboard.press('Escape')

    await page.goto('/dashboard/finanzas/flujo-caja/')
    await page.getByRole('button', { name: 'Ver tabla' }).click()
    await expect(page.getByRole('row', { name: /^Semana del/ })).toHaveCount(12)
    await sinViolacionesGraves(page, 'flujo de caja')
  })

  test('axe · estados de pago (lista, detalle, ajuste y confirmación) y la página pública con el formulario abierto', async ({ page, fake }) => {
    montarEstadosPago(fake)
    montarPublico(fake)
    await page.goto('/dashboard/finanzas/estados-pago/')
    await expect(page.getByRole('cell', { name: /^CTR-FICT-A/ })).toBeVisible()
    await sinViolacionesGraves(page, 'estados de pago')
    await page.getByRole('button', { name: 'Ver estado de pago CTR-FICT-A' }).click()
    const detalle = page.getByRole('dialog', { name: /CTR-FICT-A/ })
    await expect(detalle.getByRole('region', { name: 'Patente ZZZZ-11' })).toBeVisible()
    await sinViolacionesGraves(page, 'estado de pago · detalle', '[role="dialog"]')
    await detalle.getByRole('button', { name: /Ajuste/ }).click()
    await expect(detalle.getByRole('group', { name: 'Ajuste manual' })).toBeVisible()
    await sinViolacionesGraves(page, 'estado de pago · ajuste', '[role="dialog"]')
    await detalle.getByRole('button', { name: /Enviar al cliente/ }).click()
    await expect(page.getByRole('button', { name: 'Sí, crear link' })).toBeVisible()
    await sinViolacionesGraves(page, 'estado de pago · confirmación', '[role="dialog"]')

    await page.goto(`/estado-pago/${TOKEN}/`)
    await expect(page.getByRole('heading', { name: 'CLIENTE FICTICIO SPA' })).toBeVisible()
    await sinViolacionesGraves(page, 'estado de pago público')
    await page.getByRole('button', { name: 'Aprobar' }).click()
    await expect(page.getByLabel('Su nombre y cargo')).toBeVisible()
    await sinViolacionesGraves(page, 'estado de pago público · aprobar')
  })

  test('axe · tarifas (contrato elegido, nueva tarifa, condiciones)', async ({ page, fake }) => {
    montarTarifas(fake)
    await page.goto('/dashboard/comercial/tarifas/')
    await page.getByLabel('Contrato').selectOption(CTR_T)
    await expect(page.getByText('Tarifas vigentes')).toBeVisible()
    await sinViolacionesGraves(page, 'tarifas')
    await page.getByRole('button', { name: 'Nueva tarifa' }).click()
    await expect(page.getByRole('dialog', { name: /Nueva tarifa/ })).toBeVisible()
    await sinViolacionesGraves(page, 'tarifas · nueva', '[role="dialog"]')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Cambiar' }).first().click()
    await expect(page.getByRole('dialog', { name: /Condiciones/ })).toBeVisible()
    await sinViolacionesGraves(page, 'tarifas · condiciones', '[role="dialog"]')
  })

  test('axe · proveedores (bandeja, aceptar y reclamar)', async ({ page, fake }) => {
    montarProveedores(fake)
    await page.goto('/dashboard/finanzas/proveedores/')
    await expect(page.getByRole('heading', { name: 'Facturas de proveedores' })).toBeVisible()
    await sinViolacionesGraves(page, 'proveedores')
    await page.getByRole('button', { name: 'Reclamar factura 1002' }).first().click()
    await expect(page.getByRole('dialog', { name: 'Reclamar factura 1002' })).toBeVisible()
    await sinViolacionesGraves(page, 'proveedores · reclamar', '[role="dialog"]')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Aceptar factura 1002' }).first().click()
    await expect(page.getByRole('dialog', { name: 'Aceptar factura 1002' })).toBeVisible()
    await sinViolacionesGraves(page, 'proveedores · aceptar', '[role="dialog"]')
  })

  test('axe · resultado por equipo (escritorio, detalle) y cierre del mes (firmar)', async ({ page, fake }) => {
    montarResultado(fake)
    montarCierre(fake)
    await page.setViewportSize({ width: 1366, height: 900 })
    await page.goto('/dashboard/gerencia/resultado/')
    await expect(page.getByRole('table', { name: /Resultado equipo de/ })).toBeVisible()
    await sinViolacionesGraves(page, 'resultado')
    await page.getByRole('button', { name: 'Ver detalle RRRR-11' }).click()
    await expect(page.getByRole('dialog', { name: 'Detalle RRRR-11' }).getByText('ARRIENDO RRRR-11')).toBeVisible()
    await sinViolacionesGraves(page, 'resultado · detalle', '[role="dialog"]')

    await page.goto('/dashboard/finanzas/cierre/')
    await expect(page.getByTestId('estado-cierre')).toHaveText('Abierto')
    await sinViolacionesGraves(page, 'cierre')
    await page.getByRole('button', { name: `Firmar: ${TITULOS_CIERRE[0]}` }).click()
    await expect(page.getByRole('dialog', { name: `Firmar: ${TITULOS_CIERRE[0]}` })).toBeVisible()
    await sinViolacionesGraves(page, 'cierre · firmar', '[role="dialog"]')
  })
})

/** Tab hasta que el foco llegue a `objetivo` (máx. `max` teclas). */
async function tabHasta(page: Page, objetivo: Locator, max = 40) {
  for (let i = 0; i < max; i++) {
    if (await objetivo.evaluate((el) => el === document.activeElement).catch(() => false)) return
    await page.keyboard.press('Tab')
  }
  await expect(objetivo).toBeFocused()
}

test.describe('solo teclado', () => {
  test.beforeEach(async ({ fake, conSesion }) => {
    comoFinanzas(fake)
    await conSesion()
  })

  test('cobranza: Enter abre la promesa, Tab no se escapa del diálogo, Escape cierra y el foco vuelve al botón', async ({ page, fake }) => {
    montarCobranza(fake)
    await page.goto('/dashboard/finanzas/cobranza/')
    const abrir = page.getByRole('button', { name: 'Promesa de pago de MINERA FICTICIA SUR SPA' })
    await abrir.focus()
    await page.keyboard.press('Enter')
    const dialogo = page.getByRole('dialog', { name: /Promesa de pago —/ })
    await expect(dialogo).toBeVisible()
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab')
      expect(await dialogo.evaluate((d) => d.contains(document.activeElement)), `Tab ${i + 1} dentro del diálogo`).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(dialogo).toHaveCount(0)
    await expect(abrir).toBeFocused()
  })

  test('estado de pago público: aprobar SOLO con teclado (Tab, escribir, Enter) = una aprobación', async ({ page, fake }) => {
    montarPublico(fake)
    await page.goto(`/estado-pago/${TOKEN}/`)
    await expect(page.getByRole('heading', { name: 'CLIENTE FICTICIO SPA' })).toBeVisible()
    await tabHasta(page, page.getByRole('button', { name: 'Aprobar' }))
    await page.keyboard.press('Enter')
    await tabHasta(page, page.getByLabel('Su nombre y cargo'))
    await page.keyboard.type('Encargada Ficticia, administradora')
    await tabHasta(page, page.getByRole('button', { name: 'Confirmar aprobación' }))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status').filter({ hasText: 'Estado de pago aprobado' })).toBeVisible()
    expect(fake.rpcLlamadas('rpc_estado_pago_responder')).toHaveLength(1)
    expect((fake.rpcLlamadas('rpc_estado_pago_responder')[0].cuerpo as { p_nombre: string }).p_nombre).toBe('Encargada Ficticia, administradora')
  })

  test('cierre: firmar con teclado; estados de pago y conciliación: Escape devuelve el foco', async ({ page, fake }) => {
    montarCierre(fake)
    montarEstadosPago(fake)
    montarConciliacion(fake)
    await page.goto('/dashboard/finanzas/cierre/')
    const titulo = TITULOS_CIERRE[4] // «Costos del mes revisados»: el sistema lo ve OK, no exige nota
    const abrir = page.getByRole('button', { name: `Firmar: ${titulo}` })
    await abrir.focus()
    await page.keyboard.press('Enter')
    const dialogo = page.getByRole('dialog', { name: `Firmar: ${titulo}` })
    await expect(dialogo).toBeVisible()
    await tabHasta(page, dialogo.getByRole('button', { name: 'Firmar', exact: true }))
    await page.keyboard.press('Enter')
    await expect(dialogo).toHaveCount(0)
    await expect.poll(() => fake.rpcLlamadas('rpc_cierre_firmar_item').length).toBe(1)

    await page.goto('/dashboard/finanzas/estados-pago/')
    const ver = page.getByRole('button', { name: 'Ver estado de pago CTR-FICT-A' })
    await ver.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: /CTR-FICT-A/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(ver).toBeFocused()

    await page.goto('/dashboard/finanzas/conciliacion/')
    const ignorar = page.getByRole('region', { name: /Sin pista/ }).getByRole('button', { name: 'Ignorar', exact: true })
    await ignorar.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Ignorar movimiento' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(ignorar).toBeFocused()
  })
})

// ══ 7. Teléfono de 360 px y escritorio ══════════════════════════════════════

test.describe('teléfono 360 px y escritorio', () => {
  test('estado de pago público: sin scroll horizontal y botones de dedo (≥ 44 px), en 360 px y en escritorio', async ({ page, fake }) => {
    montarPublico(fake)
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto(`/estado-pago/${TOKEN}/`)
    await expect(page.getByRole('heading', { name: 'CLIENTE FICTICIO SPA' })).toBeVisible()
    await sinScrollHorizontal(page)
    const respuesta = page.getByRole('region', { name: 'Su respuesta' })
    await botonesDeDedo(page, respuesta.getByRole('button'))
    await respuesta.getByRole('button', { name: 'Aprobar' }).click()
    await expect(page.getByLabel('Su nombre y cargo')).toBeVisible()
    await sinScrollHorizontal(page)
    await botonesDeDedo(page, respuesta.getByRole('button'))
    await page.screenshot({ path: 'test-results/exigente-estado-pago-360.png', fullPage: true })

    await page.setViewportSize({ width: 1366, height: 900 })
    await sinScrollHorizontal(page)
    await botonesDeDedo(page, respuesta.getByRole('button'))
  })

  test('cobranza: sin scroll horizontal y botones de acción de dedo, en 360 px y en escritorio', async ({ page, fake, conSesion }) => {
    comoFinanzas(fake)
    montarCobranza(fake)
    await conSesion()
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto('/dashboard/finanzas/cobranza/')
    await expect(page.getByText('Hoy en cobranza')).toBeVisible()
    await sinScrollHorizontal(page)
    await botonesDeDedo(page, page.getByRole('group', { name: /^Acciones para/ }).getByRole('button'))
    await page.getByRole('button', { name: 'Promesa de pago de MINERA FICTICIA SUR SPA' }).click()
    const modal = page.getByRole('dialog', { name: /Promesa de pago —/ })
    await expect(modal).toBeVisible()
    await sinScrollHorizontal(page)
    await botonesDeDedo(page, modal.getByRole('button', { name: /Cancelar|Guardar promesa/ }))
    await page.screenshot({ path: 'test-results/exigente-cobranza-360.png', fullPage: true })
    await page.keyboard.press('Escape')

    await page.setViewportSize({ width: 1366, height: 900 })
    await sinScrollHorizontal(page)
    await botonesDeDedo(page, page.getByRole('group', { name: /^Acciones para/ }).getByRole('button'))
  })
})
