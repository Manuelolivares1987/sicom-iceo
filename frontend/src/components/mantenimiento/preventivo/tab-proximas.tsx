'use client'

import { Fragment, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Search } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { pedirAntesDeVisita, planDeCompras } from '@/lib/compras-preventivas'
import { porUrgenciaYZona, type FiltroZona } from '@/lib/flota-zona'
import { DIAS_SIN_LECTURA, diasEntre, type DatosPreventivo, type Proyeccion, type SituacionEquipo } from '@/lib/proyeccion-preventiva'
import { DetalleProyeccion } from './detalle-visita'
import { FilaGrupo, SITUACION, enDias, fecha, n0, n1 } from './comun'

// Cuándo toca, qué se hace y si están los repuestos. Una fila por camión,
// separados por zona y partiendo por lo vencido y lo próximo a vencer; al abrirla, el detalle de las próximas visitas.

/** Todas las visitas proyectadas, también la primera de un camión que trabaja poco. */
const HORIZONTE_STOCK = 3650
const FILTROS = ['todos', 'vencida', 'proxima', 'al_dia', 'sin_base', 'parado'] as const
type Filtro = (typeof FILTROS)[number]
const COLUMNAS = 8
const lecturaVieja = (p: Proyeccion, hoy: string) =>
  p.equipo.horometro != null && !!p.equipo.ultima_lectura && diasEntre(p.equipo.ultima_lectura, hoy) > DIAS_SIN_LECTURA

