'use client'

// Ingreso y cambio de contraseña de los portales de clientes (flota y ESM).
// Los dos usan las cuentas de MIG609: ningún cliente es usuario de Supabase.

import { useId, useState } from 'react'
import { KeyRound, Lock, LogIn } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { cambiarPassword, ingresar, type SesionPortalFlota } from '@/lib/services/portal-flota'

export const inputCls =
  'h-10 w-full rounded-lg border border-slate-300 px-3 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20'

// ── Ingreso ────────────────────────────────────────────────────────────────
export function Ingreso({ titulo, bajada, onEntrar }: {
  titulo: string; bajada: string; onEntrar: (s: SesionPortalFlota) => void
}) {
  const uid = useId()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const entrar = async (e: React.FormEvent) => {
    e.preventDefault()
    setEnviando(true)
    setError(null)
    try {
      onEntrar(await ingresar(email, password))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ingresar.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-slate-200">
        <div className="flex flex-col items-center gap-2 border-b border-slate-100 px-8 py-7">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/logo_empresa_2.png" alt="Pillado Empresas" className="h-11 object-contain" />
          <p className="text-center text-[11px] font-semibold uppercase tracking-widest text-slate-400">
            {titulo}
          </p>
        </div>

        <form onSubmit={entrar} className="space-y-4 px-8 py-7">
          <p className="text-xs leading-relaxed text-slate-600">
            {bajada}
          </p>
          <div>
            <label htmlFor={`${uid}-1`} className="mb-1 block text-xs font-medium text-slate-600">Correo</label>
            <input id={`${uid}-1`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required
                   autoComplete="username" placeholder="nombre@empresa.cl" className={inputCls} />
          </div>
          <div>
            <label htmlFor={`${uid}-2`} className="mb-1 block text-xs font-medium text-slate-600">Contraseña</label>
            <input id={`${uid}-2`} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required
                   autoComplete="current-password" placeholder="••••••••" className={inputCls} />
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700">{error}</p>
          )}

          <button type="submit" disabled={enviando}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50">
            {enviando ? <Spinner className="h-4 w-4" /> : <><LogIn className="h-4 w-4" /> Ingresar</>}
          </button>

          <div className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-[10px] leading-relaxed text-slate-500">
            <Lock className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
            <span>Acceso personal. Cada ingreso y descarga queda registrado. ¿Sin acceso? Solicítelo a su ejecutivo en Pillado Empresas.</span>
          </div>
        </form>
      </div>
    </div>
  )
}

// ── Cambio de contraseña (obligatorio la primera vez) ─────────────────────
export function CambiarPassword({ sesion, obligatorio, onListo, onCancelar }: {
  sesion: SesionPortalFlota; obligatorio: boolean; onListo: () => void; onCancelar?: () => void
}) {
  const uid = useId()
  const [actual, setActual] = useState('')
  const [nueva, setNueva] = useState('')
  const [repetir, setRepetir] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (nueva !== repetir) { setError('Las contraseñas nuevas no coinciden.'); return }
    setEnviando(true)
    try {
      await cambiarPassword(sesion.token, actual, nueva)
      onListo()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <form onSubmit={guardar} className="w-full max-w-sm space-y-4 rounded-2xl bg-white px-8 py-7 shadow-lg ring-1 ring-slate-200">
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-slate-400" />
          <h1 className="text-sm font-bold text-slate-900">
            {obligatorio ? 'Defina su contraseña' : 'Cambiar contraseña'}
          </h1>
        </div>
        {obligatorio && (
          <p className="text-xs leading-relaxed text-slate-600">
            Ingresó con una contraseña temporal. Elija una propia para continuar: al menos 8
            caracteres, con letras y números.
          </p>
        )}
        <div>
          <label htmlFor={`${uid}-3`} className="mb-1 block text-xs font-medium text-slate-600">
            {obligatorio ? 'Contraseña temporal' : 'Contraseña actual'}
          </label>
          <input id={`${uid}-3`} type="password" value={actual} onChange={(e) => setActual(e.target.value)} required
                 autoComplete="current-password" className={inputCls} />
        </div>
        <div>
          <label htmlFor={`${uid}-4`} className="mb-1 block text-xs font-medium text-slate-600">Contraseña nueva</label>
          <input id={`${uid}-4`} type="password" value={nueva} onChange={(e) => setNueva(e.target.value)} required
                 minLength={8} autoComplete="new-password" className={inputCls} />
        </div>
        <div>
          <label htmlFor={`${uid}-5`} className="mb-1 block text-xs font-medium text-slate-600">Repita la contraseña nueva</label>
          <input id={`${uid}-5`} type="password" value={repetir} onChange={(e) => setRepetir(e.target.value)} required
                 minLength={8} autoComplete="new-password" className={inputCls} />
        </div>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        <div className="flex gap-2">
          {onCancelar && (
            <button type="button" onClick={onCancelar}
                    className="h-10 flex-1 rounded-lg border border-slate-300 text-sm font-semibold text-slate-600 hover:bg-slate-50">
              Cancelar
            </button>
          )}
          <button type="submit" disabled={enviando}
                  className="inline-flex h-10 flex-1 items-center justify-center rounded-lg bg-slate-900 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
            {enviando ? <Spinner className="h-4 w-4" /> : 'Guardar'}
          </button>
        </div>
      </form>
    </div>
  )
}
