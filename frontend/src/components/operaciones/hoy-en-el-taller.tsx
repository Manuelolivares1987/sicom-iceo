'use client'

/**
 * «Hoy en el taller» — la portada del jefe de taller (05-12-2026).
 *
 * Antes el jefe saltaba entre 5+ pantallas (Plan semanal, No Conformidades,
 * Calidad, Todas las OTs, Entrega) para saber qué hacer en la mañana, y su
 * inicio tenía 4 números en los que no se podía hacer clic.
 *
 * Ahora: 6 tarjetas, cada una con un número, un color que dice si hay que
 * actuar, y UNA acción. Abajo, qué está haciendo cada mecánico. Todo sale de
 * una sola llamada (rpc_taller_hoy, MIG752) para que los números calcen con
 * lo que ve cualquier otra pantalla.
 */

import { useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, CalendarClock, CheckCircle2, ClipboardCheck, ClipboardList, Package, RefreshCw,
  ShieldCheck, Truck, Wrench,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/auth-context'
import { RepuestosPorAprobar } from '@/components/mantenimiento/repuestos-por-aprobar'
import { cn } from '@/lib/utils'
import { DatosDeHace } from '@/components/offline/datos-de-hace'
import { EppMiEquipo } from '@/components/prevencion/epp-mi-equipo'
import { BotonGrande, ChipEstado, EncabezadoPillado, Seccion, TarjetaAccion, type Tono } from './ui'
import { rutaDetalleOT } from '@/lib/rutas-ot'
import { AbraConSenal, useSinDatosSinSenal } from '@/components/offline/sin-datos-sin-senal'
import { OTsDelTaller } from './ots-del-taller'

interface FilaOT { id: string; folio: string; patente: string | null; estado: string; mecanico?: string | null; dias?: number; tipo?: string; updated_at?: string; cierre_validacion_estado?: string | null }
interface TallerHoy {
  repuestos_por_aprobar: number; repuestos_mas_viejo_dias: number | null
  nc_sin_planificar: number; nc_mas_vieja_dias: number | null
  // [MIG758] Preventivas que el sistema creó solas y esperan entrar al plan.
  preventivas_por_planificar?: number; preventivas_vencidas_sin_ot?: number
  preventivas_por_planificar_lista?: { id: string; folio: string; patente: string | null; pauta: string | null; fecha: string | null }[]
  atrasadas: number; atrasadas_lista: FilaOT[]
  calidad_abiertos: number; calidad_por_firmar: number; calidad_rechazados: number
  por_cerrar: number; por_cerrar_lista: FilaOT[]
  salida_disponibles: number; salida_sin_liberar: number
  salida_sin_liberar_lista: { id: string; patente: string; operacion: string | null }[]
  equipo_ahora: FilaOT[]
  calculado_at: string
}

export function useTallerHoy() {
  return useQuery({
    queryKey: ['taller-hoy'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rpc_taller_hoy')
      if (error) throw error
      return data as TallerHoy
    },
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  })
}

const diasDesde = (iso?: string) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000) : 0)
const hace = (d: number | null | undefined) => (d == null ? '' : d === 0 ? 'hoy' : d === 1 ? 'hace 1 día' : `hace ${d} días`)
const ESTADO_OT: Record<string, string> = {
  creada: 'Sin empezar', asignada: 'Asignado', en_ejecucion: 'Trabajando', pausada: 'En pausa',
  ejecutada_ok: 'Terminado', ejecutada_con_observaciones: 'Terminado con pendientes',
}

