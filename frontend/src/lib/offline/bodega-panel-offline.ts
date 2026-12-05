// ============================================================================
// Bodega y combustible desde el panel, sin señal (Ola 2 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// Lo que el bodeguero hace en el patio y se puede dejar pendiente:
//   · panel-comb-salida  → Cargar combustible, con fotos del medidor, patente y
//     firma. rpc_registrar_salida_combustible_valorizada(p_client_uuid) (MIG761).
//     Las fotos van a evidencias-combustible/medidor/<estanque>/offline-<uuid>-<foto>.
//     La regla «una patente externa, una carga al día» (MIG437) la decide el
//     servidor al subir: si la rechaza, queda «no aceptada» en Pendientes.
//   · panel-vale-entrega → Entregar un vale (rebaja FIFO en el servidor, con su
//     control de stock). rpc_entregar_ticket_bodega(p_client_uuid) (MIG761).
//   · panel-conteo-linea → una cantidad contada en el conteo físico. Es un upsert
//     por (conteo, producto): repetirlo deja la misma línea.
//   · panel-bodega-envio → Enviar a faena: rpc_bodega_envio_crear ya aceptaba
//     p_client_uuid (MIG692-695).
// Exigen señal: ingresar mercadería (capas FIFO con el costo de la factura y
// cierre de pedidos de OC), aprobar/ajustar o cancelar un conteo, empezar o
// terminar un conteo, auditar despachos, mandar a compra / generar OC,
// emitir/anular vales, anular envíos.
// ============================================================================

import { definirOperacionPanel } from '@/hooks/use-mutacion-encolable'
import { definirOperacionConArchivos, extensionDe, subirArchivoFijo } from '@/lib/offline/operacion-con-archivos'
import { registrarSalidaCombustible, type SalidaCombustiblePayload, type SalidaCombustibleResult } from '@/lib/services/combustible-cpp'
import { entregarTicket, subirFirmaTicketFija } from '@/lib/services/bodega-tickets'
import { crearEnvio } from '@/lib/services/bodega-envios'
import { supabase } from '@/lib/supabase'

export const TIPO_COMB_SALIDA = 'panel-comb-salida'
export const TIPO_VALE_ENTREGA = 'panel-vale-entrega'
export const TIPO_CONTEO_LINEA = 'panel-conteo-linea'

// ── Carga de combustible ────────────────────────────────────────────────────

/** Lo que viaja en la bandeja: el formulario sin las URL (se resuelven al subir). */
export type SalidaPanel = Omit<SalidaCombustiblePayload,
  'foto_medidor_inicial_url' | 'foto_medidor_final_url' | 'foto_patente_url' | 'firma_receptor_url' | 'client_uuid'> & {
  /** Cuándo se hizo de verdad (para no fecharla al subir si sube tarde). */
  hecho_at: string
}

export const FOTOS_SALIDA = ['foto_ini', 'foto_fin', 'foto_patente', 'firma'] as const

/** Ruta fija de cada archivo de la carga: reintentar no lo duplica. */
export function rutaEvidenciaSalida(estanqueId: string, clientUuid: string, clave: string, ext: string): string {
  return `medidor/${estanqueId}/offline-${clientUuid}-${clave}.${ext}`
}

/** Si subió más de 2 min después de hecha, se fecha con la hora real (no la de subida). */
export function fechaDeLaCarga(v: Pick<SalidaPanel, 'fecha_movimiento' | 'hecho_at'>, ahora = Date.now()): string | null {
  if (v.fecha_movimiento) return v.fecha_movimiento
  const t = Date.parse(v.hecho_at)
  return Number.isFinite(t) && ahora - t > 2 * 60_000 ? v.hecho_at : null
}

