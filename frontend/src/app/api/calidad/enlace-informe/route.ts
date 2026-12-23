import { NextResponse } from 'next/server'
import { clienteServicio, SITIO } from '@/lib/server/cuentas'
import { firmarEnlace, huellaAsignacion, leerEnlace } from '@/lib/server/enlace-informe'
import { admiteVersionCliente, informeParaEnlace, papelesParaCliente, sinAsignacion } from '@/lib/informe-salida-cliente'
import { conPapelesActuales, getPapelesSicom } from '@/lib/calidad-documentos'
import type { InformeSalida } from '@/lib/services/informe-salida'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// ============================================================================
// Informe de salida por enlace, para el cliente (sin cuenta de SICOM).
//   POST { auditoriaId }  con sesión → crea el enlace.
//   GET  ?t=<token>       público    → el informe en versión cliente.
// Lo interno (NO OK, observaciones, pendientes) se quita AQUÍ, en el servidor:
// nunca viaja al navegador del cliente.
// ============================================================================

const ROLES = [
  'auditor_calidad', 'administrador', 'gerencia', 'subgerente_operaciones',
  'jefe_operaciones', 'jefe_mantenimiento', 'planificador', 'comercial',
]
const falla = (status: number, error: string) =>
  NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })

const clave = () => process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''

export async function POST(req: Request) {
  const admin = clienteServicio()
  if (!admin) return falla(503, 'Los enlaces no están habilitados en este servidor.')
  const sesion = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  if (!sesion) return falla(401, 'No autorizado.')
  const { data: u } = await admin.auth.getUser(sesion)
  if (!u?.user) return falla(401, 'Sesión inválida.')
  const { data: perfil, error: perfilErr } = await admin
    .from('usuarios_perfil').select('rol, activo').eq('id', u.user.id).maybeSingle()
  if (perfilErr) return falla(500, 'No se pudo revisar tu perfil.')
  if (!perfil?.activo || !ROLES.includes(perfil.rol)) return falla(403, 'Tu perfil no puede crear enlaces para clientes.')

  const { auditoriaId } = await req.json().catch(() => ({}))
  if (typeof auditoriaId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(auditoriaId)) {
    return falla(400, 'Falta la auditoría.')
  }
  const { data: aud, error } = await admin
    .from('auditorias_calidad').select('resultado, anulada').eq('id', auditoriaId).maybeSingle()
  if (error) return falla(500, 'No se pudo leer la auditoría.')
  if (!aud || aud.anulada || !admiteVersionCliente(aud)) {
    return falla(409, 'Solo un informe aprobado tiene enlace para el cliente.')
  }
  const { data: inf, error: infErr } = await admin.rpc('fn_informe_salida_arriendo', { p_auditoria_id: auditoriaId })
  if (infErr || !inf) return falla(500, 'No se pudo leer el informe.')
  const { token, vence } = firmarEnlace(auditoriaId, huellaAsignacion((inf as InformeSalida).equipo), clave())
  return NextResponse.json({ enlace: `${SITIO}/informe-cliente/${token}/`, vence }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(req: Request) {
  const admin = clienteServicio()
  if (!admin) return falla(503, 'El informe no está disponible en este momento.')
  const leido = leerEnlace(new URL(req.url).searchParams.get('t') ?? '', clave())
  if (!leido.ok) {
    return leido.motivo === 'vencido'
      ? falla(410, 'Este enlace venció. Pida uno nuevo a Pillado Empresas.')
      : falla(404, 'Este enlace no es válido. Pida uno nuevo a Pillado Empresas.')
  }
  const { data: aud, error: audErr } = await admin
    .from('auditorias_calidad').select('resultado, anulada').eq('id', leido.auditoriaId).maybeSingle()
  if (audErr) return falla(500, 'No se pudo cargar el informe. Intente de nuevo.')
  if (!aud || aud.anulada || !admiteVersionCliente(aud)) {
    return falla(410, 'Este informe ya no está disponible. Consulte a Pillado Empresas.')
  }
  try {
    const { data, error } = await admin.rpc('fn_informe_salida_arriendo', { p_auditoria_id: leido.auditoriaId })
    if (error) throw error
    const leidoInf = data as InformeSalida
    const inf = huellaAsignacion(leidoInf.equipo) === leido.huella ? leidoInf : sinAsignacion(leidoInf)
    const papeles = papelesParaCliente(await getPapelesSicom(inf.equipo.id, admin))
    return NextResponse.json(informeParaEnlace(conPapelesActuales(inf, papeles)), {
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    })
  } catch (e) {
    console.error('enlace-informe', e)
    return falla(500, 'No se pudo cargar el informe. Intente de nuevo.')
  }
}
