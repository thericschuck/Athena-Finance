'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Archive, RotateCcw } from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { fmtCurrency } from '@/lib/format'
import { schliesseKonto, oeffneKontoWieder } from '@/app/(dashboard)/finance/accounts/actions'

/**
 * Konto-Lebenszyklus (docs/konto-lebenszyklus.md): Konto schliessen und Schliessung aufheben.
 * Schliessen behaelt Buchungen und Verlauf; ab dem Stichtag zaehlt das Konto nicht mehr (Salden, Nettovermoegen).
 */

const KEINER = '__keiner__'

/** Heute in Berliner Zeit (YYYY-MM-DD), wie die Server-Action prueft. */
function heuteBerlin(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date())
}

export interface NachfolgerOption { id: string; name: string }

export function KontoSchliessenDialog({
  kontoId, name, saldo, waehrung, locale, istBank, optionen, hervorgehoben = false,
}: {
  kontoId: string
  name: string
  saldo: number | null
  waehrung: string
  locale: string
  istBank: boolean
  /** Moegliche Nachfolger: andere aktive Konten. */
  optionen: NachfolgerOption[]
  /** Als beschrifteter Knopf statt Icon (bei „Bank liefert nicht mehr“). */
  hervorgehoben?: boolean
}) {
  const router = useRouter()
  const [offen, setOffen] = useState(false)
  const [datum, setDatum] = useState(heuteBerlin)
  const [nachfolger, setNachfolger] = useState<string>(KEINER)
  const [fehler, setFehler] = useState<string | null>(null)
  const [laeuft, start] = useTransition()

  const restsaldo = saldo !== null && Math.abs(saldo) >= 0.005 ? saldo : null

  function schliessen() {
    setFehler(null)
    start(async () => {
      const r = await schliesseKonto(kontoId, datum, nachfolger === KEINER ? null : nachfolger)
      if (r.error) setFehler(r.error)
      else {
        setOffen(false)
        router.refresh()
      }
    })
  }

  return (
    <Dialog
      open={offen}
      onOpenChange={(next) => {
        if (laeuft) return
        setOffen(next)
        if (next) { setFehler(null); setDatum(heuteBerlin()) }
      }}
    >
      <DialogTrigger asChild>
        {hervorgehoben ? (
          <Button variant="outline" size="sm" className="h-10 gap-1.5 px-2.5 text-xs md:h-7">
            <Archive className="size-3.5" aria-hidden />
            Schließen
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-10 text-muted-foreground md:size-8"
            aria-label={`${name} schließen`}
            title="Konto schließen"
          >
            <Archive className="size-3.5" />
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Konto schließen</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <p className="text-muted-foreground">
            Buchungen und Verlauf bleiben erhalten. Ab dem Schließdatum zählt das Konto nicht mehr zu Salden und
            Nettovermögen; für die Tage davor bleibt es im Verlauf. Das Konto wandert ins Archiv
            {istBank ? ' und bekommt keine neuen Tagessalden von der Bank mehr' : ''}.
          </p>

          <div className="space-y-1.5">
            <Label htmlFor={`schliessen-datum-${kontoId}`}>Geschlossen ab</Label>
            <Input
              id={`schliessen-datum-${kontoId}`}
              type="date"
              value={datum}
              max={heuteBerlin()}
              onChange={(e) => setDatum(e.target.value)}
              className="h-10 md:h-9"
            />
            <p className="text-xs text-muted-foreground">Erster Tag, an dem es das Konto nicht mehr gibt.</p>
          </div>

          <div className="space-y-1.5">
            <Label>Nachfolgekonto (optional)</Label>
            <Select value={nachfolger} onValueChange={setNachfolger}>
              <SelectTrigger className="h-10 w-full md:h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={KEINER}>Kein Nachfolger</SelectItem>
                {optionen.map((o) => (
                  <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Wird am geschlossenen Konto verlinkt, z. B. das neue Gemeinschaftskonto.</p>
          </div>

          {restsaldo !== null && (
            <p className="rounded-md bg-warning/10 px-3 py-2 text-warning" role="status">
              Das Konto hat noch einen Saldo von{' '}
              <span className="font-medium tabular-nums">{fmtCurrency(restsaldo, waehrung, locale, { fractionDigits: 2 })}</span>.
              {istBank
                ? ' Am besten erst den Restbetrag überweisen und den nächsten Abruf abwarten; ab dem Schließdatum zählt er sonst einfach nicht mehr.'
                : ' Ab dem Schließdatum zählt er nicht mehr — vorher ggf. auf 0 setzen oder umbuchen.'}
            </p>
          )}

          {fehler && <p className="text-destructive" role="alert">{fehler}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" className="h-10 md:h-8" onClick={() => setOffen(false)} disabled={laeuft}>
            Abbrechen
          </Button>
          <Button type="button" className="h-10 md:h-8" disabled={laeuft || !datum} onClick={schliessen}>
            {laeuft ? 'Wird geschlossen…' : 'Konto schließen'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function KontoWiederOeffnen({ kontoId, name }: { kontoId: string; name: string }) {
  const router = useRouter()
  const [laeuft, start] = useTransition()
  const [fehler, setFehler] = useState<string | null>(null)

  return (
    <>
      <ConfirmDialog
        title={`„${name}“ wieder öffnen?`}
        description="Schließdatum und Nachfolger werden entfernt, das Konto zählt wieder zu Salden und Nettovermögen."
        confirmLabel="Wieder öffnen"
        destructive={false}
        onConfirm={() => start(async () => {
          setFehler(null)
          const r = await oeffneKontoWieder(kontoId)
          if (r.error) setFehler(r.error)
          else router.refresh()
        })}
      >
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-10 text-muted-foreground md:size-8"
          aria-label={`${name} wieder öffnen`}
          title="Wieder öffnen"
          disabled={laeuft}
        >
          <RotateCcw className="size-3.5" />
        </Button>
      </ConfirmDialog>
      {fehler && <span className="text-[11px] text-destructive" role="alert">{fehler}</span>}
    </>
  )
}
