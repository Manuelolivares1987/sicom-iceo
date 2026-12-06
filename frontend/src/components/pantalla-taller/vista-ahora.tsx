'use client'

// ============================================================================
// Televisor del taller · vista «AHORA» (MIG774) — la vista por defecto
// ----------------------------------------------------------------------------
// Responde «qué pasa ahora y qué frena a cada camión» a 8 metros:
//  · Una fila por camión: patente a 150 px, estado en palabra de taller con
//    color + ícono (nunca solo color; paleta Okabe-Ito, apta daltónicos), qué
//    se le hace, quién (solo nombres) y qué falta.
//  · Franja de alertas FIJA arriba (máx. 4): nunca rota.
//  · Pie: plan de hoy y una meta de EQUIPO (entregas a tiempo de la semana).
//  · Ningún texto bajo 55 px en el lienzo de 1920×1080. Con esos tamaños caben
//    4-5 camiones por pantalla: si hay más, SOLO las filas pasan de página cada
//    20 s con indicador «1/2».
//  · El rojo es solo para ATRASADO: lo realmente detenido contra el plan.
// De los mecánicos solo el nombre y en qué camión están. Nada de horas,
// eficiencia, ranking, bono ni costos (decisión del dueño, 06-12-2026).
// ============================================================================

import { useEffect, useMemo, useState } from 'react'
import type { CamionAhora, EstadoAhora, PantallaAhora } from '@/lib/services/taller-actividades'

export const ALTO_CABECERA_AHORA = 92
const ALTO_ALERTA = 70
const ALTO_PIE = 80
const ALTO_FILA = 136
const SEPARACION = 10
export const PAGINA_MS = 20_000

/** Filas que caben según cuántas alertas hay (la franja nunca se esconde). */
export function filasPorPagina(nAlertas: number): number {
  const franja = Math.max(1, Math.min(4, nAlertas)) * ALTO_ALERTA
  const libre = 1080 - ALTO_CABECERA_AHORA - franja - ALTO_PIE - SEPARACION * 3
  return Math.max(1, Math.floor((libre + SEPARACION) / (ALTO_FILA + SEPARACION)))
}

type Icono = 'play' | 'pausa' | 'lupa' | 'reloj' | 'check' | 'alerta' | 'circulo'

// Okabe-Ito: se distinguen por tono Y luminosidad, y siempre van con palabra e ícono.
const ESTADO: Record<EstadoAhora, { palabra: string; fondo: string; texto: string; icono: Icono }> = {
  en_trabajo: { palabra: 'EN TRABAJO', fondo: '#56B4E9', texto: '#000', icono: 'play' },
  espera_repuesto: { palabra: 'ESPERA REPUESTO', fondo: '#E69F00', texto: '#000', icono: 'pausa' },
  espera_calidad: { palabra: 'ESPERA CALIDAD', fondo: '#CC79A7', texto: '#000', icono: 'lupa' },
  por_aprobar: { palabra: 'POR APROBAR', fondo: '#F0E442', texto: '#000', icono: 'reloj' },
  listo: { palabra: 'LISTO PARA ENTREGAR', fondo: '#009E73', texto: '#000', icono: 'check' },
  atrasado: { palabra: 'ATRASADO', fondo: '#D7191C', texto: '#fff', icono: 'alerta' },
  sin_empezar: { palabra: 'SIN EMPEZAR', fondo: '#3A3838', texto: '#fff', icono: 'circulo' },
}

