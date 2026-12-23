# Lead-Radar – Design (freigegeben am 23.12.2026)

**Warum:** Leads für FINK IT und FINK Digital liegen verteilt in mehreren Tools. Sales soll morgens sehen, wen es zuerst anruft.

**Ziele**
- Eine Zeile pro Firma aus HubSpot, Amplemarket, Crossbeam, Stellenanzeigen (Hirebase) und CSV.
- Ansichten: FINK IT, FINK Digital, Noch offen. Leads für beide Einheiten erscheinen in beiden Ansichten. Zuordnung per Klick änderbar.
- Nachvollziehbarer Score; Bestandskunden und offene Deals sind markiert.
- HubSpot wird nur nach Einzelfreigabe beschrieben.

**Keine Ziele:** automatische Mails, automatischer CRM-Sync, eigener Server.

**Ansätze**
1. *Private Claude-Seite mit Connectoren* – gewählt: keine API-Schlüssel, kein Betrieb. Nachteil: Nutzer brauchen Claude und eigene Zugänge.
2. Eigene Web-App mit API-Schlüsseln: unabhängig, aber Hosting, Login und Schlüsselverwaltung nötig.
3. Tabelle mit Import: schnell, aber ohne Live-Daten und Dublettenlogik.

**Zuordnung:** Formularname (`FINK Digital |` / `FINK IT |` / `FITS`) schlägt ein, danach Themen aus Leadname, Stellentitel und Jobtitel. Treffer auf beiden Seiten = Beide. Kein Treffer = Noch offen. Handzuordnung gewinnt immer.

**Randbedingungen (geprüft)**
- HubSpot-Objekt LEAD ist über den Connector nur lesbar; angelegt werden deshalb Firmen.
- Crossbeam: Kontingent des MCP-Zugangs ist erschöpft; Antwortformat nur aus der Dokumentation bekannt. Daher tolerantes Einlesen plus CSV-Weg.
- Amplemarket: Themenlisten („SAP Cloud ERP“, „BPM“ …) werden gelesen, der Listenname liefert das Thema. Listen „HubSpot Datenabgleich“ bleiben außen vor.
- Hirebase berechnet eine Einheit pro Treffer; Abruf nur per Klick, Ergebnis wird gespeichert.

- Clay: Der Plan erlaubt nur die Personensuche pro Firma. Clay ergänzt deshalb fehlende Ansprechpartner auf Klick und zählt nicht als Bedarfssignal.
- Apollo: Kostenloser Plan. Personensuche ohne Credits, Nachnamen gekürzt, ohne Domain; Stellenfilter gesperrt. Kundenabgleich dieser Leads läuft deshalb über den Firmennamen.
- HubSpot-Aktivitätenfeed: kein eigener Endpunkt; nachgebildet über Kontakte mit Antwort, Formular, Klick, Besuch oder Öffnung in 30 Tagen. Kaufsignale brauchen das Recht `buyer_intent.read`.

**Ergänzung vom 23.12.2026:** Die Seite wird angepinnt. Je Einheit eine Tabelle mit den Spalten Unternehmen, Kontakt, Thema, Einschätzung. Die Einschätzung ist regelbasiert: Stufe aus dem Score (heiß ab 55, warm ab 35), Empfehlung aus dem stärksten Signal.

**Lösungsgruppen:** Jeder Bereich ist nach dem Portfolio gegliedert (`IT` und `DIG` in `lib.js`). Eine Firma steht je Bereich unter der Lösung mit den meisten Signalen, weitere Themen stehen darunter. Handauswahl gewinnt. „SAP allgemein“ gilt nur ohne konkretere Lösung.

**Größe:** Klein bis 200, Mittel 201 bis 1.000, Groß über 1.000 Mitarbeiter. Rangfolge: Handauswahl, HubSpot, übrige Quellen. Die Größe geht nicht in den Score ein.

**Urteil:** Zwei Buttons je Firma, „Weiterverfolgen“ und „Nicht weiter“. Es gilt je Bereich (`status_it`, `status_digital`), Aussortiertes bleibt unter „Aussortiert“ auffindbar.

**SAP-Einsatz:** „SAP im Einsatz“ (Beleg aus HubSpot-Feld der Firma, Rolle eines Mitarbeiters, Stelle, Aufhänger), „Sucht Lösung“ (Einführungsprojekt, Formular oder Kontaktthema zu SAP/ERP ohne Einsatzbeleg), „Anderes ERP“, sonst ungeklärt. Eigene Listen- und Leadnamen zählen nicht. Handauswahl gewinnt. Clay prüft auf Klick je zehn Firmen über Mitarbeiterrollen; „nichts gefunden“ ist kein Beleg gegen SAP. Nicht im Score. Das HubSpot-Feld „SAP Kundennummer“ bleibt außen vor, weil seine Bedeutung nicht eindeutig ist.

**Firmenprofil:** Auf Klick, einzeln oder für die nächsten 10 Firmen der aktuellen Auswahl. Clay liefert Selbstbeschreibung, Entscheider und Nutzer (nur DACH), Amplemarket die offenen Stellen, Claude mit Websuche den Satz zum Geschäft und den SAP-Dienstleister. Ein Dienstleister erscheint nur, wenn seine Quelle unter den Suchtreffern war, immer mit Jahr oder „ohne Datum“. Eine Referenz belegt frühere Arbeit, keine laufende Beziehung. Eintrag von Hand gewinnt. Gespeichert in `profiles`; fällt eine Quelle aus, bleibt ihr letzter Stand und die Lücke wird genannt. An die Websuche gehen keine Personen- oder CRM-Daten.
