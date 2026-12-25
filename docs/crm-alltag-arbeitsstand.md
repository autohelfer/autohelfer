# CRM-Aufträge vom 25. Dezember 2026 · Arbeitsstand

Ausgangsstand: `1b517cc3907d2e2e6d01424e8074429a90a76fd9`, beim Start über den GitHub-Connector identisch mit `main`. Separater Branch `codex/crm-garagenalltag-20261225`. Keine fremden Änderungen vorgefunden. Kein Push, Merge, Deployment oder Zugriff auf produktive Kundendaten.

Die vollständigen sieben Aufträge aus der Übergabe werden nacheinander bearbeitet. Bestehende Kalender-, Auftrags-, Freigabe-, Reifen- und Rechnungswege bleiben Grundlage. Gewichtung: 50 % Bedienung/Design, 25 % Zuverlässigkeit/Praxis, 15 % Zusammenspiel, 10 % neue Funktionen.

| Auftrag | Stand |
| --- | --- |
| 1 · Bedienung | Umgesetzt und Etappenprüfung bestanden: zwei Direktfilter, einmaliger Handlungsbedarf je Auftrag, rechte Details ab 1000 px, mobile Details von unten, Zuständigkeit in der Morgenprüfung, nächster Termin im Kopf. |
| 2 · Sprache | Umgesetzt und Etappenprüfung bestanden: gemeinsamer Sprach-/Textentwurf, lokaler Parser, offene Preise, bewusste Fahrzeugwahl, wiederholbare Übernahme und sichere Werkstattdiktate. Gemeinsame geschützte Zusagespeicherung ist in Auftrag 5 angeschlossen. |
| 3 · Erinnerungen | Umgesetzt: gemeinsame geprüfte Fälligkeiten, getrennte Zwecke, exakte Admin-Freigabe, einmalige Übergabe und tatsächliche Versandbestätigung. Etappenprüfung bestanden: 87 Testprogramme, 10 SQL-Zusatzfälle, 40 Kontakt-Fachfälle und fünf betroffene Browserprogramme. |
| 4 · Reifen | Umgesetzt und Etappenprüfung bestanden: bewusste stabile Satzwahl, Einstellungszeiten, unveränderte manuelle Dauer, Vorbereitung und Wechsel, dokumentierte Verkaufschance, Teilfreigabe und tatsächlicher Einbau. |
| 5 · Eigenbestand | Umgesetzt und Etappenprüfung bestanden: private Besitzperioden/Garantie/Zusagen, interne Kostenbelege, einmalige Einlösung, Storno und bestehende bestätigte Verkaufsdaten mit bewusster Zuordnung. |
| 6 · Kampagnen | Umgesetzt und Etappenprüfung bestanden: gespeicherte Regeln, frische Treffer, Fahrzeugbündel, persönliche Texte und gemeinsame Admin-Freigabe. Filterereignisse und vollständige Fahrzeuganzeige nach unabhängigen Befunden korrigiert. |
| 7 · Abnahme | Automatisierte Gesamtabnahme bestanden: 888 Fachtests, zehn SQL-Fälle, 64 Browserprogramme. Gleiche Baselines und hell/dunkel geprüft; echte Geräte und Mitarbeiter-Praxistest bleiben offen und sind vorbereitet. |

## Lokale Nachweise

`tests/crm-alltag-browser.py` erzeugt 44 Ansichten mit festem Garagentag und Bedieninventar. Die Baseline liegt lokal unter `test-results/crm-alltag/before/`, mit unverändertem Ausgangs-HTML und `vergleich.json`. Nachher-Aufnahmen je Etappe liegen separat. Die Fixture-Prüfsumme muss identisch bleiben. Die Artefakte sind ignoriert und enthalten ausschliesslich synthetische Daten.

Vergleich nach Etappe 1: auf 390 px beginnt die Auftragsliste bei 297 statt 395 px. Die sichtbare Auftragsfläche zeigt zehn statt vierzehn Schaltflächen. Der nächste Termin steht bei 223 px; bisher begann die erste Auftragszeile unter «Heute» bei 580 px. Das ist eine Browsermessung, keine Mitarbeiterzeit. Weitere Werte erst am finalen Stand berichten.

