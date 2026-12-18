/**
 * Zusammenfassung für lifeos (persönliches Lebenssystem, holt sie einmal am Tag ab). Reiner Kern ohne next/supabase, damit er im
 * node:test-Lauf ladbar ist. Bewusst sparsam: nur Gesamtzahlen und die offenen Erinnerungen aus festen Regeln (Typ `reminder`, kein
 * Bank-Freitext, kein LLM-Text). Keine Konten, keine IBAN, keine Buchungen, keine einzelnen Positionen.
 */
export const LIFEOS_SUMMARY_VERSION = 1
export const LIFEOS_MAX_REMINDERS = 20

export interface SnapshotZeile {
  snapshot_date: string
  net_worth: number | string | null
  total_assets: number | string | null
  total_debts: number | string | null
}
export interface MonatZeile {
  month: string
  total_income: number | string | null
  total_expenses: number | string | null
}
export interface HinweisZeile {
  id: string
  type: string
  severity: string
  title: string
  payload: unknown
  created_at: string
}

export interface LifeosZusammenfassung {
  version: typeof LIFEOS_SUMMARY_VERSION
  stand: string
  vermoegen: { datum: string; netto: number; brutto: number; schulden: number; netto30TageVorher: number | null } | null
  monat: { monat: string; einnahmen: number; ausgaben: number } | null
  erinnerungen: { schluessel: string; stufe: 'info' | 'warning'; titel: string; seit: string }[]
}

const zahl = (v: number | string | null | undefined): number => {
  const n = typeof v === 'number' ? v : Number(v ?? 0)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0
}

/** Baut die Zusammenfassung. `snapshots` absteigend nach Datum, die erste Zeile ist der aktuelle Stand. */
export function baueZusammenfassung(jetzt: Date, snapshots: SnapshotZeile[], monat: MonatZeile | null, hinweise: HinweisZeile[]): LifeosZusammenfassung {
  const aktuell = snapshots[0] ?? null
  let vorher: SnapshotZeile | null = null
  if (aktuell) {
    const grenze = new Date(`${aktuell.snapshot_date}T00:00:00Z`)
    grenze.setUTCDate(grenze.getUTCDate() - 30)
    const g = grenze.toISOString().slice(0, 10)
    vorher = snapshots.find(s => s.snapshot_date <= g) ?? null
  }
  const erinnerungen = hinweise
    .filter(h => h.type === 'reminder')
    .slice(0, LIFEOS_MAX_REMINDERS)
    .map(h => {
      const key = h.payload && typeof h.payload === 'object' && 'key' in h.payload && typeof (h.payload as { key: unknown }).key === 'string' ? (h.payload as { key: string }).key : h.id
      return { schluessel: key.slice(0, 120), stufe: h.severity === 'warning' ? ('warning' as const) : ('info' as const), titel: h.title.slice(0, 200), seit: h.created_at }
    })
  return {
    version: LIFEOS_SUMMARY_VERSION,
    stand: jetzt.toISOString(),
    vermoegen: aktuell
      ? { datum: aktuell.snapshot_date, netto: zahl(aktuell.net_worth), brutto: zahl(aktuell.total_assets), schulden: zahl(aktuell.total_debts), netto30TageVorher: vorher ? zahl(vorher.net_worth) : null }
      : null,
    monat: monat ? { monat: monat.month, einnahmen: zahl(monat.total_income), ausgaben: zahl(monat.total_expenses) } : null,
    erinnerungen,
  }
}
