# Lead-Radar

Private Claude-Seite, die Leads für FINK IT und FINK Digital zusammenführt. Entwurf: `docs/superpowers/specs/2026-12-23-lead-radar-design.md`.

- `lib.js`: Zuordnung, Dubletten, Score, CSV. Punkte und Schwellen stehen in `scoreLead` und `assess`, Themenwörter in `IT` und `DIG`.
- `app.js`: Connectoren, Speicher, Oberfläche.
- `lib.test.js`: `node --test lead-radar/lib.test.js`
