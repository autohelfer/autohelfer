# Autohelfer CRM

Autohelfer unterstützt Schweizer Garagen vom ersten Kundenkontakt bis zur bezahlten Rechnung. Kundendienst und Werkstatt arbeiten am selben Auftrag. Eine Garage kann zusätzlich Verkauf, Team, Ersatzwagen und Reifenlager organisieren.

**[Mit Codex beginnen](docs/codex.md)** · [Werkstatthandbuch](docs/werkstatt.md) · [Projektstand und nächste Schritte](docs/projektstand.md)

## Wo finde ich was?

| Ich möchte … | Hier anfangen |
| --- | --- |
| einen Termin planen, einen Auftrag annehmen oder Räder wechseln | [Kundendienst und Werkstatt](docs/werkstatt.md) |
| Zielgruppen speichern und konkrete Kampagnennachrichten prüfen | [Kundenkampagnen](docs/crm-kampagnen.md) |
| eigene Fahrzeuge, interne Belege und Gratisleistungen verwalten | [Geschützte Fahrzeugakte](docs/crm-fahrzeugakte.md) |
| Material beschaffen, eine Freigabe einholen oder eine Zahlung abgleichen | [Teile, Offerten und Finanzen](docs/teile-und-finanzen.md) |
| eine Garage einrichten, Daten importieren oder das Dashboard anpassen | [Einrichtung, Verkauf und Intelligence](docs/produkt.md) |
| eine Änderung im richtigen Teil des Codes beginnen | [Architektur und Funktionsverzeichnis](docs/architektur.md) |
| verstehen, was auf welchem Gerät gespeichert wird | [Datenmodell und Synchronisation](docs/datenmodell.md) |
| eine Änderung prüfen, ausliefern oder zurücknehmen | [Tests und Betrieb](docs/betrieb.md) |
| einen der 47 geprüften Fälle wiederholen | [Prüfkatalog mit Testdateien](docs/regressionen.md) |
| einen neuen Codex-Auftrag starten | [Einstieg und erste Aufgabe](docs/codex.md) und [Projektregeln](AGENTS.md) |
| die CRM-Alltagsänderungen prüfen oder den Mitarbeitertest vorbereiten | [Abnahmebericht](docs/crm-abnahmebericht.md) und [Aufgabenblatt](docs/crm-praxistest.md) |

## Ein Auftrag im Überblick

1. Im Kalender einen Termin mit Dauer und Ressourcen planen. Gastdaten dürfen zunächst offen bleiben.
2. Bei der Annahme Kunde und Fahrzeug zuordnen, Ankunft bestätigen und den Auftrag prüfen.
3. Bei Zusatzarbeiten die Entscheidung des Kunden einholen. Bestellungen separat beim Lieferanten bestätigen.
4. Die Werkstatt dokumentiert Zeit, Befunde, tatsächlichen Teileeinbau und gegebenenfalls Radsatzbewegungen. Der Kundendienst nimmt die Arbeit ab.
5. Die Rechnung anhand der erbrachten Leistungen prüfen und den Zahlungseingang abgleichen. Bei einer Rückfrage die gespeicherte Belegversion verwenden.

Termin, Freigabe, Material, Arbeitszeit und Zahlung haben jeweils eigene Zustände. Beispielsweise sagt «Material bereit» noch nichts über den Abschluss der Reparatur aus.

## Lokal prüfen

Im Stammverzeichnis mit Node.js, npm und Python 3 ausführen. Die erste Installation lädt die im Lockfile festgelegte Testabhängigkeit.

```sh
npm ci --ignore-scripts --no-audit --no-fund
python3 tools/check.py quick
```

Die Kurzprüfung umfasst JavaScript-Syntax, die Node-Tests und zusätzliche SQL-Fälle in einer lokalen Testdatenbank. Für die vollständige Prüfung einschliesslich Chromium siehe [Testumgebung](docs/betrieb.md). Die Tests benötigen keine produktiven Zugangsdaten.

## Was wird ausgeliefert?

Die Hauptanwendung liegt in [index.html](index.html). Für die statischen Seiten gibt es keinen Build-Schritt. [Datenbankmigrationen](supabase/migrations), die [AUTEON-Funktion](supabase/functions/auteon/README.md) und die [Bestätigungsmail](supabase/templates/confirmation.html) haben eigene Auslieferungswege.

**Achtung beim Testen** · Eine lokal geöffnete Kopie der Anwendung kann konfigurierte Dienste erreichen. Auch im CRM-Testbetrieb können Änderungen gespeichert werden. Für Entwicklungsarbeiten die isolierten Tests mit Beispieldaten nutzen. Keine echten Daten, Kundendokumente, Schlüssel, Exporte oder persönlichen Links in das öffentliche Repository übernehmen.

[KAMPFPLAN.md](KAMPFPLAN.md) beschreibt die Ausgangslage im Juli 2026. Für heutige Abläufe gelten der aktuelle Quellstand, die zugehörigen Tests und die oben verlinkten Handbücher.
