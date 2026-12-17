# Anbindung an lifeos

Stand: 2026-12-17. lifeos (persönliches Lebenssystem, läuft lokal bzw. hinter VPN) holt einmal am Tag eine Zusammenfassung ab.

## Schnittstelle
`GET /api/lifeos/summary`, nur lesen, Antwort siehe `src/lib/lifeos/zusammenfassung.ts`:
Nettovermögen (aktuell und vor 30 Tagen), letzter Monat (Einnahmen, Ausgaben), offene Erinnerungen aus den festen Regeln (`insights` Typ `reminder`).
Keine Konten, IBAN, Buchungen oder Positionen.

## Einrichten (Vercel, Production)
- `LIFEOS_SUMMARY_TOKEN`: langes Zufallstoken (z. B. `openssl rand -hex 32`), dasselbe in lifeos als `ATHENA_SUMMARY_TOKEN`.
- `LIFEOS_SUMMARY_USER_ID`: deine Supabase-User-ID.
Ohne beide Variablen antwortet die Route mit 503.
