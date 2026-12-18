import { test } from 'node:test'
import assert from 'node:assert/strict'
import { baueZusammenfassung } from './zusammenfassung.ts'

const JETZT = new Date('2026-12-17T08:00:00Z')

test('leer: keine Zahlen, keine Erinnerungen', () => {
  assert.deepEqual(baueZusammenfassung(JETZT, [], null, []), { version: 1, stand: '2026-12-17T08:00:00.000Z', vermoegen: null, monat: null, erinnerungen: [] })
})

test('Vermögen mit Vergleich vor 30 Tagen, nur Erinnerungen aus festen Regeln', () => {
  const z = baueZusammenfassung(
    JETZT,
    [
      { snapshot_date: '2026-12-16', net_worth: '1000.505', total_assets: 1200, total_debts: '200' },
      { snapshot_date: '2026-11-20', net_worth: 950, total_assets: 1100, total_debts: 150 },
      { snapshot_date: '2026-11-10', net_worth: 900, total_assets: 1000, total_debts: 100 },
    ],
    { month: '2026-11-01', total_income: '3000', total_expenses: 2500.4 },
    [
      { id: 'a', type: 'reminder', severity: 'warning', title: 'Kündigungsfrist „Erfunden“ endet in 3 Tagen', payload: { key: 'kuendigung:x:2026-12-20' }, created_at: '2026-12-15T07:00:00Z' },
      { id: 'b', type: 'anomaly', severity: 'info', title: 'Freitext einer Bank', payload: null, created_at: '2026-12-15T07:00:00Z' },
    ],
  )
  assert.deepEqual(z.vermoegen, { datum: '2026-12-16', netto: 1000.51, brutto: 1200, schulden: 200, netto30TageVorher: 900 })
  assert.deepEqual(z.monat, { monat: '2026-11-01', einnahmen: 3000, ausgaben: 2500.4 })
  assert.deepEqual(z.erinnerungen, [{ schluessel: 'kuendigung:x:2026-12-20', stufe: 'warning', titel: 'Kündigungsfrist „Erfunden“ endet in 3 Tagen', seit: '2026-12-15T07:00:00Z' }])
})