export function HoyEnElTaller() {
  const { perfil } = useAuth()
  const qc = useQueryClient()
  const { data: d, isLoading, isFetching, error, dataUpdatedAt } = useTallerHoy()
  const [verRepuestos, setVerRepuestos] = useState(false)
  const sinDatos = useSinDatosSinSenal(d !== undefined)

  const nombre = perfil?.nombre_completo?.split(' ')[0]
  const hoyTxt = new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })
  const hoy = hoyTxt.charAt(0).toUpperCase() + hoyTxt.slice(1)
  const tono = (n: number | undefined, siHay: Tono = 'rojo'): Tono => (n == null ? 'gris' : n === 0 ? 'verde' : siHay)
  const nPrev = d?.preventivas_por_planificar ?? 0
  const pendientesHoy = d ? d.repuestos_por_aprobar + d.nc_sin_planificar + nPrev + d.atrasadas + d.calidad_rechazados + d.por_cerrar : null
  // [05-12-2026] Manuel: al planificador «le debería saltar» lo preventivo: su tarjeta va primero.
  const esPlanificador = perfil?.rol === 'planificador'
  const tarjetaPreventivas = (
    <TarjetaAccion key="prev" titulo="Preventivas por planificar" icono={CalendarClock} cargando={isLoading}
      numero={d ? nPrev : undefined} tono={tono(nPrev, 'naranjo')}
      detalle={nPrev
        ? `Vencieron por horas, km o fecha y el sistema ya creó su OT. Métalas al plan semanal.${d?.preventivas_vencidas_sin_ot ? ` Además ${d.preventivas_vencidas_sin_ot} vencida${d.preventivas_vencidas_sin_ot === 1 ? '' : 's'} sin OT.` : ''}`
        : d?.preventivas_vencidas_sin_ot ? `${d.preventivas_vencidas_sin_ot} preventiva${d.preventivas_vencidas_sin_ot === 1 ? '' : 's'} vencida${d.preventivas_vencidas_sin_ot === 1 ? '' : 's'} sin OT: revise el plan del equipo.` : 'Ninguna preventiva espera entrar al plan.'}
      accion="Ver cuáles" href="#preventivas" />
  )

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <EncabezadoPillado
        titulo={`Hoy en el taller${nombre ? ` · Hola, ${nombre}` : ''}`}
        subtitulo={hoy}
        derecha={
          <div className="flex flex-wrap items-center gap-2">
            {/* [Ola 0 offline] Sin señal se ve lo último guardado, y se dice de cuándo. */}
            <DatosDeHace actualizado={d ? dataUpdatedAt : null} />
            <button type="button" onClick={() => qc.invalidateQueries({ queryKey: ['taller-hoy'] })}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50">
              <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} /> Actualizar
            </button>
            <a href="#ots"
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-pillado-green-solid bg-white px-4 text-sm font-semibold text-pillado-green-800 hover:bg-pillado-green-50">
              <ClipboardList className="h-4 w-4" aria-hidden="true" /> Ver y crear OT
            </a>
            <Link href="/dashboard/mantenimiento/plan-semanal-taller"
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-pillado-green-solid px-4 text-sm font-semibold text-white hover:bg-pillado-green-solid-hover">
              <CalendarClock className="h-4 w-4" /> Planificar la semana
            </Link>
          </div>
        }
      />

      {/* Con datos guardados, un fallo de red no es «no se pudo cargar»: ya se ve lo último. */}
      {error && !d && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          No se pudo cargar el resumen del taller: {(error as Error).message}
        </div>
      )}

      {sinDatos && <AbraConSenal className="my-2" />}

      {d && (
        <div className={cn('rounded-2xl px-5 py-3 text-base font-medium',
          pendientesHoy === 0 ? 'bg-pillado-green-50 text-pillado-green-800' : 'bg-pillado-orange-50 text-pillado-orange-800')}>
          {pendientesHoy === 0
            ? '✓ Todo al día. Nada espera por usted ahora.'
            : `Hoy hay ${pendientesHoy} cosa${pendientesHoy === 1 ? '' : 's'} esperando por usted. Empiece por las tarjetas en rojo.`}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {esPlanificador && tarjetaPreventivas}
        <TarjetaAccion titulo="Repuestos por aprobar" icono={Package} cargando={isLoading}
          numero={d?.repuestos_por_aprobar} tono={tono(d?.repuestos_por_aprobar)}
          detalle={d?.repuestos_por_aprobar ? `Los mecánicos esperan. El más antiguo, ${hace(d.repuestos_mas_viejo_dias)}.` : 'Nadie espera un repuesto.'}
          accion={verRepuestos ? 'Ocultar' : 'Aprobar aquí'} onClick={() => setVerRepuestos((v) => !v)} />
        <TarjetaAccion titulo="Problemas sin planificar" icono={AlertTriangle} cargando={isLoading}
          numero={d?.nc_sin_planificar} tono={tono(d?.nc_sin_planificar, 'ambar')}
          detalle={d?.nc_sin_planificar ? `Fallas encontradas que todavía no tienen trabajo asignado. La más antigua, ${hace(d.nc_mas_vieja_dias)}.` : 'Todas las fallas tienen trabajo asignado.'}
          accion="Planificar" href="/dashboard/mantenimiento/no-conformidades" />
        {!esPlanificador && tarjetaPreventivas}
        <TarjetaAccion titulo="Trabajos atrasados" icono={Wrench} cargando={isLoading}
          numero={d?.atrasadas} tono={tono(d?.atrasadas)}
          detalle={d?.atrasadas ? 'Pasaron su fecha y no están terminados. Reprograme o cierre.' : 'Todo dentro de su fecha.'}
          accion="Ver en el plan" href="/dashboard/mantenimiento/plan-semanal-taller" />
        <TarjetaAccion titulo="Esperando a Calidad" icono={ShieldCheck} cargando={isLoading}
          numero={d?.calidad_abiertos} tono={d?.calidad_rechazados ? 'rojo' : tono(d?.calidad_abiertos, 'ambar')}
          detalle={d ? (d.calidad_abiertos
            ? `${d.calidad_por_firmar} pedida${d.calidad_por_firmar === 1 ? '' : 's'} a Calidad${d.calidad_rechazados ? ` · ${d.calidad_rechazados} rechazada${d.calidad_rechazados === 1 ? '' : 's'}: hay que corregir` : ''}.`
            : 'Ningún trabajo espera la firma de Calidad.') : undefined}
          accion="Ver firmas" href="/dashboard/mantenimiento/auditoria-calidad?tab=retencion" />
        <TarjetaAccion titulo="Por revisar y cerrar" icono={ClipboardCheck} cargando={isLoading}
          numero={d?.por_cerrar} tono={tono(d?.por_cerrar, 'ambar')}
          detalle={d?.por_cerrar ? 'El mecánico terminó. Revise y cierre para que cuente.' : 'No hay trabajos terminados sin cerrar.'}
          accion="Revisar" href="#por-cerrar" />
        <TarjetaAccion titulo="Camiones sin permiso de salida" icono={Truck} cargando={isLoading}
          numero={d?.salida_sin_liberar} tono={tono(d?.salida_sin_liberar, 'naranjo')}
          detalle={d ? `${d.salida_disponibles} disponible${d.salida_disponibles === 1 ? '' : 's'} para arriendo; ${d.salida_sin_liberar} sin informe de salida de Calidad.` : undefined}
          accion="Pedir inspección" href="/dashboard/mantenimiento/auditoria-calidad" />
      </div>

      {verRepuestos && (
        <Seccion titulo="Repuestos por aprobar">
          <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <RepuestosPorAprobar onCambio={() => qc.invalidateQueries({ queryKey: ['taller-hoy'] })} />
          </div>
        </Seccion>
      )}

      {/* [07-12-2026] Manuel: el jefe de taller no tenía dónde ver ni crear sus OT. */}
      <OTsDelTaller />

      {nPrev > 0 && (
        <div id="preventivas">
          <Seccion titulo="Preventivas por planificar"
            derecha={<Link href="/dashboard/mantenimiento/plan-semanal-taller" className="text-sm font-semibold text-pillado-green-700 underline">Abrir plan semanal</Link>}>
            <div className="divide-y rounded-2xl border border-gray-200 bg-white shadow-sm">
              {(d?.preventivas_por_planificar_lista ?? []).map((o) => (
                <Link key={o.id} href={rutaDetalleOT(o.id)}
                  className="flex min-h-[56px] items-center gap-3 px-4 py-2 hover:bg-gray-50">
                  <CalendarClock className="h-5 w-5 shrink-0 text-pillado-orange-600" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-pillado-ink">{o.patente ?? 'Sin equipo'} · {o.folio}</div>
                    <div className="truncate text-sm text-gray-600">{o.pauta ?? 'Preventiva'}</div>
                  </div>
                  <ChipEstado tono="ambar">Por planificar</ChipEstado>
                </Link>
              ))}
            </div>
          </Seccion>
        </div>
      )}

      {/* [05-12-2026] EPP del equipo de Coquimbo: quién tiene su kit al día (MIG750). */}
      <EppMiEquipo faenaCodigo="COQUIMBO" titulo="El equipo · EPP" />

      <div className="grid gap-6 lg:grid-cols-2">
        <Seccion titulo="El equipo ahora">
          <div className="divide-y rounded-2xl border border-gray-200 bg-white shadow-sm">
            {(d?.equipo_ahora ?? []).length === 0 && (
              <p className="p-4 text-sm text-gray-600">Nadie tiene un trabajo empezado. Revise el plan de hoy.</p>
            )}
            {(d?.equipo_ahora ?? []).map((o) => {
              const quieto = diasDesde(o.updated_at)
              return (
                <Link key={o.id} href={rutaDetalleOT(o.id)}
                  className="flex min-h-[56px] items-center gap-3 px-4 py-2 hover:bg-gray-50">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-pillado-green-100 text-sm font-bold text-pillado-green-800">
                    {(o.mecanico ?? '?').split(' ').map((p) => p[0]).slice(0, 2).join('')}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-pillado-ink">{o.mecanico}</div>
                    <div className="truncate text-sm text-gray-600">{o.patente ?? 'Sin camión'} · {o.folio}</div>
                  </div>
                  {quieto >= 3
                    ? <ChipEstado tono="rojo">Sin movimiento {hace(quieto)}</ChipEstado>
                    : <ChipEstado tono={o.estado === 'en_ejecucion' ? 'verde' : 'ambar'}>{ESTADO_OT[o.estado] ?? o.estado}</ChipEstado>}
                </Link>
              )
            })}
          </div>
        </Seccion>

        <div id="por-cerrar" className="space-y-6">
          <Seccion titulo="Por revisar y cerrar">
            <div className="divide-y rounded-2xl border border-gray-200 bg-white shadow-sm">
              {(d?.por_cerrar_lista ?? []).length === 0 && (
                <p className="flex items-center gap-2 p-4 text-sm text-pillado-green-800">
                  <CheckCircle2 className="h-4 w-4" /> Nada por cerrar.
                </p>
              )}
              {(d?.por_cerrar_lista ?? []).map((o) => (
                <Link key={o.id} href={rutaDetalleOT(o.id)}
                  className="flex min-h-[56px] items-center gap-3 px-4 py-2 hover:bg-gray-50">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-pillado-ink">{o.patente ?? 'Sin camión'} · {o.folio}</div>
                    <div className="text-sm text-gray-600">Terminado {hace(diasDesde(o.updated_at))}</div>
                  </div>
                  <ChipEstado tono={o.cierre_validacion_estado === 'por_validar' || o.estado === 'ejecutada_con_observaciones' ? 'ambar' : 'verde'}>
                    {o.cierre_validacion_estado === 'por_validar' ? 'Validar pendientes' : ESTADO_OT[o.estado] ?? o.estado}
                  </ChipEstado>
                </Link>
              ))}
            </div>
          </Seccion>

          <Seccion titulo="Los más atrasados">
            <div className="divide-y rounded-2xl border border-gray-200 bg-white shadow-sm">
              {(d?.atrasadas_lista ?? []).length === 0 && <p className="p-4 text-sm text-gray-600">Ninguno atrasado.</p>}
              {(d?.atrasadas_lista ?? []).map((o) => (
                <Link key={o.id} href={rutaDetalleOT(o.id)}
                  className="flex min-h-[56px] items-center gap-3 px-4 py-2 hover:bg-gray-50">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-pillado-ink">{o.patente ?? 'Sin camión'} · {o.folio}</div>
                    <div className="truncate text-sm text-gray-600">{o.mecanico ?? 'Sin mecánico asignado'} · {ESTADO_OT[o.estado] ?? o.estado}</div>
                  </div>
                  <ChipEstado tono={(o.dias ?? 0) > 14 ? 'rojo' : 'ambar'}>{o.dias} día{o.dias === 1 ? '' : 's'} tarde</ChipEstado>
                </Link>
              ))}
            </div>
          </Seccion>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <BotonGrande tono="blanco" href="/dashboard/ordenes-trabajo">Todas las OT</BotonGrande>
        <BotonGrande tono="blanco" href="/dashboard/mantenimiento/plan-semanal-taller">Plan de la semana</BotonGrande>
        <BotonGrande tono="blanco" href="/dashboard/mantenimiento/no-conformidades">Problemas y repuestos</BotonGrande>
        <BotonGrande tono="blanco" href="/m/taller">Ver como mecánico</BotonGrande>
      </div>

      {d?.calculado_at && (
        <p className="text-center text-xs text-gray-500">
          Actualizado {new Date(d.calculado_at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })} · se refresca solo cada minuto
        </p>
      )}
    </div>
  )
}
