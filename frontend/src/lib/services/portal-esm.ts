// ============================================================================
// Portal del mandante ESM (MIG781)
// ----------------------------------------------------------------------------
// Mismo acceso que el Portal de Flota (cuenta propia, token, nunca sesión de
// Supabase). La base decide qué se entrega: lo realizado, la agenda desde hoy y el
// cumplimiento del trimestre (MIG787). El programa (Gantt y subidas) incluye lo planificado
// que no tiene registro; montos, motivos y notas internas no salen del servidor.
// ============================================================================

import { supabase } from '@/lib/supabase'

export const CLAVE_SESION_ESM = 'portal-esm-sesion'

export type ServicioEsm = {
  id: string
  numero: string | null
  fecha: string
  faena: string
  instalacion: string
  patente: string | null
  tipo: string
  firmado: boolean
  firmado_por: string | null
  tecnico: string | null
  informe_url: string | null
}

export type CitaEsm = Pick<ServicioEsm, 'id' | 'fecha' | 'faena' | 'instalacion' | 'patente' | 'tipo'>

export type AvanceEsm = {
  comprometidos: number
  realizados: number
  firmados: number | null
  pct_realizado: number
  pct_firmado: number | null
}

/** Trimestre vigente del contrato en una faena, con el criterio del informe semanal. */
export type CumplimientoEsm = AvanceEsm & {
  faena: string
  trimestre: string
  unidad: 'servicios' | 'actividades'
  // MIG793: el total abierto como en el contrato. null = la faena no tiene de ese grupo.
  instalaciones?: AvanceEsm | null
  camiones?: AvanceEsm | null
}

export type DatosPortalEsm = {
  cuenta: { nombre: string; empresa: string | null; email: string; debe_cambiar: boolean }
  generado_at: string
  servicios: ServicioEsm[]
  agenda: CitaEsm[]
  cumplimiento?: CumplimientoEsm[]
}

export type EstadoProgramaEsm = 'firmado' | 'por_firmar' | 'programado' | 'por_reprogramar' | 'justificado' | 'sin_registro'

/** Un servicio del programa: qué día estaba planificado y qué día se hizo de verdad. */
export type ProgramaEsm = Pick<ServicioEsm, 'id' | 'faena' | 'instalacion' | 'patente' | 'tipo' | 'numero'> & {
  fecha_plan: string
  fecha_real: string | null
  /** Se hizo sin estar en el programa (pedido de ESM o trabajo surgido en terreno). */
  fuera_de_plan: boolean
  estado: EstadoProgramaEsm
}

export type DatosProgramaEsm = { hoy: string; desde: string; servicios: ProgramaEsm[] }

export type CuentaPortalEsm = {
  id: string; email: string; nombre: string; activo: boolean; debe_cambiar: boolean; bloqueado: boolean
  ultimo_acceso_at: string | null; n_ingresos: number; n_descargas: number
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}

export const cargarPortalEsm = (token: string) => rpc<DatosPortalEsm>('rpc_portal_esm_datos', { p_token: token })

export const cargarProgramaEsm = (token: string) => rpc<DatosProgramaEsm>('rpc_portal_esm_programa', { p_token: token })

export const registrarDescargaEsm = (token: string, detalle: string) =>
  rpc<void>('rpc_portal_esm_registrar_descarga', { p_token: token, p_detalle: detalle })
    .catch(() => undefined) // el registro no puede impedir la descarga

export const listarCuentasEsm = () => rpc<CuentaPortalEsm[]>('rpc_admin_portal_esm_listar')

export const crearCuentaEsm = (a: { email: string; nombre: string; password: string }) =>
  rpc<string>('rpc_admin_portal_esm_crear', { p_email: a.email, p_nombre: a.nombre, p_password: a.password })
