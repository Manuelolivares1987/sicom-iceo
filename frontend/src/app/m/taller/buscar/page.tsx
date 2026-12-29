'use client'

// Buscar un camión por patente: todas sus OT y OS, también las antiguas.
// Solo consulta: lo que se puede trabajar se abre en su pantalla de siempre.

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, ChevronRight, Search, X } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { ChipEstado, EncabezadoPillado, Seccion } from '@/components/operaciones/ui'
import { useNetworkStatus } from '@/hooks/use-taller-mecanico'
import { ESTADO_OS_LABEL } from '@/lib/services/taller-os'
import { getEquiposConPatente, getHistorialPatente } from '@/lib/services/taller-buscador'
import {
  agruparOTs, buscarEquipos, equipoExacto, quienesOT, sePuedeTrabajar, tituloOT,
  ESTADO_OT, TIPO_OT, TONO_OS, type GrupoOT, type OSDePatente, type OTConOS,
} from '@/lib/taller-buscador'

const MAX_SUGERENCIAS = 8
const GRUPOS: { key: GrupoOT; titulo: string }[] = [
  { key: 'abiertas', titulo: 'Abiertas' },
  { key: 'terminadas', titulo: 'Terminadas' },
  { key: 'anuladas', titulo: 'Anuladas o no hechas' },
]

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** '2026-12-14' o fecha con hora → '14-12-2026'. */
function fecha(f: string | null): string | null {
  if (!f) return null
  const dia = f.length > 10 ? new Date(f).toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' }) : f
  return dia.split('-').reverse().join('-')
}

const fechaHora = (f: string) =>
  new Date(f).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' })

function Dato({ nombre, children }: { nombre: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm font-semibold text-gray-600">{nombre}</dt>
      <dd className="whitespace-pre-line break-words text-base text-pillado-ink">{children}</dd>
    </div>
  )
}

function FilaOS({ os, volver }: { os: OSDePatente; volver: string }) {
  const [abierta, setAbierta] = useState(false)
  const terminada = os.estado === 'finalizada' || os.estado === 'anulada'
  const quienes = os.quienes ?? os.responsable
  const cabecera = (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-sm font-bold text-blue-900">{os.folio}</span>
          <ChipEstado tono={TONO_OS[os.estado] ?? 'gris'}>{ESTADO_OS_LABEL[os.estado] ?? os.estado}</ChipEstado>
        </span>
        <span className="mt-0.5 block text-base text-pillado-ink">{os.titulo}</span>
        {quienes && <span className="block text-sm text-gray-700">{quienes}</span>}
      </span>
      {terminada
        ? <ChevronDown className={`h-5 w-5 shrink-0 text-blue-800 transition-transform ${abierta ? '' : '-rotate-90'}`} />
        : <ChevronRight className="h-5 w-5 shrink-0 text-blue-800" />}
    </>
  )
  const clase = 'flex min-h-[56px] w-full items-center gap-2 px-3 py-2 text-left active:bg-blue-100'
  return (
    <li className="rounded-xl border border-blue-200 bg-blue-50">
      {terminada ? (
        // La pantalla de la OS tiene botones para trabajar: la terminada solo se mira.
        <button type="button" onClick={() => setAbierta((v) => !v)} aria-expanded={abierta} className={clase}>{cabecera}</button>
      ) : (
        <Link href={`/m/taller/os/${os.id}${volver}`} className={clase}>{cabecera}</Link>
      )}
      {terminada && abierta && (
        <dl className="space-y-2 border-t border-blue-200 px-3 py-3">
          {os.descripcion && <Dato nombre="Detalle">{os.descripcion}</Dato>}
          <Dato nombre="Creada">{fecha(os.created_at)}</Dato>
          {os.cerrada_at && <Dato nombre="Terminada">{fecha(os.cerrada_at)}</Dato>}
          <Dato nombre="Horas">{os.horas_reales} h trabajadas{os.horas_estimadas != null ? ` de ${os.horas_estimadas} h asignadas` : ''}</Dato>
          {os.ncs > 0 && <Dato nombre="Problemas que cubre">{os.ncs}</Dato>}
          {os.es_externo && <Dato nombre="Trabajo externo">{os.proveedor_externo ?? 'Sin proveedor anotado'}</Dato>}
        </dl>
      )}
    </li>
  )
}

