'use client'

// ============================================================================
// Tarifas de arriendo (MIG764) — las carga y mantiene Comercial
// ----------------------------------------------------------------------------
// Por contrato: la condición de facturación (cliente Softland, si descuenta
// la indisponibilidad y desde cuántas horas, prorrateo) y las tarifas —una
// general del contrato y/o una por patente—. Una tarifa no se edita: se carga
// la nueva con su fecha y la anterior se cierra sola el día antes. Todo queda
// en el historial (quién y cuándo). Arriba, los equipos con contrato y SIN
// tarifa: con eso vacío, el estado de pago del mes sale completo.
// [MIG768] Por cliente Softland: qué referencias exige en la factura (OC, HES,
// contrato, posición), con qué código y si pide una factura por HES. Y por
// contrato, de qué día se toma la UF (se carga sola).
// ============================================================================

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, FileText, FileUp, History, Plus, Settings2 } from 'lucide-react'
import { useRequireAuth } from '@/hooks/use-require-auth'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Button, buttonVariants } from '@/components/ui/button'
import { BotonNecesitaSenal } from '@/components/offline/boton-necesita-senal'
import { useConfirm } from '@/contexts/confirm-context'
import { useToast } from '@/contexts/toast-context'
import { calcularLineas, totales, ETIQUETA_CONCEPTO } from '@/lib/finanzas/calculo-estado-pago'
import { leerArchivoTarifas } from '@/lib/finanzas/importar-tarifas'
import { NOMBRE_REGLA_UF, type ReglaUf } from '@/lib/finanzas/referencias-cliente'
import {
  cerrarTarifa, fmtPesos, getPanelTarifas, getReglasReferencia, guardarCondicion, guardarReglaReferencia, guardarTarifa,
  importarTarifas, SinPermisoEstadoPago, type ReglaClienteFila, type CondicionContrato, type ContratoTarifas, type FilaImportacion, type Modalidad, type Moneda, type PanelTarifas, type Tarifa,
} from '@/lib/services/estado-pago'

const fecha = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '—')
const hoyIso = () => new Date().toISOString().slice(0, 10)
const numero = (s: string) => { const n = Number(s.replace(/\./g, '').replace(',', '.')); return s.trim() === '' || !Number.isFinite(n) ? null : n }
const MODALIDAD: Record<Modalidad, string> = { mensual: 'Mensual', diaria: 'Diaria', horaria: 'Por hora' }

function valorTexto(t: Pick<Tarifa, 'valor' | 'moneda' | 'modalidad'>) {
  const v = t.moneda === 'UF' ? `${Number(t.valor).toLocaleString('es-CL')} UF` : fmtPesos(t.valor)
  return `${v} ${t.modalidad === 'mensual' ? 'al mes' : t.modalidad === 'diaria' ? 'por día' : 'por hora'}`
}

