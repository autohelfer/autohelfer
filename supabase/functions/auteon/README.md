# AUTEON im Auftrag

Der Connector arbeitet nur mit einem gespeicherten, offenen oder geplanten Auftrag bzw. einer Offerte oder einem Auftrag in Arbeit mit eindeutig zugeordnetem Kunden und Fahrzeug. Zugriff haben aktive Admins, im Echtbetrieb nur der berechtigte Inhaber. Es gibt keinen allgemeinen Zugang für ungepaarte Garagen. Ohne Einrichtung bleiben Portal und Dateiimport verfügbar.

## Einrichtung in Supabase

1. Migration `auteon_context` und Edge Function `auteon` mit JWT-Prüfung bereitstellen. Die Funktion verwendet die Benutzersitzung und den öffentlichen Projektschlüssel. Ein Service-Role-Schlüssel ist unnötig.
2. [Testzugang und API-Spezifikation anfragen](https://www.auteon.com/ch/api/). Die [öffentliche Beschreibung](https://dms-api.auteon.io/llms.txt) beschreibt die Abläufe. Die genauen JSON-Formate, HTTP-Fehlercodes und OAuth-Parameter sind vor dem Produktivbetrieb anhand der geschützten Spezifikation und des Testsystems zu bestätigen. Annahmen sind insbesondere client_secret_basic, HTTP 404 bei fehlender DMS-ID, einzelne Suchaufgaben als JSON-Objekt sowie die Antwortfelder und Preisdarstellung in CHF.
3. Eine separate Testkennung im [AUTEON-Testportal](https://portal.test.auteon.io/) verwenden. Die zum CRM-Arbeitsbereich gehörende UUID aus `ah_core.operation_pairs.base` ohne Bindestriche und in Grossbuchstaben einsetzen. In den **Edge Function Secrets** die Namen `AUTEON_TEST_<UUID>_ID` und `AUTEON_TEST_<UUID>_SECRET` hinterlegen. Schlüssel ausschliesslich im Secret Manager eingeben. Niemals in Chat, Git, Auftragsdaten oder Browser-Speicher kopieren.
4. Im Testbetrieb einen fiktiven Auftrag mit einem offenen Artikel verwenden. Unter **Import → Auftrag vergleichen → In AUTEON öffnen** prüfen, ob genau eine Suche mit korrekter Stückzahl erscheint. Erneute Übergabe, alternative Artikel, leere Auswahl, Händler, CHF, Mengen, Fahrzeugwechsel, Bestellstatus und Preisänderung beim Abruf testen. Artikel nur nach Kontrolle von Zuordnung und Netto-VK übernehmen. Bestellungen im Testportal sind deaktiviert. Bestellstatus mit offiziellen Testantworten abgleichen.
5. Erst nach bestandener Abnahme und geklärter Freischaltung die [Produktivkennung](https://portal.auteon.com/profile/integration) separat als `AUTEON_LIVE_<UUID>_ID` und `AUTEON_LIVE_<UUID>_SECRET` eintragen. Hier die UUID aus `ah_core.operation_pairs.live` ohne `live-` und ohne Bindestriche in Grossbuchstaben verwenden. Die zusätzliche Freigabe `AUTEON_LIVE_<UUID>_VERIFIED` auf `yes` setzen. Zum Abschalten diese Freigabe entfernen. Test- und Echtbetrieb werden dabei nicht umgeschaltet.

## Verhalten bei Unterbrechungen

Die Statusabfrage spricht nur mit Supabase. Erst der manuelle Vergleich legt einen pseudonymen Auftrag und die angezeigten Suchaufgaben an. Bei einem unklaren Schreibversuch bleiben die Reservierungen erhalten. Wiederholungen lesen den Stand über die DMS-ID. Vor manuellen Korrekturen den Partnerauftrag prüfen. Bei geänderter Menge oder archiviertem Auftrag werden keine zweiten Suchaufgaben für denselben Artikel angelegt. Es gibt keinen Bestellaufruf. Einkaufspreise bleiben in der Admin-Vorschau, im Material wird der geprüfte Netto-Verkaufspreis gespeichert.

## Lokale Prüfung

`node --test tests/auteon*.test.mjs tests/auteon.test.cjs tests/pilot-load.test.mjs` prüft die Datenbankregeln und die Schnittstelle mit simuliertem Partner. `python3 tests/auteon-direct-browser.py` prüft die Bedienung mit einem lokalen Testserver. Die Tests benötigen keine echten Zugangsdaten.
