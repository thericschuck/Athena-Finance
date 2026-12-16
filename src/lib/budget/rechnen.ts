/**
 * Budget 2.0: reine Rechenlogik der Budget-Seite (/finance/budget). Ohne Datenbank und ohne '@/'-Importe,
 * damit `node --test` die Datei direkt lädt. Konzept: docs/budget.md
 *
 * DREI QUELLEN, EIN BILD
 *  - Fixkosten  = Verträge (Planung). Welche zählen, entscheidet `entscheideVertrag` (Modus auto/include/exclude).
 *  - Variabel   = Budget-Posten (Preis × Menge / Intervall).
 *  - Ist        = echte Ausgaben des laufenden Monats aus den Buchungen (monthly_flows, flow_kind 'echt').
 *
 * MINDESTGEHALT
 *   Puffer      = Variabel × Puffer%          (nur auf Variables: Fixkosten stehen vertraglich fest)
 *   Lebenshaltung = Fixkosten + Variabel + Puffer
 *   Sparen      = max(Sparverträge, Lebenshaltung × Sparquote%)   (die Quote ist ein Mindestwert;
 *                 laufende Sparverträge zählen darauf an statt doppelt)
 *   Netto       = Lebenshaltung + Sparen
 *   Brutto      = Netto / (1 − Steuer%)        (Planungsgröße, KEIN Steuersatz der Steuer-Engine)
 *
 * GESCHÄFTLICH: Verträge und Buchungen, deren Kategorie (vererbt) die Steuerrolle betriebsausgabe oder
 * betriebseinnahme trägt, gehören nicht ins private Budget — sie laufen über die EÜR, nicht übers Gehalt.
 */
import { istUmbuchung, proMonat } from '../vertraege/rechnen.ts'
import { termineImFenster } from '../forecast/termine.ts'

// ─── Typen ───────────────────────────────────────────────────────────────────────────────

export type BudgetModus = 'auto' | 'include' | 'exclude'
export const BUDGET_MODI: readonly BudgetModus[] = ['auto', 'include', 'exclude']
export const budgetModusVon = (w: unknown): BudgetModus =>
  BUDGET_MODI.find(m => m === w) ?? 'auto'

export interface BudgetVertrag {
  id: string
  name: string
  provider: string | null
  type: string
  amount: number
  currency: string
  frequency: string
  is_active: boolean
  end_date: string | null
  auto_renews: boolean
  /** Für die Abbuchungstermine (Hochrechnung): Start und Abbuchungstag. */
  start_date: string
  billing_day: number | null
  category_id: string | null
  budget_mode: BudgetModus
  budget_category_id: string | null
}

export interface BudgetPostenEingabe {
  id: string
  category_id: string
  unit_price: number
  quantity: number
  interval_days: number
}

export interface BudgetKategorieEingabe {
  id: string
  name: string
  icon: string | null
  monthly_budget: number | null
  /** Explizit verknüpfte Buchungskategorie; null = Zuordnung über den Namen. */
  category_id: string | null
}

export interface BuchungsKategorieEingabe {
  id: string
  name: string
  type: string
}

export interface ZielEingabe {
  buffer_pct: number
  tax_pct: number
  savings_pct: number
}

/** Monatssumme je Kategorie, soweit hier gebraucht (Teilmenge von MonthlyFlowRow). */
export interface FlussZeile {
  month: string
  flow_kind?: string
  category_id?: string | null
  root_category_id?: string | null
  /** Vererbte Steuerrolle der Kategorie. */
  tax_role?: string | null
  income: number
  expense: number
}

export const STANDARD_ZIEL: ZielEingabe = { buffer_pct: 15, tax_pct: 30, savings_pct: 10 }

const GESCHAEFTLICH = new Set(['betriebsausgabe', 'betriebseinnahme'])
export const istGeschaeftlich = (rolle: string | null | undefined) => !!rolle && GESCHAEFTLICH.has(rolle)

// ─── Verträge ────────────────────────────────────────────────────────────────────────────

export type VertragsArt = 'fix' | 'sparen'
export type VertragsGrund =
  | 'standard' | 'manuell_an' | 'manuell_aus' | 'geschaeftlich' | 'inaktiv' | 'beendet' | 'fremdwaehrung'

