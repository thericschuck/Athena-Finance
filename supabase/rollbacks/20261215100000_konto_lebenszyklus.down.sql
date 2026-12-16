-- Rollback zu 20261215100000_konto_lebenszyklus.sql
-- Stellt den alten Filter (a.is_active = true) wieder her und entfernt die Spalten.
-- ACHTUNG: geschlossene Konten bleiben is_active = false; ihr Schliessdatum und der Nachfolger gehen verloren.

do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.fn_recompute_account_balances(uuid, date)'::regprocedure);
  execute replace(v_def, 'and public.fn_konto_zaehlt(a.is_active, a.closed_at, p_date)', 'and a.is_active = true');

  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'fn_take_snapshot';
  execute replace(v_def, 'a.user_id = v_uid and public.fn_konto_zaehlt(a.is_active, a.closed_at, target_date)',
                         'a.user_id = v_uid and a.is_active = true');

  v_def := pg_get_functiondef('public.fn_ensure_linked_account(uuid, text, text, numeric, text)'::regprocedure);
  execute replace(v_def,
      E'  -- Geschlossenes Konto (Konto-Lebenszyklus): Verknuepfung bleibt, aber kein neuer Tagessaldo.\n'
      || E'  if exists (select 1 from accounts where id = v_account_id and closed_at is not null and closed_at <= current_date) then\n'
      || E'    return v_account_id;\n'
      || E'  end if;\n\n', '');
end $$;

drop function if exists public.fn_konto_zaehlt(boolean, date, date);
alter table public.accounts drop constraint if exists accounts_closed_inactive_check;
alter table public.accounts drop constraint if exists accounts_successor_not_self_check;
drop index if exists public.accounts_successor_idx;
alter table public.accounts drop column if exists successor_account_id;
alter table public.accounts drop column if exists closed_at;
