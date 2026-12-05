// ============================================================================
// Tipos de la bandeja que el panel sabe subir (Ola 0 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// Se importa UNA vez en el layout de /dashboard. La bandeja solo sube las
// operaciones cuyo tipo está registrado (bandeja.ts: «el tipo se registra al
// cargar su pantalla»). Si el registro vive solo en la pantalla, lo encolado
// sin señal espera hasta que alguien vuelva a abrirla — quedaba huérfano.
//
// Para migrar una acción del panel (Ola 1+):
//   1. el RPC acepta p_client_uuid y trata el repetido como «ya estaba»;
//   2. en un módulo de lib/offline: definirOperacionPanel('panel-<algo>', ejecutar);
//   3. importar ese módulo acá;
//   4. en la pantalla, useMutacionEncolable({ tipo: 'panel-<algo>', ... }).
// ============================================================================

// Entrega de EPP (MIG750): ya va por la bandeja; se registra también acá para
// que se suba desde cualquier pantalla del panel, no solo desde Prevención.
import '@/lib/offline/epp-entrega-offline'
// Ola 1: notas, pedido de repuesto y medidores desde el detalle de OT del panel.
import '@/lib/offline/taller-panel-offline'
// Ola 2: carga de combustible (con fotos y firma), entrega de vales y conteo físico.
import '@/lib/offline/bodega-panel-offline'

export const TIPOS_PANEL_REGISTRADOS = true
