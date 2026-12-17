// Dónde se puede avisar de una versión nueva y dónde se puede aplicar sola.
// 16-12-2026 (faena): el aviso iba fijo abajo, sin cerrar, y tapaba «Guardar
// avance» y «Cerrar (cumplida)» en pleno servicio.

/** Portadas de terreno: solo listas, sin nada a medio llenar. */
const PORTADAS = ['/m/', '/m/enex/', '/m/calama/', '/m/franke/', '/m/prevencion/']
/**
 * Portadas donde además se trabaja (formulario, o fotos: la cámara esconde la
 * app y recargar al volver botaría la foto). Se avisa, pero nunca se aplica sola.
 */
const PORTADAS_CON_FORMULARIO = ['/m/taller/', '/m/romeral/', '/m/franke-venta/']

const conBarra = (p: string) => (p.endsWith('/') ? p : `${p}/`)

export type LugarAviso = 'arriba' | 'flotante' | 'ninguno'

/** Terreno: arriba, dentro de la página y solo en la portada. Oficina: flotante, se puede cerrar. */
export function lugarAviso(pathname: string): LugarAviso {
  const p = conBarra(pathname)
  if (!p.startsWith('/m/')) return 'flotante'
  return PORTADAS.includes(p) || PORTADAS_CON_FORMULARIO.includes(p) ? 'arriba' : 'ninguno'
}

/** Al volver a la app: ¿se puede recargar sin que nadie pierda nada? */
export function puedeAplicarSola(pathname: string, estado: { escribio: boolean; dialogoAbierto: boolean }): boolean {
  return PORTADAS.includes(conBarra(pathname)) && !estado.escribio && !estado.dialogoAbierto
}
