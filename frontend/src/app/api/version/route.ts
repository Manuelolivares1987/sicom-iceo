import { NextResponse } from 'next/server'

// [MIG773] Versión desplegada. La pantalla del taller la consulta cada 10 min y
// se recarga sola cuando cambia: el PC del taller no lo toca nadie.
export const dynamic = 'force-dynamic'

export function GET() {
  return NextResponse.json(
    { build: process.env.NEXT_PUBLIC_BUILD_ID || '' },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  )
}