function TarjetaOT({ ot, volver }: { ot: OTConOS; volver: string }) {
  const [abierta, setAbierta] = useState(false)
  const estado = ESTADO_OT[ot.estado] ?? { texto: ot.estado, tono: 'gris' as const }
  const titulo = tituloOT(ot)
  const quienes = quienesOT(ot)
  return (
    <li className="rounded-2xl border-2 border-gray-200 bg-white">
      <button type="button" onClick={() => setAbierta((v) => !v)} aria-expanded={abierta}
              className="flex min-h-[56px] w-full items-center gap-2 rounded-2xl px-3 py-3 text-left active:bg-gray-50">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-base font-bold text-pillado-ink">{ot.folio}</span>
            <ChipEstado tono={estado.tono}>{estado.texto}</ChipEstado>
            {ot.archivado_at && <ChipEstado tono="gris">Archivada</ChipEstado>}
          </span>
          <span className="mt-0.5 block text-sm text-gray-700">
            {TIPO_OT[ot.tipo] ?? ot.tipo} · {fecha(ot.fecha_programada) ?? `creada el ${fecha(ot.created_at)}`}
          </span>
          {titulo && <span className="mt-0.5 line-clamp-2 text-base text-pillado-ink">{titulo}</span>}
          {quienes && <span className="block text-sm text-gray-700">{quienes}</span>}
        </span>
        <ChevronDown className={`h-5 w-5 shrink-0 text-gray-500 transition-transform ${abierta ? '' : '-rotate-90'}`} />
      </button>

      {abierta && (
        <div className="space-y-3 border-t border-gray-200 px-3 py-3">
          <dl className="space-y-2">
            <Dato nombre="Creada">{fecha(ot.created_at)}</Dato>
            {ot.fecha_termino && <Dato nombre="Terminada">{fecha(ot.fecha_termino)}</Dato>}
            {ot.observaciones?.trim() && <Dato nombre="Observaciones">{ot.observaciones.trim()}</Dato>}
            {ot.trabajo_realizado?.trim() && <Dato nombre="Trabajo realizado">{ot.trabajo_realizado.trim()}</Dato>}
          </dl>
          {sePuedeTrabajar(ot) && (
            <Link href={`/m/taller/ot/${ot.id}${volver}`}
                  className="flex min-h-[56px] items-center justify-center rounded-2xl bg-pillado-green-solid px-5 text-[17px] font-semibold text-white">
              Abrir este trabajo
            </Link>
          )}
        </div>
      )}

      {ot.os.length > 0 && (
        <div className="px-3 pb-3">
          <p className="pb-1.5 text-sm font-semibold text-gray-700">
            {plural(ot.os.length, 'orden de servicio', 'órdenes de servicio')}
          </p>
          <ul className="space-y-2">{ot.os.map((o) => <FilaOS key={o.id} os={o} volver={volver} />)}</ul>
        </div>
      )}
    </li>
  )
}