export function TabProximas({ proyecciones, zona, datos, hoy, puedeEditar, onHorometro }: {
  proyecciones: Proyeccion[]; zona: FiltroZona; datos: DatosPreventivo; hoy: string; puedeEditar: boolean
  onHorometro: (activoId: string) => void
}) {
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const [texto, setTexto] = useState('')
  const [abierto, setAbierto] = useState<string | null>(null)

  // El stock se reparte en orden de fecha entre toda la flota, no por camión.
  const plan = useMemo(() => planDeCompras(proyecciones, [], hoy, HORIZONTE_STOCK), [proyecciones, hoy])
  const deZona = useMemo(() => proyecciones.filter((p) => zona === 'todas' || p.equipo.zona === zona), [proyecciones, zona])
  const filas = useMemo(() => {
    const q = texto.trim().toLowerCase()
    return deZona
      .filter((p) => filtro === 'todos' || p.situacion === filtro)
      .filter((p) => !q || [p.equipo.patente, p.equipo.codigo, p.equipo.faena, p.equipo.modelo, p.equipo.ot_abierta].some((v) => v?.toLowerCase().includes(q)))
      .map((p) => ({ p, falta: pedirAntesDeVisita(p, plan) }))
  }, [deZona, plan, filtro, texto])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {FILTROS.map((k) => (
          <button key={k} type="button" aria-pressed={filtro === k} onClick={() => setFiltro(k)}
            className={`rounded-full px-3 py-1 text-sm font-medium ${k === 'todos' ? 'bg-gray-100 text-gray-800' : SITUACION[k as SituacionEquipo].clase} ${filtro === k ? 'ring-2 ring-pillado-green-600' : ''}`}>
            {k === 'todos' ? 'Todos' : SITUACION[k].label}{' '}
            <span className="opacity-75">{k === 'todos' ? deZona.length : deZona.filter((p) => p.situacion === k).length}</span>
          </button>
        ))}
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" aria-hidden />
          <Input className="pl-8" aria-label="Buscar equipo" placeholder="Patente, faena, modelo…" value={texto} onChange={(e) => setTexto(e.target.value)} />
        </div>
      </div>

      <Card>
        {/* relative: sin él, el texto sr-only ensancha la página en el teléfono */}
        <CardContent className="relative overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-600">
              <tr>
                <th className="px-3 py-2">Equipo</th>
                <th className="px-3 py-2 text-right">Horómetro</th>
                <th className="px-3 py-2 text-right">h/día</th>
                <th className="px-3 py-2">Última mantención</th>
                <th className="px-3 py-2">Próxima</th>
                <th className="px-3 py-2">Qué se le hace</th>
                <th className="px-3 py-2">Repuestos</th>
                <th className="w-10"><span className="sr-only">Detalle</span></th>
              </tr>
            </thead>
            <tbody>
              {porUrgenciaYZona(filas, (f) => f.p.situacion, (f) => f.p.equipo.zona).map((g) => (<Fragment key={`${g.grupo}|${g.zona}`}>
              <FilaGrupo grupo={g.grupo} zona={g.zona} n={g.filas.length} columnas={COLUMNAS} />
              {g.filas.map(({ p, falta }) => {
                const id = p.equipo.activo_id
                const open = abierto === id
                const nombre = p.equipo.patente ?? p.equipo.codigo
                return (
                  <Fragment key={id}>
                    <tr className="cursor-pointer border-t align-top hover:bg-gray-50" onClick={() => setAbierto(open ? null : id)}>
                      <td className="min-w-[10rem] px-3 py-2">
                        <div className="font-semibold text-gray-900">{nombre}</div>
                        <div className="text-xs text-gray-500">{p.equipo.modelo}</div>
                        <div className="text-xs text-gray-500">{p.equipo.faena}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-900">
                        {p.equipo.horometro == null ? '—' : `${n0(p.equipo.horometro)} h`}
                        {lecturaVieja(p, hoy) && <div className="text-xs text-amber-700">al {fecha(p.equipo.ultima_lectura)}</div>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-900">{n1(p.equipo.horas_por_dia)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-gray-700">
                        {p.equipo.ultima_horas
                          ? <>{fecha(p.equipo.ultima_fecha)}<div className="text-xs text-gray-500">{n0(p.equipo.ultima_horas)} h{p.fechaEstimada && ' · fecha estimada'}</div></>
                          : <span className="text-xs text-gray-500">Sin registro</span>}
                      </td>
                      <td className="px-3 py-2"><Cuando p={p} hoy={hoy} />
                        {p.equipo.ot_abierta && <div className="whitespace-nowrap text-xs text-gray-500">{p.equipo.ot_abierta}</div>}</td>
                      <td className="px-3 py-2"><QueSeHace p={p} /></td>
                      <td className="px-3 py-2"><EstadoRepuestos p={p} falta={falta} hoy={hoy} /></td>
                      <td className="px-2 py-2">
                        <button type="button" aria-expanded={open} aria-label={`Detalle de ${nombre}`}
                          className="rounded p-1 text-gray-500 hover:bg-gray-100"
                          onClick={(e) => { e.stopPropagation(); setAbierto(open ? null : id) }}>
                          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={COLUMNAS} className="bg-gray-50 px-3 py-3 md:px-4">
                          {/* En el teléfono la tabla se desliza; el detalle queda a la vista. */}
                          <div className="sticky left-3 max-w-[calc(100vw-5.75rem)] md:static md:max-w-none">
                            <DetalleProyeccion p={p} puedeEditar={puedeEditar} onHorometro={() => onHorometro(id)}
                              registros={datos.registros.filter((r) => r.activo_id === id)} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
              </Fragment>))}
              {filas.length === 0 && <tr><td colSpan={COLUMNAS} className="p-8 text-center text-gray-500">Sin equipos para este filtro.</td></tr>}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  )
}

function Cuando({ p, hoy }: { p: Proyeccion; hoy: string }) {
  if (!p.vence) {
    return (
      <span className={`whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${SITUACION[p.situacion].clase}`}>
        {p.situacion === 'parado' ? 'Detenido' : 'Faltan datos'}
      </span>
    )
  }
  const vencida = p.situacion === 'vencida'
  const horas = p.horasFaltan == null ? null
    : p.horasFaltan < 0 ? `${n0(-p.horasFaltan)} h pasadas` : `faltan ${n0(p.horasFaltan)} h`
  return (
    <div className="whitespace-nowrap">
      <div className={`font-semibold ${vencida ? 'text-red-700' : p.situacion === 'proxima' ? 'text-amber-800' : 'text-gray-900'}`}>
        {vencida ? `Venció ${enDias(p.vence, hoy)}` : `${fecha(p.vence)} · ${enDias(p.vence, hoy)}`}
      </div>
      <div className="text-xs text-gray-500">
        {p.criterio === 'meses' ? `por tiempo (${p.equipo.meses_max ?? 12} meses)` : horas}
      </div>
    </div>
  )
}

function QueSeHace({ p }: { p: Proyeccion }) {
  const v = p.visitas[0]
  if (!v) return <span className="block max-w-sm text-xs text-gray-500">{p.avisos[p.avisos.length - 1]}</span>
  // En el resumen, primero lo que lleva repuestos; engrases e inspecciones al final.
  const nombres = [...v.operaciones].sort((a, b) => Number(b.repuestos.length > 0) - Number(a.repuestos.length > 0)).map((o) => o.op.operacion.replace(/, (sustituir|ajustar|lubricar).*$/, ''))
  return (
    <div className="min-w-[14rem] max-w-md">
      <div className="line-clamp-2 text-gray-900">{nombres.slice(0, 4).join(' · ')}</div>
      <div className="text-xs text-gray-500">
        {nombres.length} {nombres.length === 1 ? 'trabajo' : 'trabajos'}{p.avisos.length > 0 && <span className="text-amber-700"> · ver aviso</span>}
      </div>
    </div>
  )
}

function EstadoRepuestos({ p, falta, hoy }: { p: Proyeccion; falta: { faltan: number; pedirAntes: string | null }; hoy: string }) {
  const v = p.visitas[0]
  if (!v) return <span className="text-xs text-gray-500">—</span>
  const confirmar = v.operaciones.flatMap((o) => o.repuestos).filter((r) => r.estado === 'confirmar').length
  const tarde = falta.pedirAntes != null && falta.pedirAntes <= hoy
  return (
    <div className="whitespace-nowrap">
      {falta.faltan === 0
        ? <span className="font-medium text-green-700">No falta pedir nada</span>
        : (
          <span className={`font-medium ${tarde ? 'text-red-700' : 'text-gray-900'}`}>
            Faltan {falta.faltan} · {tarde ? 'pedir ya' : `pedir antes del ${fecha(falta.pedirAntes)}`}
          </span>
        )}
      {confirmar > 0 && <div className="text-xs text-amber-700">{confirmar} por confirmar</div>}
    </div>
  )
}
