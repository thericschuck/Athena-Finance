# Bankensuche (Bankverbindung hinzufügen)

Stand: 2026-12-16

Statt BLZ und FinTS-URL von Hand einzutragen, sucht man die Bank: **Name und Ort**, **BLZ** oder **IBAN**. Das Formular
übernimmt BLZ, FinTS-Adresse und Namen. Danach prüft es den Bankserver anonym, also ohne Zugangsdaten und ohne Sperrrisiko.
Erst dann gibt man Kennung und PIN ein. BLZ und URL bleiben unter „Erweitert“ überschreibbar.

## Bausteine

| Teil | Datei |
|---|---|
| Logik (IBAN→BLZ, Suche deuten, Korrekturen, Kennungs-Hinweis) | `src/lib/fints/institute.ts` (+ Test) |
| Tabelle `bank_institutes` (RLS: lesen für Angemeldete, Schreiben nur Service-Role) | `supabase/migrations/20261216100000_bank_institutes.sql` |
| Datenzugriff | `src/lib/data/bank-institutes.ts` |
| Suche `GET /api/bank/institutes?q=` | `src/app/api/bank/institutes/route.ts` |
| Server-Check `POST /api/bank/institutes/check {blz}` | `src/app/api/bank/institutes/check/route.ts`: URL kommt aus der Tabelle, nie aus dem Request (kein SSRF) |
| UI (Combobox + Auswahl mit Check) | `src/components/settings/bank-suche.tsx`, eingebunden in `bank-connections-form.tsx` |
| Import | `scripts/bank-institute/import.mts` |

Eine eingefügte IBAN wird nicht gespeichert. Der Browser schickt sie an die Such-Route, abgefragt wird nur die BLZ daraus.

## Datenquellen

1. **BLZ-Datei der Bundesbank** (frei, erscheint vierteljährlich): aktuelle Namen, Ort und BIC, nur Hauptstellen (Merkmal 1).
   Fusionierte Institute heißen dort „… -alt-“ und werden als `merged` markiert.
2. **FinTS-Institutsliste der Deutschen Kreditwirtschaft**, Stand 2022, als CC0-Auszug aus dem npm-Paket
   `fints-institute-db` 0.16.0, abgelegt in `scripts/bank-institute/fints-institute-dk-2022.json`.
3. **Korrekturen** in `institute.ts`, am 2026-12-16 per anonymem FinTS-Dialog geprüft:
   - Fiducia und GAD heißen seit 2022 Atruvia (die alten Hosts haben kein DNS mehr). Die Sparda-Banken sind 2023 zu
     Atruvia gewechselt. `fints1`/`fints2.atruvia.de` bedienen beide alle Institute.
   - Neue Adressen für ING (`fints.ing.de`), DKB (`fints.dkb.de`) und Commerzbank (fehlte in der Liste).
   - HypoVereinsbank: Der Server kennt nur die Haupt-BLZ 70020270, Filial-BLZ werden darauf umgestellt (`fints_blz`).
     **Annahme:** Nur der Server wurde geprüft, ein Login mit Filial-BLZ nicht.
   - Tote Hosts (kleine Privatbanken) werden verworfen, statt eine falsche Adresse vorzuschlagen.

Ergebnis beim ersten Import: 3.506 Institute, davon 2.520 mit FinTS-Adresse und 632 fusioniert.
Stichprobe: 70 von 86 Servern antworteten, die übrigen wurden korrigiert oder verworfen.

ING lehnt anonyme Dialoge grundsätzlich ab (9400). `server-check.ts` wertet 9400 deshalb als „Server erreichbar“.

## Aktualisieren (alle 3 Monate)

```
node --experimental-strip-types scripts/bank-institute/import.mts --dry-run   # Statistik
node --experimental-strip-types scripts/bank-institute/import.mts             # schreiben
```

Mit der offiziellen DK-Liste (Download für registrierte FinTS-Produkte) werden die URLs auf den aktuellen Stand gebracht:
`... import.mts --dk <Institutsliste.csv>`. Spalten werden über die Kopfzeile erkannt (BLZ, „PIN/TAN-Zugang URL“).
Die Korrekturen gelten danach weiter. Institute, die in der neuen Bundesbank-Datei fehlen, werden gelöscht.
