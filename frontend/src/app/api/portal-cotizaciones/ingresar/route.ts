import { NextResponse } from 'next/server'
import { adminCliente, normalizarEmail, SESION_HORAS, sha256, tokenAleatorio } from '@/lib/cotizaciones/portal-servidor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Ingreso al portal de cotizaciones con usuario y contraseña (MIG738).
// La base verifica el hash y registra el intento; 10 fallos en 1 h bloquean.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { usuario?: string; clave?: string }
  const email = normalizarEmail(body.usuario)
  const clave = String(body.clave ?? '')
  if (!email || !clave) return NextResponse.json({ error: 'Escriba usuario y contraseña.' }, { status: 400 })

  const admin = adminCliente()
  if (!admin) return NextResponse.json({ error: 'El portal no está habilitado en este servidor.' }, { status: 503 })

  const { data, error } = await admin.rpc('fn_cotiz_portal_verificar_clave', { p_email: email, p_clave: clave })
  if (error) return NextResponse.json({ error: 'No se pudo verificar. Intente de nuevo.' }, { status: 500 })
  const r = data as { ok?: boolean; nombre?: string | null; bloqueado?: boolean }
  if (r?.bloqueado) return NextResponse.json({ error: 'Demasiados intentos fallidos. Espere una hora o pida ayuda a Comercial.' }, { status: 429 })
  if (!r?.ok) return NextResponse.json({ error: 'Usuario o contraseña incorrectos.' }, { status: 401 })

  const token = tokenAleatorio()
  const expira = new Date(Date.now() + SESION_HORAS * 3600_000).toISOString()
  const { error: e2 } = await admin.from('cotiz_portal_sesiones').insert({
    email, token_hash: sha256(token), expira_at: expira, user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300),
  })
  if (e2) return NextResponse.json({ error: 'No se pudo abrir la sesión.' }, { status: 500 })
  return NextResponse.json({ token, email, nombre: r.nombre ?? null, expira_at: expira })
}
