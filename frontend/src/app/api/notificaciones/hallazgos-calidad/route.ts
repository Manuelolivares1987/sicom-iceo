import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { sendMail, parseRecipients, mailerConfigured } from '@/lib/email/mailer'
import { correoHallazgos, hallazgosPorInformar, type NcDeAuditoria } from '@/lib/calidad-avance'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// ============================================================================
// Calidad informa a Operaciones los hallazgos de una auditoría en curso.
// ----------------------------------------------------------------------------
// Lo dispara el auditor con un botón. Todo se hace con SU sesión:
//   1. fn_generar_nc_desde_auditoria crea las NC que falten (no duplica) y su
//      trigger enciende la campanita del jefe de taller y del planificador.
//   2. El correo lleva solo lo que no se había informado; recién enviado se
//      marca email_notificada_at. Si el correo falla, el próximo intento lo
//      vuelve a incluir.
// Destinatarios: CALIDAD_EMAIL_TO (el repo es público, no van en el código).
// ============================================================================

const ROLES = ['auditor_calidad', 'administrador']
const falla = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status })

type Item = {
  id: string; resultado: string; descripcion: string
  observacion: string | null; foto_url: string | null; critico: boolean
}

export async function POST(req: Request) {
  const auth = req.headers.get('authorization')
  if (!auth?.startsWith('Bearer ')) return falla(401, 'No autorizado.')
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anon) return falla(500, 'Falta configuración de Supabase.')

  const sb = createClient(url, anon, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  })
  const { data: sesion, error: sesionErr } = await sb.auth.getUser(auth.slice('Bearer '.length))
  if (sesionErr || !sesion?.user) return falla(401, 'Sesión inválida.')

  const { data: perfil, error: perfilErr } = await sb
    .from('usuarios_perfil').select('nombre_completo, rol, activo').eq('id', sesion.user.id).maybeSingle()
  if (perfilErr) return falla(500, perfilErr.message)
  if (!perfil?.activo || !ROLES.includes(perfil.rol)) return falla(403, 'Solo Calidad puede informar los hallazgos.')

  // informe=true: la auditoría ya cerró y se envía su informe de salida completo.
  const { auditoriaId, informe } = await req.json().catch(() => ({}))
  if (typeof auditoriaId !== 'string' || !/^[0-9a-f-]{36}$/i.test(auditoriaId)) {
    return falla(400, 'Falta la auditoría.')
  }

  const [aud, its] = await Promise.all([
    sb.from('auditorias_calidad').select('id, activo_id, resultado, anulada').eq('id', auditoriaId).maybeSingle(),
    sb.from('auditoria_calidad_items')
      .select('id, resultado, descripcion, observacion, foto_url, critico')
      .eq('auditoria_id', auditoriaId).order('orden').limit(1000),
  ])
  if (aud.error || its.error) return falla(500, (aud.error ?? its.error)!.message)
  if (!aud.data) return falla(404, 'La auditoría no existe.')
  if (aud.data.anulada) return falla(409, 'La auditoría está anulada.')
  const items = (its.data ?? []) as Item[]
  const activoId = aud.data.activo_id as string

  const leerNc = async () => sb.from('no_conformidades')
    .select('id, auditoria_item_id, email_notificada_at, resuelto, accion_correctiva')
    .eq('activo_id', activoId).not('auditoria_item_id', 'is', null)
    .order('created_at', { ascending: false }).limit(1000)

  const antes = await leerNc()
  if (antes.error) return falla(500, antes.error.message)
  let folio: string | null = null
  if (informe === true) {
    const inf = await sb.from('v_informes_salida_arriendo').select('folio').eq('auditoria_id', auditoriaId).maybeSingle()
    if (inf.error) return falla(500, inf.error.message)
    folio = inf.data?.folio ?? null
    if (!folio) return falla(409, 'Esta auditoría todavía no tiene informe de salida.')
  }
  const porInformar = folio
    ? items.filter((i) => i.resultado === 'no_ok')
    : hallazgosPorInformar(items, (antes.data ?? []) as NcDeAuditoria[])
  if (porInformar.length === 0 && !folio) return NextResponse.json({ ok: true, nuevos: 0, enSicom: true })

  const { error: genErr } = await sb.rpc('fn_generar_nc_desde_auditoria', { p_auditoria_id: auditoriaId })
  if (genErr) return falla(500, genErr.message)

  // Desde aquí el taller ya lo ve en SICOM: un problema de correo se dice como tal.
  const n = porInformar.length
  const soloSicom = (motivo: string) => falla(502, motivo, { nuevos: n, enSicom: true })
  const to = parseRecipients(process.env.CALIDAD_EMAIL_TO)
  if (!mailerConfigured() || to.length === 0) return soloSicom('El correo no está configurado.')

  const { data: activo } = await sb.from('activos').select('patente, codigo').eq('id', activoId).maybeSingle()
  const base = process.env.NEXT_PUBLIC_SITE_URL || 'https://pilladoiceo.netlify.app'
  const { asunto, html } = correoHallazgos({
    equipo: activo?.patente ?? activo?.codigo ?? 'Equipo',
    auditor: perfil.nombre_completo ?? 'Calidad',
    hallazgos: porInformar,
    marcados: items.filter((i) => i.resultado !== 'pendiente').length,
    total: items.length,
    yaInformados: items.filter((i) => i.resultado === 'no_ok').length - n,
    cerrada: aud.data.resultado !== 'pendiente',
    url: `${base}/dashboard/mantenimiento/no-conformidades/?activo=${activoId}`,
    informe: folio ? { folio, url: `${base}/informe-salida/${auditoriaId}/` } : undefined,
  })
  // Calidad va en copia y recibe las respuestas: la cuenta con que se entra a
  // SICOM no siempre es un buzón real.
  const cc = parseRecipients(process.env.CALIDAD_EMAIL_CC)
  const envio = await sendMail({ to, cc, subject: asunto, html, replyTo: cc[0] })
  if (!envio.ok) {
    console.error('[hallazgos-calidad] correo', envio.error)
    return soloSicom('No se pudo enviar el correo.')
  }

  if (n === 0) return NextResponse.json({ ok: true, nuevos: 0, enSicom: true })
  const { error: marcaErr } = await sb.from('no_conformidades')
    .update({ email_notificada_at: new Date().toISOString() })
    .in('auditoria_item_id', porInformar.map((h) => h.id))
  if (marcaErr) console.error('[hallazgos-calidad] marca de envío', marcaErr.message)
  return NextResponse.json({ ok: true, nuevos: n, enSicom: true })
}
