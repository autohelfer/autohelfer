# Sechs Verbesserungen im Garagenalltag

Für einen kleinen Service mit eindeutigem Fahrzeug und freiem Zeitvorschlag braucht es im geöffneten Schnelltermin fünf Eingaben und Auswahlen. Bisher waren es sieben. Im simulierten Tastaturtest blieb das aktive Feld in allen 38 Situationen sichtbar. Bei einem belegten Ersatzwagen bleibt die Eingabe erhalten.

Der Vergleich verwendet den veröffentlichten Stand `faa57e5`, den lokalen Programmstand `3e0d867` auf `codex/garagenalltag-sechs-verbesserungen` und ausschliesslich erfundene Daten. Während dieses Vergleichs blieben die produktive Datenbank und die veröffentlichte App unverändert.

## Was sich ändert

1. Auf dem **iPhone** berücksichtigen Suche und Alltagsformulare die sichtbare Fläche beim Tippen. Die Tastatur kann beim Feldwechsel offen bleiben. Eine bestätigte Fahrzeugwahl lässt sich kompakt kontrollieren und mit «Ändern» wieder öffnen.
2. Der **Schnelltermin** bietet Diktieren direkt bei der Arbeit an. Die Zeitauswahl erklärt freie und belegte Abschnitte und schlägt einen Mechaniker sowie gegebenenfalls die Abholung vor. Im **Kalender** sind Anwesenheit, Planzeit, gestempelte Zeit und Materialhinweise getrennt erkennbar.
3. **Warnungen** berücksichtigen mehrtägige Fahrzeugaufenthalte und Aufträge ohne Arbeitsbeginn. Die Rechnungskontrolle vergleicht Zeit, eingebaute Teile, Mengen, Einzelpreise und Rabatte. Pauschalen, unbekannte Werte und offene Zusagen bleiben zu prüfen. Es wird nichts automatisch nachverrechnet.
4. Unter **Heute** bleibt die nächste Ankunft zuerst sichtbar. Der Kundendienst sieht die Zahl der zugeordneten Fahrzeuge, die Kapazität und direkte Wege zu anstehenden Aufgaben. Eine geänderte Reihenfolge verschiebt die Tastaturauswahl nicht auf einen fremden Auftrag.
5. Die fünf zusätzlichen [Sprachbefehle](produkt.md#intelligence-und-sprachbedienung) führen zur bestehenden Planung, Werkstatt, Tagesprüfung, Kundenauswahl oder Reifenofferte. Änderungen verlangen eine bewusste Auswahl und den bisherigen Speichervorgang.
6. Für **Erinnerungen** richtet eine zusätzliche [Migration](../supabase/migrations/20261226013550_crm_contact_scheduler.sql) bei verfügbarem `pg_cron` die tägliche Vorbereitung ab 06.00 Uhr Schweizer Zeit ein. Die Admin-Freigabe, die manuelle Übergabe und der bestätigte Kontakt bleiben getrennt. Die Einrichtung und der letzte nachgewiesene Lauf sind separat erkennbar.

## Vom Anruf zum gespeicherten Termin

Der lokale Vergleich beginnt bei geöffnetem Schnelltermin für einen festgelegten Arbeitstag. Die Wahl des Kalendertags, einzelne Tastenanschläge und Scrollbewegungen wurden nicht mitgezählt. Jede Eingabe oder Auswahl zählt einmal.

| Teilaufgabe | Bisher | Jetzt |
| --- | --- | --- |
| Kontrollschild eingeben, eindeutigen Treffer und «Kleiner Service» wählen | 3 | 3 |
| Mechaniker, Ankunft und Abholung festlegen | 3 einzelne Eingaben | 1 geprüften Vorschlag übernehmen |
| Termin speichern | 1 | 1 |
| **Total** | **7** | **5** |

Für jede der fünf Breiten wurden zwei getrennte lokale Testgaragen mit demselben Ausgangsbestand verwendet. Nach dem Neuladen stimmten Kunde, Fahrzeug, Arbeit, Datum, Zuteilung, Ankunft um 07.30 Uhr, Abholung um 08.30 Uhr, Dauer, Materialplan und Status überein. Für Montagearbeiten mit mehreren Radsätzen bleibt die eindeutige Satzwahl ein eigener Schritt.

## Sichtbarer Bereich im Vergleich

Für den Bildvergleich gilt in beiden Versionen der synthetische Garagentag vom 28. Dezember 2026. Der Schnelltermin am 30. Dezember hat vier Fahrzeuge zur Auswahl und zwei mögliche Radsätze. In der hellen Ansicht wurde nach der Eingabe «Radwechsel» ab der Bildschirmoberkante gemessen. Der erste Termin auf «Heute» ist die erste Zeile, die zum Auftrag führt. Die Anzahl Schaltflächen im Schnelltermin schliesst sichtbare aufklappbare Abschnitte ein.

| Breite | Arbeitsfeld vorher → jetzt | Schaltflächen vorher → jetzt | Erster Termin vorher → jetzt |
| --- | --- | --- | --- |
| 320 px | 530 → 227 px | 10 → 8 | 216 → 216 px |
| 390 px | 532 → 229 px | 10 → 9 | 223 → 223 px |
| 768 px | 391 → 355 px | 15 → 17 | 217 → 217 px |
| 1024 px | 376 → 346 px | 11 → 11 | 217 → 217 px |
| 1440 px | 391 → 354 px | 15 → 16 | 186 → 170 px |

Auf breiten Bildschirmen werden durch die kürzere Eingabe und die Zeitauswahl teilweise mehr Bedienelemente sichtbar. Der [Bildschirmvergleich](../tests/crm-alltag-browser.py) prüft 44 Ansichten einschliesslich Dunkelmodus und verkleinerter Höhe. Im [Tastaturtest](../tests/mobile-forms-browser.py) war das aktive Feld vorher in 13 von 38 und jetzt in 38 von 38 Situationen sichtbar. Die Aktionsleiste lag vorher in keinem, jetzt in allen 38 Fällen vollständig im sichtbaren Bereich. Die Messungen beziehen sich auf Chromium mit simuliertem sichtbarem Ausschnitt.

## Lokale Abnahme vom 26. Dezember 2026

`python3 tools/check.py full` ist auf dem Programmstand `3e0d867` bestanden. Die Ausführung umfasst die Syntax, 913 bestandene Fachtests ohne Auslassungen, zehn bestandene zusätzliche SQL-Fälle und alle 66 Browserprogramme. Bei den 44 Vergleichsansichten und 48 weiteren Formularansichten wurden weder Seitenfehler noch seitlicher Überlauf festgestellt. Für die Kampagnenprüfung wurde der synthetische Vergleichsbestand nach dem Datumswechsel auf `faa57e5` neu erzeugt und über `AH_CAMPAIGN_BASELINE` bytegenau verglichen. Die [Testanleitung](betrieb.md#kampagnen-lokal-prüfen) beschreibt das Vorgehen.

### Kritische Abläufe

- Bei einem Fahrzeugwechsel auf einen bereits verplanten Wagen bleibt der ursprüngliche Auftrag nach Abbruch samt Unterschrift erhalten. Erst der bestätigte Wechsel entfernt die Unterschrift. Bei einer zwischenzeitlichen Ersatzwagenreservation prüft die zweite Sitzung zuerst die aktuelle Verfügbarkeit.
- Bei einer verzögerten Antwort wurde in der unabhängigen Gegenprüfung eine Lücke entdeckt und im Browser nachgestellt. Änderungen an Wartekunde, Ersatzwagen oder Material während der Prüfung stoppen nun den laufenden Speicherversuch. Der Entwurf bleibt offen.
- Im simulierten Werkstatttag wurden zwei Bremsscheiben und 1,5 Stunden Arbeit in den Rechnungsentwurf übernommen. Abgelehnte Beläge blieben ausgeschlossen. Eine doppelte AUTEON-Übernahme löste keine Bestellung aus und erzeugte keine weitere Position.
- Die fünf Sprachabläufe wurden mit simulierter Erkennung und Text geprüft. Verspätete Antworten nach Abbruch, Änderung auf einem zweiten Gerät oder Wechsel von Rolle, Benutzer oder Fahrzeug änderten keine fremden Aufträge.
- Die Datenbankprüfung umfasst die Übernahme vorhandener Freigaben, die Trennung von Garagen und Rollen, einen Ausfall mit erneutem Versuch, die Zürcher Tagesgrenzen und beide Zeitumstellungen. Die Simulation verwendet einen lokalen Ersatz für den Zeitplan. Es gab keinen echten Versand.

## Geänderte Dateien

Die Bedienabläufe liegen in [index.html](../index.html), [mobile-forms-ui.js](../lib/mobile-forms-ui.js) und [mobile-forms.css](../lib/mobile-forms.css). Die Fachprüfungen ergänzen [vehicle-billing-ui.js](../lib/vehicle-billing-ui.js), [voice-draft.js](../lib/voice-draft.js), [voice-draft-ui.js](../lib/voice-draft-ui.js) und [contact-review-ui.js](../lib/contact-review-ui.js). Dazu kommen die einzelne neue SQL-Migration, die [Tests](../tests/) und die Handbücher für [Werkstatt](werkstatt.md), [Produkt](produkt.md), [Finanzen](teile-und-finanzen.md), [Kontaktprüfung](crm-kontaktpruefung.md), [Betrieb](betrieb.md), [Architektur](architektur.md) und [Datenmodell](datenmodell.md).

## Grenzen und Freigabe

Der Stand wurde für die Veröffentlichung und den kontrollierten Praxistest freigegeben. Seit dem Vergleichsstand kommt genau **eine** Datenbankmigration hinzu. Die fünf früheren CRM-Migrationen bleiben unverändert. Die zusätzliche Migration wurde am 26. Dezember 2026 eingespielt. Die Installation gibt das von Supabase vorgesehene Schema `pg_catalog` für `pg_cron` ausdrücklich an. Der App-Code entspricht dem geprüften Stand.

- Die Terminempfehlung setzt eine belastbare Planung voraus. Gleichzeitige manuelle Eingaben können noch vor dem Abgleich stattfinden. Die Überschneidungswarnung ersetzt keine atomare Reservierung.
- Die [Rechnungskontrolle](teile-und-finanzen.md) vergleicht vorhandene Grundlagen. Sie legt weder neue Preise noch Sollzeiten fest.
- Die [Kontaktprüfung](crm-kontaktpruefung.md) braucht für den unbeaufsichtigten Lauf einen funktionierenden Zeitplan. Die lokale Simulation belegt keinen produktiven Lauf. Der eingerichtete Zeitplan und der erste erfolgreiche Tagesnachweis sind separat zu prüfen.
- Echte iPhone- und iPad-Tastaturen, Mikrofon, Dialekt und der [Praxistest](crm-praxistest.md) mit einem neuen Mitarbeiter sind offen. Zehn Sekunden für den einfachen Schnelltermin und 15 Minuten Einführung sind Ziele ohne gemessenen Nachweis.