function Simbolo({ tipo, tam }: { tipo: Icono; tam: number }) {
  const t = { width: tam, height: tam, viewBox: '0 0 64 64', 'aria-hidden': true as const, style: { flex: 'none' } }
  const trazo = { fill: 'none', stroke: 'currentColor', strokeWidth: 7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (tipo) {
    case 'play': return <svg {...t}><polygon points="16,8 56,32 16,56" fill="currentColor" /></svg>
    case 'pausa': return <svg {...t}><rect x="14" y="10" width="13" height="44" rx="2" fill="currentColor" /><rect x="37" y="10" width="13" height="44" rx="2" fill="currentColor" /></svg>
    case 'lupa': return <svg {...t}><circle cx="27" cy="27" r="16" {...trazo} /><line x1="39" y1="39" x2="56" y2="56" {...trazo} /></svg>
    case 'reloj': return <svg {...t}><path d="M16 8h32M16 56h32M20 8c0 14 24 18 24 24S20 42 20 56M44 8c0 14-24 18-24 24s24 10 24 24" {...trazo} /></svg>
    case 'check': return <svg {...t}><polyline points="10,34 26,50 54,16" {...trazo} strokeWidth={9} /></svg>
    case 'alerta': return <svg {...t}><path d="M32 6 60 56H4Z" {...trazo} /><line x1="32" y1="24" x2="32" y2="38" {...trazo} /><circle cx="32" cy="47" r="3.5" fill="currentColor" /></svg>
    default: return <svg {...t}><circle cx="32" cy="32" r="22" {...trazo} /></svg>
  }
}

/** «Juan Pérez Soto» → «Juan P.»: solo el nombre, que quepa a 55 px. */
export function nombreCorto(n: string): string {
  const p = n.trim().split(/\s+/)
  return p.length > 1 ? `${p[0]} ${p[1][0]}.` : p[0] ?? ''
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
const texto1 = { whiteSpace: 'nowrap' as const, overflow: 'hidden' as const, textOverflow: 'ellipsis' as const }

function Fila({ c }: { c: CamionAhora }) {
  const e = ESTADO[c.estado] ?? ESTADO.sin_empezar
  const rojo = c.estado === 'atrasado' || c.atrasado_dias != null
  const nombres = c.quien.slice(0, 3)
  const masNombres = c.quien.length - nombres.length
  const sub = c.estado === 'en_trabajo' && c.desde ? `desde ${c.desde}`
    : c.estado === 'atrasado' && c.atrasado_dias != null ? `hace ${plural(c.atrasado_dias, 'día', 'días')}` : null
  return (
    <section
      data-camion={c.patente}
      data-estado={c.estado}
      style={{
        height: ALTO_FILA, flex: 'none', display: 'grid', gridTemplateColumns: '560px 470px minmax(0,1fr)',
        background: '#232121', borderRadius: 8, overflow: 'hidden',
        borderLeft: `16px solid ${rojo ? ESTADO.atrasado.fondo : e.fondo === '#3A3838' ? '#6A6868' : e.fondo}`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', padding: '0 20px', overflow: 'hidden' }}>
        <span data-patente style={{ fontSize: 150, fontWeight: 800, lineHeight: 0.86, letterSpacing: -1, whiteSpace: 'nowrap' }}>{c.patente}</span>
      </div>
      <div style={{ background: e.fondo, color: e.texto, display: 'flex', alignItems: 'center', gap: 14, padding: '0 18px', overflow: 'hidden' }}>
        <Simbolo tipo={e.icono} tam={66} />
        <div style={{ minWidth: 0 }}>
          <div data-palabra style={{ fontSize: 58, fontWeight: 800, lineHeight: 1.02, letterSpacing: 0.5 }}>{e.palabra}</div>
          {sub && <div style={{ fontSize: 55, fontWeight: 700, lineHeight: 1.05, ...texto1 }}>{sub}</div>}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4, padding: '0 24px', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 18, fontSize: 55, lineHeight: 1.1, minWidth: 0 }}>
          <span style={{ fontWeight: 700, flex: '0 1 auto', minWidth: 120, ...texto1 }}>
            {c.trabajo ?? 'Sin trabajo definido'}{c.mas_trabajos > 0 ? ` +${c.mas_trabajos}` : ''}
          </span>
          {nombres.length > 0 && (
            <span data-quien style={{ flex: 'none', fontWeight: 600, color: '#D8D6D6', ...texto1 }}>
              {nombres.map((q, i) => (
                <span key={q.nombre}>
                  {i > 0 ? ', ' : ''}
                  {q.trabajando && <span style={{ color: '#56B4E9' }} aria-label="trabajando">▶ </span>}
                  {nombreCorto(q.nombre)}
                </span>
              ))}
              {masNombres > 0 ? ` +${masNombres}` : ''}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, fontSize: 55, lineHeight: 1.1, minWidth: 0 }}>
          {c.estado !== 'atrasado' && c.atrasado_dias != null && (
            <span style={{ flex: 'none', fontWeight: 800, color: '#fff', background: ESTADO.atrasado.fondo, padding: '0 12px', borderRadius: 6 }}>
              ATRASADO {c.atrasado_dias} d
            </span>
          )}
          {c.falta.length > 0
            ? <span data-falta style={{ fontWeight: 700, color: '#FFD27A', ...texto1 }}>{c.falta.slice(0, 2).join(' · ')}</span>
            : <span style={{ fontWeight: 600, color: '#9A9898', ...texto1 }}>Nada pendiente</span>}
        </div>
      </div>
    </section>
  )
}

const horaDe = (d: Date) => d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false })

