"""Lokale Projektprüfungen für Autohelfer. Ausführung im Repository mit Python 3."""
import argparse
from html.parser import HTMLParser
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def run(*args, **kwargs):
    subprocess.run(args, cwd=ROOT, check=True, **kwargs)


class Scripts(HTMLParser):
    """Nur eingebettetes JavaScript prüfen, ohne externe Skripte zu laden."""

    def __init__(self):
        super().__init__()
        self.active = None
        self.blocks = []

    def handle_starttag(self, tag, attrs):
        if tag != "script":
            return
        attr = dict(attrs)
        kind = (attr.get("type") or "").lower().split(";")[0].strip()
        if "src" not in attr and kind in ("", "module", "text/javascript", "application/javascript"):
            self.active = (self.getpos()[0], "module" if kind == "module" else "commonjs")

    def handle_data(self, data):
        if self.active and data.strip():
            self.blocks.append((*self.active, data))

    def handle_endtag(self, tag):
        if tag == "script":
            self.active = None


def syntax():
    total = 0
    for path in sorted(ROOT.glob("*.html")):
        parser = Scripts()
        parser.feed(path.read_text(encoding="utf-8"))
        parser.close()
        if parser.active or (path.name == "index.html" and not parser.blocks):
            raise SystemExit(f"Skriptblöcke in {path.name} kontrollieren")
        for line, kind, source in parser.blocks:
            print(f"{path.name} ab Zeile {line}", flush=True)
            run("node", "--input-type=" + kind, "--check", "-", input=source.encode("utf-8"))
            total += 1
    if not total or not (ROOT / "index.html").is_file():
        raise SystemExit("Keine CRM-Skripte gefunden")
    helpers = sorted((ROOT / "supabase/functions").rglob("*.mjs")) + sorted((ROOT / "lib").glob("*.js"))
    for helper in helpers:
        run("node", "--check", str(helper))
    print(f"Syntax OK · {total} HTML-Skriptblöcke und {len(helpers)} lokale JS-/MJS-Dateien", flush=True)


def sql():
    run("node", "--input-type=module", "-", input=b"""
import { readFile } from 'node:fs/promises';
import { workshopDatabase } from './tests/support/workshop-db.mjs';
const fixture = await workshopDatabase();
try {
  const query = await readFile('tests/mitarbeiter-termin.sql', 'utf8');
  const {rows: [result]} = await fixture.db.query(query);
  console.log('Mitarbeiter und Termine', result);
  if (!(Number(result.checked) > 0 && Number(result.checked) === Number(result.passed))) {
    process.exitCode = 1;
  }
} finally {
  await fixture.close();
}
""")


def browser(*selected):
    if os.environ.get("PYTHONOPTIMIZE"):
        raise SystemExit("PYTHONOPTIMIZE deaktivieren, damit assert aktiv bleibt")
    tests = ROOT / "tests"
    files = [tests / name for name in selected] if selected else sorted(tests.glob("*-browser.py"))
    if not files:
        raise SystemExit("Keine Browserprogramme gefunden")
    for i, path in enumerate(files, 1):
        print(f"[{i}/{len(files)}] {path.name}", flush=True)
        env = os.environ.copy()
        env.setdefault("PYTHONUTF8", "1")
        env.setdefault("TEST_ARTIFACT_DIR", str(ROOT / "test-results" / path.stem))
        Path(env["TEST_ARTIFACT_DIR"]).mkdir(parents=True, exist_ok=True)
        run(sys.executable, str(path), env=env)
    print("1 Browserprogramm bestanden" if len(files) == 1 else
          f"{len(files)} Browserprogramme bestanden", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("suite", choices=["syntax", "sql", "smoke", "browser", "quick", "full"],
                        help="smoke = Syntax, SQL und Reifenplanung im Browser. "
                             "quick = Syntax, npm test und SQL. full ergänzt alle Browserprogramme.")
    suite = parser.parse_args().suite
    if suite in ("syntax", "smoke", "quick", "full"):
        syntax()
    if suite in ("quick", "full"):
        npm = shutil.which("npm")
        if not npm:
            raise SystemExit("npm fehlt")
        run(npm, "test")
    if suite in ("sql", "smoke", "quick", "full"):
        sql()
    if suite == "smoke":
        browser("reifenplanung-browser.py")
    if suite in ("browser", "full"):
        browser()


if __name__ == "__main__":
    try:
        main()
    except (OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Prüfung abgebrochen · {error}")
