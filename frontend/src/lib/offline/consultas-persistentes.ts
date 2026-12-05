// ============================================================================
// Lo último cargado en el panel, guardado en el equipo (Ola 0 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// Manuel: en /dashboard «ver todo + operar». Sin señal se ve lo último cargado.
// Antes las consultas de React Query vivían solo en memoria: al recargar sin
// señal no había nada y la pantalla quedaba en la ruedita para siempre.
//
// Acá se guardan en UNA base del navegador (IndexedDB «sicom-consultas»), una
// fila por usuario, con estas reglas:
//   · LISTA BLANCA por el primer elemento del queryKey: solo lo operacional
//     (OT, flota, bodega, combustible, maestros, permisos, planes, prevención,
//     calidad, Calama, ENEX…). Lo que no está en la lista no se guarda.
//   · LISTA NEGRA que manda sobre la blanca: sueldos, bono, costos, gerencia,
//     finanzas/cobranza, presupuesto, Softland, ICEO, copiloto, portales con
//     token… NUNCA se escriben al disco. También `meta: { sensible: true }`.
//   · Solo consultas que terminaron bien; tope de ~2 MB por consulta y ~30 MB
//     en total (se botan las más viejas primero).
//   · Vence a los 7 días y con cada versión nueva de la app (buster = build).
//   · Al cerrar sesión se borra entera (auth-context).
// ============================================================================

import Dexie, { type Table } from 'dexie'
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query'
import {
  persistQueryClientRestore, persistQueryClientSave,
  type PersistedClient, type Persister,
} from '@tanstack/react-query-persist-client'

export const NOMBRE_BD_CONSULTAS = 'sicom-consultas'
export const MAX_EDAD_CONSULTAS_MS = 7 * 24 * 60 * 60 * 1000
export const BUSTER_CONSULTAS = process.env.NEXT_PUBLIC_BUILD_ID || 'dev'
const TOPE_POR_CONSULTA = 2 * 1024 * 1024
const TOPE_TOTAL = 30 * 1024 * 1024
const ESPERA_GUARDADO_MS = 1000

// ── Qué se guarda ───────────────────────────────────────────────────────────

/** Prefijos (primer elemento del queryKey) que SÍ se guardan. */
export const PREFIJOS_PERSISTIBLES: readonly string[] = [
  // Órdenes de trabajo / taller
  'ordenes-trabajo', 'orden-trabajo', 'ot-', 'ots-', 'os-', 'mis-os', 'historial-ot', 'evidencias-ot',
  'checklist', 'mec-', 'materiales-', 'taller', 'gantt-', 'cuadrilla-', 'mis-actividades', 'actividad-actual',
  'nc-', 'no-conformidades', 'informe-recepcion', 'informes-recepcion', 'recepciones-', 'bitacora',
  'verificacion', 'verificaciones', 'equipos-para-', 'equipos-pendientes-verif', 'programa-',
  // [Ola 1] Taller: cierres del plan semanal y pantallas del Gantt (lo demás ya calza arriba).
  'cierres-por-validar', 'pantallas-taller',
  // Activos / flota
  'activo', 'activos', 'flota-', 'ficha-activo', 'equipo', 'equipos-disponibles', 'estado-diario', 'estados-planificador',
  'matriz-estados-flota', 'cambios-estado-dia', 'resumen-diario', 'reporte-diario', 'fiabilidad-', 'oee',
  'modelos-todos', 'diferidos-activo', 'status-camiones',
  // Planes / preventivas / certificados / papeles
  'planes-', 'plan-semana', 'pauta', 'pautas-', 'proximas-mantenimientos', 'preventivas-due', 'mantenimientos-vencidos',
  'mantencion-alertas', 'intervalo-mantencion', 'historial-mantenimiento', 'certificac', 'cert-', 'activo-certificados',
  'documentos-por-vencer', 'proximos-vencimientos', 'control-doc', 'papeles-', 'servicios-proyectados',
  // Inventario / bodega
  'stock-', 'movimientos', 'kardex', 'bodega', 'bodegas', 'producto', 'productos', 'prod-busqueda', 'buscar-productos',
  'scanner-', 'conteo', 'conteos', 'vale', 'vales-', 'mis-vales', 'tickets', 'ticket-', 'seguimiento-repuestos',
  'recursos-por-aprobar', 'mis-solicitudes-bodega', 'ingresos-recientes', 'suspel', 'respel',
  // Combustible
  'combustible', 'comb-',
  // Maestros
  'faena', 'faenas', 'all-faenas', 'contratos-activos', 'contrato-activo', 'proveedores-', 'prov-busqueda',
  'conductores', 'tecnicos-', 'mi-tecnico', 'taller-tecnicos', 'cecos-', 'puntos-faena', 'tipos-otros-usados',
  // Permisos (el menú tiene que armarse sin señal)
  'rol-permisos-overrides', 'permisos-extra',
  // [Ola 2] ¿Puede aprobar conteos? (sin señal el botón se ve, deshabilitado, en vez de desaparecer)
  'inventario-puede-aprobar',
  // Prevención / EPP / Gemba / inicio seguro
  'prevencion', 'prev-', 'epp-', 'gemba-', 'inicio-seguro', 'centinela-',
  // Calidad
  'calidad-', 'kpi-calidad-taller', 'aud-', 'auditoria', 'informes-salida', 'checklist-cliente',
  // Portadas operacionales
  'taller-hoy', 'bodega-hoy', 'bodega-mundos', 'alertas', 'sugerencias', 'bloqueantes-status',
  // Apps por faena / contrato
  'calama', 'enex', 'franke-', 'ciclo-franke',
]

