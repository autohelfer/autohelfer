# Datenmodell und Synchronisation

Der gemeinsame Werkstattbestand liegt in PostgreSQL bei Supabase. Im Browser führt `db` mehrere Datenquellen für die Anzeige zusammen. **Ein Feld in `db` ist noch kein gemeinsam gespeichertes Feld.** Vor einer Erweiterung den zuständigen Schreibweg, seine Revision und die zulässigen Rollen bestimmen.

## Anmeldung und Betriebsart

In [index.html](../index.html) lädt `loadUserProfile()` nach der Anmeldung das eigene Profil. Die Anmeldung und die Garage hängen über `auth.users.id`, `public.profile.id` und `public.profile.garage_id` mit `public.garagen.id` zusammen. Die Einträge in `mitarbeiter` sind separate Personaldaten. Ein Mitarbeiterdatensatz allein gewährt keinen Login.

`m51.init()` fragt `ah_operation_state` ab. Die Datenbank ermittelt den zulässigen Arbeitsbereich aus Anmeldung, Profil und gegebenenfalls `ah_core.operation_pairs`. Der effektive Werkstattschlüssel ist Text. Auch bei gleicher Kundennummer oder Auftragsnummer gehören Datensätze aus verschiedenen Arbeitsbereichen nie zusammen.

| Modus | Datenbestand | Zu beachten |
| --- | --- | --- |
| `standard` | Stammgarage ohne Betriebspaar | Kein zweiter Bereich eingerichtet |
| `test` | Stammgarage eines Betriebspaars | Änderungen bleiben gespeichert. Externe Verbindungen separat beurteilen |
| `live` | Eigene Werkstatt mit eigenem Rechnungsbuch | Nur für den eingetragenen aktiven Inhaber mit Adminrolle und eingerichtetem Echtbetrieb |

Die serverseitige Einrichtung legt den zweiten Bestand leer an. Beim ersten Start übernimmt `ah_operation_start` nur geprüfte, ausgewählte Einstellungen. Kunden, Personal, Fahrzeuge, Aufträge, Zeitbuchungen, Rechnungen und Nummernkreise bleiben getrennt. **Der Wechsel zu Codex erfordert keine Umstellung des CRM-Betriebs.**

Die Auswahl gilt im jeweiligen Tab. `ahSyncRpc()` delegiert an `m51.call()`. Im Echtbetrieb führt `ah_operation_rpc` explizit zugelassene Fachfunktionen im passenden Transaktionskontext aus. `ah_garage_settings` prüft den Kontext separat. Fehlt die Bestätigung des gewählten Bereichs, den Vorgang abbrechen. Nie automatisch auf einen anderen Bestand ausweichen.

Die Datenbank kombiniert zeilenbezogene Zugriffsregeln (RLS) mit Funktionsrechten und fachlichen Prüfungen. `admin` und `mechaniker` haben unterschiedliche Schreibrechte. Beim allgemeinen Auftragsabgleich darf ein Mechaniker nur eigene Aufträge bearbeiten. Spezialfunktionen prüfen ihre Voraussetzungen separat. Ein ausgeblendeter Menüpunkt reicht als Berechtigungsprüfung nicht aus.

## Fachbereiche und Schreibwege

Die Funktionsnamen bezeichnen die Schnittstellen der Anwendung. Die Implementierung kann in einem anderen Schema liegen. Die vollständige Abfolge steht in [supabase/migrations](../supabase/migrations).