Syntaxprüfungen nach den Änderungen bestanden. Kurzprüfung am Etappenstand: 81 Testdateien und 10/10 zusätzliche SQL-Fälle bestanden. Acht Browserprogramme bestanden: Auftragsliste, Auftragseditor, Darstellung, Morgenprüfung, Schnellplanung, Reifenplanung, Materialbedarf und Auftragsdetails. Neue Regression für einmaliges Zählen und erwartete Lieferung bestanden. Die beim Schliessen verlorene Auswahl und der beim Breitenwechsel verdeckte Unterdialog sind korrigiert; die wiederholte Browserprüfung samt neuer Regression besteht.

Der Editorbrowser scheiterte einmal bei der voreingestellten leeren Kundenvorlage. Unabhängige vollständige Läufe am Ausgangsstand und am geänderten Stand bestanden; Der erneute vollständige Etappenlauf bestand ebenfalls. Die spätere unabhängige Diagnose und die korrigierten Prüfziele sind im Abschnitt zur Sprache festgehalten; der Gesamtlauf bleibt zusätzlich vorgesehen.

Tests verwenden PGlite und einen lokalen Testserver mit gesperrten externen Browserressourcen. Die Sandbox benötigt für diese lokalen Browserläufe eine spezifische Freigabe für Loopback. Die Testabhängigkeit wurde gemäss Lockfile installiert. Keine produktive Migration nötig für Auftrag 1.

## Noch zu prüfen

Die automatisierte Gesamtabnahme einschliesslich `python3 tools/check.py full`, Gegenprüfungen und `git diff --check` ist bestanden. Offen bleiben echte Geräte, echte Bildschirmtastatur, Mikrofon/Dialekt, Praxistest mit neuem Mitarbeiter sowie reale verteilte Last und Cron-Ausführung. Das Aufgabenblatt ist vorbereitet; Zeiten, Fehler und Hilfe wurden nicht erhoben. Zehn Sekunden für den Reifen-Schnelltermin bleiben ein Prüfziel. Keine Veröffentlichung oder produktive Migration.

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


## Erinnerungen · integrierte Prüfung

Die neue lokale Migration `20261225221801_crm_contact_review.sql` verändert keine bestehenden Werkstatt- oder Verkaufsdaten. Gerätelokale Fälligkeiten werden bewusst übernommen, fehlende Werte bleiben unbekannt. Bereits erledigte Arbeiten werden einem ausdrücklich geprüften Fälligkeitszyklus zugeordnet. Kalenderabgleich, aktuelle Halter-/Fahrzeug-/Radsatzzuordnung, Zweckberechtigung, STOP und Kontaktabstand werden vor Freigabe und unmittelbar vor Übergabe serverseitig geprüft.

Vierzig Datenbank-Fachfälle bestehen. Die unabhängige Gegenprüfung fand und korrigierte formatierte Alt-Abmeldungen, einen vorzeitig erledigten Service, eine fehlende Satzbindung und die dauerhafte Sperre neuer Auftragsrückfragen. Auch `0041 (0)79`, Schrägstriche und typografische Trenner werden beim Vergleich alter Abmeldungen kanonisiert. Keine Preise, Messungen oder Wartungsintervalle werden daraus abgeleitet.

Die integrierten Browserprüfungen für Kontakt/Rechnung, Verkauf, Reifenverkauf und Wiederkontakt bestehen. Der neue breite Kontaktbrowser besteht mit zwei isolierten Browserkontexten, fünf Breiten und hell/dunkel. Er prüft unter anderem Buchung nach Admin-Freigabe, Storno/Verschiebung, konkrete manuelle Terminbestätigung, STOP, Nummernwechsel, simulierten Kalenderausfall, zwei Admins, Doppeltipp und verspätete Antworten nach Scopewechseln. Ein Popup, ein offener Entwurf und eine Freigabe zählen nicht als Kontakt.

Die ursprünglichen Revisionen bleiben bei Nachrichten, Fälligkeiten, Zweckberechtigungen und Einstellungen erhalten. Ein zweites Speichern nach einem Konflikt überschreibt keine fremde Arbeit. Ein nachgelagerter frischer Abgleich verhindert, dass eine ältere Antwort den Speichervorgang überholt. Geöffnete Details und ungespeicherte Zurückstellungsgründe bleiben erhalten. Drei gezielte Node-Testmodule prüfen Adapter, Übergabekontext und verzögerte Abgleiche.

Ein privater Systemlauf kann mit einer bereits vorhandenen geeigneten `pg_cron`-Installation ungeprüfte Vorschläge erzeugen. Ohne tatsächlich aktiven Job meldet die Anwendung `on_open`. Der Systemlauf ohne Cron wurde lokal geprüft; echte Cron-Ausführung, echte Geräte und echte Kontaktwege bleiben ungeprüft. Kein Versanddienst wurde ergänzt. Alle Änderungen sind lokal und unveröffentlicht.

