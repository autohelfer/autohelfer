# Gegenprüfung der CRM-Daten- und Freigabewege

**Prüfbericht, keine Abnahme oder Veröffentlichungsfreigabe.** Geprüft wurde der Integrationsstand `b3ee234` in einem getrennten Worktree, anschliessend die Sicherheitskorrektur `f689cf7`. Der vollständige Root-Prüflauf steht bei diesem Bericht noch aus. Es wurden ausschliesslich lokale synthetische Daten und flüchtige PGlite-Datenbanken verwendet.

## Gefundene und behobene kritische Befunde

Zwei Fehler waren über die bestehenden anonymen Kunden-RPCs reproduzierbar:

1. `ah_approvals.allowed()` berücksichtigte nur `auftragstyp`, nicht `typ`. Ein Auftrag mit `typ:'intern'` und noch vorhandenen Kunden-/Fahrzeug-IDs konnte eine Reparaturfreigabe erhalten. Die anonyme Kundenansicht lieferte die interne Arbeitsposition mit Preis. Bei einem zuvor erstellten Terminlink genügte die Änderung allein von `typ`, um anschliessend den internen Auftrag weiterhin öffentlich umzubuchen: Die bestehende 14-teilige Planbasis enthält dieses zweite Kennzeichen nicht.
2. Nach einem Halterwechsel blieb der historische Auftragskunde im Auftrag erhalten. Ohne konkreten Reifenplan prüften Reparaturfreigabe und Kundenbuchung den aktuellen Fahrzeughalter nicht erneut. Der frühere Kunde konnte deshalb weiterhin zustimmen oder einen Termin für das inzwischen anders zugeordnete Fahrzeug buchen.

Die zusätzliche lokale Migration [crm_public_internal_guard](../supabase/migrations/20261225170000_crm_public_internal_guard.sql) sperrt beide internen Kennzeichen und prüft vor Linkerstellung sowie öffentlichem Lesen und Schreiben die aktuelle eindeutige Kunden-, Fahrzeug- und Halterbindung. Gastdaten, doppelte IDs, VIN-Konflikte und ein unklarer Halterverlauf bleiben gesperrt. Festgestellte interne oder Halter-/Identitätsänderungen widerrufen ausstehende Links; A→B→A oder ein vorübergehend interner Auftrag beleben sie nicht wieder.

Die Korrektur verändert weder normale 14-teilige Planbasen noch aktuell gültige bestehende Kundenlinks. Private Angebote, Entscheidungen, Buchungshistorie und übrige Dokumente bleiben erhalten. Beim Upgrade werden bereits inkonsistente ausstehende Links zurückgehalten. Die Migration wurde nicht produktiv ausgeführt.

## Tatsächlich ausgeführte Prüfungen

| Prüfung | Ergebnis |
| --- | --- |
| Kontaktprüfung, Reifenplan, Fahrzeughistorie, Kampagnen, Rechnungen und Betriebsarten: sechs gezielte Testprogramme | Bestanden |
| Neue öffentliche Link-Gegenproben: beide internen Kennzeichen, Erstellung, bestehende Links, anonyme Lese-/Schreibaufrufe, Halterwechsel/A→B→A, Gast, Dubletten und Upgrade | 13 Fälle einschliesslich Unterfällen bestanden |
| Bestehende Reparaturfreigabe- und Kundenbuchungstests nach der Korrektur | Bestanden |
| `python3 tools/check.py quick` nach der Korrektur | 100 Testprogramme und 10/10 SQL-Zusatzfälle bestanden |
| `python3 tools/check.py syntax` und `git diff --check` | Bestanden |

Die gezielten Befehle waren:

```sh
node --test --test-concurrency=1 tests/contact-review.test.mjs tests/tire-plan.test.mjs tests/vehicle-history.test.mjs tests/campaigns.test.mjs tests/invoices.test.mjs tests/operation-scope.test.mjs
node --test --test-concurrency=1 tests/public-internal-guard.test.mjs tests/approvals.test.mjs tests/booking.test.mjs
python3 tools/check.py quick
```

