'use client'

// ============================================================================
// Notas, pedido de repuesto y medidores desde el detalle de OT (Ola 1 offline)
// ----------------------------------------------------------------------------
// Funciona con y sin señal: con señal se sube al tiro; sin señal queda en
// «Pendientes» y se sube solo apenas vuelva (lib/offline/taller-panel-offline).
// Lo que no se puede dejar pendiente (cerrar la OT, firmas, aprobar repuestos)
// está en sus botones con «Necesita señal».
// ============================================================================

import { useState } from 'react'
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { Clock, Gauge, MessageSquarePlus, PackagePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useAuth } from '@/contexts/auth-context'
import { useEnLinea } from '@/hooks/use-senal'
import { useMutacionEncolable } from '@/hooks/use-mutacion-encolable'
import { getNotasOT, type OTNota } from '@/lib/services/ot-notas'
import {
  opMedidoresPanel, opNotaPanel, opRecursoPanel,
  type MedidoresPanel, type NotaPanel, type RecursoPanel,
} from '@/lib/offline/taller-panel-offline'

const ROLES_TALLER = ['operador_taller', 'tecnico_mantenimiento', 'jefe_mantenimiento',
  'planificador', 'supervisor', 'administrador', 'subgerente_operaciones']

type NotaVista = OTNota & { pendiente?: boolean }

export const claveNotasOT = (otId: string) => ['ot-notas', otId] as const

function aviso(r: { estado: 'subido' | 'en-cola' }, que: string): string {
  return r.estado === 'subido' ? `${que}: guardado.` : `${que}: sin señal, quedó pendiente y se sube solo.`
}

