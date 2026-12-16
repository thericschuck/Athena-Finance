import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthUser } from '@/lib/supabase/server'
import { parseQuery } from '@/lib/api/validate'
import { sucheInstitute } from '@/lib/data/bank-institutes'

const querySchema = z.object({ q: z.string().max(80) })

/**
 * GET /api/bank/institutes?q=<Name/Ort, BLZ oder IBAN>
 * Bankensuche fuer das Bankverbindungs-Formular (docs/bankensuche.md). Liefert { treffer, hinweis }.
 * Eine eingefuegte IBAN verlaesst den Server nicht: nur die BLZ daraus wird abgefragt, nichts gespeichert oder geloggt.
 */
export async function GET(request: Request) {
  const { user } = await getAuthUser()
  if (!user) return NextResponse.json({ error: 'Nicht eingeloggt' }, { status: 401 })

  const p = parseQuery(request, querySchema)
  if (p.response) return p.response

  return NextResponse.json(await sucheInstitute(p.data.q))
}
