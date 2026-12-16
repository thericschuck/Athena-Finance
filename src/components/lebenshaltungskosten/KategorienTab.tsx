'use client'

import Link from 'next/link'
import { useActionState, useEffect, useState } from 'react'
import { Check, ChevronDown, FileText, Pencil, Plus, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  createCategory, updateCategory, deleteCategory,
  createItem, updateItem, deleteItem,
} from '@/app/(dashboard)/finance/budget/actions'
import type { BudgetCategory, BudgetItem, BuchungsKategorieOption } from '@/app/(dashboard)/finance/budget/page'
import { postenMonatlich, type Uebersicht, type VertragsEntscheidung } from '@/lib/budget/rechnen'
import { TeilenSchalter } from '@/components/haushalt/TeilenSchalter'
import { Button } from '@/components/ui/button'
import { useFormat } from '@/lib/hooks/use-format'

type State = { error: string } | { success: true } | null

const INTERVALLE = [
  { tage: 1, label: 'täglich' },
  { tage: 7, label: 'wöchentlich' },
  { tage: 14, label: 'alle 2 Wochen' },
  { tage: 30, label: 'monatlich' },
  { tage: 91, label: 'vierteljährlich' },
  { tage: 182, label: 'halbjährlich' },
  { tage: 365, label: 'jährlich' },
]
const intervallText = (t: number) => INTERVALLE.find(i => i.tage === t)?.label ?? `alle ${t} Tage`

const feld = 'h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring'

/** Ruft `onDone` erst, wenn die Action erfolgreich war (der State ist direkt nach dispatch noch der alte). */
function useNachErfolg(state: State, onDone: () => void) {
  useEffect(() => {
    if (state && 'success' in state) onDone()
  }, [state, onDone])
}

function Feld({ label, htmlFor, className, children }: { label: string; htmlFor: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1 block text-[11px] font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  )
}

function Fehler({ state }: { state: State }) {
  if (!state || !('error' in state)) return null
  return <p className="w-full text-xs text-danger" role="alert">{state.error}</p>
}

// ── Buchungskategorie-Auswahl ───────────────────────────────────────────────────
function BuchungsKategorieSelect({ id, defaultValue, optionen }: { id: string; defaultValue: string | null; optionen: BuchungsKategorieOption[] }) {
  return (
    <select id={id} name="category_id" defaultValue={defaultValue ?? ''} className={feld}>
      <option value="">Automatisch (gleicher Name)</option>
      {optionen.map(o => (
        <option key={o.id} value={o.id}>{o.parentName ? `${o.parentName} › ` : ''}{o.name}</option>
      ))}
    </select>
  )
}

// ── Posten-Formular ──────────────────────────────────────────────────────────────
function ItemForm({ categoryId, item, onDone }: { categoryId: string; item?: BudgetItem; onDone: () => void }) {
  const [state, dispatch, pending] = useActionState(item ? updateItem : createItem, null)
  useNachErfolg(state, onDone)
  const p = item?.id ?? `neu-${categoryId}`
  const [tage, setTage] = useState(String(item?.interval_days ?? 30))
  const preset = INTERVALLE.some(i => String(i.tage) === tage) ? tage : 'eigen'

  return (
    <form action={dispatch} className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-[2fr_1fr_1fr_1.4fr_2fr_auto]">
      {item && <input type="hidden" name="id" value={item.id} />}
      <input type="hidden" name="category_id" value={categoryId} />
      <Feld label="Bezeichnung" htmlFor={`${p}-name`} className="col-span-2 sm:col-span-1">
        <input id={`${p}-name`} name="name" defaultValue={item?.name} required className={feld} placeholder="z. B. Wocheneinkauf" autoFocus />
      </Feld>
      <Feld label="Preis €" htmlFor={`${p}-preis`}>
        <input id={`${p}-preis`} name="unit_price" defaultValue={item?.unit_price} required inputMode="decimal" className={cn(feld, 'text-right tabular-nums')} placeholder="0,00" />
      </Feld>
      <Feld label="Menge" htmlFor={`${p}-menge`}>
        <input id={`${p}-menge`} name="quantity" defaultValue={item?.quantity ?? 1} inputMode="decimal" className={cn(feld, 'text-right tabular-nums')} />
      </Feld>
      <Feld label="Intervall" htmlFor={`${p}-intervall`}>
        <div className="flex gap-1.5">
          <select
            id={`${p}-intervall`}
            value={preset}
            onChange={e => e.target.value !== 'eigen' && setTage(e.target.value)}
            className={feld}
          >
            {INTERVALLE.map(i => <option key={i.tage} value={i.tage}>{i.label}</option>)}
            <option value="eigen">eigene Tage</option>
          </select>
          {preset === 'eigen' && (
            <input
              aria-label="Intervall in Tagen"
              value={tage}
              onChange={e => setTage(e.target.value)}
              inputMode="numeric"
              className={cn(feld, 'w-16 text-right tabular-nums')}
            />
          )}
        </div>
        <input type="hidden" name="interval_days" value={tage} />
      </Feld>
      <Feld label="Notiz" htmlFor={`${p}-notiz`} className="col-span-2 sm:col-span-1">
        <input id={`${p}-notiz`} name="notes" defaultValue={item?.notes ?? ''} className={feld} placeholder="optional" />
      </Feld>
      <div className="col-span-2 flex items-end justify-end gap-1.5 sm:col-span-1">
        <Button type="submit" size="icon" disabled={pending} aria-label="Speichern"><Check className="size-4" /></Button>
        <Button type="button" size="icon" variant="ghost" onClick={onDone} aria-label="Abbrechen"><X className="size-4" /></Button>
      </div>
      <Fehler state={state} />
    </form>
  )
}

