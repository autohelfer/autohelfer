# CLAUDE.md — Verbindliche Projektregeln

Diese Regeln gelten fuer **jede** Arbeit an diesem Projekt. Sie haben Vorrang vor
allgemeinen Konventionen. Lies sie vor jeder Aenderung.

Die [Projektdokumentation](README.md) führt zu den Handbüchern und zur Technik.
Für Codex gelten zusätzlich die [Arbeitsregeln](AGENTS.md).

Für parallele Arbeit gilt der [gemeinsame Ablauf](docs/parallel/README.md). Vor Beginn Register, Bereiche und aktuellen Stand prüfen. Aufträge in getrennten Arbeitskopien bearbeiten. Vorbereitungen bleiben ohne Veröffentlichungsfreigabe privat. Aktivierte Prüfungen und den gemeinsamen Freigabeweg einhalten.

Bei neuen Aufträgen zuerst `git fetch --prune origin` und `python3 tools/parallel.py list` oder die entsprechenden GitHub-Abfragen durchführen. Für die Umsetzung `work/<kennung>` mit einem eigenen Registereintrag verwenden. Bei freigegebener Veröffentlichung nach der Gesamtprüfung `release/<kennung>` auf dieselbe Version stellen und den erfolgreichen Job `AH-Freigabe` abwarten. Nur den geprüften Stand mit Vergleich der erwarteten Basis vorwärts übernehmen und `AH-Auslieferung` bestätigen. Für bereits laufende ältere Aufträge gelten die vereinbarten Prüfungen und die zuletzt bestätigte Basis weiter.

## 1. Was ist autohelfer.ch

- **autohelfer.ch** ist eine Schweizer Garagen-Software (Werkstatt-/Betriebssoftware).
- Die Hauptanwendung liegt in `index.html` mit HTML, CSS und JavaScript.
  Eigene Kundenseiten, Datenbankmigrationen und die AUTEON-Funktion sind im
  [Funktionsverzeichnis](docs/architektur.md) beschrieben.
- **Produktiv im Einsatz** bei der **Garage Fuoco GmbH, Muttenz**. Es ist keine
  Spielwiese — Fehler treffen echte Kunden und echten Betrieb.
- **Ziel**: spaeter Verkauf als SaaS (Multi-Tenant).

## 2. Oberste Regel: STABILITAET VOR ALLEM

- **Keine Experimente. Keine Umbauten ohne Auftrag.**
- Im Zweifel: nichts aendern und nachfragen.
- Jede Aenderung muss den bestehenden, produktiven Zustand respektieren.

## 3. Nur isolierte, gezielte Edits

- **Keine globalen CSS-Aenderungen.** Bestehende Klassen werden **nicht** angefasst.
- **Neue CSS-Klassen nur mit seitenspezifischem Prefix**, gescopt auf die Seite.
  Beispiel: `#page-debitoren .deb-...`, `#page-rechnungen .rech-...`.
- Aenderungen bleiben lokal auf die betroffene Seite/Funktion begrenzt.
  Keine Nebenwirkungen auf andere Seiten.

## 4. Vorgehen bei jeder Aenderung

1. **Vor jedem Styling-Fix zuerst die HTML-Struktur pruefen** (welche Elemente,
   welche Klassen/IDs, welcher Container) — nicht blind CSS schreiben.
2. **Vor der Aenderung kurz zeigen, was genau geaendert wird** (welche Zeilen,
   welcher Effekt), bevor der Edit ausgefuehrt wird.
3. Aenderung durchfuehren — moeglichst klein und isoliert.
4. **Nach JEDER Aenderung: JavaScript mit `node --check` validieren.**
   - Bei Fehler: **Aenderung sofort zuruecknehmen** (revert), Ursache pruefen.
   - Nie einen fehlerhaften Zustand stehen lassen.

> `python3 tools/check.py syntax` extrahiert die eingebetteten Skriptblöcke
> und übergibt sie einzeln an `node --check`. Dafür sind Node.js und Python 3
> erforderlich (siehe Abschnitt 9).

## 5. Design & UI

- **Mobile-First.** Professionelle **SaaS-Optik**, sauber und ruhig.
- **Icons: Stroke-Breite 1.75.**
- **Einziger Akzentfarbe: Orange `#e8a020`.** Keine weiteren Akzentfarben einfuehren.

## 6. Backend & Datenmodelle

- **Backend: Supabase.** Login ist bereits umgesetzt.
- **Datenmodelle API-ready halten** fuer die spaetere Multi-Tenant-SaaS:
  saubere, stabile Feldnamen; mandantenfaehig denkbar (z.B. Tenant-/Org-Bezug);
  keine Modelle bauen, die einem spaeteren Multi-Tenant-Umbau im Weg stehen.

## 7. Schweizer Fachkontext

- **QR-Rechnung nach SIX-Standard v2.3.**
- **QRR-Referenz: 27-stellig, Pruefziffer nach Modulo-10 (rekursiv).**
- **Dreistufiges Mahnwesen** (1., 2., 3. Mahnung).
- **Sprache: Deutsch (Schweiz).** **Kein `ß`** — immer `ss`.

## 8. Seitenstruktur der Hauptanwendung

Die Ansichten verwenden die Klasse `page` und IDs wie `page-auftraege`.
Die Ansichten sind dashboard, verkauf, kunden, kunden-detail, fahrzeug-detail, fahrzeuge,
reifenlager, auftraege, rechnungen, debitoren, mechaniker, mitarbeiter, lieferanten,
team, vorlagen, ersatzwagen, einstellungen.

## 9. Lokale Umgebung

Für die HTML-Seiten gibt es keinen Build-Schritt. Prüfe die Werkzeuge der
aktuellen Arbeitsumgebung. Die [Testanleitung](docs/betrieb.md) enthält die
Einrichtung für Windows, Linux und macOS, die lokalen Tests mit PGlite und
die separaten Browserprüfungen. Die normale CRM-Seite kann auch bei lokalem
Start externe Dienste erreichen.
