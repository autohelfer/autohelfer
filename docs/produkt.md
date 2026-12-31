# Einrichtung, Team, Verkauf und Intelligence

Die folgenden Wege ergänzen das [Werkstatthandbuch](werkstatt.md) und die [Anleitung für Material und Finanzen](teile-und-finanzen.md). Bezeichnungen können je nach Bildschirmgrösse, Berechtigung und Betriebsart abweichen.

## Eine Garage einrichten

**Bei einem bereits laufenden Betrieb** zuerst mit dem vorhandenen Zugang anmelden. Garagenname, Benutzerrolle, Betriebsart und Abgleich prüfen. Ein leerer Bildschirm unmittelbar nach der Anmeldung ist kein Grund, einen Bestand erneut zu importieren. Zuerst die Verbindung und die Zuordnung prüfen.

| Rolle oder Zugang | Aufgabe | Grenze |
| --- | --- | --- |
| Admin der Garage | Kundendienst, Planung, Einstellungen, Verkauf, Rechnungen und Auswertungen im zugewiesenen Bereich | Einzelne Betreiber- und Inhaberfunktionen benötigen weitere Voraussetzungen. |
| Mechaniker | Eigene Tagesarbeit, Zeit, Befunde, Teile, Radsätze und Team | Eine Personalzeile allein erzeugt keinen Zugang. Die Berechtigungen werden auch am Server geprüft. |
| Inhaber mit verbundenen Betriebsarten | Je nach Einrichtung zwischen Test und Echt wechseln, freigeschaltete Verbindungen verwalten | Vor externen Aktionen die tatsächliche Zielumgebung prüfen. |
| Kunde mit Link | Vorgeschlagene Zeit auswählen oder über einen bestimmten Auftrag entscheiden | Nur den vorgesehenen Link für diesen Vorgang verwenden. |

Unter **Einstellungen** die Anschrift und das Logo, Zahlungsangaben, MwSt, Fristen, Stundenansatz und Leistungspreise kontrollieren. Anschliessend einen Beispielauftrag in einer isolierten Umgebung vom Tarifvorschlag bis zur Belegvorschau prüfen. Ein leerer Wert und eine bewusst gesetzte Null haben unterschiedliche Bedeutungen. Die Stammdaten des Betriebs gehören in die Einstellungen. Für bereits erstellte Rechnungen ist die gespeicherte Belegfassung massgeblich.

### Planungszeiten für Räder und Reifen

Als Admin unter **Einstellungen → Preise → Garagenpreise für Schnelltermine** die **Planungszeiten für Räder und Reifen** öffnen. Grundzeiten für Radwechsel und Reifenmontage sowie die Zuschläge für Lagerarbeit und Auswuchten in ganzen Minuten speichern. Grundzeiten müssen mindestens 1 Minute, Zuschläge mindestens 0 Minuten betragen; je Feld sind höchstens 240 Minuten erlaubt. Die Zeiten gelten gemeinsam in der gewählten Garage und Betriebsart. Sie ändern keine Leistungspreise und keine bewusst gesetzte Termindauer.

