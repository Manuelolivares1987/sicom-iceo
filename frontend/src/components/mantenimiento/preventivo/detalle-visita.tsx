'use client'

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Download, History, Pencil, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { useToast } from '@/hooks/use-toast'
import { anularOperacionHecha, cadencia, registrarOperacionHecha } from '@/lib/services/programa-servicio'
import type { OperacionPrev, OperacionVisita, Proyeccion, Registro, RepuestoVisita } from '@/lib/proyeccion-preventiva'
import { estadoRepuesto, fecha, hoyISO, n0, n1, notasRepuesto, textoUltimaVez } from './comun'
import { CodigosSoftland, useDescripcionesSoftland } from './descripcion-softland'
import { exportarPauta } from './excel-pauta'

const VISITAS_A_MOSTRAR = 5
/** «1.500,5» y «1500.5» son lo mismo: el punto solo separa miles si los agrupa de a tres. */
const leerNumero = (t: string) => {
  const s = t.trim()
  if (!s) return null
  return Number((/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) ? s.replace(/\./g, '') : s).replace(',', '.'))
}
const claseBoton = (activo: boolean) => (activo
  ? 'bg-gray-900 text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50')

/** Lo que se abre bajo un equipo: qué se le hace en cada visita y con qué. */
export function DetalleProyeccion({ p, registros, puedeEditar, onHorometro }: {
  p: Proyeccion; registros: Registro[]; puedeEditar: boolean; onHorometro: () => void
}) {
  const [i, setI] = useState(0)
  const [verHistorial, setVerHistorial] = useState(false)
  const [anotar, setAnotar] = useState<OperacionPrev | null>(null)
  const visita = p.visitas[i]
  // Se descarga lo que se está viendo: la visita elegida o el programa completo.
  const enPantalla = verHistorial ? undefined : visita
  const toast = useToast()
  const { leer: leerDescripciones } = useDescripcionesSoftland()
  const excel = useMutation({
    mutationFn: async () => exportarPauta(p, enPantalla, hoyISO(), await leerDescripciones()),
    onError: (e) => toast.error(`No se pudo crear el Excel: ${(e as Error).message}`),
  })

  return (
    <div className="space-y-3">
      {p.avisos.map((a) => (
        <p key={a} className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {a}
        </p>
      ))}

      <div className="flex flex-wrap items-center gap-2">
        {p.visitas.slice(0, VISITAS_A_MOSTRAR).map((v, k) => (
          <button key={v.n} type="button" aria-pressed={!verHistorial && i === k}
            onClick={() => { setI(k); setVerHistorial(false) }}
            className={`rounded-lg px-3 py-1.5 text-left text-xs ${claseBoton(!verHistorial && i === k)}`}>
            <span className="block font-semibold">{k === 0 ? 'Próxima' : `${k + 1}ª visita`} · {fecha(v.fecha)}</span>
            <span className="block opacity-80">{v.horas == null ? 'por calendario' : `a las ${n0(v.horas)} h`} · {v.operaciones.length} {v.operaciones.length === 1 ? 'trabajo' : 'trabajos'}</span>
          </button>
        ))}
        <button type="button" aria-pressed={verHistorial} onClick={() => setVerHistorial(true)}
          className={`flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium ${claseBoton(verHistorial)}`}>
          <History className="h-3.5 w-3.5" aria-hidden /> Qué se le ha hecho
        </button>
        <Button size="sm" variant="outline" className="sm:ml-auto" loading={excel.isPending} onClick={() => excel.mutate()}>
          <Download className="h-3.5 w-3.5" aria-hidden /> {enPantalla ? 'Descargar pauta en Excel' : 'Descargar programa en Excel'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onHorometro}>
          <Wrench className="h-3.5 w-3.5" aria-hidden /> {puedeEditar ? 'Registrar mantención / horómetro' : 'Horas y mantenciones'}
        </Button>
      </div>

      {verHistorial || !visita
        ? <Historial p={p} registros={registros} puedeEditar={puedeEditar} onAnotar={setAnotar} />
        : (
          <ul className="divide-y rounded-lg border bg-white">
            {visita.operaciones.map((o) => (
              <FilaOperacion key={o.op.id} o={o} primera={i === 0} puedeEditar={puedeEditar} onAnotar={() => setAnotar(o.op)} />
            ))}
          </ul>
        )}

      {anotar && <ModalAnotar p={p} op={anotar} onClose={() => setAnotar(null)} />}
    </div>
  )
}

