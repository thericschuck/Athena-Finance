import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthUser } from '@/lib/supabase/server'
import { parseParams } from '@/lib/api/validate'
import { uuid } from '@/lib/api/schemas'
import { testeBankverbindung } from '@/lib/fints/connection-test'

// Stufe 2 kann auf eine Freigabe in der Banking-App warten (wie der manuelle Sync).
export const maxDuration = 300

const paramsSchema = z.object({ id: uuid })

/**
 * POST /api/bank/connections/:id/test
 * Testet EINE eigene Bankverbindung (Server/BLZ, dann Login + Kontenliste), ohne Buchungen zu importieren.
 * Siehe src/lib/fints/connection-test.ts. Fremde Verbindungen gibt es fuer den Nutzer nicht (Abfrage mit user_id).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user } = await getAuthUser()
  if (!user) return NextResponse.json({ error: 'Nicht eingeloggt' }, { status: 401 })

  const p = parseParams(await params, paramsSchema)
  if (p.response) return p.response

  try {
    const ergebnis = await testeBankverbindung(user.id, p.data.id, new URL(request.url).origin)
    return NextResponse.json(ergebnis)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Verbindungstest fehlgeschlagen'
    return NextResponse.json({ error: msg }, { status: msg === 'Bankverbindung nicht gefunden.' ? 404 : 500 })
  }
}