/** Palabras que, si aparecen en CUALQUIER parte del queryKey, impiden guardar. */
export const PATRONES_SENSIBLES: readonly RegExp[] = [
  /bono/, /sueldo/, /remunera/, /incentivo/, /tarifa/, /tiempos/,
  /costo/, /valoriz/, /fifo/, /precio/,
  /gerencia/, /finanz/, /cobranza/, /cxc/, /factura/, /softland/, /conciliac/,
  /ppto/, /presupuesto/, /recobro/, /cotiz/, /compra/, /ventas?\b/, /ventas-/, /bodega-oc/, /\boc\b/,
  /iceo/, /copiloto/, /portal/, /token/, /admin/, /cuentas/, /usuarios/,
]

const texto = (k: QueryKey): string => {
  try { return JSON.stringify(k).toLowerCase() } catch { return '' }
}

/** ¿Este queryKey se puede escribir al disco? (sin mirar los datos) */
export function claveEsPersistible(queryKey: QueryKey, meta?: Record<string, unknown> | null): boolean {
  if (meta && meta.sensible === true) return false
  const primero = typeof queryKey[0] === 'string' ? queryKey[0].toLowerCase() : ''
  if (!primero) return false
  const t = texto(queryKey)
  if (PATRONES_SENSIBLES.some((p) => p.test(t))) return false
  return PREFIJOS_PERSISTIBLES.some((p) => primero.startsWith(p))
}

// Tamaño aproximado de los datos (se calcula una vez por respuesta).
const tamanos = new WeakMap<object, number>()
function tamanoDe(data: unknown): number {
  if (data == null) return 0
  if (typeof data !== 'object') return String(data).length
  const ya = tamanos.get(data as object)
  if (ya != null) return ya
  let n: number
  try { n = JSON.stringify(data)?.length ?? 0 } catch { n = Number.POSITIVE_INFINITY }
  tamanos.set(data as object, n)
  return n
}

export function debePersistirConsulta(q: Pick<Query, 'queryKey' | 'state' | 'meta'>): boolean {
  if (q.state.status !== 'success') return false
  if (!claveEsPersistible(q.queryKey, q.meta as Record<string, unknown> | undefined)) return false
  return tamanoDe(q.state.data) <= TOPE_POR_CONSULTA
}

/** Si el total pasa el tope, se botan las consultas más viejas. */
function recortar(c: PersistedClient): PersistedClient {
  const qs = c.clientState.queries
  let total = qs.reduce((a, q) => a + tamanoDe(q.state.data), 0)
  if (total <= TOPE_TOTAL) return c
  const orden = [...qs].sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt)
  const fuera = new Set<unknown>()
  for (const q of orden) {
    if (total <= TOPE_TOTAL) break
    total -= tamanoDe(q.state.data)
    fuera.add(q)
  }
  return { ...c, clientState: { ...c.clientState, queries: qs.filter((q) => !fuera.has(q)) } }
}

// ── Base local ──────────────────────────────────────────────────────────────

type Fila = { usuario: string; cliente: PersistedClient; guardado_at: number }

class ConsultasDB extends Dexie {
  clientes!: Table<Fila, string>
  constructor() {
    super(NOMBRE_BD_CONSULTAS)
    this.version(1).stores({ clientes: 'usuario, guardado_at' })
  }
}
let _db: ConsultasDB | null = null
const db = () => (_db ??= new ConsultasDB())

// Usuario dueño de lo que se guarda. Sin usuario no se escribe nada.
let usuarioActual: string | null = null