## Geprüfte Sicherheitsgrenzen

- **Kontakte:** Entwurf, Admin-Freigabe, einmaliger Übergabeanspruch und bestätigter Kontakt bleiben getrennt. STOP, geänderte Adresse, Kalender, Halter, konkreter Satz und gesamte Kampagnen-Fahrzeugmenge werden serverseitig erneut geprüft. Verlorene Antworten und wiederholte Claims liefern keine zweite Übergabe. Historische Empfänger bleiben nach späteren Änderungen erhalten.
- **Reifen und Planung:** Neue oder geänderte Pläne prüfen Schema und aktuelle Satzzuordnung. Eine Buchung bewegt kein Lager. Negative oder ungeklärte Befunde ergeben keinen positiven Verkaufsnachweis. Entscheidung, Offerte und umgewandelter Auftrag bleiben vor einer Ansprache bindend. Alte Links ohne Reifenplan behalten ihre bisherige Planbasis.
- **Kosten und Gratisleistungen:** Interne Aufträge bleiben auch über das zweite Typkennzeichen von neuen Kundenrechnungen ausgeschlossen. Vollständige Gratisleistungen erzeugen einen privaten Null-Leistungsnachweis; gemischte Rechnungen lösen die geprüfte Zusage atomar ein. Storno stellt die Restmenge nachvollziehbar zurück. Eigene Revisionen, Anfragebelege und eindeutige aktive Belege verhindern wiederholte Kosten oder Einlösungen desselben Vorgangs. Unbekannte Kosten bleiben ausdrücklich unvollständig.
- **Rechte, Archiv und Betriebsart:** Die privaten Tabellen und frei parametrierbaren Helfer sind nicht direkt für `anon` oder `authenticated` freigegeben. Die vorgesehenen Einstiege prüfen Rolle und effektive Garage. Die Archiv-Wrapper erhalten frühere Inhalte und geben private Akten nur im bestehenden Admin-Kontext zurück. Kundenansichten erhalten keine privaten Akten, Einkaufspreise oder Notizen. Test- und Echtbetrieb verwenden getrennte Daten und explizite Dispatcher-Aufrufe.
- **Bestehende Übergaben:** Die AUTEON-Kontextprüfungen wurden hinsichtlich beider internen Kennzeichen gelesen. Es wurde keine AUTEON-Verbindung aufgerufen und keine Bestellung ausgelöst.

Aus diesen gezielten Prüfungen ergibt sich nach der Korrektur kein weiterer belegter kritischer Befund. Das ist keine Aussage über ungeprüfte Konstellationen und keine Gesamtfreigabe.

## Grenzen und noch offene Abnahme

PGlite und lokale Browserkontexte ersetzen weder eine echte Supabase-Installation noch gleichzeitig laufende PostgreSQL-Verbindungen unter Last. CAS, wiederholbare Anfragen und wechselnde Clients wurden geprüft; die gemeinsame Garagensperre wurde zusätzlich im Code nachvollzogen. Echte verteilte Last-, Netzwerk- und Geräteversuche sind damit nicht nachgewiesen.

Die frühere Marketing-Browsergegenprobe lief gegen `4c82d19`: sieben Fallgruppen, eine simulierte App-Übergabe, keine externe Aktion und keine Versandbestätigung. Die öffentliche Kundenseite wurde in dieser Schlussprüfung nicht nochmals im Browser bedient; die anonymen Datenbankaufrufe wurden lokal geprüft. Der Root-Gesamtlauf muss die integrierten Oberflächen und Kundenseiten noch abdecken. Echte Mitarbeiterversuche, echte Geräte, Dialekt, Versandwege und ein produktiv eingerichteter Tages-Scheduler bleiben gesonderte Prüfungen. Keine gemessenen Mitarbeiterzeiten werden behauptet.

