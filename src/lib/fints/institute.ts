/**
 * Bankensuche fuer das Bankverbindungs-Formular: reine Logik ohne DB/Netz (auch vom Import-Skript genutzt, deshalb keine
 * `@/`-Imports). Daten: Tabelle `bank_institutes`, befuellt von `scripts/bank-institute/import.mts` aus
 *   - der BLZ-Datei der Bundesbank (aktuelle Namen, Ort, BIC; frei, quartalsweise) und
 *   - dem CC0-Auszug der FinTS-Institutsliste der Deutschen Kreditwirtschaft (Stand 2022, `fints-institute-db`),
 *     korrigiert um die unten stehenden, am 2026-12-16 anonym geprueften Adressen.
 * Siehe docs/bankensuche.md.
 */

export type BankGruppe = 'sparkasse' | 'genossenschaft' | 'privat'

/** Ein Treffer der Bankensuche, so wie ihn Route und Formular sehen. */
export interface Institut {
  blz: string
  name: string
  ort: string | null
  bic: string | null
  /** FinTS-PIN/TAN-Endpunkt, null = unbekannt (dann von Hand eintragen). */
  fintsUrl: string | null
  /** BLZ fuer die FinTS-Anmeldung, wenn sie von der Konto-BLZ abweicht (z. B. HypoVereinsbank-Filialen). */
  fintsBlz: string | null
  gruppe: BankGruppe | null
  /** Bundesbank fuehrt das Institut als „-alt-“: fusioniert, FinTS laeuft meist unter dem neuen Institut. */
  fusioniert: boolean
}

// ── Korrekturen der Liste von 2022 (anonymer FinTS-Dialog, 2026-12-16) ──────────────────────────────────────────────

const ATRUVIA_1 = 'https://fints1.atruvia.de/cgi-bin/hbciservlet'
const ATRUVIA_2 = 'https://fints2.atruvia.de/cgi-bin/hbciservlet'

/** Umgezogene Server: alter Host -> neue URL. Fiducia/GAD sind seit 2022 Atruvia (alte Hosts ohne DNS), die
 *  Sparda-Banken sind 2023 zu Atruvia gewechselt. Beide Atruvia-Server bedienen alle Institute (geprueft je 3 BLZ). */
export const HOST_UMZUEGE: Readonly<Record<string, string>> = {
  'hbci11.fiducia.de': ATRUVIA_2,
  'hbci01.fiducia.de': ATRUVIA_1,
  'hbci-pintan.gad.de': ATRUVIA_1,
  'fints.bankingonline.de': ATRUVIA_1,
  'fints.ing-diba.de': 'https://fints.ing.de/fints/',
}

/** Hosts ohne FinTS-Antwort (kein DNS/HTTP-Fehler): URL verwerfen statt eine tote Adresse vorzuschlagen. */
export const TOTE_HOSTS: ReadonlySet<string> = new Set([
  'www.warburg-bank.de', 'online-banking.marcard.de', 'banking.netbank.de', 'homebanking.hsh-nordbank-banking.de',
  'fints.wuestenrot.de', 'fints.degussa-bank.de', 'banking.aab.de', 'fints.hafnerbank.de', 'fints.umweltbank.de',
  'banking.gabler-saliter-bank.de', 'banking-dkb.s-fints-pt-dkb.de',
])

const HVB_HAUPT_BLZ = '70020270'

/** Korrekturen je Institut. Rueckgabe null = keine. */
function institutsKorrektur(blz: string, name: string): { url?: string; fintsBlz?: string } | null {
  if (blz === '12030000') return { url: 'https://fints.dkb.de/fints' }
  // Commerzbank fehlt in der Liste ganz; der Server antwortet fuer Filial-BLZ (geprueft: 10040000, 50040000).
  if (/^commerzbank\b/i.test(name)) return { url: 'https://fints.commerzbank.de/fints' }
  // HypoVereinsbank: der FinTS-Server kennt nur die Haupt-BLZ (Filial-BLZ -> 9210 „Unbekanntes Kreditinstitut“).
  // Annahme: Filialkunden melden sich mit der Haupt-BLZ an (Server mit 70020270 geprueft, Login nicht).
  if (/hypovereinsbank/i.test(name) && blz !== HVB_HAUPT_BLZ) return { fintsBlz: HVB_HAUPT_BLZ }
  return null
}

function host(url: string): string | null {
  try { return new URL(url).host.toLowerCase() } catch { return null }
}

/** URL aus der Liste von 2022 auf den heutigen Stand bringen. */
export function korrigiereInstitut(blz: string, name: string, url: string | null): { fintsUrl: string | null; fintsBlz: string | null } {
  let fintsUrl = url?.trim() || null
  const h = fintsUrl ? host(fintsUrl) : null
  if (h && HOST_UMZUEGE[h]) fintsUrl = HOST_UMZUEGE[h]
  else if (h && TOTE_HOSTS.has(h)) fintsUrl = null
  if (fintsUrl && !fintsUrl.startsWith('https://')) fintsUrl = null
  const k = institutsKorrektur(blz, name)
  return { fintsUrl: k?.url ?? fintsUrl, fintsBlz: k?.fintsBlz ?? null }
}

