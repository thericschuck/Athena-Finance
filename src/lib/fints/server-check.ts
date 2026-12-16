/**
 * Anonymer FinTS-Dialog (Stufe 1 von „Verbindung testen“): prueft BLZ, Bank-URL und Produkt-ID, OHNE Zugangsdaten.
 * Kein Sperrrisiko (es wird keine PIN gesendet), keine Freigabe noetig. Antwortet die Bank mit ihren Bankparametern
 * (HIBPA), stimmen Server und BLZ; ein 9xxx-Code nennt sonst den Grund im Klartext der Bank.
 *
 * Nachricht nach FinTS 3.0 (Formals, anonymer Zugang): HKIDN mit Kunden-ID 9999999999 und Kundensystem-ID 0,
 * HKVVB mit BPD/UPD-Version 0 und der registrierten Produkt-ID. Rein und ohne Netz testbar: build/parse.
 */

export interface ServerCheckResult {
  ok: boolean
  /** Name des Instituts laut BPD (HIBPA), z. B. „Sparkasse Aschaffenburg-Miltenberg“. */
  bankName: string | null
  /** Rueckmeldungen der Bank (HIRMG/HIRMS): Code + Text. */
  meldungen: { code: string; text: string }[]
  /** Fehlertext fuer die UI, wenn !ok. */
  fehler: string | null
}

const HEAD_TEMPLATE = "HNHBK:1:3+000000000000+300+0+1'"

/** Baut die anonyme Dialoginitialisierung (Klartext, vor Base64). */
export function buildAnonDialog(blz: string, productId: string): string {
  const body = `HKIDN:2:2+280:${blz}+9999999999+0+0'HKVVB:3:3+0+0+0+${productId}+1.0'HNHBS:4:1+1'`
  const total = HEAD_TEMPLATE.length + body.length
  return `HNHBK:1:3+${String(total).padStart(12, '0')}+300+0+1'${body}`
}

/** Segmente trennen: ' beendet ein Segment, ?' ist ein maskiertes Apostroph. */
function segmente(raw: string): string[] {
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === '?' && i + 1 < raw.length) { cur += raw[i + 1]; i++; continue }
    if (ch === "'") { out.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur) out.push(cur)
  return out
}

/** Wertet die (bereits Base64-dekodierte) Antwort aus. */
export function parseAnonResponse(raw: string): ServerCheckResult {
  const meldungen: { code: string; text: string }[] = []
  let bankName: string | null = null
  for (const seg of segmente(raw)) {
    const kopf = seg.slice(0, 5)
    if (kopf === 'HIRMG' || kopf === 'HIRMS') {
      // HIRMS:4:2:3+0020::Text+3050::Text — Datenelementgruppen nach dem Kopf
      for (const deg of seg.split('+').slice(1)) {
        const [code, , text] = deg.split(':')
        if (/^\d{4}$/.test(code ?? '')) meldungen.push({ code, text: (text ?? '').trim() })
      }
    } else if (kopf === 'HIBPA') {
      // HIBPA:4:3:3+<BPD-Version>+280:<BLZ>+<Name>+...
      bankName = seg.split('+')[3]?.trim() || null
    }
  }
  // HIRMG traegt meist nur den Sammelcode (9050 „Nachricht enthaelt Fehler“, 9800 „Dialog abgebrochen“), der eigentliche
  // Grund steht in HIRMS. Deshalb den ersten spezifischen 9xxx-Code bevorzugen.
  const fehler9 = meldungen.filter((m) => m.code.startsWith('9'))
  const fehlerMeldung = fehler9.find((m) => m.code !== '9050' && m.code !== '9800') ?? fehler9[0]
  // 9400 „Der anonyme Dialog wird nicht unterstuetzt“ (z. B. ING): Ein FinTS-Server hat geantwortet, nur testen laesst er
  // sich ohne Zugangsdaten nicht weiter. Kein Grund, die Anmeldung (Stufe 2) zu blockieren.
  if (fehlerMeldung?.code === '9400') {
    return { ok: true, bankName: bankName ?? 'FinTS-Server antwortet (anonymer Test von der Bank nicht unterstützt)', meldungen, fehler: null }
  }
  const ok = !fehlerMeldung && bankName !== null
  return {
    ok,
    bankName,
    meldungen,
    fehler: ok
      ? null
      : fehlerMeldung
        ? `Die Bank lehnt ab: ${fehlerMeldung.code} ${fehlerMeldung.text}`.trim()
        : 'Die Bank hat keine Bankparameter geliefert. Stimmen BLZ und Bank-URL zusammen?',
  }
}

/**
 * Fuehrt den anonymen Dialog gegen die Bank aus. `url` muss vorher mit validateFintsUrl geprueft sein
 * (in bank_connections ist sie das immer). Netzfehler werden als Ergebnis zurueckgegeben, nicht geworfen.
 */
export async function checkFintsServer(url: string, blz: string, productId: string): Promise<ServerCheckResult> {
  const leer = { bankName: null, meldungen: [] }
  try {
    const nachricht = Buffer.from(buildAnonDialog(blz, productId), 'latin1').toString('base64')
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: nachricht,
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    })
    if (!res.ok) return { ok: false, ...leer, fehler: `Der Bankserver antwortet mit HTTP ${res.status}. Ist die Bank-URL richtig?` }
    const text = Buffer.from((await res.text()).trim(), 'base64').toString('latin1')
    if (!text.startsWith('HNHBK')) {
      return { ok: false, ...leer, fehler: 'Unter dieser Adresse antwortet kein FinTS-Server. Ist die Bank-URL richtig?' }
    }
    return parseAnonResponse(text)
  } catch (err) {
    const grund = err instanceof Error && err.name === 'TimeoutError' ? 'Zeitüberschreitung' : 'nicht erreichbar'
    return { ok: false, ...leer, fehler: `Der Bankserver ist ${grund}. Ist die Bank-URL richtig?` }
  }
}
