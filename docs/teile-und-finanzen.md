# Vom Materialbedarf bis zum Zahlungseingang

**Beispiel für die Abnahme** · Eine Offerte enthält drei Teile. Der Kunde wählt eines ab. Zwei kommen an, die Werkstatt verbaut nur eines. Auf die Rechnung darf aus diesen drei Positionen genau das verbaute Teil. Beim zweiten gelieferten Teil ist die Rückgabe zu prüfen. Der [Browserfall für Teilfreigaben](../tests/parts-release-browser.py) prüft mit einem simulierten Portal die Bestellung, die Einbauentscheide und die Auswahl der verrechenbaren Positionen.

| Entscheidung | Wer sie trifft | Woran sie erkennbar ist |
| --- | --- | --- |
| Was wird wann benötigt? | Kundendienst | Materialbedarf und Bestellfrist |
| Was darf ausgeführt werden? | Kunde | Vollständige Freigabe, Teilfreigabe oder Ablehnung zur konkreten Offerte |
| Was wurde bestellt? | Bestellverantwortliche Person der Garage im Lieferantenportal | Bestätigung des Händlers und abgeglichener Bestellstatus |
| Was ist vorhanden? | Warenannahme | Bestätigter Eingang oder reservierter Bestand |
| Was ist eingebaut? | Werkstatt | «Verbaut» oder «Nicht verbaut» pro Teil |
| Was darf verrechnet werden? | Kundendienst nach Abnahme | Geprüfter Rechnungsentwurf |
| Was ist bezahlt? | Administration | Erfasste Zahlung oder bestätigter Bankabgleich |

## 1. Material planen

Unter **Aufträge → Material** den betreffenden Auftrag wählen und **Bedarf planen** öffnen. Der Plan erzeugt weder Rechnungszeilen noch Bestellungen. Das hält schon beim Schnelltermin den Bedarf fest, auch wenn der genaue Artikel noch fehlt.

1. «Vorbestellen», «Nach Diagnose», «Kein Bedarf» oder «Später klären» wählen. Bei «Vorbestellen» vorgeschlagene Teile, Mengen und Vorlauf prüfen. Für eine offene Zusatzfrage «Zusätzlich nach Diagnose prüfen» aktivieren.
2. **Bedarf speichern**. Der früheste offene Termin bestimmt «Bestellen bis». Der Vorlauf von 0 bis 30 Arbeitstagen zählt ab dem Werkstatttermin rückwärts. Die Berechnung berücksichtigt Montag bis Freitag und die im Kalender hinterlegten Feiertage. Nach Terminverschiebungen Frist und Lieferdatum vergleichen.
3. Unter **Teile zuordnen** die passende Auftragsposition mit gleicher Menge auswählen. Ohne Auftragsposition unter **Bestellung / Eingang erfassen** je Teil «Noch offen», «Extern bestellt» oder «Eingetroffen / reserviert» wählen. Lieferant und Lieferdatum prüfen. **Status speichern**.
4. Nur vollständige Mengen als vorhanden bestätigen. Eine Teilbestellung lässt die übrigen Positionen offen. Bei «Zuordnung prüfen» Auftrag, Fahrzeug, Artikel und Menge abgleichen. Bei «Lieferung prüfen» die bestehende Bestellung beim Lieferanten klären, damit keine Doppelbestellung entsteht.

«Bedarf prüfen» bedeutet, dass die Planung noch offen ist. «Freigabe prüfen» erfordert die Klärung des Kundenentscheids oder einer Rückfrage. «Bereit» bezieht sich auf das Material. Der Werkstattabschluss und die Abholung haben eigene Zustände.

## 2. Teile beschaffen und kalkulieren

Für den Direktabgleich braucht es einen gespeicherten Kundenauftrag mit eindeutigem Fahrzeug und Kunden, einen passenden Zugang und eine berechtigte Rolle. Die möglichen Auftragsstände sind `offerte`, `geplant`, `offen` und `in_arbeit`. Interne Aufträge und provisorische Gästedaten sind ausgeschlossen.

**Vor jedem Abgleich das angezeigte Zielportal prüfen.** Der CRM-Testbetrieb allein garantiert keine simulierte Partnerverbindung.

| CRM | Ziel in AUTEON | Bedeutung |
| --- | --- | --- |
| Testbetrieb | Testwerkstatt · Demo | Eingerichteter Testzugang für berechtigte Admins |
| Testbetrieb | Garagenkonto · echt | Nur für den gesondert berechtigten Inhaber. Das Portal ist real und kann vorausgewählt sein. Keine Testdaten übertragen. |
| Echtbetrieb | Garagenkonto | Nur mit gesonderter Freigabe für den Inhaber. Eine eingerichtete Verbindung allein genügt nicht. |

