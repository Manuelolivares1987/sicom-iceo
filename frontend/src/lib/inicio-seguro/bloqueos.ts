// Qué le falta a cada punto de bloqueo del Inicio Seguro, campo por campo.
// 16-12-2026 (faena): con las 4 fotos puestas y el punto sin escribir, la app
// decía «faltan los bloqueos con sus 2 fotos» y nadie entendía qué corregir.

export type BloqueoLocal = { energia: string; punto: string; fotoBloqueo?: string; fotoCero?: string }
export type CampoBloqueo = 'punto' | 'fotoBloqueo' | 'fotoCero'
export type FaltanteBloqueo = { indice: number; campo: CampoBloqueo; texto: string }

const TEXTO: Record<CampoBloqueo, string> = {
  punto: 'escribir dónde está el bloqueo',
  fotoBloqueo: 'foto del candado y tarjeta',
  fotoCero: 'foto de energía cero (medición)',
}

export function faltantesBloqueos(bloqueos: BloqueoLocal[]): FaltanteBloqueo[] {
  return bloqueos.flatMap((x, indice) =>
    (['punto', 'fotoBloqueo', 'fotoCero'] as const)
      .filter((campo) => !x[campo]?.trim())
      .map((campo) => ({ indice, campo, texto: `${bloqueos.length > 1 ? `bloqueo ${indice + 1}: ` : ''}${TEXTO[campo]}` })))
}
