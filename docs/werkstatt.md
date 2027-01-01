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

Unter **Fahrzeuge** kannst Du mehrere Merkmale kombinieren. Gib zum Beispiel «Diesel ab 2019 unter 80’000 km» ein und wähle **Filtern**. Prüfe die angezeigten Kriterien. Fehlt die Erstzulassung oder der Kilometerstand, erscheint das Fahrzeug bei diesem Beispiel nicht.

Für eine Aufgabe im Dashboard bei **To-Dos** auf **+** tippen. In der aufgeklappten Liste heisst die Schaltfläche **+ Notiz**. Für eine allgemeine Notiz genügt der Text. Du kannst die Farbe wählen oder «Dringend» markieren. Für «Rückruf» braucht es eine bestätigte Rufnummer mit Vorwahl. Prüfe eine vorgeschlagene Zuordnung, bevor Du sie übernimmst.

### Arbeit für heute und morgen

Unter **Heute** siehst Du als Admin die Anzahl eindeutig zugeordneter Fahrzeuge und die verbleibende Kapazität. Zwei Aufträge am gleichen Fahrzeug ergeben ein Fahrzeug. Offene Zuordnungen stehen separat. **Jetzt erledigen** führt Dich zum betroffenen Auftrag, zur Materialprüfung, Ersatzwagenzuteilung, Freigabe, Nachricht oder Rechnung. Rückfragen der Werkstatt und bereitzustellende Räder behalten ihre eigenen Listen. Die Auswahl einer Aufgabe bestätigt weder Kundenkontakt noch Zahlung. Ein bestätigter Kontakt entfällt aus dieser Liste.

**Bereit für morgen?** zeigt den nächsten Arbeitstag mit Datum, Zeit, Zuständigkeit und offenen Punkten. Fehlen Ankunft, Dauer oder Mechaniker, siehst Du für jede Lücke eine eigene Schaltfläche. Tippe darauf und ergänze die Angabe im Auftrag. Bei **Mechaniker zuteilen** wählst Du die Person im Team. Erst nach dem Speichern und Abgleich gilt der Punkt als erledigt. Die ausdrückliche Sprachfrage nach morgen meint den nächsten Kalendertag in der Schweiz, auch am Wochenende. Ein ausstehender Abgleich bedeutet, dass die Bereitschaft noch unklar ist.

### Werkstatt im Blick

Unter **Heute** findest Du als Admin gefährdete Abholungen, wartende Kunden und blockierte Arbeiten. Die Übersicht erscheint bei abgeglichenen Daten, sobald etwas zu prüfen ist. Die nächste gefährdete Abholung des heutigen Tages steht vorne. Danach folgen überfällige Abholungen und spätere Tage. Öffne **weitere Abholungen**, um die übrigen Fälle zu sehen. Schon die eingeklappte Zeile nennt überfällige oder voraussichtlich verspätete Abholungen.

**Zuständig** bezeichnet die zugeteilte Person. Bei **Zuteilung offen** fehlt der Name, bei **Zuteilung prüfen** ist er nicht eindeutig im Team zu finden. Eine Alternative ist ein Vorschlag. Die vereinbarte Abholung und die geschätzte Fertigstellung bleiben getrennt.

Ab zehn Minuten ohne Arbeitsbeginn erscheint die Wartezeit beim betreffenden Auftrag. Fehlt ein Abholtermin, siehst Du Wartezeiten, Pausen, offene Rückfragen und Materialprobleme auch ohne Prognose. Jeder Auftrag hat in dieser Übersicht höchstens eine Zeile. Tippe auf **Auftrag** oder auf die betreffende Arbeit. **Nachricht prüfen** öffnet den Entwurf. Die Übersicht verschiebt keine Termine und meldet niemandem automatisch eine Verspätung.

## Fahrzeugausweis scannen

Die Funktion steht angemeldeten, aktiven Admins zur Verfügung. Öffne **Fahrzeugausweis scannen** beim Kunden, beim Fahrzeug oder im ersten Schritt des Schnelltermins. In der Fahrzeugakte führt **Fahrzeugausweis** zum Archiv und zu **Neuen Ausweis scannen**.

1. Fotografiere den aufgeklappten Ausweis möglichst gerade und ohne Reflexe. Autohelfer prüft Fotos auf dem Gerät. Bei wenig Licht, geringer Auflösung, unscharfer Schrift oder möglicher Spiegelung kannst Du gleich neu fotografieren. Den Hinweis siehst Du auch vor der Übergabe an den PC. Er ist eine Hilfe und kann sich irren. Du kannst auch ein bestehendes Bild oder ein PDF bis 8 MB wählen. Die lokale Erkennung liest bei PDF die erste Seite. Das Foto oder das vollständige PDF bleibt standardmässig als Original erhalten.
2. Für die Übergabe an den PC wählst Du dort **Mit iPhone scannen**. Öffne den QR-Code mit der iPhone-Kamera. Melde Dich auf beiden Geräten mit demselben Konto in derselben Betriebsart an. Vergleiche die Ziffern und tippe nach dem Fotografieren auf **An PC übergeben**. Alternativ öffnest Du auf dem Handy den Ausweisscanner und wählst **PC-Code eingeben**. Der Code gilt fünf Minuten. Die Übergabe allein legt noch keine Akte an.
3. Prüfe Fahrzeug und Halter. Fahrgestellnummer und Stammnummer dienen der Identifikation. Ein Kontrollschild allein reicht dafür bei einem Wechselschild nicht aus. Bei Bedarf über **Ändern** einen bestehenden Eintrag wählen. Einen Halterwechsel ausdrücklich bestätigen. Die bisherigen Fahrerangaben werden dabei entfernt.
4. Vergleiche die Werte mit dem Bild. Ein Tipp vergrössert es. Orange markiert sind fehlende, unsichere oder abweichende Angaben. Vergleiche insbesondere **Unsicher · prüfen** mit dem Foto. Korrigiere den Wert oder bestätige ihn mit dem Haken. Ohne Haken bleibt der bisherige Wert erhalten. Unter **Weitere und unveränderte Felder** kannst Du auch die anderen Angaben prüfen. Das Versicherungsfeld bezieht sich auf den Versicherer in Feld 09. Treibstoff wird anhand eindeutiger Typbezeichnung oder gleicher Typengenehmigung im CRM vorgeschlagen und muss bestätigt werden; bei unklaren Angaben bleibt die Auswahl offen. Policennummer bleibt manuell. Prüfe insbesondere Ziffern und Namen, auch bei guter Bildqualität.
5. **Auswahl speichern** sichert die bestätigten Daten und bei gesetztem Haken das Original. Für ein bekanntes Fahrzeug kannst Du auch bei nicht lesbaren Daten nur das Original ablegen. Bei einer Neuanlage zuerst die Pflichtangaben ausfüllen. Im Schnelltermin sind Kunde und Fahrzeug anschliessend ausgewählt. Der Termin wird getrennt gespeichert.

