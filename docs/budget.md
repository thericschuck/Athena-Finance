# Budget 2.0 (/finance/budget)

Stand: 16.12.2026. Code: `src/lib/budget/rechnen.ts` (reine Logik, Tests daneben), UI: `src/components/lebenshaltungskosten/`.

## Drei Quellen, ein Bild

| Quelle | Tabelle | Rolle im Budget |
|---|---|---|
| Verträge (Planung) | `contracts` | **Fixkosten** (bzw. Sparraten bei Umbuchungs-Typen) |
| Budget-Posten | `budget_items` | **variable Kosten** (Preis × Menge / Intervall-Tage × 30) |
| Buchungen | `monthly_flows` (flow_kind `echt`) | **Ist** im laufenden Monat, Ø-Einkommen der letzten 3 abgeschlossenen Monate |

## Welche Verträge zählen? (`contracts.budget_mode`)

- `auto` (Standard): jeder aktive EUR-Vertrag zählt — **außer geschäftliche**: Kategorie mit (vererbter) Steuerrolle `betriebsausgabe`/`betriebseinnahme`. Die laufen über die EÜR, nicht übers Gehalt.
- `include` / `exclude`: manuelle Überschreibung per Schalter im Tab „Fixkosten & Verträge“. Schaltet man auf den Wert zurück, den die Automatik ohnehin liefert, wird der Modus wieder `auto`.
- Nie: inaktiv, beendet (Enddatum vorbei ohne Verlängerung), Fremdwährung.
- `contracts.budget_category_id`: optional, dann steht der Vertrag im Plan dieser Budgetkategorie.

## Mindestgehalt

```
Puffer        = Variabel × Puffer%                 (Fixkosten stehen fest → kein Puffer)
Lebenshaltung = Fixkosten + Variabel + Puffer
Sparen        = max(Sparverträge, Lebenshaltung × Sparquote%)
Netto         = Lebenshaltung + Sparen
Brutto        = Netto / (1 − Steuer%)               (Planwert, kein Steuersatz der Steuer-Engine)
```

Die Analyse-Seite (`AnalyseBudget`) rechnet mit derselben Funktion (`kalkuliere`), damit beide Seiten dieselbe Zahl zeigen.

## Ist und Hochrechnung

- Budgetkategorie → Buchungskategorie: explizit über `budget_categories.category_id`, sonst wie bisher über den Namen. Unterkategorien zählen mit.
- Gesamt-Ist = alle echten privaten Ausgaben des Monats (geschäftliche Kategorien raus).
- Hochrechnung ab Tag 5: Fixkosten nach ihren **Abbuchungsterminen** (`forecast/termine.ts`), nur der variable Rest im Tagestempo. Sonst würde die Miete vom 1. auf den ganzen Monat hochskaliert.
- Ampel: < 85 % grün, bis 100 % gelb, darüber rot — gegen das Limit, sonst gegen den Plan.

## Schema

Migration `supabase/migrations/20261216120000_budget_vertraege.sql` (Rollback unter `supabase/rollbacks/`). Nur neue Spalten, keine RLS-Änderung.
