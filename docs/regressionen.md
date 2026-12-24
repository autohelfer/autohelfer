# Die 47 Prüffälle vom 24. Dezember 2026

Die Nummern beziehen sich auf den [fachlichen Ausgangsstand](projektstand.md). Die Spalte «Prüfeinstieg» führt zum passenden Test. Manche Abläufe werden über mehrere Programme hinweg geprüft. Ältere Testreihen verwenden teilweise dieselben Nummern für andere Fälle. Deshalb immer auch Dateinamen und erwartetes Verhalten vergleichen.

Die Angaben `review01` bis `review04_empty`, `fleet21` und `fleet31` sind auswählbare Browserfälle. So lässt sich beispielsweise der Fall «Preis nach Textänderung» zusammen mit den Fällen zum Kilometerstand und zum Ersatzwagenwechsel nachstellen.

```sh
python3 tests/regression-workshop-browser.py review01 fleet21 fleet31
```

## Zuerst prüfen · 11 kritische Fälle

| Nr. | Was nach einer Änderung weiterhin stimmen muss | Prüfeinstieg |
| --- | --- | --- |
| 01 | Das Ändern eines Arbeitstextes erhält vereinbarte Preise einschliesslich null. | [review01](../tests/regression-workshop-browser.py) |
| 02 | Beim vorübergehenden Wechsel zurück auf das ursprüngliche Fahrzeug bleiben Unterschrift und Zeitpunkt erhalten. Ein endgültiger Wechsel hebt die Zuordnung auf. | [review02](../tests/regression-workshop-browser.py) |
| 03 | Eine Änderung des Lieferstatus überschreibt den Einbauentscheid der Werkstatt nicht. | [review03](../tests/regression-workshop-browser.py) |
| 07 | Bei Altbelegen stimmen Total, PDF, QR-Zahlteil, Historie und Nachrichtenentwurf überein. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 08 | Nach Rücknahme einer Mahnung stimmt der neue Saldo ohne zusätzliche Zahlung. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 14 | Nach Fahrzeugankunft sind neue und schon versandte Terminlinks für Änderungen gesperrt. | [booking.test.mjs](../tests/booking.test.mjs) |
| 15 | Ein korrigierter Mitarbeitername gibt bereits belegte Zeit nicht erneut frei. | [booking.test.mjs](../tests/booking.test.mjs) |
| 21 | Eine Notiz aus einem älteren Formular überschreibt keine zwischenzeitliche Änderung des Kilometerstands. | [fleet21](../tests/regression-workshop-browser.py) |
| 28 | Nach einem Wechsel mit mitgebrachten Rädern bleibt auch mit weiteren Lagersätzen nur ein Satz montiert. | [reifenwechsel.test.mjs](../tests/reifenwechsel.test.mjs) |
| 31 | Beim Ersatzwagenwechsel wechseln Versicherung und Selbstbehalt einschliesslich eines Nullwerts mit. | [fleet31](../tests/regression-workshop-browser.py) |
| 35 | Der Garagenexport bricht bei einem fehlgeschlagenen Abgleich ab. | [archive-browser.py](../tests/archive-browser.py) |

## Weitere 36 Fälle

