-- Rollback zu 20261216100000_bank_institutes.sql
-- Entfernt das Bankenverzeichnis. Bankverbindungen (bank_connections) sind unabhaengig davon und bleiben erhalten.
drop table if exists public.bank_institutes;