| Bereich | Führende Daten | Schnittstelle |
| --- | --- | --- |
| Werkstatt | `public.ah_workshops` mit `document` (JSONB) und `revision` je Garage | `ah_workshop_snapshot`, `ah_workshop_patch`, beim Erststart `ah_workshop_import`, für Flotten `ah_fleet_import` |
| Zeit und Übergabe | `public.ah_workshop_sessions` je Garage und Auftrag | `ah_workshop_time` für Zeitbefehle und laufende Übergaben, `ah_workshop_reassign` für noch nicht begonnene Arbeit |
| Fahrzeugannahme | `ah_core.vehicle_intake` mit vollständigem Protokoll je Auftrag, Kurzangaben im Auftrag | `ah_vehicle_intake` |
| Gemeinsame Ressourcen | `ah_core.resources` mit eigener Revision pro Garage und Bereich | `ah_shared`, bei Radsatzwechsel und Prüfung am Fahrzeug auch `ah_workshop_tire_change` |
| Online-Terminanfragen | `ah_inquiries.settings`, `items` und `receipts` | `ah_anfrage_public` für Anzeige und Eingang, `ah_anfragen_v1` für aktive berechtigte Admins |
| Offerten und Terminlinks | `ah_approvals.requests` und `ah_approvals.bookings` | `ah_approval_manage` und `ah_book_manage` im CRM, `ah_approval_customer` und `ah_book_customer` für den jeweiligen Kundenlink |
| Rechnungen und Zahlungen | `ah_billing.books`, `bills`, `receipts`, `bank_matches` und `costs` | `ah_invoice_state`, `ah_invoice_commit`, `ah_camt_reconcile`, `ah_cost_sheet` |
| Mindestmargen | `ah_core.margin_targets` | `ah_margin_targets` für aktive Admins je Garage und Betriebsart. Ganze Basispunkte von 0 bis 9999, fehlendes Feld bedeutet kein Ziel. Vollersatz mit Revision, identische direkte Wiederholung durch denselben Admin zulässig. Im Archiv unter `marginTargets`. Keine Kalkulationsentwürfe. |
| Lieferantenretouren | `ah_core.supplier_returns` und Änderungsprotokoll `ah_core.supplier_return_events` | `ah_supplier_returns` mit aktiver Adminrolle und Garagenprüfung. Beträge in Rappen, Revision je Retoure, Wiederholungsschutz pro Anfrage. Im Admin-Archiv unter `supplierReturns`. |
| To-dos und Verkauf | `ah_billing.callbacks` und separat `public.ah_sales` mit Revision je Verkaufsschlüssel | `ah_callbacks_v2`, `ah_sales_read`, `ah_sales_save` |
| Einstellungen | `ah_core.garage_settings`, `garage_settings_history`, `dashboard_layouts` | `ah_garage_settings` für Firma, Garage und Tarife, `ah_dashboard_layout` für das persönliche Layout je Garage und Konto |
| Pilot und Abos | `ah_billing.pilots`, `subscription_terms`, `subscription_months`, `subscription_log` | `ah_pilot_manage`, `ah_pilot_check`, `ah_pilot_accept`, `ah_subscriptions` |
| AUTEON | `ah_core.auteon_connections` für die Kontoverknüpfung, `auteon_claims` als Nachweis externer Vorgänge | [Serverseitige Anbindung](../supabase/functions/auteon/README.md) mit eigener Prüfung von Konto, Garage und Betriebsart |

### Fällige Rückrufe

Die Rückrufzeit gehört zur gemeinsamen Notiz. Der bestehende Aufruf `ah_callbacks_v2` speichert Termin und Text zusammen mit einer einzigen Revision. Garage, Betriebsart und Adminrechte werden wie bei anderen Notizen auf dem Server geprüft. Es gibt keine zusätzliche Tabelle und keinen separaten Schreibvorgang.

Bei einer terminierten Notiz steht zuerst eine eigene Zeile wie `Rückruf am 01.02.2027 um 10:00 Uhr (Schweiz)`. Ältere Geräte und Archivexporte zeigen diese Zeile als Text. [Die Zeitprüfung](../lib/callback-time.js) wertet das exakte Format in `Europe/Zurich` aus. Fehlende oder doppelte Minuten bei der Zeitumstellung sind für die Planung gesperrt. Die ganze Notiz einschliesslich Terminzeile darf höchstens 700 Zeichen lang sein. Die Oberfläche kürzt keine Notiz automatisch.

### Fahrzeugausweise

Die lokale Erkennung liest JPEG, PNG, WebP und erste PDF-Seiten. Nur ausgewählte Felder aus der Positivliste gelangen über `ah_registration` in den üblichen Werkstattabgleich. Die Funktion prüft aktive Adminrolle, Konto und effektive Garage einschliesslich Betriebsart. Bei `save` werden beide Vorzustände unter Sperre verglichen. Stammdatenänderung über `ah_workshop_patch` und Archivierung erfolgen in derselben Transaktion mit Wiederholungsschutz. Treibstoff ist kein Scanwert, sondern ein explizit bestätigtes Listenfeld. Policennummer bleibt manuell.

`ah_documents.archive` speichert Originale bis 8 MiB mit Garagen- und Fahrzeugbezug, Identifikationsmerkmalen, Erstellungszeit und Bearbeiter. Kein öffentlicher Link, kein Bild im Werkstattsnapshot, allgemeinen Archivexport oder lokalen Entwurf. Der Abruf erfolgt einzeln. Bei der Sicherungs- und Speicherplanung die Datenbank inklusive dieses Schemas berücksichtigen.

`ah_documents.transfers` enthält zeitlich begrenzte Übergaben. Der QR-Code trägt nur Kurzcode und Betriebsart im URL-Fragment. Die zweite Sitzung benötigt denselben angemeldeten Admin und denselben Betrieb. Der PC ruft das Bild ab und fordert die Löschung der Übergabe an. Nach fünf Minuten ist der Zugriff gesperrt. Der minütliche Auftrag `autohelfer-registration-expiry` räumt bei installiertem pg_cron abgelaufene Übergaben auf. Lokale Tests verwenden eine isolierte Datenbank ohne Scheduler.