| Nr. | Was nach einer Änderung weiterhin stimmen muss | Prüfeinstieg |
| --- | --- | --- |
| 04 | Leere, negative und Nullmengen sind unzulässig. Beim Leeren einer neuen Arbeitszeile entfällt auch ihr Zwischentotal. | [review04, review04_empty](../tests/regression-workshop-browser.py) |
| 05 | Ein eingebautes, richtig zugeordnetes Teil verschwindet aus dem offenen Bedarf. | [materialplanung.test.cjs](../tests/materialplanung.test.cjs) |
| 06 | Die Fahrzeughistorie berücksichtigt Arbeit, Material, Diverses, Rabatt und Einbauentscheid. | [invoice-parts.test.cjs](../tests/invoice-parts.test.cjs) |
| 09 | Offene Mahngebühren werden in der dafür vorgesehenen Gesamtsicht genau einmal berücksichtigt. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 10 | Ein bezahlter Beleg enthält weder Zahlungsaufforderung noch QR-Zahlteil. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 11 | Ein stornierter Beleg zeigt keine Fälligkeit. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 12 | Der automatische Mahnvorschlag berücksichtigt Zahlungsfrist und Wartezeit. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 13 | Für den Nachdruck zählt das ursprüngliche Versanddatum der Mahnstufe. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 16 | Bei geändertem MwSt-Satz bleibt die Freigabe vor Ort gewählt. Die Vorschau verlangt eine neue Prüfung. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 17 | Auftrag, Kundenentscheid und Rechnung behandeln auch 0 % und die Rundung auf fünf Rappen übereinstimmend. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 18 | Die Reifenmontiermaschine kann nicht durch konkurrierende Links doppelt vergeben werden. Freie Alternativen bleiben wählbar. | [booking.test.mjs](../tests/booking.test.mjs) |
| 19 | Bei alten Plänen ohne Produktivität greift der Kalender-Standard. Eine explizite Null bleibt gültig. | [regression-flow.test.cjs](../tests/regression-flow.test.cjs) |
| 20 | Der Assistent ermittelt freie Zeit auch mit Teilabsenzen und einer Abholung aus einem früheren Auftrag korrekt. | [regression-flow.test.cjs](../tests/regression-flow.test.cjs) |
| 22 | Ein ausgeführter Service zählt auch mit Zusatzarbeiten. Ein abgelehnter oder fachfremder Teilservice erzeugt keine falsche Fälligkeit. | [regression-flow.test.cjs](../tests/regression-flow.test.cjs) |
| 23 | Bei lange zurückliegendem Service kann der letzte Besuch für einen zulässigen Wiederkontakt herangezogen werden. | [regression-flow.test.cjs](../tests/regression-flow.test.cjs) |
| 24 | Storno und Terminverschiebung aktualisieren Vorschläge. Manuell erfasste oder bewusst geleerte Werte werden respektiert. | [regression-flow.test.cjs](../tests/regression-flow.test.cjs) |
| 25 | Beim Wechsel des Fahrzeugs folgen nur offene Punkte, die zu diesem Auftrag gehören. | [regression-flow.test.cjs](../tests/regression-flow.test.cjs) |
| 26 | Eine spätere Speicherung stellt bewusst gelöschte Punkte nicht wieder her. | [regression-flow.test.cjs](../tests/regression-flow.test.cjs) |
| 27 | Die Serviceübersicht bearbeitet auch bei grossen Beständen die Auftragsliste in einem Durchlauf. | [regression-flow.test.cjs](../tests/regression-flow.test.cjs) |
| 29 | Planung, Bereitstellung und tatsächlicher Wechsel verwenden dieselbe gewählte Saison. | [reifenwechsel.test.mjs](../tests/reifenwechsel.test.mjs) |
| 30 | CSV und Tabellenexport zeigen auch eine Firma ohne Namen einer natürlichen Person. | [reifenlager-heute.test.cjs](../tests/reifenlager-heute.test.cjs) |
| 32 | Eine abgewählte Reservation gibt den Wagen frei. Eine tatsächliche Ausgabe bleibt erhalten. | [shared.test.mjs](../tests/shared.test.mjs) |
| 33 | Rückgabe vor der Ausgabe und tiefere Kilometerstände werden abgewiesen. | [ersatzwagen-getriebe.test.cjs](../tests/ersatzwagen-getriebe.test.cjs) |
| 34 | Gelöschte Rückgabefotos erscheinen nach dem erneuten Laden nicht mehr. | [ersatzwagen-getriebe.test.cjs](../tests/ersatzwagen-getriebe.test.cjs) |
| 36 | Nach einem Unterbruch entsteht die jüngste fällige Arbeit mit einem Hinweis auf übersprungene Termine. | [regression-flow.test.cjs](../tests/regression-flow.test.cjs) |
| 37 | Zwei Geräte können dieselbe fällige Aufgabe nur einmal anlegen. | [shared.test.mjs](../tests/shared.test.mjs) |
| 38 | Die zugeteilte Person kann interne Arbeit starten und korrekt übergeben. Die Zeit bleibt zugeordnet. | [supabase-sync.test.mjs](../tests/supabase-sync.test.mjs) |
| 39 | Beim Erledigen eines To-dos wird eine gerade ergänzte Notiz mitgespeichert. | [callbacks.test.mjs](../tests/callbacks.test.mjs) |
| 40 | Ein abgebrochenes Teamfoto gelangt nicht in die nächste Meldung. Beim Speichern wird auf den Ladevorgang gewartet. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 41 | Ein beim Lieferanten gespeichertes Dokument lässt sich herunterladen. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 42 | Bei mehreren Kontakten ändert die Bestätigung nur den ausgewählten Eintrag. | [review-finance.test.cjs](../tests/review-finance.test.cjs) |
| 43 | Beim Bearbeiten einer italienischen Festnetznummer bleibt die führende Null der Ortsvorwahl erhalten. | [review-customers.test.cjs](../tests/review-customers.test.cjs) |
| 44 | Auch über die globale Suche lässt sich für einen inaktiven Kunden kein neuer Schnelltermin starten. | [review-customers.test.cjs](../tests/review-customers.test.cjs) |
| 45 | Die Geburtstagsansicht berücksichtigt nur aktive Kunden. | [review-customers.test.cjs](../tests/review-customers.test.cjs) |
| 46 | Ein heute fälliger Service wird erst am nächsten Kalendertag überfällig, auch bei der Zeitumstellung. | [review-customers.test.cjs](../tests/review-customers.test.cjs) |
| 47 | Ein ausdrücklicher Ausschluss im Kaufwunsch wird beim Fahrzeugvorschlag berücksichtigt. | [review-customers.test.cjs](../tests/review-customers.test.cjs) |

