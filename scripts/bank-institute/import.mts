#!/usr/bin/env node
/**
 * Befuellt public.bank_institutes (Bankensuche im Bankverbindungs-Formular). Siehe docs/bankensuche.md.
 *
 *   node --experimental-strip-types scripts/bank-institute/import.mts            Bundesbank-Datei laden, importieren
 *   node --experimental-strip-types scripts/bank-institute/import.mts --dry-run  nur Statistik, nichts schreiben
 *   ... --bundesbank <datei.csv>   lokale BLZ-Datei statt Download (Bundesbank „blz-aktuell-csv“, Latin-1, ;-getrennt)
 *   ... --dk <datei.csv>           offizielle FinTS-Institutsliste der DK (fuer registrierte Produkte): ihre URLs
 *                                  ersetzen die Liste von 2022; die geprueften Korrekturen gelten danach weiter.
 *
 * Quellen:
 *   - Bundesbank-BLZ-Datei: aktuelle Namen, Ort, BIC. Frei, erscheint quartalsweise -> Skript alle 3 Monate laufen lassen.
 *   - fints-institute-dk-2022.json (daneben): CC0-Auszug der DK-Liste aus dem npm-Paket fints-institute-db 0.16.0.
 * Nur Hauptstellen (Merkmal 1). Zeilen, die in der neuen Bundesbank-Datei fehlen, werden geloescht.
 * Braucht NEXT_PUBLIC_SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY aus .env.local.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { gruppeFuer, korrigiereInstitut, suchText } from '../../src/lib/fints/institute.ts'

const HIER = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HIER, '../..')
const BUNDESBANK_SEITE =
  'https://www.bundesbank.de/de/aufgaben/unbarer-zahlungsverkehr/serviceangebot/bankleitzahlen/download-bankleitzahlen-602592'

const args = process.argv.slice(2)
const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const trocken = args.includes('--dry-run')

/** Einfacher ;-CSV-Parser mit "…"-Feldern ("" = Anfuehrungszeichen). Reicht fuer Bundesbank und DK. */
function csv(text: string): string[][] {
  const zeilen: string[][] = []
  for (const zeile of text.split(/\r?\n/)) {
    if (!zeile.trim()) continue
    const felder: string[] = []
    let cur = '', inQ = false
    for (let i = 0; i < zeile.length; i++) {
      const ch = zeile[i]
      if (inQ) {
        if (ch === '"' && zeile[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') inQ = false; else cur += ch
      } else if (ch === '"') inQ = true
      else if (ch === ';') { felder.push(cur); cur = '' } else cur += ch
    }
    felder.push(cur)
    zeilen.push(felder.map((f) => f.trim()))
  }
  return zeilen
}

async function bundesbankText(): Promise<string> {
  const datei = arg('--bundesbank')
  if (datei) return new TextDecoder('latin1').decode(readFileSync(datei))
  const seite = await (await fetch(BUNDESBANK_SEITE, { headers: { 'User-Agent': 'Mozilla/5.0' } })).text()
  const link = seite.match(/href="([^"]*blz-aktuell-csv[^"]*\.csv)"/)?.[1]
  if (!link) throw new Error('Link zur BLZ-CSV auf der Bundesbank-Seite nicht gefunden. Datei von Hand laden und --bundesbank nutzen.')
  const res = await fetch(new URL(link, BUNDESBANK_SEITE), { headers: { 'User-Agent': 'Mozilla/5.0' } })
  if (!res.ok) throw new Error(`Bundesbank-Download: HTTP ${res.status}`)
  return new TextDecoder('latin1').decode(await res.arrayBuffer())
}

type DkEintrag = { blz: string; name: string; url: string | null; org: string | null }

function dkListe(): Map<string, DkEintrag> {
  const basis = JSON.parse(readFileSync(resolve(HIER, 'fints-institute-dk-2022.json'), 'utf8')) as DkEintrag[]
  const map = new Map(basis.map((e) => [e.blz, e]))
  const datei = arg('--dk')
  if (datei) {
    // Offizielle DK-Liste: Spalten per Kopfzeile finden (BLZ, Organisation, „PIN/TAN-Zugang URL“).
    const roh = readFileSync(datei)
    const text = new TextDecoder(roh.includes(0xc3) ? 'utf-8' : 'latin1').decode(roh)
    const [kopf, ...zeilen] = csv(text)
    const iBlz = kopf.findIndex((k) => /^blz$/i.test(k))
    const iUrl = kopf.findIndex((k) => /pin.?tan.*url/i.test(k))
    const iOrg = kopf.findIndex((k) => /organisation/i.test(k))
    const iName = kopf.findIndex((k) => /^institut$/i.test(k))
    if (iBlz < 0 || iUrl < 0) throw new Error(`DK-Liste: Spalten BLZ / PIN-TAN-URL nicht gefunden (Kopf: ${kopf.join(' | ')})`)
    let n = 0
    for (const z of zeilen) {
      const blz = (z[iBlz] ?? '').replace(/\D/g, '')
      const url = (z[iUrl] ?? '').trim()
      if (blz.length !== 8 || !url) continue
      map.set(blz, { blz, name: z[iName] ?? map.get(blz)?.name ?? '', url, org: (iOrg >= 0 ? z[iOrg] : null) || map.get(blz)?.org || null })
      n++
    }
    console.log(`DK-Liste: ${n} URLs uebernommen.`)
  }
  return map
}

async function main() {
  const env = resolve(ROOT, '.env.local')
  if (existsSync(env)) process.loadEnvFile(env)

  const [kopf, ...zeilen] = csv(await bundesbankText())
  const spalte = (re: RegExp) => { const i = kopf.findIndex((k) => re.test(k)); if (i < 0) throw new Error(`Spalte ${re} fehlt`); return i }
  const iBlz = spalte(/^bankleitzahl$/i), iMerkmal = spalte(/^merkmal$/i), iName = spalte(/^bezeichnung$/i)
  const iOrt = spalte(/^ort$/i), iBic = spalte(/^bic$/i)
  const dk = dkListe()
  const quelleDk = arg('--dk') ? 'dk-aktuell' : 'dk-2022'
  const jetzt = new Date().toISOString()

  const reihen = zeilen
    .filter((z) => z[iMerkmal] === '1' && /^\d{8}$/.test(z[iBlz] ?? ''))
    .map((z) => {
      const blz = z[iBlz], name = z[iName], ort = z[iOrt] || null, bic = z[iBic] || null
      const d = dk.get(blz)
      const { fintsUrl, fintsBlz } = korrigiereInstitut(blz, name, d?.url ?? null)
      const korrigiert = fintsUrl !== (d?.url ?? null) || fintsBlz !== null
      return {
        blz, name, city: ort, bic,
        fints_url: fintsUrl,
        fints_blz: fintsBlz,
        bank_group: gruppeFuer(d?.org ?? null, fintsUrl, name),
        merged: /-alt-/i.test(name),
        url_source: fintsUrl ? (korrigiert ? 'korrigiert-2026-12' : quelleDk) : null,
        search_text: suchText({ blz, name, ort, bic }),
        updated_at: jetzt,
      }
    })

  const mitUrl = reihen.filter((r) => r.fints_url).length
  console.log(`Bundesbank: ${reihen.length} Institute (Hauptstellen), davon ${mitUrl} mit FinTS-URL, ` +
    `${reihen.filter((r) => r.url_source === 'korrigiert-2026-12').length} korrigiert, ${reihen.filter((r) => r.merged).length} fusioniert.`)
  if (reihen.length < 1000) throw new Error('Verdaechtig wenige Institute, Abbruch (Dateiformat geaendert?).')
  if (trocken) { console.log('--dry-run: nichts geschrieben.'); return }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY fehlen (.env.local).')
  const db = createClient(url, key, { auth: { persistSession: false } })
  for (let i = 0; i < reihen.length; i += 500) {
    const { error } = await db.from('bank_institutes').upsert(reihen.slice(i, i + 500), { onConflict: 'blz' })
    if (error) throw new Error(`Upsert: ${error.message}`)
  }
  const { error: delErr, count } = await db.from('bank_institutes').delete({ count: 'exact' }).lt('updated_at', jetzt)
  if (delErr) throw new Error(`Aufraeumen: ${delErr.message}`)
  console.log(`Fertig: ${reihen.length} geschrieben, ${count ?? 0} veraltete entfernt.`)
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1) })
