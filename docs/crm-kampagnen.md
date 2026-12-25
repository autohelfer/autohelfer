# Kundenkampagnen und gespeicherte Zielgruppen

**Etappe 6 · lokal umgesetzt und automatisiert abgenommen · noch nicht veröffentlicht.** Der [Arbeitsstand](crm-alltag-arbeitsstand.md) hält die tatsächlich abgeschlossenen Prüfungen fest. Eine gespeicherte Zielgruppe erteilt keine Kontakt- oder Versandfreigabe.

## Zielgruppe im Verkauf prüfen

Im bestehenden **Verkauf** zuerst eine gespeicherte Zielgruppe wählen. Personen, passende Fahrzeuge, erlaubte und ausgeschlossene Kontakte erscheinen getrennt. Die Auswahl ist zunächst leer. **Treffer neu berechnen** verwendet die aktuellen Daten; gespeicherte Trefferlisten werden nicht wiederverwendet.

**Filter hinzufügen** zeigt nur die bewusst gewählten Bedingungen. Name, Zweck, Sortierung und vorhandene Bedingungen liegen bei gespeicherten Gruppen hinter Details. Neue Gruppen und Beispiele öffnen einen bearbeitbaren Entwurf. Kundenprofile, Import, Kaufwünsche und die bisherige Einzelkundenauswahl bleiben unter **Mehr · Kundenprofile, Import und bisherige Auswahl** erreichbar. Bestehende individuelle Anordnungen bleiben erhalten.

- **Alle Bedingungen:** Jede gewählte Bedingung muss passen.
- **Mindestens eine Bedingung:** Mindestens eine zusätzliche ODER-Bedingung muss passen, sofern solche Bedingungen gewählt sind.
- **Ausschliessen:** Passende Ausschlüsse entfernen den Treffer. Fehlende Angaben werden dabei nicht als «Nein» oder als sichere Nichtübereinstimmung behandelt. **Ist unbekannt** sucht fehlende Werte ausdrücklich.

Fahrzeugbedingungen müssen am **selben Fahrzeug** zutreffen; Marke am einen und Kilometerstand am anderen Wagen ergeben keinen Treffer. Mehrere passende Fahrzeuge werden bei einer Person gebündelt. Unklare Zuordnungen, Kontaktberechtigungen und fehlende Angaben bleiben mit Begründung zurückgehalten.

| Bedingungen | Beispiele |
| --- | --- |
| Kunde und Aktivität | Ort/PLZ, Sprache, Kanal, letzter bestätigter Kontakt, letzter Besuch, künftige Werkstatttermine; für berechtigte Admins auch Umsatz und Besuche |
| Fahrzeug und Verkauf | Marke, Modell, Alter, Kilometerstand, Kauf-/Verkaufsdatum, Verkauf durch uns, Garantieablauf, offene Gratisleistungen |
| Werkstatt und Reifen | Geprüfte Service-/MFK-Fälligkeit, gebuchte Arbeiten am Fahrzeug, eingelagerter Satz, Saison, Zustand und dokumentierter Ersatzbedarf |
| Passender Anlass | Letzter bestätigter Kontakt zum Anlass beziehungsweise bereits erfolgter Kontakt; beim Garantieablauf bezogen auf die aktuelle Verkaufsperiode |

Sortierung und Regeln werden gemeinsam gespeichert. Fehlende historische Werte werden nicht still ergänzt. Bei einer Änderung durch einen zweiten Admin bleiben eigene Angaben im Entwurf; beide Fassungen vergleichen und vor erneutem Speichern die neue Grundlage bewusst bestätigen.

## Drei lokale Regelbeispiele

**Regelbeispiele für lokale Beispieldaten** übernimmt ausschliesslich einen ungespeicherten Entwurf:

1. Eingelagerte Winterräder, Wechsel offen, kein passender gebuchter Radwechsel.
2. Von uns verkauft, Garantieablauf innerhalb von 60 Tagen, noch kein passender bestätigter Kontakt.
3. Seit mindestens zwölf Monaten kein Besuch und kein künftiger Werkstatttermin.

Die Kanal- und Zweckberechtigung wird zusätzlich für jede konkrete Person geprüft. Die Beispiele legen keine Produktionsgruppen an und lösen keine Ansprache aus.

## Nachricht und konkrete Auswahl vorbereiten

