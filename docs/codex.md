# Mit Autohelfer in Codex starten

**Projekt** · [autohelfer/autohelfer](https://github.com/autohelfer/autohelfer) auf GitHub. Die Anwendung startet in `index.html`. Inserate-Studio und Kassenbuch sind eigenständige Projekte.

## Der erste Auftrag

Öffne in Codex das Repository oder den Ordner, in dem [AGENTS.md](../AGENTS.md) und [package.json](../package.json) liegen. Wähle für einen neuen Arbeitsstand den aktuellen `main` als Ausgangspunkt. Bei einem vorhandenen lokalen Projekt zuerst offene Änderungen und den Branch prüfen lassen. Für eine unabhängige Aufgabe eignet sich ein eigener Worktree, also eine getrennte Arbeitskopie.

Kopiere diesen kurzen Auftrag in einen neuen Codex-Chat.

> Lies die Arbeitsregeln und den Projektstand von Autohelfer CRM. Prüfe das Repository, den Branch und offene Änderungen. Richte die lokale Testumgebung gemäss docs/betrieb.md ein, falls nötig. Führe die Kurzprüfung und den Browserfall für die Reifenplanung aus (`python3 tools/check.py quick` und `python3 tools/check.py smoke`, unter Windows mit dem Python der Testumgebung). Vergleiche den aktuellen Schnelltermin mit den Abnahmekriterien im Projektstand. Sag mir in einfachen Worten, was funktioniert und was noch fehlt. Ändere dabei keine Projektdateien, Geschäftsdaten oder Live-Einstellungen und veröffentliche nichts.

Ein guter erster Bericht nennt den verwendeten Commit, die gelesenen Regeln, die Ergebnisse und eine konkrete Abweichung oder deren Fehlen. Für diese Aufgabe sind weder ein Supabase-Login noch ein Händlerzugang erforderlich.

## So geht es mit einer Änderung weiter

Ein Auftrag braucht eine Situation aus dem Betrieb, das gewünschte Ergebnis und den Umfang der Veröffentlichung. Dies ist ein Beispiel für einen Entwurfsauftrag.

> Beim Anruf weiss ich meistens sofort, ob es ein Rad- oder Reifenwechsel ist. Zeige mir am Beispiel eines Fahrzeugs mit zwei eingelagerten Sätzen, wie ich die Saison eindeutig auswähle. Baue eine Vorschau mit Beispieldaten. Die Terminbuchung und die Preise bleiben unverändert. Zeige mir iPhone und Büro-PC nebeneinander. Noch nicht veröffentlichen.

Für eine Umsetzung den gewünschten Entwurf als Grundlage nennen. Bei einer bestehenden Freigabe ihre Bedingungen im Auftrag beibehalten. Einen früheren Chat als separate Informationsquelle behandeln. Entscheidungen, die später weiterhin gelten, gehören in die passenden Handbücher. Ein privates Original, ein Kundenfoto oder ein Zugang bleibt ausserhalb des öffentlichen Projekts.

## Projekt lokal öffnen oder in der Cloud arbeiten

| Ausgangslage | Vorgehen | Prüfnachweis |
| --- | --- | --- |
| Bereits lokal vorhanden | In der Desktop-App Codex wählen und den bestehenden Git-Ordner öffnen. Bei Abweichungen zuerst den Unterschied zu GitHub prüfen. | Eigenen Branch und letzten Commit benennen können |
| Neue Arbeitskopie | Das Repository unten klonen und als Projekt öffnen. Für die lokale Arbeit ist ein GitHub-Schreibrecht erst beim Hochladen nötig. | `AGENTS.md` und `tests/support/workshop-db.mjs` liegen im selben Projekt |
| Cloud | Im Projekt das GitHub-Repository und den Ausgangsbranch wählen. Installation und Tests in der zugewiesenen Umgebung ausführen. | Quelle, Commit und Testausgabe stammen aus dieser Arbeitskopie |
| iPhone | In der ChatGPT-App einen verfügbaren Codex-Cloud-Auftrag öffnen oder über den verbundenen Rechner dessen Codex-Auftrag fortsetzen. | Bestehenden Auftrag und zugehörigen Arbeitsstand kontrollieren, bevor ein zweiter Auftrag startet |

```sh
git clone https://github.com/autohelfer/autohelfer.git
cd autohelfer
git status --short --branch
git log -1 --oneline
```

Prüfe bei einem bestehenden Checkout mit `git fetch origin` und `git log --oneline --left-right HEAD...origin/main`, ob beide Seiten neue Änderungen enthalten. Ein sauberer lokaler `main` ohne eigene Commits lässt sich bei Bedarf mit `git merge --ff-only origin/main` aktualisieren. Eigene Arbeit zuerst sichern. Keine erzwungene Aktualisierung und kein Löschen lokaler Änderungen.

## Was übernimmt Codex?

Codex liest die [Projektregeln](../AGENTS.md) beim Start im Projekt. Prüfe nach einem Wechsel des Branches oder der Regeln in einem neuen Chat, ob Codex die aktuelle Fassung nennt. Die [Dokumentation](../README.md) funktioniert unabhängig von einem persönlichen Chatverlauf. Sie überträgt keine alten Nachrichten, Sitzungen oder Berechtigungen.

| Tätigkeit | Was dafür nötig ist |
| --- | --- |
| Verstehen, ändern und lokal testen | Arbeitskopie, Node.js, Python und die [Testumgebung](betrieb.md) |
| Änderungen nach GitHub übertragen | Angemeldetes Konto mit passender Berechtigung für das Ziel. Öffentlicher Lesezugriff allein genügt nicht. |
| DB-Funktion, Pilotmail oder AUTEON ändern | Getrennter Auftrag und Zugriff auf die betroffene Zielumgebung, sofern eine Veröffentlichung dazugehört |
| Ergebnis nach Veröffentlichung belegen | Commit auf dem Zielbranch, zugehöriger Pages-Lauf, fachliche Gegenprobe und gegebenenfalls separater Backend-Nachweis |

Eine Codex-Verbindung stellt keine CRM-Betriebsart um. Der Testbetrieb bleibt ebenso erhalten wie der Echtbetrieb. Es ist keine Datenmigration für den Wechsel des Entwicklungswerkzeugs nötig.

## Parallele Prüfung ohne Überschreiben

1. Eine Person oder ein Codex-Auftrag integriert die Änderungen. Schreibe fest, wer welchen Bereich bearbeitet. Bei Änderungen in `index.html` getrennte Arbeitskopien verwenden oder die Prüfung auf Lesen beschränken.
2. Eine Gegenprüfung verfolgt den fachlichen Ablauf, beispielsweise Telefon → Termin → Werkstatt → Rechnung. Eine zweite prüft Rollen, Garagenwechsel und parallele Geräte. Eine dritte kontrolliert Bedienung und Darstellung auf den vorgesehenen Bildschirmgrössen.
3. Jede Feststellung braucht Auslöser, erwartetes Verhalten, Beobachtung und einen Test. Private Daten aus Belegen und Bildern entfernen. Doppelte Befunde zusammenführen.
4. Erst am gemeinsamen Ergebnis die [Gesamtprüfung](betrieb.md) durchführen. Prüfungen einzelner Arbeitskopien decken deren Zusammenspiel noch nicht ab.

## Wenn ein Auftrag unterbrochen wird

Den tatsächlichen Arbeitsstand mit Branch, Commit, geänderten Dateien, letzter erfolgreicher Prüfung, offenem Fehler und nächstem Schritt festhalten. Im nächsten Auftrag diesen Stand gegen Git prüfen. Bei unklarem Auslieferungsstand zuerst Pages und gegebenenfalls das Zielsystem kontrollieren. Keinen Import, keine Bestellung und keinen Datenbankbefehl wegen eines abgebrochenen Chats wiederholen.

Weitere Hinweise von OpenAI zu [Projektregeln](https://learn.chatgpt.com/docs/agent-configuration/agents-md), [getrennten Arbeitskopien](https://learn.chatgpt.com/docs/environments/git-worktrees) und [Codex auf Mobilgeräten](https://learn.chatgpt.com/docs/mobile).
