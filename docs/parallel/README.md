# Parallel am CRM arbeiten

Ein Auftrag hat einen eigenen Zweig, eine eigene Arbeitskopie und eine technische Kennung. Mehrere Aufträge können gleichzeitig entstehen. Die Freigabe erfolgt einzeln und immer gegen den aktuellen Stand. Jede Abnahme gehört nur zu den geprüften Commit-IDs.

**Geltungsbereich** · Die drei Workflows im Verzeichnis `.github/workflows/` prüfen Aufträge, Freigaben und die tatsächliche Auslieferung. Keiner hat Schreibrechte. GitHub-Regeln müssen zusätzlich serverseitig eingerichtet sein, um direkte Updates ausserhalb des Ablaufs zu blockieren. Ein Eintrag im Register oder ein erfolgreicher Test erteilt keine Veröffentlichungserlaubnis.

## 1. Vor Beginn

Im richtigen Repository zuerst Arbeitsstand, letzte Änderung und Ziel prüfen. Die folgenden Befehle setzen Python 3.12, Git mit `merge-tree --write-tree` und einen vollständigen Klon mit `origin` voraus. Für den Datenabgleich sind aktuelle Remote-Referenzen nötig.

```sh
git status --short --branch
git log -1 --oneline
git remote get-url origin
git fetch --prune origin
python3 tools/parallel.py list
```

`list` zeigt offene `work/<kennung>`-Zweige, Reihenfolge, gemeinsam bearbeitete Dateien und Konflikte im Git-Vergleich. Für die Übernahme laufender Aufträge ältere Zweige jeweils mit `--include test/beispiel` ergänzen. Lokal ungeteilte Änderungen und Inhalte anderer Chats sind nicht sichtbar. Bei unbekanntem Stand zuerst die Beteiligten abgleichen.

## 2. Eigene Arbeitskopie und zentrales Register

```sh
python3 tools/parallel.py start termin-dauer ../crm-termin-dauer --area kalender-dauer --path index.html --path tests/dauer.test.cjs
```

Das Beispiel legt lokal den neuen Zweig `work/termin-dauer` auf dem zuletzt abgerufenen `origin/main` an. Ein befüllter Zielordner wird nie verwendet. Im neuen Worktree liegt der Eintrag `.github/parallel/termin-dauer.json`. Die Einträge auf den geteilten Arbeitszweigen bilden zusammen das Register. Dadurch gibt es keine zentrale Datei, die mehrere Chats gleichzeitig überschreiben könnten.

| Feld | Inhalt |
| --- | --- |
| `areas` | Technische Bereiche, etwa `kalender-dauer`, `kunden-suche` oder `rpc-termin`. Geteilte Funktionen oder RPCs in allen betroffenen Aufträgen gleich benennen. |
| `paths` | Exakte Dateiliste ohne Platzhalter und ohne den Registereintrag selbst. Bei Erweiterungen den Umfang abgleichen. |
| `after` | Kennungen, die zuerst in `main` ankommen müssen. Über `--after termin-dauer` beim Start angeben. |

- Nur im dafür freigegebenen öffentlichen Entwicklungsablauf den Registereintrag als ersten Commit auf dem eigenen Zweig teilen. Bei privater Vorbereitung bleibt alles lokal. Keine Kundendaten, internen Notizen, Zugangswerte oder Chat-Inhalte in die Kennungen oder das Repository übernehmen.
- Der erste reine Planungscommit kann die Koordinationsprüfung bestehen. Er kann nicht ausgeliefert werden. Ohne geteilte Referenz ist der Auftrag für andere Arbeitskopien unsichtbar. Gleichzeitig angelegte Reservierungen können sich überschneiden. Vor dem Edit erneut abgleichen.
- Gleiche Bereiche oder echte Git-Konflikte stoppen die Freigabe. Ist die Reihenfolge geklärt, vermerkt nur der spätere Auftrag den früheren in `after`. Danach bleibt der erste frei. Der spätere muss sich nach der ersten Veröffentlichung neu integrieren und testen lassen. Keine gegenseitigen Abhängigkeiten anlegen.
- Eine gemeinsam geänderte Datei ist noch kein Git-Konflikt. In `index.html` zusätzlich die aufrufenden Funktionen, Ereignisse, Zustände und CSS prüfen. Ein automatisch zusammenführbarer Text kann fachlich falsch sein. Die Designregeln in `AGENTS.md` und `CLAUDE.md` gelten auch hier.
- Ein unvollständig registrierter Parallelzweig wird gemeldet. Datei- und SQL-Kollisionen werden weiter berücksichtigt. Bereiche ohne korrekten Eintrag lassen sich nicht zuverlässig erkennen. Vor Freigabe klären. Vollständig in `main` enthaltene Zweige scheiden aus der offenen Liste aus. Bei Abbruch den unbenutzten Zweig nach Rücksprache archivieren und aus dem aktiven Namensraum nehmen.