Die Gegenprüfung lief getrennt vom Integrationszweig. Die vier fachlichen SQL-Migrationen wurden jedoch zuvor von diesem Agent mitverfasst; für diese Anteile liegt keine vollständige personelle Vieraugen-Unabhängigkeit vor. Frühere getrennte Root-, UI- und Browserbefunde sind im [Arbeitsstand](crm-alltag-arbeitsstand.md) dokumentiert. Auch die hier ergänzte Korrektur benötigt die abschliessende integrierte Prüfung.

Kein Push, Merge auf `main`, Deployment, produktiver Datenbankzugriff oder echter Versand wurde vorgenommen.

## Zweite SQL- und Anschlussprüfung · unabhängig von den SQL-Autoren

Diese ergänzende Prüfung bezieht sich auf **`9c4a48a`**. Der prüfende zweite Agent hat keine der fünf neuen SQL-Migrationen mitverfasst. Er hat jedoch an Kontakt-Einstiegen, Reifenplanung, Fahrzeugakten- und Kampagnenoberflächen mitgearbeitet; für diese eigenen Oberflächenanteile wird keine personell unabhängige Gesamtprüfung behauptet. Die gemeinsamen Module `contact-review-ui.js`, `vehicle-billing-ui.js`, der Archivanschluss und die SQL-Sicherheitskorrektur stammen von anderen Autoren.

Gelesen wurden die daten- und rechteführenden Wege aller fünf Migrationen vom 25. Dezember: Kontaktverwaltung, Reifenplan, private Fahrzeugakte, Kampagnen und öffentliche Links. Im Mittelpunkt standen die tatsächlich aufgerufenen Manager, Rollenprüfung vor Anfrage-Replays, Garagensperren, CAS, private Tabellen-/Funktionsrechte, Freigabegrundlagen, einmaliger Übergabeanspruch, interne Belege, Gratis-Einlösung und die Archiv-Wrapper. Die gezielten Ersetzungen bestehender Funktionen wurden gegen ihre bestehenden Aufrufwege und Kunden-RPCs gelesen. Das ist eine gezielte Sicherheitsprüfung, kein formaler Nachweis aller SQL-Zweige.

Zusätzlich wurden mit einem eigenen lokalen Prüfskript und einer flüchtigen PGlite-Datenbank **acht Prüfgruppen tatsächlich bestanden**:

1. Vor der letzten Migration erstellte Reparaturfreigabe und Terminlink bleiben danach anonym lesbar; dieselbe gespeicherte 14-teilige Planbasis bleibt unverändert.
2. Die aktive Funktionsliste der privaten Kontakt-/Fahrzeugschemas gibt `authenticated` nur die vorgesehenen Manager frei. Private Auswerte-, Änderungs- und Hilfsfunktionen bleiben gesperrt.
3. Sämtliche Tabellen dieser beiden privaten Schemas haben RLS und keine direkten Lese-/Schreibrechte für `anon` oder `authenticated`.
4. Der Mechaniker erhält weder Kontaktverwaltung noch Zielgruppen, die volle Fahrzeugakte oder das Garagenarchiv.
5. Ein Kontakt braucht getrennt Entwurf, Freigabe und Claim. Derselbe Claim-Replay sowie eine zweite Claim-Anfrage mit neuer Anfrage-ID liefern keine weitere externe Übergabe.
6. Nach einer Nummernänderung protokolliert eine bewusste manuelle Bestätigung genau einmal den ursprünglich freigegebenen Empfänger.
7. Ein nachträglich gesetztes `typ:'intern'` sperrt bestehende anonyme Lese-/Schreibwege; der Rückwechsel zu `typ:'kunde'` belebt die Links nicht wieder.
8. Der neue Halter-Helfer der öffentlichen Linkprüfung ist für beide Clientrollen nicht direkt ausführbar.