Etappenabschluss 3: letzte Kurzprüfung vollständig grün (87 Testprogramme und 10 SQL-Zusatzfälle), Syntax und Diff-Prüfung bestanden. Die fünf Browserprogramme sind Kontakt, Verkauf, Reifenverkauf, Wiederkontakt und Kontaktprüfung. Der Ausgangsbranch `main` wurde erneut gelesen und steht unverändert auf `1b517cc3907d2e2e6d01424e8074429a90a76fd9`. Keine Veröffentlichung.


## Reifen · integrierte Prüfung

Die lokale Migration `20261225221811_crm_tire_plan.sql` ergänzt den expliziten `reifenPlan`. Ein unveränderter Altauftrag bleibt unverändert; ein vorhandener ungültiger Plan wird nicht über Freitext ersetzt. Eine Buchung bewegt keine Räder. Eindeutige aktuelle Sätze werden vorgeschlagen, mehrere bewusst gewählt. Die Einlagerungsnummer bleibt beim Wechsel erhalten, der Lagerort ist separat. Fehlende alte Hinterachsangaben, DOT und Messwerte bleiben unbekannt.

Die Dauer stammt aus den gültigen Einstellungen und erklärt die enthaltenen Arbeiten. Auswuchten zählt einmal. Manuelle Dauer und Satzwahl bleiben bei Sprachkorrekturen im selben Entwurf erhalten. Der Schnelltermin zeigt zuerst Arbeit, Radsatz, Auswuchten und Termin; seltene Angaben stehen unter «Reifenoptionen».

Ein datierter positiver Befund mit geprüfter Achse und Dimensionen bereitet die passende Verkaufschance vor. Unsichere Alttexte, ausdrücklich verneinter oder unbekannter Bedarf bleiben zur Kontrolle zurückgehalten. Satz-ID und alte exakte Referenzen erhalten Offerte und Kundenentscheid bei Lageränderungen. Ein Werkstattauftrag bedeutet keine Lieferantenbestellung. Ein gebuchter Wechsel unterdrückt die Einladung; dokumentierter Schaden bleibt intern sichtbar.

Die unabhängige Prüfung fand eine zu breite positive Alttextauslegung in der Oberfläche. Der Server sperrte korrekt; die Oberfläche verwendet nun ebenfalls eindeutige Befunde. Ein weiterer Regressionstest schützt den Tarifvorschlag vor dem eigenen Herkunftshinweis «Reifen mitgebracht».

Etappenprüfung: 91 Testprogramme und 10 SQL-Zusatzfälle grün. Die Datenbankprüfung umfasst 25 Reifenplan-Fachfälle und weiterhin 40 Kontaktfälle. Browserprogramme für Planung, Schnellplanung, Wechsel, erste Montagekontrolle, Lager, Maschine, Reifenverkauf, Schnellrechnung, Teilfreigabe, Buchung, Sprachentwurf und gemeinsame Kontaktprüfung bestehen. Der zusätzliche strenge Reifenbrowser prüft zwei Geräte, Konflikte, 20/40/50 Minuten, tatsächliche Satzbewegung, Mischbereifung, Offertenwiederverwendung und nur eingebautes Material im Rechnungsentwurf. Fünf Breiten mit hell/dunkel und verkleinerter Tastaturfläche sind simuliert. Keine echten Geräte, kein echter Versand, keine Bestellung.

44 Nachheransichten mit derselben Fixture-Prüfsumme wie die Baseline liegen unter `test-results/crm-alltag/after-step4/`. Der strenge Reifenablauf liegt unter `test-results/crm-alltag/tire-step4/`. Es sind Browserbeobachtungen, keine gemessenen Mitarbeiterzeiten. `main` steht weiterhin auf dem anfänglichen Commit. Alles bleibt lokal und unveröffentlicht.


## Eigenbestand · Zwischenstand

Vor dem ersten Edit wurden erneut 44 Ansichten mit identischen synthetischen Daten aufgenommen (`before-step5`, gleiche Fixture-Prüfsumme). Neue Module führen die private Fahrzeugakte und Belege getrennt vom allgemeinen Werkstattbestand. Interne Aufträge erhalten nur `internFahrzeugId`; der Schutz gegen Kundenrechnungen berücksichtigt auch alte `typ:intern`-Aufträge. Eine vollständige Gratisleistung erhält einen eigenen Leistungsnachweis statt einer Kundenforderung. Bei gemischten Rechnungen gilt die geprüfte Einlösung nur für die bewusst gewählten Positionen.

