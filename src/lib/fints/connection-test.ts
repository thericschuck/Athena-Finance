/**
 * „Verbindung testen“ (Einstellungen -> Bankverbindungen): prueft EINE Verbindung, ohne Buchungen oder Salden zu importieren.
 *
 *   Stufe 1 (server): anonymer FinTS-Dialog (server-check.ts) — BLZ, Bank-URL, Produkt-ID. Ohne Zugangsdaten, kein Sperrrisiko.
 *   Stufe 2 (login):  Anmeldung mit Kennung/PIN, TAN-Geraet ermitteln, Kontenliste abrufen. Auf Vercel ueber die Python-Function
 *                     (`api/bank-sync.py?test=<id>`), lokal ueber den Sidecar (`--no-txns`). Laeuft nur, wenn Stufe 1 ok ist —
 *                     so kostet ein Tippfehler in BLZ/URL nie einen PIN-Versuch.
 *
 * Der Client-State wird wie beim Sync gespeichert: Hat der Test eine Freigabe gekostet, spart sie der naechste Sync.
 * `last_error` wird gesetzt bzw. geleert, `last_sync_at` nie (es wurde nichts abgerufen).
 */
import { checkFintsServer } from './server-check'
import { getBankConnection, resolveConnectionsForUser, setConnectionError } from './connections'
import { isCloudRuntime } from './index'
import { runSidecar } from './sidecar'
import { loadBankClientState, saveBankClientState } from './state'

export interface TestSchritt {
  key: 'server' | 'login'
  titel: string
  /** null = nicht ausgefuehrt (vorige Stufe gescheitert). */
  ok: boolean | null
  text: string
}

export interface VerbindungsTest {
  ok: boolean
  schritte: TestSchritt[]
  /** Gefundene Konten, IBAN maskiert („DE02 …0557“). */
  konten: string[]
  tanVerfahren: string | null
  tanMedium: string | null
  freigabeErfolgt: boolean
}

/** Rohfehler aus python-fints/Bank in einen Satz fuer Menschen uebersetzen. */
export function uebersetzeLoginFehler(roh: string): string {
  // Der Sidecar/die Function haengt den Originaltext der Bank an („Bank meldet: 9931 …“). Der bleibt immer
  // sichtbar: python-fints' eigene Meldungen („Authentication data wrong?“) raten oft daneben.
  const bank = roh.match(/Bank meldet: (.+)$/)?.[1]?.trim()
  const mitBank = (text: string) => (bank ? `${text} Die Bank meldet: ${bank}` : text)
  if (/could not fetch BPD|9010/i.test(roh)) {
    return mitBank('Die Bank hat die Anmeldung abgelehnt (Code 9010). Server und BLZ stimmen (Stufe 1); meist ist die Benutzerkennung ' +
      'falsch (Anmeldename bzw. Legitimations-ID, nicht die Kontonummer) oder die Bank verlangt einen TAN-Gerätenamen.')
  }
  if (/FinTSClientPINError|PIN oder Benutzerkennung|Zugangsdaten wurden/.test(roh)) {
    return mitBank('PIN oder Benutzerkennung wurden abgelehnt. Bitte prüfen, bevor du erneut testest: nach mehreren Fehlversuchen sperrt die Bank den Zugang.')
  }
  if (/FinTSDialogInitError/.test(roh)) {
    return mitBank(`Der Anmeldedialog mit der Bank ist gescheitert. ${roh.replace(/\s*\|\s*Bank meldet: .+$/, '')}`)
  }
  if (/Freigabe|SCA|timeout|Zeitüberschreitung/i.test(roh)) {
    return `Die Freigabe in der Banking-App kam nicht rechtzeitig (${roh}). Test erneut starten und in der App bestätigen.`
  }
  return roh
}

function maskIban(iban: string | null): string | null {
  const s = (iban ?? '').replace(/\s/g, '')
  return s.length > 8 ? `${s.slice(0, 4)} …${s.slice(-4)}` : s || null
}

type LoginErgebnis = { konten: string[]; tanVerfahren: string | null; tanMedium: string | null; freigabe: boolean; hinweise: string[] }

