# CRM-Aufträge vom 25. Dezember 2026 · Arbeitsstand

Ausgangsstand: `1b517cc3907d2e2e6d01424e8074429a90a76fd9`, beim Start über den GitHub-Connector identisch mit `main`. Separater Branch `codex/crm-garagenalltag-20261225`. Keine fremden Änderungen vorgefunden. Kein Push, Merge, Deployment oder Zugriff auf produktive Kundendaten.

Die vollständigen sieben Aufträge aus der Übergabe werden nacheinander bearbeitet. Bestehende Kalender-, Auftrags-, Freigabe-, Reifen- und Rechnungswege bleiben Grundlage. Gewichtung: 50 % Bedienung/Design, 25 % Zuverlässigkeit/Praxis, 15 % Zusammenspiel, 10 % neue Funktionen.

| Auftrag | Stand |
| --- | --- |
| 1 · Bedienung | Umgesetzt und Etappenprüfung bestanden: zwei Direktfilter, einmaliger Handlungsbedarf je Auftrag, rechte Details ab 1000 px, mobile Details von unten, Zuständigkeit in der Morgenprüfung, nächster Termin im Kopf. |
| 2 · Sprache | Bestandsaufnahme abgeschlossen; Umsetzung beginnt. |
| 3 · Erinnerungen | Lesend geprüft: bestehende Direktwege und lokale Fälligkeiten brauchen gemeinsame serverseitige Freigabe und Kalenderprüfung. Noch nicht umgesetzt. |
| 4 · Reifen | Lesend geprüft: Bestand/Wechsel/Erstkontrolle bestehen; direkte Satzwahl und kompakter Schnelltermin fehlen. Noch nicht umgesetzt. |
| 5 · Eigenbestand | Lesend geprüft: private Besitzperioden/Zusagen fehlen; nicht in das allgemeine Werkstattdokument aufnehmen. Noch nicht umgesetzt. |
| 6 · Kampagnen | Lesend geprüft: Kanal-/STOP-Prüfung besteht; gespeicherte Gruppen und konkrete gemeinsame Freigaben fehlen. Noch nicht umgesetzt. |
| 7 · Abnahme | Identische synthetische Baseline mit fünf Breiten und zwei Farbschemata erfasst. Gesamtabnahme noch offen. |

## Lokale Nachweise

`tests/crm-alltag-browser.py` erzeugt 44 Ansichten mit festem Garagentag und Bedieninventar. Die Baseline liegt lokal unter `test-results/crm-alltag/before/`, mit unverändertem Ausgangs-HTML und `vergleich.json`. Nachher-Aufnahmen je Etappe liegen separat. Die Fixture-Prüfsumme muss identisch bleiben. Die Artefakte sind ignoriert und enthalten ausschliesslich synthetische Daten.

Vergleich nach Etappe 1: auf 390 px beginnt die Auftragsliste bei 297 statt 395 px. Die sichtbare Auftragsfläche zeigt zehn statt vierzehn Schaltflächen. Der nächste Termin steht bei 223 px; bisher begann die erste Auftragszeile unter «Heute» bei 580 px. Das ist eine Browsermessung, keine Mitarbeiterzeit. Weitere Werte erst am finalen Stand berichten.

Syntaxprüfungen nach den Änderungen bestanden. Kurzprüfung am Etappenstand: 81 Testdateien und 10/10 zusätzliche SQL-Fälle bestanden. Acht Browserprogramme bestanden: Auftragsliste, Auftragseditor, Darstellung, Morgenprüfung, Schnellplanung, Reifenplanung, Materialbedarf und Auftragsdetails. Neue Regression für einmaliges Zählen und erwartete Lieferung bestanden. Die beim Schliessen verlorene Auswahl und der beim Breitenwechsel verdeckte Unterdialog sind korrigiert; die wiederholte Browserprüfung samt neuer Regression besteht.

Der Editorbrowser scheiterte einmal bei der voreingestellten leeren Kundenvorlage. Unabhängige vollständige Läufe am Ausgangsstand und am geänderten Stand bestanden; Der erneute vollständige Etappenlauf bestand ebenfalls. Ursache des einmaligen Abbruchs bleibt offen; der Fall wird im abschliessenden Gesamtlauf nochmals geprüft.

Tests verwenden PGlite und einen lokalen Testserver mit gesperrten externen Browserressourcen. Die Sandbox benötigt für diese lokalen Browserläufe eine spezifische Freigabe für Loopback. Die Testabhängigkeit wurde gemäss Lockfile installiert. Keine produktive Migration nötig für Auftrag 1.

## Noch zu prüfen

Alle sieben Etappen einschliesslich Gesamtlauf `python3 tools/check.py full`, unabhängiger Versand-/Rollen-/Rechnungs-/Migrationsprüfung und `git diff --check`. Echte Geräte, echte Bildschirmtastatur, Schweizer Dialekt und Praxistest mit neuem Mitarbeiter sind nicht durchgeführt. Keine Zeiten oder Fehlbedienungsquoten erfinden. Zehn Sekunden für den Reifen-Schnelltermin bleiben ein Prüfziel.
