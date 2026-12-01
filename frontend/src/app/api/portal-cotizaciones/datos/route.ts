import { NextResponse } from 'next/server'
import { adminCliente, validarSesion } from '@/lib/cotizaciones/portal-servidor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Datos del portal de cotizaciones (MIG737) para una sesión vigente.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { token?: string }
  const admin = adminCliente()
  if (!admin) return NextResponse.json({ error: 'El portal no está habilitado en este servidor.' }, { status: 503 })
  const sesion = await validarSesion(admin, body.token)
  if (!sesion) return NextResponse.json({ error: 'Su sesión venció. Vuelva a ingresar.' }, { status: 401 })

  const [ofertas, archivos] = await Promise.all([
    admin.from('cotiz_ofertas').select('*').order('orden', { ascending: true, nullsFirst: false }),
    admin.from('cotiz_archivos')
      .select('id, sha256, nombre, extension, bytes, mime, storage_path, categoria, proveedor, marca, modelo, tipo_documento, numero, fecha, historica, rutas_origen, created_at')
      .order('nombre').range(0, 4999),
  ])
  if (ofertas.error || archivos.error) return NextResponse.json({ error: 'No se pudieron leer las cotizaciones.' }, { status: 500 })
  // La ruta interna del bucket no viaja: basta saber si el archivo está subido.
  const arch = (archivos.data ?? []).map((a) => ({ ...a, storage_path: a.storage_path ? 'si' : null, rutas_origen: [] }))
  return NextResponse.json({ email: sesion.email, ofertas: ofertas.data, archivos: arch })
}
