// [MIG744] Severidad de NC en 3 niveles. Se guarda en la columna existente:
// critica = Crítica, alta = Mayor, media = Menor ('baja' se fundió en Menor).
// El mecánico o el sistema proponen; Calidad confirma (severidad_confirmada).

export type SeveridadNC = 'critica' | 'alta' | 'media'

export const SEVERIDAD_OPCIONES: Array<{ value: SeveridadNC; label: string; ayuda: string }> = [
  { value: 'critica', label: 'Crítica', ayuda: 'Frenos, dirección, combustible, estructura, seguridad. No se difiere y bloquea operativo.' },
  { value: 'alta', label: 'Mayor', ayuda: 'Afecta la operación o el cliente lo nota. Se corrige antes de la salida.' },
  { value: 'media', label: 'Menor', ayuda: 'Estética o comodidad. Puede diferirse con plazo.' },
]

export function severidadLabel(sev: string | null | undefined): string {
  switch (sev) {
    case 'critica': return 'Crítica'
    case 'alta': return 'Mayor'
    case 'media':
    case 'baja': return 'Menor'
    default: return sev ?? '—'
  }
}
