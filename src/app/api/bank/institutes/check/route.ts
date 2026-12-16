import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthUser } from '@/lib/supabase/server'
import { parseBody } from '@/lib/api/validate'
import { ladeInstitut } from '@/lib/data/bank-institutes'
import { checkFintsServer } from '@/lib/fints/server-check'

const bodySchema = z.object({ blz: z.string().regex(/^\d{8}$/, 'BLZ: 8 Ziffern') })

/**
 * POST /api/bank/institutes/check { blz }
 * Anonymer FinTS-Dialog gegen das gewaehlte Institut, BEVOR Zugangsdaten eingegeben werden (kein PIN, kein Sperrrisiko).
 * Die URL kommt aus bank_institutes, nie aus dem Request: die Route kann so keine beliebigen Adressen ansprechen.
 */
export async function POST(request: Request) {
  const { user } = await getAuthUser()
  if (!user) return NextResponse.json({ error: 'Nicht eingeloggt' }, { status: 401 })

  const p = await parseBody(request, bodySchema)
  if (p.response) return p.response

  const institut = await ladeInstitut(p.data.blz)
  if (!institut?.fintsUrl) return NextResponse.json({ error: 'Für diese Bank ist keine FinTS-Adresse bekannt.' }, { status: 404 })

  const productId = process.env.FINTS_PRODUCT_ID?.trim()
  if (!productId) return NextResponse.json({ error: 'FINTS_PRODUCT_ID ist auf dem Server nicht gesetzt.' }, { status: 500 })

  const r = await checkFintsServer(institut.fintsUrl, institut.fintsBlz ?? institut.blz, productId)
  return NextResponse.json({ ok: r.ok, bankName: r.bankName, fehler: r.fehler })
}
