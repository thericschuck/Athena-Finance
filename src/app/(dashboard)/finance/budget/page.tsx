import { redirect } from 'next/navigation'
import { getAuthUser } from '@/lib/supabase/server'
import { resolveScope } from '@/lib/haushalt/resolve'
import { seedIfEmpty } from './actions'
import {
  getBudgetCategories, getBudgetContracts, getBudgetItems, getBuchungsKategorienFuerBudget, getIncomeTarget,
} from '@/lib/data/finance-budget'
import { getMonthlyFlowsScope } from '@/lib/data/flows-scope'
import { heuteBerlin } from '@/lib/data/analyse-seite'
import { effektiveRollen } from '@/lib/tax/rollen'
import { berechneUebersicht, budgetModusVon, type BudgetVertrag } from '@/lib/budget/rechnen'
import { LebenshaltungskostenClient } from '@/components/lebenshaltungskosten/LebenshaltungskostenClient'

export type BudgetCategory = {
  id: string
  name: string
  icon: string | null
  monthly_budget: number | null
  sort_order: number
  shared?: boolean
  /** Explizit verknüpfte Buchungskategorie (Ist); null = Zuordnung über den Namen. */
  category_id: string | null
}

export type BudgetItem = {
  id: string
  category_id: string
  name: string
  unit_price: number
  quantity: number
  interval_days: number
  notes: string | null
}

export type IncomeTarget = {
  id: string
  label: string
  buffer_pct: number
  tax_pct: number
  savings_pct: number
}

/** Auswahl einer Buchungskategorie (Ausgaben) im Kategorie-Formular. */
export type BuchungsKategorieOption = { id: string; name: string; icon: string | null; parentName: string | null }

/** Monate vor dem laufenden, die in den Einkommensschnitt eingehen. */
const EINKOMMEN_MONATE = 3

export default async function LebenshaltungskostenPage() {
  const { supabase, user } = await getAuthUser()
  if (!user) redirect('/login')

  // Seed und Scope sind unabhaengig; die Daten werden erst danach gelesen (Seed muss fertig sein).
  const [, ctx] = await Promise.all([seedIfEmpty(), resolveScope(supabase, user)])
  const heute = heuteBerlin()
  const [j, m] = heute.split('-').map(Number)
  const startIdx = j * 12 + (m - 1) - EINKOMMEN_MONATE
  const von = `${Math.floor(startIdx / 12)}-${String((startIdx % 12) + 1).padStart(2, '0')}-01`

  const [categories, items, target, contracts, buchungsKategorien, zeilen] = await Promise.all([
    getBudgetCategories(supabase, ctx),
    getBudgetItems(supabase, ctx),
    getIncomeTarget(supabase, user.id), // OWNER-ONLY
    getBudgetContracts(supabase, ctx),
    getBuchungsKategorienFuerBudget(supabase),
    getMonthlyFlowsScope(supabase, ctx, { from: von }),
  ])

  const kats = categories as BudgetCategory[]
  const posten = (items as BudgetItem[]).map(i => ({
    ...i, unit_price: Number(i.unit_price), quantity: Number(i.quantity), interval_days: Number(i.interval_days),
  }))
  const ziel = target
    ? { buffer_pct: Number(target.buffer_pct), tax_pct: Number(target.tax_pct), savings_pct: Number(target.savings_pct) }
    : null
  const vertraege: BudgetVertrag[] = contracts.map(c => ({
    ...c, amount: Number(c.amount), budget_mode: budgetModusVon(c.budget_mode),
  }))

  const uebersicht = berechneUebersicht({
    kategorien: kats.map(k => ({ ...k, monthly_budget: k.monthly_budget == null ? null : Number(k.monthly_budget) })),
    posten,
    vertraege,
    ziel,
    buchungsKategorien: buchungsKategorien.map(k => ({ id: k.id, name: k.name, type: k.type })),
    rollen: effektiveRollen(buchungsKategorien),
    zeilen,
    heute,
    einkommenMonate: EINKOMMEN_MONATE,
  })

  const nachId = new Map(buchungsKategorien.map(k => [k.id, k]))
  const ausgabenKategorien: BuchungsKategorieOption[] = buchungsKategorien
    .filter(k => k.type === 'expense')
    .map(k => ({ id: k.id, name: k.name, icon: k.icon, parentName: k.parent_id ? nachId.get(k.parent_id)?.name ?? null : null }))
    .sort((a, b) => (a.parentName ?? a.name).localeCompare(b.parentName ?? b.name, 'de') || (a.parentName ? 1 : -1) - (b.parentName ? 1 : -1) || a.name.localeCompare(b.name, 'de'))
  const kategorieNamen = Object.fromEntries(buchungsKategorien.map(k => [k.id, k.name]))

  return (
    <LebenshaltungskostenClient
      categories={kats}
      items={posten}
      target={target as IncomeTarget | null}
      uebersicht={uebersicht}
      ausgabenKategorien={ausgabenKategorien}
      kategorieNamen={kategorieNamen}
      heute={heute}
    />
  )
}
