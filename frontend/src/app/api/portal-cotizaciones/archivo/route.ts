import { NextResponse } from 'next/server'
import { adminCliente, validarSesion } from '@/lib/cotizaciones/portal-servidor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BUCKET = 'cotizaciones-equipos'
const VIGENCIA_SEG = 300

// Link firmado (5 min) a un documento del portal de cotizaciones (MIG737).
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { token?: string; archivo_id?: string; descargar?: boolean }
  const admin = adminCliente()
  if (!admin) return NextResponse.json({ error: 'El portal no está habilitado en este servidor.' }, { status: 503 })
  const sesion = await validarSesion(admin, body.token)
  if (!sesion) return NextResponse.json({ error: 'Su sesión venció. Vuelva a ingresar.' }, { status: 401 })

  const id = String(body.archivo_id ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Documento no válido.' }, { status: 400 })
  const { data: a } = await admin.from('cotiz_archivos').select('nombre, storage_path').eq('id', id).maybeSingle()
  if (!a?.storage_path) return NextResponse.json({ error: 'Documento no disponible.' }, { status: 404 })

  const { data, error } = await admin.storage.from(BUCKET)
    .createSignedUrl(a.storage_path, VIGENCIA_SEG, body.descargar ? { download: a.nombre } : undefined)
  if (error || !data?.signedUrl) return NextResponse.json({ error: 'No se pudo abrir el documento.' }, { status: 500 })

  const { data: s } = await admin.from('cotiz_portal_sesiones').select('descargas').eq('id', sesion.id).maybeSingle()
  await admin.from('cotiz_portal_sesiones').update({ descargas: (s?.descargas ?? 0) + 1 }).eq('id', sesion.id)
  return NextResponse.json({ url: data.signedUrl })
}