Erste Kurzprüfung vor der SQL-Integration: 92 Testprogramme und zehn SQL-Zusatzfälle bestanden; der bisherige Auftragseditor besteht auf fünf Breiten. Sechs fokussierte Tests für die private Fahrzeugakte und sechs Belegtests bestehen. Das sind noch keine vollständige Etappen- oder Datenbankabnahme.

Die unabhängige Gegenprüfung fand eine getrennte Kosten-/Belegtransaktion und noch bearbeitbare Formulare während des Speicherns. Der Belegweg übergibt die Kosten nun in einer einzigen Serveraktion; laufende Formulare sind gesperrt und werden bei einem Fehler wieder freigegeben. Die gezielte unabhängige Regression folgt. Neue Migration, Rollen-/Modustrennung, konkurrierende Einlösung und durchgängiger Browserablauf bleiben bis zu ihren tatsächlichen Prüfergebnissen offen.


## Eigenbestand · Etappenabschluss

Die lokale Migration `20261225221818_crm_vehicle_history.sql` führt den privaten Bereich `ah_vehicles` ein. Die Aktualisierung mit vorhandenen synthetischen Werkstatt-, Verkaufs-, Kosten- und Kundenrechnungsdaten besteht ohne Veränderung dieser Altstände. Neue fehlende Verkaufswerte bleiben unbekannt. Garage, Betriebsart, Actor und Rolle werden serverseitig geprüft; jede Mutation ist an Revision und wiederholbare Anfrage gebunden.

25 Datenbank-Fachfälle bestehen. Der unabhängige SQL-Review prüfte zusätzlich Rechte, Helfer, Betriebsarten, Altaufträge, Quellenübernahme und Upgrade; keine verbleibenden kritischen Befunde. Die erste Hint-Gegenprüfung fand eine irreführende Zusage an einem Auftrag des früheren Halters. Die endgültige Prüfung bindet auch den Auftragskunden. Admins erhalten vor dem Verrechnen einen frischen Hinweis auf alle einlösbaren Leistungen, einschliesslich nicht für die Werkstatt freigegebener Kulanz.

Der vollständige Fahrzeugbrowser besteht mit 16 Prüfgruppen, 13 Bildschirmbildern und zwei PDFs. Er spielt Ankauf, interne Aufbereitung, Verkauf mit Quality1, Kontrollschildwechsel, Einlösung auf zwei Browserkontexten, Rücknahme, Mischrechnung, erneuten Ankauf und bewusste Übernahme eines bestätigten Occasionabschlusses durch. Quellrevision, Centbeträge und heutiger Halter bleiben dabei geschützt. Such-/Assistenten-Nutzdaten, öffentliche Kundenfreigabe und Kundenrechnung enthalten keine privaten Prüfmarker. Der ausdrücklich geschützte Admin-Voll-Export enthält die separate Fahrzeughistorie.

Zwei UI-Befunde wurden korrigiert: ein fehlendes Arbeitsdatum bietet jetzt den direkten Weg zum vorhandenen Kalender; ein eigener bestätigter Verkauf wartet den frischen gemeinsamen Halterstand ab, bevor eine weitere Zusage möglich wird. Bei einem Abgleichfehler bleibt die Änderung als gespeichert erkennbar und wird nicht nochmals angelegt. Verzögerte Antworten und A→B→A sind gezielt geprüft.

Die letzte Kurzprüfung besteht mit 95 Testprogrammen und zehn SQL-Zusatzfällen. Zehn History-UI-, fünf atomare Beleg-UI- und zehn Beleg-/Kontextfälle sind gezielt geprüft. Die bisherigen Browser für Auftragseditor, Sprachentwurf, Schnellrechnung, Kundenrechnungen, Darstellung und Kontakt bestehen. Im Sprachfall ist das tatsächliche private bearbeitbare Zusageformular geprüft; Sprache allein speichert nichts.

44 Nachheransichten und der Quellstand liegen unter `after-step5`; die Fixture-Prüfsumme stimmt mit der Ausgangsaufnahme überein. Lebenszyklus, PDF und unabhängige Review liegen unter `vehicle-step5/after`. Breiten und Tastaturfläche sind Simulationen. Echte Geräte, Dialekt und Mitarbeiterversuche bleiben offen. `main` steht unverändert auf dem anfänglichen Commit. Die Migration und alle Änderungen bleiben lokal und unveröffentlicht.

