'use client'

/**
 * Piezas visuales comunes de Operaciones (05-12-2026).
 *
 * Manuel: «el jefe de taller sabe poco de tecnología… y los mecánicos tampoco.
 * Flujos claros, de fácil análisis, fácil e intuitivo». Con colores
 * corporativos (manual Pillado: verde #00953A, naranjo #FF6A00, negro #232121)
 * y look moderno.
 *
 * Reglas que estas piezas imponen:
 *  - Una tarjeta = un número + una frase + UNA acción.
 *  - El color dice qué hacer: rojo = hay que actuar hoy, ámbar = mirar,
 *    verde = al día. Nunca color sin texto.
 *  - En el teléfono: botones de 56 px, texto ≥ 16 px.
 */

import Link from 'next/link'
import Image from 'next/image'
import type { ComponentType, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

export type Tono = 'rojo' | 'ambar' | 'verde' | 'gris' | 'naranjo'

// Contraste (WCAG 1.4.3/1.4.11, fórmula de luminancia relativa):
//  - fondos sólidos con blanco usan los tonos «solid»: verde #007d31 = 5,28:1,
//    naranjo #b84b00 = 5,19:1 (el #00953A daba 3,92:1 y el #FF6A00 2,87:1).
//  - el verde #00953A y el naranjo #FF6A00 del manual siguen en franjas,
//    bordes y fondos claros, donde no llevan texto encima.
const TONO: Record<Tono, { borde: string; fondo: string; numero: string; icono: string; chip: string }> = {
  rojo:    { borde: 'border-red-200',    fondo: 'bg-red-50',            numero: 'text-red-700',            icono: 'bg-red-600 text-white',             chip: 'bg-red-100 text-red-800' },
  ambar:   { borde: 'border-amber-200',  fondo: 'bg-amber-50',          numero: 'text-amber-700',          icono: 'bg-amber-600 text-white',           chip: 'bg-amber-100 text-amber-900' },
  verde:   { borde: 'border-pillado-green-200', fondo: 'bg-pillado-green-50', numero: 'text-pillado-green-700', icono: 'bg-pillado-green-solid text-white', chip: 'bg-pillado-green-100 text-pillado-green-800' },
  naranjo: { borde: 'border-pillado-orange-200', fondo: 'bg-pillado-orange-50', numero: 'text-pillado-orange-700', icono: 'bg-pillado-orange-solid text-white', chip: 'bg-pillado-orange-100 text-pillado-orange-800' },
  gris:    { borde: 'border-gray-200',   fondo: 'bg-white',             numero: 'text-gray-700',           icono: 'bg-gray-200 text-gray-600',         chip: 'bg-gray-100 text-gray-700' },
}

/** Tono automático: 0 = verde; si no, el que corresponda a la urgencia. */
export function tonoPorConteo(n: number | null | undefined, siHay: Tono = 'rojo'): Tono {
  if (n == null) return 'gris'
  return n === 0 ? 'verde' : siHay
}

/** Encabezado con el logo Pillado y la franja verde-naranjo del manual. */
export function EncabezadoPillado({ titulo, subtitulo, derecha }: {
  titulo: string; subtitulo?: ReactNode; derecha?: ReactNode
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-4 px-5 py-4">
        <Image src="/images/logo_pillado_empresas.png" alt="Pillado Empresas" width={132} height={52}
          className="h-10 w-auto shrink-0" priority />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold leading-tight text-pillado-ink sm:text-2xl">{titulo}</h1>
          {subtitulo && <div className="mt-0.5 text-sm text-gray-600">{subtitulo}</div>}
        </div>
        {derecha}
      </div>
      <div className="flex h-1.5">
        <div className="flex-[3] bg-pillado-green-500" />
        <div className="flex-1 bg-pillado-orange-500" />
      </div>
    </div>
  )
}

/** Tarjeta de acción: un número grande, qué significa y adónde ir. */
export function TarjetaAccion({ titulo, numero, detalle, accion, href, onClick, tono, icono: Icono, cargando }: {
  titulo: string
  numero: number | null | undefined
  detalle?: ReactNode
  accion: string
  href?: string
  onClick?: () => void
  tono?: Tono
  icono?: ComponentType<{ className?: string }>
  cargando?: boolean
}) {
  const t = TONO[tono ?? tonoPorConteo(numero)]
  const cuerpo = (
    <div className={cn('group flex h-full flex-col rounded-2xl border-2 p-4 shadow-sm transition hover:shadow-md', t.borde, t.fondo)}>
      <div className="flex items-start justify-between gap-3">
        <div className="text-base font-semibold leading-snug text-pillado-ink">{titulo}</div>
        {Icono && <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', t.icono)} aria-hidden="true"><Icono className="h-5 w-5" /></span>}
      </div>
      <div className={cn('mt-2 text-5xl font-bold tabular-nums leading-none', t.numero)}>
        {cargando ? <span className="inline-block h-10 w-14 animate-pulse rounded bg-gray-200" /> : (numero ?? '—')}
      </div>
      {detalle && <div className="mt-2 text-sm text-gray-700">{detalle}</div>}
      <div className="mt-auto flex items-center gap-1 pt-3 text-sm font-semibold text-pillado-green-700 group-hover:underline">
        {accion} <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </div>
    </div>
  )
  const foco = 'rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-2'
  if (href) return <Link href={href} className={cn('block h-full', foco)}>{cuerpo}</Link>
  return <button type="button" onClick={onClick} className={cn('block h-full w-full text-left', foco)}>{cuerpo}</button>
}

/** Botón grande para el teléfono (56 px, texto 17 px). */
export function BotonGrande({ children, onClick, href, tono = 'verde', disabled, className, type = 'button' }: {
  children: ReactNode; onClick?: () => void; href?: string; tono?: 'verde' | 'naranjo' | 'blanco' | 'rojo'
  disabled?: boolean; className?: string; type?: 'button' | 'submit'
}) {
  const estilo = cn(
    'flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl px-5 text-[17px] font-semibold shadow-sm transition active:scale-[0.99] motion-reduce:transform-none disabled:opacity-50 motion-reduce:transition-none',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pillado-green-600 focus-visible:ring-offset-2',
    // Verde 5,28:1 y naranjo 5,19:1 con letra blanca (antes 3,92:1 y 2,87:1).
    tono === 'verde' && 'bg-pillado-green-solid text-white hover:bg-pillado-green-solid-hover',
    tono === 'naranjo' && 'bg-pillado-orange-solid text-white hover:bg-pillado-orange-solid-hover',
    tono === 'rojo' && 'bg-red-600 text-white hover:bg-red-700',
    tono === 'blanco' && 'border-2 border-gray-300 bg-white text-pillado-ink hover:bg-gray-50',
    className,
  )
  if (href) return <Link href={href} className={estilo}>{children}</Link>
  return <button type={type} onClick={onClick} disabled={disabled} className={estilo}>{children}</button>
}

/** Chip de estado con palabras de taller. */
export function ChipEstado({ tono, children, className }: { tono: Tono; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-medium', TONO[tono].chip, className)}>
      {children}
    </span>
  )
}

/**
 * Estado del repuesto (v_ot_recursos_estado, MIG749) en palabras de taller.
 * El emoji es decorativo (el texto ya dice el estado): al pintarlo, envolverlo
 * con <Emoji> o aria-hidden para que el lector no lea «círculo amarillo».
 */
export const ESTADO_REPUESTO: Record<string, { texto: string; tono: Tono; emoji: string }> = {
  esperando_jefe:      { texto: 'Esperando al jefe',              tono: 'ambar',   emoji: '🟡' },
  bodega_consiguiendo: { texto: 'Bodega lo está consiguiendo',    tono: 'naranjo', emoji: '🟠' },
  listo_retirar:       { texto: 'Listo: retíralo en bodega',      tono: 'verde',   emoji: '🟢' },
  entregado:           { texto: 'Entregado',                      tono: 'gris',    emoji: '✅' },
  rechazado:           { texto: 'No aprobado',                    tono: 'rojo',    emoji: '❌' },
}

/** Emoji decorativo: el lector de pantalla lo omite. */
export function Emoji({ children, className }: { children: ReactNode; className?: string }) {
  return <span aria-hidden="true" className={className}>{children}</span>
}

/** Sección con título claro y, opcional, una acción a la derecha. */
export function Seccion({ titulo, derecha, children, className }: {
  titulo: string; derecha?: ReactNode; children: ReactNode; className?: string
}) {
  return (
    <section className={cn('space-y-3', className)}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-pillado-ink">{titulo}</h2>
        {derecha}
      </div>
      {children}
    </section>
  )
}