Ein Zielwechsel verwirft die Vorschau. Bereits gespeichertes Material bleibt im CRM. Auch der separate manuelle Portalzugang kann ins echte Portal führen. Für automatisierte Tests ausschliesslich simulierte Antworten verwenden.

1. Im Auftrag **AUTEON → Teile suchen** wählen. Auftragsnummer, optionale Namensangabe, Fahrzeug, VIN und Suchpositionen kontrollieren. Die bestätigte Übergabe kann im Zielportal einen Auftrag und Suchaufgaben anlegen. Die Bezeichnung kann auf Lieferpapieren erscheinen.
2. Im Portal Angebote wählen und den Warenkorb füllen. Für eine Offerte reicht dieser Schritt. Bei unklarer Rückmeldung erst den bestehenden Partnerauftrag prüfen.
3. Zurück im selben CRM-Auftrag **Warenkorb übernehmen** wählen. Nur eindeutig passende Zeilen auswählen. Lieferant, Artikel, Menge und **Netto-Verkaufspreis in CHF** kontrollieren. Die direkte Testvorschau unterstützt auch EUR-Einkaufspreise. Einen CHF-Verkaufspreis dafür selbst eintragen. Es erfolgt keine automatische Umrechnung. Im Echtbetrieb unterstützt der Direktimport CHF.
4. Mit **Material übernehmen** bestätigen. Die erneute Prüfung kann die Auswahl bei Änderungen verwerfen. Einkaufspreise gehören ausschliesslich in die interne Prüfung. Auch in Freitexten der Offerte interne Angaben vermeiden.

Als Alternative steht **Import** für eine passende CSV zur Verfügung. Artikelnummer, Bezeichnung und Menge müssen getrennten Spalten zugeordnet sein. Bei **partslink24** lässt sich eine eindeutige VIN kopieren und im Katalog einfügen. Eine automatische Übernahme via OrderBridge ist eine mögliche Erweiterung.

Die [AUTEON-Dokumentation](../supabase/functions/auteon/README.md) erläutert Einrichtung, Verbindungsprüfung und Sonderfälle. Aus dem Quellstand lässt sich der Freigabestatus eines einzelnen Betriebs nicht ableiten.

## 3. Kundenentscheid und Bestellung

In einer Offerte liegt **Termin und Werkstattplanung** hinter Details. Vorhandener Termin, Ankunft, Abholung, Dauer, Mechaniker und Ressourcen bleiben zusammengefasst. Öffne die Planung, wenn Du sie tatsächlich festlegen oder ändern möchtest. Die Felder und Entwürfe bleiben erhalten; ein Planungsfehler öffnet den betroffenen Bereich. Bei normalen und internen Aufträgen bleibt die bisherige Planung direkt zugänglich.

Im Auftrag **Kundenfreigabe** öffnen. Preise, Rabatt, MwSt, Gesamtbetrag und Texte in der Kundenvorschau prüfen. Nur einzeln verzichtbare Materialpositionen als wählbar markieren. Die übrigen Positionen bleiben zusammen.

- **Aus der Ferne** · «Vorschau geprüft» bestätigen, **Link erstellen** wählen und den Link vor dem Schliessen kopieren. Er gilt sieben Tage und erlaubt eine Entscheidung. Wer ihn erhält, kann entscheiden. Nur an den vorgesehenen Empfänger weitergeben. Ein offener Link lässt sich widerrufen oder ersetzen.
- **Vor Ort** · «Vor Ort unterschreiben» wählen, **Unterschrift vorbereiten** und **Kundenansicht öffnen**. Das Zeitfenster beträgt 30 Minuten. Den Kunden seine Auswahl selbst bestätigen lassen.
- **Nach der Antwort** · Verlauf, abgewählte Teile und gültigen Betrag prüfen. Bei «Auftrag geändert» die neue Grundlage erneut prüfen und bei Bedarf eine neue Freigabe einholen. Eine Offerte wird separat mit **→ Auftrag** in einen offenen Auftrag überführt. Danach den Termin kontrollieren.

Bei passender Freigabe zeigt der Auftrag offene freigegebene Teile als **zur Bestellung bereit**. Unter **Warenkorb prüfen** die Auswahl mit dem Portal abgleichen. Abgewählte, widersprüchliche oder bereits erledigte Positionen klären. Ein abweichender Preis erfordert eine neue Prüfung.

**Die Bestellung erfolgt manuell beim Lieferanten.** «In AUTEON selbst bestellen» öffnet das Portal. Auch «Bestellliste CSV» erstellt nur eine Datei. Nach der Bestellung erneut abgleichen und **Bestellstatus übernehmen** für bestätigte Positionen wählen. Bei ausstehender Bestätigung den Händlerstatus prüfen. Den Wareneingang separat erfassen.

## 4. Einbau, Abnahme und Rechnung

