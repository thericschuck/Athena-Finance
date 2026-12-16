'use client'

import Link from 'next/link'
import { useOptimistic, useState, useTransition } from 'react'
import { ArrowUpRight, Briefcase, ChevronRight, Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useFormat } from '@/lib/hooks/use-format'
import { setVertragBudget } from '@/app/(dashboard)/finance/budget/actions'
import type { BudgetCategory } from '@/app/(dashboard)/finance/budget/page'
import { GRUND_TEXT, modusFuer, type Uebersicht, type VertragsEntscheidung } from '@/lib/budget/rechnen'
import { Kennzahl } from './budget-ui'

interface Props {
  uebersicht: Uebersicht
  categories: BudgetCategory[]
}

type Aenderung = { id: string; zaehlt?: boolean; budget_category_id?: string | null }

/**
 * Welche Verträge zählen als Fixkosten (bzw. Sparraten) ins Budget? Automatik: alles Private ja, Geschäftliches
 * (Kategorie mit Steuerrolle Betriebsausgabe) nein. Jeder Schalter überschreibt die Automatik; zurück auf den
 * Automatik-Wert setzt den Modus wieder auf „auto“.
 */
export function VertraegeTab({ uebersicht, categories }: Props) {
  const { fmtBetragEuro: fmt } = useFormat()
  const [, startTransition] = useTransition()
  const [fehler, setFehler] = useState<string | null>(null)
  const [liste, aendere] = useOptimistic(uebersicht.vertraege, (alt: VertragsEntscheidung[], a: Aenderung) =>
    alt.map(e => e.vertrag.id !== a.id ? e : {
      ...e,
      zaehlt: a.zaehlt ?? e.zaehlt,
      grund: a.zaehlt === undefined ? e.grund : a.zaehlt === e.automatik ? (a.zaehlt ? 'standard' : 'geschaeftlich') : a.zaehlt ? 'manuell_an' : 'manuell_aus',
      vertrag: a.budget_category_id === undefined ? e.vertrag : { ...e.vertrag, budget_category_id: a.budget_category_id },
    }))

  function schalte(e: VertragsEntscheidung, zaehlt: boolean) {
    setFehler(null)
    startTransition(async () => {
      aendere({ id: e.vertrag.id, zaehlt })
      const r = await setVertragBudget({ id: e.vertrag.id, budget_mode: modusFuer(zaehlt, e.automatik) })
      if (r.error) setFehler(r.error)
    })
  }

  function ordneZu(e: VertragsEntscheidung, budgetKategorie: string | null) {
    setFehler(null)
    startTransition(async () => {
      aendere({ id: e.vertrag.id, budget_category_id: budgetKategorie })
      const r = await setVertragBudget({ id: e.vertrag.id, budget_category_id: budgetKategorie })
      if (r.error) setFehler(r.error)
    })
  }

  const imBudget = liste.filter(e => e.zaehlt)
  const draussen = liste.filter(e => !e.zaehlt && e.schaltbar)
  const inaktiv = liste.filter(e => !e.schaltbar)
  const summe = (l: VertragsEntscheidung[]) => l.reduce((s, e) => s + e.monatlich, 0)
  const fix = imBudget.filter(e => e.art === 'fix')
  const spar = imBudget.filter(e => e.art === 'sparen')
  const geschaeftlich = draussen.filter(e => e.grund === 'geschaeftlich')

  if (liste.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border p-8 text-center">
        <p className="text-sm font-medium">Noch keine Verträge</p>
        <p className="mt-1 text-sm text-muted-foreground">Miete, Versicherungen und Abos legst du unter Planung an — sie erscheinen hier automatisch als Fixkosten.</p>
        <Link href="/finance/contracts" className="mt-4 inline-flex items-center gap-1 text-sm font-medium hover:underline">
          Zu den Verträgen <ArrowUpRight className="size-3.5" />
        </Link>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 rounded-xl border border-border bg-card p-5 sm:grid-cols-4">
        <Kennzahl label="Fixkosten im Budget" wert={fmt(summe(fix))} sub={`${fix.length} ${fix.length === 1 ? 'Vertrag' : 'Verträge'}`} />
        <Kennzahl label="Sparverträge" wert={fmt(summe(spar))} sub="zählen auf die Sparquote an" />
        <Kennzahl label="Ausgeschlossen" wert={fmt(summe(draussen))} sub={`${draussen.length} Verträge${geschaeftlich.length ? `, ${geschaeftlich.length} geschäftlich` : ''}`} wertClassName="text-muted-foreground" />
        <Kennzahl label="Fixkosten pro Jahr" wert={fmt(summe(fix) * 12)} sub="Hochrechnung" wertClassName="text-muted-foreground" />
      </div>

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>
          Automatisch im Budget ist jeder aktive Vertrag in Euro — außer geschäftliche (Kategorie mit Steuerrolle
          Betriebsausgabe), die laufen über die EÜR. Ordne einen Vertrag einer Budgetkategorie zu, damit er dort im Plan steht.
        </span>
      </p>

      {fehler && <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">{fehler}</p>}

      <Gruppe titel="Im Budget" anzahl={imBudget.length} summe={fmt(summe(imBudget))}>
        {imBudget.map(e => (
          <VertragZeile key={e.vertrag.id} e={e} fmt={fmt} categories={categories} onSchalte={schalte} onZuordnen={ordneZu} />
        ))}
      </Gruppe>

      {draussen.length > 0 && (
        <Gruppe titel="Nicht im Budget" anzahl={draussen.length} summe={fmt(summe(draussen))} gedimmt>
          {draussen.map(e => (
            <VertragZeile key={e.vertrag.id} e={e} fmt={fmt} categories={categories} onSchalte={schalte} onZuordnen={ordneZu} />
          ))}
        </Gruppe>
      )}

      {inaktiv.length > 0 && (
        <details className="group rounded-xl border border-border bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm text-muted-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
            Inaktiv, beendet oder Fremdwährung ({inaktiv.length})
          </summary>
          <ul className="divide-y divide-border border-t border-border">
            {inaktiv.map(e => (
              <li key={e.vertrag.id} className="flex items-center gap-3 px-4 py-2.5 text-sm text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">{e.vertrag.name}</span>
                <span className="text-xs">{GRUND_TEXT[e.grund]}</span>
                <span className="w-24 text-right tabular-nums">{e.vertrag.currency === 'EUR' ? fmt(e.monatlich) : `${e.monatlich.toFixed(2)} ${e.vertrag.currency}`}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <Link href="/finance/contracts" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        Verträge anlegen oder bearbeiten <ArrowUpRight className="size-3.5" />
      </Link>
    </div>
  )
}

function Gruppe({
  titel, anzahl, summe, gedimmt, children,
}: { titel: string; anzahl: number; summe: string; gedimmt?: boolean; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex items-center justify-between gap-3 border-b border-border bg-muted/30 px-4 py-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {titel} <span className="font-normal">· {anzahl}</span>
        </h3>
        <span className={cn('text-sm font-semibold tabular-nums', gedimmt && 'text-muted-foreground')}>{summe} / Monat</span>
      </header>
      {anzahl === 0
        ? <p className="px-4 py-6 text-center text-sm text-muted-foreground">Kein Vertrag im Budget.</p>
        : <ul className="divide-y divide-border">{children}</ul>}
    </section>
  )
}

function VertragZeile({
  e, fmt, categories, onSchalte, onZuordnen,
}: {
  e: VertragsEntscheidung
  fmt: (n: number) => string
  categories: BudgetCategory[]
  onSchalte: (e: VertragsEntscheidung, zaehlt: boolean) => void
  onZuordnen: (e: VertragsEntscheidung, id: string | null) => void
}) {
  const v = e.vertrag
  const manuell = e.grund === 'manuell_an' || e.grund === 'manuell_aus'
  const selectId = `budget-kat-${v.id}`
  return (
    <li className={cn('grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-3 sm:grid-cols-[auto_1fr_12rem_7rem]', !e.zaehlt && 'bg-muted/10')}>
      <button
        type="button"
        role="switch"
        aria-checked={e.zaehlt}
        aria-label={`${v.name} ${e.zaehlt ? 'aus dem Budget nehmen' : 'ins Budget aufnehmen'}`}
        onClick={() => onSchalte(e, !e.zaehlt)}
        className={cn(
          'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          e.zaehlt ? 'bg-primary' : 'bg-muted-foreground/30',
        )}
      >
        <span className={cn('inline-block size-4 rounded-full bg-background shadow-sm transition-transform', e.zaehlt ? 'translate-x-[18px]' : 'translate-x-0.5')} />
      </button>

      <div className="min-w-0">
        <Link href={`/finance/contracts/${v.id}`} className={cn('block truncate text-sm font-medium hover:underline', !e.zaehlt && 'text-muted-foreground')}>
          {v.name}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          {v.provider && v.provider !== v.name && <span className="truncate">{v.provider}</span>}
          <span className="rounded bg-muted px-1.5 py-px">{e.art === 'sparen' ? 'Sparrate' : 'Fixkosten'}</span>
          {e.grund === 'geschaeftlich' && (
            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-px"><Briefcase className="size-3" aria-hidden />geschäftlich</span>
          )}
          {manuell && <span className="rounded border border-border px-1.5 py-px">{GRUND_TEXT[e.grund]}</span>}
        </div>
      </div>

      <div className="col-span-3 row-start-2 sm:col-span-1 sm:row-start-auto">
        {e.art === 'fix' && e.zaehlt ? (
          <>
            <label htmlFor={selectId} className="sr-only">Budgetkategorie für {v.name}</label>
            <select
              id={selectId}
              value={v.budget_category_id ?? ''}
              onChange={ev => onZuordnen(e, ev.target.value || null)}
              className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="">Keine Budgetkategorie</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.icon ? `${c.icon} ` : ''}{c.name}</option>)}
            </select>
          </>
        ) : <span className="hidden sm:block" />}
      </div>

      <span className={cn('text-right text-sm tabular-nums', e.zaehlt ? 'font-semibold' : 'text-muted-foreground')}>
        {fmt(e.monatlich)}
      </span>
    </li>
  )
}