### Beziehungen im Werkstattdokument

- `kunden[].id` wird von `fahrzeuge[].kundeId` und `auftraege[].kundeId` referenziert. `auftraege[].fahrzeugId` verweist auf `fahrzeuge[].id`. Interne Arbeiten und Gasttermine gesondert behandeln. Vor Annahme oder Fakturierung die Zuordnung erneut prüfen.
- `auftraege[]` enthält unter anderem Planung, `mechanikerName`, Status, `positionen`, `material` und `checkliste`. Namen kommen auch in Einsatzplanung und Kapazität vor. Bei Personaländerungen bestehende Zuweisungen und Historie prüfen.
- `_c` verwaltet die Zähler `k`, `f`, `a` und `m`. `ah_workshop_reserve_ids` reserviert für jeden Tab eigene Nummernblöcke. Lücken sind möglich. Rechnungsnummern und Einlagerungsnummern folgen eigenen Regeln.
- `auftraege[].einsatzplan` enthält optional eine nach Datum sortierte Liste für mehrtägige Arbeiten. Pro Tag gibt es höchstens einen Eintrag mit `tag` (JJJJ-MM-TT), `beginn` (HH:MM, Schweizer Ortszeit), `minuten` (ganze Arbeitsminuten) und `arbeit` (optionaler Text). Die Summe entspricht `geplantH` in Stunden. Die Mittagspause und die zehn Minuten für den Abschluss gehören nicht zur Summe. Die Zuteilung gilt pro Auftrag. Annahme und Abholung beschreiben weiterhin die Fahrzeugbelegung.
- `wpEinsaetze` prüft die ganze Aufteilung. `wpArbeit` liefert für die Tagesrechnung nur den zutreffenden Einsatz. Ohne gültige Aufteilung bleibt die bisherige Buchung am Annahmetag erhalten. Das Entfernen aller Zeilen setzt den Plan beim Speichern auf `null`. Die Suche nach freien Zeiten berücksichtigt dann wieder den ganzen Aufenthalt. Die Bearbeitung nutzt den bestehenden Auftragsabgleich. Änderungen an Aufteilung, Zeitraum, Dauer oder Zuteilung werden im Editor gemeinsam auf Konflikte geprüft. Es entstehen keine zusätzlichen Aufträge, Sitzungen oder Kundenbuchungen.
- `auftraege[].restzeitPlan` ist eine optionale Schätzung im bestehenden Auftragsdokument. Das Feld `am` enthält den Meldezeitpunkt mit Zeitzone, `minuten` den Wert 15, 30, 60 oder `null` für eine unklare Dauer. `session` verbindet Auftrags-ID, Zuteilung, Sitzungs-ID, Start und Mechaniker-ID. Nur die passende laufende Sitzung kann die Meldung verwenden. Abgelaufene, veraltete oder ungültige Meldungen begründen keine freie Zeit. Der Schreibweg über `saveDb` und den bestehenden Auftragsabgleich lässt Stempel, Planzeit und Abholtermin unverändert. Keine neue Tabelle oder Migration.
- Die Wartezeit ergibt sich aus `wartekunde`, `eingetroffenAm` und dem ersten Arbeitsbeginn. Der Hinweis ist eine Anzeige ohne zusätzlichen Versand- oder Kontaktstatus.
- `auftraege[].zeitAufteilung` hält die bestätigten Anteile je ausführender Person am Auftrag. Version 1 verbindet Auftrag und Fahrzeug mit der Sitzungsbasis (ID sowie Start und Stopp in Millisekunden), `teile` (Bezeichnung, Millisekunden) und optional `laufend` (Bezeichnung, Start). Die laufende Zusatzarbeit endet spätestens am tatsächlichen Sitzungsende. Ein späterer Neustart beginnt mit der Hauptarbeit. Eine entfernte oder veränderte Basis sperrt die Auswertung. Die Aufteilung verändert keine Sitzung. Der Schreibweg verwendet die vorhandene Warteschlange und `ah_workshop_patch` nur für dieses Auftragsfeld. Vor der Übernahme werden Zuteilung, Berechtigung, Betriebsart, Zeitstand und Änderungen anderer Geräte geprüft. Es werden weder Audiodaten noch der ursprüngliche Sprachbefehl gespeichert.
- Der Server ergänzt `zeiterfassung` aus den gültigen Sitzungen. Je Garage darf pro Mechaniker und pro Auftrag höchstens eine aktive Sitzung bestehen. Bei unklarer Antwort auf einen Zeitbefehl mit der ursprünglichen Anfrage-ID `ah_workshop_command_status` prüfen. Ein erneuter Start mit neuer ID wäre ein weiterer Befehl.

