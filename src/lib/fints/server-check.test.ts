import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildAnonDialog, parseAnonResponse } from './server-check.ts'

test('Anonyme Dialog-Nachricht: Laengenfeld stimmt, BLZ und Produkt-ID stehen drin', () => {
  const m = buildAnonDialog('79550000', 'ABC123')
  assert.equal(Number(m.slice(10, 22)), m.length)
  assert.match(m, /HKIDN:2:2\+280:79550000\+9999999999\+0\+0'/)
  assert.match(m, /HKVVB:3:3\+0\+0\+0\+ABC123\+1\.0'/)
})

test('Antwort mit BPD: ok und Institutsname', () => {
  const raw = "HNHBK:1:3+000000000400+300+x+1+x:1'HIRMG:2:2+3060::Bitte beachten Sie die enthaltenen Warnungen/Hinweise.'" +
    "HIRMS:3:2:3+3050::BPD nicht mehr aktuell, aktuelle Version enthalten.+0020::Informationen fehlerfrei entgegengenommen.'" +
    "HIBPA:4:3:3+21+280:79550000+Sparkasse Aschaffenburg-Miltenberg+3+1+300'HNHBS:5:1+1'"
  const r = parseAnonResponse(raw)
  assert.equal(r.ok, true)
  assert.equal(r.bankName, 'Sparkasse Aschaffenburg-Miltenberg')
  assert.deepEqual(r.meldungen.map((m) => m.code), ['3060', '3050', '0020'])
  assert.equal(r.fehler, null)
})

test('Antwort mit 9xxx: Fehlertext der Bank, maskiertes Apostroph bleibt Text', () => {
  const raw = "HNHBK:1:3+000000000100+300+x+1'HIRMG:2:2+9050::Teilweise fehlerhaft.+9210::BLZ ?'12345678?' unbekannt.'HNHBS:3:1+1'"
  const r = parseAnonResponse(raw)
  assert.equal(r.ok, false)
  assert.equal(r.fehler, "Die Bank lehnt ab: 9210 BLZ '12345678' unbekannt.", 'spezifischer Code vor Sammelcode 9050')
  assert.equal(r.meldungen[1].text, "BLZ '12345678' unbekannt.")
})

test('Antwort ohne BPD und ohne Fehlercode: nicht ok', () => {
  const r = parseAnonResponse("HNHBK:1:3+000000000050+300+x+1'HNHBS:2:1+1'")
  assert.equal(r.ok, false)
  assert.match(r.fehler ?? '', /keine Bankparameter/)
})

test('9400 (anonymer Dialog nicht unterstuetzt, z. B. ING): Server gilt als erreichbar', () => {
  const raw = "HNHBK:1:3+000000000200+300+x+1+x:1'HIRMG:2:2+9050::Die Nachricht enthaelt Fehler.'" +
    "HIRMS:3:2:3+9400::Der anonyme Dialog wird nicht unterstuetzt.'HNHBS:4:1+1'"
  const r = parseAnonResponse(raw)
  assert.equal(r.ok, true)
  assert.equal(r.fehler, null)
  assert.match(r.bankName ?? '', /anonymer Test/)
})