// ── Posten-Zeile ─────────────────────────────────────────────────────────────────
function ItemRow({ item, onEdit }: { item: BudgetItem; onEdit: () => void }) {
  const { fmtBetragEuro: fmt } = useFormat()
  const [deleting, setDeleting] = useState(false)

  async function handleDelete() {
    setDeleting(true)
    try { await deleteItem(item.id) } finally { setDeleting(false) }
  }

  return (
    <li className="group/item flex items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{item.name}</p>
        <p className="text-[11px] tabular-nums text-muted-foreground">
          {item.quantity !== 1 && `${String(item.quantity).replace('.', ',')} × `}{fmt(item.unit_price)} · {intervallText(item.interval_days)}
          {item.notes && <> · {item.notes}</>}
        </p>
      </div>
      <span className="text-sm font-medium tabular-nums">{fmt(postenMonatlich(item))}</span>
      <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/item:opacity-100 group-focus-within/item:opacity-100">
        <Button variant="ghost" size="icon-xs" onClick={onEdit} aria-label={`${item.name} bearbeiten`}><Pencil /></Button>
        <Button variant="ghost" size="icon-xs" onClick={handleDelete} disabled={deleting} aria-label={`${item.name} löschen`} className="hover:text-danger"><Trash2 /></Button>
      </div>
    </li>
  )
}

// ── Kategorie-Formular (anlegen/bearbeiten) ─────────────────────────────────────
function CategoryForm({
  category, optionen, onDone,
}: { category?: BudgetCategory; optionen: BuchungsKategorieOption[]; onDone: () => void }) {
  const [state, dispatch, pending] = useActionState(category ? updateCategory : createCategory, null)
  useNachErfolg(state, onDone)
  const p = category?.id ?? 'neu-kat'
  return (
    <form action={dispatch} className="grid grid-cols-[4rem_1fr] gap-3 rounded-xl border border-dashed border-border bg-card p-4 sm:grid-cols-[4rem_1.4fr_1fr_1.6fr_auto]">
      {category && <input type="hidden" name="id" value={category.id} />}
      <input type="hidden" name="sort_order" value={category?.sort_order ?? 0} />
      <Feld label="Icon" htmlFor={`${p}-icon`}>
        <input id={`${p}-icon`} name="icon" defaultValue={category?.icon ?? ''} className={cn(feld, 'text-center')} placeholder="🛒" />
      </Feld>
      <Feld label="Name" htmlFor={`${p}-name`}>
        <input id={`${p}-name`} name="name" defaultValue={category?.name} required className={feld} placeholder="z. B. Lebensmittel" autoFocus />
      </Feld>
      <Feld label="Limit / Monat (optional)" htmlFor={`${p}-limit`} className="col-span-2 sm:col-span-1">
        <input id={`${p}-limit`} name="monthly_budget" defaultValue={category?.monthly_budget ?? ''} inputMode="decimal" className={cn(feld, 'text-right tabular-nums')} placeholder="—" />
      </Feld>
      <Feld label="Ist aus Buchungskategorie" htmlFor={`${p}-buchung`} className="col-span-2 sm:col-span-1">
        <BuchungsKategorieSelect id={`${p}-buchung`} defaultValue={category?.category_id ?? null} optionen={optionen} />
      </Feld>
      <div className="col-span-2 flex items-end justify-end gap-1.5 sm:col-span-1">
        <Button type="submit" size="sm" disabled={pending}>{category ? 'Speichern' : 'Anlegen'}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Abbrechen</Button>
      </div>
      <div className="col-span-full flex flex-wrap items-center gap-3">
        <TeilenSchalter
          defaultChecked={category?.shared ?? false}
          unbekannt={category ? category.shared === undefined : false}
          label="Mit Haushalt teilen"
          hinweis=""
        />
        <Fehler state={state} />
      </div>
    </form>
  )
}

