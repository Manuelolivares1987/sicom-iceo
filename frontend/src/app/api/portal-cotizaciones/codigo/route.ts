import { NextResponse } from 'next/server'
import { mailerConfigured, sendMail } from '@/lib/email/mailer'
import {
  adminCliente, codigoAleatorio, CODIGO_MINUTOS, MAX_CODIGOS_HORA, normalizarEmail, sha256,
} from '@/lib/cotizaciones/portal-servidor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Paso 1 del portal de cotizaciones (MIG737): pide un código de acceso.
// Responde lo mismo esté o no autorizado el correo (no revela la lista).
const RESPUESTA = { ok: true, mensaje: 'Si el correo está autorizado, le llegará un código en un minuto. Revise también la carpeta de correo no deseado.' }

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { email?: string }
  const email = normalizarEmail(body.email)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: 'Escriba un correo válido.' }, { status: 400 })

  const admin = adminCliente()
  if (!admin || !mailerConfigured()) return NextResponse.json({ error: 'El portal no está habilitado en este servidor.' }, { status: 503 })

  const { data: aut } = await admin.from('cotiz_portal_autorizados').select('nombre').eq('email', email).eq('activo', true).maybeSingle()
  if (!aut) return NextResponse.json(RESPUESTA)

  const haceUnaHora = new Date(Date.now() - 3600_000).toISOString()
  const { count } = await admin.from('cotiz_portal_codigos').select('id', { count: 'exact', head: true })
    .eq('email', email).gte('created_at', haceUnaHora)
  if ((count ?? 0) >= MAX_CODIGOS_HORA) {
    return NextResponse.json({ error: 'Pidió demasiados códigos. Espere una hora o use el último que le llegó.' }, { status: 429 })
  }

  const codigo = codigoAleatorio()
  const { error } = await admin.from('cotiz_portal_codigos').insert({
    email, codigo_hash: sha256(`${email}:${codigo}`), expira_at: new Date(Date.now() + CODIGO_MINUTOS * 60_000).toISOString(),
  })
  if (error) return NextResponse.json({ error: 'No se pudo generar el código.' }, { status: 500 })

  const nombre = aut.nombre ? ` ${aut.nombre.split(' ')[0]}` : ''
  const envio = await sendMail({
    to: [email],
    subject: `Código de acceso: ${codigo} — Cotizaciones de equipos Pillado`,
    text: `Hola${nombre}:\n\nSu código para entrar al portal de cotizaciones de equipos es ${codigo}.\nVence en ${CODIGO_MINUTOS} minutos.\n\nSi usted no lo pidió, ignore este correo.\n\nPillado Empresas`,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937">
      <p>Hola${nombre}:</p>
      <p>Su código para entrar al portal de <b>cotizaciones de equipos</b> es:</p>
      <p style="font-size:28px;font-weight:bold;letter-spacing:6px;margin:16px 0">${codigo}</p>
      <p>Vence en ${CODIGO_MINUTOS} minutos. Si usted no lo pidió, ignore este correo.</p>
      <p style="color:#6b7280;font-size:12px">Pillado Empresas · información comercial reservada</p></div>`,
  })
  if (!envio.ok) return NextResponse.json({ error: 'No se pudo enviar el correo. Intente de nuevo en un momento.' }, { status: 502 })
  return NextResponse.json(RESPUESTA)
}
