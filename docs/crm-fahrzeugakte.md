# Eigene Fahrzeuge, interne Belege und zugesagte Leistungen

**Lokal umgesetzte und geprüfte Etappe 5 · noch nicht veröffentlicht.** Fahrzeugakte, Datenbank und Belegwege sind im Entwicklungszweig integriert. Testumfang und verbleibende Geräte-/Praxisprüfungen stehen im [Arbeitsstand](crm-alltag-arbeitsstand.md).

## Fahrzeug und Besitzperiode prüfen

Öffne das Fahrzeug in der bestehenden Fahrzeugakte. Der dezente Hinweis zeigt für berechtigte Admins Eigenbestand beziehungsweise «Von uns verkauft», Verkaufsdatum, Garantie und offene Gratisservices, soweit bestätigt. **Interne Fahrzeugakte** öffnet die geschützten Details. Einkaufspreise, Kalkulation und private Notizen stehen nicht im Hinweis.

1. **Ankauf erfassen:** Datum und effektiven Einkaufspreis in CHF eintragen. Ein leerer Preis bleibt unbekannt. Ein späterer erneuter Ankauf eröffnet eine weitere Besitzperiode; ein abgeschlossener Verkauf wird nicht überschrieben.
2. Den bestehenden internen Werkstattauftrag für die Aufbereitung verwenden und das **eigene Fahrzeug** zuordnen. Der interne Auftrag hat keinen Rechnungskunden. Zeit, tatsächlich benötigtes Material und Fremdleistungen am richtigen Auftrag erfassen.
3. **Verkauf erfassen:** Datum, Käufer und effektiven Verkaufspreis prüfen. Für die Garantie ausdrücklich «Keine», «Quality1», «Andere» oder «Noch ungeklärt» wählen; Laufzeit, Referenz und interne Notiz bei Bedarf ergänzen. Eine Anbindung an den Garantieanbieter besteht nicht.
4. Berichtigungen bleiben bei derselben Periode. Für einen abgeschlossenen Verkauf ist ein Korrekturgrund erforderlich. Die Akte folgt der stabilen Fahrzeug-ID auch nach Kontrollschild- oder Halterwechsel. Unklare Dubletten zuerst manuell klären.

Fehlende ältere Verkaufsangaben bedeuten **Unbekannt**, nicht «Nein». Vorhandene Occasionabschlüsse werden nicht automatisch mit einer Fahrzeugakte verbunden. Für ihre Übernahme müssen der konkrete aktuelle Bestandsdatensatz, dessen Stand und der Käufer ausdrücklich geprüft sein. Der Zuordnungsweg `attach_stock` übernimmt nur den bestätigten aktuellen Quellstand und erhält den heutigen Halter bei einem historischen Abschluss.

## Aufbereitung als interne Rechnung festhalten

Im zugeordneten internen Auftrag **Interne Rechnung** öffnen. Die Maske verwendet die vorhandene Nachkalkulation (`ah_cost_sheet`). Besitzperiode, internen Arbeitskostenansatz, tatsächliche Stunden, Materialeinkauf netto und Fremdkosten prüfen. Ein leeres Stundenfeld verwendet die gestempelte Zeit, soweit sie bestätigt ist. Laufende Zeit und fehlende Kosten bleiben ungeklärt. **0 nur eintragen, wenn tatsächlich keine Kosten entstanden sind.**

Auch mit ungeklärten Angaben lässt sich ein ausdrücklich unvollständiger Belegentwurf speichern. Bei vollständiger Grundlage wird derselbe Vorgang als abgeschlossener interner Beleg geführt. Er hat einen eigenen **INT-Belegnummernkreis**, Fahrzeugbezug und die verwendete Kostenbasis. Bereits erfasste Aufbereitungskosten erscheinen einmal in der Fahrzeugkalkulation; beim erneuten Öffnen den vorhandenen Beleg verwenden. Abgeschlossene Belege lassen sich wieder öffnen und über die bewusst geöffnete Druckansicht ausdrucken.

Interne Belege bleiben von Kundenrechnungen, Zahlungsreferenzen, offenen Forderungen, Mahnungen, Kundenumsatz und Versand getrennt. Einkauf plus interne Kosten wird nur mit bekannter Grundlage als Summe gezeigt; ungeklärte Werte bleiben erkennbar.

