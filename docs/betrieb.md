# Testen und veröffentlichen

## Lokale Umgebung

Ausgangspunkt ist ein sauberer Git-Arbeitsstand mit [package-lock.json](../package-lock.json). Als Referenz für den dokumentierten Stand dienen Node.js 24, npm und Python 3.12. Die JavaScript-Tests benötigen PGlite. Für Browserprogramme kommen Playwright, Chromium und für die PDF-Auswertung PyMuPDF hinzu. Die Python-Versionen der Pakete stehen in [tools/requirements.txt](../tools/requirements.txt).

**Wichtig** · Die normale CRM-Seite hat konfigurierte externe Verbindungen. Eine lokale URL oder das Kopieren der HTML-Datei isoliert diese Verbindungen nicht. Für Tests die unten beschriebenen Programme nutzen. Die Installation der Werkzeuge benötigt Zugriff auf die Paketquellen oder einen vorbereiteten Cache. Die fachlichen Prüfungen benötigen weder echte Zugangsdaten noch eine produktive Datenbank.

### macOS oder Linux

Im Projektverzeichnis mit einer frischen Arbeitskopie ausführen. Eine vorhandene passende Umgebung kann weiterverwendet werden.

```sh
npm ci --ignore-scripts --no-audit --no-fund
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r tools/requirements.txt
python3 -m playwright install chromium
python3 tools/check.py smoke
```

### Windows mit PowerShell