// ── Kategorie-Karte ──────────────────────────────────────────────────────────────
function CategoryCard({
  category, items, vertraege, optionen, defaultOpen,
}: {
  category: BudgetCategory
  items: BudgetItem[]
  vertraege: VertragsEntscheidung[]
  optionen: BuchungsKategorieOption[]
  defaultOpen: boolean
}) {
  const { fmtBetragEuro: fmt } = useFormat()
  const [open, setOpen] = useState(defaultOpen)
  const [addingItem, setAddingItem] = useState(false)
  const [editingItem, setEditingItem] = useState<string | null>(null)
  const [editingCat, setEditingCat] = useState(false)
  const [deletingCat, setDeletingCat] = useState(false)

  const posten = items.reduce((s, i) => s + postenMonatlich(i), 0)
  const vSumme = vertraege.reduce((s, v) => s + v.monatlich, 0)
  const plan = posten + vSumme
  const limit = category.monthly_budget != null && Number(category.monthly_budget) > 0 ? Number(category.monthly_budget) : null
  const ueber = limit != null && plan > limit
  const verknuepft = category.category_id ? optionen.find(o => o.id === category.category_id) : null

  async function handleDeleteCat() {
    if (!confirm(`Kategorie „${category.name}“ und alle ihre Posten löschen? Zugeordnete Verträge bleiben erhalten.`)) return
    setDeletingCat(true)
    const r = await deleteCategory(category.id)
    if (r.error) { setDeletingCat(false); alert(r.error) }
  }

  if (editingCat) return <CategoryForm category={category} optionen={optionen} onDone={() => setEditingCat(false)} />

  return (
    <div className="group overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-lg" aria-hidden>{category.icon ?? '📦'}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{category.name}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {items.length} Posten{vertraege.length > 0 && ` · ${vertraege.length} ${vertraege.length === 1 ? 'Vertrag' : 'Verträge'}`}
              {' · '}Ist: {verknuepft ? verknuepft.name : 'automatisch'}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-sm font-semibold tabular-nums">{fmt(plan)}</span>
            {limit != null && (
              <span className={cn('block text-[11px] tabular-nums', ueber ? 'text-danger' : 'text-muted-foreground')}>
                Limit {fmt(limit)}
              </span>
            )}
          </span>
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          <Button variant="ghost" size="icon-xs" onClick={() => setEditingCat(true)} aria-label={`${category.name} bearbeiten`}><Pencil /></Button>
          <Button variant="ghost" size="icon-xs" onClick={handleDeleteCat} disabled={deletingCat} aria-label={`${category.name} löschen`} className="hover:text-danger"><Trash2 /></Button>
        </div>
      </div>

      {open && (
        <div className="border-t border-border">
          {(items.length > 0 || vertraege.length > 0) && (
            <ul className="divide-y divide-border">
              {vertraege.map(v => (
                <li key={v.vertrag.id} className="flex items-center gap-3 bg-muted/20 px-4 py-2.5">
                  <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <Link href={`/finance/contracts/${v.vertrag.id}`} className="min-w-0 flex-1 truncate text-sm hover:underline">{v.vertrag.name}</Link>
                  <span className="rounded bg-muted px-1.5 py-px text-[11px] text-muted-foreground">Vertrag</span>
                  <span className="text-sm font-medium tabular-nums">{fmt(v.monatlich)}</span>
                  <span className="w-[52px]" aria-hidden />
                </li>
              ))}
              {items.map(item =>
                editingItem === item.id ? (
                  <li key={item.id} className="p-2">
                    <ItemForm categoryId={category.id} item={item} onDone={() => setEditingItem(null)} />
                  </li>
                ) : (
                  <ItemRow key={item.id} item={item} onEdit={() => setEditingItem(item.id)} />
                ),
              )}
            </ul>
          )}
          <div className={cn('p-3', (items.length > 0 || vertraege.length > 0) && 'border-t border-border')}>
            {addingItem ? (
              <ItemForm categoryId={category.id} onDone={() => setAddingItem(false)} />
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setAddingItem(true)} className="text-muted-foreground">
                <Plus /> Posten hinzufügen
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Tab ──────────────────────────────────────────────────────────────────────────
export function KategorienTab({
  categories, items, uebersicht, ausgabenKategorien,
}: {
  categories: BudgetCategory[]
  items: BudgetItem[]
  uebersicht: Uebersicht
  ausgabenKategorien: BuchungsKategorieOption[]
}) {
  const [addingCat, setAddingCat] = useState(false)
  const vertraegeVon = (id: string) =>
    uebersicht.vertraege.filter(v => v.zaehlt && v.art === 'fix' && v.vertrag.budget_category_id === id)

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Posten sind variable Kosten (Preis × Menge pro Intervall, auf 30 Tage gerechnet). Verträge ordnest du unter
        „Fixkosten & Verträge“ einer Kategorie zu. Die Buchungskategorie liefert das Ist — inklusive Unterkategorien.
      </p>
      {categories.map((cat, i) => (
        <CategoryCard
          key={cat.id}
          category={cat}
          items={items.filter(it => it.category_id === cat.id)}
          vertraege={vertraegeVon(cat.id)}
          optionen={ausgabenKategorien}
          defaultOpen={categories.length <= 3 || i === 0}
        />
      ))}

      {addingCat ? (
        <CategoryForm optionen={ausgabenKategorien} onDone={() => setAddingCat(false)} />
      ) : (
        <button
          type="button"
          onClick={() => setAddingCat(true)}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
        >
          <Plus className="size-4" /> Neue Kategorie
        </button>
      )}
    </div>
  )
}