export default function TarifasPage() {
  useRequireAuth()
  const { data, isLoading, error } = useQuery({ queryKey: ['tarifas-panel'], queryFn: getPanelTarifas })
  const [contratoId, setContratoId] = useState<string>('')
  const [nueva, setNueva] = useState<{ activoId: string | null } | null>(null)
  const [condicion, setCondicion] = useState(false)
  const [importar, setImportar] = useState(false)
  const [reglaRef, setReglaRef] = useState(false)
  const reglas = useQuery({ queryKey: ['reglas-referencia'], queryFn: getReglasReferencia, enabled: !!data })

  const contrato = data?.contratos.find((c) => c.id === contratoId) ?? null
  const tarifas = useMemo(() => (data?.tarifas ?? []).filter((t) => t.contrato_id === contratoId), [data, contratoId])
  const vigentes = tarifas.filter((t) => !t.vigente_hasta || t.vigente_hasta >= hoyIso())
  const sinTarifaContrato = (data?.sin_tarifa ?? []).filter((s) => s.contrato_id === contratoId)

  if (isLoading) return <div className="flex justify-center py-16"><Spinner /></div>
  if (error instanceof SinPermisoEstadoPago) {
    return <Card><CardContent className="py-10 text-center text-sm text-gray-700">No tiene permiso para ver las tarifas. Pídalo a administración.</CardContent></Card>
  }
  if (error || !data) return <Card><CardContent className="py-10 text-center text-sm text-red-700">No se pudo cargar: {(error as Error)?.message}</CardContent></Card>

  const sinTarifaPorContrato = data.sin_tarifa.reduce<Record<string, string[]>>((a, s) => { (a[s.contrato] ??= []).push(s.patente); return a }, {})

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Tarifas de arriendo</h1>
          <p className="text-sm text-gray-600">Por contrato y patente. Con esto se calcula solo el estado de pago de cada mes.</p>
        </div>
        {data.puede_editar && (
          <BotonNecesitaSenal className={buttonVariants({ size: 'md', variant: 'outline' })} onClick={() => setImportar(true)}>
            <FileUp className="h-4 w-4" aria-hidden="true" /> Importar desde Excel
          </BotonNecesitaSenal>
        )}
      </div>

      {data.sin_tarifa.length > 0 && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-4 w-4" aria-hidden="true" />
            {data.sin_tarifa.length} equipo(s) con contrato y SIN tarifa vigente: su arriendo no saldrá en el estado de pago.</p>
          <ul className="mt-1 space-y-0.5">
            {Object.entries(sinTarifaPorContrato).map(([c, ps]) => (
              <li key={c}><button type="button" className="font-semibold underline underline-offset-2"
                  onClick={() => setContratoId(data.contratos.find((x) => x.codigo === c)?.id ?? '')}>{c}</button>: {ps.join(', ')}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="max-w-xl">
        <Select label="Contrato" value={contratoId} onChange={(e) => setContratoId(e.target.value)}
                placeholder="Elija un contrato…"
                options={data.contratos.map((c) => ({ value: c.id, label: `${c.codigo} · ${c.cliente ?? c.nombre} (${c.n_activos} equipos)` }))} />
      </div>

      {contrato && (
        <>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">Condiciones de facturación</CardTitle>
              {data.puede_editar && (
                <BotonNecesitaSenal className={buttonVariants({ size: 'sm', variant: 'outline' })} onClick={() => setCondicion(true)}>
                  <Settings2 className="h-4 w-4" aria-hidden="true" /> Cambiar
                </BotonNecesitaSenal>
              )}
            </CardHeader>
            <CardContent><ResumenCondicion c={contrato.condicion} clientes={data.clientes_softland} /></CardContent>
          </Card>

          {contrato.condicion?.cod_aux && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-base">Referencias que exige el cliente en la factura</CardTitle>
                {data.puede_editar && (
                  <BotonNecesitaSenal className={buttonVariants({ size: 'sm', variant: 'outline' })} onClick={() => setReglaRef(true)}>
                    <FileText className="h-4 w-4" aria-hidden="true" /> Cambiar
                  </BotonNecesitaSenal>
                )}
              </CardHeader>
              <CardContent>
                <ResumenReglaRef r={reglas.data?.reglas.find((x) => x.cod_aux === contrato.condicion?.cod_aux) ?? null} />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">Tarifas vigentes</CardTitle>
              {data.puede_editar && (
                <BotonNecesitaSenal className={buttonVariants({ size: 'sm' })} onClick={() => setNueva({ activoId: null })}>
                  <Plus className="h-4 w-4" aria-hidden="true" /> Nueva tarifa
                </BotonNecesitaSenal>
              )}
            </CardHeader>
            <CardContent className="space-y-3">
              {vigentes.length === 0 && <p className="text-sm text-gray-600">Este contrato no tiene tarifas.</p>}
              <ul className="divide-y divide-gray-100">
                {vigentes.map((t) => <FilaTarifa key={t.id} t={t} puedeEditar={data.puede_editar} />)}
              </ul>
              {sinTarifaContrato.length > 0 && (
                <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                  Sin tarifa: {sinTarifaContrato.map((s) => (
                    <button key={s.activo_id} type="button" disabled={!data.puede_editar}
                            className="mr-2 font-mono font-semibold underline underline-offset-2 disabled:no-underline"
                            onClick={() => setNueva({ activoId: s.activo_id })}>{s.patente}</button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <details className="rounded-lg border border-gray-200 bg-white p-4">
            <summary className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-gray-900">
              <History className="h-4 w-4" aria-hidden="true" /> Historial de tarifas ({tarifas.length})
            </summary>
            <table className="mt-3 w-full text-xs">
              <caption className="sr-only">Historial de tarifas del contrato</caption>
              <thead className="text-left text-gray-600"><tr>
                <th scope="col" className="py-1">Patente</th><th scope="col">Tarifa</th><th scope="col">Vigencia</th><th scope="col">Quién</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-100">
                {tarifas.map((t) => (
                  <tr key={t.id}>
                    <td className="py-1.5 font-mono">{t.patente ?? 'General'}</td>
                    <td>{valorTexto(t)}{t.motivo ? <span className="block text-gray-500">{t.motivo}</span> : null}</td>
                    <td className="tabular-nums">{fecha(t.vigente_desde)} → {t.vigente_hasta ? fecha(t.vigente_hasta) : 'sin término'}</td>
                    <td>{t.creado_por ?? '—'} · {fecha(t.created_at)}{t.cerrado_por ? <span className="block text-gray-500">cerró {t.cerrado_por} · {fecha(t.cerrado_at)}</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}

      {nueva && contrato && <ModalTarifa contrato={contrato} panel={data} activoInicial={nueva.activoId} onClose={() => setNueva(null)} />}
      {condicion && contrato && <ModalCondicion contrato={contrato} panel={data} onClose={() => setCondicion(false)} />}
      {importar && <ModalImportar onClose={() => setImportar(false)} />}
      {reglaRef && contrato?.condicion?.cod_aux && (
        <ModalReglaRef codAux={contrato.condicion.cod_aux} cliente={data.clientes_softland.find((x) => x.cod_aux === contrato.condicion?.cod_aux)?.nombre ?? null}
          r={reglas.data?.reglas.find((x) => x.cod_aux === contrato.condicion?.cod_aux) ?? null} onClose={() => setReglaRef(false)} />
      )}
    </div>
  )
}

function ResumenCondicion({ c, clientes }: { c: CondicionContrato | null; clientes: PanelTarifas['clientes_softland'] }) {
  if (!c) return <p className="text-sm text-amber-900">Sin condiciones cargadas: no descuenta indisponibilidad y no se podrá exportar a Softland (falta el cliente).</p>
  const cli = clientes.find((x) => x.cod_aux === c.cod_aux)
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      <div><dt className="text-xs text-gray-600">Cliente en Softland</dt><dd className="text-gray-900">{cli ? `${cli.nombre} (${c.cod_aux})` : c.cod_aux ?? <span className="text-amber-900">Falta</span>}</dd></div>
      <div><dt className="text-xs text-gray-600">Indisponibilidad ({c.codigos_indisponible.join('/')})</dt>
        <dd className="text-gray-900">{!c.descuenta_indisponibilidad ? 'No descuenta'
          : `Descuenta desde ${c.umbral_horas} h${c.modo_umbral === 'exceso' ? ', solo el exceso' : ', todo'}`}</dd></div>
      <div><dt className="text-xs text-gray-600">Días que se cobran</dt><dd className="text-gray-900">{c.codigos_facturables.join('/')}{c.codigos_facturables.includes('L') ? ' (Leasing se cobra)' : ' (Leasing no se cobra)'}</dd></div>
      <div><dt className="text-xs text-gray-600">Mes parcial</dt><dd className="text-gray-900">{c.prorratea ? `Prorratea por ${c.base_dias === '30' ? '30 días' : 'días calendario'}` : 'Cobra el mes completo'}</dd></div>
      <div><dt className="text-xs text-gray-600">Incluye</dt><dd className="text-gray-900">{[c.incluye_combustible && 'combustible', c.incluye_recobros && 'recobros'].filter(Boolean).join(' y ') || 'solo arriendo'}</dd></div>
      <div><dt className="text-xs text-gray-600">Valor de la UF</dt><dd className="text-gray-900">{NOMBRE_REGLA_UF[c.regla_uf ?? 'ultimo_dia']} (se carga sola)</dd></div>
      <div><dt className="text-xs text-gray-600">Contacto que aprueba</dt><dd className="text-gray-900">{c.contacto_nombre ?? '—'}{c.contacto_email ? ` · ${c.contacto_email}` : ''}</dd></div>
    </dl>
  )
}

function FilaTarifa({ t, puedeEditar }: { t: Tarifa; puedeEditar: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const confirmar = useConfirm()
  const [hasta, setHasta] = useState<string | null>(null)
  const extras = [
    t.minimo_horas_mes ? `mínimo ${t.minimo_horas_mes} h/mes` : null,
    t.horas_incluidas_mes ? `${t.horas_incluidas_mes} h incluidas, extra ${t.moneda === 'UF' ? `${t.valor_hora_extra} UF` : fmtPesos(t.valor_hora_extra)}` : null,
    t.tope_monto ? `tope ${t.moneda === 'UF' ? `${t.tope_monto} UF` : fmtPesos(t.tope_monto)}` : null,
  ].filter(Boolean).join(' · ')
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div>
        <p className="text-sm text-gray-900"><span className="font-mono font-semibold">{t.patente ?? 'General del contrato'}</span> · {MODALIDAD[t.modalidad]} · {valorTexto(t)}</p>
        <p className="text-xs text-gray-600">Desde {fecha(t.vigente_desde)}{t.vigente_hasta ? ` hasta ${fecha(t.vigente_hasta)}` : ''}{extras ? ` · ${extras}` : ''}</p>
      </div>
      {puedeEditar && !t.vigente_hasta && (hasta === null ? (
        <Button size="sm" variant="ghost" onClick={() => setHasta(hoyIso())}>Terminar</Button>
      ) : (
        <span className="flex items-end gap-2">
          <Input type="date" label="Último día" value={hasta} onChange={(e) => setHasta(e.target.value)} className="w-40" />
          <BotonNecesitaSenal className={buttonVariants({ size: 'sm', variant: 'danger' })}
            onClick={async () => {
              if (!(await confirmar({ titulo: '¿Terminar esta tarifa?', mensaje: `Rige hasta el ${fecha(hasta)}; queda en el historial.`, confirmar: 'Sí, terminar' }))) return
              try { await cerrarTarifa(t.id, hasta); toast.success('Tarifa terminada'); setHasta(null); await qc.invalidateQueries({ queryKey: ['tarifas-panel'] }) }
              catch (e) { toast.error((e as Error).message) }
            }}>Terminar</BotonNecesitaSenal>
          <Button size="sm" variant="ghost" onClick={() => setHasta(null)}>Volver</Button>
        </span>
      ))}
    </li>
  )
}

function ModalTarifa({ contrato, panel, activoInicial, onClose }: { contrato: ContratoTarifas; panel: PanelTarifas; activoInicial: string | null; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [activo, setActivo] = useState(activoInicial ?? '')
  const [modalidad, setModalidad] = useState<Modalidad>('mensual')
  const [moneda, setMoneda] = useState<Moneda>('CLP')
  const [valor, setValor] = useState('')
  const [minimo, setMinimo] = useState('')
  const [incluidas, setIncluidas] = useState('')
  const [extra, setExtra] = useState('')
  const [tope, setTope] = useState('')
  const [desde, setDesde] = useState(() => `${hoyIso().slice(0, 7)}-01`)
  const [motivo, setMotivo] = useState('')
  const [guardando, setGuardando] = useState(false)
  const equipos = panel.activos.filter((a) => a.contrato_id === contrato.id || a.id === activoInicial)
  const otros = panel.activos.filter((a) => a.contrato_id !== contrato.id && a.id !== activoInicial)

  // Simulador: un mes de 30 días con 28 días en contrato y 2 en taller.
  const c = contrato.condicion
  const v = numero(valor) ?? 0
  const ej = moneda === 'UF' ? null : calcularLineas({
    modalidad, valor: v, diasMes: 30, baseDias: c?.base_dias ?? 'calendario', prorratea: c?.prorratea ?? true,
    diasFacturables: 30, diasIndisponibles: 2, descuenta: c?.descuenta_indisponibilidad ?? false, umbralHoras: c?.umbral_horas ?? 0,
    modoUmbral: c?.modo_umbral ?? 'total', horas: 180, minimoHorasMes: numero(minimo), horasIncluidasMes: numero(incluidas),
    valorHoraExtra: numero(extra), tope: numero(tope),
  })

  async function guardar() {
    if (!(v > 0)) { toast.error('Escriba el valor de la tarifa'); return }
    setGuardando(true)
    try {
      await guardarTarifa({ contrato_id: contrato.id, activo_id: activo || null, modalidad, moneda, valor: v,
        minimo_horas_mes: numero(minimo), horas_incluidas_mes: numero(incluidas), valor_hora_extra: numero(extra),
        tope_monto: numero(tope), vigente_desde: desde, motivo: motivo.trim() || null })
      toast.success('Tarifa guardada')
      await qc.invalidateQueries({ queryKey: ['tarifas-panel'] })
      onClose()
    } catch (e) { toast.error((e as Error).message) } finally { setGuardando(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Nueva tarifa · ${contrato.codigo}`} description="Si ya hay una vigente para la misma patente, se cierra sola el día antes." className="sm:max-w-2xl">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Patente" value={activo} onChange={(e) => setActivo(e.target.value)}
                options={[{ value: '', label: 'General del contrato (todas las patentes sin tarifa propia)' },
                          ...equipos.map((a) => ({ value: a.id, label: `${a.patente} · ${a.codigo}` })),
                          ...otros.map((a) => ({ value: a.id, label: `${a.patente} · ${a.codigo} (otro contrato)` }))]} />
        <Select label="Modalidad" value={modalidad} onChange={(e) => setModalidad(e.target.value as Modalidad)}
                options={[{ value: 'mensual', label: 'Mensual' }, { value: 'diaria', label: 'Diaria' }, { value: 'horaria', label: 'Por hora' }]} />
        <Input label={`Valor ${modalidad === 'mensual' ? 'mensual' : modalidad === 'diaria' ? 'por día' : 'por hora'} (neto)`} inputMode="decimal"
               value={valor} onChange={(e) => setValor(e.target.value)} />
        <Select label="Moneda" value={moneda} onChange={(e) => setMoneda(e.target.value as Moneda)}
                options={[{ value: 'CLP', label: 'Pesos (CLP)' }, { value: 'UF', label: 'UF' }]} />
        {modalidad === 'horaria' ? (
          <Input label="Mínimo de horas al mes" inputMode="decimal" value={minimo} onChange={(e) => setMinimo(e.target.value)} helperText="Si trabaja menos, se cobra la diferencia" />
        ) : (
          <>
            <Input label="Horas incluidas al mes (opcional)" inputMode="decimal" value={incluidas} onChange={(e) => setIncluidas(e.target.value)} />
            <Input label="Valor hora extra (opcional)" inputMode="decimal" value={extra} onChange={(e) => setExtra(e.target.value)} />
          </>
        )}
        <Input label="Tope mensual por patente (opcional)" inputMode="decimal" value={tope} onChange={(e) => setTope(e.target.value)} />
        <Input label="Rige desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        <Input label="Motivo / referencia" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: anexo de contrato, reajuste IPC" />
      </div>
      {ej && v > 0 && (
        <div className="mt-4 rounded-lg bg-gray-50 p-3 text-sm" aria-live="polite">
          <p className="font-semibold text-gray-900">Ejemplo: mes de 30 días, 28 en faena y 2 en taller{modalidad !== 'mensual' && modalidad !== 'diaria' ? ', 180 h trabajadas' : ''}</p>
          <ul className="mt-1 text-gray-700">
            {ej.map((l, i) => <li key={i} className="flex justify-between"><span>{ETIQUETA_CONCEPTO[l.concepto]}</span><span className="tabular-nums">{fmtPesos(l.monto)}</span></li>)}
          </ul>
          <p className="mt-1 flex justify-between border-t border-gray-200 pt-1 font-semibold text-gray-900"><span>Neto</span><span className="tabular-nums">{fmtPesos(totales(ej.map((l) => l.monto)).neto)}</span></p>
        </div>
      )}
      <ModalFooter className="-mx-6 -mb-6 mt-4">
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <BotonNecesitaSenal className={buttonVariants({ size: 'md' })} disabled={guardando} onClick={() => void guardar()}>Guardar tarifa</BotonNecesitaSenal>
      </ModalFooter>
    </Modal>
  )
}

/** Códigos de estado diario que se cobran: conserva los del contrato y solo pone o quita la L (MIG772). */
function codigosFacturables(actuales: string[] | null | undefined, cobraLeasing: boolean): string[] {
  const base = (actuales && actuales.length ? actuales : ['A', 'C', 'L']).filter((x) => x !== 'L')
  return cobraLeasing ? [...base, 'L'] : base
}

function ModalCondicion({ contrato, panel, onClose }: { contrato: ContratoTarifas; panel: PanelTarifas; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const c0 = contrato.condicion
  const [f, setF] = useState({
    cod_aux: c0?.cod_aux ?? '', descuenta_indisponibilidad: c0?.descuenta_indisponibilidad ?? false,
    umbral: String(c0 ? (c0.umbral_horas % 24 === 0 && c0.umbral_horas > 0 ? c0.umbral_horas / 24 : c0.umbral_horas) : 0),
    unidad: c0 && c0.umbral_horas > 0 && c0.umbral_horas % 24 === 0 ? 'dias' : 'horas',
    modo_umbral: c0?.modo_umbral ?? 'total', prorratea: c0?.prorratea ?? true, base_dias: c0?.base_dias ?? 'calendario',
    incluye_combustible: c0?.incluye_combustible ?? true, alias_combustible: c0?.alias_combustible ?? '',
    incluye_recobros: c0?.incluye_recobros ?? true, contacto_nombre: c0?.contacto_nombre ?? '', contacto_email: c0?.contacto_email ?? '',
    regla_uf: c0?.regla_uf ?? 'ultimo_dia',
    // MIG772: Leasing (L) se cobra por defecto; se puede quitar por contrato.
    cobra_leasing: (c0?.codigos_facturables ?? ['A', 'C', 'L']).includes('L'),
  })
  const [guardando, setGuardando] = useState(false)
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }))

  async function guardar() {
    setGuardando(true)
    try {
      const n = numero(f.umbral) ?? 0
      await guardarCondicion(contrato.id, {
        cod_aux: f.cod_aux || null, descuenta_indisponibilidad: f.descuenta_indisponibilidad,
        umbral_horas: Math.round(f.unidad === 'dias' ? n * 24 : n), modo_umbral: f.modo_umbral as 'total' | 'exceso',
        prorratea: f.prorratea, base_dias: f.base_dias as 'calendario' | '30', incluye_combustible: f.incluye_combustible,
        alias_combustible: f.alias_combustible || null, incluye_recobros: f.incluye_recobros,
        contacto_nombre: f.contacto_nombre || null, contacto_email: f.contacto_email || null, regla_uf: f.regla_uf as ReglaUf,
        codigos_facturables: codigosFacturables(c0?.codigos_facturables, f.cobra_leasing),
      })
      toast.success('Condiciones guardadas')
      await qc.invalidateQueries({ queryKey: ['tarifas-panel'] })
      onClose()
    } catch (e) { toast.error((e as Error).message) } finally { setGuardando(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Condiciones · ${contrato.codigo}`} className="sm:max-w-2xl"
           description="Lo que dice el contrato para facturar. Cada cambio queda registrado.">
      <div className="space-y-3">
        <Select label="Cliente en Softland (a quién se factura)" value={f.cod_aux} onChange={(e) => set('cod_aux', e.target.value)}
                options={[{ value: '', label: 'Sin elegir' }, ...panel.clientes_softland.map((x) => ({ value: x.cod_aux, label: `${x.nombre ?? x.cod_aux}${x.rut ? ` · ${x.rut}` : ''}` }))]} />
        <fieldset className="rounded-lg border border-gray-200 p-3">
          <legend className="px-1 text-sm font-semibold text-gray-900">Indisponibilidad (días en Mantención, Taller o Fuera de servicio)</legend>
          <Casilla checked={!!f.descuenta_indisponibilidad} onChange={(v) => set('descuenta_indisponibilidad', v)}>El contrato descuenta los días que el equipo no está disponible</Casilla>
          {f.descuenta_indisponibilidad && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="Desde" inputMode="decimal" value={f.umbral} onChange={(e) => set('umbral', e.target.value)} helperText="0 = desde la primera hora" />
              <Select label="Unidad" value={f.unidad} onChange={(e) => set('unidad', e.target.value)}
                      options={[{ value: 'horas', label: 'horas' }, { value: 'dias', label: 'días' }]} />
              <Select label="Qué descuenta" value={f.modo_umbral} onChange={(e) => set('modo_umbral', e.target.value)}
                      options={[{ value: 'total', label: 'Todos los días' }, { value: 'exceso', label: 'Solo lo que pasa del umbral' }]} />
            </div>
          )}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Casilla checked={!!f.prorratea} onChange={(v) => set('prorratea', v)}>Mes parcial (entrada o salida): cobrar solo los días en contrato</Casilla>
          <Select label="Base del valor diario" value={f.base_dias} onChange={(e) => set('base_dias', e.target.value)}
                  options={[{ value: 'calendario', label: 'Días del mes (28 a 31)' }, { value: '30', label: '30 días fijos' }]} />
          <p className="text-xs text-gray-600 sm:col-span-2">Si la tarifa cambia dentro del mes, cada tarifa se cobra por sus días (con el tope y el mínimo de horas en proporción), aunque el contrato no prorratee.</p>
          <Casilla checked={!!f.cobra_leasing} onChange={(v) => set('cobra_leasing', v)}>Leasing (L) se cobra como arriendo</Casilla>
          <span className="hidden sm:block" aria-hidden="true" />
          <Casilla checked={!!f.incluye_combustible} onChange={(v) => set('incluye_combustible', v)}>Incluir combustible vendido</Casilla>
          <Input label="Nombre del cliente en las ventas de combustible" value={f.alias_combustible} onChange={(e) => set('alias_combustible', e.target.value)}
                 helperText="Como lo anota bodega; las patentes externas del contrato entran solas" />
          <Casilla checked={!!f.incluye_recobros} onChange={(v) => set('incluye_recobros', v)}>Incluir recobros por daños emitidos</Casilla>
          <Select label="UF para las tarifas en UF" value={f.regla_uf} onChange={(e) => set('regla_uf', e.target.value)}
                  options={(Object.keys(NOMBRE_REGLA_UF) as ReglaUf[]).map((k) => ({ value: k, label: NOMBRE_REGLA_UF[k] }))} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Quién aprueba (nombre)" value={f.contacto_nombre} onChange={(e) => set('contacto_nombre', e.target.value)} />
          <Input label="Correo de quien aprueba" type="email" value={f.contacto_email} onChange={(e) => set('contacto_email', e.target.value)} />
        </div>
      </div>
      <ModalFooter className="-mx-6 -mb-6 mt-4">
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <BotonNecesitaSenal className={buttonVariants({ size: 'md' })} disabled={guardando} onClick={() => void guardar()}>Guardar</BotonNecesitaSenal>
      </ModalFooter>
    </Modal>
  )
}

function Casilla({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex min-h-[44px] items-center gap-2 text-sm text-gray-800">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 accent-pillado-green-600" /> {children}
    </label>
  )
}

function ModalImportar({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [filas, setFilas] = useState<FilaImportacion[] | null>(null)
  const [revision, setRevision] = useState<{ validas: number; errores: { fila: number; motivo: string }[] } | null>(null)
  const [ocupado, setOcupado] = useState(false)

  async function leer(archivo: File) {
    setOcupado(true); setRevision(null)
    try {
      const f = await leerArchivoTarifas(archivo)
      setFilas(f)
      const r = await importarTarifas(f, false)
      setRevision({ validas: r.validas ?? 0, errores: r.errores })
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }
  async function aplicar() {
    if (!filas) return
    setOcupado(true)
    try {
      const r = await importarTarifas(filas, true)
      if (r.errores.length) { setRevision({ validas: r.validas ?? 0, errores: r.errores }); return }
      toast.success(`${r.importadas} tarifa(s) importadas`)
      await qc.invalidateQueries({ queryKey: ['tarifas-panel'] })
      onClose()
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }

  return (
    <Modal open onClose={onClose} title="Importar tarifas" description="Carga inicial desde Excel (.xlsx) o CSV. Se importa todo o nada.">
      <p className="text-sm text-gray-700">Columnas: <b>contrato</b>, <b>patente</b> (vacía = general), <b>modalidad</b> (mensual/diaria/horaria), <b>valor</b>, moneda (CLP/UF),
        minimo_horas_mes, horas_incluidas_mes, valor_hora_extra, tope_monto, <b>vigente_desde</b>, motivo.</p>
      <label htmlFor="archivo-tarifas" className="mt-3 block text-sm font-medium text-gray-700">Archivo</label>
      <input id="archivo-tarifas" type="file" accept=".xlsx,.csv" disabled={ocupado}
             onChange={(e) => { const a = e.target.files?.[0]; if (a) void leer(a) }}
             className="mt-1 block w-full text-sm" />
      {ocupado && <div className="mt-3"><Spinner /></div>}
      {revision && (
        <div className="mt-3 text-sm" aria-live="polite">
          <p className="font-semibold text-gray-900">{filas?.length ?? 0} fila(s) leídas · {revision.validas} válidas</p>
          {revision.errores.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-red-700">{revision.errores.map((e) => <li key={e.fila}>Fila {e.fila + 1}: {e.motivo}</li>)}</ul>
          )}
        </div>
      )}
      <ModalFooter className="-mx-6 -mb-6 mt-4">
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <BotonNecesitaSenal className={buttonVariants({ size: 'md' })} disabled={ocupado || !revision || revision.errores.length > 0 || revision.validas === 0}
          onClick={() => void aplicar()}>Importar {revision?.validas ?? ''}</BotonNecesitaSenal>
      </ModalFooter>
    </Modal>
  )
}

function ResumenReglaRef({ r }: { r: ReglaClienteFila | null }) {
  if (!r) return <p className="text-sm text-gray-700">Sin regla: no exige referencias. Si el cliente pide OC o HES en la factura, cárguelo aquí (si no, la rechaza).</p>
  const partes = [
    r.exige_oc && `OC (código ${r.tipo_oc})`, r.exige_hes && `HES (código ${r.tipo_hes})`,
    r.exige_contrato && `N° de contrato (código ${r.tipo_contrato})`, r.exige_posicion && 'posición de la OC/HES',
  ].filter(Boolean)
  return (
    <div className="space-y-1 text-sm text-gray-900">
      <p>{partes.length ? `Exige ${partes.join(', ')}.` : 'No exige referencias.'}{r.factura_por_hes ? ' Una factura por cada HES.' : ''}</p>
      {r.notas && <p className="text-xs text-gray-600">{r.notas}</p>}
      <p className="text-xs text-gray-500">Rige para todos los contratos de este cliente{r.actualizado_por_nombre ? ` · cambió ${r.actualizado_por_nombre}` : ''}.</p>
    </div>
  )
}

function ModalReglaRef({ codAux, cliente, r, onClose }: { codAux: string; cliente: string | null; r: ReglaClienteFila | null; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [f, setF] = useState({
    exige_oc: r?.exige_oc ?? false, tipo_oc: r?.tipo_oc ?? '801', exige_hes: r?.exige_hes ?? false, tipo_hes: r?.tipo_hes ?? 'HES',
    exige_contrato: r?.exige_contrato ?? false, tipo_contrato: r?.tipo_contrato ?? '803', exige_posicion: r?.exige_posicion ?? false,
    factura_por_hes: r?.factura_por_hes ?? false, notas: r?.notas ?? '',
  })
  const [guardando, setGuardando] = useState(false)
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }))

  async function guardar() {
    setGuardando(true)
    try {
      await guardarReglaReferencia(codAux, { ...f, notas: f.notas.trim() || null })
      toast.success('Regla del cliente guardada')
      await Promise.all([qc.invalidateQueries({ queryKey: ['reglas-referencia'] }), qc.invalidateQueries({ queryKey: ['estados-pago'] })])
      onClose()
    } catch (e) { toast.error((e as Error).message) } finally { setGuardando(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Referencias en la factura · ${cliente ?? codAux}`} className="sm:max-w-2xl"
           description="Lo que el cliente valida en cada factura. Confírmelo con su instructivo de facturación vigente. Cada cambio queda registrado.">
      <div className="space-y-3">
        {([['exige_oc', 'tipo_oc', 'Orden de compra (OC)'], ['exige_hes', 'tipo_hes', 'HES (hoja de entrada de servicio)'],
           ['exige_contrato', 'tipo_contrato', 'N° de contrato del cliente']] as const).map(([k, t, etiqueta]) => (
          <div key={k} className="grid items-end gap-3 sm:grid-cols-2">
            <Casilla checked={!!f[k]} onChange={(v) => set(k, v)}>Exige {etiqueta}</Casilla>
            {f[k] && <Input label={`Código de tipo de ${etiqueta.split(' (')[0]}`} value={f[t]} onChange={(e) => set(t, e.target.value.toUpperCase())}
                            helperText="Ej.: 801 (OC), 802 o HES; lo que pida el cliente" />}
          </div>
        ))}
        <Casilla checked={!!f.exige_posicion} onChange={(v) => set('exige_posicion', v)}>Exige la posición (ítem) de la OC/HES</Casilla>
        <Casilla checked={!!f.factura_por_hes} onChange={(v) => set('factura_por_hes', v)}>Una factura por cada HES (divide el estado de pago por patente)</Casilla>
        <Input label="Notas (cómo lo pide el cliente)" value={f.notas} onChange={(e) => set('notas', e.target.value)} />
      </div>
      <ModalFooter className="-mx-6 -mb-6 mt-4">
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <BotonNecesitaSenal className={buttonVariants({ size: 'md' })} disabled={guardando} onClick={() => void guardar()}>Guardar</BotonNecesitaSenal>
      </ModalFooter>
    </Modal>
  )
}