export interface VertragsEntscheidung {
  vertrag: BudgetVertrag
  art: VertragsArt
  zaehlt: boolean
  grund: VertragsGrund
  /** Betrag pro Monat (EUR), auch wenn der Vertrag nicht zählt (für die Anzeige). */
  monatlich: number
  /** Der Nutzer kann umschalten (nicht bei inaktiv/beendet/Fremdwährung). */
  schaltbar: boolean
  /** Was die Automatik (Modus auto) ergäbe — Grundlage für modusFuer beim Umschalten. */
  automatik: boolean
}

export const GRUND_TEXT: Record<VertragsGrund, string> = {
  standard: 'automatisch',
  manuell_an: 'manuell aufgenommen',
  manuell_aus: 'manuell ausgeschlossen',
  geschaeftlich: 'geschäftlich (Steuerrolle)',
  inaktiv: 'inaktiv',
  beendet: 'beendet',
  fremdwaehrung: 'Fremdwährung',
}

/**
 * Zählt der Vertrag ins Budget? Harte Ausschlüsse zuerst (inaktiv, beendet, nicht EUR), dann der manuelle
 * Modus, dann die Automatik: geschäftliche Kategorie = nein, sonst ja.
 */
export function entscheideVertrag(
  v: BudgetVertrag, rollen: ReadonlyMap<string, string | null>, heute: string,
): VertragsEntscheidung {
  const art: VertragsArt = istUmbuchung(v.type) ? 'sparen' : 'fix'
  const monatlich = proMonat(Number(v.amount) || 0, v.frequency)
  const automatik = !(v.category_id && istGeschaeftlich(rollen.get(v.category_id)))
  const e = (zaehlt: boolean, grund: VertragsGrund, schaltbar = true): VertragsEntscheidung =>
    ({ vertrag: v, art, zaehlt, grund, monatlich, schaltbar, automatik })

  if (!v.is_active) return e(false, 'inaktiv', false)
  if (v.end_date && v.end_date < heute && !v.auto_renews) return e(false, 'beendet', false)
  if (v.currency !== 'EUR') return e(false, 'fremdwaehrung', false)
  if (v.budget_mode === 'include') return e(true, 'manuell_an')
  if (v.budget_mode === 'exclude') return e(false, 'manuell_aus')
  if (!automatik) return e(false, 'geschaeftlich')
  return e(true, 'standard')
}

/** Wirkung eines Klicks: Ziel-Modus, der den gewünschten Zustand erreicht (auto, wenn die Automatik ihn ohnehin liefert). */
export function modusFuer(gewuenscht: boolean, automatikZaehlt: boolean): BudgetModus {
  if (gewuenscht === automatikZaehlt) return 'auto'
  return gewuenscht ? 'include' : 'exclude'
}

// ─── Posten ──────────────────────────────────────────────────────────────────────────────

/** Monatskosten eines Postens (30-Tage-Monat, wie bisher). */
export const postenMonatlich = (p: Pick<BudgetPostenEingabe, 'unit_price' | 'quantity' | 'interval_days'>): number =>
  p.interval_days > 0 ? (Number(p.unit_price) * Number(p.quantity)) / Number(p.interval_days) * 30 : 0

// ─── Mindestgehalt ───────────────────────────────────────────────────────────────────────

export interface Kalkulation {
  fixkosten: number
  variabel: number
  puffer: number
  lebenshaltung: number
  sparenFest: number
  sparenQuote: number
  sparen: number
  netto: number
  brutto: number
  steuer: number
  ziel: ZielEingabe
}

