# Autohelfer CRM – Arbeitsregeln für Codex

Du arbeitest an einer produktiv genutzten Schweizer Garagenanwendung. Erkläre Änderungen auf Deutsch (Schweiz) in der Du-Form. Schreibe ss. Verwende bei Beispielen erfundene Daten. Beschreibe zuerst die Auswirkungen auf den Werkstattalltag.

## Auftrag beginnen

Lies zuerst die [Projektübergabe](PROJECT_CONTEXT.md). Beachte die verbindlichen Werkstattregeln und unterscheide den damaligen Prüfstand von den noch offenen Praxisprüfungen.

Lies vor paralleler Arbeit den [gemeinsamen Ablauf](docs/parallel/README.md). Prüfe das aktuelle Aufgabenregister, auch übernommene ältere Arbeitszweige, und die tatsächliche Aktivierung der Schutzregeln. Verwende je Auftrag eine eigene Arbeitskopie und Kennung. Keine Änderung an fremden Zweigen oder laufenden Freigaben. Eine reine Vorbereitung bleibt privat. Nach Aktivierung nur den koordinierten Freigabeweg verwenden.

1. Lies [CLAUDE.md](CLAUDE.md), [Projektstand](docs/projektstand.md) und den passenden Abschnitt im [Handbuch](README.md). Der alte Kampfplan ist historisch. Prüfe Annahmen im aktuellen Code und in den Tests. Ein offener Wunsch ist kein Arbeitsauftrag.
2. Prüfe `git status --short --branch`, `git log -1 --oneline` und das Ziel-Repository. Erhalte fremde Änderungen. Isoliere parallele Bearbeitungen mit eigenen Branches oder Worktrees. Vor dem Zusammenführen den neuesten Stand prüfen.
3. Erkläre vor dem Edit knapp die betroffenen Dateien, Stellen und erwarteten Effekte. Bei einem Fehler zuerst ein reproduzierbares Beispiel ermitteln. Bei Oberflächen zuerst HTML, aktive Aufrufe und CSS-Kontext lesen. Suche nach Funktionsnamen statt nach alten Zeilennummern.
4. Kläre eine offene Geschäftsentscheidung nur, wenn sie die Umsetzung tatsächlich verändert. Bereits erteilte Freigaben im vereinbarten Umfang beachten. Aus einem Beispiel, einer früheren Veröffentlichung oder dieser Datei folgt keine neue Freigabe.

Bei neuen Aufträgen zuerst `git fetch --prune origin` und `python3 tools/parallel.py list` oder die entsprechenden GitHub-Abfragen durchführen. Für die Umsetzung `work/<kennung>` mit einem eigenen Registereintrag verwenden. Bei freigegebener Veröffentlichung nach der Gesamtprüfung `release/<kennung>` auf dieselbe Version stellen und den erfolgreichen Job `AH-Freigabe` abwarten. Nur den geprüften Stand mit Vergleich der erwarteten Basis vorwärts übernehmen und `AH-Auslieferung` bestätigen. Für bereits laufende ältere Aufträge gelten die vereinbarten Prüfungen und die zuletzt bestätigte Basis weiter.

## Gezielt ändern

- `index.html` ist eine statische Anwendung mit mehreren Skriptblöcken. Keine Gesamtformatierung, Strukturumbauten oder globalen CSS-Änderungen nebenbei. Neue Klassen seitenspezifisch benennen und über den betroffenen Container eingrenzen. Bestehende gemeinsame Klassen unangetastet lassen. Keine neuen Abhängigkeiten für eine reine Darstellungskorrektur.
- Orientiere Dich an Kalender und Auftragsübersicht. Ruhige helle Standardansicht, Dunkelmodus erhalten, Orange `#e8a020` als Akzent, Symbolstrich 1.75. Zustände zusätzlich mit Text zeigen. Bedienung auf iPhone, iPad und Büro-PC prüfen. Ungespeicherte Eingaben auch bei Hintergrundtipp, Zurück und Wechsel des Auftrags schützen.
- Folge dem vorhandenen [Schreibweg](docs/datenmodell.md). Garage, Benutzer, Rolle, Betriebsart, Revision und Wiederholbarkeit beachten. Zeit, Rechnungen, Einlagerungen, Freigaben und gemeinsame Ressourcen haben eigene Regeln. Keine direkten Datenkorrekturen als Nebenwirkung eines Tests. Bei SQL-Änderungen neue Migrationen anlegen und die Aktualisierung bestehender Daten testen.
- Bei Rechnungen CHF, MwSt, Rundung, historische Belegstände, 27-stellige QRR und Mahnstufen berücksichtigen. Tarife aus den gültigen Einstellungen beziehen. Daten und Tagesgrenzen in `Europe/Zurich` prüfen.
- Dieser Quellcode ist öffentlich. Keine privaten Daten, identifizierbaren Screenshots, Zugangswerte, Kundenlinks oder betriebsinternen Vorgaben in Dateien, Commits, Issues oder Logs. Bei Beispielen nur Platzhalter und synthetische Daten.

## Tests und externe Auswirkungen

- Nach jeder Änderung `python3 tools/check.py syntax` ausführen. Bei Fehlern eigenen fehlerhaften Edit sofort korrigieren oder gezielt zurücknehmen. Kein pauschales Zurücksetzen fremder Arbeit.
- Nach der Einrichtung gemäss [Testanleitung](docs/betrieb.md) mit `python3 tools/check.py quick` und passenden Browserfällen prüfen. Bei einer Funktionsänderung den Fehlerfall und die erwartete Lösung absichern. Vor einer App-Freigabe die vollständige Prüfung mit `python3 tools/check.py full` ausführen. Verlangt der Auftrag einen vollständigen Durchlauf nach jeder Korrektur, gilt dies pro Korrektur.
- Nutze für Tests die lokalen Testdaten und simulierten Antworten. Die echte App kann auch von localhost externe Systeme erreichen. Der CRM-Testbetrieb kann mit einem echten AUTEON-Portal verbunden sein. Keine echten Bestellungen, Nachrichten, Buchungen, Einladungen, Zahlungen oder Änderungen an Geschäftsdaten für Testzwecke.
- Wenn eine Prüfung scheitert, Ursache und ersten Fehler festhalten, beheben und wiederholen. Ausgelassene oder gesperrte Prüfungen ausdrücklich nennen. Browsergrössen als Simulation kennzeichnen. Bei riskanten Änderungen eine unabhängige Gegenprüfung einplanen.

## Abschluss

Prüfe `git diff --check` und den gesamten relevanten Unterschied. Aktualisiere das passende Handbuch und bei verändertem Funktionsstand [Projektstand](docs/projektstand.md). Trenne umgesetzt, geprüft, veröffentlicht und noch offen. Nenne Ergebnis, Testumfang, Einschränkungen und bei Veröffentlichung den Commit samt geprüftem Auslieferungsstatus.

`main` kann GitHub Pages auslösen. Änderungen nur im beauftragten Umfang veröffentlichen. Bei entsprechender Freigabe nach erfolgreichen Prüfungen selbst abschliessen. Keine erzwungenen Pushes. Eine Veröffentlichung der Seiten spielt keine SQL-Migration ein und aktualisiert keine Edge Function.
