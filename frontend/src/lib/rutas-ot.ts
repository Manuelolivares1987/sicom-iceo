// [Ola 1 offline 05-12-2026] Ruta del detalle de una OT en el panel.
// Se usa la página fija /dashboard/ordenes-trabajo/ver/?id=… (abre sin señal);
// /dashboard/ordenes-trabajo/<id>/ sigue funcionando para enlaces viejos.
export const RUTA_VER_OT = '/dashboard/ordenes-trabajo/ver/'

export function rutaDetalleOT(id: string): string {
  return `${RUTA_VER_OT}?id=${encodeURIComponent(id)}`
}
