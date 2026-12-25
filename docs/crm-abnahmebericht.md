# CRM im Garagenalltag · Abnahmebericht

**Lokal umgesetzt und automatisiert geprüft, noch nicht veröffentlicht. Echte Praxisabnahme offen.** Entwicklungszweig: `codex/crm-garagenalltag-20261225`, Produkt- und Teststand `6bcb05f`, Ausgangspunkt `1b517cc3907d2e2e6d01424e8074429a90a76fd9`. Fremde Arbeit wurde erhalten; `main` steht nach erneutem Lesen unverändert auf diesem Ausgangspunkt. Kein Push, Merge, Deployment oder produktiver Datenbankzugriff.

Im Alltag stehen Termin, konkrete Arbeit und nächster Schritt früher im Blick. Seltene Angaben bleiben unter Details. Sprache und Tastatur führen in denselben korrigierbaren Entwurf. Reifenplanung, Offerte, Kundenentscheid, Bestellung, Einbau und Rechnung bleiben getrennt. Interne Aufbereitung erzeugt keine Kundenforderung. Erinnerungen und Kampagnen brauchen eine konkret geprüfte Admin-Auswahl; ein offener App-Entwurf zählt noch nicht als Kontakt.

## Vergleich mit identischen Beispieldaten

Automatisierte Chromium-Beobachtungen bei 390 px, keine Mitarbeiterzeiten. Pflichtangaben und Schreibwege bleiben erhalten. Zusätzliche Details-Zugänge zählen als eigene Bedienung; es werden keine Funktionen entfernt.

Aufträge zählt Schaltflächen im sichtbaren Bildausschnitt. Die übrigen Inventare zählen gerenderte Bedienelemente auch im Scrollbereich; das Formularinventar schliesst Detailöffner ein, die Kampagnenzählung nur eigentliche Schaltflächen. Innerhalb jeder Ansicht bleibt die Zählweise vorher/nachher gleich.

| Ansicht | Vorher | Nachher |
| --- | --- | --- |
| Heute | Erste Terminzeile bei 580 px | Nächster Termin bei 223 px; offene Arbeiten und Zuständigkeit direkt sichtbar |
| Aufträge | 14 Schaltflächen im Bildausschnitt; Liste ab 395 px | 10 Schaltflächen; Liste ab 297 px; Alle/Handlungsbedarf mit einmaligem Zählen |
| Schnelltermin | 24 sichtbare Schaltflächen, 11 Felder; Arbeit ab 741 px | 17 Schaltflächen, 8 Felder; Arbeit ab 532 px; bewusste Satzwahl und erklärte Dauer |
| Kunde | 14 sichtbare Felder | 11; weitere Angaben bleiben gespeichert, Rabatt sichtbar zusammengefasst |
| Fahrzeug | 11 sichtbare Felder | 8; Ausweisübernahme und Fehler öffnen Details |
| Undatierte Offerte | 14 Schaltflächen, 8 Felder | 11 Schaltflächen, 2 Felder; Planung bei Bedarf mit sichtbarer Zusammenfassung |
| Rechnungsentwurf | 9 sichtbare Felder | 7; MwSt und Zahlungsstand bleiben in der Zusammenfassung sichtbar |
| Verkauf/Kampagnen | 23 direkte Schaltflächen, 14 Felder | 5 Schaltflächen, 14 Felder einschliesslich zwölf Auswahlkästchen; Einzelkundenwege unter Mehr |

Die Hauptbaseline umfasst 44 Ansichten, die zusätzliche Formularbaseline 48, die Kampagnenbaseline zwölf. Geprüft werden 320/390 px, iPad hoch/quer (768/1024 px) und PC (1440 px), jeweils hell/dunkel. Verkleinerte Höhen simulieren eine Tastaturfläche; sie erzeugen keine echte iOS-Tastatur. Suche, Auswahl, Detailzustand und ungespeicherte Entwürfe werden gezielt geprüft. Die vorbereitende Navigation für Bildschirmvergleiche erfolgt teilweise skriptgesteuert; daraus folgen keine gemessenen Mitarbeiterschritte oder Zeiten.

