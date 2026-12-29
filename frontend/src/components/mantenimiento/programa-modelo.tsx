'use client'

import { Fragment, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Modal } from '@/components/ui/modal'
import { useToast } from '@/hooks/use-toast'
import {
  cadencia, fijarIntervalo, getModelos, getOperaciones, getProgramas, getRepuestos, guardarOperacion,
  guardarRepuestos, parsearRepuestosPegados, puedeEditarPrograma, quitarOperacion, tocaEnServicio,
  type AccionOperacion, type Operacion, type ProgramaModelo, type Repuesto, type RepuestoInput,
} from '@/lib/services/programa-servicio'
import { CodigosSoftland } from '@/components/mantenimiento/preventivo/descripcion-softland'
import { useConfirm } from '@/contexts/confirm-context'

// ============================================================================
// Programa por modelo (MIG647, MIG779)
// ----------------------------------------------------------------------------
// Las operaciones del fabricante con su «cada N servicios» y/o «cada N meses»,
// y los repuestos de cada una (se pegan desde Excel). De acá salen «Próximas
// mantenciones» y «Compras».
// ============================================================================

const NUM = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 })
const n1 = (v: number | null | undefined) => (v == null ? '—' : NUM.format(v))

const ACCION: Record<AccionOperacion, string> = {
  sustituir: 'Sustituir', lubricar: 'Lubricar', ajustar: 'Ajustar', inspeccionar: 'Inspeccionar', otro: 'Otro',
}

export function ProgramaPorModelo() {
  const opciones = { staleTime: 5 * 60_000 }
  const ops = useQuery({ queryKey: ['programa-operaciones'], queryFn: getOperaciones, ...opciones })
  const reps = useQuery({ queryKey: ['programa-repuestos'], queryFn: getRepuestos, ...opciones })
  const programas = useQuery({ queryKey: ['programas-servicio'], queryFn: getProgramas, ...opciones })
  const editor = useQuery({ queryKey: ['programa-puede-editar'], queryFn: puedeEditarPrograma, staleTime: 30 * 60_000 })
  const error = ops.error || reps.error || programas.error
  if (error) return <Card><CardContent className="p-4 text-sm text-red-600">{(error as Error).message}</CardContent></Card>
  if (!ops.data || !reps.data || !programas.data) return <div className="py-16 text-center"><Spinner /></div>
  return <TabPrograma ops={ops.data} reps={reps.data} programas={programas.data} puedeEditar={!!editor.data} />
}

