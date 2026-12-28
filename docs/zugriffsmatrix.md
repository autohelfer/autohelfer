# Zugriffsrechte der Garage

Im Werkstattplan bleiben belegte Zeitfenster, Zuteilungen und das Eintreffen von Fahrzeugen sichtbar. Öffnest du den eigenen Auftrag, bekommst du die für die Arbeit benötigten Kunden-, Fahrzeug- und Auftragsangaben. Bei der Weitergabe geht die Detailansicht an die neu zugeteilte Person. Der Abgleich prüft die Berechtigung für jedes Speichern erneut.

## Rollen und Fachbereiche

Das Datenmodell kennt die Rollen `admin` und `mechaniker`. Geschäftsleitung und Kundendienst mit einem Administrationsprofil haben dieselben Rechte in ihrer Garage. Die Stellenbezeichnung erteilt keine Rechte. Inhaberrechte für den Echtbetrieb gelten zusätzlich nur bei entsprechender serverseitiger Einrichtung.

| Bereich | Geschäftsleitung und Kundendienst mit `admin` | `mechaniker` |
| --- | --- | --- |
| Eigenes Profil | Eigenes Profil lesen und erlaubte Angaben ändern | Gleich, Zuteilungsname gesperrt |
| Rolle, Aktivstatus, Garage | Keine Selbstfreischaltung. Ein aktives, bestätigtes Pilotkonto darf einmalig eine gültige Einladung annehmen. | Keine Selbstfreischaltung |
| Kundschaft, Fahrzeuge und Personal | Stammdaten der eigenen Garage über bestehende Fachwege lesen, anlegen, ändern und soweit zugelassen entfernen | Name und technische Fahrzeugangaben zur eigenen Arbeit sowie Teamnamen für die Einteilung. Keine privaten Bemerkungen, Kontakt- oder Lohndaten aus den Stammdaten. |
| Fremde oder unbesetzte Aufträge | In der eigenen Garage planen und zuteilen | Belegung ohne Kundenbezug, Texte, Bilder oder Zeitprotokoll. Keine Bearbeitung. |
| Eigener Werkstattauftrag | Im eigenen Bereich lesen und bearbeiten, neue Aufträge planen | Arbeitsangaben und Hinweise lesen, Zeiten buchen, Checkliste, Notizen, Fotos, Arbeiten, Material und Abschluss bearbeiten. Kopie mit eigener neuer Nummer und gleichem Bezug, Papierkorb und geregelte Weitergabe. Keine freie Kundenzuordnung, keine endgültige Löschung. |
| Reifen | Lager und Wechsel nach den jeweiligen Bestandsregeln | Vorschau, Kontrolle und Wechsel am eigenen Auftrag mit den bestehenden Zeit- und Bestandsprüfungen. Kein allgemeiner Lagerzugriff. |
| Frühere Arbeiten | Quellen und Verlauf der eigenen Garage | Für dasselbe Fahrzeug und dieselbe Kundschaft am offenen eigenen Auftrag nur frühere eigene technische Themen mit Datum. Der heutige eigene Arbeitsabschluss und der heutige Reifenwechsel bleiben für die Rückmeldung verfügbar. |
| Fahrzeugakte, Zusagen und Annahme | Bestehende Lese-, Änderungs- und Bestätigungswege | Nur freigegebene Hinweise für das zugeteilte Fahrzeug. Keine privaten Aktennotizen oder Änderungen an der Akte. |
| Gemeinsame Ressourcen | Team, Ersatzwagen, Lager, Lieferanten, Kapazität und Vorlagen | Teambeiträge lesen und bearbeiten. Die übrigen Ressourcen bleiben im Büro. |
| Kundenradar, Kontakte, Kampagnen, Erinnerungen und Offerten | Fachzugriffe im eigenen bestätigten Bereich | Kein Bürozugriff |
| Verkauf, Kosten, Margen, Rechnungen, Bank, Abos und Export | Bestehende Buchungs- und Revisionsregeln der eigenen Garage | Kein Finanz- oder Archivzugriff. Die Eingabe von Preisen für eigene Arbeits- und Materialpositionen bleibt möglich. |
| Einstellungen und externe Teileplattform | Nur gemäss verifizierter Garage, Rolle und gegebenenfalls Inhaberfreigabe | Keine Verwaltung der Garage oder Verbindung |

Zugeteilte Tagesaufträge enthalten die gemeinsamen Werkstatthinweise. Für historische Hinweise prüft der Server den Personalbezug, vorhandene Einsatzzeiten, den früheren Arbeitstag, die aktuelle Zuordnung zum Fahrzeug und gegebenenfalls die Annahmedaten. Er liefert nur die festgelegten technischen Begriffe. Eine leere oder widersprüchliche Zuordnung berechtigt nicht zur Detailansicht. Die App kennzeichnet reine Planungsdaten mit `nurPlanung`.

## Anmeldung und öffentliche Zugänge