Die Hauptbaseline stammt von `1b517cc`, die Formularbaseline vom Stand vor Etappe 7 und die Kampagnenbaseline von `c37e75f`. Jede Aufnahme hat ihren eigenen Quellhash; sie ist keine vollständige Momentaufnahme des späteren Gesamtstands. Verglichen werden pro Paar identische synthetische Eingaben.

Der fachliche Standardweg bleibt Kunde/Fahrzeug → Termin → Annahme → Werkstattarbeit → Admin-Abnahme → Rechnungsentwurf. Die Stammdaten brauchen unverändert Vor-/Nachname oder Firma sowie Kontrollschild und Marke. Ein Kundenauftrag braucht die bewusste Kunden-/Fahrzeugzuordnung; bei mehreren Radsätzen ist eine zusätzliche Wahl erforderlich. Die Vereinfachung reduziert sichtbare Entscheidungen innerhalb dieser Stationen. Tatsächliche Mitarbeiter-Klickzahlen, Fehlbedienungen und Hilfe wurden nicht erhoben.

## Beispieltag und tatsächlich ausgeführte Prüfungen

| Fall | Lokaler Nachweis |
| --- | --- |
| Zwei mögliche Sätze, Auswuchten, Dauer | `tire-flow-browser.py`: bewusste Auswahl, 20/40/50 Minuten, manuelle Dauer, keine Lagerbewegung durch Buchung |
| Material und Ersatzwagen am Vortag | Hauptbaseline sowie Morgen-/Material- und Auftragsprüfungen; Uhrzeit, Grund und Zuständigkeit |
| Diktat, Korrektur, Teilfreigabe, Einbau, Rechnungsentwurf | Sieben durchgehende Prüfgruppen bestanden: bewusste Mikrofonattrappe, zweimaliger AUTEON-Abgleich ohne Duplikat, lokale Kundenentscheidung, tatsächlicher Einbau und Zeitnachtrag; nur Arbeit und Bremsscheiben im Entwurf |
| Occasion, interne Aufbereitung, Quality1, Gratisservice | Fahrzeugbrowser: 16 Prüfgruppen, zwei Browserkontexte, einmalige Einlösung/Rücknahme, erneuter Ankauf, zwei private Druck-PDFs |
| Reifenbefund und Buchung nach Kontaktfreigabe | Reifen-, Kontakt- und Kampagnenbrowser; überholte Einladung bleibt ohne Übergabe, Schaden bleibt interner Bedarf |
| Mehrere Fahrzeuge je Person und Ausschlüsse | Drei gespeicherte Beispielgruppen; zwölf Personen/dreizehn Fahrzeuge, acht erlaubte/vier ausgeschlossene Kontakte; elf Browser-Prüfgruppen |

`python3 tools/check.py full` ist vollständig bestanden: **888 Tests aus 104 Testdateien, zehn SQL-Zusatzfälle und alle 64 Browserprogramme**, keine ausgelassenen Tests. Syntax und `git diff --check` bestehen ebenfalls. Gezielte Fachprüfungen umfassen unter anderem 40 Kontakt-, 25 Reifenplan-, 25 Fahrzeughistorien-, 27 Kampagnen- und 13 neue öffentliche Linkfälle. Log: `test-results/crm-alltag/full.log`.

Auch die in der Betriebsanleitung zusätzliche Variante `AH_TEST_EMPTY_SETUP=1 python3 tests/operation-browser.py` besteht: leerer Start, Benutzerwechsel im selben Tab und getrennte Betriebsarten ohne externe Aktionen.

Der erste Gesamtlauf stoppte bei einer während des Halterabgleichs ausgeblendeten Verwerf-Entscheidung. Die Ursache ist korrigiert und mit einer vorher roten, danach grünen Regression belegt. Der breite Fahrzeugbrowser und anschliessend der gesamte Lauf wurden wiederholt. Auch der zweite Pfad für präzise Erfahrungszeiten ist korrigiert: 40/100 Minuten werden nicht mehr zu 41/101. Die abschliessende Prüfung bezieht sich auf den vollständig korrigierten Stand.