### Gemeinsame Ressourcen

`ahShared` unterscheidet `cars` (Ersatzwagen und Ausgaben), `tires` (Radsätze), `capacity` (Kapazität), `vendors` (Lieferanten), `team` (Beiträge) und `recurring` (wiederkehrende Arbeiten). Über den allgemeinen Ressourcenaufruf ist für Mechaniker nur `team` freigegeben. Die auftragsbezogene Reifenprüfung hat ihren eigenen Zugriff.

`capacity[Name].tage` enthält die Anwesenheit in Stunden für Montag bis Samstag (Schlüssel 1–6). `einsatzbereich` ist optional und nimmt `werkstatt` oder `ohne` an. Fehlt die Angabe, gilt die Berufsbezeichnung. `werkstattzeiten` ist ein optionales Objekt mit denselben Wochentagsschlüsseln. `"frei"` sperrt die Werkstatt an diesem Tag, `{"von":"08:00","bis":"12:00"}` setzt ein lokales Zeitfenster. Ein fehlender Tag bleibt zeitlich flexibel. Ungültige Fenster liefern keine Werkstattstunden. Präsenz, Produktivität, Absenzen und Anstellungen bleiben getrennt. Die Einstellung gilt wöchentlich ohne eigene Gültigkeitsperiode.

[Die Migration für die Einsatzzeiten](../supabase/migrations/20261230233706_workshop_hours.sql) ergänzt die Prüfungen für Terminlinks und Umteilungen. `ah_core.workshop_minutes` liefert ohne Zeitgrenze SQL-NULL, bei Sperre 0 und sonst die Arbeitsminuten des Fensters ohne Mittagspause. Die bisherigen Prüfungen für Anwesenheit und Belegung bleiben bestehen. Die Migration muss vor der neuen Oberfläche aktiv sein, damit bereits ausgegebene Links beim Lesen und Buchen den neuen Plan beachten. Sie schreibt keine Profile, Aufträge oder Links um.

Beim Lesen begrenzt `p_seen` die Antwort auf geänderte Bereiche. Beim Schreiben muss `p_rev` der Bereichsrevision entsprechen. Bei Abweichung zuerst neu laden und die Änderung abgleichen. Die Anlage eines geplanten Auftrags mit Ersatzwagen kann zusammen mit der Reservation in einer Transaktion erfolgen. Dasselbe Prinzip schützt fällige Serienarbeiten und die Fortschreibung der nächsten Fälligkeit. Diese Vorgänge als Einheit testen.

**Termin verschieben** · Der Dialog sendet genau eine Operation an `ah_workshop_patch`. `move_appointment` setzt voraus, dass keine offene Ausgabe zum Auftrag besteht. `move_loaner` bindet zusätzlich Wagenbuchrevision, Reservations-ID und gewählte Fahrzeug-ID. Beide Wege prüfen unter der Garagensperre den vorherigen Auftragsstand, die Administratorrolle, den Arbeitsbeginn, die Annahme und offene Terminlinks. Der bisherige Kernpatch bleibt für den Auftrag zuständig. Bei einem Fehler wird die gesamte Transaktion zurückgerollt. Die ursprüngliche Anfrage-ID dient auch bei verlorener Antwort zur Statusprüfung.

Nur eine unveränderte, eindeutig verknüpfte Schnellterminreservation kann mitwandern. Die Belegungsprüfung umfasst beide Randtage und überfällige Ausgaben. Bereits gespeicherte Daten bleiben bei der [Migration](../supabase/migrations/20261231221416_move_loaner.sql) unverändert. Der Trigger `verify_loaner_dates` schützt vor abweichenden Datums- oder Kundenänderungen über ältere Auftragswege. Die Migration muss vor der neuen Oberfläche verfügbar sein. Keine automatische Korrektur früherer Abweichungen.

### Konkrete Reifenplanung und Befund

`auftraege[].reifenPlan` speichert unabhängig von `quickService` und Preisen genau `version:1`, `source:'stock'|'brought'`, `setId`, `season`, `kind:'reifen'|'komplett'` und `balance:boolean`. Lagerpläne brauchen eine positive Satz-ID und bekannte Saison; mitgebrachte Sätze haben `setId:null` und dürfen eine unbekannte Saison haben. Neue oder geänderte Pläne werden beim gemeinsamen Schreibweg serverseitig auf Adminrolle, aktuelle Halterzuordnung und passenden eingelagerten Satz geprüft. Für einen Gast ist nur der ausdrücklich mitgebrachte Satz ohne Kunden-/Fahrzeug-ID zulässig; eine Lagerbewegung bleibt bis zur Zuordnung gesperrt.