Die zugeteilte Werkstattkraft oder ein berechtigter Admin wählt pro relevantem Teil **Verbaut** oder **Nicht verbaut**. Abgelehnte Teile bleiben gesperrt. Eine Änderung der Teilezuordnung kann einen neuen Einbauentscheid erfordern. Bei «Rückgabe prüfen» die tatsächliche Retoure separat organisieren.

### Retouren und Gutschriften

1. Nach der tatsächlichen Rückgabe unter **Lieferanten → Retouren & Gutschriften → Retoure erfassen** Lieferant, Teil, Datum und erwarteten Gesamtbetrag in CHF eintragen. Artikelnummer, Auftrag oder Beleg und Notiz sind freiwillig. Alternativ im Auftragsfenster beim bestellten oder eingetroffenen, aber abgelehnten oder nicht verbauten Teil **Retoure prüfen** wählen. Das öffnet die vorhandene Zuordnung oder schlägt die Teiledaten zur Übernahme vor. Den Betrag anhand des Einkaufsbelegs eintragen. Der Verkaufspreis ist dafür ungeeignet.
2. Beim Eingang des Belegs die Zeile öffnen. Für eine vollständige Gutschrift den offenen Betrag und das Datum kontrollieren, die Gutschriftnummer bei Bedarf ergänzen und **Als gutgeschrieben markieren** wählen. Für eine Teilgutschrift nur den tatsächlichen Betrag eingeben. Die Differenz bleibt offen. Unterschiedliche Belege separat erfassen.
3. Unter **Gutgeschrieben** abgeschlossene Einträge wiederfinden. Die Suche umfasst auch die Belegnummern. Die Summe oben zeigt den gesamten offenen Betrag der Garage, unabhängig vom Filter. Für Änderungen an einem anderen Gerät mit dem Pfeil neu laden.
4. Bei einem Fehler die letzte Gutschrift zurücknehmen und korrekt erfassen. Die Retoure selbst lässt sich bearbeiten, solange keine Gutschrift verbucht ist. Bei fehlender Bestätigung erst neu laden und den Stand prüfen.

Das Register steht aktiven Admins zur Verfügung. Es löst weder eine Rücksendung noch eine Buchung in der Finanzbuchhaltung aus. Die Zahlung einer Kundenrechnung und der Einbauentscheid bleiben unverändert.

### Rechnung erstellen

Öffne in der gespeicherten Rechnung **Begleittext**. Wähle einen der vier Stile und tippe auf **Text vorbereiten**. Du kannst den Entwurf bearbeiten und kopieren. **Als Auftragsnotiz speichern** hängt ihn nach Deiner Bestätigung an die Notizen des zugehörigen Auftrags an. Die Rechnung bleibt unverändert.

**Rechnung prüfen** öffnet auf Wunsch Vorschläge neben dem Entwurf, auf schmalen Bildschirmen darüber. Die Regeln prüfen Hinweise auf Entsorgung nach Reifenmontage, Ersatzwagen, Lagerung und Verschleisssensor. Die Auswahl ersetzt keine fachliche Prüfung. Nur vereinbarte, tatsächlich erbrachte und separat verrechenbare Leistungen mit Menge und Nettopreis ergänzen. **Übernehmen** fügt eine einzelne Position hinzu. **Auslassen** ändert keine Position. Beide Entscheidungen lassen sich im unveränderten Entwurf rückgängig machen. Nach einer manuellen Änderung die Vorschläge erneut prüfen. Die bisherige Belegprüfung beim Speichern bleibt aktiv.

1. Zeiterfassung beenden, offene Rückfragen klären und Checkliste abschliessen. Die Werkstatt meldet den Auftrag als «fertig» zur Abnahme. Die interne Abnahme ist ein eigener Schritt neben dem Kundenentscheid.
2. Unter **Aufträge → Rechnung** einen freigegebenen oder erledigten Auftrag ohne aktive Rechnung öffnen. Gastdaten vorher zuordnen. Interne Aufträge sind ausgeschlossen. Bei Schnellterminen einen vorgeschlagenen Tarif anhand der tatsächlichen Leistung, des montierten Satzes und der Preisversion prüfen.
3. Arbeit, Material und Diverses mit dem Auftrag abgleichen. Abgelehnte und als «Nicht verbaut» markierte Teile fallen aus dem Entwurf. Werkstattnotizen erzeugen keine zusätzlichen Preispositionen. Bei älteren abgeschlossenen Aufträgen ohne Einbauprotokoll die bisherigen Positionen besonders prüfen.
4. Datum, Adressen, QR-IBAN, Mengen, Einzelpreise, Rabatte und MwSt kontrollieren. «Vor dem Speichern korrigieren» blockiert die Ausgabe. Unter «Bitte prüfen» beispielsweise doppelte Positionen, Differenzen, erfasste Zeit und fehlende Leistungen prüfen und erst dann bestätigen.
5. Nur tatsächlich bereits beglichene Belege als bezahlt ausstellen. Nach dem Speichern die Bestätigung und unter **Rechnungen** den Beleg prüfen. Bei unklarer Rückmeldung den Stand neu laden, bevor ein weiterer Versuch erfolgt.

