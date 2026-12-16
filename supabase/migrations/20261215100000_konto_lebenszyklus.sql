-- KONTO-LEBENSZYKLUS: Konten schliessen, ohne Historie oder Vermoegensverlauf zu verlieren.
-- Konzept: docs/konto-lebenszyklus.md
--
-- Problem bisher:
--   - Ein von der Bank geschlossenes Konto taucht im FinTS-Abruf einfach nicht mehr auf. Die letzte bank_balance-Zeile
--     bleibt stehen, der alte Saldo zaehlt weiter.
--   - Wer das Konto von Hand auf is_active = false setzt, verliert es auch RUECKWIRKEND: fn_recompute_account_balances und
--     fn_take_snapshot filtern auf is_active = true, eine Neuberechnung eines vergangenen Tages liess das Konto weg.
--
-- Loesung:
--   - accounts.closed_at (date): erster Tag, an dem das Konto NICHT mehr existiert. Fuer Tage davor zaehlt es normal.
--     Schliessen setzt closed_at UND is_active = false (die App kennt "inaktiv" schon ueberall als "nicht mehr aktuell").
--   - accounts.successor_account_id: optionales Nachfolgekonto (z. B. altes -> neues Gemeinschaftskonto), nur Anzeige.
--   - fn_konto_zaehlt(is_active, closed_at, tag): die EINE Regel, ob ein Konto an einem Tag mitzaehlt.
--     Eingesetzt in fn_recompute_account_balances und fn_take_snapshot (beide Stellen bisher "a.is_active = true").
--     Fuer heute ist das Ergebnis identisch zur App (closed_at <= heute erzwingt is_active = false), siehe networth-Regel.
--   - fn_ensure_linked_account: meldet die Bank ein geschlossenes Konto doch noch, wird kein neuer Tagessaldo mehr
--     geschrieben (die Verknuepfung per bank_iban bleibt, es entsteht kein Duplikat).
--
-- Idempotent: add column if not exists, Constraints guarded, Funktions-Umbau prueft vorher, ob er schon gelaufen ist.
-- Rueckgaengig: supabase/rollbacks/20261215100000_konto_lebenszyklus.down.sql

alter table public.accounts add column if not exists closed_at date;
alter table public.accounts add column if not exists successor_account_id uuid
  references public.accounts (id) on delete set null;

comment on column public.accounts.closed_at is
  'Erster Tag, an dem das Konto nicht mehr existiert (Schliessung). Davor zaehlt es in Salden/Snapshots, ab dann nicht. NULL = offen.';
comment on column public.accounts.successor_account_id is
  'Optionales Nachfolgekonto nach einer Schliessung (nur Anzeige/Verlinkung).';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_closed_inactive_check'
                 and conrelid = 'public.accounts'::regclass) then
    -- Geschlossen heisst immer auch inaktiv; sonst wuerden App (is_active) und SQL (closed_at) auseinanderlaufen.
    alter table public.accounts
      add constraint accounts_closed_inactive_check check (closed_at is null or is_active = false);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'accounts_successor_not_self_check'
                 and conrelid = 'public.accounts'::regclass) then
    alter table public.accounts
      add constraint accounts_successor_not_self_check check (successor_account_id is distinct from id);
  end if;
end $$;

create index if not exists accounts_successor_idx on public.accounts (successor_account_id)
  where successor_account_id is not null;

-- Die eine Regel. immutable + parallel safe: wird zeilenweise in den Snapshot-Abfragen benutzt.
create or replace function public.fn_konto_zaehlt(p_is_active boolean, p_closed_at date, p_tag date)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(p_is_active, false) or (p_closed_at is not null and p_tag < p_closed_at)
$$;

comment on function public.fn_konto_zaehlt(boolean, date, date) is
  'Zaehlt ein Konto am Tag p_tag? Aktiv, oder geschlossen erst nach diesem Tag. Gemeinsame Regel fuer Snapshot und Salden-Neuberechnung.';

-- Die beiden Funktionen sind lang und werden an anderer Stelle gepflegt; hier wird nur der Filter getauscht.
-- Jede Ersetzung prueft, dass das Muster genau so oft vorkommt wie erwartet, sonst bricht die Migration ab
-- (lieber ein Fehler als eine stille Teil-Aenderung).
do $$
declare
  v_def   text;
  v_neu   text;
  v_n     int;
begin
  -- fn_recompute_account_balances(uuid, date): "and a.is_active = true" -> Regel mit p_date
  v_def := pg_get_functiondef('public.fn_recompute_account_balances(uuid, date)'::regprocedure);
  if position('fn_konto_zaehlt' in v_def) = 0 then
    v_n := (length(v_def) - length(replace(v_def, 'and a.is_active = true', ''))) / length('and a.is_active = true');
    if v_n <> 1 then
      raise exception 'fn_recompute_account_balances: erwartet 1x "and a.is_active = true", gefunden %', v_n;
    end if;
    v_neu := replace(v_def, 'and a.is_active = true',
                     'and public.fn_konto_zaehlt(a.is_active, a.closed_at, p_date)');
    execute v_neu;
  end if;

  -- fn_take_snapshot(date): zwei Abfragen "where a.user_id = v_uid and a.is_active = true" -> Regel mit target_date
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'fn_take_snapshot';
  if v_def is null then
    raise exception 'fn_take_snapshot nicht gefunden';
  end if;
  if position('fn_konto_zaehlt' in v_def) = 0 then
    v_n := (length(v_def) - length(replace(v_def, 'a.user_id = v_uid and a.is_active = true', '')))
           / length('a.user_id = v_uid and a.is_active = true');
    if v_n <> 2 then
      raise exception 'fn_take_snapshot: erwartet 2x "a.user_id = v_uid and a.is_active = true", gefunden %', v_n;
    end if;
    v_neu := replace(v_def, 'a.user_id = v_uid and a.is_active = true',
                     'a.user_id = v_uid and public.fn_konto_zaehlt(a.is_active, a.closed_at, target_date)');
    execute v_neu;
  end if;

  -- fn_ensure_linked_account: fuer ein geschlossenes Konto keinen neuen Tagessaldo schreiben.
  v_def := pg_get_functiondef('public.fn_ensure_linked_account(uuid, text, text, numeric, text)'::regprocedure);
  if position('closed_at' in v_def) = 0 then
    v_n := (length(v_def) - length(replace(v_def, '  insert into account_balances (account_id, snapshot_date, balance, currency, source)', '')))
           / length('  insert into account_balances (account_id, snapshot_date, balance, currency, source)');
    if v_n <> 1 then
      raise exception 'fn_ensure_linked_account: erwartet 1x account_balances-Insert, gefunden %', v_n;
    end if;
    v_neu := replace(v_def,
      '  insert into account_balances (account_id, snapshot_date, balance, currency, source)',
      E'  -- Geschlossenes Konto (Konto-Lebenszyklus): Verknuepfung bleibt, aber kein neuer Tagessaldo.\n'
      || E'  if exists (select 1 from accounts where id = v_account_id and closed_at is not null and closed_at <= current_date) then\n'
      || E'    return v_account_id;\n'
      || E'  end if;\n\n'
      || '  insert into account_balances (account_id, snapshot_date, balance, currency, source)');
    execute v_neu;
  end if;
end $$;
