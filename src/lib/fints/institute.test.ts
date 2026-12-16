import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deuteSuche, gruppeFuer, ibanPruefsummeOk, korrigiereInstitut, normalisiere, sortiereTreffer, suchText, type Institut } from './institute.ts'

test('IBAN: Pruefsumme und BLZ (Stellen 5-12)', () => {
  assert.equal(ibanPruefsummeOk('DE89 3704 0044 0532 0130 00'), true)
  assert.equal(ibanPruefsummeOk('DE88 3704 0044 0532 0130 00'), false)
  assert.deepEqual(deuteSuche('DE89 3704 0044 0532 0130 00'), { art: 'blz', blz: '37040044', ausIban: true })
  assert.equal(deuteSuche('DE88370400440532013000').art, 'fehler')
  assert.equal(deuteSuche('DE8937040044053201').art, 'fehler') // zu kurz
  assert.equal(deuteSuche('AT611904300234573201').art, 'fehler') // nicht deutsch
})

test('Suchanfrage: BLZ, Text, Sonderzeichen fliegen raus', () => {
  assert.deepEqual(deuteSuche(' 7955 0000 '), { art: 'blz', blz: '79550000', ausIban: false })
  assert.deepEqual(deuteSuche('Sparkasse Aschaffenburg'), { art: 'text', begriffe: ['sparkasse', 'aschaffenburg'] })
  assert.deepEqual(deuteSuche('Nürnberg%_,'), { art: 'text', begriffe: ['nurnberg'] })
  assert.deepEqual(deuteSuche('   '), { art: 'leer' })
  assert.deepEqual(deuteSuche('%'), { art: 'leer' })
})

test('Suchtext trifft Umlaut, Transliteration und ae-Schreibweise', () => {
  const s = suchText({ blz: '76050101', name: 'Sparkasse Nürnberg', ort: 'Nürnberg', bic: 'SSKNDE77XXX' })
  for (const q of ['Nürnberg', 'nurnberg', 'nuernberg']) {
    const d = deuteSuche(q)
    assert.ok(d.art === 'text' && d.begriffe.every((b) => s.includes(b)), q)
  }
  assert.equal(normalisiere('Straße'), 'strasse')
})

test('Korrekturen: Fiducia/GAD/Sparda -> Atruvia, tote Hosts weg, DKB/Commerzbank/HVB', () => {
  assert.equal(korrigiereInstitut('50190000', 'Frankfurter Volksbank', 'https://hbci11.fiducia.de/cgi-bin/hbciservlet').fintsUrl,
    'https://fints2.atruvia.de/cgi-bin/hbciservlet')
  assert.equal(korrigiereInstitut('20690500', 'Sparda-Bank Hamburg', 'https://fints.bankingonline.de/fints/FinTs30PinTanHttpGate').fintsUrl,
    'https://fints1.atruvia.de/cgi-bin/hbciservlet')
  assert.equal(korrigiereInstitut('20090500', 'netbank', 'https://banking.netbank.de/hbci').fintsUrl, null)
  assert.equal(korrigiereInstitut('12030000', 'DKB', 'https://banking-dkb.s-fints-pt-dkb.de/fints30').fintsUrl, 'https://fints.dkb.de/fints')
  assert.equal(korrigiereInstitut('10040000', 'Commerzbank', null).fintsUrl, 'https://fints.commerzbank.de/fints')
  assert.deepEqual(korrigiereInstitut('10020890', 'UniCredit Bank - HypoVereinsbank', 'https://hbci-01.hypovereinsbank.de/bank/hbci'),
    { fintsUrl: 'https://hbci-01.hypovereinsbank.de/bank/hbci', fintsBlz: '70020270' })
  assert.equal(korrigiereInstitut('70020270', 'UniCredit Bank - HypoVereinsbank', 'https://hbci-01.hypovereinsbank.de/bank/hbci').fintsBlz, null)
  assert.equal(korrigiereInstitut('79550000', 'Sparkasse', 'http://unsicher.example/fints').fintsUrl, null)
})

test('Gruppe aus Verband, URL oder Name', () => {
  assert.equal(gruppeFuer('DSGV', null, 'x'), 'sparkasse')
  assert.equal(gruppeFuer(null, 'https://fints1.atruvia.de/cgi-bin/hbciservlet', 'Sparda-Bank'), 'genossenschaft')
  assert.equal(gruppeFuer('BDB', 'https://fints.comdirect.de/fints', 'comdirect'), 'privat')
  assert.equal(gruppeFuer(null, null, 'Kreissparkasse Miltenberg'), 'sparkasse')
})

test('Sortierung: mit URL, aktiv, Namensanfang zuerst', () => {
  const i = (blz: string, name: string, fintsUrl: string | null, fusioniert = false): Institut =>
    ({ blz, name, ort: null, bic: null, fintsUrl, fintsBlz: null, gruppe: null, fusioniert })
  const r = sortiereTreffer([
    i('1', 'Stadtsparkasse Aschaffenburg -alt-', 'https://a', true),
    i('2', 'Kreissparkasse Aschaffenburg', null),
    i('3', 'Sparkasse Aschaffenburg Miltenberg', 'https://b'),
  ], ['sparkasse'])
  assert.deepEqual(r.map((x) => x.blz), ['3', '1', '2'])
})