Solange eigene Zeiten fehlen, ist **Bisherige Standardzeiten: 30 / 45 / 15 / 15 Minuten** sichtbar. Ungültige vorhandene Werte oder ein ungeklärter Abgleich erlauben keine automatische Ersatzberechnung. Bei einem Konflikt den aktuellen Stand laden und den eigenen Entwurf abgleichen. Die Berechnung mit Grundzeit und Zuschlägen ist im [Schnelltermin](werkstatt.md#schnelltermin-mit-reifen) nachvollziehbar.

### Testbetrieb und Echtbetrieb

Eine eingerichtete Kopplung zeigt den aktuellen Bereich an. Ohne Kopplung kann der Standardbetrieb ohne Umschalter erscheinen. Änderungen im Testbetrieb können auf weiteren Geräten sichtbar werden. **Codex kann schon mit den lokalen Tests arbeiten, ohne diese Einstellungen zu öffnen.**

Der erste Start des Echtbetriebs bietet eine bewusste Auswahl von Firmendaten, Preisen, Arbeitszeiten, Vorlagen und persönlicher Ansicht. Texte und Logo vor der Übernahme kontrollieren. Der Echtbetrieb beginnt mit eigenen Kunden-, Auftrags- und Rechnungslisten. Bankverbindungen, Zugangsdaten, Personal, Lernverlauf und Belegnummern bleiben getrennt. Bei späteren Wechseln ändert sich der Bereich im betreffenden Fenster. Details zum [Datenmodell](datenmodell.md).

### Pilot und Abos

Die [Pilotseite](../pilot.html) beschreibt die Teilnahme auf Einladung. Über «Pilotgaragen verwalten» kann ein dazu berechtigter Betreiber Einladungen verwalten. Ein Code gilt sieben Tage für die angegebene E-Mail-Adresse. Für die Aktivierung braucht es eine bestätigte Anmeldung und eine passende, noch freie Zuordnung. Der neue Betrieb startet mit leeren Listen. Eine abgelaufene oder widerrufene Einladung beim Aussteller klären.

«Abos verwalten» beziehungsweise «Mein Abo» führt Vertragsmonate, externe Rechnungsnummern und Zahlungseingänge. Eine Vereinbarung kann aktiv, pausiert oder beendet sein. Vor einer Korrektur den Monat und den zugeordneten Beleg prüfen. Das Festhalten der Zahlung erzeugt keine Abbuchung. Werkstattrechnungen und Zugriffsrechte bleiben davon getrennt.

## Welcher Import ist richtig?

| Zweck | Einstieg | Wirkung |
| --- | --- | --- |
| Neue Garage mit Kunden und Fahrzeugen füllen | Einstellungen → Kunden und Fahrzeuge importieren | Einmaliger Erstimport bei leerem Kunden-, Fahrzeug-, Auftrags- und Rechnungsbestand |
| Vorhandenen lokalen Altbestand übernehmen | Einrichtungsdialog beim erstmaligen Werkstattabgleich, sofern angeboten | Übernahme in einen noch nicht initialisierten gemeinsamen Bestand. Vorher Herkunft und Vollständigkeit klären. |
| Verkaufslisten aus FILAKS PLUS aktualisieren | Verkauf → FILAKS PLUS importieren | Ersetzt bei Bestätigung die bisherige separate Importliste. Die Werkstatt bleibt unverändert. |

Beim **Erstimport** die [CSV-Vorlage](../vorlagen/Autohelfer_Erstimport.csv) verwenden. Pro Fahrzeug eine Zeile mit Kundennummer, Fahrzeugnummer, Marke und Nachname oder Firma. Bei mehreren Fahrzeugen desselben Halters identische Kundendaten wiederholen. Spalten zuordnen, Vorschau und Anzahl prüfen, widersprüchliche IDs in der Quelle korrigieren. Die Oberfläche nennt höchstens 10’000 Fahrzeuge und 5 MB. Aufträge, Rechnungen und Werbeeinwilligungen gehören nicht zu dieser Übernahme.

Bei **FILAKS PLUS** müssen Kunden- und Fahrzeugnummern über mehrere Exporte hinweg stabil bleiben. Nach Änderung der Zuordnung die Vorschau nochmals prüfen. Eine passende Adresse in einer Liste begründet im CRM keine Werbefreigabe.

## Einen Arbeitstag organisieren

1. **Heute** öffnen und zuerst dringende To-dos, Rückfragen der Werkstatt, Ankünfte und Abholungen prüfen. Unter «Werkstatt jetzt» den laufenden Stand ansehen. Im Kalender die Belegung ändern. Die Tagesliste hilft bei der Übergabe zwischen zwei Mitarbeitenden.
2. **Anpassen** wählen. Benötigte Kacheln anheften, in die gewünschte Reihenfolge bringen und mit **Fertig** abschliessen. Unter «Weitere Bereiche» findest Du weitere Ansichten. Je Konto und Garage wird eine eigene Anordnung abgeglichen. Auf einem zweiten Gerät dasselbe Konto und denselben Bereich vergleichen. Bei engerer Breite können die Kacheln anders umbrechen.
3. **To-Dos** für Rückrufe und Notizen verwenden. Eine Notiz funktioniert ohne Telefonnummer. Vor dem Erledigen den letzten Bearbeitungsstand ergänzen. Ein Eintrag im Kontaktverlauf und eine bestätigte Verkaufsnachricht haben andere Aufgaben.
4. **Mitarbeiter** mit den tatsächlichen Anstellungsperioden, Arbeitsplänen, Produktivität und Absenzen pflegen. Beim Wiedereintritt die bisherige Historie erhalten. Nach einer Änderung auch künftige Termine sowie die Anzeige der verfügbaren Stunden kontrollieren.
5. **Team-Info** für gemeinsame Hinweise und Fotos nutzen. Das Laden eines Bildes vor dem Speichern abwarten. Ein abgebrochener Entwurf darf im nächsten Beitrag kein altes Bild zeigen. Unter **Lieferanten** Kontakte und passende Dokumente prüfen.
6. **Vorlagen** für Checklisten und wiederkehrende interne Arbeiten nutzen. Bei einer wiederkehrenden Aufgabe Intervall, nächste Fälligkeit und Zuordnung prüfen. Bei zwei gleichzeitig geöffneten Geräten soll nur ein Auftrag pro Fälligkeit entstehen. Nach einer Pause auf übersprungene Termine achten.
7. Vor Feierabend «Bereit für morgen?» und das [Bereitstellen der Räder](werkstatt.md#vor-dem-termin) prüfen. Fehlendes Material, offene Entscheide, Ersatzwagen und noch laufende Uhren einzeln klären.

### Rückrufe planen

Als Geschäftsleitung kannst Du unter **To-Dos** eine Rufnummer und eine Notiz erfassen. Unter **Rückruf planen** bei Bedarf Datum und Uhrzeit in Schweizer Ortszeit eintragen. Prüfe Rufnummer und Notiz vor dem Speichern. Bei einem zweiten offenen Rückruf für dieselbe Nummer siehst Du einen Hinweis.

Ab der gewählten Minute zeigt **Heute** die fälligen Rückrufe. Öffne den Hinweis für die ganze Liste. Überfällige Einträge bleiben auch am Folgetag sichtbar. Bei **Nicht erreicht** wählst Du einen neuen, zukünftigen Termin und speicherst den nächsten Versuch im selben Eintrag. **Termin entfernen** lässt die Notiz offen. **Erledigt** beendet die Erinnerung. Ein versehentlich erledigter Eintrag lässt sich während sieben Tagen wieder öffnen.

Auf einem älteren Gerät steht der Termin in der ersten Zeile der Notiz. Erhalte diese Zeile beim Bearbeiten, damit die Erinnerung bestehen bleibt. Ändere den Zeitpunkt auf einem aktuellen Gerät über **Rückruf planen**.

Die Erinnerung erscheint im geöffneten CRM. Es gibt keinen automatischen Anruf, keine Nachricht an Kunden und keine Benachrichtigung bei geschlossener App.

## Verkauf und persönliche Nachrichten

Im **Verkauf** zuerst gespeicherte Zielgruppen und aktuelle Treffer prüfen. Regeln, bewusste Auswahl und persönliche Vorschauen: [Kundenkampagnen](crm-kampagnen.md) (lokaler Entwicklungsstand, Abnahme läuft). Kundenprofile, Import und bisherige Einzelkundenauswahl bleiben unter **Mehr** erreichbar.

Dort Kunden auswählen, Fahrzeuge und Kaufwünsche prüfen und die Auswahl auf passende Personen eingrenzen. Ein konkreter Kaufwunsch wie «Kleinwagen ohne Hybrid» muss beim Vorschlag berücksichtigt werden. Ein errechneter Hinweis auf Reparaturbedarf ist noch kein Auftrag zum Fahrzeugwechsel.

- Pro Kanal die gültige Zieladresse, die dokumentierte Einwilligung und allfällige Abmeldungen prüfen. Eine neue Freigabe braucht einen Nachweis. Nach einer Adressänderung die Zuordnung erneut prüfen.
- Die Wiedervorlage und den letzten bestätigten Kontakt beachten. Bei mehreren Fahrzeugen desselben Kunden eine Doppelansprache vermeiden.
- Unter WhatsApp oder E-Mail den **einzelnen Entwurf** mit Anrede, Fahrzeug und Inhalt prüfen. In der Ziel-App selbst senden und den erfolgten Kontakt anschliessend bestätigen. Ein geöffnetes Fenster allein ist kein Versandnachweis.
- Für Termin- und Auftragsnachrichten den betreffenden Vorgang öffnen. Bei Deutsch, Französisch und Italienisch insbesondere Daten, Geldbeträge, Auswahl und Empfänger in der tatsächlichen Kundenvorschau prüfen.

## Intelligence und Sprachbedienung

Über die Kugel **Intelligence** öffnen. Sie lässt sich verschieben und über «Kugel andocken» zurücksetzen. Gedrückt halten startet auf unterstützten Geräten bewusst eine Sprachfrage. Erkannte Vorbereitungsbefehle führen vor jeder Übernahme in den korrigierbaren Entwurf. Im Auftrag und Schnelltermin führt **Diktieren** in denselben Weg. Der erkannte Text bleibt sofort korrigierbar. Erst **Vorschlag prüfen** strukturiert ihn; die bewusste Übernahme öffnet beziehungsweise ergänzt den bestehenden Entwurf. Bei fehlender Erkennung oder Mikrofonfreigabe direkt tippen. Die Oberfläche zeigt Beginn und Ende der Aufnahme. Es gibt keine zusätzliche Audioablage und keinen neuen Sprachdienst.

«Zeig mir die offenen Rechnungen» öffnet nach Prüfung die bestehende gefilterte Ansicht, ausschliesslich für berechtigte Rollen. Ein diktierter Termin zeigt aufgelöstes Datum und Fahrzeug zur Prüfung; mehrere oder unsichere Treffer erfordern eine bewusste Auswahl. Radsatz, Dauer und Verfügbarkeit folgen im Schnelltermin. Sprache allein bucht nichts. Zusatzarbeiten erscheinen als Positionen mit Menge und Einheit. Unbekannte Preise bleiben leer; ein erneutes Übernehmen desselben Vorschlags verdoppelt keine Position. Änderungen an bereits übernommenen Vorschlägen werden ausdrücklich zur Bearbeitung der bestehenden Positionen zurückgehalten. Eine Gratisservice-Zusage bleibt ein geschützter, halterbezogener Entwurf bis zur Bestätigung in der Fahrzeughistorie.

| Beispiel für die Spracheingabe | Nächster Schritt |
| --- | --- |
| «Morgen um 10 Uhr Müller zurückrufen.» | Als Geschäftsleitung **Rückruf prüfen** öffnen. «Morgen» bezieht sich auf den Tag des Diktats in der Schweiz. Datum, Uhrzeit und Nummer prüfen und erst dann speichern. Bei mehreren passenden Kontakten die Nummer selbst eintragen. |
| «Verschiebe den Golf auf morgen Nachmittag.» | Wähle den vorhandenen Auftrag und die genaue Zeit. Prüfe im Entwurf auch Abholung, Kapazität und Ersatzwagen. |
| «Welche Arbeiten hat Pascal heute noch offen?» | Bei mehreren gleichen Vornamen die Person klären. Als Mechaniker siehst Du nur die eigenen offenen Arbeiten über diese Abfrage. |
| «Was fehlt uns für morgen?» | Öffne die gemeinsame Vorbereitung für den nächsten Kalendertag. Der Stand muss abgeglichen sein. |
| «Zeig mir die Kunden, die seit einem Jahr nicht mehr hier waren.» | Die Kundenauswahl prüft den letzten abgeschlossenen Besuch über alle Fahrzeuge. Ohne belastbares Besuchsdatum erscheint kein Treffer. Niemand ist für eine Nachricht vorausgewählt. |
| «Erstelle eine Offerte für diesen Reifenbefund.» | Prüfe Fahrzeug, Satz und dokumentierten Befund. Eine vorhandene Offerte wird weiterverwendet. Offene Preise bleiben zu klären. |

Bei Rollen-, Garagen- oder Benutzerwechsel wird der Sprachentwurf geschlossen und verworfen. Bei geändertem Auftrag oder Fahrzeug wird die Übernahme gesperrt. Werkstattdiktate und anschliessende Korrekturen bleiben in der laufenden Sitzung beim ursprünglichen Auftrag, bis **Speichern** bestätigt wird; ein anderer Bearbeitungsstand wird nicht still überschrieben. Echte Mikrofone, Schweizer Dialekt sowie iPhone-/iPad-Geräte sind dadurch noch nicht nachgewiesen.

| Ansicht | Was sie beantwortet | Worauf Du achten solltest |
| --- | --- | --- |
| Fahrzeuge | Was ist am Fahrzeug dokumentiert? Zustand, Verlauf und Ausblick | Eindeutiges Fahrzeug, letzte Messung und Zeitpunkt prüfen. Ein Ausblick ist eine Schätzung. |
| Unternehmen | Welche Arbeit ist offen, wie sind Auslastung und finanzielle Entwicklung? | Zeitraum und Abgleich prüfen. Der Simulator verwendet veränderbare Annahmen. |
| Verkaufsradar | Welche Gesuche passen zu Bestand, Vermittlung und Wiedervorlagen? | Unsichere Treffer prüfen. Eine Vermittlung erfordert eine aktuelle Zustimmung. |
| Digitaler Geschäftsführer | Welche Punkte sind heute, diese Woche oder diesen Monat wichtig? | Zugriffsbereich und Aktualität prüfen. Nur bewusst bestätigte Einträge ins Gedächtnis übernehmen. |
| Was ich gelernt habe | Wie passen frühere Schätzungen zu tatsächlich abgeschlossenen Fällen? | Werkstatt, Offerten, Einkauf, Planung und Prognosen getrennt beurteilen. Bei zu wenig vergleichbaren Daten kann ein Vorschlag ausbleiben. |
| «Assistent» und «Chat & Kurzbefehle» | Wo finde ich den passenden Vorgang? | Ein Vorschlag kann ein Formular vorbereiten. Auswahl und Änderungen vor dem Speichern prüfen. |

Eine frühere Prognose muss für den Vergleich mit dem späteren Ergebnis erhalten bleiben. Bei geändertem Fahrzeug, Arbeitsumfang oder Betrieb die Aussagekraft erneut prüfen. Eine ausdrückliche Übernahme aus einem Vorschlag bezieht sich auf den offenen Entwurf.

**Texte im Assistenten.** Gib «Text verbessern» zusammen mit Deinem Text ein. Autohelfer bereinigt die Schreibweise und ergänzt auf Wunsch mit **Als Nachricht vorbereiten** eine Anrede und einen Gruss. Bei der Teamübergabe kannst Du eine **Kurzfassung** wählen und sie vor dem Teilen im Teamformular prüfen. «Hilfe» zeigt Beispiele für unterstützte Anfragen.

**Datenwege beachten.** Fahrzeugfilter, Textvorlagen und Diagnoseprüflisten laufen direkt im Browser. Der Assistent beantwortet unterstützte Fragen zum CRM. Es gibt keinen externen Textdienst mehr. Ein früher gespeicherter Zugangsschlüssel wird beim nächsten Verbinden des jeweiligen Betriebs aus dem zugänglichen Browserspeicher entfernt. Beim Anbieter bleibt der Schlüssel bis zum Widerruf gültig. Die Spracherkennung kann je nach Browser externe Dienste verwenden. Beim Scannen mit Tesseract werden Bibliothek und Sprachdaten nachgeladen. Erkannte Werte am Original prüfen. Für Funktionstests weder Originaldokumente noch fremde Kontaktdaten verwenden.

## Relevante Gegenproben

[Layout auf zwei Geräten](../tests/dashboard-sync.test.cjs) · [Pilot und Import](../tests/pilot-browser.py) · [Erstimportgrenzen](../tests/fleet.test.mjs) · [Aboverwaltung](../tests/subscriptions.test.mjs) · [Vorlagen](../tests/routine-browser.py) · [Verkauf](../tests/sales-browser.py) · [Kundenansichten](../tests/language-browser.py) · [Sprache](../tests/voice-browser.py) · [Lernverlauf](../tests/learn-history.test.cjs)

## Fällige Erinnerungen prüfen

Der Admin findet auf **Heute** einen einzigen kompakten Hinweis und prüft konkrete Vorschläge vor der Freigabe. Passende Zukunftstermine unterdrücken Einladungen je Fahrzeug und Anlass. Ein anderer Wagen desselben Kunden bleibt separat. Die externe App erhält ausschliesslich die erneut geprüfte Auswahl; der tatsächliche Versand braucht eine eigene Bestätigung. Fälligkeiten und Zweckberechtigungen sind unter **Mehr** erreichbar. Ablauf und Grenzen: [Kontaktprüfung](crm-kontaktpruefung.md).
