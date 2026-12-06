'use client'

// ============================================================================
// El televisor del taller (MIG668 → MIG773 → MIG774)
// ----------------------------------------------------------------------------
// Sin sesión y sin menú: entra con un token revocable y solo puede leer esto. Una
// sesión de Supabase en un PC parado en el taller abriría casi todo el sistema.
//
// DOS VISTAS, UNA POR ENLACE (no rotan):
//  · «AHORA» (por defecto, MIG774): qué pasa ahora y qué frena a cada camión.
//  · «GANTT» (?vista=gantt): el plan de 13 días, para quien lo prefiera.
//
// SE DIBUJA A 1920×1080 Y SE ESCALA: así se lee igual en 55", 65" o 4K, y el tamaño
// de las letras se decide acá, pensando en quien mira desde lejos.
//
// UNA PANTALLA DESACTUALIZADA QUE PARECE AL DÍA ES PEOR QUE UNA APAGADA
// Si deja de actualizar, lo dice en grande y con la hora del último dato.
//
// [MIG773 · Fase 0] Robustez de un PC que nadie toca:
//  · Lo último que llegó se guarda en el equipo (localStorage, no en la caché
//    del service worker: esa nunca guarda respuestas de Supabase). Si el PC
//    arranca sin red, muestra eso con «SIN CONEXIÓN — datos de las HH:MM».
//  · El service worker guarda esta página (regla propia en next.config.js):
//    sin red no cae en /offline.
//  · Se recarga sola cuando hay una versión nueva desplegada (/api/version).
//  · Pide que la pantalla no se apague (Screen Wake Lock) si el navegador puede.
//  · Letra del sistema: nada de Google Fonts (ni red ni referer con el token).
// [MIG774] Contra la retención de imagen: todo el lienzo se corre 1-2 px cada
// 3 minutos (no es animación: un salto mínimo que nadie nota).
// ============================================================================

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import {
  getPantallaTaller, getPantallaTallerAhora, type PantallaAhora, type PantallaTaller,
} from '@/lib/services/taller-actividades'
import { VistaGantt, ALTO_CABECERA_GANTT } from '@/components/pantalla-taller/vista-gantt'
import { VistaAhora, ALTO_CABECERA_AHORA } from '@/components/pantalla-taller/vista-ahora'

const REFRESCO_MS = 60_000
const AVISO_SIN_DATOS_MS = 5 * 60_000
const VERSION_MS = 10 * 60_000
const CORRIMIENTO_MS = 3 * 60_000
// Recorrido del corrimiento anti-retención (px del lienzo).
const CORRIMIENTOS: [number, number][] = [[0, 0], [1, 1], [2, 0], [1, -1], [0, 1], [-1, 0], [1, 2], [-1, -1]]
const BUILD = process.env.NEXT_PUBLIC_BUILD_ID || ''
// Condensada si el PC la tiene; si no, la del sistema. Sin descargar nada.
const LETRA = "'Barlow Semi Condensed', 'Roboto Condensed', 'Arial Narrow', 'Liberation Sans Narrow', 'Segoe UI', Calibri, Roboto, Arial, sans-serif"

type Vista = 'ahora' | 'gantt'
type Datos = PantallaTaller | PantallaAhora
// Una copia por vista: el Gantt (MIG773) conserva su clave de siempre.
const GUARDADO: Record<Vista, string> = { gantt: 'sicom-pantalla-taller-v1', ahora: 'sicom-pantalla-taller-ahora-v1' }

interface Guardado { clave: string; at: string; datos: Datos }
// Solo el final del token: basta para no mostrar datos de otra pantalla.
const claveDe = (token: string) => token.slice(-12)

function leerGuardado(vista: Vista, token: string): Guardado | null {
  try {
    const g = JSON.parse(localStorage.getItem(GUARDADO[vista]) ?? 'null') as Guardado | null
    return g && g.clave === claveDe(token) && g.datos?.valido ? g : null
  } catch { return null }
}
function guardar(vista: Vista, token: string, datos: Datos, at: Date) {
  try {
    if (datos.valido) localStorage.setItem(GUARDADO[vista], JSON.stringify({ clave: claveDe(token), at: at.toISOString(), datos }))
    else localStorage.removeItem(GUARDADO[vista])
  } catch { /* almacenamiento bloqueado: sigue sin copia */ }
}

const horaDe = (d: Date) => d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false })
// Si lo guardado es de otro día, también la fecha: «de las 17:40 del 05-12».
const otroDia = (d: Date, ahora: Date) => d.toDateString() === ahora.toDateString()
  ? '' : ` del ${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}`

