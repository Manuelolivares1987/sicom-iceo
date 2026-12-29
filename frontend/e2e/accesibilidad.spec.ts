// Accesibilidad (WCAG 2.1 A/AA, motor axe-core — el mismo de Lighthouse) en las
// pantallas de terreno, con sesión. Falla con violaciones «critical» o
// «serious»; las menores se informan.
import { readFileSync } from 'node:fs'
import { test, expect } from './fixtures'
import { sembrarFranke } from './datos-franke'
import type { FakeSupabase } from './fake-supabase'

const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const ROMERAL = { id: '33333333-3333-4333-8333-333333333333', codigo: 'FAE-CMP-ROMERAL', nombre: 'Romeral', app_movil: '/m/romeral', panel_web: false }

const PANTALLAS: Array<{ ruta: string; preparar: (f: FakeSupabase) => void }> = [
  { ruta: '/login/', preparar: () => undefined },
  { ruta: '/crear-clave/?u=11111111-1111-4111-8111-111111111111&t=x', preparar: () => undefined },
  ...['', 'pauta/', 'despacho/', 'bodega/', 'bitacora/', 'entrega/', 'carga/', 'turno/', 'pendientes/'].map((p) => ({
    ruta: `/m/franke/${p}`, preparar: (f: FakeSupabase) => sembrarFranke(f),
  })),
  ...['', 'inicial/', 'recepcion/', 'trasvasije/', 'cierre/'].map((p) => ({
    ruta: `/m/romeral/${p}`, preparar: (f: FakeSupabase) => f.comoPerfil({ rol: 'operador_combustible', nombre_completo: 'Operador Romeral' }, ROMERAL),
  })),
  ...['', 'insumos/', 'buscar/'].map((p) => ({
    ruta: `/m/taller/${p}`, preparar: (f: FakeSupabase) => f.comoPerfil({ rol: 'operador_taller', nombre_completo: 'Mecánico Taller' }, null),
  })),
  { ruta: '/m/enex/', preparar: (f) => f.comoPerfil({ rol: 'supervisor', app_terreno: '/m/enex', nombre_completo: 'Supervisor ENEX' }, null) },
  ...['', 'inspeccion/', 'epp/'].map((p) => ({
    ruta: `/m/prevencion/${p}`, preparar: (f: FakeSupabase) => f.comoPerfil({ rol: 'prevencionista', nombre_completo: 'Prevencionista' }, null),
  })),
  {
    ruta: '/m/calama/', preparar: (f) => {
      f.comoPerfil({ rol: 'tecnico_mantenimiento', nombre_completo: 'Operador Calama' }, null)
      f.tablas.calama_roles_proyecto = [{ usuario_id: f.tablas.usuarios_perfil[0].id, rol_calama: 'operador_calama', activo: true }]
    },
  },
  { ruta: '/dashboard/inventario/scanner/', preparar: (f) => f.comoPerfil({ rol: 'bodeguero', nombre_completo: 'Bodeguero' }, null) },
]

type Violacion = { id: string; impact: string; help: string; nodes: Array<{ target: string[]; html: string }> }

for (const p of PANTALLAS) {
  test(`a11y ${p.ruta}`, async ({ page, fake, conSesion }) => {
    p.preparar(fake)
    if (!p.ruta.startsWith('/login/') && !p.ruta.startsWith('/crear-clave/')) await conSesion()
    await page.goto(p.ruta)
    await page.waitForLoadState('networkidle').catch(() => undefined)
    await page.waitForTimeout(800)
    await page.addScriptTag({ content: AXE })
    const v = await page.evaluate(async () => {
      const r = await (window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<{ violations: unknown[] }> } })
        .axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
      return r.violations
    }) as Violacion[]
    const graves = v.filter((x) => x.impact === 'critical' || x.impact === 'serious')
    for (const x of v) {
      console.log(`[a11y] ${p.ruta} ${x.impact} ${x.id} (${x.nodes.length}) — ${x.help} :: ${x.nodes.slice(0, 2).map((n) => n.html.slice(0, 120)).join(' | ')}`)
    }
    expect(graves.map((x) => `${x.id}: ${x.help} (${x.nodes.length})`)).toEqual([])
  })
}

// [05-12-2026] Pulido WCAG 2.2: color de marca en la barra del teléfono,
// autocompletar correcto y foco visible al navegar con teclado.
test('a11y login: theme-color corporativo y foco visible con Tab', async ({ page }) => {
  await page.goto('/login/')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', /#00953A/i)
  await expect(page.locator('#email')).toHaveAttribute('autocomplete', 'username')
  await expect(page.locator('#password')).toHaveAttribute('autocomplete', 'current-password')
  await page.locator('#email').focus()
  for (let i = 0; i < 3; i++) {
    const visible = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return true
      const cs = getComputedStyle(el)
      const contorno = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && cs.outlineColor !== 'rgba(0, 0, 0, 0)'
      const anillo = cs.boxShadow !== 'none'
      return contorno || anillo
    })
    expect(visible, `foco visible en el paso ${i + 1}`).toBe(true)
    await page.keyboard.press('Tab')
  }
})

// [MIG759] Buscador global abierto con resultados: diálogo modal, combobox y
// listbox agrupado sin violaciones graves.
test('a11y buscador global (Ctrl+K) con resultados', async ({ page, fake, conSesion }) => {
  fake.comoPerfil({ rol: 'jefe_mantenimiento', nombre_completo: 'Rodrigo Cortés' }, null)
  fake.rpcs.rpc_taller_hoy = () => ({
    repuestos_por_aprobar: 0, repuestos_mas_viejo_dias: null, nc_sin_planificar: 0, nc_mas_vieja_dias: null,
    atrasadas: 0, atrasadas_lista: [], calidad_abiertos: 0, calidad_por_firmar: 0, calidad_rechazados: 0,
    por_cerrar: 0, por_cerrar_lista: [], salida_disponibles: 0, salida_sin_liberar: 0, salida_sin_liberar_lista: [],
    equipo_ahora: [], calculado_at: new Date().toISOString(),
  })
  fake.rpcs.buscar_global = () => [
    { tipo: 'equipo', id: 'e1', titulo: 'RPSY-68', subtitulo: 'Camión Pluma · operativo', href: '/dashboard/activos/e1' },
    { tipo: 'producto', id: 'p1', titulo: 'Filtro de aceite', subtitulo: 'FIL-001 · repuestos · un', href: '/dashboard/inventario?q=FIL-001' },
  ]
  await conSesion()
  await page.goto('/dashboard/mantenimiento/hoy/')
  await expect(page.getByText(/Todo al día/)).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('Control+k')
  const dialogo = page.getByRole('dialog', { name: 'Buscar en SICOM' })
  await dialogo.getByRole('combobox').fill('rpsy')
  await expect(dialogo.getByRole('option', { name: /RPSY-68/ })).toBeVisible()
  await page.addScriptTag({ content: AXE })
  const v = await page.evaluate(async () => {
    const r = await (window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<{ violations: unknown[] }> } })
      .axe.run('[role="dialog"]', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
    return r.violations
  }) as Violacion[]
  for (const x of v) console.log(`[a11y] buscador ${x.impact} ${x.id} — ${x.help} :: ${x.nodes.slice(0, 2).map((n) => n.html.slice(0, 120)).join(' | ')}`)
  expect(v.filter((x) => x.impact === 'critical' || x.impact === 'serious').map((x) => `${x.id}: ${x.help}`)).toEqual([])
})
