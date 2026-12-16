'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import type { BudgetCategory, BudgetItem, BuchungsKategorieOption, IncomeTarget } from '@/app/(dashboard)/finance/budget/page'
import type { Uebersicht } from '@/lib/budget/rechnen'
import { OverviewTab, type BudgetTab } from './OverviewTab'
import { KategorienTab } from './KategorienTab'
import { VertraegeTab } from './VertraegeTab'
import { EinstellungenTab } from './EinstellungenTab'

interface Props {
  categories: BudgetCategory[]
  items: BudgetItem[]
  target: IncomeTarget | null
  uebersicht: Uebersicht
  ausgabenKategorien: BuchungsKategorieOption[]
  kategorieNamen: Record<string, string>
  heute: string
}

export function LebenshaltungskostenClient({
  categories, items, target, uebersicht, ausgabenKategorien, kategorieNamen, heute,
}: Props) {
  const [tab, setTab] = useState<BudgetTab>('übersicht')
  const imBudget = uebersicht.vertraege.filter(v => v.zaehlt).length

  const tabs: { id: BudgetTab; label: string; zahl?: number }[] = [
    { id: 'übersicht', label: 'Übersicht' },
    { id: 'kategorien', label: 'Kategorien & Posten', zahl: categories.length },
    { id: 'vertraege', label: 'Fixkosten & Verträge', zahl: imBudget },
    { id: 'einstellungen', label: 'Kalkulation' },
  ]

  return (
    <div className="max-w-6xl space-y-6 p-4 sm:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Budget</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Fixkosten aus Verträgen, variable Kosten und das Mindestgehalt — gegen deine echten Buchungen.
        </p>
      </div>

      <div role="tablist" aria-label="Budget-Bereiche" className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0 [scrollbar-width:none]">
        {tabs.map(t => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
              tab === t.id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            {t.zahl != null && t.zahl > 0 && (
              <span className={cn('rounded-full px-1.5 text-[11px] tabular-nums', tab === t.id ? 'bg-primary/10 text-foreground' : 'bg-muted')}>
                {t.zahl}
              </span>
            )}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {tab === 'übersicht' && <OverviewTab uebersicht={uebersicht} heute={heute} kategorieNamen={kategorieNamen} onTab={setTab} />}
        {tab === 'kategorien' && (
          <KategorienTab categories={categories} items={items} uebersicht={uebersicht} ausgabenKategorien={ausgabenKategorien} />
        )}
        {tab === 'vertraege' && <VertraegeTab uebersicht={uebersicht} categories={categories} />}
        {tab === 'einstellungen' && <EinstellungenTab target={target} kalkulation={uebersicht.kalkulation} />}
      </div>
    </div>
  )
}