export const opSalidaCombustible = definirOperacionConArchivos<SalidaPanel, SalidaCombustibleResult>(
  TIPO_COMB_SALIDA,
  async (v, clientUuid, subirBlob) => {
    const subir = (clave: string) => subirBlob(clave, (b) =>
      subirArchivoFijo('evidencias-combustible', rutaEvidenciaSalida(v.estanque_id, clientUuid, clave, extensionDe(b)), b))
    const foto_medidor_inicial_url = await subir('foto_ini')
    const foto_medidor_final_url = await subir('foto_fin')
    const foto_patente_url = await subir('foto_patente')
    const firma_receptor_url = await subir('firma')
    const { hecho_at: _h, ...resto } = v
    const { data, error } = await registrarSalidaCombustible({
      ...resto,
      fecha_movimiento: fechaDeLaCarga(v),
      foto_medidor_inicial_url, foto_medidor_final_url, foto_patente_url, firma_receptor_url,
      client_uuid: clientUuid,
    })
    if (error) throw error
    return data as SalidaCombustibleResult
  })

// ── Entrega de vale ─────────────────────────────────────────────────────────

export type EntregaValePanel = {
  ticketId: string
  folio: string
  bodegaId: string
  entregas: { ticket_item_id: string; cantidad: number }[]
  entregadoA: string | null
}

export const opEntregaVale = definirOperacionConArchivos<EntregaValePanel, Awaited<ReturnType<typeof entregarTicket>>>(
  TIPO_VALE_ENTREGA,
  async (v, clientUuid, subirBlob) => {
    const firmaBodegueroUrl = await subirBlob('firma', (b) => subirFirmaTicketFija(b, clientUuid))
    return entregarTicket({
      ticketId: v.ticketId, bodegaId: v.bodegaId, entregas: v.entregas,
      entregadoA: v.entregadoA, firmaBodegueroUrl, clientUuid,
    })
  })

// ── Conteo físico: una cantidad contada ─────────────────────────────────────

export type LineaConteoPanel = {
  conteo_id: string
  producto_id: string
  stock_fisico: number
  /** Solo para mostrar en «Pendientes». */
  producto_nombre: string
}

/** Mismo cálculo que registrarLineaConteo, pero los errores de red se lanzan
 *  como tales (allá un corte se volvía «Conteo no encontrado»). */
export async function registrarLineaConteoPanel(v: LineaConteoPanel) {
  const { data: conteo, error: e1 } = await supabase
    .from('conteos_inventario').select('bodega_id, estado').eq('id', v.conteo_id).single()
  if (e1) throw e1
  if (conteo.estado !== 'en_proceso') {
    throw Object.assign(new Error(`El conteo ya no está abierto (${conteo.estado}): la cantidad de ${v.producto_nombre} no se registró.`), { code: 'P0001' })
  }
  const { data: st, error: e2 } = await supabase
    .from('stock_bodega').select('cantidad, costo_promedio')
    .eq('bodega_id', conteo.bodega_id).eq('producto_id', v.producto_id).maybeSingle()
  if (e2) throw e2
  const stockSistema = Number(st?.cantidad ?? 0)
  const difValorizada = Math.abs(v.stock_fisico - stockSistema) * Number(st?.costo_promedio ?? 0)
  const { data, error } = await supabase
    .from('conteo_detalle')
    .upsert({
      conteo_id: v.conteo_id, producto_id: v.producto_id,
      stock_sistema: stockSistema, stock_fisico: v.stock_fisico, diferencia_valorizada: difValorizada,
    }, { onConflict: 'conteo_id,producto_id' })
    .select('*, producto:productos(codigo, nombre, unidad_medida)')
    .single()
  if (error) throw error
  return data
}

export const opLineaConteo = definirOperacionPanel<LineaConteoPanel, unknown>(TIPO_CONTEO_LINEA, (v) => registrarLineaConteoPanel(v))

// ── Enviar a faena ──────────────────────────────────────────────────────────
// rpc_bodega_envio_crear ya acepta p_client_uuid (repetido = «repetida»). El
// servidor vuelve a revisar el stock de origen al subir.

export const TIPO_BODEGA_ENVIO = 'panel-bodega-envio'

export type EnvioPanel = {
  origenId: string; destinoId: string; destinoNombre: string
  items: { producto_id: string; cantidad: number }[]
  guia: string; observacion: string
}

export const opEnvioFaena = definirOperacionPanel<EnvioPanel, Awaited<ReturnType<typeof crearEnvio>>>(TIPO_BODEGA_ENVIO,
  (v, clientUuid) => crearEnvio({
    origenId: v.origenId, destinoId: v.destinoId, items: v.items, guia: v.guia, observacion: v.observacion, clientUuid,
  }))