Die Rechnungskontrolle vergleicht Menge, Einzelpreis und Rabatt mit dem Auftrag auch dann, wenn der Nettobetrag gleich bleibt. Ein Preis ohne bestätigte Grundlage bleibt zur Prüfung offen. Die Kontrolle kennt keinen allgemeinen Marktpreis. Bei dokumentiert verbautem Werkstattmaterial auch die Menge und bei gleich bezeichneten Artikeln die Zuordnung prüfen. Daraus entstehen keine automatischen Preispositionen.

Beim Zeitvergleich zählen bestätigte Stunden- oder Minuteneinheiten. Alte Arbeitspositionen lassen sich beim geltenden Stundenansatz vergleichen. Bei Pauschalen oder unklaren Einheiten erscheint **Zeitabgleich offen**. Die Menge gilt dabei nicht automatisch als Stunden. Sind mindestens 15 Minuten mehr erfasst als in den Arbeitspositionen enthalten, erscheint ein Prüfhinweis. Kleinere Differenzen siehst Du als Information, soweit sie in der Anzeige mit zwei Nachkommastellen erkennbar sind. Bei höherer Menge im Entwurf erinnert eine Information an vereinbarte Mindestzeiten. Fehlende oder unplausible Zeit ist kein Nachweis, dass alles verrechnet ist. Ändert sich die Zeiterfassung oder die geprüfte Leistungszusage, prüfst Du den Entwurf erneut.

Im Rechnungsentwurf stehen MwSt-Satz und Zahlungsstatus unter **Zusatzangaben**. Die Zusammenfassung zeigt den gültigen Satz und «Ausstehend» beziehungsweise «Bei Ausstellung bezahlt» auch bei geschlossenen Details. Bei «Bezahlt» die Zahlungsart und den tatsächlichen Zahlungstag angeben. Datum, Positionen, Summen und Rechnungskontrolle bleiben direkt sichtbar.

Der Beleg hält die damaligen Firmen-, Kunden-, Fahrzeug- und Auftragsangaben fest. Positionsbeträge werden auf Rappen, MwSt-Betrag und Total auf fünf Rappen gerundet. Die QR-Referenz hat 27 Stellen einschliesslich Prüfziffer. Der Server prüft unter anderem Auftragsversion, Nummer, Referenz und Summen. Bei Erfolg erhält der Auftrag den Status `fakturiert`.

**Rechnung stornieren** erhält Beleg und Nummer. Wenn damit die letzte aktive Rechnung des fakturierten Auftrags entfällt, wechselt der Auftrag zurück auf `erledigt`. Bei Zahlungseingängen sperrt die Datenbank das direkte Storno. Erst eine belegte Rückzahlung, eine Umbuchung oder die Gegenbuchung eines Fehleintrags kann den zugeordneten Betrag auf null bringen. Wenn das Geld bei der Garage bleibt, ist die gesonderte Aktion **Stornieren und Kundenguthaben behalten** möglich. Bereits durch Preisnachlass oder Abschreibung geminderte Forderungen bleiben gegen Storno gesperrt. Bei «Lokale Rechnung prüfen» zuerst die Zuordnung und bestehende zentrale Belege vergleichen.

Bei zugesagtem Gratisservice vor dem Verrechnen **Gratisleistung prüfen**. Vollständig gedeckte Arbeit erhält einen privaten Leistungsnachweis; in gemischten Rechnungen nur die bewusst ausgewählten Positionen mit bestätigten Preisen zuordnen. Die Einlösung erfolgt beim Ausstellen, eine Zuordnung im Entwurf ist rücknehmbar. Aufbereitung eigener Fahrzeuge verwendet einen getrennten INT-Beleg aus den internen Kosten. Ablauf und lokal abgenommener, noch nicht veröffentlichter Stand: [Fahrzeugakte und interne Belege](crm-fahrzeugakte.md).

## 5. Zahlungen und Mahnungen

**FIN-01.** Diese Funktionen benötigen die zugehörige [Datenbankmigration](../supabase/migrations/20261229001620_invoice_settlements.sql). Bestehende Rechnungen behalten ihre bisherigen Angaben. Die Berechtigungen zur Freigabe sind pro Person einzurichten.

### Eine Rechnung bezahlen

