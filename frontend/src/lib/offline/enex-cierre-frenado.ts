// Cada vez que la app no deja cerrar un servicio ENEX, anota el motivo. En faena
// no hay señal, así que queda en el teléfono y se manda cuando vuelve. Va a
// `errores_cliente` (MIG722) con tipo «cierre_enex»: no necesita tabla nueva.
import { supabase } from '@/lib/supabase'
import type { FaltanteCierre } from '@/lib/enex-cierre'

const CLAVE = 'enex-cierres-frenados'
const MAX_GUARDADOS = 30
const MAX_MOTIVOS = 10
// Con señal mala el envío puede quedar colgado: se corta y queda para la próxima.
const ESPERA_MAX_MS = 10_000

export type CierreFrenado = {
  programacion_id: string
  numero_servicio: string | null
  codigos: string[]
  motivos: string[]
  total: number
  ocurrido_at: string
  online: boolean
}

function leerCola(): CierreFrenado[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CLAVE) ?? '[]')
    return Array.isArray(v) ? v as CierreFrenado[] : []
  } catch { return [] }
}
function escribirCola(c: CierreFrenado[]): void {
  try { if (c.length) localStorage.setItem(CLAVE, JSON.stringify(c)); else localStorage.removeItem(CLAVE) } catch { /* sin almacenamiento */ }
}
const huella = (c: CierreFrenado) => `${c.programacion_id}|${c.total}|${c.motivos.join('|')}`

// Lo último anotado en esta visita: tocar «Cerrar» cinco veces con lo mismo
// pendiente es un solo cierre frenado, aunque el primero ya se haya enviado.
let ultimaHuella: string | null = null

export function anotarCierreFrenado(
  servicio: { programacion_id: string; numero_servicio?: string | null }, faltantes: FaltanteCierre[],
): void {
  if (faltantes.length === 0) return
  const nuevo: CierreFrenado = {
    programacion_id: servicio.programacion_id,
    numero_servicio: servicio.numero_servicio ?? null,
    codigos: Array.from(new Set(faltantes.map((f) => f.codigo))),
    motivos: faltantes.slice(0, MAX_MOTIVOS).map((f) => f.texto),
    total: faltantes.length,
    ocurrido_at: new Date().toISOString(),
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
  }
  if (huella(nuevo) === ultimaHuella) return
  ultimaHuella = huella(nuevo)
  escribirCola([...leerCola(), nuevo].slice(-MAX_GUARDADOS))
}

let enviando = false

/** Manda lo anotado. Lo que no sale se queda para la próxima; nunca lanza error. */
export async function enviarCierresFrenados(): Promise<number> {
  if (enviando || (typeof navigator !== 'undefined' && !navigator.onLine)) return 0
  enviando = true
  let enviados = 0
  try {
    for (const c of leerCola()) {
      const corte = new AbortController()
      const reloj = setTimeout(() => corte.abort(), ESPERA_MAX_MS)
      const { error } = await supabase.rpc('rpc_registrar_error_cliente', {
        p_tipo: 'cierre_enex',
        p_mensaje: `Cierre frenado ${c.numero_servicio ?? c.programacion_id}: ${c.motivos.join(' · ')}`,
        p_stack: null,
        p_url: `/m/enex/servicio/?id=${c.programacion_id}`,
        p_user_agent: navigator.userAgent,
        p_build: process.env.NEXT_PUBLIC_BUILD_ID ?? null,
        p_extra: c,
      }).abortSignal(corte.signal).then((r) => r, (e: unknown) => ({ error: e }))
      clearTimeout(reloj)
      if (error) break
      enviados++
      // Se relee: mientras viajaba pudo anotarse otro.
      escribirCola(leerCola().filter((x) => !(x.ocurrido_at === c.ocurrido_at && x.programacion_id === c.programacion_id)))
    }
  } catch { /* informar nunca puede frenar el trabajo */ } finally { enviando = false }
  return enviados
}
