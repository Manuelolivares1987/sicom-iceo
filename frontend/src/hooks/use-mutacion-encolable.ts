'use client'

// ============================================================================
// Mutación que, sin señal, se encola y se sube sola (Ola 0 offline, 05-12-2026)
// ----------------------------------------------------------------------------
// Para lo OPERACIONAL del panel (no dinero, ni firmas legales, ni permisos: eso
// usa useRequiereSenal / <BotonNecesitaSenal>).
//
//   const m = useMutacionEncolable({
//     tipo: 'panel-ot-nota',                          // registrado en registrar-tipos-panel
//     resumen: (v) => `Nota en ${v.folio}`,           // lo que se ve en «Pendientes»
//     ejecutar: (v, clientUuid) => rpcQueAceptaClientUuid({ ...v, clientUuid }),
//     optimista: (qc, v) => qc.setQueryData([...], ...),  // cómo se ve ya hecho
//     invalidar: [['ordenes-trabajo']],
//   })
//   const r = await m.mutateAsync(vars)   // r.estado: 'subido' | 'en-cola'
//
// Reglas:
//   · El identificador (client_uuid) se crea UNA vez por acción y es el mismo en
//     el intento directo y en la cola: el servidor no la duplica (el RPC tiene
//     que aceptar p_client_uuid y tratar el repetido como «ya estaba»/23505).
//   · Con señal se llama directo. Sin señal, o si se cae la red en el intento,
//     va a la bandeja y se aplica el «optimista» para que la pantalla lo muestre.
//   · Un rechazo del servidor (regla de negocio) NO se encola: sale como error.
//   · `ejecutar` debe estar registrado al arrancar (registrar-tipos-panel) con
//     definirOperacionPanel: si no, lo encolado espera hasta que se abra la
//     pantalla que lo registra. El hook además lo registra al montarse.
// ============================================================================

import { useEffect } from 'react'
import { useMutation, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { encolar, esFallaDeRed, registrarTipo, sincronizarBandeja } from '@/lib/offline/bandeja'
import { estaEnLinea } from '@/lib/conectividad'
import { uuidV4 } from '@/lib/uuid'

export type ResultadoEncolable<R> =
  | { estado: 'subido'; resultado: R; clientUuid: string }
  | { estado: 'en-cola'; clientUuid: string }

export type OpcionesMutacionEncolable<V extends Record<string, unknown>, R> = {
  tipo: string
  resumen: (vars: V) => string
  ejecutar: (vars: V, clientUuid: string) => Promise<R>
  optimista?: (qc: QueryClient, vars: V, clientUuid: string) => void
  invalidar?: QueryKey[]
}

/** Registra el manejador de la cola para `tipo` (idempotente). Úselo en módulos
 *  importados por registrar-tipos-panel para que lo encolado nunca quede huérfano. */
export function definirOperacionPanel<V extends Record<string, unknown>, R>(
  tipo: string, ejecutar: (vars: V, clientUuid: string) => Promise<R>,
) {
  registrarTipo(tipo, async (op) => { await ejecutar(op.payload as V, op.id) })
  return { tipo, ejecutar }
}

export function useMutacionEncolable<V extends Record<string, unknown>, R = unknown>(
  o: OpcionesMutacionEncolable<V, R>,
) {
  const qc = useQueryClient()
  const { tipo, ejecutar } = o

  useEffect(() => { definirOperacionPanel(tipo, ejecutar) }, [tipo, ejecutar])

  return useMutation<ResultadoEncolable<R>, Error, V>({
    // Corre también sin señal: es justo el caso que se quiere atender.
    networkMode: 'always',
    mutationFn: async (vars) => {
      const clientUuid = uuidV4()
      const aLaCola = async (): Promise<ResultadoEncolable<R>> => {
        definirOperacionPanel(tipo, ejecutar)
        await encolar({ id: clientUuid, tipo, resumen: o.resumen(vars), payload: vars })
        try { o.optimista?.(qc, vars, clientUuid) } catch { /* la vista optimista nunca rompe el guardado */ }
        void sincronizarBandeja()
        return { estado: 'en-cola', clientUuid }
      }
      if (!estaEnLinea()) return aLaCola()
      try {
        const resultado = await ejecutar(vars, clientUuid)
        return { estado: 'subido', resultado, clientUuid }
      } catch (e) {
        if (esFallaDeRed(e)) return aLaCola()
        throw e
      }
    },
    onSuccess: (r) => {
      if (r.estado === 'subido') for (const k of o.invalidar ?? []) void qc.invalidateQueries({ queryKey: k })
    },
  })
}
