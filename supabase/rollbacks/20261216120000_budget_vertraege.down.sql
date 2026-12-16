-- Rollback zu 20261216120000_budget_vertraege.sql
-- ACHTUNG: die Budget-Auswahl der Vertraege und die Kategorie-Verknuepfungen gehen verloren.

drop index if exists public.contracts_budget_category_id_idx;
drop index if exists public.budget_categories_category_id_idx;

alter table public.contracts drop constraint if exists contracts_budget_mode_check;
alter table public.contracts
  drop column if exists budget_mode,
  drop column if exists budget_category_id;

alter table public.budget_categories drop column if exists category_id;
