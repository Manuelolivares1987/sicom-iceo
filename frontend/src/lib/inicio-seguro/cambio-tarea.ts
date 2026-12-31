// Saltar el Inicio Seguro tras un cambio de tarea (Manuel, 31-12-2026): se puede
// con un motivo y sin esperar el visto bueno de Hersaly. Queda registrado quién,
// cuándo y por qué. Solo aplica donde el Inicio Seguro ya era opcional; una OT de
// emergencia no es un cambio de tarea.

export const MIN_MOTIVO_SALTO = 10

type Servicio = { programacion_id: string; tipo_servicio: string; origen?: string | null }

// Un servicio ya planificado que se abre desde «Cambio de programa» conserva
// origen 'plan': se anota en el teléfono que llegó por un cambio.
const clave = (id: string) => `enex-cambio-tarea:${id}`

export function marcarCambioTarea(programacionId: string): void {
  try { localStorage.setItem(clave(programacionId), '1') } catch { /* sin almacenamiento */ }
}

const marcado = (id: string): boolean => {
  try { return localStorage.getItem(clave(id)) === '1' } catch { return false }
}

export function vieneDeCambioTarea(s: Servicio): boolean {
  if (s.tipo_servicio === 'ot_emergencia') return false
  return s.origen === 'terreno' || s.origen === 'cambio_esm' || marcado(s.programacion_id)
}

export const motivoSaltoValido = (motivo: string): boolean => motivo.trim().length >= MIN_MOTIVO_SALTO
