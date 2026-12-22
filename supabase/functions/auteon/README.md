# AUTEON im Auftrag

Der Direktabgleich ist für aktive Admins in einem eingerichteten Betriebspaar verfügbar. Im Echtbetrieb ist er auf den Inhaber beschränkt. Voraussetzung ist ein gespeicherter Auftrag mit eindeutigem Kunden und Fahrzeug im Status Offerte, geplant, offen oder in Arbeit. Portal und Dateiimport bleiben unabhängig davon nutzbar.

## Ablauf

1. **AUTEON · Teile suchen** prüft den Zugang und zeigt die offenen Artikelnummern. **Auftrag anlegen oder öffnen** bestätigt die Übergabe und öffnet den zugehörigen Auftrag. Auch ohne Artikelnummern wird ein Auftrag angelegt. Den Warenkorb befüllt die Werkstatt erst durch Auswahl der Angebote. Bei blockierten Pop-ups bleibt der direkte Link verfügbar.
2. Artikel und Lieferant in AUTEON auswählen. Bestellungen ausschliesslich im Portal auslösen. Autohelfer hat keinen Bestellaufruf.
3. Zurück im selben Auftrag **Warenkorb übernehmen** wählen. Die Vorschau lädt den diesem Auftrag zugeordneten Warenkorb und die Bestellstatus. **Alle auswählen** erfasst nur freigegebene Zeilen. Bereits im CRM bestellte Teile, offene Bestellbestätigungen und widersprüchliche Zuordnungen bleiben gesperrt.
4. Lieferanten, Mengen und Netto-VK in CHF prüfen, Auswahl bestätigen und **Material übernehmen** wählen. Ein erneuter Abruf prüft auf Änderungen. Einkaufspreise bleiben in der Admin-Vorschau. Bei CHF wird der Verkaufspreis einer bestehenden identischen Position vorgeschlagen. Ersatzartikel erfordern einen eigenen VK.

## Fahrzeug und manueller Zugriff

