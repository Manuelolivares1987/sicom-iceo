// ============================================================================
// [MIG779] Compras del mantenimiento preventivo
// ----------------------------------------------------------------------------
// Junta los repuestos de todas las visitas proyectadas, reparte el stock en
// orden de fecha y dice cuánto pedir y ANTES DE CUÁNDO:
//   fecha de la visita − días que demora en llegar − margen.
// Los lubricantes se piden por litros y se compran por envase (balde, tambor).
// ============================================================================

import {
  MARGEN_DIAS, diasEntre, sumarDias,
  type Proyeccion, type RepuestoPrev, type UltimaCompra,
} from '@/lib/proyeccion-preventiva'

export type Urgencia = 'ya' | 'semana' | 'mes' | 'despues'
export type UsoRepuesto = { activoId: string; patente: string; fecha: string; cantidad: number }
export type LineaCompra = {
  clave: string; rep: RepuestoPrev
  usos: UsoRepuesto[]
  /** En la unidad del programa (litros, kilos, unidades). */
  necesita: number; stock: number; falta: number
  /** Parte del stock que se llevan antes los camiones que no son de esta zona. */
  paraOtros: number
  /** Lo espera un camión con la mantención vencida: va primero. */
  paraVencida: boolean
  /** En envases de compra; igual a `falta` cuando no hay envase. */
  comprar: number
  pedirAntes: string | null; urgencia: Urgencia | null
  ultimaCompra: UltimaCompra | null; costo: number | null
}
export type PorConfirmar = { clave: string; rep: RepuestoPrev; motivo: string; usos: UsoRepuesto[] }
export type PlanCompras = { lineas: LineaCompra[]; porConfirmar: PorConfirmar[]; visitas: number }

const DIAS_SEMANA = 7
const DIAS_MES = 30

export const claveDe = (r: RepuestoPrev) =>
  r.cod_softland ?? r.producto_codigo ?? (r.n_parte ? `np:${r.n_parte.toUpperCase()}` : `d:${r.descripcion.toLowerCase()}`)

/** Huaipes, muestras de laboratorio y similares no se compran como repuesto. */
const esRepuesto = (r: RepuestoPrev) => r.unidad !== 'muestra' && r.unidad !== 'lote'

const red = (n: number) => Math.round(n * 100) / 100

export function urgenciaDe(pedirAntes: string, hoy: string): Urgencia {
  const d = diasEntre(hoy, pedirAntes)
  if (d <= 0) return 'ya'
  if (d <= DIAS_SEMANA) return 'semana'
  return d <= DIAS_MES ? 'mes' : 'despues'
}

/**
 * `incluir` deja solo lo de una zona. El stock igual se reparte entre toda la
 * flota en orden de fecha: si no, cada zona contaría como suyo el mismo filtro.
 */
