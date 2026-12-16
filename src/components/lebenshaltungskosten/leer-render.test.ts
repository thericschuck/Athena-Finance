import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'

const hier = path.dirname(fileURLToPath(import.meta.url))
const jiti = createJiti(import.meta.url, {
  alias: { '@': path.resolve(hier, '../..') },
  jsx: { runtime: 'automatic' },
  moduleCache: false,
  interopDefault: true,
})
const { renderToStaticMarkup } = (await jiti.import('react-dom/server')) as { renderToStaticMarkup: (n: unknown) => string }
const { createElement: h } = (await jiti.import('react')) as { createElement: (...a: unknown[]) => unknown }
const { OverviewTab } = (await jiti.import(path.join(hier, 'OverviewTab.tsx'))) as { OverviewTab: (p: object) => unknown }
const { berechneUebersicht } = (await jiti.import(path.resolve(hier, '../../lib/budget/rechnen.ts'))) as {
  berechneUebersicht: (e: object) => unknown
}

const SCHLECHT = /NaN|undefined|Invalid Date|Infinity/
const HEUTE = '2026-12-16'
const kat = [{ id: 'k1', name: 'Wohnen', icon: null, monthly_budget: null, category_id: null }]
const basis = { kategorien: kat, posten: [], vertraege: [], ziel: null, buchungsKategorien: [], rollen: new Map(), zeilen: [], heute: HEUTE }
const render = (e: object) => renderToStaticMarkup(h(OverviewTab, { uebersicht: berechneUebersicht({ ...basis, ...e }), heute: HEUTE, kategorieNamen: {} }))

test('Budget-Uebersicht ohne Posten und Vertraege: Leerzustand', () => {
  const html = render({})
  assert.doesNotMatch(html, SCHLECHT)
  assert.match(html, /Noch nichts im Budget/)
  assert.doesNotMatch(html, /Mindestgehalt netto/)
})

test('Budget-Uebersicht mit Posten zum Preis 0: keine NaN-Breiten', () => {
  const html = render({ posten: [{ id: 'i1', category_id: 'k1', unit_price: 0, quantity: 1, interval_days: 30 }] })
  assert.doesNotMatch(html, SCHLECHT)
  assert.match(html, /Mindestgehalt netto/)
})

test('Budget-Uebersicht nur mit einem Vertrag zeigt die Kalkulation', () => {
  const vertrag = {
    id: 'v1', name: 'Miete', provider: null, type: 'rental', amount: 900, currency: 'EUR', frequency: 'monthly',
    is_active: true, end_date: null, auto_renews: true, start_date: '2026-01-01', billing_day: 1, category_id: null, budget_mode: 'auto', budget_category_id: null,
  }
  const html = render({ vertraege: [vertrag] })
  assert.doesNotMatch(html, SCHLECHT)
  assert.match(html, /Brutto-Mindestgehalt/)
  assert.match(html, /Weitere Fixkosten/)
})
