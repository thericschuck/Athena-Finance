# Konto-Lebenszyklus: Konten schließen, ohne Historie zu verlieren

Stand 2026-12-15. Migration `supabase/migrations/20261215100000_konto_lebenszyklus.sql` (live angewendet), Rollback unter `supabase/rollbacks/`.

## Problem
- Schließt die Bank ein Konto, liefert FinTS es einfach nicht mehr. Die letzte `bank_balance`-Zeile bleibt stehen, der alte Saldo zählt weiter.
- Wer ein Konto von Hand auf `is_active = false` setzte, verlor es auch **rückwirkend**: `fn_recompute_account_balances` und
  `fn_take_snapshot` filterten auf `is_active = true`, eine Neuberechnung vergangener Tage ließ das Konto weg.

## Modell
| Feld | Bedeutung |
|---|---|
| `accounts.closed_at` (date) | Erster Tag, an dem das Konto **nicht mehr** existiert. Vorher zählt es normal, ab dann nicht. |
| `accounts.successor_account_id` | Optionales Nachfolgekonto (z. B. altes → neues Gemeinschaftskonto). Nur Anzeige/Link. |
| `is_active` | Bleibt das Feld der App für „aktuell“. Constraint: `closed_at` gesetzt ⇒ `is_active = false`. |

Eine Regel für „zählt das Konto an Tag X?“: `fn_konto_zaehlt(is_active, closed_at, tag)` = aktiv **oder** `tag < closed_at`.
Eingesetzt in `fn_recompute_account_balances` und `fn_take_snapshot`. Für heute ist das Ergebnis identisch zur App
(Schließdatum ≤ heute erzwingt `is_active = false`), die Nettovermögen-Formel bleibt in SQL und App deckungsgleich.

`fn_ensure_linked_account` (Trigger bei jedem Sync) schreibt für ein geschlossenes Konto keinen neuen Tagessaldo mehr; die
Verknüpfung per `bank_iban` bleibt, es entsteht kein Duplikat, falls die Bank das Konto doch noch einmal meldet.

## Erkennung „Bank liefert das Konto nicht mehr“
Rein in der App (`fehlendeBankKonten` in `src/lib/konten/berechnen.ts`), ohne Änderung an den Sync-Skripten:
alle Konten einer Verbindung werden im selben Lauf geschrieben (`bank_balance.fetched_at`, `bank_label`). Liegt ein Konto
mehr als 20 h hinter dem jüngsten Abruf **derselben** Verbindung, war es beim letzten Abruf nicht dabei. Ist die ganze
Verbindung gestört, sind alle Konten gleich alt und keins „fehlt“ (das zeigt der alte Sync-Stand). Es wird nie automatisch
geschlossen: die Liste zeigt „Bank liefert nicht mehr“ mit einem „Schließen“-Knopf, du entscheidest.

## Bedienung (Konten-Liste)
- **Schließen** (Archiv-Symbol in der Zeile oder Knopf am Hinweis): Datum (Standard heute, nicht in der Zukunft),
  optional Nachfolger. Ein Restsaldo wird angezeigt, aber nicht blockiert; ab dem Datum zählt er nicht mehr.
- **Archiv (n)**: blendet geschlossene und inaktive Konten ein. Dort **Wieder öffnen** (hebt Datum und Nachfolger auf).
- Bearbeiten-Dialog „inaktiv“ setzt ebenfalls ein Schließdatum (heute, falls keins), „aktiv“ hebt es auf.
- Detailseite eines geschlossenen Kontos: Hinweis mit Datum und Link zum Nachfolger.

## Ablauf Bankwechsel (Beispiel Raiba-Gemeinschaftskonto → Sparkasse)
1. Neue Bank unter Einstellungen → Integrationen → Bankverbindungen eintragen, einmal manuell synchronisieren (pushTAN freigeben).
2. Neues Konto ggf. als geteilt markieren und in `analyse_default_accounts` (Analyse-Kontofilter) aufnehmen.
3. Restsaldo vom alten Konto überweisen, nächsten Abruf abwarten (Saldo 0).
4. Nach der Schließung durch die Bank erscheint „Bank liefert nicht mehr“ → Schließen, Nachfolger wählen.
