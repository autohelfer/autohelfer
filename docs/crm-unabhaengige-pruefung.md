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
