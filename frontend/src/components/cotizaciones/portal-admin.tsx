'use client'

// [MIG737/738] Administración del portal externo de cotizaciones: usuarios con
// contraseña (la escribe quien administra; se guarda solo el hash) y quién entró.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Loader2, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { supabase } from '@/lib/supabase'

type Autorizado = { id: string; email: string; nombre: string | null; area: string | null; activo: boolean; clave_cambiada_at: string | null }
type Ingreso = { id: string; email: string; created_at: string; ultimo_uso_at: string | null; descargas: number }

const AREAS = ['Cuenta compartida', 'Gerencia', 'Comercial', 'Administración', 'Finanzas', 'Operaciones', 'Otra']
export const URL_PORTAL = 'https://pilladoiceo.netlify.app/portal-cotizaciones/'
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : '—')

export function PortalExternoAdmin({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const [email, setEmail] = useState('')
  const [nombre, setNombre] = useState('')
  const [area, setArea] = useState('Cuenta compartida')
  const [clave, setClave] = useState('')
  const [clave2, setClave2] = useState('')
  const [ok, setOk] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const autQ = useQuery({
    queryKey: ['cotiz-portal-aut'],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.from('cotiz_portal_autorizados').select('id, email, nombre, area, activo, clave_cambiada_at').order('area').order('email')
      if (error) throw error
      return (data ?? []) as Autorizado[]
    },
  })
  const ingQ = useQuery({
    queryKey: ['cotiz-portal-ingresos'],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.from('cotiz_portal_sesiones').select('id, email, created_at, ultimo_uso_at, descargas')
        .order('created_at', { ascending: false }).limit(15)
      if (error) throw error
      return (data ?? []) as Ingreso[]
    },
  })

  const agregar = useMutation({
    mutationFn: async () => {
      const e = email.trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('El usuario debe tener forma de correo, por ejemplo cotizacion@pillado.cl.')
      if (clave.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.')
      if (clave !== clave2) throw new Error('Las dos contraseñas no coinciden.')
      const { error } = await supabase.rpc('rpc_cotiz_portal_fijar_clave', { p_email: e, p_clave: clave, p_nombre: nombre.trim() || null, p_area: area })
      if (error) throw error
      return e
    },
    onSuccess: (e) => {
      setOk(`Listo: ${e} puede entrar con la contraseña que escribió.`)
      setEmail(''); setNombre(''); setClave(''); setClave2(''); setError(null)
      void qc.invalidateQueries({ queryKey: ['cotiz-portal-aut'] })
    },
    onError: (e: Error) => setError(e.message),
  })
  const alternar = useMutation({
    mutationFn: async (a: Autorizado) => {
      const { error } = await supabase.from('cotiz_portal_autorizados').update({ activo: !a.activo, updated_at: new Date().toISOString() }).eq('id', a.id)
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['cotiz-portal-aut'] }),
    onError: (e: Error) => setError(e.message),
  })

  return (
    <Modal open={open} onClose={onClose} title="Portal externo de cotizaciones" className="max-w-2xl">
      <div className="space-y-4 text-sm text-gray-700">
        <p>Para quienes no tienen cuenta SICOM (gerencia, administración, finanzas…). Entran con usuario y contraseña del portal; la sesión dura 12 horas. Ven lo mismo que esta página, sin poder cargar ni cambiar nada. La contraseña se guarda cifrada: si se olvida, se escribe una nueva aquí.</p>

        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2">
          <code className="break-all text-purple-900">{URL_PORTAL}</code>
          <Button size="sm" variant="outline" className="ml-auto"
                  onClick={async () => { try { await navigator.clipboard.writeText(URL_PORTAL); setCopiado(true); setTimeout(() => setCopiado(false), 2000) } catch { /* sin portapapeles */ } }}>
            {copiado ? <Check className="mr-1 h-4 w-4" aria-hidden="true" /> : <Copy className="mr-1 h-4 w-4" aria-hidden="true" />} {copiado ? 'Copiado' : 'Copiar link'}
          </Button>
        </div>

        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); agregar.mutate() }}>
          <label className="text-xs text-gray-600">Usuario
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cotizacion@pillado.cl"
                   className="mt-0.5 block w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-gray-600">Nombre
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej.: Gerencia y finanzas"
                   className="mt-0.5 block w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-gray-600">Área
            <select value={area} onChange={(e) => setArea(e.target.value)} className="mt-0.5 block rounded-md border border-gray-300 px-2 py-1.5 text-sm">
              {AREAS.map((a) => <option key={a}>{a}</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-600">Contraseña (mínimo 8)
            <input type="password" required autoComplete="new-password" value={clave} onChange={(e) => setClave(e.target.value)}
                   className="mt-0.5 block w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-gray-600">Repetir contraseña
            <input type="password" required autoComplete="new-password" value={clave2} onChange={(e) => setClave2(e.target.value)}
                   className="mt-0.5 block w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm" />
          </label>
          <Button type="submit" size="sm" disabled={agregar.isPending} className="self-end bg-purple-600 hover:bg-purple-700 sm:col-start-2">
            {agregar.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <UserPlus className="mr-1 h-4 w-4" aria-hidden="true" />} Crear usuario o cambiar contraseña
          </Button>
        </form>
        {error && <p className="rounded bg-red-50 p-2 text-red-700">{error}</p>}
        {ok && !error && <p className="rounded bg-emerald-50 p-2 text-emerald-800">{ok}</p>}

        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase text-gray-500">Usuarios del portal</h3>
          {autQ.isLoading && <p className="text-gray-500">Cargando…</p>}
          {autQ.data?.length === 0 && <p className="text-gray-500">Todavía no hay usuarios.</p>}
          <ul className="divide-y divide-gray-100 rounded border border-gray-200">
            {(autQ.data ?? []).map((a) => (
              <li key={a.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 ${a.activo ? '' : 'opacity-60'}`}>
                <div className="min-w-0 flex-1">
                  <p className="break-all font-medium text-gray-900">{a.email}</p>
                  <p className="text-xs text-gray-500">{[a.nombre, a.area].filter(Boolean).join(' · ') || '—'}{a.clave_cambiada_at ? ` · contraseña del ${fmt(a.clave_cambiada_at)}` : ' · sin contraseña (no puede entrar)'}{a.activo ? '' : ' · sin acceso'}</p>
                </div>
                <Button size="sm" variant="outline" disabled={alternar.isPending} onClick={() => alternar.mutate(a)}>
                  {a.activo ? 'Quitar acceso' : 'Devolver acceso'}
                </Button>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase text-gray-500">Últimos ingresos</h3>
          {(ingQ.data ?? []).length === 0
            ? <p className="text-gray-500">Nadie ha entrado todavía.</p>
            : (
              <table className="w-full text-xs">
                <thead><tr className="text-left text-gray-500"><th scope="col" className="py-1">Correo</th><th scope="col">Entró</th><th scope="col">Último uso</th><th scope="col" className="text-right">Documentos</th></tr></thead>
                <tbody>
                  {(ingQ.data ?? []).map((i) => (
                    <tr key={i.id} className="border-t border-gray-100"><td className="break-all py-1">{i.email}</td><td>{fmt(i.created_at)}</td><td>{fmt(i.ultimo_uso_at)}</td><td className="text-right">{i.descargas}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      </div>
    </Modal>
  )
}
