# Architektur und Funktionsverzeichnis

Autohelfer ist eine statische Webanwendung mit Supabase als Backend. Die Hauptseite enthält die Benutzeroberfläche, Fachlogik und den Abgleich. Die beiden Kundenseiten haben einen eigenen, begrenzten Zugriff. Für den Teileabgleich gibt es eine zusätzliche serverseitige Funktion.

```mermaid
flowchart TD
  UI["CRM im Browser"] --> AUTH["Supabase Auth und Profil"]
  UI --> LOCAL["Gerätespeicher und Warteschlange"]
  UI --> SYNC["Abgleich und Betriebsart"]
  SYNC --> RPC["Datenbankfunktionen"]
  BOOK["Terminlink"] --> CHOICE["Kundenentscheid"]
  APPROVE["Freigabelink"] --> CHOICE
  CHOICE --> RPC
  RPC --> DB["PostgreSQL je Garage"]
  DB --> SIG["Änderungssignale"]
  SIG --> SYNC
  UI --> EDGE["AUTEON Edge Function"]
  EDGE --> DB
  EDGE --> PORTAL["Freigeschaltetes Portal"]
```

| Datei | Zweck | Abgrenzung |
| --- | --- | --- |
| [index.html](../index.html) | Login, Navigation, Kundendienst, Werkstatt, Verkauf, Administration, Intelligence | Enthält HTML, CSS und JavaScript. Kein Bundler und kein erzeugter Frontend-Ordner. |
| [lib/mobile-forms-ui.js](../lib/mobile-forms-ui.js) und [mobile-forms.css](../lib/mobile-forms.css) | Sichtbarer Tastaturbereich und Fokus in den ausdrücklich aufgeführten Alltagsdialogen bis 600 px | Passt die Dialoggrösse und den eigenen Scrollbereich an. Feldwerte, Speicherung und Zugriffsrechte bleiben unverändert. Schnelltermin, Suche und Navigation haben eigene Pfade. |
| [lib/voice-draft.js](../lib/voice-draft.js) und [voice-draft-ui.js](../lib/voice-draft-ui.js) | Lokaler Sprach-/Textparser und bearbeitbare Kontextentwürfe | Keine Buchung allein durch Sprache; keine Audioablage. |
| [lib/contact-review-ui.js](../lib/contact-review-ui.js) | Gemeinsame Erinnerungsprüfung und manuelle Kontaktübergabe | Server-RPC `ah_contact_manage`; Freigabe, Claim und tatsächlicher Kontakt getrennt. |
| [termin.html](../termin.html) | Zeitvorschläge anzeigen und Auswahl bestätigen | Nutzt `ah_book_customer`. Datum, Sprache und aktuelle Verfügbarkeit prüfen. |
| [freigabe.html](../freigabe.html) | Kundenvorschau, Auswahl, Entscheid und je nach Vorgang Unterschrift | Nutzt `ah_approval_customer`. Stand der Positionen und gültige Antwort beachten. |
| [pilot.html](../pilot.html) | Informationen und Einstieg mit Einladung | Die Aktivierung läuft in der Hauptanwendung. |
| [dashboard-test.html](../dashboard-test.html) | Eigenständige Dashboard-Vorschau | Eine Änderung hier passt die echte Startseite nicht an. |
| [supabase/migrations](../supabase/migrations) | SQL-Änderungen für Daten, Rechte und Transaktionen | Spätere Migrationen können frühere Implementierungen ersetzen. Voraussetzungen im [Datenmodell](datenmodell.md) beachten. |
| [supabase/functions/auteon](../supabase/functions/auteon) | Serverfunktion, Portalabgleich und Auswertung des Warenkorbs | Getrennte Auslieferung und Konfiguration. |
| [Bestätigungsvorlage](../supabase/templates/confirmation.html) | E-Mail-Vorlage für die Bestätigung einer Anmeldung | Die Datei im Repository allein ändert keine versendete E-Mail. |
| [Sprachparser](../lib/voice-draft.js) und [Sprachentwurf](../lib/voice-draft-ui.js) | Lokale Satzauflösung und korrigierbarer Vorschlag im vorhandenen CRM-Kontext | Keine Audioablage, kein neuer Sprachdienst und keine Speicherung durch Erkennung. |
| [Tests](../tests) und [Prüfprogramm](../tools/check.py) | Node, PostgreSQL in PGlite, Playwright und zusätzliche SQL-Fälle | Kein Bestandteil der CRM-Benutzeroberfläche. |

## Einstieg in die Hauptseite

Im dokumentierten Ausgangsstand hat `index.html` rund 49’000 Zeilen, 17 Seitencontainer und vier eingebettete JavaScript-Blöcke. Die Namen unten sind Suchbegriffe. Zeilennummern verschieben sich bei Änderungen.