export function planDeCompras(
  proyecciones: Proyeccion[], compras: UltimaCompra[], hoy: string, horizonteDias: number,
  incluir: (p: Proyeccion) => boolean = () => true,
): PlanCompras {
  const vencidos = new Set(proyecciones.filter((p) => p.situacion === 'vencida').map((p) => p.equipo.activo_id))
  const incluidos = new Set(proyecciones.filter(incluir).map((p) => p.equipo.activo_id))
  const limite = sumarDias(hoy, horizonteDias)
  const precio = new Map(compras.map((c) => [c.cod, c]))
  const firmes = new Map<string, { rep: RepuestoPrev; usos: UsoRepuesto[] }>()
  const dudosas = new Map<string, PorConfirmar>()
  let visitas = 0

  for (const p of proyecciones) {
    for (const v of p.visitas) {
      if (v.fecha > limite) break
      const propio = incluidos.has(p.equipo.activo_id)
      if (propio) visitas++
      for (const { rep, estado, motivo } of v.operaciones.flatMap((o) => o.repuestos)) {
        if (!esRepuesto(rep) || estado === 'comprado') continue
        const uso = {
          activoId: p.equipo.activo_id, patente: p.equipo.patente ?? p.equipo.codigo ?? '—',
          fecha: v.fecha, cantidad: Number(rep.cantidad),
        }
        const clave = claveDe(rep)
        if (estado === 'confirmar') {
          if (!propio) continue
          const k = `${clave}|${motivo}`
          const x = dudosas.get(k) ?? { clave: k, rep, motivo: motivo ?? '', usos: [] }
          dudosas.set(k, { ...x, usos: [...x.usos, uso] })
        } else {
          const x = firmes.get(clave) ?? { rep, usos: [] }
          // La descripción que se muestra es la del uso principal (mayor cantidad).
          firmes.set(clave, { rep: rep.cantidad > x.rep.cantidad ? rep : x.rep, usos: [...x.usos, uso] })
        }
      }
    }
  }

  const propias = Array.from(firmes).filter(([, x]) => x.usos.some((u) => incluidos.has(u.activoId)))
  const lineas = propias.map(([clave, { rep, usos }]): LineaCompra => {
    const envase = Number(rep.contenido_envase) || 1
    const enFecha = [...usos].sort((a, b) => a.fecha.localeCompare(b.fecha))
    const stock = red(Number(rep.stock_total ?? 0) * envase)
    let queda = stock
    const repartido = enFecha.map((u) => {
      const cubre = Math.min(queda, u.cantidad)
      queda = red(queda - cubre)
      return { u, cubre, falta: red(u.cantidad - cubre), propio: incluidos.has(u.activoId) }
    })
    const propios = repartido.filter((x) => x.propio)
    const necesita = red(propios.reduce((s, x) => s + x.u.cantidad, 0))
    const falta = red(propios.reduce((s, x) => s + x.falta, 0))
    const paraOtros = red(repartido.filter((x) => !x.propio).reduce((s, x) => s + x.cubre, 0))
    // La primera visita que el stock ya no alcanza a cubrir fija la fecha.
    const sinCubrir = propios.find((x) => x.falta > 0)?.u
    const pedirAntes = sinCubrir ? sumarDias(sinCubrir.fecha, -(rep.dias_entrega + MARGEN_DIAS)) : null
    const ultima = rep.cod_softland ? precio.get(rep.cod_softland) ?? null : null
    const comprar = falta > 0 ? Math.ceil(falta / envase - 1e-9) : 0
    return {
      clave, rep, usos: propios.map((x) => x.u), necesita, stock, falta, paraOtros, comprar,
      paraVencida: propios.some((x) => x.falta > 0 && x.u.fecha <= hoy && vencidos.has(x.u.activoId)), pedirAntes,
      urgencia: pedirAntes ? urgenciaDe(pedirAntes, hoy) : null,
      ultimaCompra: ultima, costo: ultima ? ultima.precio * comprar : null,
    }
  })

  return {
    visitas,
    lineas: lineas.sort((a, b) => Number(b.paraVencida) - Number(a.paraVencida)
      || (a.pedirAntes ?? '9').localeCompare(b.pedirAntes ?? '9')
      || a.rep.descripcion.localeCompare(b.rep.descripcion)),
    porConfirmar: Array.from(dudosas.values()).sort((a, b) =>
      (a.usos[0]?.fecha ?? '').localeCompare(b.usos[0]?.fecha ?? '')),
  }
}

/** Fecha límite para pedir los repuestos de la próxima visita de un equipo. */
export function pedirAntesDeVisita(p: Proyeccion, plan: PlanCompras): { faltan: number; pedirAntes: string | null } {
  const v = p.visitas[0]
  if (!v) return { faltan: 0, pedirAntes: null }
  const porClave = new Map(plan.lineas.map((l) => [l.clave, l]))
  const faltantes = v.operaciones.flatMap((o) => o.repuestos)
    .filter((r) => r.estado === 'comprar' && esRepuesto(r.rep))
    .filter((r) => {
      const l = porClave.get(claveDe(r.rep))
      if (!l) return true
      // Hasta el último uso de esta visita: un mismo aceite puede ir a la caja y al diferencial.
      const hasta = l.usos.map((u) => u.activoId === p.equipo.activo_id && u.fecha === v.fecha).lastIndexOf(true)
      return l.usos.slice(0, hasta + 1).reduce((s, u) => s + u.cantidad, 0) > l.stock + 1e-6
    })
  if (!faltantes.length) return { faltan: 0, pedirAntes: null }
  const dias = Math.max(...faltantes.map((r) => r.rep.dias_entrega)) + MARGEN_DIAS
  return { faltan: new Set(faltantes.map((r) => claveDe(r.rep))).size, pedirAntes: sumarDias(v.fecha, -dias) }
}
