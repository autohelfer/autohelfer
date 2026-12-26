# Erinnerungen und manuelle Kontaktübergabe

Die zentrale Kontaktprüfung unterscheidet eine Einladung zur Terminvereinbarung, einen Hinweis auf einen konkret bestätigten Termin, Marketing und vereinbarte Auftragsnachrichten. Eine Reparaturfreigabe ist keine Kontaktberechtigung. Eine gespeicherte Zielgruppe ist keine Versandfreigabe.

## Admin-Ablauf

Der kompakte Hinweis auf **Heute** öffnet die fälligen Fälle. Kunde, aktuelles Fahrzeug, Anlass, Fälligkeit, Kanal, Adresse, Text und Auswahlgrund prüfen. Die Auswahl ist zunächst leer. Erst die konkret geprüften Vorschläge auswählen und freigeben. Eine Freigabe öffnet noch keine externe App.

Vor **An App übergeben** prüft der Server die aktuelle Grundlage erneut. Erst ein erfolgreicher einmaliger Übergabeanspruch liefert die freigegebenen Inhalte und den Empfänger. WhatsApp und E-Mail werden als manuelle Entwürfe geöffnet. Erst nach tatsächlichem Versand den Kontakt ausdrücklich bestätigen. Ein Klick, ein Popup, eine verstrichene Wartezeit oder ein offener Entwurf zählen nicht als Kontakt.

Bei einem Verbindungsabbruch nach der Übergabe zuerst in der Ziel-App und im Verlauf prüfen. Ein erneuter Aufruf darf keine zweite Übergabe erzeugen. Unklare Fälle bleiben sichtbar. Freigabe, Übergabe und bestätigter Kontakt werden getrennt protokolliert.

## Termine und Fälligkeiten

Für eine Einladung werden sämtliche passenden Zukunftstermine und laufenden Aufträge desselben Fahrzeugs und desselben Anlasses geprüft. Es gibt keine starre Siebentagegrenze. Ein anderer Wagen desselben Kunden und eine andere Arbeit am selben Wagen sperren die Einladung nicht. Eine passende Kombiarbeit unterdrückt sie. Ein unklarer Gasttermin oder Halterverlauf hält den Fall zur Prüfung zurück.

Erledigte Arbeiten erzeugen keine erfundenen Wartungsintervalle. Auch ein vor dem bisherigen Fälligkeitsdatum erledigter Service hält die Einladung zurück. Beim Festlegen des nächsten bekannten Datums bestehende Erledigungen ausdrücklich prüfen; ein unverändert gespeichertes altes Datum erledigt diesen Abgleich nicht. Die geprüfte Fälligkeit aktualisieren. Ein unterdrückter Einladungsvorschlag wird niemals automatisch zur Terminerinnerung umgewandelt. Separate Terminhinweise sind zunächst ausgeschaltet und brauchen einen weiterhin gültigen, konkret bestätigten Termin, eine passende Kontaktberechtigung und eine eigene Admin-Freigabe. Verschiebung, Storno und geänderte Inhalte entwerten betroffene Freigaben.

Manuell mit dem Kunden bestätigte Termine unter **Mehr → Manuell bestätigter Termin** anhand von Datum, Uhrzeit, Arbeit, Fahrzeug und Mechaniker bewusst festhalten. Der Server bindet diese Bestätigung an genau diese Planung. Eine alte Zeitangabe allein genügt nicht. Änderungen verlangen eine neue tatsächliche Bestätigung. Die bestehende digitale Kundenbuchung bleibt erhalten.

Bisherige manuelle Service- und MFK-Angaben können gerätelokal vorliegen. Unter **Mehr** Datum, aktuelles Fahrzeug, Halter und Quelle bewusst prüfen. Erst dann in den gemeinsamen Bestand übernehmen. Fehlend bedeutet **Unbekannt**; **Bewusst keine Fälligkeit** ist ein eigener Stand. Abgeleitete Vorschlagsdaten sind keine Herstellerangaben. Zurückstellungen mit Datum und Begründung gesondert erfassen.

Ungespeicherte Nachrichten und Angaben bleiben beim Abgleich sichtbar. Bei einer Änderung auf einem anderen Gerät bleibt die ursprüngliche Revision geschützt. Beide Fassungen abgleichen; eigene Angaben bei Bedarf kopieren und die neuere Fassung bewusst übernehmen. Ein zweites Speichern nach einem Konflikt überschreibt die fremde Fassung nicht.

## Kontaktberechtigung

Kontaktberechtigungen gelten je Kunde, Zweck, Kanal und aktueller Adresse. Die Herkunft des Nachweises dokumentieren. Eine geänderte Nummer braucht eine neue Prüfung. Vorhandene Abmeldungen sperren den Kontakt auch über andere Direktwege. Mehrdeutige Adressen, Halter, Fahrzeuge oder importierte Fremdzuordnungen werden nicht still zusammengeführt.

Verkaufsdaten mit bisherigem dokumentiertem Nachweis können ausschliesslich für Marketing berücksichtigt werden. Sie werden nicht automatisch zu einer Berechtigung für Terminnachrichten. Vertrauliche Fahrzeugnotizen und interne Kalkulation gehören in keine Nachricht.

## Lokaler Betrieb und Abnahme