Die Satz-ID bleibt über Ein- und Auslagerung gleich. `einlagerungsNr` ist die dauerhafte, bei der ersten Einlagerung vergebene Nummer; `regal` beziehungsweise `regalManuell` bezeichnet den veränderbaren Ort. `reifenwechsel` protokolliert den tatsächlichen Abschluss mit montiertem und zurückgenommenem Satz. Planung und Bereitstellung verändern den Ein- oder Auslagerungsstatus nicht. Die Schnellrechnung gleicht den tatsächlichen Wechsel mit Planung und Preisvorschlag ab.

Im Radsatz bleiben `ersatzbedarf:true|false|null` und `ersatzAchse:'front'|'rear'|'all'|null` ausdrücklich unterscheidbar. Eine neue bestätigte Montagekontrolle aktualisiert diese Felder zusammen mit `montagePruefung`; eine noch passende frühere Kontrolle kann bekannte Angaben vorfüllen. Ohne solchen Nachweis bleiben Altwerte unbekannt. Bewusst geleerte Angaben, ungeklärte Hinterachsengrössen und widersprechende oder verneinte Befunde werden nicht positiv ergänzt. Fehlende Einzelradwerte bleiben unbekannt. Verkaufsfälle, Offerten und Kontakte verwenden den stabilen Schlüssel `['radsatz',kundeId,fahrzeugId,setId]`; vorhandene genaue Lager-/Montiert-Referenzen bleiben zugeordnet. Kundenentscheid und Kontaktverlauf bleiben von Bestellung und Einbau getrennt.

Die Garageneinstellungen halten Planungsminuten in `data.d` mit `wheel`, `tyre`, `stock` und `balance`. `ah_garage_settings` prüft ganze Minuten, Grundzeiten 1–240 und Zuschläge 0–240 sowie Revision und Rolle. Nur ein fehlendes `d` verwendet gekennzeichnete Altstandards 30/45/15/15. Vorhandene ungültige Werte erhalten keinen Ersatz. Die Umrechnung in `geplantH` erhält das Minutenraster ohne Rundung auf zwei Stundenstellen.

Die lokale Migration [crm_tire_plan](../supabase/migrations/20261225221811_crm_tire_plan.sql) ergänzt diese Prüfungen, die Terminlink-/Wechselwege und die gemeinsame Kontaktprüfung. Sie füllt keine Altpläne, Befunde oder Zeiten nach und ändert keine bestehenden Dokumentrevisionen. Die Planbasis bestehender Kundenlinks ohne `reifenPlan` bleibt gleich; ein neuer oder geänderter Plan verlangt eine erneute Terminprüfung. [Upgrade und Fachfälle](../tests/tire-plan.test.mjs) verwenden ausschliesslich synthetische Daten. Eine produktive Migration ist damit nicht ausgeführt.

### Reifenbeschriftung im Auftrag

Der Scanner übergibt mit der vorhandenen Reifenkontrolle oder dem Radwechsel einen bestätigten Entwurf an `ah_workshop_tire_change`. `scan_view` liefert nur die benötigten zusätzlichen Reifenfelder der zugeordneten Rücklaufsätze. Der interne Helfer `ah_core.tire_scan_apply` validiert die Angaben im selben Schreibvorgang wie die Zuordnung, Revisionen und der Befund. Bei Widersprüchen wird die Buchung verworfen.

`scanVersion=1` kennzeichnet den bestätigten Befund. Modell, Dimension, Last- und Geschwindigkeitsindex sowie XL gelten pro Achse (Suffix `H` für hinten), DOT und Messwerte pro Rad. Ein leeres DOT-Feld überschreibt keinen bestehenden Wert. Fotos, Kameradaten und Rohtext gehören nicht zur Nutzlast. Bisherige Radsätze brauchen keine Umwandlung.

### Vorschläge für die Werkstattauslastung

Die Auswertung verwendet Kalender, persönliche Arbeitspläne, Reifenbefund, Kontaktprüfung, Verkaufsprofile und die Nachverfolgung im aktiven Betrieb. Sie speichert keine Kandidatenlisten und keine zusätzliche Kopie der Preise oder Kosten. Die Vorprüfung und der erneute Abgleich vor einer Übergabe laufen im Browser. Die bestehenden Schreibwege der Terminformulare bleiben massgebend.

**Später** speichert im gemeinsamen Kundenprofil unter `a:<Kundennummer>` das lokale Datum `gapPauseUntil` über `ah_sales_save` mit Versionsprüfung. Bis zu diesem Tag bleibt der Kunde aus den Vorschlägen ausgeblendet. Bestätigte Telefonate ergänzen den Kontaktverlauf. Für telefonische Nachfragen zu offenen Offerten zählt stattdessen der dokumentierte Kontakt in `ah_quote_followups`. WhatsApp verwendet die zentrale Kontaktprüfung. Für die Absagemeldung wird die lokal veranlasste Änderung erst nach erfolgreichem Abgleich ausgewertet.

