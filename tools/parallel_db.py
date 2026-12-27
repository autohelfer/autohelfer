"""Migrationsmetadaten lokal vergleichen. Kein Datenbankzugriff, keine SQL-Ausführung."""
import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import sys

DIRECTORY = "supabase/migrations"
FILENAME = re.compile(r"([0-9]{14})_([a-z][a-z0-9]*(?:_[a-z0-9]+)*)\.sql")
COMMIT = re.compile(r"[0-9a-f]{40}(?:[0-9a-f]{24})?")


def _git(*args: str) -> bytes:
    # Auch in einem partiellen Klon keine fehlenden Objekte nachladen.
    env = dict(os.environ, GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="",
               GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0")
    try:
        return subprocess.run(
            ["git", "--no-replace-objects", *args], env=env, check=True,
            capture_output=True, timeout=30
        ).stdout
    except (OSError, subprocess.SubprocessError) as exc:
        raise RuntimeError(f"Git-Prüfung {args[0]} abgebrochen. Lokale Historie prüfen.") from exc


def _tree(commit: str) -> dict[str, tuple[bytes, bytes]]:
    """Nur Pfade, Dateimodi und Objekt-IDs lesen, keine Blobs öffnen."""
    if not COMMIT.fullmatch(commit):
        raise RuntimeError("Vollständige Commit-ID erforderlich.")
    raw = _git("ls-tree", "-rz", "--full-tree", commit + "^{commit}", "--", "supabase")
    result = {}
    for record in raw.split(b"\0"):
        if not record:
            continue
        meta, path = record.split(b"\t", 1)
        if path in (b"supabase", DIRECTORY.encode()):
            raise RuntimeError("Migrationspfad ist kein Verzeichnis.")
        if path.startswith((DIRECTORY + "/").encode()):
            mode, _, oid = meta.split()
            name = os.fsdecode(path[len(DIRECTORY) + 1:])
            result[name] = (mode, oid)
    return result


def _parse(filename: str) -> tuple[str, str]:
    match = FILENAME.fullmatch(filename)
    if not match:
        raise ValueError("Dateiname muss JJJJMMTThhmmss_kurzname.sql entsprechen.")
    version, name = match.groups()
    try:
        datetime.strptime(version, "%Y%m%d%H%M%S")
    except ValueError as exc:
        raise ValueError("Ungültiger Zeitstempel der Migration.") from exc
    return version, name


def _inventory(tree, errors: list[str]) -> dict[str, str]:
    versions = {}
    names = set()
    for filename, (mode, _) in tree.items():
        if mode not in (b"100644", b"100755"):
            errors.append(f"Keine reguläre Migrationsdatei {filename!r}")
            continue
        try:
            version, name = _parse(filename)
        except ValueError as exc:
            errors.append(f"{filename!r} · {exc}")
            continue
        if version in versions or name in names:
            errors.append(f"Doppelte Version oder doppelter Name bei {filename!r}")
        versions[version] = name
        names.add(name)
    return versions


def validate_migrations(base: str, head: str, peers: dict[str, str]) -> list[str]:
    """Prüft den integrierten Kandidaten gegen den Zielstand und neue Peer-Migrationen."""
    before, after = _tree(base), _tree(head)
    errors = []
    old = _inventory(before, errors)
    current = _inventory(after, errors)
    for filename, entry in before.items():
        if after.get(filename) != entry:
            errors.append(f"Bestehende Migration verändert oder entfernt {filename!r}")

    added = {v: n for v, n in current.items() if v not in old}
    if not added:
        return errors
    latest = max(old, default="")
    for version in added:
        if version <= latest:
            errors.append(f"Neue Version {version} muss nach {latest} liegen.")

    # Nur die eigenen Ergänzungen des anderen Zweigs konkurrieren um Versionen.
    for branch, tip in sorted(peers.items()):
        if not COMMIT.fullmatch(tip):
            raise RuntimeError("Ungültige Commit-ID im Parallelzweig.")
        bases = _git("merge-base", "--all", base, tip).decode("ascii").splitlines()
        if len(bases) != 1:
            raise RuntimeError(f"Keine eindeutige gemeinsame Basis mit {branch!r}.")
        ancestor = _tree(bases[0])
        other = _tree(tip)
        for filename in sorted(other.keys() - ancestor.keys()):
            # Eine reservierte Version zählt auch bei einem noch unfertigen Kurznamen.
            version, separator, suffix = filename.partition("_")
            if separator and suffix.lower().endswith(".sql") and (
                    version in added or suffix[:-4] in added.values()):
                errors.append(f"Kollision mit {branch!r} bei {filename!r}")
    return errors


def _journal(path: Path) -> dict[str, str]:
    if path.suffix.lower() != ".json" or path.is_symlink() or not path.is_file():
        raise ValueError("Reguläre lokale Journaldatei mit Endung .json erforderlich.")
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    rows = data.get("migrations") if isinstance(data, dict) else data
    if not isinstance(rows, list):
        raise ValueError("Migrationsliste fehlt.")
    versions = {}
    for row in rows:
        if not isinstance(row, dict) or not all(isinstance(row.get(k), str)
                                                for k in ("version", "name")):
            raise ValueError("Jeder Eintrag benötigt version und name als Text.")
        version, name = _parse(row["version"] + "_" + row["name"] + ".sql")
        if version != row["version"] or version in versions or name in versions.values():
            raise ValueError("Journal enthält doppelte oder ungültige Angaben.")
        versions[version] = name
    return versions


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True, help="Vollständige Git-Commit-ID")
    parser.add_argument("--journal", required=True, type=Path, help="Private lokale JSON-Datei")
    args = parser.parse_args()
    errors = []
    try:
        repo = _inventory(_tree(args.commit), errors)
        journal = _journal(args.journal)
    except (OSError, RuntimeError, ValueError) as exc:
        print(f"Abbruch · {exc}", file=sys.stderr)
        return 2
    for version in sorted(repo.keys() | journal.keys()):
        if version not in journal:
            errors.append(f"{version} fehlt im Journal.")
        elif version not in repo:
            errors.append(f"{version} fehlt im Commit.")
        elif journal[version] != repo[version]:
            errors.append(f"Name für {version} weicht ab.")
    if errors:
        print(*errors, sep="\n", file=sys.stderr)
        return 1
    print(f"{len(repo)} Versionen und Namen stimmen überein. SQL-Inhalte ungeprüft.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