1. Unter **Rechnungen → + Zahlung** Betrag, Zahlungsart und Zahlungstag kontrollieren. Der offene Saldo ist vorausgefüllt. Teilzahlungen sind in Fünfrappenschritten möglich. Für den Zahlungstag gilt das Datum in Zürich zwischen Rechnungsdatum und heute.
2. Bei Teilzahlung in den Rechnungsaktionen **Restbetrag anfordern · PDF** wählen. Auf der Rechnung bleiben Nummer, Positionen, MWST, Originaltotal und QR-Referenz erhalten. Der neue Zahlteil enthält nur den offenen Betrag einschliesslich der aktuellen Gebühr. Die Detailansicht zeigt nach dem Abgleich auch Zahlungen eines zweiten Geräts. **Zahlungsstand kopieren** prüft die Belegversion erneut und übernimmt den Text mit dem offenen Betrag. Der lokal erstellte Begleittext enthält keinen automatisch eingefügten Betrag. Eigene Änderungen daran bleiben beim Saldoabgleich erhalten. Bereits ausgegebene QR-Codes und Links bleiben unverändert.
3. Beim Begleittext den aktuellen PDF-Anhang in der Versand-App selbst hinzufügen. Der Wallee-Link wird mit dem aktuellen Betrag vorbereitet. Die tatsächliche Zahlung separat prüfen. Für bezahlte, ausgeglichene oder stornierte Rechnungen entsteht kein neuer Zahlteil.
4. Wird eine Druckvorschau nach einer Änderung geschlossen, die Rechnung erneut öffnen. Bei fehlender Speicherbestätigung immer zuerst synchronisieren und den Zahlungsverlauf prüfen. Keine Zahlung auf Verdacht wiederholen.

**Tagesabschluss** unter Rechnungen gruppiert Bewegungen nach Zahlungstag und Zahlungsart. Rechnungsdatum und Erfassungszeit stehen je Bewegung separat. Rückzahlungen und Gegenbuchungen tragen ein negatives Vorzeichen. Umbuchungen erscheinen auf beiden Rechnungen und verändern die Summe der externen Eingänge nicht. Bei älteren Belegen können einzelne Angaben fehlen. Belege ohne bekannten Zahlungstag werden in der Tagessumme ausgelassen.

### Zahlungen und Korrekturen

Im Standardbetrieb dürfen aktive Admins Anträge erfassen. Zum Freigeben muss eine andere aktive Person ausdrücklich als Geschäftsleitung berechtigt sein. Auch die Inhaberschaft darf eigene Anträge nicht freigeben. Bei getrennten Betrieben werden Erfassung und Freigabe für jedes Konto und jeden Betrieb separat vergeben. Mechaniker haben keinen Zugriff.

1. Im **Kundendienst** die Rechnungsaktionen **Zahlungen und Korrekturen** öffnen. Vorgang, Betrag, Zahlungstag, Grund und eindeutigen Nachweis erfassen. Mit **Zur Freigabe einreichen** entsteht ein offener Antrag. Der Saldo bleibt unverändert.
2. Die **Geschäftsleitung** öffnet **Rechnungen → Korrekturen und Freigaben → Aktualisieren**. Betrieb, Quell- und allfällige Zielrechnung, Betrag, Zahlungsart und Beleg prüfen. **Prüfen und freigeben → Freigeben und buchen** bestätigt genau den gespeicherten Antrag. **Ablehnen** verlangt eine Begründung. Beide Entscheide sind beim Antrag sichtbar.
3. Der Kundendienst kann einen offenen eigenen Antrag **Zurückziehen**. Wurde eine beteiligte Rechnung inzwischen geändert, zuerst den neuen Saldo kontrollieren und bei Bedarf neu erfassen. Die Datenbank prüft die Belegversionen und die Rechte beider Personen erneut.
4. Mit eingeschränktem Zugang **Finanzkorrekturen im Echtbetrieb** wählen. Für einen Antrag die vollständige Rechnungsnummer eingeben und den Hinweis **Echtbetrieb** prüfen. Dieser Zugang öffnet weder das allgemeine Rechnungsbuch noch Aufträge im Echtbetrieb. Der Wechsel zurück zum Testbetrieb ist in derselben Liste möglich.
5. Bei unklarer Speicherantwort **Aktualisieren** wählen und Antrag sowie Zahlungsverlauf prüfen. Bei Bedarf den Nachweis separat abgleichen. Eine erneute Freigabe desselben Antrags bucht kein zweites Mal.

Die separate Freigabe betrifft die folgenden Korrekturen einschliesslich Mehrzahlungen, Storno mit Kundenguthaben und Erlass der restlichen Mahngebühr. Normale Zahlungseingänge, der Bankabgleich und das direkte Storno einer unbezahlten Rechnung behalten ihren bisherigen Ablauf. Die Belegnummer verweist auf den separat aufbewahrten Nachweis.