**Marketing** und **Betriebliche Termineinladung** sind getrennte Zwecke. Marketing bietet allgemeine Kampagne, Garantieablauf und Wiederkontakt nach Pause. Termineinladungen verwenden Service, MFK oder Saisonwechsel und die zentrale Kalenderprüfung. Ein passender aktiver Termin unterdrückt die Einladung am betroffenen Fahrzeug; daraus entsteht keine automatische Terminerinnerung.

WhatsApp oder E-Mail bewusst wählen, Treffer neu prüfen und konkrete Personen auswählen. Unter **Persönliche Nachricht prüfen** stehen Text, Empfänger und Kundensprache. Deutsch, Französisch und Italienisch werden unterstützt. Fehlende Sprache wird im bestehenden Kundenprofil geklärt. Eigene Texte bleiben bei einer Änderung der Grundlage erhalten, müssen aber erneut geprüft werden.

Erlaubte Vorlagenfelder sind **{Anrede}, {Vorname}, {Name}, {Fahrzeuge}, {Fahrzeug}, {Kontrollschild} und {Garage}**. Die Anrede enthält bereits den Namen. Private Fahrzeugnotizen und Einkaufspreise werden nicht als Textfelder bereitgestellt. Fehlende Anrede, Adresse, Kundensprache, E-Mail-Betreff und unaufgelöste Platzhalter halten die Vorbereitung an. Bei Gruppen ohne zugeordnetes Fahrzeug einen passenden Text ohne leeres Fahrzeugfeld verwenden.

**Vorschläge zur Kontaktprüfung** vergleicht die ausgewählten Personen unmittelbar zuvor erneut mit dem Server. Zwischenzeitliche Abmeldung, Terminbuchung oder geänderte Zuordnung verlangt eine neue Auswahl. Bis zu 35 konkrete Personen lassen sich in einem Schritt als ungeprüfte Vorschläge vorbereiten. Regeländerungen, Speichern, Trefferberechnung und Vorschauerstellung erteilen keine Freigabe.

Die bestehende [Kontaktprüfung](crm-kontaktpruefung.md) öffnet genau die gespeicherten Vorschläge und wählt nichts voraus. Dort Empfänger, Fahrzeugbezug, Kanal und Inhalt ausdrücklich prüfen und freigeben. Erst der erneut geprüfte Übergabeanspruch öffnet einen manuellen App-Entwurf. Den tatsächlichen Versand danach separat bestätigen. Ein Fenster oder Klick allein zählt nicht als Kontakt. Ist bereits ein geschützter Kontaktentwurf offen, bleiben die neuen Vorschläge gespeichert; die Oberfläche meldet, dass die Kontaktprüfung noch nicht geöffnet wurde.

Nach der Vorbereitung bleiben persönliche Texte zu den gespeicherten Vorschlägen deckungsgleich und werden dort weiter geprüft. Geburtstagsnachrichten und Nachrichten aus dem Verkaufsradar führen ebenfalls in die zentrale Kontaktprüfung.

## Daten, Tests und Grenzen

Die lokale Migration heisst `20261225221825_crm_campaigns.sql`. `ah_campaign_manage` verwaltet Gruppen mit eigener Revision, wertet sie serverseitig aus und erzeugt ungeprüfte Kontaktvorschläge. Die zentrale Kontaktprüfung hält Auswahl, Freigabe, einmalige Übergabe und Kontaktbestätigung getrennt fest. Garage, Benutzer, Rolle sowie Test- und Echtbetrieb werden serverseitig geprüft. Private Filterfakten bleiben von den erlaubten Textfeldern getrennt.

Der Oberflächenentwurf bleibt nur innerhalb derselben Sitzung und desselben Zugriffsbereichs erhalten. Garagen-, Benutzer-, Rollen- oder Betriebsartwechsel entfernen alte Ansichten; verspätete Antworten öffnen keine fremde Aufgabe. Es gibt keinen neuen Versanddienst und keine automatische Kampagne.

Für die lokale Abnahme die Fach-/Datenbankfälle in `tests/campaigns.test.mjs`, die gezielten Oberflächenfälle in `tests/campaign-ui.test.cjs` und `tests/marketing-review.test.cjs` sowie den Browser `tests/campaign-browser.py` verwenden. Die bestehenden Verkaufs-, Wiederkontakt- und Autohelfer-Browser prüfen die Wege unter «Mehr» weiter. Die automatisierte Gesamtabnahme ist bestanden; Gerätesimulation belegt weder echte Geräte noch Mitarbeiterversuche oder tatsächlichen Versand. Die Migration wurde in dieser Bearbeitung nicht produktiv eingespielt.