Die Python-Umgebung lässt sich ohne Änderung der PowerShell-Ausführungsrichtlinie direkt aufrufen.

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r tools\requirements.txt
.\.venv\Scripts\python.exe -m playwright install chromium
.\.venv\Scripts\python.exe tools\check.py smoke
```

Für die folgenden Befehle unter Windows `python3` durch `.\.venv\Scripts\python.exe` ersetzen. Bei einer auf UTC eingestellten Umgebung die Tests mit den Zürcher Tagesgrenzen kontrollieren. Für Windows enthält die Paketliste zusätzlich `tzdata` für die Zeitzonen von `zoneinfo`.

## Welcher Befehl prüft was?

| Befehl im Projektverzeichnis | Umfang |
| --- | --- |
| `python3 tools/check.py syntax` | Extrahiert die eingebetteten JavaScript-Blöcke aller HTML-Dateien im Hauptverzeichnis und prüft sie sowie lokale JavaScript-Dateien unter `lib/` und die MJS-Dateien der Serverfunktionen mit `node --check`. Führt die Skripte nicht aus. |
| `python3 tools/check.py sql` | Erzeugt eine flüchtige PGlite-Datenbank und vergleicht Soll und Ist der [zusätzlichen Terminprüfungen](../tests/mitarbeiter-termin.sql). |
| `python3 tools/check.py smoke` | Syntax, zusätzliche SQL-Fälle und [Schnelltermin mit Reifenplanung](../tests/reifenplanung-browser.py) in einem Browser. Sinnvoll nach dem Einrichten. |
| `npm test` | Alle `tests/*.test.cjs` und `tests/*.test.mjs`. Enthält isolierte Logiktests und Tests mit den echten SQL-Funktionen in einer lokalen Datenbank. |
| `python3 tools/check.py quick` | Syntax, `npm test` und zusätzliche SQL-Fälle. Keine Browserprogramme. |
| `npm run test:browser` | Startet gemäss [package.json](../package.json) ausschliesslich `tests/workshop-browser.py` und setzt `python3` im Suchpfad voraus. |
| `python3 tools/check.py browser` | Alle `tests/*-browser.py` einzeln in sortierter Reihenfolge. |
| `python3 tools/check.py full` | Kurzprüfung und anschliessend sämtliche Browserprogramme. Bei einem Fehler stoppt der Lauf. |

Der Prüfumfang wächst mit den gefundenen Dateien. Das Prüfprogramm schlägt auch bei einer leeren Ergebnismenge der zusätzlichen SQL-Fälle fehl. Bei einem Abbruch zuerst die fehlerhafte Prüfung einzeln wiederholen, dann die betroffene Reihe am korrigierten Stand ausführen. Ein späterer Erfolg allein erklärt noch keinen sporadischen Fehler.

### Testaufbau und Grenzen

[workshop-db.mjs](../tests/support/workshop-db.mjs) erzeugt synthetische Profile, Garagen und Daten sowie die Basistabellen. Danach spielt es die SQL-Dateien in Namensreihenfolge ein. [workshop-server.mjs](../tests/support/workshop-server.mjs) stellt für viele Browserprogramme auf einem freien lokalen Port eine simulierte Verbindung mit Authentifizierung, RPC-Aufrufen und Änderungssignalen bereit. Der jeweilige Test steuert die Browserdaten, Rollen und simulierten Antworten. Der Server allein ist keine vollständige Vorschauumgebung.

- `CHROMIUM_PATH` kann auf eine vorhandene, lauffähige Chromium-Programmdatei zeigen. Bei einer Fehlermeldung zum Browserstart zuerst diese Datei mit `--version` prüfen. Ein vorhandenes Startskript kann auf eine fehlende Programmdatei zeigen.
- `TEST_ARTIFACT_DIR` bestimmt bei unterstützten Tests den Zielordner. Das Prüfprogramm legt für seine Browserläufe standardmässig Unterordner von `test-results/` an. Nur synthetische Beispiele verwenden. Bildschirmfotos lokal kontrollieren und keine Ergebnisse ungeprüft hochladen.
- `WEBKIT_PATH` wählt bei einzelnen Tests alternativ WebKit. Für einen reinen Chromium-Durchlauf die Variable freilassen. Browsergrössen und Touchsimulation ersetzen keine Prüfung am echten iPhone oder iPad.
- Die Python-Tests verwenden `assert`. Deshalb Optimierung abschalten und kein `-O` verwenden. Bei einem neuen Setup zuerst den Durchlauf `smoke` ausführen.
- Die Syntaxprüfung deckt keine externe Bibliothek, keine Typprüfung von Deno und keinen echten Partnerdienst ab. Bei Änderungen an der Serverfunktion zusätzlich die Deno-Umgebung und ein kontrolliertes Testziel prüfen. Tests mit simulierten E-Mails, Spracherkennung, Bankauszügen und Händlerantworten ergeben keinen Zustell-, Zahlungs- oder Bestellnachweis.

### Gezielte Gegenproben

Der [Prüfkatalog](regressionen.md) ordnet die 47 früheren Befunde den jeweiligen Tests zu. Für neue Änderungen helfen die folgenden Einstiegspunkte.

| Änderung | Geeignete Prüfungen | Erwartete Aussage |
| --- | --- | --- |
| Kalender, Reifen, Mechaniker | `tests/reifenplanung-browser.py`, `tests/reifenmaschine-browser.py`, `tests/schnelltermin-mechaniker.test.cjs` | Falsche Saison oder fehlender Bestand bleibt sichtbar. Eine manuelle Dauer wird nicht still überschrieben. |
| Annahme und Werkstatt | `tests/workshop-browser.py`, `tests/regression-workshop-browser.py`, `tests/auftrag-editor-browser.py` | Zwei Geräte, nur eine laufende Uhr, geschützte Eingaben und richtige Fahrzeugzuordnung |
| Teile und Rechnung | `tests/parts-release-browser.py`, `tests/parts-signed-browser.py`, `tests/invoice-parts.test.cjs`, `tests/invoices-browser.py` | Kein abgelehntes oder als nicht verbaut erfasstes Teil auf der Rechnung. |
| Mahnungen und Bank | `tests/review-finance.test.cjs`, `tests/camt-browser.py` | Teilzahlungen, Gebühren und wiederholter Abgleich bleiben konsistent. |
| Rollen und Betriebsart | `tests/operation-scope.test.mjs`, `tests/operation-browser.py`, `tests/teilezugriff-browser.py` | Keine Vermischung zwischen Rollen, Datensätzen oder Portalen. |
| Persönliche Ansicht und Sprache | `tests/dashboard-layout.test.mjs`, `tests/appearance-browser.py`, `tests/language-browser.py`, `tests/voice-browser.py` | Bedienung und Darstellung bleiben für die jeweilige Rolle verständlich. |
| CRM-Beispieltag und kompakte Formulare | `tests/garage-day-browser.py`, `tests/crm-forms-browser.py`, `tests/crm-alltag-browser.py` | Diktat, doppelfreier Abgleich, Teilfreigabe, tatsächlicher Einbau und Rechnungsentwurf; gleiche synthetische Formularbasis |
| Erinnerungen, Kampagnen und private Akten | `tests/contact-review-browser.py`, `tests/campaign-browser.py`, `tests/vehicle-history-browser.py` | Frische Fahrzeug-/Terminauswahl, explizite Freigabe, einmalige Einlösung und kein privater Inhalt im Kundendokument |
| Öffentliche Altlinks und verzögerte Zugriffe | `tests/public-internal-guard.test.mjs`, `tests/manual-time-scope.test.cjs`, `tests/archive-scope.test.cjs` | Interne oder anders zugeordnete Vorgänge bleiben gesperrt; alte Antworten schreiben oder zeigen nichts im fremden Kontext |

Beispiele für Einzelaufrufe und den zusätzlichen Start mit leerem Datenbestand unter macOS oder Linux folgen hier.

```sh
node --test tests/schnelltermin-reifen.test.cjs tests/reifenplanung.test.cjs
python3 tests/reifenplanung-browser.py
AH_TEST_EMPTY_SETUP=1 python3 tests/operation-browser.py
```

Der letzte Befehl ist eine zusätzliche Variante zum regulären Lauf. Bei Änderungen an der Betriebsart beide Varianten ausführen.

Die CRM-Vergleichsbilder und Manifeste bleiben lokal unter `test-results/`. Vorhandene Baselines werden auf identische synthetische Eingaben geprüft; ein frischer Checkout benötigt keine ignorierten Artefakte für die Fachtests. [Abnahmebericht](crm-abnahmebericht.md) und [Mitarbeiter-Aufgabenblatt](crm-praxistest.md) trennen Browserautomation, Grössensimulation und noch nicht durchgeführte echte Praxisversuche.

### Reifenplanung und Reifenverkauf prüfen

Für die Reifenetappe zusätzlich [Plan und Upgrade](../tests/tire-plan.test.mjs), [Zeitleser](../tests/crm-tire-times.test.cjs), [unbekannte Lagerbefunde](../tests/warehouse-findings.test.cjs), [Verkaufsgrundlage](../tests/tire-sale-proof.test.cjs) und [Bereitstellung mit Satzofferte](../tests/reifenservice.test.cjs) verwenden. Die lokale PGlite-Kette enthält [20261225221811_crm_tire_plan.sql](../supabase/migrations/20261225221811_crm_tire_plan.sql). Der Upgradetest erhält synthetische Bestandsdokumente, Preise und bestehende Kundenlinks ohne stilles Nachfüllen.

Der [durchgehende Reifenbrowser](../tests/tire-flow-browser.py) ergänzt die vorhandenen Browser für [Planung](../tests/reifenplanung-browser.py), [Lager](../tests/reifenlager-browser.py), [Montiermaschine](../tests/reifenmaschine-browser.py), [Erstkontrolle](../tests/mounted-inspection-browser.py), [Wechsel](../tests/reifenwechsel-browser.py), [Verkauf](../tests/reifenverkauf-browser.py), [Teilfreigabe](../tests/parts-release-browser.py) und [Schnellrechnung](../tests/schnellrechnung-browser.py). Gezielt zwei gleichartige Sätze, mitgebrachte Räder, manuelle Dauer, 20/40/50 Minuten, konkurrierende Halter-/Bestandsänderungen sowie Offerte und verneinten Ersatzbedarf prüfen. In den Tests Satzherkunft bewusst wählen und Bestandsdetails unter «Reifenoptionen» öffnen.

`AH_TEST_REPO_ROOT` kann bei Reifenalltag, Lager und Montiermaschine auf einen separaten integrierten Teststand zeigen. Die Testprogramme sperren echte Dienste und verwenden simulierte Kontakte und synthetische Preise. Bildschirmgrössen und Touchsimulation sind keine echten Geräteprüfungen. Tatsächliche Laufresultate und offene Prüfungen stehen im [Arbeitsstand](crm-alltag-arbeitsstand.md); daraus folgt keine Veröffentlichung oder produktive Migration.

## Veröffentlichung

[Parallele Aufträge und koordinierte Freigabe](parallel/README.md) beschreibt das Aufgabenregister, den Migrationsvergleich und die gesonderte Einrichtung der Schutzregeln. Nach Aktivierung ersetzt dieser Ablauf die direkte Aktualisierung von `main`. Die fachlichen Prüfungen und der Rückweg gelten weiter.

Der verifizierte [Ausgangsstand](projektstand.md) wurde über GitHub Pages veröffentlicht. Vor einer Änderung das Ziel anhand des aktuellen Projekts und seiner letzten Auslieferung prüfen. Ein erfolgreicher Pages-Lauf belegt ausschliesslich die Auslieferung der statischen Seite.

1. **Ausgangslage sichern.** Aktuellen Commit, Branch, Zielumgebung und freigegebenen Umfang festhalten. Bei Datenänderungen Sicherung, Wiederherstellbarkeit und Kompatibilität mit älteren Clients klären. Ein Geräteexport ist keine vollständige Datenbanksicherung.
2. **Isoliert prüfen.** Fachfall und Gegenfall testen. Nach Änderungen an der Oberfläche eine schmale und eine breite Darstellung kontrollieren. Bei Änderungen am Abgleich, an Rollen oder an Zahlungen mit zwei Sitzungen testen. Ergebnisse und Ausnahmen dokumentieren.
3. **Gemeinsamen Stand prüfen.** Den vollständigen Unterschied einschliesslich neuer Dateien sowie `git diff --check` und `git diff --cached --check` prüfen. Vor der App-Freigabe `python3 tools/check.py full` am zusammengeführten Stand laufen lassen. Bei rein redaktionellen Änderungen alle betroffenen Verweise und unveränderten Auslieferungsdateien kontrollieren.
4. **Im erteilten Umfang ausliefern.** Bei neuen Datenbankfunktionen zuerst einen kompatiblen Übergang planen. SQL, Edge Function und Auth-Vorlage sind eigene Schritte. Für die Seiten den freigegebenen Stand per Pull Request oder zulässigem Fast-forward nach `main` bringen. Hat sich der Zielbranch verschoben, den aktuellen Stand erneut vergleichen und die betroffenen Prüfungen wiederholen.
5. **Unabhängig bestätigen.** Unter [GitHub Actions](https://github.com/autohelfer/autohelfer/actions) den Pages-Lauf zur exakten Commit-ID suchen. Ergebnis und Ziel prüfen. Bei Anwendungsänderungen die ausgelieferte Ansicht ohne Schreibzugriffe gegen die erwartete Änderung prüfen. Datenbankstand und aktive Serverfunktion separat belegen, soweit betroffen.
6. **Berichten.** Commit, geänderte Funktionen, Testumfang, Auslieferungsstatus je Ziel, ungeprüfte Bereiche und Rückweg nennen. Ein Commit auf einem Arbeitsbranch ist noch keine veröffentlichte Version.

## Störung und Rückweg

| Beobachtung | Sichere erste Massnahme |
| --- | --- |
| Seite zeigt noch den alten Stand | Zielbranch und Pages-Lauf zur Commit-ID prüfen, dann in einer frischen Sitzung gegenprüfen. Keine Browserdaten einer aktiven Werkstatt löschen. |
| Änderungen fehlen auf einem zweiten Gerät | Konto, Garage, Betriebsart, lokalen Feldtyp, Verbindung und ausstehende Änderungen anhand des [Datenmodells](datenmodell.md) prüfen. Offene Eingaben sichern. |
| Antwort auf einen Schreibvorgang fehlt | Bestehenden Auftrag und Status der ursprünglichen Anfrage prüfen. Vor erneutem Anlegen eine Doppelbuchung ausschliessen. |
| Portalantwort unklar | Händlerauftrag und tatsächliche Bestätigung im vorgesehenen Portal prüfen. Keinen weiteren Bestellversuch zur Diagnose auslösen. |
| Fehler nach Veröffentlichung | Letzten funktionierenden Stand ermitteln und betroffenen Vorgang eingrenzen. Je nach Auswirkung gezielte Korrektur oder Gegencommit vorbereiten. |

Für die Rücknahme einer einzelnen Frontend-Änderung den betroffenen Commit und nachfolgende Abhängigkeiten prüfen. Auf einem sauberen Arbeitsbranch einen gezielten `git revert` vorbereiten, den Unterschied kontrollieren, testen und im freigegebenen Umfang veröffentlichen. Die Historie bleibt dabei erhalten. Ein Gegencommit in Git stellt keine Geschäftsdaten wieder her. Für Datenbankänderungen eine kompatible Korrekturmigration oder eine separat geprüfte Wiederherstellung planen. Bereits versandte Nachrichten, freigegebene Aufträge und externe Bestellungen fachlich abgleichen.

## Gemeinsame Erinnerungsprüfung

Lokale Migration, Zweckberechtigungen, Scheduler-Grenzen und die getrennten Nachweise für Freigabe, manuelle Übergabe und bestätigten Kontakt sind in [Kontaktprüfung](crm-kontaktpruefung.md) beschrieben. Neue Kontakt-RPCs immer auch über den Betriebsart-Dispatcher und mit zwei getrennten Benutzern prüfen. Keine produktiven Nachrichten für Tests verwenden.

### Zeitplan für den Kontaktvorschlag

Die zusätzliche [Migration für den Tageslauf](../supabase/migrations/20261226013550_crm_contact_scheduler.sql) ist separat vom Webstand einzuspielen. Sie benötigt die früheren CRM-Migrationen. Die Installation versucht, die vorhandene Servererweiterung `pg_cron` zu aktivieren und einen einzelnen privaten Job einzurichten. Ohne installierbare Erweiterung oder bei gesperrter Einrichtung verbleibt die Berechnung beim Öffnen der Anwendung. Die App erteilt keine Installationsrechte.

Prüfe nach dem Einspielen getrennt den Einrichtungsstatus, den aktiven Job und den tatsächlichen letzten erfolgreichen Lauf in der Kontaktprüfung. Die Anwendung muss dafür am Morgen geschlossen bleiben können. Bei einem Fehler die Datenbankprotokolle und die dort eingerichteten Rechte kontrollieren. Einen bereits registrierten Job nicht zusätzlich unter neuem Namen einrichten. Bei Rücknahme gezielt den eigenen Zeitplan deaktivieren und die Prüfung beim Öffnen kontrollieren. Den gemeinsamen Datenbestand, die Nachweise und andere Zeitpläne erhalten.

## Kampagnen lokal prüfen

Der synthetische Bestand hängt am aktuellen Zürcher Datenbanktag. Bei einem Datumswechsel die Vergleichsdaten im unveränderten Ausgangsstand mit `TEST_ARTIFACT_DIR` in einem neuen lokalen Verzeichnis erzeugen. Dasselbe Verzeichnis beim neuen Stand über `AH_CAMPAIGN_BASELINE` an die Browserprüfung übergeben. So bleibt der bytegenaue Vergleich der beiden Testbestände aktiv.

Die lokale Migration `20261225221825_crm_campaigns.sql` ergänzt serverseitige Zielgruppenregeln und ungeprüfte Vorschläge. [Kundenkampagnen](crm-kampagnen.md) beschreibt den Ablauf ohne Versandfreigabe. Für die Fachprüfung `node --test tests/campaigns.test.mjs` verwenden; gezielte UI-Gegenproben stehen in `tests/campaign-ui.test.cjs` und `tests/marketing-review.test.cjs`. Der Browser `tests/campaign-browser.py` nutzt dieselbe synthetische Datums- und Fahrzeugbasis wie die Ausgangsansicht. Regeln nach Fahrzeug, unbekannte Werte, Abmeldung und Terminbuchung nach Auswahl, Versionskonflikte und verspätete Antworten prüfen. Bestehende Verkaufs-/Wiederkontakt-/Autohelfer-Browser weiterhin über den bewussten «Mehr»-Einstieg ausführen. Der aktuelle Arbeitsstand trennt bestandene Prüfungen von noch laufender gemeinsamer Abnahme; kein echter Versand und keine produktive Migration.