/** Lo llama auth-context cuando cambia quién está conectado. */
export function fijarUsuarioConsultas(id: string | null): void {
  if (id === usuarioActual) return
  usuarioActual = id
  cancelarGuardado()
  // Lo de otra persona no se queda en este equipo.
  if (id) void db().clientes.where('usuario').notEqual(id).delete().catch(() => undefined)
}

export function usuarioConsultas(): string | null { return usuarioActual }

export const persisterConsultas: Persister = {
  async persistClient(cliente) {
    const usuario = usuarioActual
    if (!usuario || typeof indexedDB === 'undefined') return
    const recortado = recortar(cliente)
    try {
      await db().clientes.put({ usuario, cliente: recortado, guardado_at: Date.now() })
    } catch (e) {
      // Algo que no se puede clonar (una función, un objeto raro): se guarda
      // la versión JSON. Si tampoco, se deja pasar (no rompe la pantalla).
      if ((e as { name?: string })?.name === 'DataCloneError') {
        try {
          const plano = JSON.parse(JSON.stringify(recortado)) as PersistedClient
          if (usuarioActual === usuario) await db().clientes.put({ usuario, cliente: plano, guardado_at: Date.now() })
        } catch { /* nada */ }
      }
    }
  },
  async restoreClient() {
    const usuario = usuarioActual
    if (!usuario || typeof indexedDB === 'undefined') return undefined
    try { return (await db().clientes.get(usuario))?.cliente } catch { return undefined }
  },
  async removeClient() {
    const usuario = usuarioActual
    if (!usuario) return
    try { await db().clientes.delete(usuario) } catch { /* sin base */ }
  },
}

// ── Guardado con espera (no en cada evento de la caché) ─────────────────────

let timer: ReturnType<typeof setTimeout> | null = null
function cancelarGuardado() { if (timer) { clearTimeout(timer); timer = null } }

const opcionesDehydrate = { shouldDehydrateQuery: (q: Query) => debePersistirConsulta(q), shouldDehydrateMutation: () => false }

export function guardarConsultasYa(queryClient: QueryClient): Promise<void> {
  cancelarGuardado()
  if (!usuarioActual) return Promise.resolve()
  return persistQueryClientSave({
    queryClient, persister: persisterConsultas, buster: BUSTER_CONSULTAS, dehydrateOptions: opcionesDehydrate,
  }).catch(() => undefined)
}

/** Restaura lo guardado del usuario (si hay). Vencido o de otra versión: se borra. */
export async function restaurarConsultas(queryClient: QueryClient): Promise<void> {
  if (!usuarioActual) return
  try {
    await persistQueryClientRestore({
      queryClient, persister: persisterConsultas, maxAge: MAX_EDAD_CONSULTAS_MS, buster: BUSTER_CONSULTAS,
    })
  } catch { /* guardado ilegible: ya se borró */ }
}

export function escucharConsultas(queryClient: QueryClient): () => void {
  const unsub = queryClient.getQueryCache().subscribe((ev) => {
    if (ev.type !== 'added' && ev.type !== 'removed' && ev.type !== 'updated') return
    if (ev.type === 'updated' && ev.action.type !== 'success') return
    if (!usuarioActual || timer) return
    timer = setTimeout(() => { timer = null; void guardarConsultasYa(queryClient) }, ESPERA_GUARDADO_MS)
  })
  return () => { unsub(); cancelarGuardado() }
}

/** Pide al navegador que no borre lo guardado por falta de espacio (como enex-offline). */
export async function pedirAlmacenamientoPersistente(): Promise<void> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage) return
    if (!(await navigator.storage.persisted?.())) await navigator.storage.persist?.()
  } catch { /* el navegador no lo permite */ }
}

/** Cerrar sesión: no queda nada de lo consultado en el equipo. */
export async function borrarConsultas(): Promise<void> {
  usuarioActual = null
  cancelarGuardado()
  try {
    if (_db) { _db.close(); _db = null }
    await Dexie.delete(NOMBRE_BD_CONSULTAS)
  } catch { /* sin IndexedDB */ }
}

/** Para «Pendientes»: cuándo se guardó lo del usuario y cuántas consultas son. */
export async function infoConsultasGuardadas(): Promise<{ guardado_at: number; consultas: number } | null> {
  const usuario = usuarioActual
  if (!usuario || typeof indexedDB === 'undefined') return null
  try {
    const f = await db().clientes.get(usuario)
    return f ? { guardado_at: f.guardado_at, consultas: f.cliente.clientState.queries.length } : null
  } catch { return null }
}