## 3. Tests und Datenbank

Nach den einzelnen Änderungen die Syntax prüfen. Im fertigen Arbeitszweig einen sauberen Stand herstellen, den aktuellen `main` ohne Überschreiben fremder Arbeit integrieren und die Registerdatei mit dem Unterschied abgleichen. Den geteilten Zweig neu abrufen. `check` erwartet die exakte aktuelle Spitze dieses Zweigs und betrachtet nur Commits.

```sh
git fetch --prune origin
python3 tools/parallel.py check termin-dauer
git diff --check origin/main HEAD
python3 -m unittest discover -s tests -p 'test_parallel*.py'
python3 tools/check.py full
```

Die [Testanleitung](../betrieb.md) beschreibt die isolierte Einrichtung. Nur synthetische Daten verwenden. Die Workflow-Vorlage prüft zusätzlich ausgewählte WebKit-Fälle. Für neue Funktionen den spezifischen Browserfall ergänzen. Bei Eingriffen in die Betriebsart den leeren Erststart separat testen. Eine Bildschirmgrösse ersetzt kein echtes Gerät. Die CI erteilt keine Freigabe für echte Kundenkontakte, Buchungen, Bestellungen oder Änderungen an Daten.

**Migrationen** · Neue Dateien in `supabase/migrations` aus dem vorgesehenen Supabase-Ablauf übernehmen. Die Prüfung kontrolliert Dateityp, Zeitstempel, Namen, unveränderte Historie und neue Versionen in anderen Arbeitszweigen. Ein Versionskonflikt erfordert eine neue, zeitlich passende Migration. Bereits ausgerollte Migrationen bleiben unverändert.

Zum separaten Journalvergleich ausschliesslich die Versions- und Namensliste aus der richtigen Umgebung als private JSON-Datei ausserhalb des Repositories verwenden. Zulässig sind eine Liste oder ein Objekt mit `migrations` als Liste. Jede Zeile hat `version` und `name` als Text.

```sh
python3 tools/parallel_db.py --commit "$(git rev-parse origin/main)" --journal ../journal.json
```

Vor der Migration mit der Basis vergleichen, nach der autorisierten Änderung mit dem Kandidaten. Gleiche Namen und Versionen belegen keine Übereinstimmung der SQL-Inhalte. Neue und vorhandene Daten in einer isolierten Umgebung prüfen, einschliesslich Rollen, Garagentrennung, Wiederholung, Abgleich zwischen zwei Geräten und Rückweg. PGlite simuliert Teile von Supabase. Eine lokale CRM-Seite oder der CRM-Testmodus kann weiterhin echte Dienste erreichen.

Bei Änderungen unter `supabase/` verlangt die Veröffentlichung zusätzlich die GitHub-Repositoryvariable `AH_BACKEND_VERIFIED_SHA`. Erst nach gesonderter Abnahme der betroffenen Migrationen, Funktionen, Rechte oder Vorlagen auf die volle Kandidaten-ID setzen. Danach wieder entfernen. Die Tools rufen keine SQL-Befehle auf, führen keine Migration aus und laden keine Edge Function hoch.

## 4. Einzeln freigeben