Die Prüfung verwendete ausschliesslich synthetische Datensätze und direkte lokale Aufrufe. Es wurde keine Nachricht versandt und keine externe App geöffnet. Das Sitzungsprotokoll liegt in `/tmp/crm-independent-review-result.json`; die zugrunde liegende lokale Prüfdatei heisst `/tmp/crm-independent-review.mjs`.

### Zusätzlicher bestätigter Befund am Archivanschluss

**P2 · Später Archivdownload trotz inzwischen inaktivem Profil.** Im Stand `9c4a48a` prüft `ahArchive.admin()` nur die Admin-Rolle und die fertige Synchronisation. Während eines verzögerten Archivaufbaus bleibt `CURRENT_PROFILE.rolle` unverändert `admin`, wenn `CURRENT_PROFILE.aktiv` bereits `false` wird. Die abschliessende Prüfung erkennt dies nicht und zeigt den Download des zuvor geladenen privaten Archivs weiter an.

Der tatsächliche Ablauf von `ahArchive.start()` wurde mit einem bewusst verzögerten simulierten ZIP-Aufbau geprüft. Nach der Profiländerung wurde der Download sichtbar; keine Datei wurde extern übertragen. Die Reproduktion liegt in `/tmp/crm-archive-guard.cjs`. Die serverseitigen Rollenprüfungen für neue Leseaufrufe sind davon getrennt und wurden nicht umgangen. Erforderlich ist eine vollständige aktuelle Benutzer-/Garagen-/Betriebsart- und Aktivitätsprüfung vor der späten Bereitstellung sowie das Entwerten eines bestehenden Downloadlinks bei bekanntem Zugriffsverlust. Der Befund wurde dem Integrator gemeldet und anschliessend auf ausdrücklichen Auftrag eng im Archivmodul behoben: aktiver identischer Benutzer, Garage, Revisionsepoche und Betriebsart werden vor jedem späten Schritt sowie beim Downloadklick geprüft. Bekannter Zugriffsverlust entwertet bestehende Blob-URLs und Downloadlinks. Eine alte Antwort darf keinen neu gestarteten Export überschreiben. Die fünf gezielten Fälle in `tests/archive-scope.test.cjs` sind bestanden; der eigentliche ZIP-Aufbau wird darin bewusst simuliert. Anschliessend bestand auch der bestehende `tests/archive-browser.py` mit tatsächlichem lokalem ZIP-/PDF-Aufbau, Dateninhalt und Zugriffstrennung.

Weitere bestätigte kritische Produktbefunde ergaben sich im genannten Umfang nicht. Die Kosten-/Gratiswege wurden in diesem zweiten Durchgang anhand der SQL-/Frontend-Anschlüsse gelesen; ihr vollständiger Lebenszyklus wurde dabei nicht nochmals ausgeführt. Ebenso fehlen echte gleichzeitig arbeitende PostgreSQL-Verbindungen, verteilte Last, reale Geräte und eine produktive Supabase-Installation. Die ergänzenden Aufrufe ersetzen den integrierten Volltest und die bereits dokumentierten Fach-/Browserprogramme nicht. Die Gegenprüfung änderte zunächst keine Produktdatei. Die anschliessend gesondert beauftragte Korrektur betrifft ausschliesslich den Archiv-Frontendguard; die fünf SQL-Migrationen blieben unverändert.

## Nachtrag aus dem Integrationszweig

Der abschliessende vollständige Lauf am Produkt-/Teststand `6bcb05f` besteht: 888 Fachtests aus 104 Dateien, zehn SQL-Zusatzfälle und alle 64 Browserprogramme. Die zwischenzeitlich gefundene ausgeblendete Verwerf-Entscheidung wurde mit vorher roter Regression korrigiert und der gesamte Lauf wiederholt. [Abnahmebericht](crm-abnahmebericht.md) und [Arbeitsstand](crm-alltag-arbeitsstand.md) halten Quelle, Vergleich und noch offene echte Praxisversuche fest. Dieser Nachtrag erweitert weder den ursprünglichen unabhängigen Prüfumfang noch erteilt er eine Veröffentlichung.
