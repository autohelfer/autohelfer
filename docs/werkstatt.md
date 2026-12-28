# Vom ersten Kontakt bis zur Fahrzeugübergabe

Dieses Handbuch folgt einem normalen Werkstatttag. Die Bezeichnungen entsprechen der Oberfläche in [index.html](../index.html). Je nach Rolle, Auftrag und Verbindung sind nur die passenden Aktionen sichtbar. Die Werkstatt arbeitet am zugeteilten Auftrag. Der Kundendienst verwaltet die Planung und den Lagerbestand und nimmt abgeschlossene Arbeiten ab.

| Situation | Einstieg | Nächster Schritt |
| --- | --- | --- |
| Ein Fahrzeugausweis liegt vor | [Ausweis scannen](#fahrzeugausweis-scannen) | Zuordnung und Abweichungen prüfen, Original archivieren |
| Das Telefon klingelt | [Kunden und Fahrzeuge](#kunden-und-fahrzeuge) | Person und Fahrzeug suchen oder einen Gasttermin erfassen |
| Ein Radwechsel ist gewünscht | [Schnelltermin mit Reifen](#schnelltermin-mit-reifen) | Satz, Montageart und Zeit prüfen |
| Der gewünschte Tag ist voll | [Kapazität und Ersatzwagen](#kapazität-und-ersatzwagen) | Konflikt prüfen, bei Bedarf umteilen |
| Der Kunde gibt den Schlüssel ab | [Auftrag und Fahrzeugannahme](#auftrag-und-fahrzeugannahme) | Ankunft erfassen oder die Annahme dokumentieren |
| Der Mechaniker entdeckt einen Mangel | [Arbeit und Zeit](#arbeit-und-zeit) | Rückfrage erfassen oder Reifenkontrolle öffnen |
| Die Räder sind gewechselt | [Radsätze und Reifenverkauf](#radsätze-und-reifenverkauf) | Tatsächlichen Wechsel bestätigen, Bedarf prüfen |
| Das Auto kann abgeholt werden | [Abnahme und Übergabe](#abnahme-und-übergabe) | Auftrag freigeben, Kontakt und Übergabe bestätigen |

## Kunden und Fahrzeuge

1. Suche nach Name, Firma oder Kontrollschild. Prüfe bei mehreren Treffern die Telefonnummer und das Fahrzeug. Ein Kennzeichen allein beweist keine eindeutige Zuordnung.
2. Erfasse bei einer neuen Privatperson Vor- und Nachnamen, bei einer Firma den vollständigen Firmennamen einschliesslich Rechtsform in einem Feld. Prüfe einen Dublettenhinweis vor dem Speichern. Deaktivierte Kunden lassen sich reaktivieren. Beim Deaktivieren bleiben Fahrzeuge, Aufträge und Rechnungen erhalten.
3. Hinterlege am Fahrzeug mindestens Kontrollschild und Marke. Prüfe Halter, Fahrzeugdaten und die bestehende Historie vor einem neuen Auftrag. Startest Du den Schnelltermin aus der Kunden- oder Fahrzeugansicht, kontrolliere die Vorauswahl.
4. Bei einer Meldung über eine zeitgleiche Bearbeitung kopierst Du die eigene Eingabe, öffnest den Datensatz neu und übernimmst nur die noch fehlenden Angaben.

Für eine Aufgabe im Dashboard bei **To-Dos** auf **+** tippen. In der aufgeklappten Liste heisst die Schaltfläche **+ Notiz**. Für eine allgemeine Notiz genügt der Text. Du kannst die Farbe wählen oder «Dringend» markieren. Für «Rückruf» braucht es eine bestätigte Rufnummer mit Vorwahl. Prüfe eine vorgeschlagene Zuordnung, bevor Du sie übernimmst.

### Arbeit für heute und morgen

Unter **Heute** siehst Du als Admin die Anzahl eindeutig zugeordneter Fahrzeuge und die verbleibende Kapazität. Zwei Aufträge am gleichen Fahrzeug ergeben ein Fahrzeug. Offene Zuordnungen stehen separat. **Jetzt erledigen** führt Dich zum betroffenen Auftrag, zur Materialprüfung, Ersatzwagenzuteilung, Freigabe, Nachricht oder Rechnung. Rückfragen der Werkstatt und bereitzustellende Räder behalten ihre eigenen Listen. Die Auswahl einer Aufgabe bestätigt weder Kundenkontakt noch Zahlung. Ein bestätigter Kontakt entfällt aus dieser Liste.

**Bereit für morgen?** zeigt den nächsten Arbeitstag mit Datum, Zeit, Zuständigkeit und offenen Punkten. Die ausdrückliche Sprachfrage nach morgen meint den nächsten Kalendertag in der Schweiz, auch am Wochenende. Ein ausstehender Abgleich bedeutet, dass die Bereitschaft noch unklar ist.

## Fahrzeugausweis scannen

Die Funktion steht angemeldeten, aktiven Admins zur Verfügung. Öffne **Fahrzeugausweis scannen** beim Kunden, beim Fahrzeug oder im ersten Schritt des Schnelltermins. In der Fahrzeugakte führt **Fahrzeugausweis** zum Archiv und zu **Neuen Ausweis scannen**.

1. Fotografiere den aufgeklappten Ausweis möglichst gerade und ohne Reflexe. Du kannst auch ein bestehendes Bild oder ein PDF bis 8 MB wählen. Die lokale Erkennung liest bei PDF die erste Seite. Das Foto oder das vollständige PDF bleibt standardmässig als Original erhalten.
2. Für die Übergabe an den PC wählst Du dort **Mit iPhone scannen**. Öffne den QR-Code mit der iPhone-Kamera. Melde Dich auf beiden Geräten mit demselben Konto in derselben Betriebsart an. Vergleiche die Ziffern und tippe nach dem Fotografieren auf **An PC übergeben**. Alternativ öffnest Du auf dem Handy den Ausweisscanner und wählst **PC-Code eingeben**. Der Code gilt fünf Minuten. Die Übergabe allein legt noch keine Akte an.
3. Prüfe Fahrzeug und Halter. Fahrgestellnummer und Stammnummer dienen der Identifikation. Ein Kontrollschild allein reicht dafür bei einem Wechselschild nicht aus. Bei Bedarf über **Ändern** einen bestehenden Eintrag wählen. Einen Halterwechsel ausdrücklich bestätigen. Die bisherigen Fahrerangaben werden dabei entfernt.
4. Vergleiche die Werte mit dem Bild. Ein Tipp vergrössert es. Ergänze fehlende Angaben und markiere die gewünschten Änderungen. Bei bestehenden Werten bleiben Abweichungen zunächst abgewählt. Das Versicherungsfeld bezieht sich auf den Versicherer in Feld 09. Treibstoff wird anhand eindeutiger Typbezeichnung oder gleicher Typengenehmigung im CRM vorgeschlagen und muss bestätigt werden; bei unklaren Angaben bleibt die Auswahl offen. Policennummer bleibt manuell. Prüfe insbesondere Ziffern und Namen, auch bei guter Bildqualität.
5. **Auswahl speichern** sichert die bestätigten Daten und bei gesetztem Haken das Original. Für ein bekanntes Fahrzeug kannst Du auch bei nicht lesbaren Daten nur das Original ablegen. Bei einer Neuanlage zuerst die Pflichtangaben ausfüllen. Im Schnelltermin sind Kunde und Fahrzeug anschliessend ausgewählt. Der Termin wird getrennt gespeichert.

Das Archiv zeigt den neuesten und frühere Ausweise mit Datum. Dort kannst Du eine Version ansehen, herunterladen und drucken. Für PDF öffnet **Drucken** die PDF-Ansicht. Bei einer unterbrochenen Verbindung über **Bestätigung erneut abrufen** denselben Vorgang prüfen.

## Termin im Kalender

Öffne den gewünschten Tag im Kalender und wähle **Schnelltermin**. Prüfe den Tag auch bei einer vorausgefüllten Maske.

Auf dem iPhone öffnet sich für **Ankunft** und **Abholung** die Zeitauswahl des Geräts. Auch einzelne Minuten sind möglich. Am PC kannst Du weiterhin eine Viertelstunde aus der Liste wählen oder beispielsweise `815` für 08.15 Uhr eingeben.

Bei internen Arbeiten zeigt der Kalender die Beschreibung einmal an. Ein abweichendes Objekt oder ein eindeutig zugeordnetes eigenes Fahrzeug steht separat dabei.

- **Bestehender Kunde** · Wähle den aktiven Kunden und, falls bekannt, das Fahrzeug. «Ohne Fahrzeug» hält die Auswahl offen. Beschreibe die Arbeit, prüfe Dauer, Ankunft und Abholung. Das Abholdatum kann auf einen späteren Tag fallen.
- **Gast** · Wähle «Ohne Kundendaten fortfahren» und erfasse Name, Telefon, Fahrzeug und Arbeit als Kurznotiz. Erkennt die Suche eine passende Notiz ohne Kundentreffer, kann «Als Gasttermin speichern» direkt erscheinen. Öffne später den Auftrag und wähle «Kundendaten ergänzen». Prüfe bestehende Treffer oder lege Kunde und Fahrzeug an. Solange die Gastzuordnung offen ist, sind die digitale Annahme und die Rechnung gesperrt.
- **Wartekunde** · Aktiviere diese Option nur bei einem Kunden, der vor Ort wartet. Prüfe die Ankunftszeit besonders genau. Wartekunde und Ersatzwagen schliessen sich aus.
- **Zuteilung** · Wähle einen Mechaniker oder lasse die Auswahl offen. Speichere den Termin und kontrolliere im Kalender, ob Dauer, Zuteilung und eine allfällige Wagenreservation bestätigt sind.

Bei einer eindeutigen Fahrzeugauswahl genügt auf dem iPhone die Zeile mit Kontrollschild und Fahrzeug. Über **Ändern** öffnest Du die ganze Auswahl. Tippe eine häufige Arbeit an oder wähle **Diktieren** neben dem Arbeitsfeld. Beim Schliessen kannst Du eine begonnene Eingabe behalten.

**Zeiten prüfen** zeigt, welche Zeiten laut Tagesplan frei, belegt oder noch zu klären sind. Der Vorschlag berücksichtigt die gewählte Dauer, Arbeitszeit, Mittagspause, Zuteilung, Tageskapazität und bei Reifenmontage die Maschine. Eine Teilabsenz ist kein Nachweis dafür, zu welcher Zeit jemand da ist. Ohne verlässliche Planung prüfst Du die Zeit selbst. Mit einem Tipp übernimmst Du Zeitpunkt und Mechaniker. Eine freie Abholzeit am selben Tag wird ergänzt, wenn sie noch leer ist und niemand wartet. Eine eingegebene Abholung bleibt erhalten. Prüfe einen benötigten Ersatzwagen separat. Erst **Termin speichern** erfasst den Auftrag. Ein Vorschlag ist keine Reservation.

In der Tagesliste stehen Ankunft und Abholung für die Anwesenheit des Fahrzeugs. **Plan** bezeichnet die vorgesehene Arbeitsdauer. **Ist** zeigt bereits gestempelte Zeit beim Laden der Liste. Hinweise zu Radsatz, Material und Montiermaschine stehen direkt bei der Arbeit.

### Werkstatt füllen

Die Geschäftsleitung sieht auf der Startseite eine Kachel, sobald ein passender Kunde für eine freie Zeit gefunden wird. **Weitere Bereiche → Werkstatt füllen** und **Autohelfer-Kugel → Geschäftsführer → Werkstatt füllen** öffnen dieselbe Auswahl. In der Kugel funktioniert auch die Frage «Wie kann ich die Werkstatt füllen?».

1. Wähle oben das Zeitfenster. Die Suche umfasst heute und die folgenden 13 Kalendertage in Schweizer Zeit. Sie zeigt zusammenhängende Zeit pro Mechaniker anhand der Arbeitspläne, Kapazität, Abwesenheiten, bestehenden Termine, Mittagspause und bei Bedarf der Montiermaschine. Unklare Zuteilungen und fehlende Planzeiten schränken die Auswahl ein. Alle Vorschläge sind Alternativen. Keiner reserviert den Zeitraum.
2. Vergleiche höchstens fünf Kunden je Zeitfenster. Berücksichtigt werden fällige Services, kommende MFK-Vorbereitungen, bestätigter Reifenersatz sowie fällige versandte oder zugesagte Offerten. Offerten verwenden die Planzeit, Reifen die hinterlegten Richtzeiten. Service und MFK-Vorbereitung starten mit je zwei Stunden als Schätzung. Prüfe den konkreten Arbeitsumfang. Bei vorhandener Kalkulation siehst Du Offertbetrag und Marge. Eine angekündigte Lieferung zählt frühestens ab dem Folgetag. Unklaren Materialbedarf einer Offerte kannst Du zuerst im Auftrag prüfen.
3. **WhatsApp** öffnet den persönlichen Entwurf. Prüfe Empfänger, Text und Material. Sende selbst in WhatsApp und bestätige anschliessend nur den tatsächlichen Versand. Bestehende Kontaktsperren, Freigaben, Nachfassfristen und zuletzt bestätigte Kontakte werden berücksichtigt. **Anrufen** verlangt Deine Bestätigung der Telefonfreigabe. Bestätige das Gespräch erst nach erfolgreichem Kontakt. Eine telefonische Nachfrage zu einer offenen Offerte zählt in deren Nachverfolgung.
4. **Termin vereinbaren** öffnet den vorausgefüllten Schnelltermin oder die zugehörige Offerte. Die Belegung wird vor der Übergabe neu geprüft. Prüfe Zeit, Mechaniker, Kundenentscheid und Material und speichere erst dann. Es wird nichts bestellt.
5. **Später** verschiebt den Kunden in dieser Liste für die ganze Garage bis morgen oder um eine Woche. Die eigenständigen Fristen für Offerten bleiben erhalten. Nach einem bestätigten Kontakt greift für die Vorschläge ein Abstand von mindestens sieben Kalendertagen.

Wenn ein geplantes Zeitfenster durch Stornierung, Terminaufhebung oder Verschieben in den Papierkorb frei wird, erscheint bei eindeutiger Zuordnung ein kurzer Hinweis. **Kunden suchen** öffnet die Auswahl für diese Zeit. Der Kunde des abgesagten Termins bleibt dabei ausgeklammert.

### Kunde wählt die Zeit selbst

Bei einem offenen oder geplanten Kundenauftrag mit Fahrzeug kann der Kundendienst **Termine anbieten**. Mehrtagestermine, Ersatzwagen, ein gesetzter MFK-Termin, erfasste Arbeitszeit oder eine bereits erfolgte Ankunft schliessen diese Auswahl aus.

1. Wähle Mechaniker, benötigte Stunden und das früheste Datum. Prüfe die angebotenen Zeiten und Ressourcen. Bei belegter Reifenmontiermaschine ist der betroffene Vorschlag gesperrt.
2. Markiere passende Zeiten, bestätige die Prüfung und erstelle den Link. Kopiere ihn direkt oder bereite die Nachricht vor. Wer den Link erhält, kann über die [Terminseite](../termin.html) buchen. Behandle ihn vertraulich.
3. Der Link gilt sieben Tage und reserviert noch keinen Platz. Die bestätigte Buchung ersetzt die bisherige Planung dieses Auftrags. Prüfe das Ergebnis im Kalender. Bei einer Planänderung lässt sich ein noch offener Link widerrufen oder ersetzen.

## Kunden- und Fahrzeugdaten ergänzen

Auf schmalen Ansichten passen sich die Formulare für Kunden, Fahrzeuge, Aufträge, Offerten, Reifen und Rechnungen dem sichtbaren Bereich über der Bildschirmtastatur an. Kopf und Aktionen bleiben erreichbar. Nur der Formularinhalt scrollt. Beim Feldwechsel bleibt das aktive Feld auch bei bereits offener Tastatur sichtbar. Ein Hintergrundabgleich ausserhalb des Formulars setzt bewusstes Scrollen nicht zurück. Entwürfe, Fehler und die bestehenden Rückfragen beim Verwerfen bleiben erhalten. Die [lokale Mobilprüfung](../tests/mobile-forms-browser.py) simuliert Tastaturfläche und Verschiebung. Die Prüfung am echten iPhone steht noch aus.

Bei Kunde und Fahrzeug bleiben Identität, Kontakt beziehungsweise Halter und Werkstatthinweise direkt sichtbar. **Weitere Kundendaten** enthält Geburtsdatum, abweichende Rechnungs-E-Mail und Standardrabatt. **Weitere Fahrzeugdaten** enthält Stammnummer, Typengenehmigung und Versicherung. Die Zusammenfassung zeigt bereits erfasste Angaben, insbesondere einen gesetzten Rabatt. Auf- und Zuklappen ändert keine Werte; eine geprüfte OCR-Übernahme öffnet betroffene Details. Fehler bleiben zur Korrektur erreichbar. Die Öffnung wird innerhalb desselben Datensatzes und Zugriffsbereichs gemerkt.

## Schnelltermin mit Reifen

Wähle **Radwechsel** für Kompletträder oder **Reifenwechsel** für die Montage loser Reifen. Die Maske wertet auch den Arbeitstext aus. Eine reine Einlagerung ist kein Montageauftrag.

| Direkt sichtbar | Entscheidung |
| --- | --- |
| Arbeit | Radwechsel oder Reifenwechsel wählen; zusätzliche Arbeiten im selben Text erfassen. **Diktieren** führt in den korrigierbaren Entwurf. |
| Radsatz | Ein eindeutig passender eingelagerter Satz wird mit Saison und dauerhafter Nummer vorgeschlagen. Bei mehreren Sätzen bewusst den konkreten Satz wählen. «Kunde bringt mit» nur für tatsächlich mitgebrachte Räder verwenden. Unklaren Bestand zuerst klären. |
| Auswuchten | Direkt ändern und den einmaligen Zeitzuschlag kontrollieren. |
| Dauer und Termin | Vorschlag, Ankunft, Mechaniker und verfügbare Ressourcen prüfen. Eine gemischte Arbeit braucht eine bewusst gewählte Gesamtdauer. |

Unter **Reifenoptionen** bleiben Montageart, Ziel des demontierten Satzes, Offertwunsch, Bestellvormerkung, Zusatzzeit, Felgengrösse und Bestandsdetails erreichbar. Ein Offertwunsch oder eine Vormerkung bestellt nichts. Beim Gasttermin führt der Speicherversuch ebenfalls zur bewussten Satzwahl; bis zur sicheren Zuordnung sind Lagerzugriff und tatsächlicher Wechsel gesperrt.

**Zeitberechnung** · Das CRM verwendet die gemeinsam gespeicherte Grundzeit für Radwechsel oder Reifenmontage, dazu je einmal Lagerarbeit beim eingelagerten Satz und Auswuchten, sofern gewählt. Fehlen eigene Garagenzeiten, zeigt es ausdrücklich die bisherigen Standardzeiten **30 / 45 / 15 / 15 Minuten**. Damit ergeben Kompletträder aus dem Lager mit Auswuchten **60 Minuten**. Vorhandene ungültige Einstellungen werden zur Prüfung angehalten. [Planungszeiten einstellen](produkt.md#planungszeiten-für-räder-und-reifen).

Eine manuell gewählte Dauer bleibt erhalten. **Zur berechneten Dauer** übernimmt den Vorschlag erneut. Bei «Arbeit und Auswahl widersprechen sich» zuerst Text und Auswahl angleichen. Vor dem Speichern werden Einstellungen, Bestand und Halter erneut abgeglichen. Bei einer Änderung den Entwurf prüfen und erneut speichern. Die konkrete Satzwahl bleibt auch bei Zusatzarbeiten, manuell gewählter Dauer und Offertwünschen im Auftrag erhalten. Die Terminbuchung bewegt keine Räder.

## Kapazität und Ersatzwagen

**Mechaniker** · Die geplante Dauer zählt einmal am Ankunftstag, auch bei späterer Abholung. Für die verfügbare Zeit zählen Anstellungsperioden, Arbeitsplan, Absenzen und Produktivität. Prüfe bei einem Wiedereintritt die neuen Beschäftigungsdaten im Bereich Mitarbeiter und erhalte die früheren Perioden.

| Anzeige | Vorgehen |
| --- | --- |
| Grün | Verbleibende Zeit nach der Zuteilung prüfen. «Passt genau» bedeutet, dass keine Reserve bleibt. |
| Gelb | Offene Dauer, fehlende Zeiten oder unbestätigten Datenstand klären. |
| Rot | Grund lesen. Fehlende Stunden, Abwesenheit und ein Zeitkonflikt beim Wartekunden erfordern unterschiedliche Lösungen. Wenn angeboten, ist «Trotzdem speichern» möglich. |

«Speichern & umteilen» speichert zuerst den aktuellen Auftrag. Anschliessend wählst Du im Dialog **Anderen Auftrag umteilen** eine geeignete Arbeit und einen anderen Mechaniker aus. Prüfe danach beide Tagespläne. Bei einem noch offenen Terminlink kann die Umteilung gesperrt sein. Bereits begonnene Arbeiten gibt die Werkstatt über «Weitergeben» weiter.

**Ersatzwagen** · Prüfe im Wagenbuch den ganzen Zeitraum einschliesslich Rückgabetag. «Später festlegen» lässt den konkreten Wagen offen. Kontrolliere die Ausgabe unter **Ersatzwagen** und ergänze die Angaben im bestehenden Eintrag. Eine überfällige Ausgabe bleibt bis zur erfassten Rückgabe belegt. Erfasse bei der Rückgabe Datum, Kilometerstand, Tankstand und allfällige Schäden mit Fotos. Ein Rückgabestand unter dem Ausgabestand ist unzulässig. Bei einem Abgleichkonflikt zuerst die Reservation klären.

Im Schnelltermin und im Auftrag siehst Du einen möglichen Doppeltermin für das gleiche Fahrzeug. Prüfe bei Gastterminen eine übereinstimmende Notiz. Eine fehlende Uhrzeit oder Dauer kann die Zuordnung offenlassen. Ist der ausgewählte Ersatzwagen inzwischen vergeben, prüfst Du zuerst eine neue Zuteilung. Deine Arbeit bleibt im Formular. Bei einer erkannten Überschneidung bestätigst Du die separate Erfassung ausdrücklich. Diese Warnung berücksichtigt bereits bekannte Termine. Gleichzeitige Eingaben auf zwei Geräten sind weiterhin möglich.

Unter **Handlungsbedarf** findest Du auch offene Aufträge mit verstrichenem Termin und Fahrzeuge, die seit einem früheren Tag eingetroffen sind und noch keinen Arbeitsbeginn haben. Ein bearbeiteter Notiztext zählt dabei nicht als Arbeitsbeginn.

## Auftrag und Fahrzeugannahme

Unter **Aufträge** suchst Du nach Kunde, Fahrzeug, Kontrollschild, Arbeit oder Teil. Direkt sichtbar sind «Alle» und «Handlungsbedarf». Ein Auftrag mit mehreren offenen Punkten zählt einmal. Eine rechtzeitig erwartete Lieferung allein gilt noch nicht als Handlungsbedarf. Unter «Mehr» bleiben «Laufend», «Jetzt bestellen», «Überfällig», «Lieferung offen», «Material bereit», «Prüfen», «Abgeschlossen» und «Gelöscht» erreichbar. «Filter zurücksetzen» leert Suche und Zusatzfilter. Prüfe den Arbeitsstatus separat.

Auf breiten Ansichten bleiben Liste und Auftragsdetails nebeneinander bedienbar. Auf dem iPhone öffnen die Details von unten. Beim Schliessen bleiben Suche, Listenposition und Auswahl erhalten. Ein geöffneter Annahme-, Material- oder Freigabedialog bleibt beim Drehen vorne; seine Eingaben bleiben erhalten.

| Bereich der Auftragsmaske | Inhalt |
| --- | --- |
| Auftrag | Kunde, Fahrzeug, Arbeitsauftrag, Werkstatthinweis, Datum, Ankunft, Abholung, Mechaniker und Dauer |
| Arbeiten | Arbeitspositionen und weitere Leistungen prüfen |
| Material | Teile, Mengen und Materialpositionen prüfen |
| Checkliste | Vorlage wählen und offene Prüfpunkte kontrollieren |
| Mehr | Unter anderem Auftragsart, MFK-Termin, Unterschrift und KI-Text |

Für einen internen Auftrag erfasse Objekt oder Aufgabe und die Zuteilung. Bei der Aufbereitung eines eigenen Fahrzeugs ordne das konkrete Fahrzeug zu. Die geschützte **Interne Rechnung** verwendet die tatsächlichen Kosten dieses Auftrags. Der Ablauf kommt ohne Kundenofferte und Kundenrechnung aus. Besitzperioden, Garantie und zugesagte Leistungen: [Fahrzeugakte](crm-fahrzeugakte.md) (lokal abgenommen, noch nicht veröffentlicht).

Bei der Schlüsselübergabe kannst Du **Fahrzeug da** beziehungsweise **Fahrzeug eingetroffen** setzen. Für die dokumentierte Annahme öffnet der berechtigte Kundendienst beim gespeicherten Kundenauftrag mit eindeutigem Fahrzeug **Fahrzeug annehmen**. Warte auf einen vollständigen Datenabgleich.

1. **Auftrag & Wünsche** · Prüfe die Arbeit, trage den Kilometerstand ein und ergänze die Wünsche. Ein vereinbartes Kostendach ist der Gesamtbetrag in CHF inkl. MwSt. Ohne Vereinbarung bleibt das Feld leer.
2. **Rundgang** · Wähle den Zustand. Dokumentiere Vorschäden durch eine Beschreibung oder markiere sie auf einem Foto. Bei fehlender Prüfung wähle «Nicht geprüft». Es gibt vier Fahrzeugseiten und bis zu vier Detailfotos.
3. **Prüfen & signieren** · Gehe die Angaben gemeinsam durch. Lass den Kunden unterschreiben und wähle «Annahme bestätigen». Prüfe danach das gespeicherte **Annahmeprotokoll**. Die signierte Fassung gehört zu diesem Auftrag. Vor Mehrarbeit über dem vereinbarten Kostendach Rücksprache halten.

## Arbeit und Zeit

Unter **Gesamtes Team** erkennst du als Mechaniker die Belegung der anderen Mitarbeitenden mit Name und Zeit. Die Einträge «Teambelegung» haben keine Auftragsaktionen. Sobald ein Kollege den Auftrag übernimmt und die Weitergabe abgeglichen ist, schliesst sich die bisherige Detailansicht. Prüfe vor dem Weitergeben, dass deine eigenen Eingaben gespeichert sind.

1. Öffne den zugeteilten Auftrag und kontrolliere Fahrzeug, Arbeitsumfang und Hinweise aus der Annahme. Bei «Fahrzeug noch nicht da» muss der Kundendienst die Ankunft bestätigen. Interne und undatierte Arbeiten können direkt begonnen werden.
2. Prüfe die Uhr. Die Arbeitsaktion auf der Auftragskarte kann die Zeit bereits starten. Falls die Uhr noch steht, wähle im Auftrag **Start**. **Pause** unterbricht die Buchung. Ergänze bei Bedarf den Grund, etwa «Warten auf Ersatzteil». Mit **Fortsetzen** läuft die Zeit weiter. Wechselt derselbe Mechaniker die Arbeit, pausiert die bisherige Uhr. Frühere Zeitbuchungen bleiben auch nach einer Übergabe beim ausführenden Mechaniker.
3. Erfasse bei einer Unklarheit über **Rückfrage** den Sachverhalt. Der Kundendienst bearbeitet offene Rückfragen. Prüfe die Antwort und die Freigabe vor Zusatzarbeiten.
4. Arbeite die Checkliste ab und dokumentiere den Einbauentscheid bei den betroffenen Teilen. **Fertig** führt je nach Auftrag zum Reifenwechsel oder zur Abnahme. Kontrolliere den Abschluss und die gestoppte Uhr.

Unter **Zeiten und Fahrzeug → Zeit nachtragen** lassen sich tatsächlich geleistete Minuten bewusst ergänzen. Kontrolliere vorher die laufende Uhr und vorhandene Buchungen. Der Nachtrag verändert die geplante Dauer nicht. Bei Auftrags-, Fahrzeug- oder Zugriffswechsel wird der alte Dialog geschlossen; ein verspäteter Klick trägt nichts im anderen Vorgang ein.

## Radsätze und Reifenverkauf

### Vor dem Termin

Öffne **Reifenlager → Heute bereitstellen** oder **Nächster Arbeitstag**. Die Liste ist nach Ankunft geordnet. Gleiche Auftrag, Fahrzeug, Saison, Satznummer und Lagerplatz mit dem physischen Satz ab. Markiere erst danach die Bereitstellung. Ein Gasttermin, zwei mögliche Sätze oder ein Satz für zwei Termine verlangen eine Prüfung. Bei einer Termin- oder Lagerplatzänderung die Zuordnung nochmals kontrollieren.

Die gespeicherte Satzwahl führt die Bereitstellung. Mitgebrachte Räder erzeugen keine Lageraufgabe. Eine offene Offerte zum konkreten Satz erscheint zusätzlich als **Offerte prüfen**; der Reifenbefund bleibt sichtbar. Bei mehreren Offerten die passende Fassung bewusst öffnen und die Freigabe kontrollieren. Mehrere Probleme erzeugen keine zusätzlichen Auftragszeilen.

«Montagebereit» beschreibt die dokumentierte Beurteilung. «Bereitgestellt» bestätigt, dass die Räder für den konkreten Termin vorbereitet wurden. Für eine grüne Beurteilung verlangt das CRM unter anderem vier gültige Messwerte von mindestens 3 mm, einen passenden Prüftag und einen positiven Zustandsentscheid. **3 mm ist hier die Schwelle des CRM-Filters.** Ein gemeldeter Handlungsbedarf hat Vorrang.

### Reifen scannen

Öffne im laufenden Werkstattauftrag **Reifenkontrolle → Reifen scannen**. Beim digitalen Radwechsel wählst Du zuerst den Satz für die Einlagerung. Der Scan gehört dort zu den abgenommenen Rädern. Prüfe Fahrzeug, Saison und vorhandene Einlagerungsnummer. Bei bekannter Bereifung kannst Du **Satz stimmt · Messwerte erfassen** wählen.

1. Nimm die Flanke vorne links bei seitlichem Licht möglichst gerade und formatfüllend auf. **Foto wählen** und **Auslesen** funktionieren auch mit einem vorhandenen Bild. Mit **Weitere Beschriftung scannen** ergänzt Du Angaben aus einem zweiten Ausschnitt.
2. Vergleiche Marke, Modell, Dimension, Tragfähigkeits- und Geschwindigkeitsindex sowie XL mit dem Reifen. Korrigiere Lesefehler von Hand. Wähle **Alle vier geprüft · gleich** erst nach dem Vergleich aller vier Räder. Bei Mischbereifung wähle **Nur vorne · hinten scannen**. Bei Unterschieden innerhalb einer Achse brich ab und dokumentiere den Sonderfall im Auftrag.
3. Erfasse die vierstellige DOT-Datumsprägung pro Rad separat. Unlesbare Angaben kannst Du offen lassen. Bereits gespeicherte DOT bleiben bei leeren Feldern erhalten. Miss die Profiltiefe an jedem Rad mit einem Messgerät. Der Scanner beurteilt weder Profiltiefe noch Schäden.
4. Wähle den Ersatzbedarf und die betroffene Achse. **Befund übernehmen** füllt den Entwurf aus. Erst die Bestätigung der Reifenkontrolle oder des Radwechsels speichert den Befund. Prüfe den Vorschlag unter **Reifenlager → Reifenverkauf**. Preise, Offerte und Kontakt bleiben separate Schritte.

Der Browser lädt die Erkennung beim ersten Auslesen von der Autohelfer-Seite (rund 21 MB). Die Kamera benötigt Deine Freigabe. Die Auswertung läuft auf dem Gerät. Autohelfer speichert und überträgt kein Scannerfoto. Wenn die Kamera oder die Erkennung ausfällt, wähle **Manuell erfassen**.

### Bei der Kontrolle am Fahrzeug

Wähle im laufenden Auftrag **Reifenkontrolle**. Ist noch kein Satz erfasst, gib Saison, Marke und Grösse ein. Berücksichtige abweichende Hinterreifen. Erfasse den Kilometerstand und das Profil vorne links, vorne rechts, hinten links und hinten rechts. Wähle «In Ordnung», «Ersatz empfehlen» oder «Ersatz notwendig» und bei Bedarf die betroffene Achse. Speichere die Kontrolle. Bei unklarer Zuordnung klärt der Kundendienst den montierten Satz im Lager.

Ein erstmals am Fahrzeug erfasster Satz hat noch keine Einlagerungsnummer. Bei der ersten tatsächlichen Einlagerung erhält er seine dauerhafte Nummer. Verwende denselben Datensatz beim nächsten Wechsel. Der Lagerplatz ist separat veränderbar und kann nachgetragen werden.

Im Lager unter **Befund und Ersatzbedarf** Ersatzbedarf mit «Unbekannt», «Ja» oder «Nein» und die betroffene Achse festhalten. Ohne passende bestätigte Kontrolle bleiben fehlende Altwerte unbekannt. «NOK» allein bedeutet weder vier Ersatzreifen noch eine bestätigte Achse. Ein ausdrücklich verneinter Bedarf oder eine Notiz wie «Kein Schaden» gibt keine Verkaufsansprache frei. Bei alten Sätzen ist eine fehlende Hinterachsengrösse ungeklärt; gleiche Dimensionen erst bewusst bestätigen oder beide Grössen erfassen. Fehlende Messungen, DOT und Radzustände werden nicht ergänzt.

### Beim Abschluss des Wechsels

Gib im Dialog **Reifenwechsel** an, welche Räder tatsächlich montiert wurden und welcher Satz ins Lager geht. Berücksichtige auch mitgebrachte Räder, «Kein Wechsel durchgeführt» und «Keine Einlagerung». Wähle einen vorhandenen Rücklaufsatz, falls er bereits erfasst ist. Prüfe Umfang, vier Profilwerte, Ersatzbedarf und Lagerplatz vor der Bestätigung. Bei unklarer Bereitstellung zuerst den Kundendienst beiziehen. Prüfe nach dem Abschluss den montierten Satz und den eingelagerten Satz getrennt.

### Bei Ersatzbedarf

Öffne **Reifenlager → Reifenverkauf**. Niedriges Profil, alte DOT oder eine ungeklärte Notiz bleiben interne Prüfhinweise. Eine Offerte lässt sich aus einem datierten, dokumentierten Ersatzbedarf mit bestätigter Achse und passenden Dimensionen vorbereiten. Vorne oder hinten ergibt zwei Reifen; beide Achsen ergeben vier, bei Mischbereifung aufgeteilt nach Dimension. Unbekannte Preise bleiben offen. Prüfe zuerst Kunde, aktuelles Fahrzeug und konkreten Satz; eine vorhandene passende Offerte wird wieder geöffnet.

Der Fall zeigt den nächsten Schritt, etwa **Befund prüfen**, **Offerte prüfen**, **Antwort offen**, **Bestellung prüfen** oder **Auftrag prüfen**. Ein Werkstattauftrag ist kein Nachweis einer Lieferantenbestellung. Kundenentscheid, Bestellung, Wareneingang, Einbau und Rechnung bleiben getrennt. Auch nach Halterwechsel oder erledigtem Ersatz den bisherigen Fall und seinen Abschluss prüfen.

Eine Wechselbuchung unterdrückt die Wechsel-Einladung; der dokumentierte Schaden bleibt intern sichtbar. Vor einer Ansprache bisherigen Kundenentscheid und Kontakt beachten. Die [gemeinsame Kontaktprüfung](crm-kontaktpruefung.md) prüft vor Freigabe und App-Übergabe erneut Empfänger, Zweckberechtigung und aktuellen Fall. Erst nach tatsächlichem Versand den Kontakt bestätigen. Für die Schnellrechnung müssen gespeicherte Planung und tatsächlicher Wechsel übereinstimmen; verrechnet werden nur bestätigte Leistungen und eingebaute Teile.

## Abnahme und Übergabe

| Anzeige | Bedeutung |
| --- | --- |
| Offen / Termin / Eingeplant | Ohne Datum ist der Auftrag offen. Mit Datum erscheint «Termin». Erst mit Mechaniker und positiver Dauer erscheint «Eingeplant». |
| In Arbeit | Laufende und pausierte Arbeit bleiben als begonnen erkennbar. |
| Zur Abnahme | Der Mechaniker hat die Arbeit beendet. Der Kundendienst prüft Rückfragen, Checkliste und Einbauentscheide. |
| Freigegeben / Fakturiert | «Auftrag freigeben» bestätigt die interne Abnahme. Die Kundenfreigabe für Mehrarbeit und die Rechnung sind eigene Vorgänge. |

Bestätige **Kunde informiert** erst nach erfolgtem Kontakt und **Abgeholt** erst bei tatsächlicher Übergabe. Die geplante Abholzeit erzeugt keinen Übergabenachweis. Kontrolliere eine offene Ersatzwagenrückgabe im Wagenbuch.

## Prüffälle für Änderungen

Die folgenden Fälle eignen sich für automatisierte Tests und eine Sichtprüfung mit synthetischen Daten. Die Funktionsnamen sind Suchbegriffe in [index.html](../index.html).

| Prüffall und erwartetes Ergebnis | Einstieg im Code | Bestehende Tests |
| --- | --- | --- |
| Gasttermin bleibt bis zur Zuordnung für die Rechnung gesperrt | `stQuickNote`, `stErgaenzen`, `stSave` | [Gasttermin](../tests/schnelltermin-gast.test.cjs) |
| Mitgebrachte Räder lösen keine Lagerbereitstellung aus. Gemischte Arbeiten erfordern eine Gesamtdauer. | `stTireCalc`, `stTireStock`, `stTireCheck` | [Reifenplanung](../tests/reifenplanung.test.cjs) |
| Eine fehlgeschlagene Speicherung öffnet keine Umteilung. Eine offene Rückgabe blockiert den Wagen. | `acPlan`, `ewVergeben` | [Zuteilung](../tests/schnelltermin-mechaniker.test.cjs), [Werkstattplan](../tests/werkstattplan.test.cjs) |
| Die digitale Buchung bietet keine Zeit mit belegter Montiermaschine an. | `ahBooking`, `tmConflict` | [Terminwahl](../tests/booking-browser.py) |
| Eine ungültige Annahme verändert weder Kilometerstand noch Ankunft. | `ahIntake`, `ah_vehicle_intake` | [Annahme](../tests/fahrzeugannahme.test.mjs) |
| Beim Fahrzeugwechsel läuft pro Mechaniker nur eine Uhr. | `mechStarteArbeit`, `mechUebergebeAuftrag` | [Zeiterfassung](../tests/zeiterfassung.test.cjs) |
| Erstkontrolle ohne Nummer, erste Einlagerung mit Nummer, erneuter Wechsel mit derselben Nummer | `inspectMounted`, `ah_workshop_tire_change` | [Kontrolle](../tests/mounted-inspection-browser.py), [Wechsel](../tests/reifenwechsel.test.mjs) |
| Ein unsicherer Halterbezug verhindert eine unpassende Verkaufsaktion. | `rlWorkPlan`, `openReifenVerkaufsliste` | [Bereitstellung](../tests/reifenservice.test.cjs), [Verkauf](../tests/reifenverkauf.test.cjs) |
| Konkreter Satz, Ganzminuten, unbekannte Altwerte und verneinter Ersatzbedarf bleiben über Planung, Wechsel und Offerte konsistent. | `rlTirePlan`, `ahSettings.tireTimes`, `rvCandidates` | [Plan und Migration](../tests/tire-plan.test.mjs), [Befund](../tests/warehouse-findings.test.cjs), [Reifenalltag im Browser](../tests/tire-flow-browser.py) |
| Ein geöffneter Nachrichtenentwurf gilt nicht als bestätigter Kontakt. | `calAuftragsStand`, `ahServiceVermerk` | [Auftragsstatus](../tests/auftrag-status.test.cjs) |

### Selbstlernende Arbeitszeiten im Schnelltermin

Bei gleicher Fahrzeugkonfiguration und exakt gleicher Arbeitsbeschreibung schlägt der Schnelltermin nach mindestens fünf gültigen abgeschlossenen Aufträgen eine gepufferte Dauer in Fünfminutenschritten vor. Grundlage: Median mit 8 % Reserve oder 80. Perzentil, je nachdem welcher Wert höher ist. Höchstens 30 Fälle aus drei Jahren; starke Ausreisser, zweifelhafte Stempelungen, Mehrpersonenaufträge und zusätzliche Arbeiten werden ausgeschlossen. Bei genügend Fällen des gewählten Mechanikers wird dessen vergleichbare Arbeitszeit verwendet, ohne Rangliste oder Leistungsbewertung. Bei fehlenden Daten gilt die bisherige Planung. Manuell gewählte Dauer bleibt erhalten; der Vorschlag kann ausdrücklich wieder übernommen werden. Der Reifenprozess bleibt unverändert.

Die Kugel beantwortet für die Geschäftsleitung Fragen nach durchschnittlicher Arbeitszeit, wiederholt unterschätzter Planzeit und länger als verrechnet dauernden Arbeiten. Verrechnete Zeiten werden nur aus eindeutigen Stunden-/Minutenpositionen ermittelt, nicht aus Pauschalen oder Preisen. Es erfolgen keine Änderungen an alten Aufträgen, Zeiten, Rechnungen oder Preisen.

### Frühwarnsystem für Abholtermine

Im Tagesplan erscheint eine beschriftete Ampel für eindeutig zugeordnete Aufträge mit vereinbarter Abholzeit: grün (im Zeitplan/abholbereit), orange (gefährdet) oder rot (voraussichtlich verspätet). Im Kalender ist eine fehlende Prognose kein Grün. Auf der Startseite werden nur gefährdete Abholungen aufgeführt; in der Kugel beispielsweise «Welche Termine sind gefährdet?». Die Anzeige aktualisiert sich bei Abgleich und minutenweise während die Anwendung geöffnet ist.

Die Schätzung berücksichtigt bestätigte Stempelungen, aktuelle und geplante Aufträge derselben Person, gelernte Zeiten bei eindeutig passendem Fahrzeug/Arbeitsumfang, bestehende Arbeitsfenster, Nettokapazität, Absenzen sowie zehn Minuten für den Abschluss. Die Prognose verwendet die längere von Plan- und gelerntem Zeitansatz; die gespeicherte Planzeit bleibt unverändert. Die Mittagspause wird ausgespart. Bei fehlender Dauer, offenen Freigaben, fehlendem Material, unklarer Stempelung oder Teilabsenz wird keine erfundene Fertigstellungszeit angezeigt. Bei möglicher freier Zuteilung erscheint ein Prüfhinweis, nicht eine automatische Umteilung.

«Nachricht prüfen» verwendet den bestehenden Kontaktprozess mit einer bearbeitbaren Verzögerungsvorlage. Kein automatischer Versand, keine automatische Verschiebung oder Bestellung, keine Leistungsauswertung einzelner Mitarbeiter. Der Empfänger wird wie bisher vor der Übergabe geprüft. Auch bei zugewiesenen Ersatzwagen bleibt die Verfügbarkeit ein Prüfhinweis. Keine Hintergrundüberwachung bei geschlossener App.

### Gemeinsame Kunden- und Fahrzeugsuche

Im Auftrag oder in der Offerte Name, Firma, Ort, Telefon, Schild, VIN-Endung oder Modell kombinieren. Erst den passenden Treffer wählen. Bei mehreren Fahrzeugen das Kontrollschild prüfen. Ähnliche Namen und frühere abgeschlossene Arbeiten sind als Hinweise gekennzeichnet. Diktieren verwendet bei Verfügbarkeit die Spracherkennung des Browsers. Eine Offerte bleibt manuell. Bei fehlendem Treffer vor dem Wechsel ins Stammdatenformular den Hinweis zu ungespeicherten Änderungen beachten.


## Garagengedächtnis

In der Autohelfer-Kugel öffnet **Garagengedächtnis** die Suche über dokumentierte Kundenbemerkungen und Werkstattaufträge. Der aktuelle Kunde oder das aktuelle Fahrzeug begrenzt die Suche. «Ähnliche Werkstattfälle» nutzt abgeschlossene Aufträge und verzichtet auf die Anzeige der Kundenbemerkungen. Es handelt sich um dokumentierte Vergleichsfälle, nicht um Diagnosen. Ausgeführte Arbeiten müssen im Original geprüft werden. Die Suche verwendet Stichworte; sie ist keine freie semantische Analyse.

In der Auftragsmaske werden die Kundenbemerkung und bis zu zwei frühere Aufträge zum aktuellen Fahrzeug als aufklappbarer Kontext angezeigt. Keine automatische Übernahme. Die geschützte Fahrzeugakte bietet weiterhin Notizen, Zusagen und Garantien; im Gedächtnis des ausgewählten Fahrzeugs werden passende interne Notizen und offene Zusagen angezeigt. Das Original kann geöffnet werden.

«Merk dir: …» bereitet beim ausgewählten Fahrzeug eine Notiz bzw. bei einer erkennbaren Leistungszusage den vorhandenen Zusageentwurf vor. Beim ausgewählten Kunden wird die vorhandene Kundenbemerkung zur Bearbeitung geöffnet. Erst die bewusste Bestätigung im jeweiligen Formular speichert; bestehende Entwürfe bleiben geschützt. Über das Geschäftsführer-Gedächtnis werden weiterhin Ziele und Entscheide verwaltet. Keine neue Datensammlung, keine Bestellung, kein Nachrichtenversand.

Die Geschäftsleitung kann mit abgeglichenen Daten **Offene Empfehlungen** am ausgewählten Fahrzeug nachschlagen. In der Auftragsmaske erscheinen bis zu drei Hinweise, dringende zuerst. Die Quelle ist der aktuelle Punkt in der Fahrzeugakte. Ein Mangel aus einem früheren Auftrag muss dort noch gleichlautend dokumentiert sein. Bei unklarem Halter, geändertem Befund, gelöschtem Eintrag oder künftigem Datum wird keine Erinnerung ausgegeben. Die Erinnerung entfällt für einen erledigten Punkt, einen passenden abgehakten Checklistenpunkt oder einen eindeutig bestätigten Einbau des benannten Teils in einem späteren abgeschlossenen Auftrag. Eine Bestellung oder eine ähnliche Beschreibung genügt dafür nicht. Die Originale bleiben unverändert. Bei anderen Formulierungen muss das Team die Erledigung in der Fahrzeugakte bestätigen.

**Lieferantenwissen** zeigt die internen Bemerkungen aus dem abgeglichenen Lieferantenstamm. Die Trefferdarstellung enthält weder Kontaktdatenfelder noch Anhänge. Mit «Quelle öffnen» lässt sich der Eintrag im Original überprüfen. Bei unklarem Abgleich bleibt diese Suche gesperrt.

Die Kugel versteht auch «Was haben wir beim letzten Mal gemacht?», «Welche Empfehlungen sind noch offen?» und «Was wissen wir über den Lieferanten Musterteile?». Bei einer einzelnen Quelle führt die Antwort direkt zum Original. Bei mehreren Treffern lässt sich die Quelle in der Trefferliste auswählen. Das angewählte Fahrzeug bestimmt den Bezug des letzten Auftrags und der Empfehlungen.

Mechaniker sehen im zugewiesenen offenen Werkstattauftrag unter **Frühere eigene Aufträge am Fahrzeug** bis zu drei ältere, abgeschlossene eigene Aufträge am selben Fahrzeug für dieselbe Kundschaft. Der Hinweis enthält nur Datum und technische Kategorien aus abgehakten Checklisten und damaligen Befunden. Bei Umteilung, unklarer Zuordnung oder fehlendem Abgleich entfällt die Anzeige. Freitexte, Lieferantenbemerkungen, Kundennotizen und Geldbeträge sind kein Bestandteil dieser Hinweise.

## Kundenradar – Früherkennung und persönliche Rückgewinnung

Die Geschäftsleitung öffnet **Kundenradar** über die Startseite, weitere Bereiche oder die Autohelfer-Kugel. Die priorisierte Wochenansicht zeigt zunächst höchstens fünf Kunden; bei Bedarf alle Kandidaten und nur Fahrzeuge mit eingelagerten Rädern. Die Liste wird aus dem gemeinsamen Datenbestand beim Öffnen und im laufenden Betrieb aktualisiert, nicht als zweiter Kundenbestand gespeichert.

Die Früherkennung nutzt mindestens zwei vergleichbare Abstände zwischen drei belegten abgeschlossenen Besuchen. Mehrere Aufträge innerhalb von 14 Tagen zählen als ein Besuch. Der Median und die beobachtete Streuung ergeben den erwarteten Wiederbesuch, bei einem stabilen Rhythmus frühestens 14 bis 30 Tage davor einen Hinweis. Jährliche bzw. zweijährige Kunden bleiben vor ihrem individuellen Zeitfenster unauffällig. Saisonwechsel benötigen zwei dokumentierte gleichsaisonale Wechsel und einen aktuell eingelagerten Satz. Bestätigte Servicefälligkeiten ergänzen den Besuchsrhythmus. Unklare Daten, Halterwechsel, offene Aufträge, künftige Termine, zurückgestellte Kunden und kürzliche Kontakte unterdrücken Vorschläge. Der Hinweis ist keine Feststellung, dass jemand die Garage gewechselt hat.

**WhatsApp/E-Mail** öffnen ausschliesslich den bestehenden persönlichen Entwurf der Verkaufs- und Kontaktprüfung. Empfänger, Text und Kontaktfreigabe prüfen und selbst senden. **Anrufen** setzt eine bewusst bestätigte Telefonberechtigung voraus; das Öffnen der Nummer ist kein Gesprächsnachweis. Ein für denselben Kunden passend belegtes Zeitfenster aus **Werkstatt füllen** lässt sich im bestehenden Planungsvorgang prüfen. Es wird kein Termin automatisch reserviert.

Wenn jemand das Profil gleichzeitig bearbeitet, bleibt die offene Rückmeldung sichtbar. Prüfe den aktuellen Stand vor dem erneuten Speichern. Bereits erledigte Services und reservierte Gasttermine mit passendem Kontrollschild werden beim Erstellen der Vorschläge berücksichtigt.

Rückmeldungen werden mit aktueller Revision im bestehenden gemeinsamen Kundenprofil unter `customerRadar` gespeichert. Die Kontaktpause und der Verzicht auf weitere Radar-Ansprache wirken geräteübergreifend. Für umfassende Änderungen der Kontaktberechtigungen dient weiterhin die zentrale Kontaktprüfung. Eine bestätigte telefonische Rückmeldung ergänzt den vorhandenen Kontaktverlauf; eine WhatsApp-/Mail-Übergabe zählt erst nach separater Versandbestätigung. Dokumentierte Rückkehr innerhalb von 90 Tagen nach bestätigtem Kontakt und zugeordneten fakturierten Beträgen wird separat ausgewiesen. Sie belegt keine Kausalität oder Gewinnprognose. Historischer Umsatz ist der belegte Umsatz der 12 Monate vor dem letzten Besuch.

Keine neuen externen Datenquellen, kein automatischer Versand, keine gespeicherte Liste vermeintlich verlorener Kunden.