- **partslink24** kopiert eine eindeutige VIN und öffnet den Katalog. Die VIN im Katalog einfügen. Automatische Übernahme erfordert eine freigeschaltete Schnittstelle wie OrderBridge.
- Die AUTEON-Vorschau zeigt die Auftragsnummer und, falls vorhanden, die eindeutige VIN. Erst die Bestätigung gibt die Übergabe frei. Der Server liest die VIN aus dem gespeicherten Fahrzeug und sendet sie bei der Neuanlage als `vehicle_vin`. Im Link steht ausschliesslich die AUTEON-Auftrags-ID.
- Beispiel für die Auftragsbezeichnung ist **A-261614 · Klee · Ford Kuga**. Die Vorschau verwendet bei Privatkunden den Nachnamen, bei Firmen den Firmennamen sowie Marke und Modell des zugehörigen Fahrzeugs. Bei Bedarf **Mit Kundenname** abwählen. Der Server erhält nur die Auswahl und bezieht die Angaben aus dem gespeicherten Auftrag. Die interne Grenze von 80 Zeichen hält lange Texte kompakt. Die Nummer bleibt vollständig. Fehlende oder ungeeignete Angaben entfallen. Ältere Fenster übergeben weiterhin nur die Nummer.
- Bei der Neuanlage wird die bestätigte Bezeichnung als `reference_name` übergeben. Laut [AUTEON](https://www.auteon.com/ch/faq/) können Händler sie auf Etiketten, Lieferscheinen und Rechnungen drucken. Immer die Vorschau prüfen. Die interne Zuordnung erfolgt unabhängig davon über die DMS-Kennung.
- Bestehende Aufträge werden wieder geöffnet. Bei abweichender Bezeichnung **Bezeichnung kopieren** auswählen und bei einem offenen Auftrag in AUTEON über den Stift einfügen. Es wird kein Ersatzauftrag angelegt.
- Ohne hinterlegte VIN ist ein Auftrag ohne Fahrzeugidentifikation möglich. Bei ungültiger oder mehrfach vorhandener VIN, geänderten Daten oder abweichender VIN im Partnerauftrag stoppt der Abgleich. Bestehende Aufträge werden weder überschrieben noch dupliziert. Das Übergeben der VIN garantiert keine automatische Fahrzeugerkennung im AUTEON-Portal.
- Der Warenkorb wird dem Auftrag anhand der IDs zugeordnet. Widersprüchliche Lieferanten, Artikel oder Mengen sowie fehlende Einkaufspreise sperren den Import. Es findet keine Währungsumrechnung statt.
- Fehlt die Verbindung, zeigt das CRM den Grund und dem Inhaber die Einrichtung für die gewählte Betriebsart. **Portal öffnen** führt separat ins echte Portal. Bei einer eindeutigen offenen Artikelnummer kopiert das CRM diese, sonst die geprüfte VIN, wenn vorhanden. Ein manuell angelegter Auftrag bleibt separat und kann per CSV übernommen werden. Keine Testdaten ins echte Portal einfügen.

## Preise in der Testwerkstatt

- Nur im Testbetrieb fordert die neue Vorschau beim Abruf mit `originalCurrency: true` Beträge in Originalwährung an. Der Server prüft die Betriebsart unabhängig vom Client. Im Echtbetrieb und für ältere Clients bleibt die Übernahme auf CHF beschränkt.
- Pro Position zeigt die Admin-Vorschau den EK und die verfügbare UVP in EUR oder CHF. Fehlende, widersprüchliche und unbekannte Währungen stoppen den Abruf. Bei EUR bleibt der Netto-VK leer, bis ein CHF-Preis eingegeben wird. Ein bereits gespeicherter CHF-Preis dient als Hinweis.
- Bei einer bereits zugeordneten offenen Materialzeile lässt sich in der Regel nur der CHF-Preis mit Zwischensumme aktualisieren, wenn Artikel, Menge, Lieferant, Status und Logistikreferenz eindeutig stimmen. Bei Mehrdeutigkeit bleibt die Zeile gesperrt. Vor dem Speichern werden der Warenkorb erneut abgerufen und die Zuordnung geprüft.
- Einzige Ausnahme für den Inhaber unter **Garagenkonto · echt** im CRM-Testbetrieb ist **Offene Demo-Position ersetzen**. Bei eindeutiger Suchnummer, gleicher Menge und einer offenen, unveränderten Zuordnung zu «auteon demo 01» oder «auteon demo 02» lässt sich die Zeile einzeln auswählen. Ein neuer Netto-VK in CHF ist erforderlich. Autohelfer speichert den Artikel mit dem neuen Lieferanten, entfernt nur die betreffende Demo-Zuordnung und merkt sich die ursprüngliche Teilenummer für die Dublettenprüfung.
- Ein CSV-Export kann Preisangaben ohne Währung enthalten. In der Testwerkstatt werden solche Beträge nicht als CHF vorgeschlagen. Für EUR den direkten Warenkorb verwenden.

## Einrichtung

- Die Migrationen `auteon_context`, `auteon_connection`, `auteon_vehicle`, `auteon_reference` und `auteon_owner_portal` sowie die Edge Function `auteon` mit JWT-Prüfung bereitstellen. Auftragsdaten werden unter der Benutzersitzung geprüft. Der serverinterne Service-Schlüssel ist ausschliesslich für den eingeschränkten Verbindungs-RPC vorgesehen. Die Rollen anon und authenticated dürfen weder diesen RPC ausführen noch die Verbindungstabelle lesen.
- [AUTEON-Testzugang und Spezifikation](https://www.auteon.com/ch/api/) anfragen. Die [DMS-Spezifikation](https://dms-api.auteon.io/api-docs) ergänzt den [Integrationsleitfaden](https://dms-api.auteon.io/llms.txt). Vor der Betriebsfreigabe insbesondere OAuth client_secret_basic, das Format der Suchaufgaben, die Antwortfelder, Mengen und die Preisangaben in CHF am Testsystem verifizieren.
- Als Inhaber in **Einstellungen → AUTEON** einrichten. **Testzugang** verwendet nur das [Testportal](https://portal.test.auteon.io/), **Garagenkonto verbinden** nur das [Produktivportal](https://portal.auteon.com/profile/integration). Unter «Deine eigene Software anbinden» ausschliesslich eigene, neue Schnittstellendaten verwenden. Bestehende Schlüssel nicht erneuern. Keine Passwörter oder Schlüssel in Chat, Git, Aufträge oder den Browser-Speicher kopieren.
- Der Server prüft bei der Einrichtung OAuth und die Antwort auf eine Lesefrage mit zufälliger Kennung. Er fragt weder Kunden noch tatsächliche Bestellungen ab. Erst nach Erfolg werden beide Werte zusammen verschlüsselt in Supabase Vault hinterlegt. Die Einstellungen zeigen nur den Status. Ein vorhandener Zugang wird nie überschrieben.
- Das Hinterlegen eines Echtzugangs ist im Testbetrieb möglich. Es schaltet den Echtbetrieb nicht ein. Für reguläre CRM-Echtaufträge bleibt der Zugang gesperrt, bis die Datenbankverwaltung nach erfolgreicher Abnahme und geklärter Freischaltung den richtigen Eintrag mit passender Garage, Inhaber und Modus live in `ah_core.auteon_connections` freigibt (`enabled`). Beim Abschalten denselben Eintrag deaktivieren. Bei Schlüsselwechsel alte Zugangsdaten beim Anbieter widerrufen und die Zuordnung kontrolliert erneuern.
- Bereits eingerichtete Edge Secrets `AUTEON_TEST_<UUID>_ID` und `_SECRET` bzw. `AUTEON_LIVE_<UUID>_ID` und `_SECRET` behalten Vorrang. UUID des jeweiligen Zielbereichs ohne Bindestriche und ohne live-Präfix in Grossbuchstaben verwenden. Bei dieser Konfiguration wird der Echtzugang zusätzlich durch `_VERIFIED=yes` geschützt.

## Echtes AUTEON im CRM-Testbetrieb

- Nur bei ausdrücklich freigegebenen Betriebspaaren kann der registrierte Inhaber **Garagenkonto · echt** aus der CRM-Testgarage wählen. Die Berechtigung `ah_core.operation_pairs.auteon_owner_portal` ist standardmässig aus. Die Datenbankverwaltung setzt sie nur für das geprüfte Betriebspaar nach Freigabe und kann sie dort unabhängig von `auteon_connections.enabled` wieder entziehen. Das CRM bleibt im Testbetrieb.
- Der Inhaber hinterlegt einmalig die echten DMS-Zugangsdaten unter **Garagenkonto verbinden**. Erst nach erfolgreicher OAuth- und Leseprüfung wird der Zugang verfügbar. Im echten Portal sind Bestellungen verbindlich. Autohelfer löst keine Bestellung aus. Vor jeder Neuanlage die angezeigten Angaben prüfen und nur für den echten Auftrag bestimmte Daten übergeben.
- Bei Freigabe ist für den Inhaber das echte Portal vorausgewählt. Die Auswahl **Testwerkstatt · Demo** bleibt für diesen Auftrag in der aktuellen Sitzung erhalten. Ein Wechsel verwirft die bisherige Vorschau. Bei Fehlern gibt es keinen automatischen Wechsel des Ziels.
- Die serverseitigen Vorgänge `owner_state` und `owner_read` erfordern den aktiven Inhaber und das freigegebene Paar. Echte Anfragen erfordern das ausdrückliche Portal und eine dazu passende Vorschau. Die Auftragskennungen für die drei Kombinationen aus Portal und CRM-Bereich sind getrennt. Frühere Browserfenster mit Testanfragen bleiben auf dem Testserver. Bereits gespeichertes Material im CRM bleibt beim Umschalten bestehen.

## Bei Unterbrechungen

Die Statusabfrage spricht nur mit Supabase. Ein unklarer Schreibversuch wird nicht blind wiederholt. Die Kennung bleibt reserviert und weitere Versuche lesen den Partnerauftrag über die DMS-ID. Bei geänderter Menge, fehlender Rückbestätigung oder archiviertem Auftrag den Stand im Portal prüfen. Es erfolgt keine automatische zweite Bestellung.

## Lokale Prüfung

`node --test tests/auteon*.test.mjs tests/auteon.test.cjs tests/pilot-load.test.mjs` prüft Datenbankregeln und Schnittstelle mit simulierten Partnerantworten. `python3 tests/auteon-direct-browser.py` und `python3 tests/auteon-setup-browser.py` prüfen den Ablauf und die Einrichtung über lokale Testserver. Die Tests benötigen keine echten Zugangsdaten.