export function AccionesOTSinSenal({ otId, folio, permitirRepuesto = true }: { otId: string; folio: string; permitirRepuesto?: boolean }) {
  const { perfil } = useAuth()
  const enLinea = useEnLinea()
  const autor = perfil?.nombre_completo ?? null
  const [abierto, setAbierto] = useState<'nota' | 'repuesto' | 'medidores' | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)

  const { data: notas } = useQuery({
    queryKey: claveNotasOT(otId), queryFn: () => getNotasOT(otId), enabled: !!otId,
  })

  // ── Nota ────────────────────────────────────────────────────────────────
  const [texto, setTexto] = useState('')
  const nota = useMutacionEncolable<NotaPanel>({
    tipo: opNotaPanel.tipo,
    ejecutar: opNotaPanel.ejecutar,
    resumen: (v) => `Nota en ${v.folio}: ${v.texto.slice(0, 60)}`,
    optimista: (qc: QueryClient, v, clientUuid) => {
      qc.setQueryData<NotaVista[]>(claveNotasOT(v.otId), (prev) => [
        { id: clientUuid, ot_id: v.otId, texto: v.texto, fotos: [], autor: v.autor, origen: 'panel',
          created_at: new Date().toISOString(), client_uuid: clientUuid, nc_id: null, pendiente: true },
        ...(prev ?? []),
      ])
    },
    invalidar: [claveNotasOT(otId), ['evidencias-ot', otId]],
  })

  // ── Repuesto ────────────────────────────────────────────────────────────
  const [rDesc, setRDesc] = useState('')
  const [rCant, setRCant] = useState('1')
  const [rUnidad, setRUnidad] = useState('')
  const recurso = useMutacionEncolable<RecursoPanel>({
    tipo: opRecursoPanel.tipo,
    ejecutar: opRecursoPanel.ejecutar,
    resumen: (v) => `Repuesto para ${v.folio}: ${v.cantidad} ${v.unidad ?? ''} ${v.descripcion}`.replace(/\s+/g, ' '),
    invalidar: [['taller', 'recursos', otId], ['recursos-por-aprobar']],
  })

  // ── Medidores ───────────────────────────────────────────────────────────
  const [hm, setHm] = useState('')
  const [km, setKm] = useState('')
  const medidores = useMutacionEncolable<MedidoresPanel>({
    tipo: opMedidoresPanel.tipo,
    ejecutar: opMedidoresPanel.ejecutar,
    resumen: (v) => `Medidores de ${v.folio}: ${[v.horometro != null ? `${v.horometro} h` : '', v.kilometraje != null ? `${v.kilometraje} km` : ''].filter(Boolean).join(' · ')}`,
    invalidar: [['orden-trabajo', otId], ['checklist-v3', otId], ['ot-medidores-pendientes', otId]],
  })

  if (!ROLES_TALLER.includes(perfil?.rol ?? '')) return null

  const num = (s: string): number | null => {
    const t = s.trim().replace(/\./g, '').replace(',', '.')
    if (!t) return null
    const n = Number(t)
    return Number.isFinite(n) ? n : NaN
  }

  async function guardarNota() {
    const t = texto.trim()
    if (!t) return
    setMsg(null)
    try {
      const r = await nota.mutateAsync({ otId, folio, texto: t, autor })
      setTexto(''); setAbierto(null); setMsg({ ok: true, texto: aviso(r, 'Nota') })
    } catch (e) { setMsg({ ok: false, texto: (e as Error).message }) }
  }

  async function guardarRepuesto() {
    const cantidad = num(rCant)
    if (!rDesc.trim() || cantidad == null || !(cantidad > 0)) {
      setMsg({ ok: false, texto: 'Escriba qué repuesto y una cantidad mayor que cero.' }); return
    }
    setMsg(null)
    try {
      const r = await recurso.mutateAsync({
        otId, folio, descripcion: rDesc.trim(), cantidad, unidad: rUnidad.trim() || null,
        comentario: null, solicitadoNombre: autor,
      })
      setRDesc(''); setRCant('1'); setRUnidad(''); setAbierto(null)
      setMsg({ ok: true, texto: aviso(r, 'Pedido de repuesto (queda por aprobar)') })
    } catch (e) { setMsg({ ok: false, texto: (e as Error).message }) }
  }

  async function guardarMedidores() {
    const h = num(hm), k = num(km)
    if ((h == null && k == null) || Number.isNaN(h as number) || Number.isNaN(k as number)) {
      setMsg({ ok: false, texto: 'Anote el horómetro o el kilometraje (solo números).' }); return
    }
    setMsg(null)
    try {
      const r = await medidores.mutateAsync({ otId, folio, horometro: h, kilometraje: k })
      setHm(''); setKm(''); setAbierto(null); setMsg({ ok: true, texto: aviso(r, 'Medidores') })
    } catch (e) { setMsg({ ok: false, texto: (e as Error).message }) }
  }

  const lista = (notas ?? []) as NotaVista[]
  const boton = 'flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold'
  const campo = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-base'

  return (
    <Card className="mb-4" data-testid="acciones-ot-sin-senal">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-gray-900">Notas y pedidos</h2>
          {!enLinea && (
            <span className="text-xs font-semibold text-amber-800">Sin señal: lo que anote queda pendiente y se sube solo</span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setAbierto(abierto === 'nota' ? null : 'nota')}
            className={`${boton} border-emerald-300 bg-emerald-50 text-emerald-900`}>
            <MessageSquarePlus className="h-4 w-4" aria-hidden /> Agregar nota
          </button>
          {permitirRepuesto && (
            <button type="button" onClick={() => setAbierto(abierto === 'repuesto' ? null : 'repuesto')}
              className={`${boton} border-blue-300 bg-blue-50 text-blue-900`}>
              <PackagePlus className="h-4 w-4" aria-hidden /> Pedir repuesto
            </button>
          )}
          <button type="button" onClick={() => setAbierto(abierto === 'medidores' ? null : 'medidores')}
            className={`${boton} border-gray-300 bg-white text-gray-800`}>
            <Gauge className="h-4 w-4" aria-hidden /> Anotar horómetro / km
          </button>
        </div>

        {abierto === 'nota' && (
          <div className="space-y-2">
            <label className="block text-sm font-medium text-gray-700" htmlFor="nota-ot">Nota para la OT</label>
            <textarea id="nota-ot" value={texto} onChange={(e) => setTexto(e.target.value)} rows={3}
              className={campo} placeholder="Qué vio, qué falta, qué se hizo…" />
            <Button onClick={guardarNota} loading={nota.isPending} disabled={!texto.trim()}>Guardar nota</Button>
          </div>
        )}

        {abierto === 'repuesto' && permitirRepuesto && (
          <div className="grid gap-2 sm:grid-cols-[1fr_6rem_7rem_auto] sm:items-end">
            <div>
              <label className="block text-sm font-medium text-gray-700" htmlFor="rep-desc">Repuesto</label>
              <input id="rep-desc" value={rDesc} onChange={(e) => setRDesc(e.target.value)} className={campo} placeholder="Ej.: filtro de aceite" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700" htmlFor="rep-cant">Cantidad</label>
              <input id="rep-cant" inputMode="decimal" value={rCant} onChange={(e) => setRCant(e.target.value)} className={campo} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700" htmlFor="rep-unidad">Unidad</label>
              <input id="rep-unidad" value={rUnidad} onChange={(e) => setRUnidad(e.target.value)} className={campo} placeholder="un, lt…" />
            </div>
            <Button onClick={guardarRepuesto} loading={recurso.isPending}>Pedir</Button>
            <p className="text-xs text-gray-500 sm:col-span-4">El pedido queda «por aprobar»: aprobarlo (vale o compra) se hace con señal.</p>
          </div>
        )}

        {abierto === 'medidores' && (
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div>
              <label className="block text-sm font-medium text-gray-700" htmlFor="med-hm">Horómetro (h)</label>
              <input id="med-hm" inputMode="decimal" value={hm} onChange={(e) => setHm(e.target.value)} className={campo} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700" htmlFor="med-km">Kilometraje (km)</label>
              <input id="med-km" inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value)} className={campo} />
            </div>
            <Button onClick={guardarMedidores} loading={medidores.isPending}>Anotar</Button>
          </div>
        )}

        {msg && (
          <p role="status" className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{msg.texto}</p>
        )}

        {lista.length > 0 && (
          <ul className="space-y-2" aria-label="Notas de la OT">
            {lista.slice(0, 8).map((n) => (
              <li key={n.id} className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm">
                <p className="whitespace-pre-wrap text-gray-900">{n.texto}</p>
                <p className="mt-1 flex items-center gap-1 text-xs text-gray-500">
                  {n.pendiente && <><Clock className="h-3.5 w-3.5 text-amber-600" aria-hidden /><span className="font-semibold text-amber-800">Por subir ·</span></>}
                  {n.autor ?? 'Sin autor'} · {new Date(n.created_at).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