## Kampagnen · Etappenabschluss

Die lokale Migration `20261225221825_crm_campaigns.sql` ergänzt gespeicherte Regeln, keine gespeicherten Empfängerlisten. Bedingungen werden pro aktuellem Fahrzeug beziehungsweise Satz geprüft und passende Fahrzeuge pro Person gebündelt. Marketing und betriebliche Termineinladungen haben getrennte Zweckberechtigungen. Vor Auswahl, Admin-Freigabe und einmaliger App-Übergabe werden Regeln, Daten, Kalender und Kontaktberechtigung erneut geprüft.

27 Datenbank-Fachfälle bestehen. Die vollständige unabhängige Browserprüfung besteht mit elf Prüfgruppen, zwölf Ansichten und einer Kunden-PDF. Sie speichert die drei Regelbeispiele und prüft UND/ODER/Ausschluss am selben Fahrzeug, unbekannte Kilometer, drei Sprachen, beide Kanäle, STOP, Nummernwechsel, parallele Übergabe, Regelkonflikte, Halterwechsel und Buchung am zweiten Fahrzeug nach Freigabe. Dieselbe Basis umfasst zwölf Personen und dreizehn Fahrzeuge; die allgemeine Auswahl hat acht erlaubte und vier begründet ausgeschlossene Kontakte. Fixture-SHA: `32d3825438211a1e6e2f396d0cea62fa72aefc6abe1d5f2471c95ea9ba47bc7d`. Beide Vergleichsmessungen verwenden `checkVisibility`: 23→5 sichtbare Schaltflächen, weiterhin 14 Felder; bei bewusst geöffneter Namensbearbeitung in reduzierter Höhe 19 Felder. Das sind Browserbeobachtungen, keine Mitarbeiterzeiten. Belege unter `campaign-step6/before` und `campaign-step6/after`.

Der Geburtstagsbrowser besteht mit sieben Fallgruppen, einer simulierten Übergabe und keiner Versandbestätigung. Heute und in zehn Tagen, fehlende Sprache, personenbezogener Entwurf ohne zufälliges Fahrzeug, DOB-/Tagesänderung, STOP und verspätete Rollenwechsel sind geprüft. Radar, Verkauf, Wiederkontakt, Autohelfer und bestehende zentrale Kontaktprüfung bestehen ebenfalls. Kein tatsächlicher Versand.

Die Gegenprüfung fand zwei Fehler: Ein spätes Formularereignis konnte nach Filterumordnung den falschen Wert verändern; die letzte Kontaktprüfung zeigte bei mehreren Fahrzeugen nur das erste. Beide sind korrigiert und mit Regressionen abgesichert. Die Freigabeansicht erhält nur geprüfte Fahrzeug-/Satz-IDs und Gruppenzuordnung, keine privaten Filterfakten oder Kalkulation. Gespeicherte Gruppen öffnen kompakt; Einzelkundenwege bleiben unter «Mehr».

Die letzte Kurzprüfung einschliesslich der zusätzlich gefundenen Dauerregression besteht mit 100 Testdateien und zehn SQL-Zusatzfällen. 20/40/50 Minuten bleiben beim erneuten Öffnen und unveränderten Speichern exakt; manuelle und konkurrierende Änderungen sind geprüft. `main` steht nach erneutem Lesen unverändert auf dem Ausgangscommit. Alles bleibt lokal und unveröffentlicht.

## Garagenalltag · automatisierter Abschluss

Produkt- und Teststand `6bcb05f`, Dokumentation danach ergänzt. Der wiederholte vollständige Lauf `python3 tools/check.py full` ist mit Exitcode 0 beendet: 888 Fachtests aus 104 Dateien, zehn zusätzliche SQL-Fälle und sämtliche 64 Browserprogramme bestanden, keine ausgelassenen Tests. Syntax und `git diff --check` bestehen. Log: `test-results/crm-alltag/full.log`; der frühere gestoppte Lauf bleibt als `full-before-final-duration.log` erhalten.