## Gegenprüfung über mehrere Bereiche

Die zwölf Nachbesserungen betreffen teils denselben Fall mehrfach. Bei folgenden Änderungen reicht deshalb ein einzelner erfolgreicher Test noch nicht aus.

- **Arbeit und Steuer** · Leere neue Zeile und gelöschte Beschreibung einer bestehenden Zeile unterscheiden. Danach die Beträge auf allen drei Ansichten vergleichen. Siehe [Auftragseditor](../tests/regression-workshop-browser.py) und [Finanzfälle](../tests/review-finance.test.cjs).
- **Teile** · Bei älteren Teilen darf eine Lieferantenkorrektur weder einen Wareneingang erfinden noch einen Einbauentscheid zurücksetzen. Siehe [Materialplanung](../tests/materialplanung.test.cjs).
- **Service** · Kombinierte und teilweise abgelehnte Arbeiten prüfen. Nach einem bewusst entfernten Vorschlag erst bei einem neuen passenden Service erneut vorschlagen. Siehe [Ablauffälle](../tests/regression-flow.test.cjs).
- **Reifen und Termin** · Auch nach einer belegten Maschine freie Zeiten suchen. Die Hinweise beim Wechsel ohne Einlagerung und bei einer offenen Zeitbuchung kontrollieren. Siehe [Terminlinks](../tests/booking.test.mjs), [freie Zeiten](../tests/regression-flow.test.cjs) und [Wechseldialog](../tests/reifenwechsel-browser.py).

Bei Anpassungen am Gesamtprozess zusätzlich [Kundenfreigabe bis Einbau](../tests/parts-release-browser.py), [Rechnung und Zahlung](../tests/invoices-browser.py) sowie [Arbeit auf zwei Geräten](../tests/workshop-browser.py) einbeziehen. Für die Freigabe gilt die [Testanleitung](betrieb.md). Dieser Katalog ist eine historische Orientierung und kein Laufprotokoll für spätere Stände.