## Gratisservice oder Kulanz zusagen

Unter **Leistung zusagen** den berechtigten Halter, Art, internen Umfang, Menge und allfällige Gültigkeit prüfen. Der interne Text und der freizugebende Werkstatthinweis sind getrennte Felder. Die Werkstatt sieht nur einen bewusst freigegebenen Leistungshinweis zum eigenen aktuellen Auftrag. Geschützte Notizen erhalten Datum und Bearbeiter.

**Diktieren** kann «Für dieses Fahrzeug ist der nächste Service gratis» in denselben bearbeitbaren Zusageentwurf übernehmen. Erst die ausdrückliche Prüfung und **Angaben speichern** legt die Zusage an. Eine alte Zusage wird weder auf einen neuen Käufer übertragen noch durch einen späteren Wechsel zurück zum früheren Halter wiederbelebt. Restmenge, Einlösungen und Korrekturen bleiben im internen Verlauf sichtbar.

## Eine zugesagte Leistung einlösen

Vor dem Verrechnen zeigt der Rechnungsentwurf einen Hinweis auf verfügbare Leistungen. Unter **Gratisleistung prüfen** die konkrete Zusage auswählen und den Anspruch dieses Halters sowie die tatsächlich erbrachte Arbeit bestätigen.

- **Der ganze Auftrag ist gedeckt:** Unter «Gesamter Auftrag ist gratis» die vollständige Deckung nochmals bestätigen und einen privaten Gratis-Leistungsnachweis speichern. Es entsteht keine künstliche Null-Kundenrechnung und keine Zahlungsreferenz. Unbekannte Preise werden dafür nicht erfunden.
- **Nur bestimmte Positionen sind gedeckt:** Die vollständig gedeckten Positionen bewusst auswählen. Nur diese erhalten im bestehenden Rechnungsentwurf 100 % Rabatt. Preise und Mengen müssen geklärt sein. Die Zusage wird erst mit dem Ausstellen der Rechnung atomar eingelöst; das Vorbereiten allein verbraucht keine Restmenge.
- **Entwurf korrigieren:** «Gratiszuordnung zurücknehmen» stellt die zuvor gültigen Rabatte der zugeordneten Positionen wieder her. Eine Änderung an Auftrag, Zusage oder Positionen verlangt eine neue Prüfung. Eine bereits erfolgte Einlösung wird nachvollziehbar korrigiert; bei einer aktiven gemischten Rechnung zuerst deren Storno prüfen.

## Zugriffe und Konflikte

Nur berechtigte Admins öffnen die volle Akte und private Belege. Die Werkstatt erhält bei Bedarf den begrenzten Leistungshinweis für den eigenen Auftrag. Private Beträge und Notizen gehören nicht in Kundenbelege, öffentliche Links, Kampagnentexte oder allgemeine Assistentenantworten.

Die Fahrzeugakte hält eigene Eingabeentwürfe nur in der laufenden Sitzung. Beim Schliessen lassen sie sich bewusst merken oder verwerfen. Ein gemeldeter Versionskonflikt erhält die eigenen Angaben; zuerst den gemeinsamen Stand laden, beide Fassungen vergleichen und die erneute Prüfung bestätigen. Bei unklarer Speicherantwort zuerst den gemeinsamen Verlauf prüfen. Garagen-, Rollen-, Benutzer- und Betriebsartwechsel sperren alte Antworten und entfernen private Ansichten. Ein erneutes Anmelden stellt keine privaten Sitzungsentwürfe wieder her.

Die lokale Migration heisst `20261225130000_crm_vehicle_history.sql`; der private Bereich `ah_vehicles` führt Revisionen, Besitzperioden, Zusagen, Notizen, Dokumente, Einlösungen und Ereignisse. Sie ist noch nicht produktiv eingespielt. Technische Grundlagen: [Datenmodell](datenmodell.md), [Werkstattablauf](werkstatt.md) und [Teile und Finanzen](teile-und-finanzen.md). Die lokalen Prüfungen ersetzen keinen echten Geräteschritt oder Mitarbeiterversuch und erteilen keine Freigabe zur Veröffentlichung.