| Situation | Vorgehen |
| --- | --- |
| Storno mit verbleibendem Guthaben | **Stornieren und Kundenguthaben behalten** verknüpft den ganzen Zahlungseingang mit dem stornierten Original. Über **Kundenguthaben verwalten** später eine Rückzahlung belegen oder für denselben Kunden umbuchen. |
| Geld tatsächlich zurückgezahlt | **Rückzahlung nachweisen** mit der Nummer des ausgeführten Zahlungsbelegs. Das CRM löst keine Überweisung aus. |
| Zahlung nur irrtümlich eingetragen | **Fehleintrag gegenbuchen**. Der ursprüngliche Eintrag bleibt erhalten. |
| Falsche Rechnung oder Guthaben verrechnen | **Auf andere Rechnung umbuchen**. Kunde und Zielrechnung prüfen. Beide Belege ändern sich gemeinsam oder gar nicht. |
| Zahlung über dem offenen Betrag oder zweiter echter Eingang | **Mehrzahlung erfassen** mit dem ganzen neuen Eingang. Bei Bankzahlungen das Empfangskonto und die Bankkennung aus dem Auszug prüfen. Der Überschuss bleibt als Guthaben an der Rechnung, der Verkaufsbetrag bleibt gleich. |
| Nachträglicher Preisnachlass | **Kundengutschrift zuordnen** mit einem bereits geprüften externen Beleg. |
| Uneinbringlicher Rest | **Forderung abschreiben** mit eigenem Entscheid. |

Gutschrift und Abschreibung verringern die offene Forderung ohne fiktive Einzahlung. Eine automatische MWST-Korrektur oder Ausstellung einer steuerlichen Gutschrift ist nicht enthalten. In beiden Fällen den externen Beleg aufbewahren, dessen Nummer erfassen und die MWST separat mit der Treuhand klären.

### Bankabgleich und Mahnungen

- Unter **Debitoren → camt.053 prüfen** die XML-Datei wählen. Bei mehr als 250 Treffern einen kürzeren Zeitraum wählen. Die Datei bleibt lokal. Das Gerät prüft gebuchte CHF-Gutschriften, Konto, Bankkennung, QR-Referenz, Datum und Betrag. Unklare Sammelbuchungen, abweichende Beträge und mehrdeutige Treffer separat prüfen.
- **Restzahlung einzeln prüfen** erfordert eine eigene Auswahl. Auch nach einer Rückzahlung oder Umbuchung ist eine neue Zahlung auf dem wieder offenen Beleg möglich. Dafür **Nach Korrektur einzeln prüfen** wählen. Die bereits verwendete Bankkennung bleibt gesperrt. Die Sammelauswahl erfasst ausschliesslich eindeutige Vollzahlungen ohne Korrektur. Erst nach «Auswahl und Beträge geprüft» buchen. Der Server prüft alle ausgewählten Buchungen zusammen. Bei Abweichungen den aktuellen Stand kontrollieren und die Datei neu einlesen. Der Abgleich löst weder Überweisungen noch Nachrichten aus.
- Vor jeder Mahnung Rechnungsversand und letzte Eingänge prüfen. Die Folge lautet «Zahlungserinnerung», «2. Mahnung», «3. Mahnung». Die Gebühr der aktuellen Stufe ersetzt die vorige. **Mahnstufe zurücknehmen** korrigiert die letzte Stufe ohne neue Zahlung. Ist ausschliesslich die Gebühr offen, den Verzicht mit Begründung und Nachweis erfassen und separat freigeben lassen. Fehlt bei einem historischen Beleg die Gebühr der gespeicherten Stufe, ist vor der Buchung eine Prüfung nötig.

Die Finanzübersicht zeigt den offenen Rechnungsbetrag ohne Mahngebühren. «Davon überfällig» ist eine Teilmenge. Die Zahlungsansicht enthält die aktuelle Gebühr. Bei CHF 108.10 und CHF 40.00 Zahlung bleiben CHF 68.10 offen. Mit einer aktuellen Mahngebühr von CHF 20.00 verlangt der Zahlteil CHF 88.10.

## 6. Kalkulation und Archiv

Unter **Kosten erfassen** den internen Stundensatz, Materialeinkauf netto und weitere direkte Kosten angeben. Das optionale Stundenfeld überschreibt für die Kalkulation die gestempelte Zeit. Bei Material und Fremdleistungen nur dann 0 eintragen, wenn tatsächlich keine Kosten angefallen sind. Der interne Stundensatz muss positiv sein. Laufende Zeiten oder unvollständige Angaben können den Deckungsbeitrag offenlassen.

Der Deckungsbeitrag ergibt sich aus dem Nettoerlös abzüglich Arbeitskosten, Materialeinkauf und Fremdleistungen. Die Vorkalkulation nutzt den Auftragswert, die Nachkalkulation die aktive Rechnung. Die Monatsauswertung berücksichtigt für die Marge nur vollständig kalkulierte Belege.

