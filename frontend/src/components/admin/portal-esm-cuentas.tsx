'use client'

// Cuenta del Portal ESM (MIG781). Una sola para todo el contrato: ve todas las
// faenas. La clave temporal se genera sola y se muestra una vez.

import { useCallback, useEffect, useId, useState } from 'react'
import { Building2, ExternalLink, KeyRound, Power, PowerOff, UserPlus } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { Spinner } from '@/components/ui/spinner'
import { Credencial } from '@/components/admin/portal-flota-cuentas'
import { editarCuentaPortalFlota, generarPasswordTemporal, resetPasswordPortalFlota } from '@/lib/services/portal-flota'
import { crearCuentaEsm, listarCuentasEsm, type CuentaPortalEsm } from '@/lib/services/portal-esm'
import { formatDateTime } from '@/lib/utils'

const URL_PORTAL = 'https://pilladoiceo.netlify.app/portal-esm/'

const mensajeEsm = (nombre: string, email: string, password: string) =>
  `Estimados ${nombre}:\n\n` +
  `Les damos acceso al Portal ESM de Pillado Empresas, donde pueden revisar y descargar los informes de ` +
  `cada mantención y calibración y ver la agenda programada de todas las faenas.\n\n` +
  `Ingreso: ${URL_PORTAL}\nUsuario: ${email}\nContraseña temporal: ${password}\n\n` +
  `Al primer ingreso el portal pedirá definir una contraseña propia; compártala solo con quienes deban verlo.`

const Etiqueta = ({ cls, children }: { cls: string; children: string }) =>
  <span className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-bold ${cls}`}>{children}</span>

export function PortalEsmCuentas() {
  const uid = useId()
  const [cuentas, setCuentas] = useState<CuentaPortalEsm[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nueva, setNueva] = useState(false)
  const [email, setEmail] = useState('')
  const [nombre, setNombre] = useState('ESM')
  const [ocupado, setOcupado] = useState(false)
  const [credencial, setCredencial] = useState<{ nombre: string; email: string; password: string } | null>(null)

  const cargar = useCallback(async () => {
    try { setCuentas(await listarCuentasEsm()) } catch (e) { setError((e as Error).message); setCuentas([]) }
  }, [])
  useEffect(() => { void cargar() }, [cargar])

  const accion = async (fn: () => Promise<unknown>) => {
    setError(null); setOcupado(true)
    try { await fn(); await cargar() } catch (e) { setError((e as Error).message) } finally { setOcupado(false) }
  }
  const crear = () => accion(async () => {
    const password = generarPasswordTemporal()
    await crearCuentaEsm({ email, nombre, password })
    setNueva(false)
    setCredencial({ nombre: nombre.trim(), email: email.trim().toLowerCase(), password })
  })
  const renovarClave = (c: CuentaPortalEsm) => accion(async () => {
    const password = generarPasswordTemporal()
    await resetPasswordPortalFlota(c.id, password)
    setCredencial({ nombre: c.nombre, email: c.email, password })
  })

  return (
    <Card className="border-blue-200">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-5 w-5 text-blue-700" aria-hidden="true" /> Portal ESM — informes y agenda del contrato
          </CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            ESM ve los servicios realizados (firmados y por firmar) y la agenda desde hoy, de todas las faenas.
            También ve el % de cumplimiento del trimestre; no ve atrasos ni montos.{' '}
            <a href={URL_PORTAL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-blue-700 underline">
              Abrir portal <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </p>
        </div>
        <Button size="sm" onClick={() => { setEmail(''); setNombre('ESM'); setError(null); setNueva(true) }} className="gap-1 bg-blue-700 hover:bg-blue-800">
          <UserPlus className="h-4 w-4" aria-hidden="true" /> Crear cuenta ESM
        </Button>
      </CardHeader>
      <CardContent className="p-0">
        {error && !nueva && <p role="alert" className="mx-3 mb-2 rounded border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        {cuentas === null ? (
          <div className="flex h-20 items-center justify-center"><Spinner /></div>
        ) : cuentas.length === 0 ? (
          <p className="p-5 text-center text-sm text-muted-foreground">ESM todavía no tiene cuenta. Créela con «Crear cuenta ESM».</p>
        ) : (
          <ul className="divide-y">
            {cuentas.map((c) => (
              <li key={c.id} className="flex items-start gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {c.nombre}
                    {!c.activo && <Etiqueta cls="bg-red-100 text-red-800">DESACTIVADA</Etiqueta>}
                    {c.bloqueado && <Etiqueta cls="bg-amber-100 text-amber-900">BLOQUEADA 15 MIN</Etiqueta>}
                    {c.debe_cambiar && c.activo && <Etiqueta cls="bg-slate-100 text-slate-700">contraseña temporal</Etiqueta>}
                  </p>
                  <p className="text-xs text-gray-600">{c.email}</p>
                  <p className="mt-1 text-[11px] text-gray-600">
                    {c.ultimo_acceso_at ? `Último ingreso ${formatDateTime(c.ultimo_acceso_at)}` : 'Nunca ha ingresado'}
                    {` · ${c.n_ingresos} ingresos · ${c.n_descargas} descargas`}
                  </p>
                </div>
                <button type="button" disabled={ocupado} onClick={() => void renovarClave(c)} aria-label={`Nueva contraseña temporal para ${c.nombre}`}
                        title="Nueva contraseña temporal" className="rounded p-2 hover:bg-gray-100"><KeyRound className="h-4 w-4 text-gray-600" aria-hidden="true" /></button>
                <button type="button" disabled={ocupado} onClick={() => void accion(() => editarCuentaPortalFlota(c.id, { activo: !c.activo }))}
                        aria-label={c.activo ? `Desactivar ${c.nombre}` : `Activar ${c.nombre}`}
                        title={c.activo ? 'Desactivar (cierra sus sesiones)' : 'Activar'} className="rounded p-2 hover:bg-gray-100">
                  {c.activo ? <Power className="h-4 w-4 text-green-600" aria-hidden="true" /> : <PowerOff className="h-4 w-4 text-gray-500" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      {nueva && (
        <Modal open onClose={() => setNueva(false)} title="Crear cuenta ESM">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void crear() }}>
            <div>
              <label htmlFor={`${uid}-correo`} className="text-xs font-medium text-gray-700">Correo (será el usuario) *</label>
              <Input id={`${uid}-correo`} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`${uid}-nombre`} className="text-xs font-medium text-gray-700">Nombre de la cuenta *</label>
              <Input id={`${uid}-nombre`} required minLength={3} value={nombre} onChange={(e) => setNombre(e.target.value)} />
            </div>
            <p className="text-[11px] text-gray-600">La contraseña temporal se genera sola y se muestra una vez, con el mensaje listo para enviar.</p>
            {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2 border-t pt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => setNueva(false)}>Cancelar</Button>
              <Button type="submit" size="sm" disabled={ocupado} className="bg-blue-700 hover:bg-blue-800">{ocupado ? 'Creando…' : 'Crear cuenta'}</Button>
            </div>
          </form>
        </Modal>
      )}
      {credencial && (
        <Modal open onClose={() => setCredencial(null)} title="Acceso al Portal ESM">
          <Credencial {...credencial} mensaje={mensajeEsm} onCerrar={() => setCredencial(null)} />
        </Modal>
      )}
    </Card>
  )
}
