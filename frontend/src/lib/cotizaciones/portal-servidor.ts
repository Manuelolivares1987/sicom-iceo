// Portal externo de cotizaciones (MIG737) — SOLO servidor.
// Usa la llave de servidor: las tablas de códigos y sesiones no tienen
// políticas y el bucket es privado. Nada de esto baja al navegador salvo el
// token de sesión (cuyo hash es lo único guardado) y URLs firmadas de 5 min.
import crypto from 'crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const SESION_HORAS = 12
export const CODIGO_MINUTOS = 10
export const MAX_INTENTOS = 5
export const MAX_CODIGOS_HORA = 5

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
export const normalizarEmail = (s: unknown) => String(s ?? '').trim().toLowerCase()

export function adminCliente(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false } })
}

/** Valida el token de sesión; devuelve el correo o null. Marca el último uso. */
export async function validarSesion(admin: SupabaseClient, token: unknown): Promise<{ id: string; email: string } | null> {
  const t = String(token ?? '')
  if (t.length < 32) return null
  const { data } = await admin.from('cotiz_portal_sesiones')
    .select('id, email, expira_at').eq('token_hash', sha256(t)).maybeSingle()
  if (!data || new Date(data.expira_at) < new Date()) return null
  // La persona sigue autorizada (si la quitan, su sesión deja de servir).
  const { data: aut } = await admin.from('cotiz_portal_autorizados').select('id').eq('email', data.email).eq('activo', true).maybeSingle()
  if (!aut) return null
  await admin.from('cotiz_portal_sesiones').update({ ultimo_uso_at: new Date().toISOString() }).eq('id', data.id)
  return { id: data.id, email: data.email }
}

export function codigoAleatorio(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
}

export function tokenAleatorio(): string {
  return crypto.randomBytes(32).toString('base64url')
}