Die unabhängigen Gegenproben fanden und korrigierten unter anderem späte Filterereignisse, unvollständige Fahrzeuganzeige, Rundungsverlust, unerreichbare manuelle Zeiterfassung sowie öffentliche Altlinks zu internen oder inzwischen anders gehaltenen Fahrzeugen. Auch späte Zeit- und Archivantworten nach Zugriffsverlust werden verworfen. Gültige normale Kundenlinks behalten ihre 14-teilige Planbasis. Der [separate Gegenprüfbericht](crm-unabhaengige-pruefung.md) beschreibt Umfang, Befunde, Mitautorschaft und Grenzen.

## Dateien und lokale Migrationen

Die aktiven Einstiege bleiben in `index.html`. Neue abgegrenzte Module unter `lib/` führen Sprachentwurf, Kontaktprüfung, Kampagnen, private Fahrzeughistorie und interne Belege. Regressionen und lokale Browserfälle liegen unter `tests/`; Handbücher und tatsächliche Etappenresultate stehen im [Arbeitsstand](crm-alltag-arbeitsstand.md), [Kontaktablauf](crm-kontaktpruefung.md), [Kampagnenhandbuch](crm-kampagnen.md) und in der [Fahrzeugakte](crm-fahrzeugakte.md).

Die neuen JavaScript-Dateien sind `voice-draft.js`, `voice-draft-ui.js`, `contact-review-ui.js`, `campaign-ui.js`, `marketing-review-ui.js`, `vehicle-history-ui.js` und `vehicle-billing-ui.js`; die Dialogstile sind separat begrenzt. `tools/check.py` prüft auch diese lokalen Module. Die Testabhängigkeiten bleiben unverändert.

Fünf Migrationen sind ausschliesslich lokal vorbereitet und mit vorhandenen synthetischen Daten geprüft:

- `20261225090000_crm_contact_review.sql`
- `20261225110000_crm_tire_plan.sql`
- `20261225130000_crm_vehicle_history.sql`
- `20261225150000_crm_campaigns.sql`
- `20261225170000_crm_public_internal_guard.sql`

Es gab keine produktive Migration. Altwerte werden nicht still ergänzt. Private Kosten, Notizen und Zusagen bleiben von Kundenforderungen, öffentlichen Links und normalen Kundendokumenten getrennt. Keine neuen externen Sprach-, Versand-, Garantie- oder Herstellerdienste wurden eingerichtet.

## Offene Praxisabnahme und Grenzen

Echte iPhone-/iPad-Geräte, Bildschirmtastatur, Mikrofon, Schweizer Dialekt und neue Mitarbeiter wurden nicht beobachtet. Das [Aufgabenblatt mit drei Versuchen je Aufgabe](crm-praxistest.md) ist vorbereitet; Zeit, Fehler und Hilfe bleiben leer. Zehn Sekunden für einen einfachen Reifen-Schnelltermin sind ein ungeprüftes Ziel. Es gibt keine erfundenen Messwerte.

Fahrzeugdiagnosen, Reifenmesswerte, Preise und geleistete Minuten in den Tests sind ausdrücklich synthetisch. Es wurde kein echtes Fahrzeug untersucht oder vermessen.

PGlite und zwei Browserkontexte prüfen CAS, Wiederholungen, Verbindungsfehler und wechselnde Clients; sie ersetzen keine echte verteilte PostgreSQL-Lastprüfung. Der Tageslauf verwendet vorhandenes geeignetes Cron oder meldet ehrlich `on_open`; eine echte Cron-Ausführung wurde nicht geprüft. Tatsächliche Versandwege und Fremdsysteme wurden ausschliesslich simuliert. Vor produktiver Abnahme sind diese offenen Prüfungen und die separat autorisierte Migration nötig. Eine Veröffentlichung oder produktive Freigabe wird mit diesem Bericht nicht erteilt.

Die synthetischen Bildschirmbilder, Prüfmanifeste, PDFs und Logs liegen lokal unter `test-results/`, die Vergleichsaufnahmen gebündelt unter `test-results/crm-alltag/`. Sie sind ignoriert und werden nicht ins öffentliche Repository aufgenommen.