export function gruppeFuer(org: string | null, url: string | null, name: string): BankGruppe | null {
  const o = (org ?? '').toUpperCase()
  if (o === 'DSGV') return 'sparkasse'
  if (o === 'BVR') return 'genossenschaft'
  const h = url ? host(url) ?? '' : ''
  if (h.includes('s-fints-pt')) return 'sparkasse'
  if (h.includes('atruvia.de')) return 'genossenschaft'
  if (/sparkasse|landesbank/i.test(name)) return 'sparkasse'
  if (/volksbank|raiffeisen|\bvr[- ]|sparda|genossenschaft|\beg\b/i.test(name)) return 'genossenschaft'
  if (o === 'BDB') return 'privat'
  return null
}

/** Was bei „Benutzerkennung“ einzutragen ist. Die Verwechslung mit der Kontonummer kostet sonst PIN-Versuche. */
export function kennungsHinweis(gruppe: BankGruppe | null): string {
  if (gruppe === 'sparkasse') return 'Anmeldename oder Legitimations-ID aus dem Online-Banking, nicht die Kontonummer.'
  if (gruppe === 'genossenschaft') return 'VR-NetKey oder selbst gewählter Alias aus dem Online-Banking.'
  return 'Die Kennung, mit der du dich im Online-Banking der Bank anmeldest.'
}

// ── Suchanfrage deuten ──────────────────────────────────────────────────────────────────────────────────────────────

/** IBAN-Pruefsumme (ISO 13616, mod 97). */
export function ibanPruefsummeOk(iban: string): boolean {
  const s = iban.replace(/\s/g, '').toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s)) return false
  const umgestellt = s.slice(4) + s.slice(0, 4)
  let rest = 0
  for (const ch of umgestellt) {
    const wert = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55)
    for (const z of wert) rest = (rest * 10 + Number(z)) % 97
  }
  return rest === 1
}

export type Suchanfrage =
  | { art: 'blz'; blz: string; ausIban: boolean }
  | { art: 'text'; begriffe: string[] }
  | { art: 'leer' }
  | { art: 'fehler'; text: string }

/** Kleinschreibung, Umlaute zusaetzlich transliteriert: „Nürnberg“ findet auch „nuernberg“ und umgekehrt. */
export function normalisiere(text: string): string {
  return text.toLowerCase().replace(/ß/g, 'ss').normalize('NFKD').replace(/[̀-ͯ]/g, '')
}

/** Suchtext einer Zeile (Spalte bank_institutes.search_text): Original + transliteriert, damit beide Schreibweisen treffen. */
export function suchText(i: Pick<Institut, 'blz' | 'name' | 'ort' | 'bic'>): string {
  const roh = [i.name, i.ort ?? '', i.bic ?? '', i.blz].join(' ')
  const klein = roh.toLowerCase()
  const umschrieben = klein.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  return [...new Set([klein, normalisiere(roh), umschrieben])].join(' | ')
}

export function deuteSuche(eingabe: string): Suchanfrage {
  const roh = eingabe.trim()
  if (!roh) return { art: 'leer' }
  const kompakt = roh.replace(/\s/g, '').toUpperCase()
  if (/^DE\d{2}/.test(kompakt) && kompakt.length >= 12) {
    if (kompakt.length !== 22) return { art: 'fehler', text: 'Eine deutsche IBAN hat 22 Zeichen.' }
    if (!ibanPruefsummeOk(kompakt)) return { art: 'fehler', text: 'Die IBAN-Prüfsumme stimmt nicht, bitte auf Tippfehler prüfen.' }
    return { art: 'blz', blz: kompakt.slice(4, 12), ausIban: true }
  }
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{10,}$/.test(kompakt)) {
    return { art: 'fehler', text: 'Der Abruf per FinTS geht nur mit deutschen Banken (IBAN mit DE).' }
  }
  if (/^\d{8}$/.test(kompakt)) return { art: 'blz', blz: kompakt, ausIban: false }
  // Nur Buchstaben/Ziffern: die Begriffe landen in einem ILIKE-Filter, Sonderzeichen (%, _, Komma) haetten dort Bedeutung.
  const begriffe = normalisiere(roh).split(/[^a-z0-9]+/).filter((b) => b.length >= 2).slice(0, 5)
  if (begriffe.length === 0) return { art: 'leer' }
  return { art: 'text', begriffe }
}

/** Reihenfolge der Treffer: mit FinTS-Adresse vor ohne, aktive vor fusionierten, Namensanfang vor Treffer irgendwo. */
export function sortiereTreffer(treffer: Institut[], begriffe: string[]): Institut[] {
  const erster = begriffe[0] ?? ''
  const punkte = (i: Institut) =>
    (i.fintsUrl ? 0 : 4) + (i.fusioniert ? 2 : 0) + (normalisiere(i.name).startsWith(erster) ? 0 : 1)
  return [...treffer].sort((a, b) => punkte(a) - punkte(b) || a.name.length - b.name.length || a.blz.localeCompare(b.blz))
}
