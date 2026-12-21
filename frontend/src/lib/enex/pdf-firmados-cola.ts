// Cola de PDF firmados por armar (21-12-2026): de a uno, sin repetir en la
// misma sesión los que ya fallaron, para no trabar el navegador.

export function siguienteFirmadoSinPdf<T extends { ejecucion_id: string }>(
  pendientes: readonly T[], intentados: ReadonlySet<string>,
): T | null {
  return pendientes.find((p) => !intentados.has(p.ejecucion_id)) ?? null
}