Die Kundendetails zeigen 11 statt 14, Fahrzeugdetails acht statt elf, undatierte Offerte zwei statt acht und Rechnung sieben statt neun gerenderte Felder auf 390 px. Werte, OCR-Übernahme, Pflicht-/Prüffehler und bewusste Steuer-/Statusänderungen sind mit tatsächlichen lokalen Speicherfällen geprüft. Dauerwerte bleiben auch bei Erfahrungswerten und erneutem Laden exakt; neue Optionen zeigen verständliche Kalenderminuten. Die aktive Navigation verwendet gezielt Orange. Die 44 Haupt-, 48 Formular- und zwölf Kampagnenansichten haben je Paar identische Eingaben; drei Fixture-Prüfsummen sind bytegleich. Quellen und Vergleichsinventare liegen unter `test-results/crm-alltag/`, die 19 Dateiprüfsummen unter `quellstand-final.json`. Der [Abnahmebericht](crm-abnahmebericht.md) nennt Zählweisen und unterschiedliche Baseline-Stände.

Der zusätzliche Garagentag besteht in sieben Gruppen: bewusst simuliertes de-CH-Mikrofon, Originalsatz, Mengen/Einheiten, korrigierbarer Text, explizite Testpreise, doppelfreie Übernahme, zweifacher AUTEON-Abgleich desselben Artikels, lokale Kunden-Teilfreigabe, Einbauentscheid und 90 bewusst synthetische Arbeitsminuten. Der Rechnungsentwurf enthält ausschliesslich Arbeit und eingebaute Bremsscheiben. Der alte Zeitdialog wird beim Auftragswechsel geschlossen; ein nachträglicher Klick schreibt nichts. Zeitbefehle bleiben über Flush, RPC und Statusabfrage an Person, Rolle, Garage und Betriebsart gebunden.

Unabhängig gefundene P1-Befunde zu öffentlichen Altlinks sind durch die fünfte lokale Migration `20261225221832_crm_public_internal_guard.sql` korrigiert: beide internen Kennzeichen und heutige eindeutige Halterbindung werden vor Erstellung, Lesen und Schreiben geprüft. 13 neue Fälle und bestehende Kundenlinks bestehen; gültige normale 14-teilige Planbasen bleiben erhalten. Ein zusätzlich gefundener Archiv-P2 verhindert späte private Downloads nach Zugriffsverlust und entwertet bereits bekannte Blob-URLs. Die fünf Archiv- und sieben Zeitkontextfälle bestehen. Der [Gegenprüfbericht](crm-unabhaengige-pruefung.md) grenzt SQL-Mitautorschaft und den zusätzlichen unabhängigen Review ab.

Der erste Gesamtlauf stoppte bei einer durch ein spätes Haltersignal ausgeblendeten Schliessentscheidung. Die Entscheidung und der ungespeicherte Entwurf bleiben nun bei erneutem Rendern erhalten; die Regression war vorher rot und danach mit elf UI-Fällen grün. Auch der fehlerhafte Test-Gate für erwartete Sitzungswechsel leitet Ablehnungen korrekt weiter, ohne Sicherheitsprüfungen oder Zeitlimits zu lockern. Der strenge Fahrzeugbrowser besteht mit allen 16 Gruppen, anschliessend auch im wiederholten Gesamtlauf.

Echte Geräte, echte Tastatur, Mikrofon, Dialekt, neue Mitarbeiter, verteilte Datenbanklast und echte Cron-/Versandwege bleiben ungeprüft. Fahrzeugdiagnosen und Messwerte waren synthetisch. Das [Praxistestblatt](crm-praxistest.md) enthält sechs Aufgaben und je drei leere Versuchszeilen; es gibt keine behaupteten Mitarbeiterzeiten oder Erfolgsquoten. Zehn Sekunden bleiben ein Prüfziel. Alle fünf Migrationen sind ausschliesslich lokal vorbereitet. Kein Push, Merge, Deployment, produktiver Zugriff, echter Versand, Auftrag an einen Lieferanten oder Zahlung.

Nach dem erfolgreichen Gesamtlauf wurden nur Handbücher abgeschlossen und neun reine Leerzeilen in `tests/garage-day-browser.py` bereinigt. Dessen Python-Syntaxbaum ist identisch zum getesteten Stand; alle 19 erfassten Quell-/Prüfdateien bleiben bytegleich. Der kumulative Diff gegen den Ausgangscommit ist ebenfalls ohne Whitespacefehler.

Die zusätzliche in `docs/betrieb.md` geforderte Betriebsart-Variante `AH_TEST_EMPTY_SETUP=1 python3 tests/operation-browser.py` ist ebenfalls bestanden: Start ohne Übernahme, Benutzerwechsel im selben Tab, getrennte Test-/Echtdaten, keine Browserfehler oder externen Aktionen. Log: `test-results/crm-alltag/operation-empty-final.log`.