Unter **Einstellungen → Datenexport der Garage → ZIP mit PDFs erstellen** den abgeschlossenen Abgleich abwarten und **ZIP herunterladen**. Das unverschlüsselte Archiv enthält vertrauliche Daten. Geschützt ablegen und das Verzeichnis prüfen. Es umfasst gemeinsame CRM-Daten und lokale Ergänzungen dieses Geräts. Andere Geräte können weitere lokale Daten enthalten. Die PDF-Archivkopien werden ohne Zahlteil neu erstellt. Der Export ersetzt keine überprüfte Datenbanksicherung.

### Offerten nachfassen

Die Geschäftsführung öffnet **Aufträge → Mehr → Offerten nachfassen**, die Nachverfolgung im Auftragsblatt oder **Weitere Bereiche** auf der Startseite. Dort erscheint eine zusätzliche Kachel, sobald heute etwas fällig ist. Die Listen **Heute**, **Später** und **Alle** sind für die jeweilige Garage gemeinsam. Unter **Alle** gibt es Suche und Filter, auch für fehlende Versandbestätigungen, unklare Entscheide und Abschlüsse.

1. **Versand bestätigen.** Beim Versand eines Freigabelinks über die Offerte zählt die Bestätigung nach der Übergabe an WhatsApp oder E-Mail. Ein Entwurf und ein kopierter Link starten keine Frist. Nach einer persönlichen Übergabe oder einem anderen Versand die Offerte unter **Alle** öffnen, Kanal und übermittelten Betrag prüfen und am Versandtag **Als gesendet markieren**. Nachträgliche Erfassung startet am Tag der Erfassung. Alte Offerten werden nicht pauschal als versandt behandelt.
2. **Heute prüfen.** Die erste Nachfrage ist nach drei Arbeitstagen fällig. Nach bestätigter Nachfrage folgt die zweite frühestens sieben Tage nach dem Kontakt. Nach 30 Kalendertagen ab Versand steht die manuelle Abschlussprüfung an. Wochenende und hinterlegte Feiertage verschieben die Fälligkeit auf den nächsten Arbeitstag. Unter **Fristen** kann die Leitung die drei Werte ändern. Vereinbarte Rückrufe und Verschiebungen haben Vorrang.
3. **Kontakt vorbereiten.** Der persönliche Entwurf verwendet Sprache und Anrede aus dem Kundenprofil. Name und Fahrzeug werden lokal eingesetzt. Mit **Frage anders formulieren** wechselst Du zwischen zwei vorbereiteten Fragen auf Deutsch, Französisch oder Italienisch. Eigene Änderungen am übrigen Text bleiben erhalten. Der optionale Terminvorschlag berücksichtigt Planzeit, Arbeitsplan, Belegung und Material. Er reserviert nichts. Empfänger, Text und Kundenwunsch prüfen. Die [Kontaktprüfung](crm-kontaktpruefung.md) gilt auch hier. Der Versand erfolgt manuell in der Ziel-App. Eine unbestätigte Übergabe zuerst dort prüfen und nur wirklich gesendete Nachrichten bestätigen. Die Kontaktübersicht kann eine offene Versandbestätigung nachtragen.
4. **Ergebnis festhalten.** Telefonische Nachfrage, Rückruf mit Datum, Uhrzeit und Notiz, Bedenkzeit, nicht erreicht, Zusage oder Absage mit Grund erfassen. Eine manuell gesetzte Wiedervorlage oder Entscheidung lässt sich bei unverändertem Stand durch dieselbe Person zurücknehmen. Eine Zusage öffnet auf Wunsch die Auftragsplanung. Erst das Speichern wandelt die Offerte um. Teilebestellung und Terminbestätigung bleiben eigene Schritte.
5. **Sonderfälle prüfen.** Bei einer veränderten Offerte den Versand der neuen Fassung gesondert bestätigen. Digitale Zusagen und Absagen werden berücksichtigt. Teilfreigaben, unklare Zuordnungen und widersprüchliche Entscheide separat prüfen. Eine verfolgte Reifenofferte wird für den Kontakt direkt aus dem Reifenverkauf hierher geführt.

Die **Monatsübersicht** zählt Erfassungen mit bekanntem Erstelldatum. Die weiteren Zahlen beziehen sich auf den Versandmonat der aktuellen Fassung. Die Quote entspricht Zusagen geteilt durch versandte Offerten. Unter «nach bestätigter Nachfrage» zählen nur zeitlich belegte Zusagen nach einem bestätigten Kontakt. Die Werte sind Offertbeträge in CHF inklusive MwSt. Offene Beträge enthalten keine ungeklärten Fälle. Test- und Echtbetrieb bleiben getrennt. Keine Funktion versendet, bestellt oder bucht automatisch.

### Marge prüfen

Als Geschäftsführung im Bereich Arbeit oder Material einer Offerte oder eines Auftrags **Marge prüfen** wählen. Im Auftragsblatt steht der Knopf bei den Kosten, im Rechnungsentwurf unter dem Total. Der separate Dialog löst keine Preisänderung, Bestellung oder Rechnungsfreigabe aus.