- Fachzugriffe erfordern ein Profil mit `aktiv = true`, eine zugelassene Rolle und eine zum Konto gehörende, vorhandene Sitzung. Anonyme, abgelaufene, falsch zugeordnete und widerrufene Sitzungen scheitern serverseitig. Eine Rollenangabe im Token ersetzt das Profil nicht.
- Bei Entzug, Reaktivierung, Rollen- oder Garagenwechsel und beim Entfernen des Profils enden die bisherigen Anmeldungen dieses Kontos samt Erneuerungen. Eine Reaktivierung erfordert eine neue Anmeldung. Die erstmalige bestätigte Pilotzuordnung bleibt in der aktuellen Anmeldung möglich.
- Der Widerruf verhindert weitere Abfragen. Bereits auf einem Gerät gelesene Informationen kann die Datenbank nicht zurückholen. Lokale Entwürfe bei einem Berechtigungswechsel getrennt halten.
- Drei öffentliche Wege bleiben mit dem jeweiligen Nachweis erreichbar. `ah_book_customer` betrifft den angebotenen Termin, `ah_approval_customer` das gültige Angebot und `ah_pilot_check` nur die Vorprüfung einer Einladung. Die ausstellende Person muss weiterhin berechtigt sein. Über diese Wege kann niemand Kundendossiers abfragen oder allgemeine Auftragsänderungen vornehmen.

## Serverseitige Kontrolle

| Zugang | Wirksame Grenze |
| --- | --- |
| `public.profile` und `public.garagen` | Aktives eigenes Profil und zugehörige Garage, geschützte Profilfelder und bestehende Verwaltungsrechte. Kein direkter Kunden- oder Profilimport. |
| Frühere Tabellen `kunden`, `fahrzeuge`, `mechaniker`, `auftraege`, `rechnungen`, `reifenlager` | Zusätzliche restriktive Zeilenregel auf die eigene Garage mit Adminprofil. Die bisherigen Einschränkungen für Einfügen, Ändern und Löschen gelten weiter. |
| `ah_workshops`, `ah_workshop_revisions`, `ah_settings_signals` | Direkt nur Garagenkennung und Revision des eigenen Werkstattbereichs, Einstellungssignale nur nach eigener Berechtigung. Die Fachdaten kommen aus geschützten Funktionsaufrufen. |
| `ah_workshop_sessions`, `ah_workshop_requests`, `ah_sales` | Vollständige Werkstattzeiten direkt nur für die Verwaltung der Garage. Kein direkter Zugriff auf Befehlsprotokoll oder Verkaufsbestand. |
| `ah_core`, `ah_billing`, `ah_approvals`, `ah_contacts`, `ah_documents`, `ah_registration`, `ah_vehicles` | Private Tabellen mit Zeilenschutz. Aufrufbare Fachfunktionen prüfen Identität, Garage und Rolle, auch über den Betriebsartenwechsel. Die internen Hilfsfunktionen für ungefilterte Werkstattdaten sind für App-Rollen gesperrt. |
| Ansichten, Dateispeicher und Edge-Funktion | Im überprüften Anwendungsbestand kein zusätzlicher Leseweg über Ansichten oder Speicherregeln. AUTEON prüft die Anmeldung über Auth. Der Auftragskontext prüft den Betriebsbereich. Die Verwaltung der Verbindung verwendet zusätzlich die serverseitige Inhaberprüfung. |

## Einführung und Rücknahme

Die Migration mit der Endung `_active_profile_access.sql` erweitert die bestehenden Regeln in einer Transaktion. Vorab Funktionsdefinitionen und Berechtigungen für den gezielten Sitzungswiderruf mit dem erwarteten Stand vergleichen. Die Migration prüft die benötigten Funktionsstellen, die Löschweitergabe der Erneuerungen und die kurze Sperrwartezeit. Keine Aufträge, Kundendaten oder Werkstattzeiten werden für die Umstellung umgeschrieben.

1. Den lokalen Upgrade-Test mit `node --test tests/active-profile-access.test.mjs` ausführen. Er erzeugt isolierte Profile und Sitzungen, prüft einen Abbruch vor dem Commit und danach die tatsächliche Umstellung inklusive alter Tokens ohne automatische Anmeldung. Für die übrigen Fachwege die Gesamtprüfung gemäss [Betrieb](betrieb.md) verwenden.
2. Bei einem Abbruch vor dem Commit die Transaktion vollständig zurückrollen. Nach der Umstellung im Datenbankkatalog die restriktiven Regeln, geschützten Funktionen, Tabellenspaltenrechte und den aktiven Profiltrigger verifizieren. Nur Metadaten verwenden.
3. Bei einem Fehler der App die vorherige geprüfte App-Fassung über den regulären Freigabeweg wiederherstellen. Für eine Datenbankkorrektur eine geprüfte Folgemigration verwenden. Dabei den Sitzungswiderruf und die Zugriffssperren beibehalten. Widerrufene Sitzungen und Erneuerungen bleiben gelöscht. Es ist eine neue Anmeldung nötig.
