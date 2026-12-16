import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  berechneUebersicht, einkommenSchnitt, entscheideVertrag, fixTermine, hochrechnen, kalkuliere, modusFuer,
  monatsfortschritt, zuordnung,
  type BudgetVertrag, type UebersichtEingabe,
} from './rechnen.ts'

const HEUTE = '2026-12-16'
const basis: BudgetVertrag = {
  id: 'v1', name: 'Miete', provider: null, type: 'rental', amount: 900, currency: 'EUR', frequency: 'monthly',
  is_active: true, end_date: null, auto_renews: true, start_date: '2026-01-01', billing_day: 1,
  category_id: null, budget_mode: 'auto', budget_category_id: null,
}
const v = (o: Partial<BudgetVertrag>): BudgetVertrag => ({ ...basis, ...o })
const rollen = new Map<string, string | null>([['k-business', 'betriebsausgabe'], ['k-privat', 'privat']])

test('Automatik: privat zählt, geschäftlich nicht, Sparvertrag ist Art sparen', () => {
  assert.equal(entscheideVertrag(v({}), rollen, HEUTE).zaehlt, true)
  const g = entscheideVertrag(v({ category_id: 'k-business' }), rollen, HEUTE)
  assert.equal(g.zaehlt, false)
  assert.equal(g.grund, 'geschaeftlich')
  assert.equal(g.schaltbar, true)
  const s = entscheideVertrag(v({ type: 'building_savings', amount: 15 }), rollen, HEUTE)
  assert.equal(s.art, 'sparen')
  assert.equal(s.zaehlt, true)
})

test('Manueller Modus schlägt die Automatik, harte Ausschlüsse schlagen alles', () => {
  assert.equal(entscheideVertrag(v({ category_id: 'k-business', budget_mode: 'include' }), rollen, HEUTE).zaehlt, true)
  assert.equal(entscheideVertrag(v({ budget_mode: 'exclude' }), rollen, HEUTE).grund, 'manuell_aus')
  assert.equal(entscheideVertrag(v({ is_active: false, budget_mode: 'include' }), rollen, HEUTE).grund, 'inaktiv')
  assert.equal(entscheideVertrag(v({ currency: 'USD', budget_mode: 'include' }), rollen, HEUTE).grund, 'fremdwaehrung')
  assert.equal(entscheideVertrag(v({ end_date: '2026-01-01', auto_renews: false }), rollen, HEUTE).grund, 'beendet')
  // Abgelaufen, aber verlängert sich: zählt weiter.
  assert.equal(entscheideVertrag(v({ end_date: '2026-01-01', auto_renews: true }), rollen, HEUTE).zaehlt, true)
})

test('modusFuer: zurück auf auto, wenn die Automatik den Wunsch ohnehin liefert', () => {
  assert.equal(modusFuer(true, true), 'auto')
  assert.equal(modusFuer(false, true), 'exclude')
  assert.equal(modusFuer(true, false), 'include')
  assert.equal(modusFuer(false, false), 'auto')
})

test('Kalkulation: Puffer nur auf Variables, Sparen = max(Verträge, Quote), Brutto über Planungssteuer', () => {
  const e = [
    entscheideVertrag(v({ amount: 600 }), rollen, HEUTE),
    entscheideVertrag(v({ id: 's', type: 'savings_plan', amount: 50 }), rollen, HEUTE),
  ]
  const posten = [{ id: 'p', category_id: 'c', unit_price: 300, quantity: 1, interval_days: 30 }]
  const k = kalkuliere(e, posten, { buffer_pct: 10, savings_pct: 10, tax_pct: 20 })
  assert.equal(k.fixkosten, 600)
  assert.equal(k.variabel, 300)
  assert.equal(k.puffer, 30)
  assert.equal(k.lebenshaltung, 930)
  assert.equal(k.sparenFest, 50)
  assert.ok(Math.abs(k.sparenQuote - 93) < 1e-9)
  assert.ok(Math.abs(k.sparen - 93) < 1e-9)
  assert.ok(Math.abs(k.netto - 1023) < 1e-9)
  assert.ok(Math.abs(k.brutto - 1278.75) < 1e-9)
  // Sparvertrag größer als die Quote: er gewinnt, keine Doppelzählung.
  const k2 = kalkuliere([entscheideVertrag(v({ type: 'savings_plan', amount: 500 }), rollen, HEUTE)], posten, { buffer_pct: 0, savings_pct: 10, tax_pct: 0 })
  assert.equal(k2.sparen, 500)
  assert.equal(k2.netto, 800)
})

test('Kalkulation ohne Daten: keine NaN/Infinity, auch bei Steuer 100 %', () => {
  const k = kalkuliere([], [], { buffer_pct: 15, savings_pct: 10, tax_pct: 100 })
  for (const w of Object.values(k)) if (typeof w === 'number') assert.ok(Number.isFinite(w))
})

test('Zuordnung: explizit vor Name, verwaiste explizite fällt auf den Namen zurück', () => {
  const kats = [{ id: 'a', name: 'Lebensmittel', type: 'expense' }, { id: 'b', name: 'Supermarkt', type: 'expense' }]
  assert.deepEqual(zuordnung({ id: 'x', name: 'Lebensmittel', icon: null, monthly_budget: null, category_id: 'b' }, kats), { kategorieId: 'b', art: 'explizit' })
  assert.deepEqual(zuordnung({ id: 'x', name: 'Lebensmittel', icon: null, monthly_budget: null, category_id: 'weg' }, kats), { kategorieId: 'a', art: 'name' })
  assert.equal(zuordnung({ id: 'x', name: 'Urlaub', icon: null, monthly_budget: null, category_id: null }, kats), null)
})

