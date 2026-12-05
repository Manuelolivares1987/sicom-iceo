'use client'

// ============================================================================
// Buscador global (Ctrl+K · ⌘K · «/») — MIG759
// ----------------------------------------------------------------------------
// Un solo lugar para encontrar cualquier cosa: se escribe «rpsy68» y sale el
// equipo RPSY-68, sus OT y sus problemas; un código y sale el repuesto; un
// folio y sale el vale o la OC; un nombre y sale la persona. También ofrece las
// pantallas del menú que esa persona puede ver (la misma lista de la barra
// lateral, no una copia), y en el teléfono lee el QR pegado al equipo.
//
// Lo usan el jefe de taller, mecánicos y bodega: perdona guiones, espacios,
// tildes y mayúsculas (lo resuelve la base, buscar_global). Sin señal no llama
// a la base: busca en las pantallas del menú y en lo abierto hace poco.
//
// Accesibilidad: diálogo modal con trampa de foco (la misma lógica de
// ui/modal.tsx), combobox + listbox con aria-activedescendant, flechas /
// Inicio / Fin / Enter / Escape, y al cerrar el foco vuelve a quien lo abrió.
// ============================================================================

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, ClipboardList, Clock, LayoutGrid, Loader2, Package, QrCode, Search,
  ShoppingCart, Ticket, Truck, Users, WifiOff, X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { useAuth } from '@/contexts/auth-context'
import { useEnLinea } from '@/hooks/use-senal'
import { elementosEnfocables } from '@/components/ui/modal'
import { BarcodeScanner } from '@/components/ui/barcode-scanner'
import { useEntradasMenu, type EntradaMenu } from './sidebar'

export type TipoResultado = 'equipo' | 'ot' | 'nc' | 'producto' | 'vale' | 'oc' | 'persona'

/** Lo que devuelve la RPC buscar_global (MIG759). */
export type ResultadoBusqueda = {
  tipo: TipoResultado
  id: string
  titulo: string
  subtitulo?: string | null
  href: string
  codigo?: string | null
}

type TipoOpcion = TipoResultado | 'pantalla'
type Opcion = {
  key: string
  tipo: TipoOpcion
  titulo: string
  subtitulo?: string | null
  href: string
  icon: React.ComponentType<{ className?: string }>
}
type Grupo = { id: string; label: string; opciones: Opcion[] }

// Nombres en palabras de taller.
const TIPOS: Record<TipoResultado, { label: string; icon: Opcion['icon'] }> = {
  equipo:   { label: 'Equipos',            icon: Truck },
  ot:       { label: 'Órdenes de trabajo', icon: ClipboardList },
  nc:       { label: 'Problemas (NC)',     icon: AlertTriangle },
  producto: { label: 'Repuestos',          icon: Package },
  vale:     { label: 'Vales de bodega',    icon: Ticket },
  oc:       { label: 'Órdenes de compra',  icon: ShoppingCart },
  persona:  { label: 'Personas',           icon: Users },
}
const ORDEN_TIPOS: TipoResultado[] = ['equipo', 'ot', 'nc', 'producto', 'vale', 'oc', 'persona']
const MAX_RECIENTES = 8
const MIN_LETRAS = 2

/** Sin tildes y en minúsculas. */
export function normalizar(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}
/** Clave compacta como la de la base: «rpsy 68» = «RPSY-68» = «RPSY68». */
export function compacto(s: string | null | undefined): string {
  return normalizar(s).replace(/[^a-z0-9]/g, '').toUpperCase()
}

/**
 * Adónde lleva un QR leído con la cámara, si se sabe sin preguntarle a la base.
 * El QR público de cada equipo apunta a …/equipo/<uuid> (equipo-qr-card.tsx).
 */
