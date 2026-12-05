'use client'

import { IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { leerSesionPersistida, leerIdentidadEquipo } from '@/lib/supabase'
import { estaEnLinea } from '@/lib/conectividad'
import {
  escucharConsultas, fijarUsuarioConsultas, pedirAlmacenamientoPersistente, restaurarConsultas,
  MAX_EDAD_CONSULTAS_MS,
} from '@/lib/offline/consultas-persistentes'

export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60 * 1000, // 5 minutes
            retry: 1,
            refetchOnWindowFocus: false,
            // [Ola 0 offline 05-12-2026] Lo consultado se guarda en el equipo
            // 7 días (lib/offline/consultas-persistentes): tiene que vivir en
            // memoria lo mismo, o se bota antes de que alguien lo vuelva a ver.
            gcTime: MAX_EDAD_CONSULTAS_MS,
            // 'online' (el de fábrica) dejaba la consulta «en pausa» sin señal y
            // sin datos = ruedita eterna. 'offlineFirst' intenta igual una vez
            // (el SW o la caché pueden contestar) y muestra lo guardado.
            networkMode: 'offlineFirst',
          },
          mutations: {
            networkMode: 'offlineFirst',
          },
        },
      })
  )
  // Mientras se lee lo guardado, las consultas esperan (no disparan ni muestran
  // «vacío»). Igual en el servidor y en el primer render: no hay desfase.
  const [restaurando, setRestaurando] = useState(true)

  useEffect(() => {
    let cancelado = false
    // La sesión puede haberse perdido con mala señal; el equipo sigue siendo de
    // esa persona (identidad del equipo) y sus datos guardados también.
    fijarUsuarioConsultas(leerSesionPersistida()?.user.id ?? leerIdentidadEquipo()?.id ?? null)
    const dejar = escucharConsultas(queryClient)
    void pedirAlmacenamientoPersistente()
    // Si IndexedDB se cuelga, no se deja la pantalla esperando.
    const limite = setTimeout(() => { if (!cancelado) setRestaurando(false) }, 3000)
    void restaurarConsultas(queryClient).finally(() => {
      // Lo restaurado se MUESTRA de inmediato, pero con señal se vuelve a pedir:
      // trae su fecha de cuando se guardó y, si es de hace segundos (recargar la
      // página), contaba como «fresco» y no se pedía de nuevo. El invalidate de
      // auth-context (nadie → alguien) no alcanza: si la sesión se lee antes de
      // que IndexedDB conteste, invalida una caché vacía y lo restaurado llega
      // después. «Hoy en bodega» seguía mostrando vales ya entregados.
      if (!cancelado && estaEnLinea()) void queryClient.invalidateQueries()
      clearTimeout(limite)
      if (!cancelado) setRestaurando(false)
    })
    return () => { cancelado = true; clearTimeout(limite); dejar() }
  }, [queryClient])

  return (
    <QueryClientProvider client={queryClient}>
      <IsRestoringProvider value={restaurando}>{children}</IsRestoringProvider>
    </QueryClientProvider>
  )
}
