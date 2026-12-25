# CRM-Aufträge vom 25. Dezember 2026 · Arbeitsstand

Ausgangsstand: `1b517cc3907d2e2e6d01424e8074429a90a76fd9`, beim Start über den GitHub-Connector identisch mit `main`. Separater Branch `codex/crm-garagenalltag-20261225`. Keine fremden Änderungen vorgefunden. Kein Push, Merge, Deployment oder Zugriff auf produktive Kundendaten.

Die vollständigen sieben Aufträge aus der Übergabe werden nacheinander bearbeitet. Bestehende Kalender-, Auftrags-, Freigabe-, Reifen- und Rechnungswege bleiben Grundlage. Gewichtung: 50 % Bedienung/Design, 25 % Zuverlässigkeit/Praxis, 15 % Zusammenspiel, 10 % neue Funktionen.

| Auftrag | Stand |
| --- | --- |
| 1 · Bedienung | Umgesetzt und Etappenprüfung bestanden: zwei Direktfilter, einmaliger Handlungsbedarf je Auftrag, rechte Details ab 1000 px, mobile Details von unten, Zuständigkeit in der Morgenprüfung, nächster Termin im Kopf. |
| 2 · Sprache | Umgesetzt und Etappenprüfung bestanden: gemeinsamer Sprach-/Textentwurf, lokaler Parser, offene Preise, bewusste Fahrzeugwahl, wiederholbare Übernahme und sichere Werkstattdiktate. Gemeinsame Zusagespeicherung folgt in Auftrag 5. |
| 3 · Erinnerungen | In Bearbeitung: gemeinsame Fälligkeiten, Zweckfreigaben, Kalenderprüfung und getrennte Freigabe/Übergabe/Kontakt. Lokale SQL-Grundlage wird isoliert vorbereitet. |
| 4 · Reifen | Lesend geprüft: Bestand/Wechsel/Erstkontrolle bestehen; direkte Satzwahl und kompakter Schnelltermin fehlen. Noch nicht umgesetzt. |
| 5 · Eigenbestand | Lesend geprüft: private Besitzperioden/Zusagen fehlen; nicht in das allgemeine Werkstattdokument aufnehmen. Noch nicht umgesetzt. |
| 6 · Kampagnen | Lesend geprüft: Kanal-/STOP-Prüfung besteht; gespeicherte Gruppen und konkrete gemeinsame Freigaben fehlen. Noch nicht umgesetzt. |
| 7 · Abnahme | Identische synthetische Baseline mit fünf Breiten und zwei Farbschemata erfasst. Gesamtabnahme noch offen. |

## Lokale Nachweise

`tests/crm-alltag-browser.py` erzeugt 44 Ansichten mit festem Garagentag und Bedieninventar. Die Baseline liegt lokal unter `test-results/crm-alltag/before/`, mit unverändertem Ausgangs-HTML und `vergleich.json`. Nachher-Aufnahmen je Etappe liegen separat. Die Fixture-Prüfsumme muss identisch bleiben. Die Artefakte sind ignoriert und enthalten ausschliesslich synthetische Daten.

Vergleich nach Etappe 1: auf 390 px beginnt die Auftragsliste bei 297 statt 395 px. Die sichtbare Auftragsfläche zeigt zehn statt vierzehn Schaltflächen. Der nächste Termin steht bei 223 px; bisher begann die erste Auftragszeile unter «Heute» bei 580 px. Das ist eine Browsermessung, keine Mitarbeiterzeit. Weitere Werte erst am finalen Stand berichten.

Syntaxprüfungen nach den Änderungen bestanden. Kurzprüfung am Etappenstand: 81 Testdateien und 10/10 zusätzliche SQL-Fälle bestanden. Acht Browserprogramme bestanden: Auftragsliste, Auftragseditor, Darstellung, Morgenprüfung, Schnellplanung, Reifenplanung, Materialbedarf und Auftragsdetails. Neue Regression für einmaliges Zählen und erwartete Lieferung bestanden. Die beim Schliessen verlorene Auswahl und der beim Breitenwechsel verdeckte Unterdialog sind korrigiert; die wiederholte Browserprüfung samt neuer Regression besteht.

Der Editorbrowser scheiterte einmal bei der voreingestellten leeren Kundenvorlage. Unabhängige vollständige Läufe am Ausgangsstand und am geänderten Stand bestanden; Der erneute vollständige Etappenlauf bestand ebenfalls. Ursache des einmaligen Abbruchs bleibt offen; der Fall wird im abschliessenden Gesamtlauf nochmals geprüft.

Tests verwenden PGlite und einen lokalen Testserver mit gesperrten externen Browserressourcen. Die Sandbox benötigt für diese lokalen Browserläufe eine spezifische Freigabe für Loopback. Die Testabhängigkeit wurde gemäss Lockfile installiert. Keine produktive Migration nötig für Auftrag 1.

## Noch zu prüfen

Alle sieben Etappen einschliesslich Gesamtlauf `python3 tools/check.py full`, unabhängiger Versand-/Rollen-/Rechnungs-/Migrationsprüfung und `git diff --check`. Echte Geräte, echte Bildschirmtastatur, Schweizer Dialekt und Praxistest mit neuem Mitarbeiter sind nicht durchgeführt. Keine Zeiten oder Fehlbedienungsquoten erfinden. Zehn Sekunden für den Reifen-Schnelltermin bleiben ein Prüfziel.