export function kalkuliere(
  entscheidungen: VertragsEntscheidung[], posten: BudgetPostenEingabe[], zielIn: ZielEingabe | null,
): Kalkulation {
  const ziel = zielIn ?? STANDARD_ZIEL
  const zaehlend = entscheidungen.filter(e => e.zaehlt)
  const fixkosten = zaehlend.filter(e => e.art === 'fix').reduce((s, e) => s + e.monatlich, 0)
  const sparenFest = zaehlend.filter(e => e.art === 'sparen').reduce((s, e) => s + e.monatlich, 0)
  const variabel = posten.reduce((s, p) => s + postenMonatlich(p), 0)
  const puffer = variabel * (ziel.buffer_pct / 100)
  const lebenshaltung = fixkosten + variabel + puffer
  const sparenQuote = lebenshaltung * (ziel.savings_pct / 100)
  const sparen = Math.max(sparenFest, sparenQuote)
  const netto = lebenshaltung + sparen
  const steuerSatz = Math.min(Math.max(ziel.tax_pct, 0), 95) / 100
  const brutto = netto / (1 - steuerSatz)
  return {
    fixkosten, variabel, puffer, lebenshaltung, sparenFest, sparenQuote, sparen, netto, brutto,
    steuer: brutto - netto, ziel,
  }
}

// ─── Zuordnung Budget → Buchungskategorie ────────────────────────────────────────────────

const norm = (s: string) => s.trim().toLowerCase()

/** Gleicher Name gewinnt, sonst die kürzeste Ausgabenkategorie, die den Namen enthält (wie lib/analyse/budget.ts). */
export function ordneNachName(name: string, kategorien: BuchungsKategorieEingabe[]): string | null {
  const b = norm(name)
  if (!b) return null
  const ausgaben = kategorien.filter(k => k.type === 'expense')
  const gleich = ausgaben.find(k => norm(k.name) === b)
  if (gleich) return gleich.id
  if (b.length < 4) return null
  return ausgaben.filter(k => norm(k.name).includes(b)).sort((x, y) => x.name.length - y.name.length)[0]?.id ?? null
}

export type Zuordnung = { kategorieId: string; art: 'explizit' | 'name' } | null

export function zuordnung(b: BudgetKategorieEingabe, kategorien: BuchungsKategorieEingabe[]): Zuordnung {
  if (b.category_id && kategorien.some(k => k.id === b.category_id)) return { kategorieId: b.category_id, art: 'explizit' }
  const n = ordneNachName(b.name, kategorien)
  return n ? { kategorieId: n, art: 'name' } : null
}

// ─── Laufender Monat ─────────────────────────────────────────────────────────────────────

/** Ab diesem Tag wird hochgerechnet (das Tagestempo der variablen Ausgaben ist vorher zu unruhig). */
export const HOCHRECHNUNG_AB_TAG = 5
export const SCHWELLE_GELB = 0.85

export type Ampel = 'gruen' | 'gelb' | 'rot' | 'neutral'

export function ampel(wert: number, rahmen: number | null): Ampel {
  if (rahmen == null || !(rahmen > 0)) return 'neutral'
  const r = wert / rahmen
  if (r > 1 + 1e-9) return 'rot'
  if (r >= SCHWELLE_GELB) return 'gelb'
  return 'gruen'
}

export function tageImMonat(datum: string): number {
  const [j, m] = datum.split('-').map(Number)
  return new Date(Date.UTC(j, m, 0)).getUTCDate()
}

export interface Monatsfortschritt {
  tag: number
  tageImMonat: number
  /** Anteil des Monats, der vorbei ist (0..1). */
  anteil: number
  hochrechnen: boolean
}

export function monatsfortschritt(heute: string): Monatsfortschritt {
  const tag = Number(heute.slice(8, 10))
  const tim = tageImMonat(heute)
  return { tag, tageImMonat: tim, anteil: tag / tim, hochrechnen: tag >= HOCHRECHNUNG_AB_TAG }
}

/** Fixkosten-Abbuchungen im laufenden Monat: schon fällig (bis heute) und noch offen (nach heute). */
export function fixTermine(entscheidungen: VertragsEntscheidung[], heute: string): { bisher: number; rest: number } {
  const start = heute.slice(0, 8) + '01'
  const ende = heute.slice(0, 8) + String(tageImMonat(heute)).padStart(2, '0')
  let bisher = 0
  let rest = 0
  for (const e of entscheidungen) {
    if (!e.zaehlt || e.art !== 'fix') continue
    for (const t of termineImFenster(e.vertrag, start, ende)) {
      if (t <= heute) bisher += e.vertrag.amount
      else rest += e.vertrag.amount
    }
  }
  return { bisher, rest }
}