1. Im Kopf werden der Supabase-Client als Bibliothek und eine Ladefunktion für die Texterkennung eingebunden. Die HTML-Struktur umfasst die Seiten `page-*`, wiederverwendete Dialoge und die mobile Navigation.
2. Der grosse Anwendungsblock enthält unter anderem Hilfsfunktionen, die Darstellung, Fachmodule und Ereignisbehandlung. Ältere Kommentare zu rein lokaler Speicherung beschreiben einen früheren Stand.
3. Der Abschnitt `ah-workshop-sync` koordiniert Datenabgleich, Warteschlange, Zeitbefehle und Sitzungswechsel.
4. Der letzte Skriptblock initialisiert die Verbindung, Pilotfunktionen und Betriebsart. Nach der Anmeldung liest `loadUserProfile` das Profil. `m51.init` bestimmt den Datenbereich. `startApp` wartet auf `ahSyncConnect` und richtet danach die Ansicht ein. `applyMechanikerView` passt die Bedienung an die Werkstattrolle an.
5. `showPage` schaltet sichtbare Container und die Navigation um. `RENDER_FNS`, `ahToday` und die jeweiligen Renderfunktionen bestimmen den Inhalt. Der Kalender ist Teil der Dashboard-Ansicht.

## Wo ändere ich eine Funktion?

| Bereich | Einstieg und betroffene Nachbarn | Erster Test |
| --- | --- | --- |
| Anzeige, Tagesansicht und Kacheln | `renderDashboard`, `ahToday`, `ahWidgets`, `ahDrawer`. Rollenwechsel und gespeichertes Layout beachten. | [Darstellung](../tests/appearance-browser.py) |
| Kalender und Belegung | `renderKalender`, `wpRender`, `acPlan`, `tmConflict`, `ewVergeben`. Ankunftstag, Abholtag und Reservierungsdauer getrennt prüfen. | [Planung](../tests/werkstattplan.test.cjs) |
| Schnelltermin | `stOpen`, `stOpenFor`, `stRender`, `stSuggest`, `stTeamRefresh`, `stSave`. Auch vorerfasste Gastdaten prüfen. | [Schnellplanung](../tests/schnellplan-browser.py) |
| Kunden und Fahrzeuge | `saveDb`, `fzSyncOrderPoints`, `fzServiceStand`, `saveFzDetail`. Geräteergänzungen vom gemeinsamen Datensatz unterscheiden. | [Kundenprüfung](../tests/review-customers.test.cjs) |
| Auftragsliste, Kurzansicht und Bearbeitung | `renderAuftraege`, `ahSheet`, `aeDraft`, `aeMerge`, `saveAuftrag`. Vorherigen Entwurf und aktuellen Stand vergleichen. | [Editor](../tests/auftrag-editor-browser.py) |
| Rückfrage, Annahme, Unterschrift | `ahQ`, `ahIntake`, `ahApproval`, `ahBlockRelease`, `ahApproveJob`. Auftragsidentität und Fahrzeugwechsel beachten. | [Annahme](../tests/fahrzeugannahme-browser.py) |
| Mechaniker und Uhr | `mechStarteArbeit`, `mechUebergebeAuftrag`, `ahSyncTime`. Gegenprobe bei laufender Uhr auf zweitem Gerät. | [Werkstatt](../tests/workshop-browser.py) |
| Reifenplanung und Zeiten | `stTireStock`, `stTireCalc`, `stTireCheck`, `rlTirePlan`, `ahSettings.tireTimes`. Konkreter `reifenPlan` unabhängig vom Preisvorschlag; serverseitige Planprüfung in [crm_tire_plan](../supabase/migrations/20261225221811_crm_tire_plan.sql). | [Plan und Upgrade](../tests/tire-plan.test.mjs), [Reifenalltag](../tests/tire-flow-browser.py) |
| Reifen, Lager und Kontrolle | `rlWorkPlan`, `rlSetOffers`, `renderReifenlager`, `inspectMounted`, `rvCandidates`, `rvOffer`. Satz-ID, Ort, dokumentierten Befund und tatsächlichen Wechsel getrennt verfolgen. | [Reifenwechsel](../tests/reifenwechsel-browser.py), [Verkaufsgrundlage](../tests/tire-sale-proof.test.cjs) |
| Material und Händler | `ahMPCore`, `ahMP`, `ahAuteon`, `ahParts`, `ahBuy`, `ahFitMissing`. Planung, Freigabe und tatsächlicher Einbau getrennt. | [Teile](../tests/parts-release-browser.py) |
| Beträge, Belege und Bank | `posZwischensumme`, `roundRp`, `ahJobLines`, `ahBills`, `ahRi`, `ahBank`, `rMahnInfo`, `buildQRR`. PDF und gespeicherten Betrag vergleichen. | [Rechnungen](../tests/invoices.test.mjs) |
| To-dos, Nachrichten und Links | `ahCalls`, `ahMessage`, `ahBooking`. Bei Kontakten Entwurf, erfolgten Versand und Antwort unterscheiden. | [Kontakt](../tests/contact-browser.py) |
| Personal, Team, Lieferanten und Vorlagen | `maAnstellungen`, `maAktivAm`, `ahShared`, `renderTeam`, `renderLieferanten`, `wkPlan`. Bei wiederkehrenden Aufgaben gleichzeitige Geräte prüfen. | [Wiederholungen](../tests/routine-browser.py) |
| Ersatzwagen | `renderWagenbuch`, `ewVergeben`, `aeReleaseLoaner`. Ausgabe und Reservation unterscheiden. | [Rückgabe](../tests/ersatzwagen-getriebe.test.cjs) |
| Einstellungen und Datenübernahme | `ahSettings`, `m51Prefs`, `ahFleet`, `ahArchive`. Bestehende und neue Garage getrennt testen. | [Einstellungen](../tests/garage-settings-browser.py) |
| Pilot und Abos | `ahPilot`, `ahSub`. Berechtigungen und externe Belegzuordnung beachten. | [Pilotbetrieb](../tests/pilot-load.test.mjs) |
| Verkauf und Kundenansprache | `ahSales`, `r3Chances`, `r3Stock`, `r3Advice`. CRM-Daten, importierte Verkaufsdaten und bestätigte Kontakte auseinanderhalten. | [Verkaufsradar](../tests/radar-browser.py) |