export default function PantallaTallerPage() {
  const token = useParams()?.token as string
  // La vista sale del enlace (?vista=gantt). Se lee en el cliente: la página es estática.
  const [vista, setVista] = useState<Vista | null>(null)
  const [datos, setDatos] = useState<Datos | null>(null)
  const [ultimo, setUltimo] = useState<Date | null>(null)
  const [ahora, setAhora] = useState(() => new Date())
  const [escala, setEscala] = useState(0)
  const [paso, setPaso] = useState(0)
  // Lo que se ve viene de lo guardado en el equipo y la última consulta falló.
  const [deLoGuardado, setDeLoGuardado] = useState(false)

  useEffect(() => {
    setVista(new URLSearchParams(window.location.search).get('vista') === 'gantt' ? 'gantt' : 'ahora')
  }, [])

  useEffect(() => {
    if (!vista) return
    let vivo = true
    const g = leerGuardado(vista, token)
    if (g) {
      setDatos(g.datos)
      setUltimo(new Date(g.at))
    }
    const cargar = async () => {
      try {
        const d: Datos = vista === 'gantt' ? await getPantallaTaller(token) : await getPantallaTallerAhora(token)
        if (!vivo) return
        const at = new Date()
        setDatos(d)
        setUltimo(at)
        setDeLoGuardado(false)
        guardar(vista, token, d, at)
      } catch {
        // Se queda con lo último y el aviso grande avisa si dura mucho. Si lo
        // último viene de lo guardado (arrancó sin red), lo dice de inmediato.
        if (vivo && g) setDeLoGuardado(true)
      }
    }
    void cargar()
    const t = setInterval(cargar, REFRESCO_MS)
    return () => { vivo = false; clearInterval(t) }
  }, [token, vista])

  // Versión nueva desplegada → recarga sola (una vez por versión, para no
  // entrar en un bucle si algo responde raro). El parámetro t evita que una
  // respuesta guardada se haga pasar por la del servidor.
  useEffect(() => {
    if (!BUILD) return
    const revisar = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      try {
        const r = await fetch(`/api/version/?t=${Date.now()}`, { cache: 'no-store' })
        if (!r.ok) return
        const { build } = (await r.json()) as { build?: string }
        if (!build || build === BUILD) return
        if (sessionStorage.getItem('sicom-pantalla-recargada') === build) return
        sessionStorage.setItem('sicom-pantalla-recargada', build)
        window.location.reload()
      } catch { /* sin red o sin almacenamiento: se revisa en la próxima vuelta */ }
    }
    const t = setInterval(revisar, VERSION_MS)
    return () => clearInterval(t)
  }, [])

  // Que el televisor no se apague solo (Chrome/Edge lo permiten con la pestaña
  // visible; se vuelve a pedir al volver a verse).
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    const pedir = async () => {
      try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible' && (!lock || lock.released)) {
          lock = await navigator.wakeLock.request('screen')
        }
      } catch { /* sin permiso o sin soporte: la pantalla depende del ajuste del PC */ }
    }
    void pedir()
    const alVer = () => { if (document.visibilityState === 'visible') void pedir() }
    document.addEventListener('visibilitychange', alVer)
    return () => {
      document.removeEventListener('visibilitychange', alVer)
      void lock?.release().catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), 15_000)
    const c = setInterval(() => setPaso((p) => (p + 1) % CORRIMIENTOS.length), CORRIMIENTO_MS)
    // Recarga en la madrugada para tomar versiones nuevas de la página sin que nadie toque el PC.
    const recarga = new Date()
    recarga.setDate(recarga.getDate() + (recarga.getHours() >= 4 ? 1 : 0))
    recarga.setHours(4, 0, 0, 0)
    const r = setTimeout(() => window.location.reload(), recarga.getTime() - Date.now())
    return () => { clearInterval(t); clearInterval(c); clearTimeout(r) }
  }, [])

  useEffect(() => {
    const ajustar = () => setEscala(Math.min(window.innerWidth / 1920, window.innerHeight / 1080))
    ajustar()
    window.addEventListener('resize', ajustar)
    return () => window.removeEventListener('resize', ajustar)
  }, [])

  const sinDatos = !ultimo || deLoGuardado || ahora.getTime() - ultimo.getTime() > AVISO_SIN_DATOS_MS

  // Antes de conocer el tamaño de la pantalla y la vista no se dibuja: evita el
  // salto y que la hora del servidor no calce con la del PC.
  if (escala === 0 || !vista) return <div style={{ position: 'fixed', inset: 0, background: '#121111' }} />

  if (datos && !datos.valido) {
    return (
      <div style={{ position: 'fixed', inset: 0, background: '#121111', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 'min(5vw, 64px)', fontWeight: 700, textAlign: 'center', padding: 40 }}>
        Este enlace de pantalla ya no es válido.<br />Pide el enlace nuevo al planificador del taller.
      </div>
    )
  }

  const [dx, dy] = CORRIMIENTOS[paso]
  const altoCabecera = vista === 'gantt' ? ALTO_CABECERA_GANTT : ALTO_CABECERA_AHORA

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000', overflow: 'hidden', cursor: 'none' }}>
      <div
        data-lienzo
        data-vista={vista}
        style={{ width: 1920, height: 1080, transform: `translate(${dx}px, ${dy}px) scale(${escala})`, transformOrigin: '0 0', background: '#121111', color: '#fff', fontFamily: LETRA, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}
      >
        {vista === 'gantt'
          ? <VistaGantt datos={datos as PantallaTaller | null} ahora={ahora} />
          : <VistaAhora datos={datos as PantallaAhora | null} ahora={ahora} ultimo={ultimo} />}

        {sinDatos && (
          <div style={{ position: 'absolute', left: 0, right: 0, top: altoCabecera, padding: '22px 32px', background: '#C8141E', color: '#fff', fontSize: 58, fontWeight: 800, textAlign: 'center', zIndex: 5 }}>
            {ultimo ? `SIN CONEXIÓN — datos de las ${horaDe(ultimo)}${otroDia(ultimo, ahora)}` : 'Conectando con SICOM…'}
          </div>
        )}
      </div>
    </div>
  )
}