/**
 * Hochrechnung bis Monatsende: Fixkosten nach ihren Abbuchungsterminen (nicht linear — 900 € Miete am 1. würden
 * sonst auf den ganzen Monat hochskaliert), nur der variable Rest läuft im Tagestempo weiter.
 *   variabelIst = max(0, Ist − schon fällige Fixkosten)
 *   Hochrechnung = Ist + noch offene Fixkosten + variabelIst / Tag × verbleibende Tage
 */
export function hochrechnen(ist: number, fix: { bisher: number; rest: number }, f: Monatsfortschritt): number | null {
  if (!f.hochrechnen) return null
  const variabelIst = Math.max(0, ist - fix.bisher)
  return ist + fix.rest + variabelIst / f.tag * (f.tageImMonat - f.tag)
}

const echt = (z: FlussZeile) => z.flow_kind === undefined || z.flow_kind === 'echt'

/** Ist-Ausgaben einer Buchungskategorie (inkl. Unterkategorien) im Monat `monat` (YYYY-MM). */
function istFuer(zeilen: FlussZeile[], kategorieId: string, monat: string): number {
  let s = 0
  for (const z of zeilen) {
    if (!echt(z) || z.month.slice(0, 7) !== monat) continue
    if (z.category_id === kategorieId || z.root_category_id === kategorieId) s += z.expense
  }
  return s
}

// ─── Kategorien ──────────────────────────────────────────────────────────────────────────

export interface KategorieZeile {
  id: string
  name: string
  icon: string | null
  /** Variable Posten pro Monat. */
  posten: number
  /** Zugeordnete, zählende Verträge pro Monat. */
  vertraege: number
  /** Plan = Posten + Verträge. */
  plan: number
  /** Optionale Obergrenze (monthly_budget). */
  limit: number | null
  /** Maßstab für die Ampel: das Limit, sonst der Plan. */
  rahmen: number | null
  zuordnung: Zuordnung
  /** Ist im laufenden Monat; null = keine Buchungskategorie zugeordnet. */
  ist: number | null
  hochrechnung: number | null
  ampel: Ampel
  anzahlPosten: number
  anzahlVertraege: number
}

export interface Uebersicht {
  kalkulation: Kalkulation
  kategorien: KategorieZeile[]
  vertraege: VertragsEntscheidung[]
  /** Zählende Fixkosten-Verträge ohne Budgetkategorie (eigener Block „Fixkosten"). */
  fixOhneKategorie: VertragsEntscheidung[]
  monat: Monatsfortschritt & {
    /** Alle echten privaten Ausgaben im laufenden Monat (ohne geschäftliche). */
    ist: number
    /** Geplante Monatsausgaben = Fixkosten + Variabel (ohne Puffer/Sparen). */
    plan: number
    hochrechnung: number | null
    /** Was beim aktuellen Tempo bis jetzt ausgegeben sein „dürfte“. */
    sollBisHeute: number
    ampel: Ampel
  }
  einkommen: Einkommen | null
}

export interface Einkommen {
  /** Durchschnittliches echtes Nettoeinkommen der letzten abgeschlossenen Monate. */
  schnitt: number
  monate: number
  /** schnitt / netto-Mindestgehalt. */
  deckung: number | null
  /** schnitt − netto-Mindestgehalt (positiv = Spielraum). */
  spielraum: number
}

export interface UebersichtEingabe {
  kategorien: BudgetKategorieEingabe[]
  posten: BudgetPostenEingabe[]
  vertraege: BudgetVertrag[]
  ziel: ZielEingabe | null
  buchungsKategorien: BuchungsKategorieEingabe[]
  /** Steuerrolle je Buchungskategorie, vererbt (effektiveRollen). */
  rollen: ReadonlyMap<string, string | null>
  zeilen: FlussZeile[]
  heute: string
  /** Wie viele abgeschlossene Monate in den Einkommensschnitt eingehen. */
  einkommenMonate?: number
}