## Sprache · Zwischenprüfung

Die Kurzprüfung nach Integration besteht mit 83 Testdateien und 10/10 SQL-Fällen. Der reine Parser besitzt 18 Fachfälle, die Werkstattdiktierung 14 weitere gezielte Fälle. Der neue Sprachbrowser besteht einschliesslich vier Originalsätzen, mehreren Golf, Korrektur, offenen Preisen, wiederholter Übernahme mit Speichern/Öffnen, Sitzungswechsel, neuem leeren Auftragsentwurf, geänderten Fahrzeugdaten, Halterwechsel und Rollenentzug. Der bestehende Sprachbrowser und die neue Werkstatt-Sprachprüfung bestehen ebenfalls.

Die unabhängige Gegenprüfung führte zu zusätzlichem Schutz: private Entwürfe verschwinden beim Zugriffsentzug; neue Auftragsmasken haben eine eigene Generation; die Fahrzeugvorschau wird vor Übernahme erneut verglichen; ein alter Zusageentwurf wird nach Halterwechsel nicht übertragen. Eine abweichende Korrektur eines bereits übernommenen Vorschlags wird sichtbar zurückgehalten.

Der bestehende Sprachtest scheiterte auch am Ausgangsstand, weil der Headless-Browser keine Mikrofonberechtigung hatte. Die Testumgebung erteilt diese nun ausdrücklich für die simulierte Erkennung und hebt sie vor dem Sperrfall wieder auf. Reale Geräte oder Sprache wurden damit nicht getestet.

Der Auftragseditor scheiterte in der breiteren Gegenprobe erneut beim Schliessen nach Wischgesten (Zeile 119). Die unabhängige Ereignisdiagnose belegt: Ein fester Prüftipp traf den neuen Diktierknopf. Der frühere Vorausfüllungsfall öffnete zeitabhängig den vorhandenen Picker für bestehende Aufträge. Die Gestenerkennung und der Entwurfsvergleich waren dabei korrekt, auch bei achtfacher CPU-Drosselung. Der Test verwendet nun den beabsichtigten Texteingabebereich sowie ein synthetisches Fahrzeug ohne offenen Auftrag und prüft den Picker separat. Ein zusätzlich gefundener Überlauf der neuen Aktionszeile bei 320 px ist durch lokalen Umbruch korrigiert. Die wiederholte Editorprüfung und die übrigen Assistenz-Gegenproben bestehen. Insgesamt sind zwölf betroffene Browserprogramme geprüft: Auftragseditor, Darstellung, Alltagsdesk, CRM-Assistent, Intelligence, Lernen, Geschäftsführer, Verkaufsradar, Unternehmen, Sprachentwurf, Sprachmodus und Werkstattdiktat.

## Vorbereiteter Anschluss für Auftrag 3

Zentrale Kontakt-RPC über den vorhandenen Garagen-/Betriebsartkontext vorsehen; keine clientseitig behaupteten Berechtigungen akzeptieren. Gemeinsame Service-/MFK-Fälligkeiten brauchen einen überprüften Übernahmeweg, weil bisherige manuelle Werte gerätelokal sind. Fehlend bleibt unbekannt. Werbefreigaben nicht still als operative Zweckfreigaben auslegen.

Vorschlag, konkreter Entwurf, unveränderliche Admin-Freigabe, atomarer Übergabeanspruch und bestätigter Kontakt getrennt führen. Vor Freigabe und Übergabe aktuelle führende Kalender-, Halter-, Empfänger- und Einwilligungsdaten prüfen. Zukunftstermine ohne Siebentagegrenze nach gleichem Fahrzeug und Arbeitsanlass abgleichen. Einladung und Erinnerung an einen konkret gebuchten Termin getrennt halten. Dieselbe Garagensperre wie Auftragspatch/Kundenbuchung sowie wiederholbare Anfrage-IDs verwenden; ein unklarer Übergabeversuch darf keinen automatischen Zweitversuch auslösen. Diese gemeinsame Prüfung auch für Reifenverkauf und Kampagnen verwenden.

### Kontaktwege · Prüfinventar

Die bisherige Wiedervorlage verwendet einen kundenweiten `pauseRecall` aus beliebigen Fahrzeugterminen. Diese Ableitung muss durch den zentral geprüften Anlass je Fahrzeug ersetzt werden. Direkte Service-/MFK-Einstiege, Reifenbefund und gespeicherte Auftragsnachrichten werden an die gemeinsame Prüfung angeschlossen. Der Rechnungsversand behält seinen eigenen, vorhandenen Finanzweg. Auch alte Abholbereit-Schaltflächen im Werkstattbild dürfen die Admin-Prüfung nicht umgehen.

Für die Kampagnenetappe zusätzlich prüfen: Verkaufsradar (`r3` WhatsApp/Versandbestätigung) und Geburtstagsnachrichten. Allgemeine Adressbuchlinks und Lieferantenkontakte sind keine fälligen Erinnerungsvorschläge. Ein Linkklick darf nirgends als tatsächlicher Kontakt protokolliert werden. Ungeklärte FILAKS-Zuordnungen nicht anhand von Namen oder Telefonnummern erraten.