## Was beim Speichern auf zwei Geräten passiert

1. `ahSyncConnect()` lädt die offenen Änderungen für Garage und Konto. `ahSyncInitialSnapshot()` reserviert zuerst die Nummern für diesen Tab und liest danach den Serverstand mit aktualisierter Revision. Das gilt auch nach einem Import. Fehlt das gemeinsame Dokument, kann ein Admin ausserhalb des Echtbetriebs einmalig einen Gerätebestand übernehmen oder leer starten. Der Import ersetzt kein vorhandenes Dokument.
2. `ahSyncCapture()` und `ahSyncDiff()` vergleichen Kunden, Fahrzeuge, Aufträge und Mitarbeitende. Jede Operation enthält Art, ID, Vorher- und Nachherstand. Zeitbuchungen und Pausen bleiben beim normalen Auftragspatch aussen vor.
3. `ahSyncEnqueue()` bündelt für `ahSyncSaveLocal()` und die Zeitaufteilung maximal 200 Operationen je Anfrage. Bei neuen und geänderten Aufträgen bleibt die beim Einreihen bekannte Planrevision auch bei einer Wiederholung erhalten. Sie gehört zur Operation und wird nicht in den Auftrag geschrieben. Die lokale Warteschlange in IndexedDB hält ausstehende Änderungen. `ahSyncOverlay()` zeigt viele Änderungen vorab. Bei bestehenden Aufträgen warten neue Mechanikerzuweisungen, Abschlussstatus und das Entfernen laufender Arbeit auf die Serverbestätigung.
4. `ahSyncFlush()` sendet die Anfragen der Reihe nach. Der Server prüft in `public.ah_workshop_requests`, ob die gleiche Anfrage bereits verarbeitet wurde. Erst nach Erfolg entfällt sie aus der Warteschlange.
5. `ahSyncApply()` berücksichtigt die aktuelle Revision und noch offene Änderungen. `AH_SYNC.epoch` schützt vor verspäteten Antworten nach einem Sitzungswechsel. Realtime meldet Änderungen über `public.ah_workshop_revisions` und `public.ah_settings_signals`. Ein sichtbarer Tab prüft zusätzlich alle zehn Sekunden. Rechnungen, Ressourcen und Einstellungen werden separat aktualisiert.

**Beispiel für einen Konflikt.** Das Büro ändert die Abholzeit, die Werkstatt ergänzt eine Notiz. Der allgemeine Patch kann verschiedene Felder zusammenführen. Ändern beide Seiten dieselbe Notiz unterschiedlich, bleibt der Konflikt sichtbar. Eine Positionsliste gilt dabei als ein Feld.

Bei «Änderungen sichern und Serverstand laden» löst `ahSyncResolveConflict()` einen JSON-Download aus, archiviert die betroffenen Anfragen lokal, nimmt sie aus der aktiven Warteschlange und lädt den Serverstand. Download prüfen, geschützt aufbewahren und fehlende Änderungen fachlich abgleichen. Es erfolgt keine automatische Wiedereinspielung. Bei Speicher- oder Verbindungsfehlern die Browserdaten erhalten und zuerst «Erneut verbinden» verwenden.

## Gerätespeicher und Export

`ahStorage` trennt lokale Einstellungen nach Garage. Das Lesen früherer, ungetrennter Bestände ist auf den vorgesehenen Altbestand begrenzt. `sessionStorage` hält unter anderem die Betriebswahl. IndexedDB enthält den lokalen Anwendungsstand und die Warteschlange. Das ermöglicht die Wiederaufnahme ausstehender Änderungen, garantiert aber keinen vollständigen Offlinebetrieb.

`ahArchive.start()` gleicht offene Änderungen ab, ruft `ah_garage_archive` auf und ergänzt die Antwort um Einstellungen, gemeinsame Ressourcen und lokale Zusatzdaten des aktuellen Geräts. Das ZIP ist unverschlüsselt. Andere Geräte können weitere lokale Daten enthalten. Für eine Datenbankumstellung eine separate, auf Wiederherstellbarkeit geprüfte Sicherung vorsehen.

## Migrationen prüfen

**Für eine leere Datenbank fehlen Voraussetzungen.** Die SQL-Dateien bauen auf Supabase Auth sowie vorhandenen Tabellen `public.profile` und `public.garagen` auf. Rollen, Profilanlage, Zugriffsregeln und die Zuordnung zur Garage vor einer neuen Installation prüfen. Für Realtime die Veröffentlichung der Signaltabellen kontrollieren. Die AUTEON-Anbindung benötigt zusätzlich die konfigurierte Serverfunktion und den Geheimnisspeicher Vault.

