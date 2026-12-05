import type { Metadata, Viewport } from 'next'
import './globals.css'
import { QueryProvider } from '@/contexts/query-provider'
import { AuthProvider } from '@/contexts/auth-context'
import { ToastProvider } from '@/contexts/toast-context'
import { ConfirmProvider } from '@/contexts/confirm-context'
import { RecuperacionChunks } from '@/components/layout/recuperacion-chunks'
import { ConectividadInit } from '@/components/layout/conectividad-init'
import { PrecargaTerreno } from '@/components/layout/precarga-terreno'
import { TerrenoGlobal } from '@/components/layout/terreno-global'
import { ActualizacionApp } from '@/components/layout/actualizacion-app'
import { GuardaAlmacenamiento } from '@/components/layout/guarda-almacenamiento'
import { PuenteApp } from '@/components/layout/puente-app'
import { FuenteInter } from '@/components/layout/fuente-inter'
import { SelectorFotoGlobal } from '@/components/layout/selector-foto-global'

export const metadata: Metadata = {
  title: 'SICOM-ICEO | Pillado Empresas',
  description:
    'Sistema Integral de Control Operacional — Plataforma de gestión y monitoreo de indicadores operacionales, mantenimiento, abastecimiento y cumplimiento para operaciones industriales.',
  applicationName: 'SICOM',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'SICOM',
  },
  // Meta moderno (no deprecated). Apple sigue requiriendo apple-mobile-web-app-capable
  // que Next.js inyecta via appleWebApp arriba; mobile-web-app-capable es el equivalente
  // estandar para Chrome/Edge y reemplaza al deprecated.
  other: {
    'mobile-web-app-capable': 'yes',
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/images/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/images/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/images/icon-192.png',
    shortcut: '/images/logo_empresa_2.png',
  },
}

export const viewport: Viewport = {
  themeColor: '#00953A', // verde corporativo Pillado (manual de normas gráficas)
  width: 'device-width',
  initialScale: 1,
  // [22-11-2026] Se permite el zoom (WCAG 1.4.4): bloquearlo impedía agrandar
  // la letra a quien la necesita. Los campos usan 16 px y no hacen auto-zoom.
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="es">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body>
        <FuenteInter />
        <RecuperacionChunks />
        <ConectividadInit />
        <ActualizacionApp />
        <PuenteApp />
        <SelectorFotoGlobal />
        <GuardaAlmacenamiento>
        <QueryProvider>
          <AuthProvider>
            <PrecargaTerreno />
            <TerrenoGlobal />
            <ToastProvider><ConfirmProvider>{children}</ConfirmProvider></ToastProvider>
          </AuthProvider>
        </QueryProvider>
        </GuardaAlmacenamiento>
      </body>
    </html>
  )
}
