# Projektstand und nächste Schritte

**Fahrzeugausweis · in Prüfung am 27. Dezember 2026**

[Ausweis scannen](werkstatt.md#fahrzeugausweis-scannen) ergänzt den Datenabgleich, die Haftpflichtversicherung, das Originalarchiv und die Übergabe vom iPhone an den PC. Treibstoff: bestätigter Vorschlag aus Typbezeichnung oder gleicher Typengenehmigung im CRM; bei Zweifeln manuelle Auswahl. Policennummer bleibt manuell.

**Werkstatt und Terminplanung W-05 · zur Veröffentlichung freigegeben am 30. Dezember 2026**

Bei [mehrtägigen Aufträgen](werkstatt.md#mehrtägige-aufträge) kann der Kundendienst pro Arbeitstag Beginn, Dauer und Tätigkeit erfassen. Kalender, Tagesliste, Mechanikeransicht und freie Zeiten berücksichtigen dieselbe Aufteilung. Das Fahrzeug bleibt bis zur Abholung belegt. Keine automatische Änderung bestehender Aufträge. Die [Prüfung mit zwei Anmeldungen](../tests/einsatzplan-browser.py) deckt die Verteilung von sechs Stunden auf drei Tage, Neuladen, Stempeln und Pausieren ab. Das optionale Feld im Auftragsdokument erfordert keine Migration. Die Prüfung öffentlicher Terminlinks bleibt unverändert.

[GitHub bestätigte die Auslieferung von W-05 am 30. Dezember 2026.](https://github.com/autohelfer/autohelfer/actions/runs/52648280077)

**Werkstatt und Terminplanung W-07 · zur Veröffentlichung freigegeben am 1. Januar 2027**

[Werkstatt im Blick](werkstatt.md#werkstatt-im-blick) bündelt Abholrisiken, Wartezeiten und blockierte Arbeiten unter **Heute**. Angezeigt werden die nächste gefährdete Abholung, das Fahrzeug, die Zuteilung und der Grund. Die Übersicht übernimmt die vorhandenen Prognosen und ändert weder die Planungsreihenfolge noch die Aufträge.

**Werkstatt und Terminplanung W-06 · [Auslieferung bestätigt](https://github.com/autohelfer/autohelfer/actions/runs/53046638029)**

[Anwesenheit und Werkstatteinsatz](werkstatt.md#anwesenheit-und-werkstatteinsatz) lassen sich pro Person und Wochentag trennen. Kalender, Schnelltermin, Werkstattlücken, Offerten, Abholprognose und Terminlinks berücksichtigen den Einsatz. Ohne Zeitfenster bleiben bisherige Tagesstunden zeitlich flexibel. Die [Datenbankmigration](../supabase/migrations/20261230233706_workshop_hours.sql) ist installiert. Terminlinks und Umteilungen prüfen die neuen Einsatzzeiten.

**Werkstatt und Terminplanung W-01 bis W-04 · [Auslieferung bestätigt](https://github.com/autohelfer/autohelfer/actions/runs/52435330072)**

Die [Werkstatt](werkstatt.md#restzeit-melden) kann die Restzeit einer laufenden Arbeit melden. Bei ungeklärtem Überzug sperren Schnelltermin und Lückensuche die betroffene Person für weitere Vorschläge am selben Tag. Die [Abholplanung](werkstatt.md#termin-im-kalender) berücksichtigt zehn Minuten Abschluss, Mittagspause und den nächsten Einsatz. Die Vorbereitung für morgen prüft Ankunft, Dauer und Zuteilung einzeln. Der Kundendienst sieht ab zehn Minuten bestätigter Wartezeit einen Hinweis bis zum Arbeitsbeginn.

Lokale [Prüffälle](werkstatt.md#prüffälle-für-änderungen) mit synthetischen Daten umfassen die Übernahme der vorgeschlagenen Zeiten, den Abgleich zwischen Werkstatt und Kundendienst, die Eingabefelder im Morgencheck und die Wartegrenze. Bestanden sind 1’065 automatische Tests, zehn SQL-Prüfungen und 21 ausgewählte Browserprogramme in Chromium. Keine Veröffentlichung und keine Datenbankmigration.

**Kundendaten am Empfang · in Prüfung am 1. Januar 2027**

Auf Basis von `fecf2b6` vergleicht das [Kundenformular](werkstatt.md#kontaktdaten-und-dubletten-prüfen) vollständige Telefonnummern mit Landesvorwahl sowie Kontakt-, Firmen- und Rechnungsadressen. Änderungen an anderen Feldern lassen bestehende ungültige Kontaktdaten unverändert. Ändert sich die Trefferliste während der Bestätigung, bleibt das Formular zur erneuten Prüfung offen. Es gibt keine automatische Zusammenführung.

Vor der Übergabe von E-Mail- oder WhatsApp-Entwürfen prüfen die Kundenansichten und [Rechnungswege](teile-und-finanzen.md#empfänger-und-kontaktsperren) aktuelle Sperren für Person und Ziel. Der Einlagerungsschein prüft zusätzlich die Fahrzeugzuordnung und den Lagerstand. Fehlt der Rechnungsabgleich, bleibt der Entwurf bis zum erfolgreichen Abgleich gesperrt. Die Prüfung verwendet die bestehenden Adminrechte und Datenbankfunktionen.

Auf `ab42ae1` mit Basis `fcf62eb` konnte trotz zweier Vorprüfungen ein Mahnungsentwurf nach einem STOP am zweiten Arbeitsplatz geöffnet werden. Im Arbeitszweig vergleicht der Server abschliessend Kunde, Ziel und Kanal mit den beiden Sperrquellen im selben Lesestand wie die Revisionen von Werkstatt, Rechnung, Profil und Einlagerung. Die App verwirft abweichende Antworten. Die neue Migration `20270102071938_customer_draft_check.sql` benötigt eine separate Backend-Abnahme. Ohne sie bleiben diese Entwürfe gesperrt.

Die isolierte Probe sperrt einen vor dieser gemeinsamen Prüfung bestätigten STOP aus beiden Quellen. Wird die Antwort anschliessend zurückgehalten und trifft ein neuer STOP ohne rechtzeitige Meldung ein, kann sich ein Entwurf noch öffnen. Der verbindliche Prüfzeitpunkt, die unabhängige Gegenprüfung und die Geräteabnahme bleiben offen. Keine Auslieferung.

Das Formular stoppt bei zwei Landesvorwahlen in einer eingefügten Nummer. Lange, gegliederte Nummern behalten alle Ziffern. Das gilt für Telefon, Mobile und die Nummer der Ansprechperson. Die gespeicherte Vorwahl folgt der eingefügten internationalen Nummer. Bei der Bearbeitung bleibt ein widersprüchlicher Altwert erhalten, wenn Du nur den Ort änderst.

In der vorherigen Fassung vom 31. Dezember bestanden 1’096 Fachtests, zehn SQL-Prüfungen und alle 83 Browserprogramme in Chromium. Beim ersten Durchlauf wählte der [Kontakttest](../tests/contact-review-browser.py) vor dem sichtbaren Abschluss des Speicherns erneut aus. Er wartet nun auf die Bestätigung und prüft die Sperre vor der erneuten Auswahl. Der Test mit verzögerter Rückmeldung und der vollständige Neulauf bestanden. Die Freigaberegel blieb unverändert.

[Kundenformular und Entwürfe](../tests/customer-quality-browser.py) sowie [Kundenart und Arbeitsrabatt](../tests/customer-guard-browser.py) wurden mit synthetischen Daten bei 390, 768 und 1’440 Pixeln geprüft. In WebKitGTK 2.52.6 bestanden ergänzend 60 Kontrollen zu Kontakt, Termin und Offerte bei simulierten Breiten von 320 bis 1’440 Pixeln. Für die aktuelle Fassung sind Playwright-WebKit, die Gesamtprüfung, die unabhängige Fachprüfung und die Geräteabnahme separat zu belegen.

Nach dem Abgleich mit Rechnungsversand und Zeitaufteilung bestanden 793 lokale Fachtests, darunter 114 gezielte Kontrollen, und 52 Prüfungen des parallelen Ablaufs. Die [Versandtests](../tests/contact-adapters.test.cjs) prüfen unter anderem zwischenzeitliche Teilzahlungen, abweichende Empfänger, Sperren bei identischen Zielen und die Trennung zwischen einem Hinweis auf den Restbetrag und dem bestätigten Versand der Rechnung. Die Auftragsprüfung führt die beiden Kundenprogramme zusätzlich in Playwright-WebKit aus. Für den gezielten Aufruf im vorhandenen Prüflauf dienen `CUSTOMER_QUALITY_WEBKIT=1` und `CUSTOMER_GUARD_WEBKIT=1`. Browserbreiten simulieren die Anzeige. Keine Änderung am Datenbankschema.

**Intelligente Werkstattauslastung · zur Veröffentlichung freigegeben am 27. Dezember 2026**

[Werkstatt füllen](werkstatt.md#werkstatt-füllen) verbindet freie Zeit pro Mechaniker mit Service, MFK, Reifenersatz und Offerten. Startseite, Geschäftsführer in der Kugel und Absagehinweis öffnen dieselbe Auswahl. Neue Kontakte und Terminübernahmen erfordern eine manuelle Entscheidung.

[Gesamtlauf](https://github.com/autohelfer/autohelfer/actions/runs/52117639289) mit 1’015 bestandenen Tests, zehn zusätzlichen SQL-Prüfungen und 73 Browserprogrammen. Nach Korrektur der Terminauswahl hat [WebKit](https://github.com/autohelfer/autohelfer/actions/runs/52117653781) die Simulation in vier Breiten sowie den Absagetest bestanden. Keine echte Kundenübergabe oder Terminbuchung. Die Bedienung auf einem physischen iPhone bleibt zu erproben.

**Reifenscanner · zur Veröffentlichung freigegeben am 27. Dezember 2026**

[Reifen scannen](werkstatt.md#reifen-scannen) ist im laufenden Auftrag und bei der Einlagerung integriert. Die Bilderkennung läuft auf dem Gerät. Der Mechaniker bestätigt die Beschriftung und misst das Profil separat. Echte iPhone-Kameras und der Werkstattbetrieb unter wechselnden Lichtverhältnissen sind noch zu erproben.

[Gesamtlauf](https://github.com/autohelfer/autohelfer/actions/runs/52111192208) mit 988 bestandenen Tests, zehn weiteren SQL-Prüfungen und allen 70 Browserprogrammen. Der lokale Bildtest lief zusätzlich in [WebKit](https://github.com/autohelfer/autohelfer/actions/runs/52111366433) mit simulierter mobiler Ansicht. Migration `20261227131406_tire_scan` eingespielt. Zugriffsrechte, Einbindung in beide Abläufe und Auswertung eines synthetischen Radsatzes geprüft.

**Zeitwahl im Schnelltermin · privat vorbereitet am 31. Dezember 2026**

Im [Schnelltermin](werkstatt.md#termin-im-kalender) kann der Kundendienst eine freie Zeit am Vormittag und eine am Nachmittag anbieten. Bei der Wahl einer anderen Zeit wird die berechnete Abholung angepasst. Eine von Hand erfasste Abholung und eine manuell gesetzte Dauer bleiben erhalten. Das gewählte Fahrzeug erscheint auf allen Bildschirmgrössen in einer kompakten Zeile mit **Ändern**.

Der [Browsertest zur Zeitwahl](../tests/schnelltermin-zeitwahl-browser.py) prüft mit Beispieldaten auch den Wechsel über Nacht, die feste Abholung und das erneute Laden. Der [Test der Arbeitsdauer](../tests/learn-time-browser.py) prüft die getrennte Übernahme von Dauer und Uhrzeit. Die Änderung braucht keine Datenbankmigration.

**Termin und Ersatzwagen verschieben · lokal geprüft am 31. Dezember 2026**

Unter [Termin verschieben](werkstatt.md#termin-verschieben) lassen sich Ankunft und Abholung vor der Fahrzeugannahme gemeinsam ändern. Der Dialog prüft feste Werkstattzeiten und sperrt eine mehrdeutige Zuteilung. Die Prüfung schliesst den Rückgabetag ein. Wo der bisherige Wagen belegt ist, wählt der Kundendienst einen freien Wagen. Auch bei direkter Bearbeitung im Auftrag wandern Abholtag und geplante Einsätze mit. Die Prüfung auf offene Terminlinks gilt auch ohne Ersatzwagen. Bereits erfasste Ausgaben bleiben im Wagenbuch.

[Lokale Datenbanktests](../tests/termin-verschieben.test.mjs) prüfen unter anderem Garagentrennung, Betriebsarten, konkurrierende Änderungen und Rücknahme bei Fehlern. Der [Browsertest](../tests/termin-verschieben-browser.py) prüft mit Beispieldaten auf simulierten 390, 820 und 1255 Pixeln die Wagenwahl, Abbruch, mehrtägige Einsätze, Antwortverlust und erneutes Laden. Die [Migration](../supabase/migrations/20261231221416_move_loaner.sql) wurde installiert. Funktionsinhalte, Rechte und die Prüfung verknüpfter Reservationen wurden abgeglichen. Die Oberfläche folgt mit der App-Freigabe.

**Auftragsbearbeitung · 1. Januar 2027**

Der Auftragseditor fasst eindeutige, verfügbare Zuteilungen zusammen. Konflikte führen über **Prüfen** zur Planung. Unter Arbeit und Material lässt sich das Auftragstotal aufschlüsseln.

**Material im Kalender · zur Veröffentlichung freigegeben am 31. Dezember 2026**

Die [Tagesliste](werkstatt.md#termin-im-kalender) trennt Material, Arbeit und Abholprognose. Der Materialstatus öffnet direkt die vorhandene Planung. Der [Kalendertest](../tests/kalender-browser.py) prüft unter anderem Bestellfristen, Teillieferungen, unklare Zuordnungen und das Öffnen ohne Änderung des Auftrags.

**Kalender · zur Veröffentlichung freigegeben am 29. Dezember 2026**

Im [Kalender](werkstatt.md#termin-im-kalender) bleiben Datum, Tageswechsel und **+ Termin** beim Scrollen sichtbar. Die Tagesliste trennt die vereinbarte Abholung von der geschätzten Fertigstellung. Offene Prüfungen sind direkt erreichbar. Unter **Mehr** stehen zusätzliche Filter, Absenzen und weitere Aktionen.

**Versandtag und Auftragsabgleich**

Die [Versandhistorie](teile-und-finanzen.md#rechnung-per-e-mail-vorbereiten) zeigt den Schweizer Kalendertag. Bei der Anmeldung lädt der Browser den Werkstattstand nach der Nummernreservation. Die [Regressionstests](../tests/versand-sync.test.mjs) prüfen den Tageswechsel, den Sitzungswechsel und die Planrevision in der Warteschlange.

**Rechnungsversand, Kostendach und Rückrufe · gemeinsam zur Veröffentlichung freigegeben am 31. Dezember 2026**

Der Empfang kann eine [Rechnung mit QR-Zahlteil als E-Mail vorbereiten](teile-und-finanzen.md#rechnung-per-e-mail-vorbereiten). Bei Teilzahlungen nennt der Entwurf die bereits geleistete Zahlung und den Restbetrag ohne ursprünglichen QR-Zahlteil. Der Versand bleibt manuell. Im [Annahmeprotokoll](werkstatt.md) lässt sich eine Zusatzarbeit mit der aktuell bestätigten Voll- oder Teilfreigabe beziehungsweise einem manuell geprüften Betrag gegen das Kostendach rechnen. Bei Überschreitung öffnet sich auf Wunsch ein Rückrufentwurf. [Rückrufe](produkt.md) mit optionaler Schweizer Uhrzeit erscheinen bei Fälligkeit in **Heute**. Nach einem erfolglosen Anruf wird derselbe Eintrag verschoben.

Der Termin wird in der [gemeinsamen Rückrufnotiz](datenmodell.md#fällige-rückrufe) gespeichert. Die bisherigen Zugriffsrechte bleiben bestehen. Die Anwendung versendet keine Nachricht von selbst und startet keinen Anruf. Öffnet die Mail-App die EML-Datei nur als Vorschau, PDF separat laden und selbst anhängen.

**Erinnerungen am Empfang · zur Veröffentlichung freigegeben am 1. Januar 2027**

[Heute](crm-kontaktpruefung.md#fällige-hinweise-unter-heute) führt Admins direkt zum fälligen Fall mit Person, Fahrzeug, Grund und Datum. Die bisherigen Prüfungen, Zurückstellungen und der persönliche Versand bleiben erhalten. Offerten und Rechnungen nutzen die bestehenden Listen. Die [Fachprüfung](../tests/empfang-hinweise.test.cjs) und der [lokale Browsertest](../tests/empfang-hinweise-browser.py) verwenden erfundene Fälle. Keine neue Datenbankfunktion.

**Offertennachverfolgung · zur Veröffentlichung freigegeben am 26. Dezember 2026**

[Offerten nachfassen](teile-und-finanzen.md#offerten-nachfassen) verbindet bestätigten Versand, Terminprüfung, Kontaktverlauf, Rückrufe, Reifenverkauf und Kundenentscheid. Versand und Buchung bleiben manuell. Die [Gesamtprüfung](https://github.com/autohelfer/autohelfer/actions/runs/52019459920) bestand mit 969 Fachtests, 10 weiteren SQL-Fällen und 68 Browserprogrammen. Der erste Lauf stoppte während eines Datenabgleichs in der Fahrzeugaktenprüfung. Der Test wartet nun auf den Abgleich und kontrolliert genau einen Schreibaufruf. Geräte und Nachrichtenübergaben wurden simuliert. Die Migration `20261226230112_quote_followups.sql` ist eingespielt und die Zugriffstrennung geprüft.

**Mechanikeransicht · 1. Januar 2027**

Im [laufenden Auftrag](werkstatt.md#arbeit-und-zeit) steht «Pause» neben der Uhr. Rückfragen und Material sind direkt erreichbar. Bei laufender Uhr bleiben alle vier Angaben zur Restzeit verfügbar. Der Abschluss steht unter den Kontrollen und benennt den nächsten Schritt. Der [Bedienungstest](../tests/mechanikeransicht-browser.py) prüft mit Beispieldaten unter anderem den Schutz offener Eingaben, die Wahl beim Teileeinbau und die Meldung zur Abnahme.

**Margenkontrolle · zur Veröffentlichung freigegeben am 26. Dezember 2026**

[Marge prüfen](teile-und-finanzen.md#marge-prüfen) ergänzt Offerte, Auftrag, Rechnungsentwurf und die CHF-Vorschau von AUTEON. Einzelkosten bleiben flüchtig. Die [Gesamtprüfung](https://github.com/autohelfer/autohelfer/actions/runs/52010266111) bestand mit 935 Fachtests, 10 zusätzlichen SQL-Fällen und 67 Browserprogrammen. Alle Daten stammen aus der Testumgebung. Bildschirmgrössen wurden simuliert. Die [Datenbankerweiterung](../supabase/migrations/20261226215540_margin_targets.sql) ist eingespielt. Die Tabelle hat keine voreingestellten Zielwerte. Die Zugriffsrechte und die Trennung der Betriebsarten wurden geprüft.

**Retouren und freiwillige Rechnungsprüfung · freigegeben am 26. Dezember 2026**

Unter [Teile und Finanzen](teile-und-finanzen.md#retouren-und-gutschriften) sind die manuelle Erfassung, Teilgutschriften, Rücknahmen und die vier freiwilligen Rechnungsvorschläge beschrieben. Die [Gesamtprüfung mit synthetischen Daten](https://github.com/autohelfer/autohelfer/actions/runs/52005336822) bestand mit 925 Fachtests, 10 zusätzlichen SQL-Fällen und 67 Browserprogrammen, einschliesslich [Retouren](../tests/supplier-returns-browser.py) und [Rechnungsprüfung](../tests/preflight-browser.py). Die [Datenbankerweiterung](../supabase/migrations/20261226205732_supplier_returns.sql) ist eingespielt. Der Dateiname entspricht dem Eintrag im Migrationsjournal. Inhalt und Ausführungsreihenfolge sind unverändert. Die internen Tabellen erlauben keine direkten Lese- und Schreibzugriffe aus der App. Für den Zugriff prüft die Datenbankfunktion die aktive Adminrolle und den Betrieb. Die Bildschirmgrössen wurden simuliert.

**Sechs Verbesserungen im Garagenalltag · freigegeben am 26. Dezember 2026**

Der [Abnahmebericht](crm-alltag-verbesserungen.md) vergleicht den bisherigen Stand mit der mobilen Eingabe, der Terminplanung, den Warnungen im Auftrag und vor der Rechnung, den Tagesaufgaben, fünf Sprachabläufen und dem vorbereiteten Morgenlauf. Am 26. Dezember 2026 bestand der Programmstand `3e0d867` die Gesamtprüfung mit 913 Fachtests, zehn zusätzlichen SQL-Fällen und 66 Browserprogrammen. Die [zusätzliche Migration](../supabase/migrations/20261226013550_crm_contact_scheduler.sql) ist eingespielt. Bei der Einrichtung wurde genau ein aktiver Zeitplan für die Vorbereitung ab 06.00 Uhr Schweizer Zeit nachgewiesen. Der erste erfolgreiche Morgenlauf ist gesondert im [Betrieb](betrieb.md#zeitplan-für-den-kontaktvorschlag) zu kontrollieren. Es erfolgt kein automatischer Versand.

**Veröffentlichter Zwischenstand [faa57e5](https://github.com/autohelfer/autohelfer/commit/faa57e576354bafcf71f28cb0e9f105391c8ca89)** · Im Schnelltermin bleibt das Arbeitsfeld beim Wechsel von der Suche und beim mehrzeiligen Schreiben im sichtbaren Formularbereich. Auf Touchgeräten dient die native Zeitauswahl für Ankunft und Abholung. Kalender und Auftragsübersicht vermeiden eine doppelte Anzeige derselben internen Arbeit. Die gespeicherten Aufträge bleiben unverändert. [Tastaturbereich und Zeitauswahl](../tests/schnellplan-browser.py) sowie [interne Auftragskarten](../tests/appearance-browser.py) werden mit synthetischen Daten geprüft. Die Tastaturfläche ist simuliert. Die Nachprüfung auf einem echten iPhone steht aus.

**Freigegebener CRM-Stand vom 25. Dezember 2026** · [Geprüfte Version](https://github.com/autohelfer/autohelfer/commit/fc9fa708be5cc8bdb2c231f6801f24964d57f301)

Die sieben CRM-Aufträge sind im Code und in der automatisierten Abnahme bearbeitet. `python3 tools/check.py full` besteht mit 888 Fachtests, zehn SQL-Zusatzfällen und 64 Browserprogrammen. Die fünf Migrationen sind eingespielt. Ihre Dateinamen entsprechen den Versionen im Migrationsjournal. Die SQL-Inhalte sind unverändert. Echte Geräte und Mitarbeiter-Praxis bleiben offen. Details und Vergleich: [Abnahmebericht](crm-abnahmebericht.md); [Aufgabenblatt](crm-praxistest.md).

**Fachlicher Ausgangsstand vom 24. Dezember 2026** · [Quellstand 0e1e7829](https://github.com/autohelfer/autohelfer/commit/0e1e7829e78b6d8cb4431b92420fde4a4ba3441c) · [erfolgreicher GitHub-Pages-Lauf](https://github.com/autohelfer/autohelfer/actions/runs/51507737223)

Vor dem nächsten Auftrag den aktuellen Branch vergleichen. Dieser Abschnitt dokumentiert einen überprüfbaren Ausgangspunkt. Ob eine bestimmte Garage etwas nutzen darf, hängt zusätzlich von Profil, Einstellungen, Datenbank und externen Freischaltungen ab.

## Was bereits vorliegt

| Bereich | Nachweis im Projekt | Wichtige Grenze |
| --- | --- | --- |
| Kalender, Schnelltermin, Mechaniker und Ersatzwagen | [Werkstatt](werkstatt.md), [Planungstest](../tests/schnellplan-browser.py) | Offener Gasttermin bleibt bis zur Zuordnung eingeschränkt. |
| Auftragsmaske, Annahme und Zeit | [Auftragseditor](../tests/auftrag-editor-browser.py), [zwei Geräte](../tests/workshop-browser.py) | Eintreffen, Arbeitsbeginn, interne Abnahme und Kundenfreigabe sind verschiedene Ereignisse. |
| Radsätze, Kontrolle und Verkauf | [Erstkontrolle](../tests/mounted-inspection.test.mjs), [Wechsel](../tests/reifenwechsel.test.mjs) | Eine Nummer wird erstmals bei der Einlagerung vergeben und bleibt am Satz. |
| Teile, Offerten und Kundenauswahl | [Material bis Einbau](teile-und-finanzen.md), [Teilefreigabe](../tests/parts-release-browser.py) | Portalübernahme, Bestellung, Wareneingang und Einbau bleiben getrennt. |
| Rechnungen, Mahnungen und Archiv | [Finanztests](../tests/review-finance.test.cjs), [Archiv](../tests/archive-browser.py) | Historische Beträge und Referenzen erhalten, Zahlungsstatus gesondert prüfen. |
| Dashboard, Verkauf und Assistenz | [Produktabläufe](produkt.md), [Verkauf](../tests/sales.test.mjs), [Intelligence](../tests/intelligence-browser.py) | Ein Vorschlag ist keine Einwilligung zu einer Kontaktaufnahme. |
| Betriebsarten und Pilot | [Zugriff und Daten](datenmodell.md), [Betriebsarten](../tests/operation-scope.test.mjs), [Pilot](../tests/pilots.test.mjs) | Die Codex-Einrichtung verändert keinen Datenbestand. |

Die letzte fachliche Überarbeitung enthält [47 Korrekturen und 12 Nachbesserungen](regressionen.md). Der Commit verzeichnet 598 Einzeltests, 54 Browserprogramme und 10 zusätzliche Datenbankfälle. Diese Zahlen beschreiben diesen Stand. Bei einem neuen Lauf die dann tatsächlich vorhandenen Tests zählen. Die geprüfte Kette endet hier mit [20261224041647_crm_review_47.sql](../supabase/migrations/20261224041647_crm_review_47.sql).

## Früherer fachlicher Abgleich · Reifen im Schnelltermin

Die folgende Vorgabe ist im Entwicklungszweig umgesetzt und mit den übrigen CRM-Abläufen geprüft. Sie beschreibt den ursprünglichen Abgleich; der aktuelle Bedienweg und die Einstellungszeiten stehen im [Werkstatthandbuch](werkstatt.md).

**Stand im genannten Commit.** `stTireHTML` zeigt die Felder «Welcher Satz?», «Was montieren?», «Demontierter Satz» und «Neue Reifen». Zusatzzeit und Berechnung lassen sich aufklappen. `stTireCalc` berechnet die Dauer. `stTireStock` ermittelt aus eindeutigem Bestand einen Satz oder verlangt eine Prüfung. Die kompaktere Bedienung aus dem Entwurf ist in diesem Stand noch offen. Vor der Umsetzung prüfen, was seit diesem Commit bereits geändert wurde.

**Gewünschter Ablauf.** Die häufigen Entscheidungen sollen direkt sichtbar sein. Die Arbeit «Radwechsel» oder «Reifenwechsel» wählen, bei Bedarf die Frage «Welchen Satz montieren?» beantworten und Auswuchten direkt ändern. Seltenere Angaben unter «Reifenoptionen» aufklappen. Dauer und Termin bleiben im Blick. Der Entwurf ist eine Bedienvorgabe. Die fachlichen Berechnungen im aktuellen CRM bleiben massgeblich, solange keine andere Berechnung beauftragt ist.

| Prüfsituation | Abnahmekriterium für den Entwurf |
| --- | --- |
| Genau ein passender Satz | Saison und Nummer klar erkennbar, mitgebrachter Satz bleibt wählbar. Unsichere Zuordnungen verlangen eine Prüfung. |
| Kein passender Satz | «Kunde bringt mit» ist ohne Auswahl eines Lagerplatzes möglich. Keine erfundene Bereitstellung. |
| Sommer und Winter eingelagert | Beide Sätze eindeutig unterscheidbar, bewusste Wahl. Planung, Bereitstellung und Wechsel verwenden denselben Satz. |
| Auswuchten | Änderung wirkt genau einmal mit den geltenden Einstellungszeiten auf den Vorschlag. Eine manuell gesetzte Dauer bleibt geschützt. |
| Weitere Optionen | Ziel des demontierten Satzes, Bedarf an neuen Reifen, Zusatzzeit und optionale Felgengrösse bleiben erreichbar. Bestehende Werte beim Auf- und Zuklappen erhalten. |
| Fahrzeugwechsel oder aktuelle Änderung am Lager | Vorherige Auswahl erneut prüfen. Keine Übernahme fremder Räder. |
| Wartekunde, Ersatzwagen, Mechaniker | Buchungsregeln, Kapazitätsanzeige und Umteilung bleiben erhalten. Keine Doppelbelegung über den Kundenlink. |
| Speichern oder Abbrechen | Nur der bestätigte Termin wird gespeichert. Keine Lagerbewegung, Bestellung oder Rechnung. Bei Abbruch Eingaben schützen. |

**Technischer Einstieg** · `stRender`, `stTireHTML`, `stTireBind`, `stTireUpdate`, `stRlRefresh`, `stTireCheck`, `stSave` und `rlWorkPlan` in [index.html](../index.html). Den älteren Block `stSpeichern` von der aktuellen Aufrufkette unterscheiden. Die vorhandenen Fälle [Reifenplanung](../tests/reifenplanung-browser.py), [Gäste](../tests/schnelltermin-gast.test.cjs), [Mechaniker](../tests/schnelltermin-mechaniker.test.cjs) und [Tarife](../tests/schnelltarife.test.mjs) gemeinsam prüfen.

## Weitere Entscheidungen bei Bedarf

- **Teileschnittstellen.** Vor Erweiterungen klären, welche Portalvorgänge zulässig sind. Für eine mögliche OrderBridge-Anbindung zuerst den unterstützten Datenumfang und die Zuordnung zum bestehenden Auftrag bestimmen. Manuelle Bestätigung und Schutz vor Doppelbestellungen erhalten.
- **Geräte und Unterbrechungen.** Bei einer Änderung an Kamera, Sprache, Tastatur oder Druck gezielt auf echten Geräten prüfen. Mit ausstehender Synchronisation und einem zweiten Gerät testen. Vollständige Offlinefähigkeit ist nicht belegt.
- **Neue Installationen.** Vor dem Aufbau einer neuen Supabase-Umgebung die benötigten Basistabellen, Profilanlage, Rollen und Dienste separat erfassen und in einer leeren Testumgebung nachweisen. Der lokale Datenbanktest stellt einen Teil dieser Voraussetzungen selbst bereit.

Dies sind Prüf- und Entscheidungspunkte. Sie lösen keine Arbeiten oder Veröffentlichungen aus. Die historische Planung aus [Juli](../KAMPFPLAN.md) vor einer Wiederaufnahme gegen den Code abgleichen. Beispielsweise sind gemeinsamer Werkstattbestand, Echtzeitmeldungen und rollenbezogene Ansichten inzwischen vorhanden.

## Pflege bei der nächsten Änderung

Halte bei einer fachlichen Änderung Datum und Ausgangscommit, die geänderte Bedienung, die betroffenen Datenbereiche und die tatsächlichen Prüfergebnisse fest. Verschiebe erledigte Punkte aus den offenen Abschnitten. Verweise nach der Veröffentlichung auf den passenden Commit und den Auslieferungsnachweis. Geschäftszahlen, private Gesprächsverläufe, Originalbelege und Kundendaten bleiben ausserhalb dieses Dokuments.

## CRM-Überarbeitung · noch nicht veröffentlicht

Die sieben Aufträge vom 25. Dezember 2026 liegen auf `codex/crm-garagenalltag-20261225`. Der [Arbeitsstand mit tatsächlichen Prüfungen](crm-alltag-arbeitsstand.md) und der [kurze Abschlussbericht](crm-abnahmebericht.md) trennen Umsetzung, automatisierte Abnahme und noch offene echte Praxisversuche. Daraus folgt keine Freigabe für die produktive Anwendung. Kein Push, Merge, Deployment oder produktive Migration.

## Lokale Assistenz · 29.12.2026

Die [Fahrzeugfilter und Auftragsvorlagen](werkstatt.md#kunden-und-fahrzeuge), [Rechnungsbegleittexte](teile-und-finanzen.md#rechnung-erstellen), Fragen zum Nachfassen und die Kurzfassung der Teamübergabe laufen ohne externen Textdienst. Die Diagnose bietet Prüflisten. Freie Antworten, individuelle Diagnosen sowie Schätzungen zu Dringlichkeit und Reparaturkosten entfallen. Spracheingabe und manuelle Offerten bleiben erhalten.

Lokal mit Testdaten geprüft, einschliesslich Berechtigungen, Betriebswechsel und simulierter Spracheingabe. Die [Freigabe und Auslieferung](parallel/README.md#4-einzeln-freigeben) sind am jeweiligen Prüfstand nachvollziehbar. Die Simulation deckt echte Mobilgeräte und Mikrofone nur teilweise ab.

## Selbstlernende Arbeitszeiten · 27.12.2026

Erweiterung des bestehenden L5-Werkstattlernmoduls auf Grundlage des getesteten Scanner-Commits `9995832308ea19df0bd7814f877889f640a2b946`. Gepufferter Vorschlag im Schnelltermin, optional mechanikerspezifisch, manuelle Dauer hat Vorrang; drei lokale Auswertungen in der Kugel. Keine neue Tabelle oder Migration. Neue automatisierte Tests: `learn-time.test.cjs` und `learn-time-browser.py`. Veröffentlichung erst nach vollständiger Abnahme.

**Punkt 11 · Fahrzeugausweis · Bildprüfung und Feldauswahl zur Veröffentlichung freigegeben**

Die Bildprüfung gibt vor der PC-Übergabe und beim direkten Scan Hinweise zu Auflösung, Schärfe, Licht und möglichen Reflexionen. Unsichere Werte werden einzeln geprüft. [Die Browserprüfung](../tests/registration-ocr-browser.py) nutzt einen künstlichen Schweizer Musterausweis als Foto und PDF. Die Zuverlässigkeit bei echten Aufnahmen und die Erfassungsdauer sind damit noch nicht belegt.

**Punkt 9 · Zeitprüfung beim Abschluss zur Veröffentlichung freigegeben**

Bei der Fertigmeldung zeigt die [Zeitaufteilung](werkstatt.md#zeit-aufteilen) die eigene Arbeitszeit und bereits markierte Zusatzarbeiten. Nach Bestätigung werden der normale Auftragsstatus und die Anteile zusammen gespeichert. Beim Radwechsel bleibt der separate Lagerentscheid erhalten. Das Diktat bleibt bis zur Bestätigung korrigierbar. Keine neue Migration.

**Lernzeiten und Zeitaufteilung**

Der [Schnelltermin](werkstatt.md#selbstlernende-arbeitszeiten-im-schnelltermin) erklärt bisherige Planung, typische Stempelzeit und Reserve. Nur die Geschäftsleitung kann die verrechnete Zeit und die einzelnen Vergleichsaufträge im Schnelltermin oder über die Kugel einsehen. Erkennbar gemischte Arbeiten ohne eindeutige Zuordnung werden ausgeschlossen. Die Werkstatt kann einen Zeitblock nachträglich aufteilen und bestätigt die Zuordnung selbst. Die ergänzten Tests verwenden synthetische Aufträge und Rechnungen. Keine Migration oder automatische Änderung bestehender Daten.

Die Werkstatt kann die [Zeit einer Zusatzarbeit](werkstatt.md#zeit-aufteilen) direkt markieren oder die eigenen Zeiten bis zur Freigabe nachträglich aufteilen. Bildtasten, Minutenwahl und korrigierbares Diktat stehen im Dialog auf Deutsch, Italienisch, Französisch und Englisch bereit. Der Lernwert berücksichtigt nur den verbleibenden Hauptanteil. Die ursprünglichen Stempel bleiben unverändert. Lokale Prüfungen mit Testdaten in `zeit-aufteilen.test.cjs` und `zeit-aufteilen-browser.py` simulieren die Spracheingabe.

## Intelligentes Frühwarnsystem · 27.12.2026

Auf Basis des produktiv bestätigten Arbeitszeiten-Commits `612bbc0ff7723c91a2649ac8867b8e648931c85c`: Abholprognose im Tagesplan und der klassischen Tagesansicht, Warnbereich auf der Startseite, Abfrage in der Kugel und bearbeitbarer Nachrichtenentwurf im bestehenden Kontaktprozess. Kein neuer Server-Schreibweg und keine Migration. Tests: `delay-warning.test.cjs` sowie `delay-warning-browser.py` mit synthetischen Daten. Veröffentlichung erst nach vollständiger Abnahme.

### Kunden- und Fahrzeugsuche

`ahLookup` arbeitet lokal mit dem geladenen Datenbestand. Kundennummer, Telefon, Kontrollschild und VIN werden ohne Tippfehlertoleranz geprüft. Die Zuordnung nutzt Kunden- und Fahrzeug-ID gemeinsam. Fachfilter und Rechnungsfreigabe bleiben separat. Keine neue Datenhaltung oder Migration. Tests in `tests/crm-lookup.test.cjs` und `tests/crm-lookup-browser.py`.

## Kundenart und Standardrabatt · lokal geprüft am 29.12.2026

Ausgangsstand `de3f1db`. Beim Wechsel der [Kundenart](werkstatt.md#kundenart-und-standardrabatt) fragt das CRM vor dem Entfernen der bisherigen Angaben nach. Privatkarten verwenden keine Firmenansprechperson als Kontaktziel. Das Kundenformular prüft den Standardrabatt auf 0 bis 100 %. Beim Kundenwechsel im Auftrag folgt nur der automatische Rabatt auf neuen Arbeitspositionen dem Kundenstamm. Bestehende Preise und Offerten bleiben erhalten. Keine Migration und keine automatische Bestandskorrektur.

Die lokale Kurzprüfung bestand mit 1’061 Tests einschliesslich der [vier neuen Rabattprüfungen](../tests/customer-guard.test.cjs) und zehn zusätzlichen Datenbankprüfungen. Der [Browsertest](../tests/customer-guard-browser.py) verwendet synthetische Daten und simulierte Bildschirmbreiten von 390, 768 und 1’440 Pixeln. In zwei getrennten Browsersitzungen stoppte ein zwischenzeitlich geänderter Rabatt das Speichern. Nach erneuter Auswahl stimmten alle drei gespeicherten Positionsbeträge mit einer separaten Dezimalrechnung überein. Die Gesamtprüfung umfasst den jeweils aktuellen Hauptzweig einschliesslich der Kalenderänderungen.