export function VistaAhora({ datos, ahora, ultimo }: { datos: PantallaAhora | null; ahora: Date; ultimo: Date | null }) {
  const camiones = useMemo(() => datos?.camiones ?? [], [datos?.camiones])
  const alertas = (datos?.alertas ?? []).slice(0, 4)
  const porPagina = filasPorPagina(alertas.length)
  const paginas = Math.max(1, Math.ceil(camiones.length / porPagina))
  const [pagina, setPagina] = useState(0)

  // Solo las filas pasan de página, lento. Las alertas nunca rotan.
  useEffect(() => {
    if (paginas <= 1) { setPagina(0); return }
    setPagina((p) => (p >= paginas ? 0 : p))
    const t = setInterval(() => setPagina((p) => (p + 1) % paginas), PAGINA_MS)
    return () => clearInterval(t)
  }, [paginas])

  const visibles = camiones.slice(pagina * porPagina, pagina * porPagina + porPagina)
  const hoyCorto = ahora.toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '')
  const plan = datos?.plan_hoy
  const semana = datos?.semana

  return (
    <>
      <header style={{ height: ALTO_CABECERA_AHORA, flex: 'none', display: 'flex', alignItems: 'center', gap: 48, padding: '0 28px', background: '#232121', borderBottom: '6px solid #FF6A00' }}>
        <h1 style={{ margin: 0, flex: 1, minWidth: 0, fontSize: 60, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', ...texto1 }}>{datos?.nombre ?? 'Taller'}</h1>
        <div style={{ fontSize: 56, fontWeight: 700, whiteSpace: 'nowrap' }}>EN TALLER {camiones.length}</div>
        <div style={{ fontSize: 56, fontWeight: 700, color: '#D8D6D6', whiteSpace: 'nowrap' }}>{hoyCorto} · {horaDe(ahora)}</div>
        {paginas > 1 && (
          <div data-pagina aria-label={`Página ${pagina + 1} de ${paginas}`} style={{ fontSize: 56, fontWeight: 800, background: '#FFFFFF', color: '#121111', borderRadius: 8, padding: '0 16px', whiteSpace: 'nowrap' }}>
            {pagina + 1}/{paginas}
          </div>
        )}
      </header>

      <div data-alertas style={{ flex: 'none', marginTop: SEPARACION, display: 'flex', flexDirection: 'column', padding: '0 24px', gap: 0 }}>
        {alertas.length === 0 ? (
          <div style={{ height: ALTO_ALERTA, display: 'flex', alignItems: 'center', gap: 18, padding: '0 20px', fontSize: 56, fontWeight: 700, color: '#7FD8B6' }}>
            <Simbolo tipo="check" tam={56} />Sin alertas
          </div>
        ) : alertas.map((a) => (
          <div key={a.tipo} data-alerta={a.tipo} style={{ height: ALTO_ALERTA, display: 'flex', alignItems: 'center', gap: 18, padding: '0 20px', fontSize: 56, fontWeight: 800, color: '#F0E442', background: '#2B2600', borderLeft: '12px solid #F0E442', borderBottom: '2px solid #121111' }}>
            <Simbolo tipo="alerta" tam={56} />
            <span style={{ color: '#fff', ...texto1 }}>{a.texto}</span>
          </div>
        ))}
      </div>

      <main style={{ flex: 1, minHeight: 0, marginTop: SEPARACION, display: 'flex', flexDirection: 'column', gap: SEPARACION, padding: '0 24px', overflow: 'hidden' }}>
        {visibles.map((c) => <Fila key={c.patente} c={c} />)}
        {datos && camiones.length === 0 && (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 64, fontWeight: 700, color: '#D8D6D6' }}>No hay camiones en el taller.</div>
        )}
      </main>

      <footer style={{ height: ALTO_PIE, flex: 'none', marginTop: SEPARACION, display: 'flex', alignItems: 'center', gap: 48, padding: '0 28px', background: '#232121', borderTop: '2px solid #4A4848', fontSize: 56, fontWeight: 700 }}>
        <span data-plan style={texto1}>
          Plan de hoy: {plural(plan?.trabajos ?? 0, 'trabajo', 'trabajos')} · {plural(plan?.terminados ?? 0, 'terminado', 'terminados')}
        </span>
        <span data-meta style={{ color: '#7FD8B6', ...texto1 }}>
          {semana && semana.terminados > 0
            ? `Semana: ${semana.a_tiempo} de ${semana.terminados} a tiempo`
            : 'Semana: sin entregas aún'}
        </span>
        {ultimo && (
          <span title={`Datos de las ${horaDe(ultimo)}`} style={{ marginLeft: 'auto', color: '#BDBBBB', whiteSpace: 'nowrap' }}>✓ {horaDe(ultimo)}</span>
        )}
      </footer>
    </>
  )
}
