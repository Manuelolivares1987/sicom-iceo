// ============================================================================
// Posible ingreso no cobrado: horas GPS vs lo cobrado — MIG768
// ----------------------------------------------------------------------------
// Espejo de rpc_estado_pago_fuga (la base calcula la lista de la pantalla).
// Por patente y mes:
//   · horas_extra_sin_cobrar: tarifa mensual/diaria con horas incluidas; el
//     GPS marca más horas que las incluidas + las extra cobradas.
//   · horas_sin_cobrar: tarifa por hora; el GPS marca más que lo cobrado
//     (trabajadas + mínimo).
//   · indisponibilidad_sin_descuento: el contrato descuenta los días M/T/F y
//     el estado de pago los cobra completos (cobro de más: lo rechazarán).
//   · equipo_sin_cobro: días en contrato sin línea en el estado de pago.
// Tolerancia 1 h. Un ajuste manual del mismo signo calla la alerta.
// Si cambia una regla, cambian las dos.
// ============================================================================

export const TOLERANCIA_HORAS = 1

export type TipoFuga = 'horas_extra_sin_cobrar' | 'horas_sin_cobrar' | 'indisponibilidad_sin_descuento' | 'equipo_sin_cobro'

export type EntradaFuga = {
  tieneLinea: boolean
  modalidad: 'mensual' | 'diaria' | 'horaria' | null
  valor: number | null              // en la moneda de la tarifa
  factorUf: number | null           // 1 si es CLP; valor UF si es UF
  horasIncluidasMes: number | null
  valorHoraExtra: number | null
  prorratea: boolean
  diasFacturables: number           // los del cálculo (origen de la línea de arriendo)
  diasMes: number
  baseDias: 'calendario' | '30'
  horasGps: number
  horasExtraCobradas: number
  horasArriendoCobradas: number     // tarifa por hora: horas trabajadas cobradas
  horasMinimoCobradas: number
  ajustePositivo: number
  ajusteNegativo: number
  descuenta: boolean
  umbralHoras: number
  diasIndisponibles: number         // días M/T/F del estado diario hoy
  tieneLineaIndisponibilidad: boolean
  diasEnContrato: number            // días facturables (A/C) del estado diario hoy
}

export type Fuga = { tipo: TipoFuga; sentido: 'no_cobrado' | 'cobrado_de_mas'; horas: number | null; dias: number | null; montoEstimado: number | null }

const r1 = (x: number) => Math.round(x * 10) / 10

export function detectarFugas(e: EntradaFuga): Fuga[] {
  const out: Fuga[] = []
  const fac = e.factorUf ?? null
  if (!e.tieneLinea) {
    if (e.diasEnContrato > 0) out.push({ tipo: 'equipo_sin_cobro', sentido: 'no_cobrado', horas: r1(e.horasGps), dias: e.diasEnContrato, montoEstimado: null })
    return out
  }
  if ((e.modalidad === 'mensual' || e.modalidad === 'diaria') && (e.horasIncluidasMes ?? 0) > 0) {
    const incl = e.prorratea && e.diasFacturables > 0 && e.diasFacturables < e.diasMes
      ? (e.horasIncluidasMes ?? 0) * e.diasFacturables / e.diasMes
      : (e.horasIncluidasMes ?? 0)
    const dif = e.horasGps - incl - e.horasExtraCobradas
    if (dif > TOLERANCIA_HORAS && e.ajustePositivo === 0) {
      out.push({ tipo: 'horas_extra_sin_cobrar', sentido: 'no_cobrado', horas: r1(dif), dias: null,
        montoEstimado: e.valorHoraExtra != null && fac != null ? Math.round(dif * e.valorHoraExtra * fac) : null })
    }
  }
  if (e.modalidad === 'horaria') {
    const dif = e.horasGps - e.horasArriendoCobradas - e.horasMinimoCobradas
    if (dif > TOLERANCIA_HORAS && e.ajustePositivo === 0) {
      out.push({ tipo: 'horas_sin_cobrar', sentido: 'no_cobrado', horas: r1(dif), dias: null,
        montoEstimado: e.valor != null && fac != null ? Math.round(dif * e.valor * fac) : null })
    }
  }
  if (e.descuenta && (e.modalidad === 'mensual' || e.modalidad === 'diaria') && e.diasIndisponibles > 0
      && e.diasIndisponibles * 24 >= e.umbralHoras && !e.tieneLineaIndisponibilidad && e.ajusteNegativo === 0) {
    const diario = e.valor == null ? null
      : e.modalidad === 'mensual' ? e.valor / (e.baseDias === '30' ? 30 : e.diasMes) : e.valor
    out.push({ tipo: 'indisponibilidad_sin_descuento', sentido: 'cobrado_de_mas', horas: null, dias: e.diasIndisponibles,
      montoEstimado: diario != null && fac != null ? -Math.round(e.diasIndisponibles * diario * fac) : null })
  }
  return out
}

export const ETIQUETA_FUGA: Record<TipoFuga, string> = {
  horas_extra_sin_cobrar: 'Horas extra sin cobrar',
  horas_sin_cobrar: 'Horas trabajadas sin cobrar',
  indisponibilidad_sin_descuento: 'Días M/T/F sin descuento (cobro de más)',
  equipo_sin_cobro: 'Equipo en contrato sin cobro',
}