Die Reihenfolge ist fachlich relevant. Beispielsweise verschiebt [private_workshop_api](../supabase/migrations/20261214225941_private_workshop_api.sql) frühere Implementierungen nach `ah_core`. [separate_workshop_modes](../supabase/migrations/20261220231959_separate_workshop_modes.sql) führt die Betriebsarten ein. [crm_review_47](../supabase/migrations/20261224041647_crm_review_47.sql) ersetzt unter anderem Buchungs-, Reifen-, Ressourcen- und Zeitfunktionen. Bei der Suche nach einer Funktion auch spätere Ersetzungen, Umbenennungen und Trigger prüfen.

1. Bei Änderungen an einem bestehenden Stand eine neue, eindeutig datierte Migration ergänzen. Datenbestand, ältere Clients und bereits erteilte Rechte berücksichtigen. Bei neuen RPCs auch die Freigabe je Betriebsart und die Testsignaturen prüfen.
2. Nach Installation der Abhängigkeiten im Projektverzeichnis den lokalen Datenbanktest starten.

   ```sh
   node --test --test-concurrency=1 tests/supabase-sync.test.mjs tests/operation-scope.test.mjs tests/operation-local.test.cjs tests/operation-prefs.test.cjs tests/shared.test.mjs tests/garage-settings.test.mjs
   ```

3. [workshop-db.mjs](../tests/support/workshop-db.mjs) erzeugt eine flüchtige PGlite-Datenbank, simuliert Rollen und die benötigten Basistabellen und spielt alle SQL-Dateien nach Dateinamen sortiert ein. Die Tests prüfen unter anderem getrennte Garagen und Betriebsarten, gleichzeitige Änderungen, Zeitbefehle und Bereichsrevisionen. Ergänzend die betroffenen Fachtests und `npm test` ausführen.
4. Vor einer Datenbankfreigabe auch die Aktualisierung vom bisherigen Schemastand mit synthetischen Bestandsdaten prüfen. Auf einer isolierten Testinstallation die Anmeldung, die Rollen, zwei Geräte, Realtime und die betroffenen externen Dienste separat prüfen. Lokale Tests allein belegen weder den Stand einer entfernten Datenbank noch eine erfolgreiche Auslieferung.

## Geschützte Kontaktprüfung

`ah_contacts` führt geprüfte Fälligkeiten, Zweckberechtigungen, konkrete Vorschläge, Tagesläufe, unveränderliche Ereignisse und Anfragebelege getrennt vom allgemeinen Werkstattdokument. Nur `ah_contact_manage` im serverseitigen Garagen-/Betriebsartkontext ist vorgesehen. Freigabegrundlage und einmaliger Übergabeanspruch werden serverseitig verglichen. Altwerte werden nicht still migriert; fehlend, bewusst keine Fälligkeit und bestätigtes Datum bleiben unterscheidbar. Details: [Kontaktprüfung](crm-kontaktpruefung.md).

Die [zusätzliche Migration](../supabase/migrations/20261226013550_crm_contact_scheduler.sql) trennt die Zeitplaneinrichtung in `ah_contacts.scheduler_config` vom Ausführungsnachweis in `ah_contacts.scheduler_runs`. Pro Garage und Zürcher Datum gibt es einen Laufstand mit Versuchen. Ein fehlerhafter Durchlauf markiert den Tag nicht als erfolgreich. Der private Job verwendet die vorhandene Kontaktprüfung mit der jeweiligen Garage. Die App erhält nur über die vorhandene Admin-Prüfung den Status der eigenen Garage. Eine automatische Freigabe, Kontaktbestätigung oder Übergabe ist kein Teil des Zeitplans.

## Online-Terminanfragen

Die [Migration](../supabase/migrations/20270101020500_online_anfragen.sql) ergänzt einen eigenen Bereich mit Zeilenschutz und ohne direkten Tabellenzugriff für App-Rollen. Der öffentliche Formularlink enthält einen austauschbaren Schlüssel im URL-Fragment. Ohne aktiven Schlüssel und berechtigte freigebende Person ist der Eingang gesperrt. Der Kunde erhält nur freigegebene Garagenangaben, Einwilligung und Versionsnummer oder eine Eingangsbestätigung. Der Server prüft Eingaben, Umfang, Kontakt, Einwilligung und Formularversion. Pro Garage sind bis zu zehn neue Einsendungen in zehn Minuten und 80 in 24 Stunden vorgesehen. Wiederholungen mit identischer Anfrage-ID und identischen Daten liefern erneut die Bestätigung. Ein anderer Inhalt mit derselben ID wird abgelehnt.