Das Archiv zeigt den neuesten und frühere Ausweise mit Datum. Dort kannst Du eine Version ansehen, herunterladen und drucken. Für PDF öffnet **Drucken** die PDF-Ansicht. Bei einer unterbrochenen Verbindung über **Bestätigung erneut abrufen** denselben Vorgang prüfen.

## Termin im Kalender

Bestehenden Termin ändern · [Termin verschieben](#termin-verschieben)

Wähle den Tag in der Wochenleiste oder tippe direkt auf das Datum. Die einfachen Pfeile neben dem Datum wechseln den Tag, die Doppelpfeile neben der Woche wechseln die Woche. Du kannst die Wochenleiste auch seitlich wischen. **Heute** bringt Dich zum aktuellen Tag zurück. **Woche** öffnet die Wochenübersicht.

Mit **+ Termin** öffnest Du den Schnelltermin für den ausgewählten Tag. Datum, Tageswechsel und **+ Termin** bleiben auch beim Scrollen sichtbar. Prüfe das Datum und gib die vereinbarten Uhrzeiten ein.

**Ankunft** und **Abholung** zeigen die geplanten Zeiten. **Fertig ca.** unter der Abholung ist eine Schätzung der Werkstatt. Sie ändert den vereinbarten Abholtermin nicht. Tippe auf die freie Zeit für die Kapazität pro Person oder auf **prüfen** für offene Punkte. Unter **Mehr** findest Du die Absenzen, die zusätzlichen Filter für Wartekunden und Ersatzwagen sowie **+ Auftrag**.

**Material** zeigt pro Auftrag die nächste Bestellfrist, den Lieferstand oder einen offenen Prüfpunkt. «Bestellen bis» nennt die früheste offene Frist. Bei «Bestellt» steht der nächste bekannte Liefertermin oder ein Hinweis zur Prüfung. «Da» bedeutet, dass alle benötigten Teile als vorhanden oder reserviert bestätigt sind. Tippe auf den Status, um die [Materialplanung](teile-und-finanzen.md#1-material-planen) mit den einzelnen Teilen zu öffnen. Das löst keine Bestellung aus.

Auf dem iPhone öffnet sich für **Ankunft** und **Abholung** die Zeitauswahl des Geräts. Auch einzelne Minuten sind möglich. Am PC kannst Du weiterhin eine Viertelstunde aus der Liste wählen oder beispielsweise `815` für 08.15 Uhr eingeben.

Bei internen Arbeiten zeigt der Kalender die Beschreibung einmal an. Ein abweichendes Objekt oder ein eindeutig zugeordnetes eigenes Fahrzeug steht separat dabei.

- **Bestehender Kunde** · Wähle den aktiven Kunden und, falls bekannt, das Fahrzeug. «Ohne Fahrzeug» hält die Auswahl offen. Beschreibe die Arbeit, prüfe Dauer, Ankunft und Abholung. Das Abholdatum kann auf einen späteren Tag fallen.
- **Gast** · Wähle «Ohne Kundendaten fortfahren» und erfasse Name, Telefon, Fahrzeug und Arbeit als Kurznotiz. Erkennt die Suche eine passende Notiz ohne Kundentreffer, kann «Als Gasttermin speichern» direkt erscheinen. Öffne später den Auftrag und wähle «Kundendaten ergänzen». Prüfe bestehende Treffer oder lege Kunde und Fahrzeug an. Solange die Gastzuordnung offen ist, sind die digitale Annahme und die Rechnung gesperrt.
- **Wartekunde** · Aktiviere diese Option nur bei einem Kunden, der vor Ort wartet. Ein Termin, der mit Abschluss über die Mittagspause reicht, erscheint mit einem Hinweis. Die Suche schlägt eine Zeit ausserhalb der Pause vor. Wartekunde und Ersatzwagen schliessen sich aus.
- **Zuteilung** · Wähle einen Mechaniker oder lasse die Auswahl offen. Speichere den Termin und kontrolliere im Kalender, ob Dauer, Zuteilung und eine allfällige Wagenreservation bestätigt sind.

Nach der Fahrzeugwahl siehst Du auf iPhone, iPad und PC nur noch das gewählte Fahrzeug mit Kontrollschild. Stehen mehrere Fahrzeuge zur Wahl, bleibt die Auswahl offen, bis Du eines auswählst. Über **Ändern** öffnest Du die ganze Auswahl. Tippe eine häufige Arbeit an oder wähle **Diktieren** neben dem Arbeitsfeld. Beim Schliessen kannst Du eine begonnene Eingabe behalten.

**Freie Zeit wählen** zeigt nach Eingabe von Arbeit und Dauer je eine passende Ankunft am Vormittag und Nachmittag, soweit verfügbar. Eine eingetippte Ankunft gilt als frühester Wunsch. Unter **Alle Zeiten** findest Du das ganze Tagesraster mit freien und belegten Zeiten. Tippe auf eine freie Zeit, um Ankunft und Mechaniker zu übernehmen. Die von Dir gewählte Dauer bleibt erhalten.

Ändert der Kunde seinen Wunsch, tippe auf eine andere freie Zeit. Die berechnete Abholung wechselt mit. Bei einer Stunde Arbeit ab 07.30 Uhr ist sie beispielsweise um 08.40 Uhr, nach einem Wechsel auf 14.00 Uhr um 15.10 Uhr. Hast Du die Abholung selber eingegeben, bleibt sie fest. Ist die Zeit zu knapp, siehst Du einen Hinweis.

Die Vorschläge berücksichtigen Dauer, Arbeitszeit, Mittagspause, Zuteilung, Tageskapazität und bei Reifenmontage die Maschine. Eine Teilabsenz belegt keine bestimmte Anwesenheitszeit. Ohne verlässliche Planung prüfst Du die Zeit selbst. Prüfe einen benötigten Ersatzwagen separat. Erst **Termin speichern** erfasst den Auftrag. Ein Vorschlag ist keine Reservation.

**Abholung vorschlagen** · Wenn das Abholfeld leer ist und niemand wartet, enthält der Vorschlag zehn Minuten für den Abschluss. Die angezeigte Uhrzeit wird wie die Prognose auf die nächsten fünf Minuten aufgerundet. Die Pause von 12 bis 13 Uhr bleibt frei. Für eine Stunde ab 08.00 Uhr ergibt sich bei freier Werkstatt 09.10 Uhr, ab 11.00 Uhr 13.10 Uhr. Das ist die früheste Abholung. Für mehr Reserve kannst Du eine spätere Zeit vereinbaren.

Endet die Arbeit um 17.00 Uhr, prüft die Suche den nächsten Einsatz derselben Person. Ist der Morgen frei, siehst Du das Abholdatum und 07.40 Uhr. Erst beim Antippen der freien Zeit wechseln Datum und Uhrzeit der Abholung. Der Beginn bleibt am ursprünglichen Tag. Bei einem Wartekunden, einem Ersatzwagen oder unklarer Verfügbarkeit gibt es keinen automatischen Vorschlag über Nacht.

In der Tagesliste stehen Ankunft und Abholung für die Anwesenheit des Fahrzeugs. **Plan** bezeichnet die vorgesehene Arbeit an diesem Tag. **Total** ist die Dauer aller Einsätze. **Ist** zeigt die bisher gestempelte Zeit für den ganzen Auftrag. Hinweise zu Radsatz und Montiermaschine stehen direkt bei der Arbeit. Angaben zum Ersatzwagen findest Du beim Fahrzeug, sobald ein Ersatzwagen benötigt wird oder zugeteilt ist.

### Mehrtägige Aufträge

Öffne den Auftrag und wähle ein Abholdatum nach dem Annahmetag. Unter **Einsätze planen** kannst Du die Arbeit mit **+ Arbeitstag** verteilen. Wähle pro Tag den Beginn, die Dauer in Minuten und bei Bedarf die Tätigkeit. Lass Tage aus, an denen das Auto nur in der Garage steht.

| Arbeitstag | Beginn | Tätigkeit | Eingabe | Tagesplan |
| --- | --- | --- | ---: | ---: |
| Montag | 08.00 Uhr | Diagnose | 90 Min. | 1,5 h |
| Dienstag | 08.00 Uhr | Reparatur | 210 Min. | 3,5 h |
| Mittwoch | 13.00 Uhr | Kontrolle | 60 Min. | 1 h |

Wähle einen Mechaniker für alle drei Einsätze und prüfe die Summe von sechs Stunden. Bei einer Abweichung korrigierst Du die Eingaben oder übernimmst die Summe bewusst als neue Auftragsdauer. So sind auch mehr als acht Stunden insgesamt möglich. Die Mittagspause von 12 bis 13 Uhr zählt nicht mit. Am Ende braucht es einmal zehn Minuten für die Abnahme. Im Beispiel ist eine Abholung ab Mittwoch 14.10 Uhr möglich, sofern alles nach Plan läuft.

**Speichern** prüft die Tage, die Dauer, die Zuteilung und bekannte Konflikte erneut. Bei einer Teilabsenz kann das CRM die verfügbare Uhrzeit nicht bestätigen. Prüfe die Anwesenheit vor der Planung. Die Arbeitszeit wird am selben Auftrag gestempelt. Ein pausierter Auftrag bleibt an den Einsatztagen sichtbar.

**Aufteilung offen** bedeutet, dass noch kein vollständiger Einsatzplan vorliegt. Bis zur Aufteilung halten Schnelltermin, Offertenvorschlag und **Werkstatt füllen** die eingeteilte Person vorsorglich für die Dauer des Aufenthalts zurück. Nach der Aufteilung können sie die freien Zeiten wieder nutzen. Das Fahrzeug selbst bleibt von der Annahme bis zur Abholung belegt. Kundinnen und Kunden erhalten dadurch keine Nachricht. Für öffentliche Terminlinks gilt weiterhin die separate Buchungsprüfung.

### Werkstatt füllen

Die Geschäftsleitung sieht auf der Startseite eine Kachel, sobald ein passender Kunde für eine freie Zeit gefunden wird. **Weitere Bereiche → Werkstatt füllen** und **Autohelfer-Kugel → Geschäftsführer → Werkstatt füllen** öffnen dieselbe Auswahl. In der Kugel funktioniert auch die Frage «Wie kann ich die Werkstatt füllen?».

1. Wähle oben das Zeitfenster. Die Suche umfasst heute und die folgenden 13 Kalendertage in Schweizer Zeit. Sie zeigt zusammenhängende Zeit pro Mechaniker anhand der Arbeitspläne, Kapazität, Abwesenheiten, bestehenden Termine, Mittagspause und bei Bedarf der Montiermaschine. Unklare Zuteilungen und fehlende Planzeiten schränken die Auswahl ein. Alle Vorschläge sind Alternativen. Keiner reserviert den Zeitraum.
2. Vergleiche höchstens fünf Kunden je Zeitfenster. Berücksichtigt werden fällige Services, kommende MFK-Vorbereitungen, bestätigter Reifenersatz sowie fällige versandte oder zugesagte Offerten. Offerten verwenden die Planzeit, Reifen die hinterlegten Richtzeiten. Service und MFK-Vorbereitung starten mit je zwei Stunden als Schätzung. Prüfe den konkreten Arbeitsumfang. Bei vorhandener Kalkulation siehst Du Offertbetrag und Marge. Eine angekündigte Lieferung zählt frühestens ab dem Folgetag. Unklaren Materialbedarf einer Offerte kannst Du zuerst im Auftrag prüfen.
3. **WhatsApp** öffnet den persönlichen Entwurf. Prüfe Empfänger, Text und Material. Sende selbst in WhatsApp und bestätige anschliessend nur den tatsächlichen Versand. Bestehende Kontaktsperren, Freigaben, Nachfassfristen und zuletzt bestätigte Kontakte werden berücksichtigt. **Anrufen** verlangt Deine Bestätigung der Telefonfreigabe. Bestätige das Gespräch erst nach erfolgreichem Kontakt. Eine telefonische Nachfrage zu einer offenen Offerte zählt in deren Nachverfolgung.
4. **Termin vereinbaren** öffnet den vorausgefüllten Schnelltermin oder die zugehörige Offerte. Die Belegung wird vor der Übergabe neu geprüft. Prüfe Zeit, Mechaniker, Kundenentscheid und Material und speichere erst dann. Es wird nichts bestellt.
5. **Später** verschiebt den Kunden in dieser Liste für die ganze Garage bis morgen oder um eine Woche. Die eigenständigen Fristen für Offerten bleiben erhalten. Nach einem bestätigten Kontakt greift für die Vorschläge ein Abstand von mindestens sieben Kalendertagen.

Wenn ein geplantes Zeitfenster durch Stornierung, Terminaufhebung oder Verschieben in den Papierkorb frei wird, erscheint bei eindeutiger Zuordnung ein kurzer Hinweis. **Kunden suchen** öffnet die Auswahl für diese Zeit. Der Kunde des abgesagten Termins bleibt dabei ausgeklammert.

### Online-Terminanfragen

**Einstellungen → Online-Terminanfragen** öffnet für die berechtigte Garage den Bereich **Formular & Link**. Das Formular ist anfangs ausgeschaltet. Im Testbetrieb eines Garagepaars ist es gesperrt. Prüfe vor dem Einschalten den öffentlichen Garagennamen, die Telefonnummer oder E-Mail für Datenschutzfragen, den Datenschutzhinweis und die Aufbewahrungsfrist. Trage nur freigegebene Angaben ein. Danach kannst Du den allgemeinen Formularlink für die Website kopieren. **Link ersetzen** und **Ausschalten** sperren den bisherigen Link.

1. Die Kundin oder der Kunde gibt Fahrzeug, Arbeit, Wunschzeit, Name und einen Kontakt an. Kontrollschild, Alternative, Ersatzwagenwunsch und Bemerkung sind freiwillig. Das Formular gibt es auf Deutsch, Französisch und Italienisch. Die eigenen Angaben der Garage erscheinen wie erfasst. Eine bestätigte Anfrage reserviert keinen Termin. Bei unklarem Eingang im selben Formular nochmals versuchen.
2. Öffne **Heute → Online-Terminanfragen**. Prüfe ähnliche Anfragen und vergleiche Kontakt, Kontrollschild und Halter. Ein Treffer ist ein Vorschlag. Wähle Kunde und Fahrzeug gemeinsam und bei Bedarf einen bestehenden Auftrag. Speichere die geprüfte Zuordnung mit **In Klärung**, bevor Du die Arbeit übernimmst.
3. Fehlende Daten kannst Du als Entwurf für Kunde, Fahrzeug oder Schnelltermin übernehmen. Prüfe den Entwurf und speichere ihn separat. Kontrolliere die Zuordnung danach im Eingang. Für bestehende Aufträge öffne den Auftrag. Berücksichtige Dauer, Team, Abwesenheiten, Wagen und gemeinsame Ressourcen. Ein Änderungswunsch lässt die bisherige Reservation bestehen.
4. Bei geeigneten Aufträgen über **Termine anbieten** persönlich Zeiten vorschlagen. Den persönlichen Buchungslink ausschliesslich an die betreffende Person geben. **Zeiten angeboten** hält den Stand fest. Abgelaufene oder widerrufene Angebote ohne Buchung stehen wieder zur Klärung an. Feste MFK-Termine, Ersatzwagen, mehrtägige Arbeiten und Änderungen persönlich klären.
5. Erst nach der tatsächlichen Zusage den passenden geplanten Auftrag auswählen, Zeit und Arbeit prüfen und **Gebucht** bestätigen. Der Eingang ändert den Kalender nicht. Ohne Zusage die Anfrage **Ohne Buchung abgeschlossen** setzen. Bei einer späteren Absage zuerst den Kalender und laufende Angebote bereinigen. Danach unter den abgeschlossenen Anfragen die Absage vermerken.

Eine gespeicherte offene Zuordnung hält die passende Einladung zurück. Bei einer unklaren Arbeit die Anfragen dieses Fahrzeugs vor einer Einladung prüfen. Es wird keine Werbeeinwilligung erteilt. Anfragen sind bis zu 90 Tage ab Eingang und höchstens 30 Tage nach Buchung oder Abschluss verfügbar. Separat gespeicherte Stammdaten und Aufträge bleiben erhalten.

### Kunde wählt die Zeit selbst

Bei einem offenen oder geplanten Kundenauftrag mit Fahrzeug kann der Kundendienst **Termine anbieten**. Mehrtagestermine, Ersatzwagen, ein gesetzter MFK-Termin, erfasste Arbeitszeit oder eine bereits erfolgte Ankunft schliessen diese Auswahl aus.

1. Wähle Mechaniker, benötigte Stunden und das früheste Datum. Prüfe die angebotenen Zeiten und Ressourcen. Bei belegter Reifenmontiermaschine ist der betroffene Vorschlag gesperrt.
2. Markiere passende Zeiten, bestätige die Prüfung und erstelle den Link. Kopiere ihn direkt oder bereite die Nachricht vor. Wer den Link erhält, kann über die [Terminseite](../termin.html) buchen. Behandle ihn vertraulich.
3. Der Link gilt sieben Tage und reserviert noch keinen Platz. Die bestätigte Buchung ersetzt die bisherige Planung dieses Auftrags. Prüfe das Ergebnis im Kalender. Bei einer Planänderung lässt sich ein noch offener Link widerrufen oder ersetzen.

## Termin verschieben

Im **Kalender** öffnest Du beim Auftrag **… → Termin verschieben**. Die gleiche Aktion findest Du in den Auftragsdetails. Sie ist für offene und geplante Aufträge vor der Fahrzeugannahme und vor Arbeitsbeginn verfügbar.

1. Wähle den neuen Ankunftstag und bei Bedarf die Uhrzeit. Die Abholung wandert um dieselbe Anzahl Kalendertage mit. Du kannst sie separat anpassen. Bei einem Wartekunden genügt die Ankunft.
2. Vergleiche **Bisher** und **Neu**. Prüfe Hinweise zu Mechaniker, Fahrzeug und Reifenmontiermaschine. Passt die Arbeit nicht in die festgelegte Einsatzzeit, wähle eine andere Zeit oder ändere die Zuteilung im Auftrag. Auch bei einer unklaren Zuteilung bleibt das Speichern gesperrt. Bei mehreren geplanten Arbeitstagen verschieben sich die Einsätze um dieselbe Zahl Tage. Bei einer unpassenden Aufteilung bearbeitest Du den Einsatzplan im Auftrag. Ein MFK-Termin bleibt unverändert.
3. Ist der reservierte Ersatzwagen bis einschliesslich Rückgabetag frei, bleibt er ausgewählt. Bei einem Konflikt wählst Du einen anderen freien Wagen oder ein anderes Datum. Eine noch offene Zuteilung bleibt offen. Bereits ausgegebene oder bearbeitete Wagen klärst Du im Wagenbuch.
4. Bestätige **Termin und Wagen verschieben** oder **Termin verschieben**. **Abbrechen** lässt alles unverändert. Bei einem offenen Terminlink musst Du zuerst die angebotenen Termine klären. Es wird keine Nachricht verschickt.

Änderst Du den Ankunftstag direkt im **Auftrag**, wandern bei einem verschiebbaren Termin auch die Abholung und geplante Arbeitstage mit. Aus Dienstag bis Mittwoch wird beispielsweise Donnerstag bis Freitag. Prüfe vor dem Speichern die neuen Zeiten und den Ersatzwagen. **Zurück** bringt Dich zu Deinen Eingaben. Auch ohne Wagen prüft Autohelfer beim Verschieben, ob ein Terminlink offen ist. Der Auftrag muss offen oder geplant bleiben.

Änderungen am Fahrzeug oder an der Mängelliste speicherst Du vor einer gemeinsamen Verschiebung separat. Bei einer neuen Belegung auf einem anderen Gerät öffnest Du den Auftrag erneut und prüfst die Auswahl.

## Kunden- und Fahrzeugdaten ergänzen

Auf schmalen Ansichten passen sich die Formulare für Kunden, Fahrzeuge, Aufträge, Offerten, Reifen und Rechnungen dem sichtbaren Bereich über der Bildschirmtastatur an. Kopf und Aktionen bleiben erreichbar. Nur der Formularinhalt scrollt. Beim Feldwechsel bleibt das aktive Feld auch bei bereits offener Tastatur sichtbar. Ein Hintergrundabgleich ausserhalb des Formulars setzt bewusstes Scrollen nicht zurück. Entwürfe, Fehler und die bestehenden Rückfragen beim Verwerfen bleiben erhalten. Die [lokale Mobilprüfung](../tests/mobile-forms-browser.py) simuliert Tastaturfläche und Verschiebung. Die Prüfung am echten iPhone steht noch aus.

Bei Kunde und Fahrzeug bleiben Identität, Kontakt beziehungsweise Halter und Werkstatthinweise direkt sichtbar. **Weitere Kundendaten** enthält Geburtsdatum, abweichende Rechnungs-E-Mail und Standardrabatt. **Weitere Fahrzeugdaten** enthält Stammnummer, Typengenehmigung und Versicherung. Die Zusammenfassung zeigt bereits erfasste Angaben, insbesondere einen gesetzten Rabatt. Auf- und Zuklappen ändert keine Werte; eine geprüfte OCR-Übernahme öffnet betroffene Details. Fehler bleiben zur Korrektur erreichbar. Die Öffnung wird innerhalb desselben Datensatzes und Zugriffsbereichs gemerkt.

### Kundenart und Standardrabatt

Beim Wechsel zwischen **Firma** und **Privat** bleiben die Eingaben im Entwurf. Prüfe vor dem Speichern die gemeinsamen Telefonnummern, die E-Mail-Adresse und die Rechnungsadresse. Sie bleiben beim Wechsel erhalten. Wenn Angaben entfallen, kannst du abbrechen und zur bisherigen Kundenart zurückwechseln. Erst nach deiner Bestätigung entfernt das CRM beim Speichern den Firmennamen und die Ansprechperson oder den Privatnamen und das Geburtsdatum. Auf einer Privatkundenkarte stehen alte Firmenkontakte auch bei früher erfassten Kunden nicht als Kontaktziel zur Verfügung.

Unter **Weitere Kundendaten** kannst du einen Standardrabatt von 0 bis 100 % eintragen. Ein leeres Feld entspricht 0 %. Bei **Standardrabatt prüfen** korrigierst du zuerst den Kundenstamm und wählst den Kunden im Auftrag erneut aus.

Wechselst du im Auftragsentwurf den Kunden, berechnet das CRM die automatischen Rabatte auf neuen Arbeitspositionen neu. Ohne Kundenauswahl, bei interner Arbeit und bei Offerten entfällt dieser automatische Rabatt. Gespeicherte und ausdrücklich vorgegebene Positionsrabatte bleiben erhalten, auch bei 0 %. Prüfe diese Preise bei einem Kundenwechsel.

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

## Anwesenheit und Werkstatteinsatz

Öffne als Admin **Mitarbeiter → Bearbeiten → Anwesenheit und Werkstatteinsatz**. Unter **Vor Ort h** stehen die Anwesenheitsstunden je Wochentag. Die Aufgabe in der Planung bestimmt, ob Du diese Person für die Werkstatt einteilen kannst. Die Zugriffsrechte bleiben gleich.

| Situation | Einstellung |
| --- | --- |
| Nur Büro oder Verkauf | Wähle **Ohne Werkstatt**. Die Anwesenheit bleibt erfasst. |
| Büro und Werkstatt | Wähle **Werkstatt** und stelle unten je Tag das Zeitfenster ein. An reinen Bürotagen wählst Du **Kein Einsatz**. |
| Mittwoch nur vormittags | Trage am Mittwoch 4 Stunden ein. Wähle **Zeitfenster** und trage 08.00 bis 12.00 Uhr ein. Um 15.00 Uhr wird diese Person nicht vorgeschlagen. |
| Einsatzzeit frei wählbar | Wähle **Flexibel**. Die Tagesstunden begrenzen die Arbeitsmenge. Termine sind vormittags und nachmittags möglich. |

Bei **Nach Beruf** gelten Büro, Verkauf, Administration und Buchhaltung als Tätigkeiten ausserhalb der Werkstatt. Bei anderen Berufsbezeichnungen gilt Werkstatt. Prüfe deshalb bei gemischten Aufgaben die Zuordnung. Für alte Profile ohne Uhrzeiten gilt weiterhin **Flexibel**. Trage die tatsächlichen Zeiten für feste Halbtage ein.

Je Tag ist ein Zeitfenster von 07.30 bis 17.00 Uhr möglich. Die Pause von 12.00 bis 13.00 Uhr zählt nicht zur Arbeit. Ein Zeitfenster darf kürzer sein als die Anwesenheit. Vier Stunden Werkstatteinsatz bei 80 % Produktivität ergeben 3 Stunden und 12 Minuten planbare Arbeitszeit. Absenzen werden vor der Produktivität abgezogen. Bei Teilabsenzen ohne Uhrzeit bietet der Schnelltermin keine automatische Zuteilung an.

Das Wochenprofil gilt über alle Wochen. Prüfe nach einer Änderung die bestehenden Aufträge im Kalender. Ihre Zuteilung bleibt erhalten. Bei offenen Terminlinks werden noch wählbare Zeiten erneut geprüft. Bereits gebuchte Termine bleiben bestehen.

## Kapazität und Ersatzwagen

**Mechaniker** · Bei einem [mehrtägigen Auftrag](#mehrtägige-aufträge) zählt der Einsatz des jeweiligen Tages. Ohne Aufteilung bleibt die ganze Dauer am Ankunftstag. Für die verfügbare Zeit zählen Anstellungsperioden, Arbeitsplan, Absenzen und Produktivität. Prüfe bei einem Wiedereintritt die neuen Beschäftigungsdaten im Bereich Mitarbeiter und erhalte die früheren Perioden.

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
| Mehr | Unter anderem Auftragsart, MFK-Termin, Unterschrift und Textvorlagen |

Bei einem bestehenden Kundenauftrag mit einem verfügbaren, fest zugeteilten Mechaniker öffnest Du die Teamliste über **Ändern**. Bei einem Planungskonflikt führt **Prüfen** aus den anderen Bereichen direkt zur Teamwahl. Die Zuteilung bleibt dabei bestehen.

Unter **Arbeit** und **Material** siehst Du das Total des ganzen Auftrags. Tippe auf den Betrag, um die einzelnen Summen und die Mehrwertsteuer zu prüfen.

Unter **Mehr → Textvorlagen** kannst Du aus den erfassten Arbeiten und dem Material eine Auftragsbeschreibung oder eine WhatsApp-Nachricht vorbereiten. Prüfe und bearbeite den Entwurf. **In Auftrag einfügen** ergänzt die Notizen im offenen Auftrag. Speichere den Auftrag anschliessend wie gewohnt. Offertpositionen und Preise erfasst Du selbst.

Unter **Diagnose** gibst Du Fehlercodes oder Symptome ein und wählst **Prüfliste erstellen**. Bei unbekannten Angaben erhältst Du allgemeine Prüfschritte. Befund, Dringlichkeit und Kosten beurteilt die Werkstatt.

Für einen internen Auftrag erfasse Objekt oder Aufgabe und die Zuteilung. Bei der Aufbereitung eines eigenen Fahrzeugs ordne das konkrete Fahrzeug zu. Die geschützte **Interne Rechnung** verwendet die tatsächlichen Kosten dieses Auftrags. Der Ablauf kommt ohne Kundenofferte und Kundenrechnung aus. Besitzperioden, Garantie und zugesagte Leistungen: [Fahrzeugakte](crm-fahrzeugakte.md) (lokal abgenommen, noch nicht veröffentlicht).

Bei der Schlüsselübergabe kannst Du **Fahrzeug da** beziehungsweise **Fahrzeug eingetroffen** setzen. Für die dokumentierte Annahme öffnet der berechtigte Kundendienst beim gespeicherten Kundenauftrag mit eindeutigem Fahrzeug **Fahrzeug annehmen**. Warte auf einen vollständigen Datenabgleich.

1. **Auftrag & Wünsche** · Prüfe die Arbeit, trage den Kilometerstand ein und ergänze die Wünsche. Ein vereinbartes Kostendach ist der Gesamtbetrag in CHF inkl. MwSt. Ohne Vereinbarung bleibt das Feld leer.
2. **Rundgang** · Wähle den Zustand. Dokumentiere Vorschäden durch eine Beschreibung oder markiere sie auf einem Foto. Bei fehlender Prüfung wähle «Nicht geprüft». Es gibt vier Fahrzeugseiten und bis zu vier Detailfotos.
3. **Prüfen & signieren** · Gehe die Angaben gemeinsam durch. Lass den Kunden unterschreiben und wähle «Annahme bestätigen». Prüfe danach das gespeicherte **Annahmeprotokoll**. Die signierte Fassung gehört zu diesem Auftrag.

**Zusatzarbeit prüfen** · Bei vereinbartem Kostendach öffnest Du die Vorschau im Annahmeprotokoll. Passt die jüngste bestätigte Offerte noch zum laufenden Auftrag, kannst Du den Betrag inkl. MwSt. mit einem Tipp übernehmen. Bei einer Teilfreigabe sind abgewählte Teile bereits abgezogen. Prüfe weitere Absprachen. Den vereinbarten Betrag kannst Du jederzeit von Hand eingeben oder korrigieren.

Die Vorschau zeigt den Rest. Gib den Preis der neuen Arbeit separat inkl. MwSt. ein. Bei CHF 900 Kostendach, CHF 800 vereinbarten Arbeiten und CHF 110 Zusatzkosten liegt das Total CHF 10 über dem Limit. Kläre dann auch das neue Kostendach mit dem Kunden. CHF 0 ist ein vereinbartes Limit. Ohne Kostendach entfällt die Berechnung.

Bei einer Überschreitung öffnet **Rückruf vorbereiten** eine Notiz zum Auftrag mit dem bisherigen Kostendach und dem vorgeschlagenen Total. Prüfe Name und Nummer, ergänze bei Bedarf Datum und Uhrzeit und speichere die Notiz. Beim Schliessen ohne Speichern bleibt die Vorschau erhalten.

Halte vor jeder Zusatzarbeit Rücksprache, auch wenn der Betrag ins Kostendach passt. Die Vorschau erteilt keine Freigabe und ändert weder Auftrag noch Protokoll. **Fertig** schliesst die Vorschau und verwirft die eingegebenen Beträge.

## Arbeit und Zeit

1. Öffne den zugeteilten Auftrag und kontrolliere Fahrzeug, Arbeitsumfang und Hinweise aus der Annahme. Bei «Fahrzeug noch nicht da» muss der Kundendienst die Ankunft bestätigen. Interne und undatierte Arbeiten können direkt begonnen werden.
2. **Details** lässt die Uhr unverändert. Wähle **Start** auf der Auftragskarte oder im Auftrag. Sobald «Zeit läuft» erscheint, kannst du neben der Uhr **Pause** wählen. Ergänze bei Bedarf einen Grund und wähle später **Fortsetzen**. Beim Wechsel der Arbeit pausiert die bisherige Uhr. Frühere Zeitbuchungen bleiben auch nach einer Übergabe beim ausführenden Mechaniker.
3. Stelle bei Unklarheiten direkt unter der Uhr eine **Rückfrage** an den Kundendienst. Prüfe vor Zusatzarbeiten die Antwort und die Freigabe.
4. Wähle **Material erfassen**. Gib die Beschreibung ein oder wähle einen passenden Treffer. Prüfe Menge und Einzelpreis und tippe auf **Material hinzufügen**. Wähle beim neuen Teil selbst **Verbaut** oder **Nicht verbaut**.
5. Erledige die Checkliste und alle offenen Einbauentscheide. Mit **Zur Abnahme melden** prüfst du zuerst [deine Zeit](#zeit-aufteilen) und übergibst danach den Auftrag dem Kundendienst. Bei einem anstehenden Radwechsel führt **Reifenwechsel prüfen** zuerst zur Kontrolle von Montage und Einlagerung. Für interne Aufträge gibt es **Intern abschliessen**. Kontrolliere danach den Status und die gestoppte Uhr.

Unter **Zeiten und Fahrzeug → Zeit nachtragen** lassen sich tatsächlich geleistete Minuten bewusst ergänzen. Kontrolliere vorher die laufende Uhr und vorhandene Buchungen. Der Nachtrag verändert die geplante Dauer nicht. Bei Auftrags-, Fahrzeug- oder Zugriffswechsel wird der alte Dialog geschlossen; ein verspäteter Klick trägt nichts im anderen Vorgang ein.

### Zeit aufteilen

Bei einer weiteren Arbeit am selben Auftrag bleibt die Gesamtzeit gleich. Hole die nötige Freigabe für die Zusatzarbeit wie bisher ein.

- **Beim Abschluss** fragt Autohelfer bei eigener gestempelter Zeit «Wie viel Zeit für welche Arbeit?». Die Uhr stoppt bei der normalen Fertigmeldung. Mit **Abbrechen** bleibt der Auftrag offen und die Uhr pausiert. Bei Bedarf kannst Du **Fortsetzen** wählen.
- **Eine Arbeit** bestätigst Du mit einem Tipp, etwa **Alles für Bremsen vorne**. Schon markierte Zusatzarbeiten stehen im Vorschlag. Tippe zum Diktieren direkt auf **Sprechen** oder wähle **Zeit aufteilen**, dann ein Bild und die Minuten. Prüfe die Summe und bestätige mit **So abschliessen**. Der Kundendienst gibt den Auftrag wie bisher separat frei.
- **Radwechsel** haben eine eigene Abschlussprüfung. **Weiter zum Radwechsel** öffnet sie. Eine dort noch laufende Uhr stoppt mit der Bestätigung des Radwechsels. Die Aufteilung allein löst keine Lagerbuchung aus.
- **Während der Arbeit** wählst Du **Zusatzarbeit starten**, zum Beispiel 💡 Licht, und **Start**. Mit **Hauptarbeit fortsetzen** läuft die Zeit wieder auf die Bremsen. Pause, Fahrzeugwechsel und Abschluss beenden die Zusatzarbeit ebenfalls.
- **Nachträglich** öffnest Du **Zeit aufteilen** im Auftrag. Das geht auch nach der Fertigmeldung bis zur Freigabe durch den Kundendienst. Tippe auf 💡 und **30** oder gib die Minutenzahl selbst ein. Bei 90 Minuten Gesamtzeit zeigt die Vorschau 60 Minuten Bremsen und 30 Minuten Licht. Mit **Speichern** bestätigst Du die Aufteilung.
- **Per Sprache** wählst Du oben DE, IT, FR oder EN. Tippe auf **Sprechen** und sage zum Beispiel «Licht 30» oder «Luci trenta minuti». Auch die Zahl allein genügt nach der Bildauswahl. Prüfe die Vorschau, korrigiere sie bei Bedarf und speichere. Der Browser kann Sprache extern verarbeiten. Du kannst alle Schritte ohne Mikrofon ausführen.
- **Korrigieren** geht im gleichen Dialog. Wähle den Eintrag, ändere die Minuten oder tippe auf **Entfernen**. Über **Weitere Arbeit** kannst Du eine zusätzliche Tätigkeit eintragen. Jede Person kann nur die eigene Zeit im zugeteilten Auftrag aufteilen.

**Zeit nachtragen** fügt dagegen tatsächlich fehlende Zeit hinzu. Die Aufteilung erzeugt weder neue Stempel noch Rechnungspositionen.

**Wartekunden** · Bestätige die tatsächliche Ankunft. Die Auftragskarte zeigt die Wartezeit in Minuten. Unter startklaren Aufträgen kommen wartende Kunden vor flexiblen Arbeiten. Eine laufende Arbeit bleibt vorne. Ab zehn Minuten ohne Arbeitsbeginn sieht der Kundendienst beim nächsten Abgleich oder Minutenwechsel auf der Startseite **Arbeitsbeginn prüfen**. Der Hinweis öffnet den Auftrag und verschwindet mit dem ersten Start. Eine Abholzeit ist dafür nicht nötig. Es wird keine Nachricht versendet.

### Restzeit melden

Öffne den laufenden Auftrag. Tippe auf **+15 Min.**, **+30 Min.** oder **+60 Min.** für die voraussichtliche Arbeit ab jetzt. Jede Meldung ersetzt die vorherige Schätzung. Mit **Noch unklar** lässt Du die Fertigstellung offen. Die Uhr läuft weiter. Planstunden, Zeitbuchungen und Abholzusagen bleiben bestehen.

Bei erreichtem Plan oder abgelaufener Meldung sieht der Kundendienst **Restzeit klären**, solange die Uhr weiterläuft. Der Schnelltermin und **Werkstatt füllen** bieten diese Person für heute erst wieder bei verlässlicher Restzeit an. Andere freie Personen bleiben wählbar. Nach einer Meldung werden die verbleibende Arbeit, der Abschluss und die nachfolgenden Aufträge neu berechnet. Bei Pause, Wechsel oder neuer Stempelung verliert die Meldung ihre Gültigkeit.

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
| Ein laufender Auftrag mit unklarer Restzeit gibt kein freies Zeitfenster vor. | `stWindows`, `l6Delay` | [Zeitfenster](../tests/gap-slots.test.cjs), [zwei Geräte](../tests/workshop-browser.py) |
| Übernommene Abholzeit und Prognose stimmen bei freiem Plan auch über Mittag und Nacht überein. | `stSlotPaint`, `stClosingDay` | [Schnelltermin](../tests/schnellplan-browser.py) |
| Ankunft, Dauer und Zuteilung sind einzeln erreichbar. | `bmCheck`, `bmBoard` | [Tagescheck](../tests/werkstattcheck-browser.py) |
| Die nächste gefährdete Abholung zeigt die Zuteilung. Ein Wartekunde mit Abholrisiko erscheint im selben Eintrag. | `l6Delay.overview`, `ahDelay` | [Reihenfolge](../tests/delay-warning.test.cjs), [Tagesübersicht](../tests/delay-warning-browser.py) |
| Der Wartehinweis gilt ab zehn Minuten bis zum ersten Arbeitsbeginn. | `ahDelay`, `mechSortAuftraege` | [Wartezeit](../tests/delay-warning-browser.py) |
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

Ab fünf abgeschlossenen, vergleichbaren Aufträgen zeigt der Schnelltermin eine Empfehlung. Mit **Details anzeigen** siehst Du, wie viel Zeit bisher typisch geplant und gestempelt wurde. Wenn Du die Dauer selbst wählst, bleibt Deine Eingabe stehen. Die Taste zum Übernehmen nennt die empfohlene Dauer, zum Beispiel **Dauer auf 90 Min. setzen**. Ohne genügend Fälle gilt die bisherige Planung. Der Reifenablauf bleibt separat.

Es zählen bis zu 30 Aufträge der letzten drei Jahre mit gleicher Fahrzeugkonfiguration und exakt gleicher Arbeit. Wenn für den gewählten Mechaniker genügend Fälle vorliegen, werden seine Zeiten verwendet. Es gibt keine Rangliste. Starke Ausreisser, unklare oder manuelle Stempelungen und Aufträge mit mehreren Mechanikern fallen weg. Der Vorschlag nimmt den höheren Wert aus der typischen Arbeitszeit (Median) plus 8 % Reserve und der Zeit, die für 80 % der Fälle gereicht hat. Er wird auf fünf Minuten aufgerundet.

**Zusatzarbeiten kennzeichnen.** Wechsle für einen anderen Auftrag die Stempeluhr. Am selben Auftrag verwende [Zeit aufteilen](#zeit-aufteilen). Bei 90 gestempelten Minuten und 30 bestätigten Zusatzminuten lernt die Planung für die Bremsen aus 60 Minuten. Ohne Zuordnung scheiden erkennbar gemischte Aufträge aus. Bleibt die Zusatzarbeit unerwähnt, lässt sie sich aus einem durchgehenden Zeitblock allein nicht erkennen.

**Nur die Geschäftsleitung** sieht den Vergleich mit der verrechneten Zeit. Er braucht mindestens fünf der ausgewählten Aufträge mit eindeutig ausgewiesenen Stunden oder Minuten auf der Rechnung. Pauschalen und Preise liefern keine Zeitangabe. Die typische Differenz ist der Median der Abweichungen je Auftrag. Bei 80 Minuten typischer Arbeit und jeweils 60 verrechneten Minuten sind 20 Minuten zu prüfen, auch wenn mit Reserve 90 Minuten eingeplant werden.

In der Kugel kannst Du nach der durchschnittlichen Dauer oder nach wiederholt zu knapp geplanten Arbeiten fragen. «Bei welchen Arbeiten brauchen wir länger als verrechnet?» zeigt der Geschäftsleitung Fälle mit mindestens 15 Minuten Mehraufwand in mindestens 60 % der verglichenen Aufträge. Mit **Aufträge anzeigen** siehst Du Nummer, Datum und Zeiten der zugrunde liegenden Aufträge. Die Prüfung ändert keine Rechnungen, Preise, historischen Zeiten oder bestehenden Termine.

### Frühwarnsystem für Abholtermine

Im Tagesplan erscheint eine beschriftete Ampel für eindeutig zugeordnete Aufträge mit vereinbarter Abholzeit: grün (im Zeitplan/abholbereit), orange (gefährdet) oder rot (voraussichtlich verspätet). Im Kalender ist eine fehlende Prognose kein Grün. Die Startseite bündelt die Warnungen unter [Werkstatt im Blick](#werkstatt-im-blick). In der Kugel kannst Du fragen «Welche Termine sind gefährdet?» Die Anzeige aktualisiert sich bei Abgleich und minutenweise während die Anwendung geöffnet ist.

Die Schätzung berücksichtigt bestätigte Stempelungen, aktuelle und geplante Aufträge derselben Person, gelernte Zeiten bei eindeutig passendem Fahrzeug/Arbeitsumfang, bestehende Arbeitsfenster, Nettokapazität, Absenzen sowie zehn Minuten für den Abschluss. Vor Beginn gilt der längere von Planzeit und gelerntem Zeitansatz. Bei laufender Uhr zählt die aktuelle Restzeitmeldung, sonst die verbleibende Planzeit. Die gespeicherte Planzeit bleibt unverändert. Die Mittagspause wird ausgespart. Bei fehlender Dauer, offenen Freigaben, fehlendem Material, unklarer Stempelung oder Teilabsenz wird keine erfundene Fertigstellungszeit angezeigt. Bei möglicher freier Zuteilung erscheint ein Prüfhinweis, nicht eine automatische Umteilung.

«Nachricht prüfen» verwendet den bestehenden Kontaktprozess mit einer bearbeitbaren Verzögerungsvorlage. Kein automatischer Versand, keine automatische Verschiebung oder Bestellung, keine Leistungsauswertung einzelner Mitarbeiter. Der Empfänger wird wie bisher vor der Übergabe geprüft. Auch bei zugewiesenen Ersatzwagen bleibt die Verfügbarkeit ein Prüfhinweis. Keine Hintergrundüberwachung bei geschlossener App.

### Gemeinsame Kunden- und Fahrzeugsuche

Im Auftrag oder in der Offerte Name, Firma, Ort, Telefon, Schild, VIN-Endung oder Modell kombinieren. Erst den passenden Treffer wählen. Bei mehreren Fahrzeugen das Kontrollschild prüfen. Ähnliche Namen und frühere abgeschlossene Arbeiten sind als Hinweise gekennzeichnet. Diktieren verwendet bei Verfügbarkeit die Spracherkennung des Browsers. Eine Offerte bleibt manuell. Bei fehlendem Treffer vor dem Wechsel ins Stammdatenformular den Hinweis zu ungespeicherten Änderungen beachten.