Die Prüfung nutzt die Nettobeträge jeder Position nach Rabatt. Beim Auftrag entfallen abgelehnte und nicht verbaute Teile. Bei gleichem Positionsumfang dient die hinterlegte Kalkulation als Ausgangswert. Die Kosten sind je Auftrag gespeichert. Kontrolliere sie auch bei nachträglich geändertem Teilebedarf. Bei einer Änderung von Menge, Bezeichnung oder Zuordnung im Entwurf die Kosten erneut prüfen. Eine laufende Zeit liefert keine abschliessenden Arbeitskosten.

- Die Materialmarge entspricht dem Materialerlös abzüglich Materialeinkauf. Ist das Gesamtfeld leer und sind sämtliche Materialeinzelpreise erfasst, verwendet die Prüfung deren Summe. Ein eingetragener Gesamtwert hat Vorrang.
- Der Deckungsbeitrag zieht zusätzlich Arbeitskosten und weitere direkte Kosten vom gesamten Nettoerlös ab. Leere Kosten sind unbekannt. Nur bei tatsächlich fehlendem Aufwand 0 einsetzen. Bei null Erlös steht ein Verlust in Franken ohne Prozentangabe.
- Einzelpositionen lassen sich mit Einkauf je Einheit und wählbarer Warengruppe nachrechnen. Bei einer einzigen Materialzeile dient der Materialeinkauf als Vergleich. Der vorgeschlagene Stückpreis vor Rabatt erreicht das Ziel in Fünfrappenschritten. Diverses einzeln prüfen und allfällige Fremdkosten im Gesamtfeld der weiteren direkten Kosten berücksichtigen.
- In der AUTEON-Vorschau berücksichtigt die Prüfung alle zuordenbaren CHF-Zeilen mit eingegebenem Nettoverkaufspreis. Die Auswahlhäkchen steuern nur den Import. Fremdwährungen werden ausgelassen. Einzelne Einkaufspreise verlassen die Vorschau nicht.
- Unter **Mindestmargen festlegen** können Admins Zielwerte für Ersatzteile, Reifen, Schmierstoffe, Fremdleistungen und den Gesamtauftrag ausprobieren. Erst **Ziele für Garage speichern** übernimmt die Ziele geräteübergreifend für diese Garage und Betriebsart. Leere Felder löschen beim Speichern das jeweilige Ziel. Alle übrigen Eingaben in dieser Prüfung verfallen beim Schliessen. Keine Übernahme in Kundenbelege.

## Wegweiser für Änderungen

Die genannten Funktionen stehen in [index.html](../index.html). Für serverseitige Änderungen auch die [Migrationen](../supabase/migrations) und für den Kundenentscheid die [Kundenansicht](../freigabe.html) prüfen.

| Thema | Einstieg im Code | Gezielte Gegenprobe |
| --- | --- | --- |
| Bedarf und Fristen | `ahMPEdit`, `ahMPCore.summary`, `ahMP`, `bmPart` | [Teilbestellung und Terminverschiebung](../tests/materialplanung.test.cjs) |
| Portal und Import | `ahAuteon`, `ahParts`, [Bridge](../supabase/functions/auteon/bridge.mjs), [Warenkorb](../supabase/functions/auteon/cart.mjs) | [Portalwahl](../tests/auteon-owner-portal.test.mjs), [Rückübernahme](../tests/auteon-roundtrip.test.mjs) |
| Entscheid und Bestellung | `ahApproval`, `ahBuy`, `ah_approval_manage`, `ah_approval_customer` | [Teilfreigabe mit Unterschrift](../tests/parts-signed-browser.py) |
| Einbau und Abnahme | `ahFitNeedsCheck`, `ahFitMissing`, `ahApproveJob`, `ahJobLines` | [Zuordnung und Abschluss](../tests/parts-fit.test.mjs), [Ausschlüsse](../tests/invoice-parts.test.cjs) |
| Rechnung | `ahCanInvoice`, `ahAuditInvoice`, `saveRechnung`, `ahBills`, `ah_invoice_commit` | [Parallele Geräte](../tests/invoices.test.mjs), [Schnelltarife](../tests/schnellrechnung.test.cjs) |
| Zahlung und Mahnung | `ahRi`, `rMahnInfo`, `ahBank`, `ah_camt_reconcile` | [Bankdatei und Doppelbuchung](../tests/camt-browser.py), [Mahnfristen und Rundung](../tests/review-finance.test.cjs) |
| Kosten und Export | `ahCost`, `ah_cost_sheet`, `ahArchive`, `ah_garage_archive` | [Nachkalkulation](../tests/costs-browser.py), [Archivinhalt](../tests/archive-browser.py) |