Vertiefung zu [Rollen und Schreibwegen](datenmodell.md), [Werkstattabläufen](werkstatt.md) und [Teilen, Zahlungen und Export](teile-und-finanzen.md).

### Intelligence im Code

- `ahOrb` und `ixOrb` steuern den Einstieg. `ixHub` verbindet Ansichten und aktiven Kontext. `ahDesk` und `aaSend` verarbeiten Kurzbefehle, Text und Sprache.
- `ixData`, `ixForecast` und `ixCar` bereiten Fahrzeugdaten, Ausblick und Darstellung auf. Aus einem Hinweis ohne bestätigte Messung darf kein gespeicherter Fahrzeugbefund entstehen.
- `dnaFinance`, `dnaCapacity`, `dnaControl` und `dnaSim` bilden die Unternehmensebene. `g4Reports`, `g4Work`, `g4Fin`, `g4Sales`, `g4Memory` und `g4Brief` liefern Berichte und das Briefing.
- `l5History`, `l5Work`, `l5Sales`, `l5Plan`, `l5Feedback` und `l5Draft` arbeiten mit historischen Vergleichsfällen und Rückmeldungen. Bei Änderungen die [Prognosetests](../tests/learn-history.test.cjs) und die [explizite Übernahme in Entwürfe](../tests/learn-draft.test.cjs) prüfen.

## Drei typische Änderungen

**Eine neue Angabe im Schnelltermin.** Zuerst ermitteln, welcher Einstieg das Formular öffnet. Die aktive Darstellung in `stRender` und das Speichern in `stSave` verfolgen. Beim Wechsel des Fahrzeugs die Gültigkeit der Angabe erneut prüfen. Danach die Auswirkung auf Kalender, Mechaniker, Material, Schnellrechnung und erneut geöffneten Auftrag feststellen. Eine zweite, ältere Funktion mit ähnlichem Namen kann im selben Dokument vorkommen.

**Eine gemeinsame Einstellung.** Entscheiden, ob sie zur Garage, zum Benutzer oder nur zum Gerät gehört. Erst dann den passenden Speicherweg erweitern. Lese- und Schreibpfad, ältere Daten ohne das Feld, Konflikte, Berechtigungen, Export und die optionale Übernahme beim ersten Start des Echtbetriebs prüfen. Eine Standardvorgabe darf eine gültige Null nicht überschreiben.

**Eine Änderung am Händlerabgleich.** Im Auftrag den Auslöser verfolgen. [index.ts](../supabase/functions/auteon/index.ts) startet den Handler, [bridge.mjs](../supabase/functions/auteon/bridge.mjs) koordiniert die Anfragen und [cart.mjs](../supabase/functions/auteon/cart.mjs) wertet Positionen aus. Änderungen am Datenaustausch beidseitig simulieren. Die [Einrichtungsanleitung](../supabase/functions/auteon/README.md) beschreibt die Betriebsarten.

## Gestaltung und Kompatibilität

- Zuerst den tatsächlichen Container, Sichtbarkeitsbedingungen, aktive Dialoge und Ereignisse prüfen. Regeln über den betroffenen Bereich eingrenzen. Bestehende gemeinsame Klassen und fremde Bildschirmansichten unverändert lassen.
- Kalender und Auftragsliste bilden die Referenz für Schriftgrössen, Abstände und Bedienelemente. Häufige Schritte zuerst anbieten, Zusatzoptionen bei Bedarf öffnen. Neben Statusfarben verständliche Texte erhalten.
- Auf kleinem Bildschirm mit langen Firmennamen, eingeblendeter Tastatur, vergrössertem Text und einer offenen Rückfrage prüfen. Am Büro-PC auch Tastaturbedienung, Fokus nach dem Schliessen und Listen nach dem Speichern testen.
- Viele Node-Tests lesen Skriptabschnitte aus der HTML-Datei und führen sie isoliert aus. Beim Verschieben einer Funktion die Abschnittsgrenzen und den realen Aufrufpfad prüfen. Ein bestandener Extraktionstest allein belegt keine funktionierende Oberfläche.
