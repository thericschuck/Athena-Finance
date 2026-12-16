'use client'

/**
 * Bankensuche (Combobox): Name/Ort, BLZ oder IBAN eingeben, Bank waehlen. Daten: GET /api/bank/institutes.
 * Nach der Wahl prueft BankAuswahl den FinTS-Server anonym (POST /api/bank/institutes/check), noch bevor jemand
 * Zugangsdaten eintippt. Konzept: docs/bankensuche.md.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { CheckCircle2, Loader2, Search, XCircle } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { deuteSuche, type Institut } from '@/lib/fints/institute'

const VERZOEGERUNG_MS = 250

export function BankSuche({ onWahl, autoFocus }: { onWahl: (i: Institut) => void; autoFocus?: boolean }) {
  const id = useId()
  const [eingabe, setEingabe] = useState('')
  const [treffer, setTreffer] = useState<Institut[]>([])
  const [hinweis, setHinweis] = useState<string | null>(null)
  const [laedt, setLaedt] = useState(false)
  const [offen, setOffen] = useState(false)
  const [aktiv, setAktiv] = useState(0)
  const anfrageNr = useRef(0)
  // Aktuelle onWahl ohne den Such-Effekt bei jedem Render des Formulars neu zu starten.
  const onWahlRef = useRef(onWahl)
  useEffect(() => { onWahlRef.current = onWahl })

  useEffect(() => {
    const q = eingabe.trim()
    if (q.length < 2) { setTreffer([]); setHinweis(null); setLaedt(false); return }
    const nr = ++anfrageNr.current
    setLaedt(true)
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/bank/institutes?q=${encodeURIComponent(q)}`)
        const body = await res.json().catch(() => ({})) as { treffer?: Institut[]; hinweis?: string | null; error?: string }
        if (nr !== anfrageNr.current) return // eine neuere Eingabe ist schon unterwegs
        const liste = body.treffer ?? []
        // Gueltige IBAN mit eindeutiger Bank: direkt uebernehmen, kein Klick in die Liste noetig.
        const a = deuteSuche(q)
        if (res.ok && a.art === 'blz' && a.ausIban && liste.length === 1) {
          setOffen(false)
          onWahlRef.current(liste[0])
          return
        }
        setTreffer(liste)
        setHinweis(res.ok ? body.hinweis ?? null : body.error ?? 'Suche fehlgeschlagen')
        setAktiv(0)
        setOffen(true)
      } catch {
        if (nr === anfrageNr.current) setHinweis('Suche fehlgeschlagen (keine Antwort)')
      } finally {
        if (nr === anfrageNr.current) setLaedt(false)
      }
    }, VERZOEGERUNG_MS)
    return () => clearTimeout(t)
  }, [eingabe])

  function waehle(i: Institut) {
    setOffen(false)
    onWahl(i)
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOffen(true); setAktiv((a) => Math.min(a + 1, treffer.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAktiv((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter' && offen && treffer[aktiv]) { e.preventDefault(); waehle(treffer[aktiv]) }
    else if (e.key === 'Escape') setOffen(false)
  }

  const listeId = `${id}-liste`
  return (
    <div className="relative space-y-1.5">
      <label htmlFor={`${id}-q`} className="text-sm font-medium">IBAN eines Kontos bei dieser Bank</label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={`${id}-q`} value={eingabe} autoFocus={autoFocus} autoComplete="off" spellCheck={false}
          placeholder="DE12 3456 7890 …"
          className="pl-8"
          role="combobox" aria-expanded={offen && treffer.length > 0} aria-controls={listeId} aria-autocomplete="list"
          aria-activedescendant={offen && treffer[aktiv] ? `${id}-o-${treffer[aktiv].blz}` : undefined}
          onChange={(e) => setEingabe(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => treffer.length > 0 && setOffen(true)}
          onBlur={() => setTimeout(() => setOffen(false), 150)}
        />
        {laedt && <Loader2 className="absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />}
      </div>
      <p className="text-xs text-muted-foreground">
        Einfach die IBAN einfügen, die Bank wird automatisch erkannt. Die IBAN wird nicht gespeichert.
        Alternativ geht auch der Bankname mit Ort oder die BLZ.
      </p>
      {hinweis && <p className="text-xs text-muted-foreground" role="status">{hinweis}</p>}
      {offen && treffer.length > 0 && (
        <ul
          id={listeId} role="listbox"
          className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border border-border bg-popover p-1 shadow-md"
        >
          {treffer.map((i, n) => (
            <li
              key={i.blz} id={`${id}-o-${i.blz}`} role="option" aria-selected={n === aktiv}
              className={`cursor-pointer rounded px-2 py-1.5 text-sm ${n === aktiv ? 'bg-muted' : ''}`}
              onMouseEnter={() => setAktiv(n)}
              onMouseDown={(e) => { e.preventDefault(); waehle(i) }}
            >
              <span className="block truncate">{i.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {[i.ort, `BLZ ${i.blz}`, i.fusioniert && 'fusioniert', !i.fintsUrl && 'keine FinTS-Adresse bekannt'].filter(Boolean).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type Pruefung = { status: 'laeuft' } | { status: 'ok'; text: string } | { status: 'fehler'; text: string } | { status: 'keine' }

/** Gewaehlte Bank mit anonymem Server-Check. */
export function BankAuswahl({ institut, onAendern }: { institut: Institut; onAendern: () => void }) {
  const [pruefung, setPruefung] = useState<Pruefung>({ status: institut.fintsUrl ? 'laeuft' : 'keine' })

  useEffect(() => {
    if (!institut.fintsUrl) { setPruefung({ status: 'keine' }); return }
    let aktuell = true
    setPruefung({ status: 'laeuft' })
    fetch('/api/bank/institutes/check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blz: institut.blz }),
    })
      .then(async (res) => {
        const b = await res.json().catch(() => ({})) as { ok?: boolean; bankName?: string | null; fehler?: string | null; error?: string }
        if (!aktuell) return
        if (res.ok && b.ok) setPruefung({ status: 'ok', text: `Bankserver erreichbar${b.bankName ? ` (${b.bankName})` : ''}` })
        else setPruefung({ status: 'fehler', text: b.fehler ?? b.error ?? 'Bankserver antwortet nicht' })
      })
      .catch(() => aktuell && setPruefung({ status: 'fehler', text: 'Prüfung fehlgeschlagen (keine Antwort)' }))
    return () => { aktuell = false }
  }, [institut.blz, institut.fintsUrl])

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">Bank</p>
      <div className="flex items-start justify-between gap-2 rounded-md border border-border px-3 py-2">
        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-sm font-medium">{institut.name}</p>
          <p className="text-xs text-muted-foreground">
            {[institut.ort, `BLZ ${institut.blz}`, institut.bic].filter(Boolean).join(' · ')}
          </p>
          <p className="flex gap-1.5 text-xs" role="status">
            {pruefung.status === 'laeuft' && <><Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-muted-foreground" /><span className="text-muted-foreground">Prüfe Bankserver (ohne Zugangsdaten)…</span></>}
            {pruefung.status === 'ok' && <><CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" /><span className="text-muted-foreground">{pruefung.text}</span></>}
            {pruefung.status === 'fehler' && <><XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" /><span className="text-destructive">{pruefung.text}. Adresse unter „Erweitert“ prüfen.</span></>}
            {pruefung.status === 'keine' && <><XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" /><span className="text-destructive">Keine FinTS-Adresse bekannt. Bitte unter „Erweitert“ eintragen (steht meist auf der Website der Bank unter „FinTS“ oder „HBCI“).</span></>}
          </p>
          {institut.fusioniert && (
            <p className="text-xs text-muted-foreground">
              Dieses Institut ist fusioniert. Klappt die Anmeldung nicht, nach dem neuen Namen der Bank suchen.
            </p>
          )}
          {institut.fintsBlz && (
            <p className="text-xs text-muted-foreground">Für die Anmeldung wird die BLZ {institut.fintsBlz} der Hauptstelle verwendet.</p>
          )}
        </div>
        <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs" onClick={onAendern}>Ändern</Button>
      </div>
    </div>
  )
}
