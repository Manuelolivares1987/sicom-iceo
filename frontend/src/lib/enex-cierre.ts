// Qué le falta a un servicio ENEX para poder cerrarse, todo junto y con nombre.
// 17-12-2026 (EDS Encuentro): el botón «Cerrar» quedaba gris sin decir por qué
// y los avisos salían de a uno, así que en faena «la app no dejaba cerrar».

export type CodigoFaltante =
  | 'patente' | 'hoja_papel' | 'dato_servicio' | 'sin_actividad' | 'fotos' | 'dato' | 'detalle_no_ok' | 'retiro_bloqueos' | 'firma_mandante'

export type FaltanteCierre = { codigo: CodigoFaltante; texto: string; itemId?: string }

export type ActividadCierre = {
  id: string
  descripcion: string
  /** Fotos exigidas que no están. */
  faltaAntes: boolean
  faltaDespues: boolean
  /** Trabajada pero sin resultado, medición o anotación. */
  faltaDato: boolean
  /** NO OK sin decir qué se encontró. */
  faltaDetalle: boolean
}

export type DatosCierre = {
  faltaPatente: boolean
  faltaHojaPapel: boolean
  /** Actividades de la pauta trabajadas (el encabezado no cuenta). */
  actividadesTrabajadas: number
  actividades: ActividadCierre[]
  faltaRetiro: boolean
  faltaFirma: boolean
  /** [MIG790] Datos obligatorios del encabezado en blanco (OT de emergencia). */
  datosFaltantes?: { id: string; descripcion: string }[]
}

const LARGO_DESCRIPCION = 60
const corta = (s: string) => (s.length > LARGO_DESCRIPCION ? `${s.slice(0, LARGO_DESCRIPCION).trimEnd()}…` : s)

function deActividad(a: ActividadCierre): FaltanteCierre[] {
  const nombre = `«${corta(a.descripcion)}»`
  const fotos = a.faltaAntes && a.faltaDespues ? 'las fotos del antes y del después'
    : a.faltaAntes ? 'la foto del antes' : a.faltaDespues ? 'la foto del después' : null
  return [
    ...(fotos ? [{ codigo: 'fotos' as const, itemId: a.id, texto: `${nombre}: falta ${fotos}`.replace('falta las', 'faltan las') }] : []),
    ...(a.faltaDetalle ? [{ codigo: 'detalle_no_ok' as const, itemId: a.id, texto: `${nombre}: describe qué encontraste (NO OK)` }]
      : a.faltaDato ? [{ codigo: 'dato' as const, itemId: a.id, texto: `${nombre}: falta marcar el resultado` }] : []),
  ]
}

/** En el orden en que aparece en la pantalla, de arriba hacia abajo. */
export function faltantesCierre(d: DatosCierre): FaltanteCierre[] {
  return [
    ...(d.faltaPatente ? [{ codigo: 'patente' as const, texto: 'Falta la patente del camión calibrado' }] : []),
    ...(d.datosFaltantes ?? []).map((x) => ({ codigo: 'dato_servicio' as const, itemId: x.id, texto: `Falta llenar «${corta(x.descripcion)}»` })),
    ...(d.faltaHojaPapel ? [{ codigo: 'hoja_papel' as const, texto: 'Falta la foto de la hoja de calibración en papel' }]
      : d.actividadesTrabajadas === 0
        ? [{ codigo: 'sin_actividad' as const, texto: 'No hay ninguna actividad de la pauta marcada: llenar los datos del servicio no basta' }] : []),
    ...d.actividades.flatMap(deActividad),
    ...(d.faltaRetiro ? [{ codigo: 'retiro_bloqueos' as const, texto: 'Falta la foto del retiro de bloqueos antes de cerrar' }] : []),
    ...(d.faltaFirma ? [{ codigo: 'firma_mandante' as const, texto: 'Falta la firma del mandante: firma y toca «Guardar firma»' }] : []),
  ]
}

/** Para mandarlo a firmar a distancia falta lo mismo, menos la firma de ENEX. */
export const faltantesParaFirma = (f: FaltanteCierre[]): FaltanteCierre[] => f.filter((x) => x.codigo !== 'firma_mandante')
