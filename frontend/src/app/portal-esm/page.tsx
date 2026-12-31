'use client'

// ============================================================================
// Portal del mandante ESM (MIG781)
// ----------------------------------------------------------------------------
// ESM entra con la cuenta del contrato y ve, de todas las faenas, los servicios
// realizados con su informe, el avance del contrato, sus puntos y la planificación
// (visitas, Gantt y agenda). Lo que no ve (montos, motivos, notas internas) no sale de la base: no se oculta acá.
// ============================================================================

import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, LogOut } from 'lucide-react'
import { ContratoEsm } from '@/components/portal-esm/contrato'
import { SelectorPeriodo } from '@/components/portal-esm/cumplimiento'
import { InformesEsm } from '@/components/portal-esm/informes'
import { PlanificacionEsm } from '@/components/portal-esm/planificacion'
import { ResumenEsm } from '@/components/portal-esm/resumen'
import { CambiarPassword, Ingreso } from '@/components/portal-externo/acceso'
import { Spinner } from '@/components/ui/spinner'
import { FILTRO_VACIO, type FiltroEsm } from '@/lib/portal-esm'
import { avancePeriodo } from '@/lib/portal-esm-programa'
import { cargarPortalEsm, cargarProgramaEsm, CLAVE_SESION_ESM } from '@/lib/services/portal-esm'
import { esSesionExpirada, guardarSesion, leerSesion, salir, type SesionPortalFlota } from '@/lib/services/portal-flota'
import { formatDateTime } from '@/lib/utils'

const PESTANAS = [['resumen', 'Resumen'], ['contrato', 'Contrato'], ['planificacion', 'Planificación'], ['informes', 'Informes']] as const
type Pestana = (typeof PESTANAS)[number][0]

