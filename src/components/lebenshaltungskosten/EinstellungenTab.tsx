'use client'

import { useActionState } from 'react'
import { upsertIncomeTarget } from '@/app/(dashboard)/finance/budget/actions'
import type { IncomeTarget } from '@/app/(dashboard)/finance/budget/page'
import type { Kalkulation } from '@/lib/budget/rechnen'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useFormat } from '@/lib/hooks/use-format'

interface Props {
  target: IncomeTarget | null
  kalkulation: Kalkulation
}

const PARAMETER = [
  { name: 'buffer_pct', label: 'Puffer', fallback: 15, hilfe: 'Aufschlag auf die variablen Kosten für Ungeplantes. Fixkosten stehen vertraglich fest und bekommen keinen Puffer.' },
  { name: 'savings_pct', label: 'Sparquote (Minimum)', fallback: 10, hilfe: 'Mindestanteil der Lebenshaltung, der gespart wird. Laufende Sparverträge zählen darauf an — es zählt der höhere Wert.' },
  { name: 'tax_pct', label: 'Steuern & Abgaben', fallback: 30, hilfe: 'Pauschaler Planwert für den Schritt netto → brutto (Steuer + Sozialabgaben). Kein exakter Steuersatz.' },
] as const

export function EinstellungenTab({ target, kalkulation: k }: Props) {
  const [state, dispatch, pending] = useActionState(upsertIncomeTarget, null)
  const { fmtBetragEuro: fmt } = useFormat()

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <form action={dispatch} className="space-y-5 rounded-xl border border-border bg-card p-6">
        <div>
          <h2 className="text-sm font-semibold">Parameter des Mindestgehalts</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Gelten nur für dich (nicht für den Haushalt).</p>
        </div>
        {target?.id && <input type="hidden" name="id" value={target.id} />}
        <input type="hidden" name="label" value={target?.label ?? 'Standard'} />

        {PARAMETER.map(p => (
          <div key={p.name} className="space-y-1.5">
            <Label htmlFor={`ziel-${p.name}`}>{p.label}</Label>
            <div className="relative max-w-40">
              <Input
                id={`ziel-${p.name}`}
                name={p.name}
                type="number"
                min="0"
                max="100"
                step="0.5"
                defaultValue={target?.[p.name] ?? p.fallback}
                className="pr-8 text-right tabular-nums"
              />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">%</span>
            </div>
            <p className="text-xs text-muted-foreground">{p.hilfe}</p>
          </div>
        ))}

        <div className="flex items-center gap-3 pt-1">
          <Button type="submit" disabled={pending}>{pending ? 'Speichern…' : 'Speichern'}</Button>
          {state && 'error' in state && <p className="text-sm text-danger" role="alert">{state.error}</p>}
          {state && 'success' in state && <p className="text-sm text-success">Gespeichert.</p>}
        </div>
      </form>

      <div className="space-y-4 rounded-xl border border-border bg-muted/30 p-6">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">So wird gerechnet</h3>
        <ol className="space-y-3 text-sm">
          <Schritt nr={1} titel="Fixkosten" formel="Σ Verträge im Budget, auf den Monat umgerechnet" wert={fmt(k.fixkosten)} />
          <Schritt nr={2} titel="Variable Kosten" formel="Σ (Preis × Menge) / Intervall-Tage × 30" wert={fmt(k.variabel)} />
          <Schritt nr={3} titel="Puffer" formel={`Variable Kosten × ${k.ziel.buffer_pct} %`} wert={fmt(k.puffer)} />
          <Schritt nr={4} titel="Sparen" formel={`max(Sparverträge ${fmt(k.sparenFest)}, Lebenshaltung × ${k.ziel.savings_pct} % = ${fmt(k.sparenQuote)})`} wert={fmt(k.sparen)} />
          <Schritt nr={5} titel="Netto-Mindestgehalt" formel="Fixkosten + Variabel + Puffer + Sparen" wert={fmt(k.netto)} stark />
          <Schritt nr={6} titel="Brutto-Mindestgehalt" formel={`Netto / (1 − ${k.ziel.tax_pct} %)`} wert={fmt(k.brutto)} stark />
        </ol>
        <p className="border-t border-border pt-3 text-xs text-muted-foreground">
          Geschäftliche Verträge und Buchungen (Kategorie mit Steuerrolle Betriebsausgabe/-einnahme) bleiben draußen:
          sie laufen über die EÜR, nicht über dein Gehalt.
        </p>
      </div>
    </div>
  )
}

function Schritt({ nr, titel, formel, wert, stark }: { nr: number; titel: string; formel: string; wert: string; stark?: boolean }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-background text-[11px] font-medium text-muted-foreground ring-1 ring-border">{nr}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <span className={stark ? 'font-semibold' : 'font-medium'}>{titel}</span>
          <span className={stark ? 'font-semibold tabular-nums' : 'tabular-nums'}>{wert}</span>
        </div>
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{formel}</p>
      </div>
    </li>
  )
}