Der Zugriff auf den [Eingang](werkstatt.md#online-terminanfragen) ist an Sitzung, aktive Adminrolle und Garage gebunden. Bei einem Betriebspaar ist nur der eingerichtete Echtbetrieb für den Inhaber zugelassen. Das Anfragedokument enthält die zu diesem Zeitpunkt gültigen öffentlichen Angaben. Die Bearbeitung prüft Revision und Wiederholung, die Zuordnung den aktuellen Halter und der Buchungsvermerk den konkreten Kalenderstand. Ein persönlicher Buchungslink verwendet weiterhin die vorhandene Terminprüfung. Die Übernahme in einen Entwurf erstellt keine Stammdaten und keine Buchung. Gespeicherte offene Zuordnungen sperren passende Einladungsvorgänge bis zur Klärung.

Abgelaufene Anfragen werden ausgeblendet. Der frühere Zeitpunkt aus 90 Tagen nach Eingang und 30 Tagen nach Abschluss oder Buchung gilt. Interne Wiederholbelege enthalten keine Eingabetexte und laufen nach 30 Tagen ab. Die Bereinigung erfolgt im laufenden Betrieb über den minütlichen Auftrag `autohelfer-inquiry-expiry` bei vorhandenem pg_cron und zusätzlich bei Zugriff. Vor Aktivierung den Auftrag und seine erfolgreiche Ausführung prüfen. Der Eingang ist vom Werkstattdokument und dessen Export getrennt.

**Rückweg** · Das Formular über die Einstellungen ausschalten, den alten Link entfernen und offene Fälle persönlich abschliessen. Bei einer Rücknahme der Oberfläche die Bereinigung für vorhandene Daten beibehalten. Kein Zurücksetzen von Kalender, Kunden oder Kontakten. Die [SQL-Tests](../tests/anfragen.test.mjs) prüfen Aktualisierung, Rechte und Zustandswechsel. [Kundenformular](../tests/anfrage-browser.py) und [Eingang](../tests/anfragen-empfang-browser.py) werden mit synthetischen Daten geprüft.

## Private Fahrzeugakte und interne Belege

Die neue Fahrzeugakte verwendet `ah_vehicle_history` mit eigenem Revisionsstand und Halterstand (`ownerRev`) im privaten Schema `ah_vehicles`. Besitzperioden, Garantien, Zusagen, Einlösungen, Notizen und private Belege bleiben vom allgemeinen Werkstattdokument getrennt. `internFahrzeugId` ordnet einen internen Auftrag der stabilen Fahrzeug-ID zu; es enthält keine Kalkulation und ersetzt keinen Rechnungskunden. Vollantworten bleiben in den geschützten Dialogen, der begrenzte `hint` liefert freigegebene Leistungshinweise. Die lokale SQL-/Browserintegration ist abgenommen; die Etappe ist noch nicht veröffentlicht. Ablauf und Grenzen: [Fahrzeugakte](crm-fahrzeugakte.md).

## Gespeicherte Kampagnenregeln

`ah_campaign_manage` speichert Zielgruppendefinitionen mit eigener Revision und berechnet Treffer mit aktuellen Werkstatt-, Kontakt- und berechtigten Fahrzeugdaten neu. Alle/ODER/Ausschlüsse werden serverseitig geprüft; Bedingungen am Fahrzeug müssen am selben Fahrzeug passen. Unbekannte Werte bleiben unbekannt. Die Vorbereitung bündelt passende Fahrzeuge je Person und bindet ungeprüfte Kontaktvorschläge an die konkrete Regelrevision, Auswahl und Textgrundlage. Freigabe und Übergabe bleiben ausschliesslich im zentralen Kontaktweg. Lokale Migration: `20261225221825_crm_campaigns.sql`; Bedienung und Abnahmegrenzen: [Kundenkampagnen](crm-kampagnen.md).

## Öffentliche Kundenlinks

`20261225221832_crm_public_internal_guard.sql` prüft vor Erstellung und jedem öffentlichen Lesen/Schreiben beide internen Auftragskennzeichen sowie die aktuelle eindeutige Kunden-, Fahrzeug- und Halterbindung. Bereits festgestellte interne oder Halteränderungen entwerten ausstehende Links auch bei A→B→A. Gültige normale Altlinks behalten ihre bisherige 14-teilige Planbasis; historische interne Dokumente werden nicht überschrieben. Der [Gegenprüfbericht](crm-unabhaengige-pruefung.md) beschreibt die lokalen Upgrade- und Berechtigungsfälle.

Private Archivdaten werden nur in der aktiven identischen Admin-Sitzung angeboten. Ein bekannter Rollen-, Benutzer-, Garagen- oder Betriebsartwechsel entwertet auch bereits erzeugte lokale Download-URLs. Eine späte ZIP-Antwort wird vor der Anzeige erneut geprüft.
