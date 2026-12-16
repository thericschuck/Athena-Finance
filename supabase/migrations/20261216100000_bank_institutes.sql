-- BANKENSUCHE: Verzeichnis deutscher Banken mit FinTS-Adresse fuer das Bankverbindungs-Formular.
-- Konzept: docs/bankensuche.md
--
-- Statt BLZ und FinTS-URL von Hand einzutragen, sucht man die Bank (Name/Ort, BLZ oder IBAN) und das Formular
-- uebernimmt BLZ, URL und Namen. Befuellt wird die Tabelle ausschliesslich von scripts/bank-institute/import.mts
-- (Service-Role) aus der Bundesbank-BLZ-Datei + der korrigierten FinTS-Institutsliste.
--
-- Oeffentliche Referenzdaten, keine Nutzerdaten: angemeldete Nutzer duerfen lesen, niemand schreibt ueber die API.
-- Idempotent. Rueckgaengig: supabase/rollbacks/20261216100000_bank_institutes.down.sql

create table if not exists public.bank_institutes (
  blz         text primary key check (blz ~ '^\d{8}$'),
  name        text not null,
  city        text,
  bic         text,
  fints_url   text check (fints_url is null or fints_url like 'https://%'),
  fints_blz   text check (fints_blz is null or fints_blz ~ '^\d{8}$'),
  bank_group  text check (bank_group in ('sparkasse', 'genossenschaft', 'privat')),
  merged      boolean not null default false,
  url_source  text,
  search_text text not null,
  updated_at  timestamptz not null default now()
);

comment on table public.bank_institutes is
  'Bankenverzeichnis fuer die Bankensuche (Bundesbank-BLZ-Datei + FinTS-Institutsliste). Nur ueber scripts/bank-institute/import.mts befuellen.';
comment on column public.bank_institutes.fints_blz is
  'BLZ fuer die FinTS-Anmeldung, wenn sie von der Konto-BLZ abweicht (z. B. HypoVereinsbank-Filialen). NULL = blz.';
comment on column public.bank_institutes.merged is
  'Bundesbank fuehrt das Institut als "-alt-" (fusioniert): FinTS laeuft meist unter dem neuen Institut.';
comment on column public.bank_institutes.url_source is
  'Herkunft der fints_url: dk-2022 (Liste unveraendert), korrigiert-2026-12 (geprueft), dk-aktuell (offizielle DK-Liste).';

alter table public.bank_institutes enable row level security;

drop policy if exists bank_institutes_read on public.bank_institutes;
create policy bank_institutes_read on public.bank_institutes
  for select to authenticated using (true);

revoke insert, update, delete, truncate on public.bank_institutes from anon, authenticated;
