'use client'

// El mismo formulario, desde la oficina: sube directo (con señal) y, si el cupo
// era «Camión por asignar», primero anota la patente.

import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/contexts/toast-context'
import { esPdf, fotosAPdf } from '@/lib/enex-certificado'
import { cerrarConCertificado, subirCertificadoFirmado, terrenoCamion, type EnexPanelRow } from '@/lib/services/enex'
import { CertificadoFirmadoModal, type DatosCertificado } from './certificado-firmado'

export function CertificadoFirmadoPanel({ row, onClose, onDone }: { row: EnexPanelRow; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const qc = useQueryClient()

  async function guardar(d: DatosCertificado) {
    const pdf = d.archivos.length === 1 && esPdf(d.archivos[0]) ? d.archivos[0] : await fotosAPdf(d.archivos)
    const url = await subirCertificadoFirmado(pdf, row.programacion_id, d.fecha)
    if (row.es_comodin) await terrenoCamion({ programacionId: row.programacion_id, patente: d.patente.replace(/[^A-Za-z0-9]/g, '') })
    await cerrarConCertificado({ programacionId: row.programacion_id, url, fecha: d.fecha, firmante: d.firmante,
      ejecutor: d.ejecutor, reemplazar: row.cumplida })
    toast.success('Certificado guardado: la calibración quedó cumplida')
    qc.invalidateQueries({ queryKey: ['enex-informes'] })
    onDone()
  }

  return (
    <CertificadoFirmadoModal titulo={row.instalacion} fechaInicial={row.fecha_ejecucion ?? row.fecha_programada}
                             ejecutorInicial={row.ejecutor} firmanteInicial={row.firmante_mandante_nombre}
                             pedirPatente={!!row.es_comodin} reemplaza={row.cumplida} onGuardar={guardar} onClose={onClose} />
  )
}
