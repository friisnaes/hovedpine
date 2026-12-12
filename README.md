# Hovedpinedagbog

Privat hovedpine- og migrænedagbog som PWA med fokus på personlige faktorer (mulige gode og dårlige triggere). Ingen konto, ingen server, ingen sporing.
Alle registreringer gemmes kun på telefonen (IndexedDB). Backup er en versionsmærket JSON-fil.

## Filer
- `index.html`, `styles.css` – side og udseende
- `app.js` – brugerflade
- `logic.js` – beregninger (hovedpinedage, medicindage, mønstre med Fishers test og Benjamini–Hochberg, test af ændringer, backup, .ics)
- `content.js` – faktorkatalog, tekster, regionsnumre og kilder (kontrolleret 12.12.2026)
- `db.js` – lokal lagring
- `sw.js`, `manifest.webmanifest`, `icons/` – offline og installation
- `tests/` – `logic.test.js` (Node) og `ui_test.py` (Playwright)

## Test
    TZ=Europe/Copenhagen node --test tests/logic.test.js
    python3 tests/ui_test.py

## Ny version
Hæv `CACHE` i `sw.js` (fx `hovedpinedagbog-v1.1.1`). Data i IndexedDB berøres ikke.
