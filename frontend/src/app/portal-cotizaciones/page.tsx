'use client'

// [MIG737] Portal externo de cotizaciones de equipos: gerencia, comercial,
// administración y finanzas entran sin cuenta SICOM, con su correo autorizado
// y un código de 6 dígitos que les llega por correo. Sesión de 12 h. Todo pasa
// por /api/portal-cotizaciones (servidor); el navegador nunca toca la base.
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Lock, LogOut, Mail, Truck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CotizacionesVista, type Firmar } from '@/components/cotizaciones/vista'
import type { CotizArchivo, CotizOferta } from '@/components/cotizaciones/tipos'

type Sesion = { token: string; email: string; nombre: string | null; expira_at: string }
const CLAVE = 'portal-cotizaciones-sesion'

function leerSesion(): Sesion | null {
  try {
    const s = JSON.parse(localStorage.getItem(CLAVE) ?? 'null') as Sesion | null
    return s && new Date(s.expira_at) > new Date() ? s : null
  } catch { return null }
}

async function api<T>(ruta: string, body: unknown): Promise<T> {
  const r = await fetch(`/api/portal-cotizaciones/${ruta}/`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'No se pudo completar.'), { status: r.status })
  return j as T
}

export default function PortalCotizacionesPage() {
  const [sesion, setSesion] = useState<Sesion | null>(null)
  const [lista, setLista] = useState(false)
  useEffect(() => { setSesion(leerSesion()); setLista(true) }, [])
  const salir = useCallback(() => { try { localStorage.removeItem(CLAVE) } catch { /* nada */ } setSesion(null) }, [])

  if (!lista) return null
  return sesion ? <Portal sesion={sesion} onSalir={salir} /> : <Ingreso onEntrar={setSesion} />
}

function Ingreso({ onEntrar }: { onEntrar: (s: Sesion) => void }) {
  const [paso, setPaso] = useState<'correo' | 'codigo'>('correo')
  const [email, setEmail] = useState('')
  const [codigo, setCodigo] = useState('')
  const [mensaje, setMensaje] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  async function pedir(e?: React.FormEvent) {
    e?.preventDefault()
    setEnviando(true); setError(null)
    try {
      const r = await api<{ mensaje: string }>('codigo', { email })
      setMensaje(r.mensaje); setPaso('codigo')
    } catch (err) { setError((err as Error).message) } finally { setEnviando(false) }
  }
  async function verificar(e: React.FormEvent) {
    e.preventDefault()
    setEnviando(true); setError(null)
    try {
      const s = await api<Sesion>('verificar', { email, codigo })
      try { localStorage.setItem(CLAVE, JSON.stringify(s)) } catch { /* sin almacenamiento: dura lo que la pestaña */ }
      onEntrar(s)
    } catch (err) { setError((err as Error).message) } finally { setEnviando(false) }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-slate-200">
        <div className="flex flex-col items-center gap-2 border-b border-slate-100 px-8 py-7">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/logo_empresa_2.png" alt="Pillado Empresas" className="h-11 object-contain" />
          <h1 className="text-center text-base font-bold text-slate-800">Cotizaciones de camiones y estanques</h1>
        </div>
        <div className="space-y-4 px-8 py-7">
          <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-xs leading-relaxed text-slate-600">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            Información comercial reservada. Solo para correos autorizados; cada ingreso queda registrado.
          </p>
          {paso === 'correo' ? (
            <form onSubmit={pedir} className="space-y-3">
              <label className="block text-xs font-medium text-slate-600">Correo corporativo
                <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)}
                       placeholder="nombre@empresa.cl"
                       className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/20" />
              </label>
              <Button type="submit" disabled={enviando} className="h-11 w-full bg-purple-600 hover:bg-purple-700">
                {enviando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Mail className="mr-2 h-4 w-4" aria-hidden="true" />} Enviarme un código
              </Button>
            </form>
          ) : (
            <form onSubmit={verificar} className="space-y-3">
              {mensaje && <p className="text-xs text-slate-600">{mensaje}</p>}
              <label className="block text-xs font-medium text-slate-600">Código de 6 dígitos enviado a <b>{email}</b>
                <input inputMode="numeric" autoComplete="one-time-code" required maxLength={6} value={codigo}
                       onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
                       className="mt-1 h-12 w-full rounded-lg border border-slate-300 px-3 text-center text-2xl tracking-[0.4em] focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/20" />
              </label>
              <Button type="submit" disabled={enviando || codigo.length !== 6} className="h-11 w-full bg-purple-600 hover:bg-purple-700">
                {enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />} Entrar
              </Button>
              <div className="flex justify-between text-xs">
                <button type="button" className="text-slate-500 underline" onClick={() => { setPaso('correo'); setCodigo(''); setError(null) }}>Cambiar correo</button>
                <button type="button" className="text-purple-700 underline" disabled={enviando} onClick={() => void pedir()}>Enviar otro código</button>
              </div>
            </form>
          )}
          {error && <p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        </div>
      </div>
    </main>
  )
}

function Portal({ sesion, onSalir }: { sesion: Sesion; onSalir: () => void }) {
  const [datos, setDatos] = useState<{ ofertas: CotizOferta[]; archivos: CotizArchivo[] } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<{ ofertas: CotizOferta[]; archivos: CotizArchivo[] }>('datos', { token: sesion.token })
      .then(setDatos)
      .catch((e: Error & { status?: number }) => { if (e.status === 401) onSalir(); else setError(e.message) })
  }, [sesion.token, onSalir])

  const firmar: Firmar = useCallback(async (a, descargar) => {
    try {
      const r = await api<{ url: string }>('archivo', { token: sesion.token, archivo_id: a.id, descargar })
      return r.url
    } catch (e) {
      if ((e as { status?: number }).status === 401) onSalir()
      throw e
    }
  }, [sesion.token, onSalir])

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/logo_empresa_2.png" alt="Pillado Empresas" className="h-8 object-contain" />
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-2 text-lg font-bold text-gray-900"><Truck className="h-5 w-5 text-purple-600" aria-hidden="true" /> Cotizaciones de camiones y estanques</h1>
            <p className="text-xs text-gray-500">Precios netos (sin IVA) · información comercial reservada · {sesion.nombre ?? sesion.email}</p>
          </div>
          <Button variant="outline" size="sm" onClick={onSalir}><LogOut className="mr-1 h-4 w-4" aria-hidden="true" /> Salir</Button>
        </div>
      </header>
      <div className="mx-auto max-w-7xl p-4 sm:p-6">
        <CotizacionesVista ofertas={datos?.ofertas ?? []} archivos={datos?.archivos ?? []} firmar={firmar}
                           cargando={!datos && !error} error={error} />
      </div>
    </main>
  )
}
