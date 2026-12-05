import SugerenciaWidget from '@/components/sugerencias/sugerencia-widget'
import { SalidaTerrenoPrevencion } from '@/components/prevencion/salida-terreno'
import { EnvioAutomaticoInspecciones } from '@/components/prevencion/envio-automatico-inspecciones'
import { EnvioAutomaticoEpp } from '@/components/prevencion/envio-automatico-epp'

export default function PrevencionMobileLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-screen max-w-[480px] bg-gray-50">
      {children}
      {/* El supervisor que carga sus RIT en el teléfono es quien mejor sabe si
          la pantalla le sirve o le estorba. */}
      <SugerenciaWidget />
      {/* Cerrar sesión para todos; «Volver al panel» sólo para quien tiene panel. */}
      <SalidaTerrenoPrevencion />
      {/* [21-11-2026] Las inspecciones APR se envían solas al haber señal. */}
      <EnvioAutomaticoInspecciones />
      {/* [MIG750] Las entregas de EPP guardadas sin señal también. */}
      <EnvioAutomaticoEpp />
    </div>
  )
}
