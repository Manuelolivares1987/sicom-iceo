import type { Metadata } from 'next'

// [MIG773] El token va en la ruta: que no salga en el Referer hacia ningún otro
// sitio y que ningún buscador la indexe.
export const metadata: Metadata = {
  title: 'Pantalla del taller · SICOM',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
}

export default function PantallaTallerLayout({ children }: { children: React.ReactNode }) {
  return children
}