Die neue lokale Migration `20261225221801_crm_contact_review.sql` hält Fälligkeiten, Zweckberechtigungen, Vorschläge, unveränderliche Ereignisse und Anfragebelege in einem geschützten Bereich. Bestehende Werkstatt- und Verkaufsdaten werden weder umgedeutet noch automatisch importiert. Der Betriebsart-Dispatcher bindet die Zugriffe an Garage, Benutzer, Rolle und Test-/Echtbetrieb. Die Migration enthält keinen Versanddienst.

Der Tageslauf ist wiederholbar und wird beim Öffnen sowie bei Änderungen erneut geprüft. Beim Versionsabgleich am 25. Dezember 2026 meldete die Datenbank `on_open`. Dieser historische Nachweis ist keine Bestätigung eines später eingerichteten Zeitplans. Es erfolgt kein automatischer Versand.

### Vorbereiteter Morgenlauf · noch nicht veröffentlicht

Die zusätzliche lokale Migration `20261225230000_crm_contact_scheduler.sql` richtet genau einen privaten Datenbank-Wecker ein. Er prüft alle fünf Minuten, ob **06.00 Uhr in Europe/Zurich** erreicht ist. Sommer- und Winterzeit werden über die Zürcher Zeitzone aufgelöst; die globale Cron-Zeitzone muss dafür nicht verändert werden. Vor 06.00 Uhr erzeugt dieser Wecker keine Vorschläge. Nach einem Unterbruch wird der aktuelle Garagentag nachgeholt. Es entstehen keine nachträglichen Kontaktaufforderungen aus veralteten Tagesständen.

Je Garage und Zürcher Tag bleiben Versuch, Abschluss, Fehlercode und letzter Erfolg gespeichert. Ein abgeschlossener unveränderter Tag wird schon vor der Garagensperre übersprungen. Geänderte Grundlagen werden erneut geprüft. Eine gerade belegte Garage wird beim nächsten Tick erneut versucht; der Wecker wartet nicht auf ihren Kalender-Lock. Ein Fehler einer Garage verhindert nicht den Lauf der anderen Garage. Wiederholung verändert keine bereits übergebenen Nachrichten und erzeugt weder doppelte Vorschläge noch eine Admin-Freigabe.

Die Migration versucht `pg_cron` nur zu aktivieren, wenn die Erweiterung auf dem Datenbankserver bereits bereitgestellt wird. Sie lädt keine Software und ruft keinen externen Dienst auf. Fehlt die Erweiterung, ist sie gesperrt oder lässt sich kein verifizierbarer Job registrieren, bleibt der Status **kein unbeaufsichtigter Tageslauf**, sofern kein früherer Job mehr aktiv ist. Die bisherige Prüfung beim Öffnen funktioniert weiter. Ein alter Autohelfer-Job wird nur bei bekanntem Befehl, derselben Datenbank und demselben Datenbankbesitzer ersetzt. Rollenfremde oder unbekannte Jobs werden nicht überschrieben. Scheitert die Umstellung, wird der eigene bekannte Altjob gesondert entfernt. Verhindert die Datenbank auch dies oder bleibt ein fremder Zeitplan aktiv, warnt die Adminansicht ausdrücklich vor dem fortbestehenden Altjob beziehungsweise nicht verifizierten aktiven Zeitplan. Der bisherige stündliche Altjob besitzt die neue 06.00-Schranke nicht.

Unter **Kontaktprüfung → Mehr → Einstellungen** zeigt die vorhandene Adminansicht, ob der Zeitplan verifiziert eingerichtet ist und welcher unbeaufsichtigte Lauf tatsächlich abgeschlossen oder fehlgeschlagen ist. «Eingerichtet» allein belegt noch keinen erfolgreichen Lauf. Die erste Ausführung, ein Betriebsausfall oder ein nicht prüfbarer Zeitplan bleiben ausdrücklich erkennbar. Der Nachweis enthält keine Nachrichtenzustellung. Vorschläge prüfen, Empfänger und Inhalt freigeben, manuell übergeben und tatsächlichen Versand bestätigen bleiben getrennte Adminschritte.

Erst bei einer gesondert autorisierten Migration spielt der Datenbankbetrieb diese Datei ein. Nach einer behobenen Serversperre kann ausschliesslich der Datenbankbesitzer `select ah_contacts.configure_scheduler();` erneut ausführen. Normale Admin- und Werkstattkonten besitzen weder Installationsrechte noch direkten Zugriff auf Scheduler-Helfer und Lauftabellen. Es braucht keinen zusätzlichen App-Zeitplan und keinen zweiten Cron-Job.

Automatisierte Fach- und Datenbankprüfung: `node --test tests/contact-review.test.mjs`. Der lokale Scheduler-Test `node tests/contact-scheduler.test.mjs` prüft Upgrade mit bestehender Freigabe, Nachholen und Wiederholung, Garagenfehler, Rollen und Betriebsarten, Zürcher Tagesgrenzen und beide Zeitumstellungen. Cron wird mit lokalen Tabellen und Funktionen simuliert. PGlite besitzt keinen echten Cron-Hintergrundprozess; eine erfolgreiche reale Installation oder ein unbeaufsichtigter Produktionslauf ist damit nicht nachgewiesen. Gerätesimulation und zwei isolierte Browserkontexte: `python3 tests/contact-review-browser.py`. Echte Geräte und echte Kontaktwege sind damit nicht geprüft.