test('Einkommensschnitt: nur abgeschlossene Monate, nur echt, ohne Geschäftliches', () => {
  const z = [
    { month: '2026-11-01', flow_kind: 'echt', category_id: 'g', tax_role: 'lohn', income: 2000, expense: 0 },
    { month: '2026-10-01', flow_kind: 'echt', category_id: 'g', tax_role: 'lohn', income: 1000, expense: 0 },
    { month: '2026-10-01', flow_kind: 'echt', category_id: 'b', tax_role: 'betriebseinnahme', income: 5000, expense: 0 },
    { month: '2026-10-01', flow_kind: 'anlage', category_id: 'k', tax_role: null, income: 9000, expense: 0 },
    { month: '2026-12-01', flow_kind: 'echt', category_id: 'g', tax_role: 'lohn', income: 7777, expense: 0 },
  ]
  assert.deepEqual(einkommenSchnitt(z, HEUTE, 3), { schnitt: 1500, monate: 2 })
  assert.equal(einkommenSchnitt([], HEUTE, 3), null)
})

test('Übersicht: Plan je Kategorie aus Posten + Verträgen, Ist und Hochrechnung aus Buchungen', () => {
  const e: UebersichtEingabe = {
    kategorien: [
      { id: 'c1', name: 'Wohnen', icon: '🏠', monthly_budget: null, category_id: 'k-wohnen' },
      { id: 'c2', name: 'Lebensmittel', icon: null, monthly_budget: 400, category_id: null },
    ],
    posten: [{ id: 'p', category_id: 'c2', unit_price: 300, quantity: 1, interval_days: 30 }],
    vertraege: [
      v({ budget_category_id: 'c1' }),
      v({ id: 'v2', name: 'Netflix', amount: 12 }),
      v({ id: 'v3', name: 'Vercel', amount: 20, category_id: 'k-business' }),
    ],
    ziel: null,
    buchungsKategorien: [
      { id: 'k-wohnen', name: 'Miete & Wohnen', type: 'expense' },
      { id: 'k-lm', name: 'Lebensmittel', type: 'expense' },
    ],
    rollen,
    zeilen: [
      { month: '2026-12-01', flow_kind: 'echt', category_id: 'k-wohnen', income: 0, expense: 900 },
      { month: '2026-12-01', flow_kind: 'echt', category_id: 'unter', root_category_id: 'k-lm', income: 0, expense: 240 },
      { month: '2026-12-01', flow_kind: 'echt', category_id: 'k-business', tax_role: 'betriebsausgabe', income: 0, expense: 20 },
    ],
    heute: HEUTE,
  }
  const u = berechneUebersicht(e)
  const [wohnen, lm] = u.kategorien
  assert.equal(wohnen.plan, 900)
  assert.equal(wohnen.anzahlVertraege, 1)
  assert.equal(wohnen.ist, 900)
  assert.equal(lm.plan, 300)
  assert.equal(lm.rahmen, 400)
  assert.equal(lm.zuordnung?.art, 'name')
  assert.equal(lm.ist, 240)
  assert.ok(Math.abs((lm.hochrechnung ?? 0) - 240 / 16 * 31) < 1e-9)
  assert.equal(lm.ampel, 'rot') // 465 > 400
  // Netflix zählt, hat aber keine Kategorie; Vercel ist geschäftlich.
  assert.deepEqual(u.fixOhneKategorie.map(x => x.vertrag.id), ['v2'])
  assert.equal(u.kalkulation.fixkosten, 912)
  // Gesamt-Ist ohne die geschäftliche Buchung.
  assert.equal(u.monat.ist, 1140)
  assert.equal(u.monat.plan, 1212)
})

test('automatik bleibt auch bei manuellem Modus sichtbar (für das Zurückschalten)', () => {
  const g = entscheideVertrag(v({ category_id: 'k-business', budget_mode: 'include' }), rollen, HEUTE)
  assert.equal(g.zaehlt, true)
  assert.equal(g.automatik, false)
  assert.equal(modusFuer(false, g.automatik), 'auto')
})

test('Hochrechnung: Miete am 1. wird nicht linear hochskaliert, offene Fixkosten kommen dazu', () => {
  const miete = entscheideVertrag(v({ amount: 900, billing_day: 1 }), rollen, HEUTE)
  const handy = entscheideVertrag(v({ id: 'h', amount: 20, billing_day: 28 }), rollen, HEUTE)
  const fix = fixTermine([miete, handy], HEUTE)
  assert.deepEqual(fix, { bisher: 900, rest: 20 })
  const f = monatsfortschritt(HEUTE) // Tag 16 von 31
  // Ist 1.060 = 900 Miete + 160 variabel -> 160/16 = 10 €/Tag * 15 Resttage = 150
  assert.equal(hochrechnen(1060, fix, f), 1060 + 20 + 150)
  // Früh im Monat noch keine Hochrechnung
  assert.equal(hochrechnen(900, fix, monatsfortschritt('2026-12-03')), null)
  // Quartalsvertrag ausserhalb seines Monats zählt nicht
  const q = entscheideVertrag(v({ id: 'q', frequency: 'quarterly', start_date: '2026-01-10', billing_day: 10 }), rollen, HEUTE)
  assert.deepEqual(fixTermine([q], '2026-11-16'), { bisher: 0, rest: 0 })
})