const monatMinus = (heute: string, n: number): string => {
  const [j, m] = heute.split('-').map(Number)
  const idx = j * 12 + (m - 1) - n
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`
}

/** Schnitt der echten, privaten Einnahmen über die letzten `n` abgeschlossenen Monate (nur Monate mit Buchungen). */
export function einkommenSchnitt(zeilen: FlussZeile[], heute: string, n: number): { schnitt: number; monate: number } | null {
  const monate = new Set(Array.from({ length: n }, (_, i) => monatMinus(heute, i + 1)))
  const proMonat = new Map<string, number>()
  for (const z of zeilen) {
    const m = z.month.slice(0, 7)
    if (!monate.has(m) || !echt(z) || istGeschaeftlich(z.tax_role)) continue
    proMonat.set(m, (proMonat.get(m) ?? 0) + z.income)
  }
  const werte = [...proMonat.values()]
  if (werte.length === 0) return null
  return { schnitt: werte.reduce((s, w) => s + w, 0) / werte.length, monate: werte.length }
}

export function berechneUebersicht(e: UebersichtEingabe): Uebersicht {
  const vertraege = e.vertraege
    .map(v => entscheideVertrag(v, e.rollen, e.heute))
    .sort((a, b) => Number(b.zaehlt) - Number(a.zaehlt) || b.monatlich - a.monatlich)
  const kalkulation = kalkuliere(vertraege, e.posten, e.ziel)
  const fort = monatsfortschritt(e.heute)
  const monat = e.heute.slice(0, 7)
  const kategorieIds = new Set(e.kategorien.map(k => k.id))

  const kategorien: KategorieZeile[] = e.kategorien.map(k => {
    const eigenePosten = e.posten.filter(p => p.category_id === k.id)
    const eigeneVertraege = vertraege.filter(v => v.zaehlt && v.art === 'fix' && v.vertrag.budget_category_id === k.id)
    const posten = eigenePosten.reduce((s, p) => s + postenMonatlich(p), 0)
    const vSumme = eigeneVertraege.reduce((s, v) => s + v.monatlich, 0)
    const plan = posten + vSumme
    const limit = k.monthly_budget != null && Number(k.monthly_budget) > 0 ? Number(k.monthly_budget) : null
    const rahmen = limit ?? (plan > 0 ? plan : null)
    const z = zuordnung(k, e.buchungsKategorien)
    const ist = z ? istFuer(e.zeilen, z.kategorieId, monat) : null
    const hochrechnung = ist != null ? hochrechnen(ist, fixTermine(eigeneVertraege, e.heute), fort) : null
    return {
      id: k.id, name: k.name, icon: k.icon, posten, vertraege: vSumme, plan, limit, rahmen,
      zuordnung: z, ist, hochrechnung,
      ampel: ist == null ? 'neutral' : ampel(hochrechnung ?? ist, rahmen),
      anzahlPosten: eigenePosten.length, anzahlVertraege: eigeneVertraege.length,
    }
  })

  const fixOhneKategorie = vertraege.filter(v =>
    v.zaehlt && v.art === 'fix' && !(v.vertrag.budget_category_id && kategorieIds.has(v.vertrag.budget_category_id)))

  // Gesamt-Ist: alle echten privaten Ausgaben des Monats (geschäftliche laufen über die EÜR).
  const istMonat = e.zeilen
    .filter(z => echt(z) && z.month.slice(0, 7) === monat && !istGeschaeftlich(z.tax_role))
    .reduce((s, z) => s + z.expense, 0)
  const planMonat = kalkulation.fixkosten + kalkulation.variabel
  const hochrechnungMonat = hochrechnen(istMonat, fixTermine(vertraege, e.heute), fort)

  const ek = einkommenSchnitt(e.zeilen, e.heute, e.einkommenMonate ?? 3)
  const einkommen: Einkommen | null = ek
    ? {
        ...ek,
        deckung: kalkulation.netto > 0 ? ek.schnitt / kalkulation.netto : null,
        spielraum: ek.schnitt - kalkulation.netto,
      }
    : null

  return {
    kalkulation,
    kategorien,
    vertraege,
    fixOhneKategorie,
    monat: {
      ...fort,
      ist: istMonat,
      plan: planMonat,
      hochrechnung: hochrechnungMonat,
      sollBisHeute: planMonat * fort.anteil,
      ampel: ampel(hochrechnungMonat ?? istMonat, planMonat),
    },
    einkommen,
  }
}