export default function BuscarPatentePage() {
  const online = useNetworkStatus()
  const [texto, setTexto] = useState('')

  // La patente va en la dirección: al volver desde una OT sigue el mismo camión.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('p')
    if (p) setTexto(p)
  }, [])

  const equipos = useQuery({
    queryKey: ['taller-patentes'],
    queryFn: getEquiposConPatente,
    networkMode: 'always',
    staleTime: 30 * 60_000,
    retry: false,
  })
  const lista = useMemo(() => equipos.data ?? [], [equipos.data])
  const elegido = useMemo(() => equipoExacto(lista, texto), [lista, texto])
  const sugeridos = useMemo(() => (elegido ? [] : buscarEquipos(lista, texto)), [lista, texto, elegido])

  useEffect(() => {
    if (elegido) window.history.replaceState(window.history.state, '', `?p=${encodeURIComponent(elegido.patente)}`)
  }, [elegido])

  const historial = useQuery({
    queryKey: ['taller-historial-patente', elegido?.id],
    queryFn: () => getHistorialPatente(elegido!),
    enabled: !!elegido,
    networkMode: 'always',
    staleTime: 30_000,
    retry: false,
  })
  // Lo guardado se cambia por lo actual apenas vuelve la señal.
  const guardado = historial.data?.guardado ?? false
  const { refetch: consultarDeNuevo } = historial
  useEffect(() => {
    if (online && guardado) void consultarDeNuevo()
  }, [online, guardado, consultarDeNuevo])

  const grupos = useMemo(
    () => (historial.data ? agruparOTs(historial.data.ots, historial.data.os) : null), [historial.data])

  function limpiar() {
    setTexto('')
    window.history.replaceState(window.history.state, '', window.location.pathname)
  }

  return (
    <div className="space-y-4 p-3">
      <EncabezadoPillado
        titulo="Buscar camión"
        subtitulo={<span className="text-base">Todas sus OT y OS</span>}
        derecha={
          <Link href="/m/taller" aria-label="Volver a tu trabajo de hoy"
                className="flex h-12 w-12 items-center justify-center rounded-xl text-gray-600 active:bg-gray-100">
            <ArrowLeft className="h-6 w-6" />
          </Link>
        }
      />

      <form role="search" onSubmit={(e) => { e.preventDefault(); if (sugeridos.length === 1) setTexto(sugeridos[0].patente) }}>
        <label htmlFor="patente" className="block pb-1 text-base font-semibold text-pillado-ink">Patente</label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-6 w-6 -translate-y-1/2 text-gray-500" />
          <input id="patente" value={texto} onChange={(e) => setTexto(e.target.value.toUpperCase())}
                 placeholder="ABCD-12" autoComplete="off" autoCapitalize="characters" autoCorrect="off"
                 spellCheck={false} enterKeyHint="search" maxLength={12}
                 className="min-h-[60px] w-full rounded-2xl border-2 border-gray-400 bg-white pl-14 pr-14 text-2xl font-bold uppercase tracking-wide text-pillado-ink placeholder:font-normal placeholder:text-gray-500 focus:border-pillado-green-600 focus:outline-none focus:ring-2 focus:ring-pillado-green-600" />
          {texto && (
            <button type="button" onClick={limpiar} aria-label="Borrar patente"
                    className="absolute right-1.5 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-xl text-gray-600 active:bg-gray-100">
              <X className="h-6 w-6" />
            </button>
          )}
        </div>
      </form>

      {equipos.isLoading && <div className="flex justify-center py-6"><Spinner /></div>}
      {equipos.isError && (
        <div role="alert" className="space-y-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-base text-amber-900">
          <p>No se pudo cargar la lista de patentes. {online ? '' : 'Ábrelo una vez con señal y después funciona sin señal.'}</p>
          <button type="button" onClick={() => equipos.refetch()} className="min-h-[48px] font-semibold underline">Probar de nuevo</button>
        </div>
      )}

      {sugeridos.length > 0 && (
        <ul aria-label="Camiones que calzan" className="space-y-2">
          {sugeridos.slice(0, MAX_SUGERENCIAS).map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => setTexto(e.patente)}
                      className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border-2 border-gray-200 bg-white px-4 py-2 text-left active:bg-gray-50">
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-bold text-pillado-ink">{e.patente}</span>
                  {e.nombre && <span className="block truncate text-sm text-gray-700">{e.nombre}</span>}
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-gray-500" />
              </button>
            </li>
          ))}
          {sugeridos.length > MAX_SUGERENCIAS && (
            <li className="text-center text-base text-gray-700">Hay {sugeridos.length - MAX_SUGERENCIAS} más: sigue escribiendo la patente.</li>
          )}
        </ul>
      )}
      {equipos.isSuccess && !elegido && sugeridos.length === 0 && texto.trim().length >= 2 && (
        <p role="status" className="rounded-2xl border-2 border-dashed border-gray-300 bg-white px-4 py-6 text-center text-lg text-pillado-ink">
          No hay ningún camión con la patente «{texto.trim()}».
        </p>
      )}

      {elegido && historial.isLoading && <div className="flex justify-center py-6"><Spinner /></div>}
      {elegido && historial.isError && (
        <div role="alert" className="space-y-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-base text-amber-900">
          <p>{online ? 'No se pudieron cargar las órdenes de este camión.' : 'Sin señal, y este camión no se ha consultado antes en este teléfono.'}</p>
          <button type="button" onClick={() => historial.refetch()} className="min-h-[48px] font-semibold underline">Probar de nuevo</button>
        </div>
      )}

      {elegido && historial.data && grupos && (
        <div className="space-y-4">
          <div role="status" className="rounded-2xl border-2 border-gray-200 bg-white px-4 py-3">
            <p className="text-xl font-bold text-pillado-ink">{elegido.patente}</p>
            {elegido.nombre && <p className="text-base text-gray-700">{elegido.nombre}</p>}
            <p className="mt-1 text-base font-semibold text-pillado-ink">
              {historial.data.ots.length} OT · {historial.data.os.length} OS
            </p>
            <p className="text-sm text-gray-700">Consultado el {fechaHora(historial.data.consultado_at)}</p>
            {(guardado || !online) && (
              <div className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-base text-amber-900">
                <p>{online ? 'No se pudo actualizar' : 'Sin señal'}: esto es lo guardado en el teléfono. Puede faltar algo nuevo.</p>
                {online && (
                  <button type="button" onClick={() => consultarDeNuevo()} disabled={historial.isFetching}
                          className="min-h-[48px] font-semibold underline disabled:opacity-60">
                    {historial.isFetching ? 'Actualizando…' : 'Probar de nuevo'}
                  </button>
                )}
              </div>
            )}
          </div>
          {historial.data.ots.length === 0 && (
            <p className="rounded-2xl border-2 border-dashed border-gray-300 bg-white px-4 py-6 text-center text-lg text-pillado-ink">
              Este camión no tiene órdenes registradas.
            </p>
          )}
          {GRUPOS.filter((g) => grupos[g.key].length > 0).map((g) => (
            <Seccion key={g.key} titulo={`${g.titulo} (${grupos[g.key].length})`}>
              <ul className="space-y-3">{grupos[g.key].map((ot) => <TarjetaOT key={ot.id} ot={ot} volver={`?p=${encodeURIComponent(elegido.patente)}`} />)}</ul>
            </Seccion>
          ))}
        </div>
      )}
    </div>
  )
}
