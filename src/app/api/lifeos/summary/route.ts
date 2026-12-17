import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkCronAuth } from '@/lib/api/cron-auth'
import { baueZusammenfassung, LIFEOS_MAX_REMINDERS } from '@/lib/lifeos/zusammenfassung'

export const dynamic = 'force-dynamic'

/**
 * GET /api/lifeos/summary — Zusammenfassung für lifeos (nur lesen).
 *
 * Auth: `Authorization: Bearer <LIFEOS_SUMMARY_TOKEN>`, eigenes Token (nicht CRON_SECRET), Vergleich in konstanter Zeit, fail-closed.
 * Der Nutzer steht fest in `LIFEOS_SUMMARY_USER_ID` (kein Parameter, kein Zugriff auf andere Nutzer oder Haushalte).
 * Inhalt: siehe src/lib/lifeos/zusammenfassung.ts — Gesamtzahlen und Erinnerungen aus festen Regeln, keine Konten oder Buchungen.
 * Fehler nach außen ohne Interna.
 */
export async function GET(req: NextRequest) {
  const auth = checkCronAuth(req.headers.get('authorization'), process.env.LIFEOS_SUMMARY_TOKEN)
  const userId = process.env.LIFEOS_SUMMARY_USER_ID
  if (auth === 'unconfigured' || !userId) return NextResponse.json({ error: 'nicht eingerichtet' }, { status: 503 })
  if (auth === 'unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const supabase = createAdminClient()
  const seit = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10)
  const [snaps, monat, hinweise] = await Promise.all([
    supabase.from('net_worth_snapshots').select('snapshot_date, net_worth, total_assets, total_debts').eq('user_id', userId).gte('snapshot_date', seit).order('snapshot_date', { ascending: false }),
    supabase.from('monthly_finance_summary').select('month, total_income, total_expenses').eq('user_id', userId).order('month', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('insights').select('id, type, severity, title, payload, created_at').eq('user_id', userId).eq('type', 'reminder').is('dismissed_at', null).order('created_at', { ascending: false }).limit(LIFEOS_MAX_REMINDERS),
  ])
  if (snaps.error || monat.error || hinweise.error) {
    console.error('lifeos/summary: Abfrage fehlgeschlagen', snaps.error?.code ?? monat.error?.code ?? hinweise.error?.code)
    return NextResponse.json({ error: 'Abfrage fehlgeschlagen' }, { status: 500 })
  }
  const body = baueZusammenfassung(new Date(), snaps.data ?? [], monat.data ?? null, hinweise.data ?? [])
  return NextResponse.json(body, { headers: { 'cache-control': 'no-store' } })
}
