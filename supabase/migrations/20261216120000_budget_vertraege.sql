-- BUDGET 2.0: Vertraege als Fixkosten im Budget, Budgetkategorien explizit mit Buchungskategorien verknuepft.
-- Konzept: docs/budget.md
--
-- contracts.budget_mode       'auto' (Standard) | 'include' | 'exclude'. Bei 'auto' entscheidet die App
--                             (src/lib/budget/rechnen.ts): geschaeftliche Vertraege (Kategorie mit Steuerrolle
--                             betriebsausgabe/betriebseinnahme) zaehlen nicht ins private Budget, alle anderen schon.
-- contracts.budget_category_id Optionale Zuordnung zu einer Budgetkategorie (Plan der Kategorie = Posten + Vertraege).
-- budget_categories.category_id Explizite Buchungskategorie fuer das Ist. NULL = bisherige Zuordnung ueber den Namen.
--
-- Keine neue Tabelle, keine RLS-Aenderung: die Spalten erben die Haushalts-RLS ihrer Tabellen.
-- Idempotent. Rueckgaengig: supabase/rollbacks/20261216120000_budget_vertraege.down.sql

alter table public.contracts
  add column if not exists budget_mode text not null default 'auto',
  add column if not exists budget_category_id uuid references public.budget_categories(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'contracts_budget_mode_check') then
    alter table public.contracts
      add constraint contracts_budget_mode_check check (budget_mode in ('auto', 'include', 'exclude'));
  end if;
end $$;

alter table public.budget_categories
  add column if not exists category_id uuid references public.categories(id) on delete set null;

create index if not exists contracts_budget_category_id_idx on public.contracts (budget_category_id);
create index if not exists budget_categories_category_id_idx on public.budget_categories (category_id);

comment on column public.contracts.budget_mode is
  'Budget: auto (App entscheidet: geschaeftlich = nein, sonst ja) | include | exclude.';
comment on column public.contracts.budget_category_id is
  'Budget: optionale Budgetkategorie, in deren Plan der Vertrag als Fixkosten zaehlt.';
comment on column public.budget_categories.category_id is
  'Buchungskategorie fuer das Ist (inkl. Unterkategorien). NULL = Zuordnung ueber den Namen.';