function TabPrograma({ ops, reps, programas, puedeEditar }: {
  ops: Operacion[]; reps: Repuesto[]; programas: ProgramaModelo[]; puedeEditar: boolean
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const confirmar = useConfirm()
  const modelos = useQuery({ queryKey: ['modelos-todos'], queryFn: getModelos, staleTime: 30 * 60_000 })
  const [modeloId, setModeloId] = useState<string>(programas[0]?.modelo_id ?? '')
  const [editOp, setEditOp] = useState<Operacion | 'nueva' | null>(null)
  const [editRep, setEditRep] = useState<Operacion | null>(null)

  const prog = programas.find((p) => p.modelo_id === modeloId)
  const opsModelo = ops.filter((o) => o.modelo_id === modeloId)
  const repsModelo = reps.filter((r) => r.modelo_id === modeloId)
  const columnas = Array.from({ length: 12 }, (_, i) => i + 1)
  const intervalo = prog?.intervalo_horas ?? 300

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['programa-operaciones'] })
    qc.invalidateQueries({ queryKey: ['programa-repuestos'] })
    qc.invalidateQueries({ queryKey: ['programas-servicio'] })
    qc.invalidateQueries({ queryKey: ['equipo-horas'] }) // la proyección usa el intervalo y el tope
  }

  const conPrograma = new Set(programas.map((p) => p.modelo_id))
  const nombreModelo = (id: string) => {
    const p = programas.find((x) => x.modelo_id === id)
    if (p?.modelo) return `${p.modelo.marca?.nombre ?? ''} ${p.modelo.nombre}`.trim()
    const m = modelos.data?.find((x) => x.id === id)
    return m ? `${m.marca ?? ''} ${m.nombre}`.trim() : id
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={modeloId} onChange={(e) => setModeloId(e.target.value)}
                className="rounded border px-2 py-1.5 text-sm">
          <optgroup label="Con programa">
            {programas.map((p) => <option key={p.modelo_id} value={p.modelo_id}>{nombreModelo(p.modelo_id)}</option>)}
          </optgroup>
          {puedeEditar && (
            <optgroup label="Sin programa (agregar)">
              {(modelos.data ?? []).filter((m) => !conPrograma.has(m.id)).map((m) => (
                <option key={m.id} value={m.id}>{`${m.marca ?? ''} ${m.nombre}`.trim()}</option>
              ))}
            </optgroup>
          )}
        </select>
        <span className="text-sm text-gray-600">
          Servicio cada <b>{n1(intervalo)} h</b> o <b>{prog?.meses_max ?? 12} meses</b>, lo primero que se cumpla{prog?.fuente && <span className="text-xs text-gray-500"> · {prog.fuente}</span>}
        </span>
        {puedeEditar && modeloId && (
          <>
            <Button size="sm" variant="ghost" onClick={async () => {
              const v = window.prompt('Intervalo entre servicios (horas)', String(intervalo))
              const h = v ? Number(v.replace(',', '.')) : NaN
              if (!Number.isFinite(h) || h <= 0) return
              const t = window.prompt('Tope entre servicios aunque trabaje poco (meses)', String(prog?.meses_max ?? 12))
              const meses = t ? Number(t) : NaN
              if (!Number.isInteger(meses) || meses < 1 || meses > 60) return
              try { await fijarIntervalo(modeloId, h, meses); refrescar(); toast.success('Intervalo guardado') }
              catch (e) { toast.error((e as Error).message) }
            }}>
              <Pencil className="mr-1 h-3.5 w-3.5" /> Intervalo
            </Button>
            <Button size="sm" className="ml-auto" onClick={() => setEditOp('nueva')}>
              <Plus className="mr-1 h-4 w-4" /> Operación
            </Button>
          </>
        )}
      </div>

      <Card>
        <CardContent className="p-0">
          {opsModelo.length === 0 ? (
            <p className="py-10 text-center text-sm text-gray-500">Este modelo no tiene operaciones cargadas.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs text-gray-500">
                  <tr>
                    <th className="px-3 py-2 text-left uppercase">Operación</th>
                    <th className="px-2 py-2 text-center uppercase">Cada</th>
                    {columnas.map((n) => (
                      <th key={n} className="w-10 px-1 py-2 text-center font-normal">
                        <div className="font-semibold text-gray-700">{n}</div>
                        <div className="text-[9px]">{NUM.format(n * intervalo)}</div>
                      </th>
                    ))}
                    <th className="px-3 py-2 text-left uppercase">Repuestos</th>
                    {puedeEditar && <th className="w-16" />}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {opsModelo.map((o) => {
                    const rs = repsModelo.filter((r) => r.operacion_id === o.id)
                    return (
                      <tr key={o.id} className="hover:bg-gray-50">
                        <td className="px-3 py-1.5">
                          <div>{o.operacion}</div>
                          {o.nota && <div className="text-[11px] text-gray-500">{o.nota}</div>}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-center text-xs">{cadencia(o)}</td>
                        {columnas.map((n) => (
                          <td key={n} className="px-1 py-1.5 text-center">
                            {tocaEnServicio(o, n) && <span className="inline-block h-2.5 w-2.5 rounded-full bg-pillado-green-500" />}
                          </td>
                        ))}
                        <td className="px-3 py-1.5">
                          <button type="button" onClick={() => setEditRep(o)}
                            className={`text-xs font-medium hover:underline ${rs.length ? 'text-blue-600'
                              : o.accion === 'sustituir' ? 'text-amber-700' : 'text-gray-500'}`}>
                            {rs.length ? `${rs.length} repuesto${rs.length > 1 ? 's' : ''}`
                              : puedeEditar ? 'Cargar' : 'sin lista'}
                          </button>
                        </td>
                        {puedeEditar && (
                          <td className="px-2 py-1.5 text-right">
                            <button type="button" title="Editar" onClick={() => setEditOp(o)}
                                    className="p-1 text-gray-500 hover:text-gray-700"><Pencil className="h-3.5 w-3.5" /></button>
                            <button type="button" title="Quitar" className="p-1 text-gray-500 hover:text-red-600"
                              onClick={async () => {
                                if (!(await confirmar({ titulo: `¿Quitar «${o.operacion}» del programa?`, confirmar: 'Quitar', peligro: true }))) return
                                try { await quitarOperacion(o.id); refrescar() } catch (e) { toast.error((e as Error).message) }
                              }}><Trash2 className="h-3.5 w-3.5" /></button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {editOp && (
        <ModalOperacion op={editOp === 'nueva' ? null : editOp} modeloId={modeloId}
                        onClose={() => setEditOp(null)} onListo={() => { setEditOp(null); refrescar() }} />
      )}
      {editRep && (
        <ModalRepuestos op={editRep} actuales={repsModelo.filter((r) => r.operacion_id === editRep.id)}
                        puedeEditar={puedeEditar}
                        onClose={() => setEditRep(null)} onListo={() => { setEditRep(null); refrescar() }} />
      )}
    </div>
  )
}

function ModalOperacion({ op, modeloId, onClose, onListo }: {
  op: Operacion | null; modeloId: string; onClose: () => void; onListo: () => void
}) {
  const toast = useToast()
  const [texto, setTexto] = useState(op?.operacion ?? '')
  const [accion, setAccion] = useState<AccionOperacion>(op?.accion ?? 'sustituir')
  const [cada, setCada] = useState(op ? String(op.cada_servicios ?? '') : '1')
  const [meses, setMeses] = useState(String(op?.cada_meses ?? ''))
  const [nota, setNota] = useState(op?.nota ?? '')
  const [busy, setBusy] = useState(false)
  const n = cada.trim() ? Number(cada) : null
  const m = meses.trim() ? Number(meses) : null
  const enRango = (v: number | null, max: number) => v == null || (Number.isInteger(v) && v >= 1 && v <= max)
  const valido = texto.trim().length >= 3 && (n != null || m != null) && enRango(n, 100) && enRango(m, 120)

  const guardar = async () => {
    setBusy(true)
    try {
      await guardarOperacion({ id: op?.id ?? null, modeloId, operacion: texto.trim(), accion,
        cada: n, meses: m, nota: nota.trim() || null, orden: op?.orden ?? null })
      toast.success('Operación guardada'); onListo()
    } catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={op ? 'Editar operación' : 'Nueva operación'}>
      <div className="space-y-3">
        <label className="block text-xs font-medium text-gray-600">Operación
          <input value={texto} onChange={(e) => setTexto(e.target.value)}
                 className="mt-1 w-full rounded border px-2 py-1.5 text-sm" placeholder="Ej: Filtro de combustible, sustituir" />
        </label>
        <div className="grid grid-cols-3 gap-3">
          <label className="text-xs font-medium text-gray-600">Acción
            <select value={accion} onChange={(e) => setAccion(e.target.value as AccionOperacion)}
                    className="mt-1 w-full rounded border px-2 py-1.5 text-sm">
              {Object.entries(ACCION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-gray-600">Cada cuántos servicios
            <input inputMode="numeric" value={cada} onChange={(e) => setCada(e.target.value)}
                   className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
          </label>
          <label className="text-xs font-medium text-gray-600">O cada cuántos meses
            <input inputMode="numeric" value={meses} onChange={(e) => setMeses(e.target.value)} placeholder="sin tope"
                   className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
          </label>
        </div>
        {n != null && enRango(n, 100) && (
          <p className="text-[11px] text-gray-500">
            Toca {n === 1 ? 'en todos los servicios' : `${n} servicios después de la última vez que se hizo`}.
          </p>
        )}
        <label className="block text-xs font-medium text-gray-600">Nota (opcional)
          <input value={nota} onChange={(e) => setNota(e.target.value)}
                 className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button disabled={!valido || busy} loading={busy} onClick={guardar}>Guardar</Button>
        </div>
      </div>
    </Modal>
  )
}

function ModalRepuestos({ op, actuales, puedeEditar, onClose, onListo }: {
  op: Operacion; actuales: Repuesto[]; puedeEditar: boolean; onClose: () => void; onListo: () => void
}) {
  const toast = useToast()
  const [filas, setFilas] = useState<RepuestoInput[]>(actuales.map((r) => ({
    n_parte: r.n_parte, descripcion: r.descripcion, cantidad: Number(r.cantidad), unidad: r.unidad,
    producto_id: r.producto_id, cod_softland: r.cod_softland, cods_equivalentes: r.cods_equivalentes,
    condicion: r.condicion, solo_patentes: r.solo_patentes, confirmar_aplica: r.confirmar_aplica,
    confirmar_parte: r.confirmar_parte, segun_indicador: r.segun_indicador, dias_entrega: r.dias_entrega,
    contenido_envase: Number(r.contenido_envase), nota: r.nota,
  })))
  const [pegado, setPegado] = useState('')
  const [busy, setBusy] = useState(false)

  const set = (i: number, campo: keyof RepuestoInput, v: string) => setFilas((fs) => fs.map((f, j) => j !== i ? f
    : { ...f, [campo]: ['cantidad', 'dias_entrega', 'contenido_envase'].includes(campo) ? Number(v.replace(',', '.')) : v,
        // Cambiar el N° de parte suelta el producto: se vuelve a buscar al guardar.
        ...(campo === 'n_parte' || campo === 'cod_softland' ? { producto_id: null } : {}),
        // Escribir el N° de parte es confirmarlo.
        ...(campo === 'n_parte' && v.trim() ? { confirmar_parte: false } : {}) }))

  const agregarPegado = () => {
    const nuevas = parsearRepuestosPegados(pegado)
    if (!nuevas.length) { toast.error('No se reconoció ninguna fila: N° parte | Descripción | Cantidad | Unidad'); return }
    setFilas((fs) => [...fs, ...nuevas]); setPegado('')
  }

  const validas = filas.every((f) => f.descripcion.trim().length >= 2 && Number.isFinite(f.cantidad) && f.cantidad > 0
    && (f.contenido_envase ?? 1) > 0 && Number.isInteger(f.dias_entrega ?? 15) && (f.dias_entrega ?? 15) >= 0)

  const guardar = async () => {
    setBusy(true)
    try {
      const n = await guardarRepuestos(op.id, filas.map((f) => ({
        ...f, n_parte: f.n_parte?.trim() || null, descripcion: f.descripcion.trim(), unidad: f.unidad?.trim() || 'un' })))
      toast.success(`${n} repuestos guardados`); onListo()
    } catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={op.operacion} className="sm:max-w-5xl">
      <div className="space-y-3">
        <p className="text-xs text-gray-500">
          Cada {cadencia(op)}. Cantidades por servicio y por equipo. El código Softland enlaza el stock, la última
          compra y cuándo se le cambió a cada camión. «Envase»: litros o kilos que trae cada unidad de compra (balde de 19 L = 19).
        </p>
        <table className="w-full text-sm">
          <thead className="text-left text-[11px] uppercase text-gray-500">
            <tr><th className="pb-1">N° parte</th><th className="pb-1">Cód. Softland</th><th className="pb-1">Descripción</th>
              <th className="w-20 pb-1">Cant.</th><th className="w-16 pb-1">Unidad</th><th className="w-16 pb-1">Envase</th>
              <th className="w-16 pb-1">Días entrega</th><th className="pb-1">Bodega</th><th /></tr>
          </thead>
          <tbody>
            {filas.map((f, i) => {
              const act = actuales.find((a) => a.producto_id && a.producto_id === f.producto_id)
              return (
                <Fragment key={i}>
                <tr>
                  <td className="py-0.5 pr-1"><input disabled={!puedeEditar} value={f.n_parte ?? ''} onChange={(e) => set(i, 'n_parte', e.target.value)}
                    className="w-full rounded border px-1.5 py-1 font-mono text-xs" /></td>
                  <td className="py-0.5 pr-1"><input disabled={!puedeEditar} value={f.cod_softland ?? ''} onChange={(e) => set(i, 'cod_softland', e.target.value)}
                    className="w-full rounded border px-1.5 py-1 font-mono text-xs" /></td>
                  <td className="py-0.5 pr-1"><input disabled={!puedeEditar} value={f.descripcion} onChange={(e) => set(i, 'descripcion', e.target.value)}
                    className="w-full rounded border px-1.5 py-1 text-xs" /></td>
                  <td className="py-0.5 pr-1"><input disabled={!puedeEditar} inputMode="decimal" value={Number.isFinite(f.cantidad) ? String(f.cantidad) : ''}
                    onChange={(e) => set(i, 'cantidad', e.target.value)} className="w-full rounded border px-1.5 py-1 text-right text-xs" /></td>
                  <td className="py-0.5 pr-1"><input disabled={!puedeEditar} value={f.unidad} onChange={(e) => set(i, 'unidad', e.target.value)}
                    className="w-full rounded border px-1.5 py-1 text-xs" /></td>
                  <td className="py-0.5 pr-1"><input disabled={!puedeEditar} inputMode="decimal" value={String(f.contenido_envase ?? 1)}
                    onChange={(e) => set(i, 'contenido_envase', e.target.value)} className="w-full rounded border px-1.5 py-1 text-right text-xs" /></td>
                  <td className="py-0.5 pr-1"><input disabled={!puedeEditar} inputMode="numeric" value={String(f.dias_entrega ?? 15)}
                    onChange={(e) => set(i, 'dias_entrega', e.target.value)} className="w-full rounded border px-1.5 py-1 text-right text-xs" /></td>
                  <td className="py-0.5 pr-1 text-[11px] text-gray-500">
                    {f.confirmar_parte && <span className="block font-medium text-amber-700">N° por confirmar</span>}
                    {f.condicion && <span className="block">{f.condicion}</span>}
                    {act ? `${act.producto_codigo} · stock ${n1(act.stock_total)}` : f.producto_id ? 'enlazado' : '—'}
                  </td>
                  <td>{puedeEditar && (
                    <button type="button" onClick={() => setFilas((fs) => fs.filter((_, j) => j !== i))}
                            className="p-1 text-gray-500 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
                  )}</td>
                </tr>
                {f.cod_softland && (
                  <tr><td /><td colSpan={8} className="pb-2"><CodigosSoftland enEdicion rep={{ cod_softland: f.cod_softland, cods_equivalentes: f.cods_equivalentes ?? null }} /></td></tr>
                )}
                </Fragment>
              )
            })}
            {filas.length === 0 && (
              <tr><td colSpan={9} className="py-3 text-center text-xs italic text-gray-500">Sin repuestos.</td></tr>
            )}
          </tbody>
        </table>

        {puedeEditar && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setFilas((fs) => [...fs, { n_parte: '', descripcion: '', cantidad: 1, unidad: 'un' }])}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Fila
            </Button>
            <div className="rounded-lg border border-dashed p-2">
              <p className="text-[11px] text-gray-500">
                Pegar desde Excel (columnas: <b>N° parte · Descripción · Cantidad · Unidad</b>)
              </p>
              <textarea rows={3} value={pegado} onChange={(e) => setPegado(e.target.value)}
                        className="mt-1 w-full rounded border px-2 py-1 font-mono text-xs" />
              <Button size="sm" variant="outline" disabled={!pegado.trim()} onClick={agregarPegado}>Agregar lo pegado</Button>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>Cancelar</Button>
              <Button disabled={!validas || busy} loading={busy} onClick={guardar}>Guardar repuestos</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