export default function PortalEsmPage() {
  const qc = useQueryClient()
  // undefined = todavía no se lee el navegador (primer render del servidor).
  const [sesion, setSesion] = useState<SesionPortalFlota | null | undefined>(undefined)
  const [cambiando, setCambiando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [pestana, setPestana] = useState<Pestana>('resumen')
  const [anterior, setAnterior] = useState(false)
  const [filtro, setFiltro] = useState<FiltroEsm>(FILTRO_VACIO)

  useEffect(() => { setSesion(leerSesion(CLAVE_SESION_ESM)) }, [])
  const fijar = (s: SesionPortalFlota | null) => { guardarSesion(s, CLAVE_SESION_ESM); setSesion(s) }

  const datos = useQuery({
    queryKey: ['portal-esm', sesion?.token],
    queryFn: () => cargarPortalEsm(sesion!.token),
    enabled: !!sesion && !sesion.debe_cambiar,
    staleTime: 60_000,
    retry: false,
  })

  const programa = useQuery({
    queryKey: ['portal-esm', sesion?.token, 'programa'],
    queryFn: () => cargarProgramaEsm(sesion!.token),
    enabled: !!sesion && !sesion.debe_cambiar,
    staleTime: 60_000,
    retry: false,
  })

  // Sesión vencida, cuenta apagada o de otro portal: de vuelta al ingreso, diciendo por qué.
  const motivo = esSesionExpirada(datos.error) ? (datos.error as Error).message : null
  useEffect(() => {
    if (!motivo) return
    // También en la base: una cuenta de otro portal dejaba la sesión abierta 12 h.
    const s = leerSesion(CLAVE_SESION_ESM)
    if (s) void salir(s.token)
    guardarSesion(null, CLAVE_SESION_ESM); setSesion(null); setAviso(motivo)
  }, [motivo])

  if (sesion === undefined) {
    return <div className="flex min-h-screen items-center justify-center bg-slate-100"><Spinner className="h-7 w-7" /></div>
  }
  if (!sesion) {
    return (
      <>
        {aviso && <p role="alert" className="bg-amber-100 px-4 py-3 text-center text-sm text-amber-950">{aviso}</p>}
        <Ingreso titulo="Portal ESM · Mantención y calibración"
                 bajada="Informes de cada servicio y agenda programada de todas las faenas."
                 onEntrar={(s) => { setAviso(null); fijar(s) }} />
      </>
    )
  }
  if (sesion.debe_cambiar || cambiando) {
    return <CambiarPassword sesion={sesion} obligatorio={sesion.debe_cambiar}
                            onListo={() => { fijar({ ...sesion, debe_cambiar: false }); setCambiando(false) }}
                            onCancelar={sesion.debe_cambiar ? undefined : () => setCambiando(false)} />
  }

  const cerrar = () => {
    void salir(sesion.token)
    fijar(null)
    qc.removeQueries({ queryKey: ['portal-esm'] })
  }
  const avance = avancePeriodo(programa.data?.avance ?? [], anterior)
  const ir = (p: Pestana) => { setPestana(p); window.scrollTo(0, 0) }

  return (
    <div className="min-h-screen bg-slate-100 pb-16">
      <header className="border-b border-slate-200 bg-white shadow-sm">
        <div className="flex h-1.5" aria-hidden="true"><div className="flex-1 bg-pillado-orange-500" /><div className="flex-1 bg-pillado-green-500" /></div>
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/logo_empresa_2.png" alt="Pillado Empresas" className="h-9 object-contain" />
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-bold leading-tight text-slate-900">Portal ESM</h1>
            <p className="text-xs text-slate-600">Mantención y calibración · Todas las faenas</p>
          </div>
          <button type="button" onClick={() => setCambiando(true)} aria-label="Cambiar contraseña"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100">
            <KeyRound className="h-4 w-4" aria-hidden="true" /> <span className="hidden sm:inline">Contraseña</span>
          </button>
          <button type="button" onClick={cerrar}
                  className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <LogOut className="h-4 w-4" aria-hidden="true" /> Salir
          </button>
        </div>
        <nav aria-label="Secciones" className="mx-auto flex max-w-6xl gap-1 px-2 sm:px-6">
          {PESTANAS.map(([clave, texto]) => (
            <button key={clave} type="button" onClick={() => ir(clave)} aria-current={pestana === clave ? 'page' : undefined}
                    className={`min-h-11 flex-1 border-b-4 px-1 text-[13px] font-semibold sm:flex-none sm:px-3 sm:text-sm ${pestana === clave ? 'border-pillado-green-500 text-pillado-green-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
              {texto}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {datos.isLoading ? (
          <div className="flex justify-center py-20"><Spinner className="h-7 w-7" /></div>
        ) : !datos.data ? (
          <div role="alert" className="mx-auto max-w-sm rounded-xl bg-white px-6 py-8 text-center ring-1 ring-slate-200">
            <p className="text-sm font-semibold text-slate-900">No se pudo cargar la información</p>
            <p className="mt-1 text-sm text-slate-600">Revise su conexión e intente de nuevo.</p>
            <button type="button" onClick={() => void datos.refetch()} className="mt-4 min-h-11 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white">Reintentar</button>
          </div>
        ) : (
          <>
            {pestana !== 'informes' && !programa.data && (programa.isLoading
              ? <div className="flex justify-center py-10"><Spinner className="h-7 w-7" /></div>
              : (
                <div role="alert" className="mb-6 rounded-2xl bg-white px-6 py-6 text-center ring-1 ring-slate-200">
                  <p className="text-sm font-semibold text-slate-900">No se pudo cargar el avance del contrato</p>
                  <button type="button" onClick={() => void programa.refetch()} className="mt-3 min-h-11 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white">Reintentar</button>
                </div>
              ))}
            {(pestana === 'resumen' || pestana === 'contrato') && programa.data && (
              <div className="mb-4 empty:hidden"><SelectorPeriodo avance={programa.data.avance} anterior={anterior} onCambio={setAnterior} /></div>
            )}
            {pestana === 'resumen' && <ResumenEsm datos={datos.data} avance={avance} token={sesion.token} onAgenda={() => ir('planificacion')}
                                                  onInformes={(f) => { setFiltro({ ...FILTRO_VACIO, ...f }); ir('informes') }} />}
            {pestana === 'contrato' && programa.data && <ContratoEsm datos={programa.data} filas={avance} />}
            {pestana === 'planificacion' && programa.data && <PlanificacionEsm data={programa.data} agenda={datos.data.agenda} />}
            {pestana === 'informes' && <InformesEsm servicios={datos.data.servicios} token={sesion.token} filtro={filtro} onFiltro={setFiltro} />}
            <footer className="mt-8 border-t border-slate-300 pt-4 text-xs text-slate-600">
              Información al {formatDateTime(datos.data.generado_at)} · Para firmar un servicio, use el enlace de firma que le envía
              Pillado Empresas o pídalo a su contacto.
            </footer>
          </>
        )}
      </main>
    </div>
  )
}
