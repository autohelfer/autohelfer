# Autohelfer CRM – Übergabe für die Werkstatt

Unter **Heute → Werkstatt jetzt** sieht das Büro, wer gerade an welchem Auftrag arbeitet. Die Werkstatt erfasst die Arbeitszeit gemeinsam über mehrere Geräte. Beim Öffnen von Details muss die laufende Arbeit unverändert bleiben.

## Verbindliche Werkstattregeln

1. Pro Mechaniker darf höchstens eine Stempelung gleichzeitig laufen, auch bei Bedienung auf mehreren Geräten.
2. Wechselt ein Mechaniker die Arbeit, pausiert die Uhr des bisherigen Auftrags automatisch. Die Uhren anderer Mechaniker laufen unverändert weiter.
3. **Details öffnen** verändert weder die Uhr noch den Arbeitsstatus. Das gilt auch beim Blick in einen anderen Auftrag.
4. **Fortsetzen** erhält die bisherige Arbeitszeit und zählt ab dem Fortsetzen weiter.
5. Pausen werden separat erfasst und zählen nicht zur Arbeitszeit. Ein Pausengrund ist optional.
6. Aus einer gestoppten oder fehlenden Uhr lässt sich keine freie Kapazität ableiten. Für einen neuen Termin auch Belegung, Arbeitsplan und Abwesenheiten prüfen.

Siehe [Arbeit und Zeit](docs/werkstatt.md#arbeit-und-zeit) und [Kapazität und Ersatzwagen](docs/werkstatt.md#kapazität-und-ersatzwagen).

## System und Zugriff

- [Repository auf GitHub](https://github.com/autohelfer/autohelfer) · Hauptzweig `main`
- [Autohelfer CRM öffnen](https://autohelfer.github.io/autohelfer/)
- Supabase-Projekt `garage-fuoco` · Projekt-ID `nkbwylhfmiasikczpmbm`. Für den Zugriff die verbundene Supabase-App verwenden. Vor jeder Prüfung Projekt, Garage und Betriebsart abgleichen. Keine Schlüssel oder Kundendaten im Repository ablegen.

## Stand der Übergabe und späterer Abgleich

**Ursprüngliche Übergabe.** Das Dashboard «Werkstatt jetzt» und die gemeinsame Zeiterfassung wurden veröffentlicht. Die beiden Werkstattmigrationen wurden eingespielt. Kunden, Fahrzeuge, Aufträge, Mitarbeitende und Zeiten waren gemeinsam angebunden. Die übrigen CRM- und Finanzmodule waren damals noch nicht vollständig auf geräteübergreifende Nutzung umgestellt.

Laut Übergabe bestanden 29 automatisierte Tests sowie Prüfungen mit getrennten Browsern. Der [Code vom 9. November 2026](https://github.com/autohelfer/autohelfer/commit/7f3651c35bfe6052fa1ad2aeb38f7d781c87e295) enthält 14 Tests zur Zeiterfassung und 15 zum Datenabgleich. Der [Browsertest](tests/workshop-browser.py) verwendet simulierte Benutzer und lokale Testdaten.

**Abgleich vom 29. Dezember 2026 mit [main (`de3f1db`)](https://github.com/autohelfer/autohelfer/commit/de3f1dbc2bf9e1f67d72b2217c85de34619d2163).** Inzwischen haben auch Rechnungen, Zahlungen und der Bankabgleich gemeinsame Speicherwege. Einstellungen und ausstehende Änderungen können weiterhin lokal auf einem Gerät liegen. Vor Änderungen für das betroffene Modul den [Schreibweg](docs/datenmodell.md#fachbereiche-und-schreibwege) prüfen.

Alle 48 [Migrationen dieses Stands](supabase/migrations) waren mit Version und Name im Supabase-Journal eingetragen, darunter `20261109155132_workshop_sync_v1` und `20261109160409_workshop_clock_after_lock`. Das Journal allein belegt weder die Übernahme früherer Browserdaten noch die Funktion auf den Werkstattgeräten.

## Offene Praxisprüfungen

- [ ] **Ursprünglichen Browserbestand abgleichen.** Zuerst das damalige Gerät und Browserprofil bestimmen. Im passenden Betrieb die Anzahl und einige bekannte Zuordnungen von Kunden, Fahrzeugen, Aufträgen, Mitarbeitenden und Zeiten mit dem gemeinsamen Bestand vergleichen. Nur lesend prüfen. Bis zur Klärung keine Browserdaten löschen, keinen leeren Bestand anlegen und keinen Import wiederholen. Siehe [Datenabgleich](docs/datenmodell.md#was-beim-speichern-auf-zwei-geräten-passiert).
- [ ] **Echte Werkstattgeräte prüfen.** Mit erfundenen Aufträgen A und B im getrennten Testbetrieb auf den eingesetzten Geräten arbeiten. A starten, Details von B öffnen, zu B wechseln, pausieren und A fortsetzen. Am Büro-PC nach jedem Schritt Uhr, Status, Arbeitszeit und Pausen vergleichen. Auch nach dem Neuladen darf pro Mechaniker nur eine Uhr laufen. Prüfen, dass ein belegter Termin bei pausierter Uhr belegt bleibt.

## Arbeitsweise

Stabilität zuerst. Änderungen klein und isoliert halten. Die Bedienung auf Smartphone, iPad und Büro-PC prüfen. Auf Deutsch (Schweiz) in der Du-Form schreiben. Für Tests nur synthetische Daten verwenden. Die [Projektregeln](AGENTS.md), der [Projektstand](docs/projektstand.md) und die [Testanleitung](docs/betrieb.md) gelten weiterhin. Diese Übergabe erteilt keine Freigabe für einen Import, eine Migration oder eine Veröffentlichung.
