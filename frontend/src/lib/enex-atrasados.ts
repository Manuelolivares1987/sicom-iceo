// Servicios ENEX de días anteriores que siguen abiertos en el período.
type Servicio = { fecha_programada: string | null; cumplida: boolean; estado: string | null; por_reprogramar_motivo?: string | null }

export function resumenAtrasados(servicios: Servicio[], hoyISO: string) {
  const abiertos = servicios.filter((s) => !s.cumplida && !s.por_reprogramar_motivo && s.fecha_programada && hoyISO && s.fecha_programada.slice(0, 10) < hoyISO)
  // Ejecutado sin firma del mandante: el trabajo está hecho, falta cerrarlo.
  const porFirmar = abiertos.filter((s) => s.estado === 'ejecutada').length
  const sinHacer = abiertos.length - porFirmar
  const partes = [
    sinHacer > 0 && `${sinHacer} ${sinHacer === 1 ? 'servicio atrasado' : 'servicios atrasados'}`,
    porFirmar > 0 && `${porFirmar} ${porFirmar === 1 ? 'espera' : 'esperan'} firma`,
  ].filter(Boolean)
  return {
    total: abiertos.length, sinHacer, porFirmar, titulo: partes.join(' · '),
    masAntigua: abiertos.map((s) => s.fecha_programada!.slice(0, 10)).sort()[0] ?? null,
  }
}