1. Prüfe, ob eine Veröffentlichung beauftragt ist. Nimm nur den dafür vorgesehenen Auftrag auf. Für eine reine Vorbereitung bleiben die Änderungen lokal. Alte Aufträge vor der Übernahme einzeln abgleichen. Bei Änderungen an der Steuerung selbst einen separaten Infrastrukturzweig `test/parallelbetrieb-<kennung>` mit genau den zugelassenen Dateien und eigener Abnahme verwenden.
2. Auf `work/<kennung>` müssen die beiden Jobs `AH-Koordination` und `AH-Kandidat` am selben Commit erfolgreich sein. Ein übersprungener Auftragstest reicht nicht. Nach erfolgreicher Prüfung den Freigabezweig `release/<kennung>` auf exakt diese Commit-ID stellen. Keinen zusätzlichen Merge-Commit erzeugen. Freigabezweige nach einer Korrektur nur vorwärts aktualisieren.
3. `AH-Freigabe` liest die Steuerung aus dem aktuellen Hauptzweig. Sie kontrolliert den Arbeitszweig, das Register, den Umfang, die Abhängigkeiten, den Migrationsstatus, die Prüfung am Kandidaten und die zuletzt ausgelieferte Fassung. Freigaben und Auslieferungsprüfungen teilen die Warteschlange `autohelfer-pages-production`. Gleichzeitige Anforderungen auf alter Basis bleiben ungültig, sobald sich `main` verschiebt.
4. Unmittelbar vor dem Schreibvorgang die Registerzweige und den Auftrag nochmals abgleichen. Verwende nur den bestehenden autorisierten GitHub-Zugang. Prüfe die zuletzt erfolgreiche Freigabe gegen den erwarteten Ausgangsstand und Kandidaten. Aktualisiere `main` mit `expected_sha` auf die vollständige geprüfte Basis und `force=false` auf den exakten Kandidaten. Bei jeder Abweichung abbrechen, zusammenführen und erneut vollständig prüfen. Nie eine fremde Änderung überschreiben. Den Auftragszweig bis zur Bestätigung ruhen lassen.
5. Der Push auf `main` startet die bestehende Pages-Auslieferung und `AH-Auslieferung`. Vor dem nächsten Update den Erfolg und die geladene Fassung bestätigen. Bei verzögerter Veröffentlichung oder unklarem Status zuerst den tatsächlichen Stand prüfen. Nicht blind wiederholen.

### Serverseitige Absicherung

Die JSON-Dateien sind deaktivierte Regelvorlagen. Vor dem Erzwingen die tatsächlichen Namen und Herkunft der drei Checks im Repository prüfen und laufende ältere Freigabewege abschliessen oder abgestimmt migrieren. Eine Regel darf den erforderlichen Veröffentlichungszugang nicht aussperren. Für reine Infrastrukturänderungen, die den normalen Auftragsweg nicht nutzen, einen gesondert geprüften, autorisierten Wartungsweg vorsehen.

Mit `python3 tools/parallel_rules.py --actor-type Integration --actor-id ID --out ../crm-regeln` lassen sich zwei deaktivierte Regeln erzeugen. Für ein separates Konto `User` wählen. Nur die geprüfte numerische App- oder Benutzer-ID verwenden. Die Zugriffsregel begrenzt direkte Updates auf diesen Akteur. Die zweite Regel erzwingt die Prüfungen auch für ihn und schützt vor Löschen und erzwungenen Änderungen. Die leere Zugriffsrohdatenvorlage niemals direkt aktivieren. Bestehende Regeln erhalten. Den Zugang für Wiederherstellung und Regeländerungen vorher klären.

Die Datei `parallel-release.yml.in` ist eine inaktive Alternative für ein separat administriertes Freigabekonto. Sie wird nicht im laufenden Ablauf installiert. Der normale Weg benötigt kein zusätzlich hinterlegtes Schreib-Token. Die bestehende Freigabeprüfung und die serverseitigen Anforderungen dürfen auch bei einer späteren Umstellung nicht umgangen werden.

## 5. Kontrolle und Rückweg

Nach dem Push prüft das Werkzeug den passenden dynamischen Pages-Lauf, `main`, die ausgelieferte `index.html` und neu hinzugekommene oder geänderte Stamm-HTML-Seiten sowie JS-, MJS- und CSS-Dateien in `lib/`. Andere Dateien, entfernte Dateien, Weiterleitungen, eigene Domains, Geräte-Caches und das Backend brauchen bei Bedarf eine getrennte Kontrolle. Bei geändertem Hosting die fest hinterlegte Zieladresse vor der Aktivierung prüfen.

**Bei Störung** · Bei einem unklaren Push oder fehlender Bestätigung zuerst den tatsächlichen Stand lesen. Keine blinde Wiederholung. Neue Freigaben zurückstellen und laufende sowie wartende Jobs einzeln kontrollieren. Ein bereits erfolgter Push bleibt wirksam. Gezielten Gegencommit auf der aktuellen Basis vorbereiten, erneut testen und separat freigeben. Keine erzwungenen Updates. Für Datenbank, Partnerdienste und versandte Nachrichten gilt der [eigene Rückweg](../betrieb.md#störung-und-rückweg).

## Technische Referenzen

- [GitHub – parallele und wartende Arbeitsabläufe](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
- [GitHub – Pages und Auslöser](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
- [GitHub – Repository-Regeln](https://docs.github.com/en/rest/repos/rules#create-a-repository-ruleset)
- [GitHub – geschützte Umgebungen](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- [Supabase – Migrationen](https://supabase.com/docs/guides/deployment/database-migrations)
