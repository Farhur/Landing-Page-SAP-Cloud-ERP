# Lead-Radar Implementation Plan

**Goal:** Leads aus fünf Quellen zusammenführen, zuordnen, bewerten.
**Architecture:** `lead-radar/lib.js` (reine Logik, unter Node getestet), `app.js` (Connectoren, Speicher, Oberfläche), `index.html` (Markup, CSS).
**Tech Stack:** Vanilla JS, `node --test`, Claude-Artefakt mit `mcp` und `db`.
**Spec:** `docs/superpowers/specs/2026-12-23-lead-radar-design.md`

## Review Focus
- Freemail-Domains dürfen fremde Firmen nicht zusammenführen.
- Excel-CSV: Semikolon, Anführungszeichen, Umbrüche, BOM.
- „Director“ darf nicht als CTO, „Marketing“ nicht als KI gelesen werden.
- Gleicher Firmenname mit verschiedenen Domains bleibt getrennt.
- Unbekanntes Crossbeam-Format meldet sich, statt still 0 Leads zu liefern.

## Tasks
- [x] 1. `lib.js`: `normDomain, normName, classify, mergeLeads, scoreLead, parseCsv, mapCsv, mapCrossbeam, toTsv` mit Tests
- [x] 2. `app.js`/`index.html`: Quellen laden, Liste, Filter, Entscheidungen, Freigabe nach HubSpot
- [x] 3. Browsertest mit nachgebildeten Connectoren, Veröffentlichung
