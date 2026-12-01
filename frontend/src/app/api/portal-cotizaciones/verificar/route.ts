import { NextResponse } from 'next/server'
import {
  adminCliente, MAX_INTENTOS, normalizarEmail, SESION_HORAS, sha256, tokenAleatorio,
} from '@/lib/cotizaciones/portal-servidor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Paso 2 del portal de cotizaciones (MIG737): canjea el código por una sesión
// de 12 h. Cada código sirve una vez y admite 5 intentos.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { email?: string; codigo?: string }
  const email = normalizarEmail(body.email)
  const codigo = String(body.codigo ?? '').replace(/\D/g, '')
  if (!email || codigo.length !== 6) return NextResponse.json({ error: 'Escriba el código de 6 dígitos.' }, { status: 400 })

  const admin = adminCliente()
  if (!admin) return NextResponse.json({ error: 'El portal no está habilitado en este servidor.' }, { status: 503 })

  const { data: c } = await admin.from('cotiz_portal_codigos')
    .select('id, codigo_hash, expira_at, intentos, usado_at')
    .eq('email', email).is('usado_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle()
  const invalido = NextResponse.json({ error: 'Código incorrecto o vencido. Pida uno nuevo.' }, { status: 401 })
  if (!c || new Date(c.expira_at) < new Date() || c.intentos >= MAX_INTENTOS) return invalido
  if (c.codigo_hash !== sha256(`${email}:${codigo}`)) {
    await admin.from('cotiz_portal_codigos').update({ intentos: c.intentos + 1 }).eq('id', c.id)
    return invalido
  }

  const { data: aut } = await admin.from('cotiz_portal_autorizados').select('nombre, area').eq('email', email).eq('activo', true).maybeSingle()
  if (!aut) return invalido

  await admin.from('cotiz_portal_codigos').update({ usado_at: new Date().toISOString() }).eq('id', c.id)
  const token = tokenAleatorio()
  const expira = new Date(Date.now() + SESION_HORAS * 3600_000).toISOString()
  const { error } = await admin.from('cotiz_portal_sesiones').insert({
    email, token_hash: sha256(token), expira_at: expira, user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300),
  })
  if (error) return NextResponse.json({ error: 'No se pudo abrir la sesión.' }, { status: 500 })
  return NextResponse.json({ token, email, nombre: aut.nombre, expira_at: expira })
}