function FilaOperacion({ o, primera, puedeEditar, onAnotar }: {
  o: OperacionVisita; primera: boolean; puedeEditar: boolean; onAnotar: () => void
}) {
  return (
    <li className="grid gap-2 px-3 py-2 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div>
        <p className="text-sm font-medium text-gray-900">{o.op.operacion}</p>
        {primera && (
          <p className={`text-xs ${o.ultima.fuente === 'sin_registro' ? 'text-amber-700' : 'text-gray-500'}`}>
            {textoUltimaVez(o.ultima)}
            {puedeEditar && o.ultima.fuente === 'sin_registro' && (
              <button type="button" onClick={onAnotar} className="ml-1 font-medium text-blue-700 hover:underline">Anotar</button>
            )}
          </p>
        )}
        {o.op.nota && <p className="text-xs text-gray-500">{o.op.nota}</p>}
      </div>
      <ul className="space-y-1">
        {o.repuestos.map((r) => <FilaRepuesto key={r.rep.id} r={r} />)}
        {o.repuestos.length === 0 && <li className="text-xs text-gray-500">Sin repuestos en la lista</li>}
      </ul>
    </li>
  )
}

function FilaRepuesto({ r }: { r: RepuestoVisita }) {
  const { rep } = r
  const etiqueta = estadoRepuesto(r)
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 text-xs">
      <span className="text-gray-900">{n1(rep.cantidad)} {rep.unidad} · {rep.descripcion}</span>
      {rep.n_parte && <span className="font-mono text-gray-500">{rep.n_parte}</span>}
      {etiqueta && <span className={`rounded px-1.5 font-medium ${etiqueta.clase}`}>{etiqueta.texto}</span>}
      {notasRepuesto(r).map((t) => <span key={t} className="text-gray-500">{t}</span>)}
      <CodigosSoftland rep={rep} className="basis-full" />
    </li>
  )
}

function Historial({ p, registros, puedeEditar, onAnotar }: {
  p: Proyeccion; registros: Registro[]; puedeEditar: boolean; onAnotar: (op: OperacionPrev) => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const anular = useMutation({
    mutationFn: anularOperacionHecha,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['equipo-horas'] }); toast.success('Registro anulado') },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <ul className="divide-y rounded-lg border bg-white">
      {p.operaciones.map(({ op, ultima }) => {
        const reg = ultima.fuente === 'registro'
          ? registros.find((r) => r.operacion_id === op.id && r.fecha === ultima.fecha) : undefined
        const toca = p.visitas.find((v) => v.operaciones.some((o) => o.op.id === op.id))
        return (
          <li key={op.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs">
            <div className="min-w-[14rem] flex-1">
              <p className="text-sm text-gray-900">{op.operacion} <span className="text-xs text-gray-500">· cada {cadencia(op)}</span></p>
              <p className={ultima.fuente === 'sin_registro' ? 'text-amber-700' : 'text-gray-500'}>
                {textoUltimaVez(ultima)}{reg?.quien && ` · ${reg.quien}`}{reg?.nota && ` · ${reg.nota}`}
              </p>
            </div>
            <span className="text-gray-700">{toca ? `Toca ${fecha(toca.fecha)}` : p.visitas.length ? 'No toca en 12 meses' : ''}</span>
            {puedeEditar && (reg ? (
              <Button size="sm" variant="ghost" loading={anular.isPending && anular.variables === reg.id}
                      onClick={() => anular.mutate(reg.id)}>Anular registro</Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => onAnotar(op)}><Pencil className="h-3 w-3" aria-hidden /> Anotar cuándo se hizo</Button>
            ))}
          </li>
        )
      })}
    </ul>
  )
}

function ModalAnotar({ p, op, onClose }: { p: Proyeccion; op: OperacionPrev; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [dia, setDia] = useState(p.fechaEstimada ? '' : p.equipo.ultima_fecha ?? '')
  const [horas, setHoras] = useState('')
  const [nota, setNota] = useState('')
  const h = leerNumero(horas)
  const valido = !!dia && dia <= hoyISO() && (h == null || (Number.isFinite(h) && h >= 0))

  const guardar = useMutation({
    mutationFn: () => registrarOperacionHecha({
      activoId: p.equipo.activo_id, operacionId: op.id, fecha: dia, horas: h, nota: nota.trim() || null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['equipo-horas'] })
      toast.success('Anotado: la proyección ya lo considera'); onClose()
    },
    onError: (e) => toast.error((e as Error).message),
  })

  return (
    <Modal open onClose={onClose} title={`¿Cuándo se hizo? · ${p.equipo.patente ?? p.equipo.codigo}`} description={op.operacion}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valido) guardar.mutate() }}>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-medium text-gray-600">Fecha
            <Input type="date" required max={hoyISO()} value={dia} onChange={(e) => setDia(e.target.value)} className="mt-1" />
          </label>
          <label className="text-xs font-medium text-gray-600">Horómetro (opcional)
            <Input inputMode="decimal" value={horas} onChange={(e) => setHoras(e.target.value)} placeholder="Se estima por la fecha" className="mt-1" />
          </label>
        </div>
        <label className="block text-xs font-medium text-gray-600">Nota (opcional)
          <Input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej: lo hizo el concesionario" className="mt-1" />
        </label>
        <p className="text-xs text-gray-500">Solo anota este trabajo. No cambia la fecha de la última mantención completa.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" disabled={!valido} loading={guardar.isPending}>Guardar</Button>
        </div>
      </form>
    </Modal>
  )
}