async function loginCloud(origin: string, userId: string, connectionId: string): Promise<LoginErgebnis> {
  const url = new URL(`${origin}/api/bank-sync`)
  url.searchParams.set('user', userId)
  url.searchParams.set('test', connectionId)
  const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } })
  const body = await res.json().catch(() => ({})) as {
    ok?: boolean; error?: string; skippedReason?: string; message?: string
    accounts?: { iban: string | null }[]; tanMechanism?: string | null; tanMedium?: string | null
    scaPerformed?: boolean; notes?: string[]
  }
  if (body.skippedReason === 'sca_required') throw new Error(body.message ?? 'Freigabe in der App erforderlich.')
  if (!res.ok || body.ok === false) throw new Error(body.error ?? `Verbindungstest fehlgeschlagen (HTTP ${res.status})`)
  return {
    konten: (body.accounts ?? []).map((a) => a.iban).filter((i): i is string => Boolean(i)),
    tanVerfahren: body.tanMechanism ?? null,
    tanMedium: body.tanMedium ?? null,
    freigabe: body.scaPerformed === true,
    hinweise: body.notes ?? [],
  }
}

async function loginLokal(userId: string, connectionId: string): Promise<LoginErgebnis> {
  const resolved = await resolveConnectionsForUser(userId)
  const conn = resolved.source === 'db' ? resolved.connections.find((c) => c.connectionId === connectionId) : undefined
  if (!conn) throw new Error('Bankverbindung nicht gefunden.')
  const state = await loadBankClientState(userId)
  try {
    const r = await runSidecar({ profiles: [conn], skipTransactions: true, state })
    await saveBankClientState(userId, r.state)
    const freigabe = Object.values(r.state ?? {}).some((s) => s.scaPerformed)
    return {
      konten: r.accounts.map((a) => maskIban(a.iban) ?? a.accountNumber ?? '').filter(Boolean),
      tanVerfahren: null,
      tanMedium: null,
      freigabe,
      hinweise: r.warnings ?? [],
    }
  } catch (err) {
    const s = (err as { state?: typeof state }).state
    if (s) await saveBankClientState(userId, s)
    throw err
  }
}

export async function testeBankverbindung(userId: string, connectionId: string, origin: string): Promise<VerbindungsTest> {
  const conn = await getBankConnection(userId, connectionId)
  if (!conn) throw new Error('Bankverbindung nicht gefunden.')

  const ergebnis: VerbindungsTest = {
    ok: false, schritte: [], konten: [], tanVerfahren: null, tanMedium: null, freigabeErfolgt: false,
  }

  // Stufe 1: Server
  const productId = process.env.FINTS_PRODUCT_ID?.trim()
  const server = productId
    ? await checkFintsServer(conn.fintsUrl, conn.blz, productId)
    : { ok: false, bankName: null, meldungen: [], fehler: 'FINTS_PRODUCT_ID ist auf dem Server nicht gesetzt.' }
  ergebnis.schritte.push({
    key: 'server',
    titel: 'Bankserver & BLZ',
    ok: server.ok,
    text: server.ok ? `Erreichbar: ${server.bankName}` : (server.fehler ?? 'Unbekannter Fehler'),
  })
  if (!server.ok) {
    ergebnis.schritte.push({ key: 'login', titel: 'Anmeldung & Konten', ok: null, text: 'Nicht getestet, erst Stufe 1 beheben (spart PIN-Versuche).' })
    await setConnectionError(userId, connectionId, server.fehler)
    return ergebnis
  }

  // Stufe 2: Login
  try {
    const login = isCloudRuntime() ? await loginCloud(origin, userId, connectionId) : await loginLokal(userId, connectionId)
    ergebnis.konten = login.konten
    ergebnis.tanVerfahren = login.tanVerfahren
    ergebnis.tanMedium = login.tanMedium
    ergebnis.freigabeErfolgt = login.freigabe
    const anzahl = login.konten.length
    ergebnis.schritte.push({
      key: 'login',
      titel: 'Anmeldung & Konten',
      ok: true,
      text: anzahl === 0
        ? 'Anmeldung ok, aber die Bank meldet keine Konten für diesen Zugang.'
        : `Anmeldung ok, ${anzahl} ${anzahl === 1 ? 'Konto' : 'Konten'} gefunden.`,
    })
    ergebnis.ok = true
    if (!isCloudRuntime()) await setConnectionError(userId, connectionId, null)
  } catch (err) {
    const roh = err instanceof Error ? err.message : String(err)
    const text = uebersetzeLoginFehler(roh)
    ergebnis.schritte.push({ key: 'login', titel: 'Anmeldung & Konten', ok: false, text })
    // Die Cloud-Function hat last_error schon selbst gesetzt (Rohtext); lokal hier.
    if (!isCloudRuntime()) await setConnectionError(userId, connectionId, text)
  }
  return ergebnis
}