export function rutaDesdeQr(texto: string): string | null {
  const m = texto.trim().match(/\/equipo\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
  return m ? `/dashboard/activos/${m[1]}` : null
}

function coincidePantalla(e: EntradaMenu, palabras: string[]): number {
  const label = normalizar(e.label)
  const todo = `${label} ${normalizar(e.grupo)} ${normalizar(e.tooltip)}`
  if (!palabras.every((p) => todo.includes(p))) return -1
  if (label.startsWith(palabras[0])) return 0
  if (palabras.every((p) => label.includes(p))) return 1
  return 2
}

// ── Recientes (por usuario, en este equipo) ──────────────────────────────────
type Reciente = Pick<Opcion, 'tipo' | 'titulo' | 'subtitulo' | 'href'>
const claveRecientes = (uid: string) => `sicom-buscador-recientes:${uid}`
function leerRecientes(uid: string | undefined): Reciente[] {
  if (!uid) return []
  try {
    const v = JSON.parse(localStorage.getItem(claveRecientes(uid)) ?? '[]') as unknown
    return Array.isArray(v) ? (v as Reciente[]).filter((r) => r && typeof r.href === 'string' && typeof r.titulo === 'string') : []
  } catch { return [] }
}
function guardarReciente(uid: string | undefined, r: Reciente) {
  if (!uid) return
  try {
    const lista = [r, ...leerRecientes(uid).filter((x) => x.href !== r.href)].slice(0, MAX_RECIENTES)
    localStorage.setItem(claveRecientes(uid), JSON.stringify(lista))
  } catch { /* almacenamiento bloqueado: se sigue sin recientes */ }
}
function iconoDe(tipo: TipoOpcion): Opcion['icon'] {
  return tipo === 'pantalla' ? LayoutGrid : TIPOS[tipo]?.icon ?? Search
}

async function buscarEnBase(q: string, limite = 6): Promise<ResultadoBusqueda[]> {
  const { data, error } = await supabase.rpc('buscar_global', { p_q: q, p_limite: limite })
  if (error) throw error
  return Array.isArray(data) ? (data as ResultadoBusqueda[]) : []
}

function esEditable(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

// ════════════════════════════════════════════════════════════════════════════
export function BuscadorGlobal() {
  const [abierto, setAbierto] = useState(false)
  const [mac, setMac] = useState(false)
  const botonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setMac(/Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent))
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setAbierto((v) => !v)
        return
      }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !esEditable(e.target)) {
        // No abrir encima de otro diálogo.
        if (document.querySelector('[data-sicom-modal]')) return
        e.preventDefault()
        setAbierto(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const atajo = mac ? '⌘K' : 'Ctrl K'

  return (
    <>
      {/* Escritorio: barra con el atajo a la vista. */}
      <button
        ref={botonRef}
        type="button"
        onClick={() => setAbierto(true)}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K /"
        className="hidden h-10 w-full max-w-xs items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 text-sm text-gray-600 transition-colors hover:border-pillado-green-400 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-2 motion-reduce:transition-none md:flex"
      >
        <Search className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
        <span className="flex-1 text-left">Buscar…</span>
        <kbd className="rounded border border-gray-300 bg-white px-1.5 py-0.5 font-sans text-[11px] font-semibold text-gray-600">{atajo}</kbd>
      </button>
      {/* Teléfono: lupa grande. */}
      <button
        type="button"
        onClick={() => setAbierto(true)}
        aria-haspopup="dialog"
        aria-label="Buscar"
        className="flex h-11 w-11 items-center justify-center rounded-md text-gray-600 hover:bg-gray-100 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 md:hidden"
      >
        <Search className="h-5 w-5" aria-hidden="true" />
      </button>
      {abierto && <DialogoBuscador onCerrar={() => setAbierto(false)} />}
    </>
  )
}

// ════════════════════════════════════════════════════════════════════════════
function DialogoBuscador({ onCerrar }: { onCerrar: () => void }) {
  const router = useRouter()
  const { perfil } = useAuth()
  const uid = perfil?.id
  const enLinea = useEnLinea()
  const entradas = useEntradasMenu()
  const uidReact = useId()
  const idLista = `${uidReact}-lista`
  const idEstado = `${uidReact}-estado`
  const idTitulo = `${uidReact}-titulo`

  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const onCerrarRef = useRef(onCerrar)
  onCerrarRef.current = onCerrar

  const [texto, setTexto] = useState('')
  const [qDeb, setQDeb] = useState('')
  const [activo, setActivo] = useState(0)
  const [recientes, setRecientes] = useState<Reciente[]>([])
  const [escaneando, setEscaneando] = useState(false)
  const [buscandoQr, setBuscandoQr] = useState(false)
  const [avisoQr, setAvisoQr] = useState<string | null>(null)
  const qrLeidoRef = useRef(false)

  useEffect(() => { setRecientes(leerRecientes(uid)) }, [uid])

  // Espera ~200 ms a que se deje de escribir antes de preguntarle a la base.
  useEffect(() => {
    const t = window.setTimeout(() => setQDeb(texto.trim()), 200)
    return () => window.clearTimeout(t)
  }, [texto])

  // Foco, trampa de foco, Escape y scroll del fondo (como ui/modal.tsx).
  useEffect(() => {
    const previo = document.activeElement as HTMLElement | null
    const panel = panelRef.current
    const t = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 0)
    const onKey = (e: KeyboardEvent) => {
      if (!panel) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCerrarRef.current(); return }
      if (e.key !== 'Tab') return
      const lista = elementosEnfocables(panel)
      if (lista.length === 0) { e.preventDefault(); return }
      const primero = lista[0]
      const ultimo = lista[lista.length - 1]
      const a = document.activeElement
      if (e.shiftKey && (a === primero || !panel.contains(a))) { e.preventDefault(); ultimo.focus() }
      else if (!e.shiftKey && (a === ultimo || !panel.contains(a))) { e.preventDefault(); primero.focus() }
    }
    document.addEventListener('keydown', onKey)
    const overflowPrevio = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflowPrevio
      if (previo && typeof previo.focus === 'function' && document.contains(previo)) previo.focus({ preventScroll: true })
    }
  }, [])

  const consultar = enLinea && qDeb.length >= MIN_LETRAS
  const { data: resultados, isFetching, isError } = useQuery({
    queryKey: ['buscar-global', qDeb],
    queryFn: () => buscarEnBase(qDeb),
    enabled: consultar,
    staleTime: 30_000,
    retry: false,
  })

  const grupos = useMemo<Grupo[]>(() => {
    const q = texto.trim()
    const palabras = normalizar(q).split(/\s+/).filter(Boolean)
    const out: Grupo[] = []
    const ofrecerPantallas = (lista: EntradaMenu[], max: number) => {
      if (lista.length === 0) return
      out.push({
        id: 'pantalla', label: 'Pantallas',
        opciones: lista.slice(0, max).map((e) => ({
          key: `p:${e.href}:${e.label}`, tipo: 'pantalla' as const, titulo: e.label,
          subtitulo: e.grupo ?? null, href: e.href, icon: e.icon ?? LayoutGrid,
        })),
      })
    }
    const ofrecerRecientes = (lista: Reciente[]) => {
      if (lista.length === 0) return
      out.push({
        id: 'reciente', label: 'Recientes',
        opciones: lista.map((r) => ({ key: `r:${r.href}`, ...r, icon: iconoDe(r.tipo) })),
      })
    }

    if (!palabras.length) {
      ofrecerRecientes(recientes)
      // Sin señal no hay base: el menú completo queda a mano.
      if (!enLinea) ofrecerPantallas(entradas, 12)
      return out
    }

    const pantallas = entradas
      .map((e) => ({ e, s: coincidePantalla(e, palabras) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => a.s - b.s)
      .map((x) => x.e)
    ofrecerPantallas(pantallas, enLinea ? 5 : 10)

    if (!enLinea) {
      ofrecerRecientes(recientes.filter((r) => {
        const t = `${normalizar(r.titulo)} ${normalizar(r.subtitulo)}`
        return palabras.every((p) => t.includes(p)) || (compacto(q) !== '' && compacto(r.titulo).includes(compacto(q)))
      }))
      return out
    }

    // Solo resultados de la búsqueda vigente (no los de la letra anterior).
    if (qDeb === q && resultados) {
      for (const tipo of ORDEN_TIPOS) {
        const deTipo = resultados.filter((r) => r.tipo === tipo)
        if (!deTipo.length) continue
        out.push({
          id: tipo, label: TIPOS[tipo].label,
          opciones: deTipo.map((r) => ({
            key: `${tipo}:${r.id}:${r.href}`, tipo, titulo: r.titulo, subtitulo: r.subtitulo,
            href: r.href, icon: TIPOS[tipo].icon,
          })),
        })
      }
    }
    return out
  }, [texto, qDeb, resultados, recientes, entradas, enLinea])

  const opciones = useMemo(() => grupos.flatMap((g) => g.opciones), [grupos])
  const idOpcion = (i: number) => `${uidReact}-op-${i}`

  // Al cambiar la lista, se marca la primera.
  useEffect(() => { setActivo(0) }, [opciones.length, qDeb])
  useEffect(() => {
    document.getElementById(idOpcion(activo))?.scrollIntoView({ block: 'nearest' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activo])

  const abrir = useCallback((o: Pick<Opcion, 'tipo' | 'titulo' | 'subtitulo' | 'href'>) => {
    guardarReciente(uid, { tipo: o.tipo, titulo: o.titulo, subtitulo: o.subtitulo ?? null, href: o.href })
    onCerrarRef.current()
    router.push(o.href)
  }, [router, uid])

  const onKeyInput = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const n = opciones.length
    if (e.key === 'ArrowDown') { e.preventDefault(); if (n) setActivo((i) => (i + 1) % n) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) setActivo((i) => (i - 1 + n) % n) }
    else if (e.key === 'Home' && n && e.ctrlKey) { e.preventDefault(); setActivo(0) }
    else if (e.key === 'End' && n && e.ctrlKey) { e.preventDefault(); setActivo(n - 1) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      const o = opciones[activo]
      if (o) abrir(o)
    }
  }

  // ── QR: el de un equipo lleva a su ficha; un código de bodega, al repuesto ──
  const onScan = useCallback(async (leido: string) => {
    if (qrLeidoRef.current) return
    qrLeidoRef.current = true
    setEscaneando(false)
    const codigo = leido.trim()
    const ruta = rutaDesdeQr(codigo)
    if (ruta) { abrir({ tipo: 'equipo', titulo: 'Equipo (QR)', subtitulo: null, href: ruta }); return }
    if (!enLinea) { setTexto(codigo); setAvisoQr('Sin señal: no se puede buscar ese código ahora.'); return }
    setBuscandoQr(true)
    try {
      const r = await buscarEnBase(codigo, 5)
      const exacto = r.find((x) => (x.tipo === 'producto' || x.tipo === 'equipo')
        && [x.codigo, x.titulo].some((c) => c && compacto(c) === compacto(codigo)))
      // El QR de etiqueta de equipo (SICOM-ACT-…) calza por qr_code: un solo equipo.
      const unico = r.length === 1 ? r[0] : null
      const destino = exacto ?? unico
      if (destino) { abrir(destino); return }
      setTexto(codigo)
      setAvisoQr(r.length ? null : `No se encontró nada con el código «${codigo}».`)
    } catch {
      setTexto(codigo)
      setAvisoQr('No se pudo buscar el código. Intente de nuevo.')
    } finally {
      setBuscandoQr(false)
    }
  }, [abrir, enLinea])

  const cerrarScanner = useCallback(() => setEscaneando(false), [])

  // ── Texto de estado (lo lee el lector de pantalla) ──
  const q = texto.trim()
  let estado = ''
  if (buscandoQr) estado = 'Buscando el código…'
  else if (!q) estado = recientes.length ? 'Recientes' : ''
  else if (enLinea && q.length < MIN_LETRAS) estado = 'Escriba al menos 2 letras'
  else if (enLinea && (isFetching || qDeb !== q)) estado = 'Buscando…'
  else if (isError && enLinea) estado = 'No se pudo buscar. Revise la señal e intente de nuevo.'
  else if (opciones.length === 0) estado = `Sin resultados para «${q}»`
  else estado = `${opciones.length} resultado${opciones.length === 1 ? '' : 's'}`

  let indice = -1
  return createPortal(
    <div className="fixed inset-0 z-[60]">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" onClick={onCerrar} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        data-sicom-modal=""
        className={cn(
          'fixed inset-0 flex flex-col bg-white shadow-2xl',
          'sm:inset-x-4 sm:bottom-auto sm:top-[10vh] sm:mx-auto sm:max-h-[75vh] sm:max-w-xl sm:rounded-xl sm:border sm:border-gray-200',
        )}
      >
        <h2 id={idTitulo} className="sr-only">Buscar en SICOM</h2>
        <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-2">
          <Search className="h-5 w-5 shrink-0 text-gray-500" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded={opciones.length > 0}
            aria-controls={idLista}
            aria-autocomplete="list"
            aria-activedescendant={opciones.length ? idOpcion(activo) : undefined}
            aria-describedby={idEstado}
            aria-label="Buscar equipos, OT, repuestos, personas o pantallas"
            placeholder="Patente, folio, repuesto, persona…"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            value={texto}
            onChange={(e) => { setTexto(e.target.value); setAvisoQr(null) }}
            onKeyDown={onKeyInput}
            className="h-12 min-w-0 flex-1 bg-transparent text-base text-gray-900 placeholder-gray-500 outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {(isFetching || buscandoQr) && <Loader2 className="h-5 w-5 shrink-0 animate-spin text-gray-400 motion-reduce:animate-none" aria-hidden="true" />}
          <button
            type="button"
            onClick={() => { qrLeidoRef.current = false; setAvisoQr(null); setEscaneando((v) => !v) }}
            aria-pressed={escaneando}
            className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-gray-300 px-3 text-sm font-semibold text-gray-700 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 sm:hidden"
          >
            <QrCode className="h-5 w-5" aria-hidden="true" />
            Escanear QR
          </button>
          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar buscador"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {!enLinea && (
          <p role="status" className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-900">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            Sin señal: busca solo en lo guardado
          </p>
        )}

        {escaneando && (
          <div className="border-b border-gray-200 p-3">
            <BarcodeScanner active onScan={onScan} onClose={cerrarScanner} />
            <p className="mt-2 text-center text-sm text-gray-700">Apunte al QR del equipo o a la etiqueta del repuesto.</p>
          </div>
        )}
        {avisoQr && <p role="alert" className="border-b border-red-100 bg-red-50 px-4 py-2 text-sm text-red-800">{avisoQr}</p>}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <ul id={idLista} role="listbox" aria-label="Resultados de la búsqueda" className="py-1">
            {grupos.map((g) => {
              const idGrupo = `${uidReact}-g-${g.id}`
              return (
                <li key={g.id} role="presentation">
                  <div id={idGrupo} role="presentation" className="px-4 pb-1 pt-3 text-xs font-bold uppercase tracking-wide text-gray-600">
                    {g.label}
                  </div>
                  <ul role="group" aria-labelledby={idGrupo}>
                    {g.opciones.map((o) => {
                      indice += 1
                      const i = indice
                      const sel = i === activo
                      const Icono = o.icon
                      return (
                        <li
                          key={o.key}
                          id={idOpcion(i)}
                          role="option"
                          aria-selected={sel}
                          onClick={() => abrir(o)}
                          onMouseMove={() => { if (!sel) setActivo(i) }}
                          className={cn(
                            'mx-2 flex min-h-[48px] cursor-pointer items-center gap-3 rounded-lg px-3 py-2',
                            sel ? 'bg-pillado-green-solid text-white' : 'text-gray-900 hover:bg-gray-50',
                          )}
                        >
                          <Icono className={cn('h-5 w-5 shrink-0', sel ? 'text-white' : 'text-gray-500')} aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold">{o.titulo}</span>
                            {o.subtitulo && (
                              <span className={cn('block truncate text-xs', sel ? 'text-white/90' : 'text-gray-600')}>{o.subtitulo}</span>
                            )}
                          </span>
                          {g.id === 'reciente' && <Clock className={cn('h-4 w-4 shrink-0', sel ? 'text-white/80' : 'text-gray-400')} aria-hidden="true" />}
                        </li>
                      )
                    })}
                  </ul>
                </li>
              )
            })}
          </ul>
          {!q && recientes.length === 0 && enLinea && (
            <p className="px-4 py-6 text-center text-sm text-gray-600">
              Escriba una patente (sin guion), un folio de OT o vale, un repuesto o el nombre de una persona.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-gray-200 px-4 py-2 text-xs text-gray-600">
          <span id={idEstado} aria-live="polite" aria-atomic="true">{estado}</span>
          <span className="hidden sm:inline" aria-hidden="true">↑↓ moverse · Enter abrir · Esc cerrar</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
