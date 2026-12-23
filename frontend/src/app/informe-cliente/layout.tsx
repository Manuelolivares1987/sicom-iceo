import type { Metadata } from 'next'

// Lo que muestra WhatsApp al pegar el enlace. No se indexa en buscadores.
export const metadata: Metadata = {
  title: 'Informe de salida a arriendo | Pillado Empresas',
  description: 'Revisión del equipo con su registro fotográfico.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default function InformeClienteLayout({ children }: { children: React.ReactNode }) {
  return children
}
