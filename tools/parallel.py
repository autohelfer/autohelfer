"""Koordination über work/<id>. Liest lokale Git-Refs und führt keinen Push aus."""
import argparse
from itertools import combinations
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

from parallel_db import validate_migrations

SLUG = re.compile(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*")
MAIN = "refs/remotes/origin/main"
WORK = "refs/remotes/origin/work/"
REGISTRY = ".github/parallel/"
# Änderungen an der Freigabesteuerung brauchen eine eigene Infrastrukturprüfung.
CONTROL = (".github/", ".git", "tools/parallel", "tests/test_parallel", "AGENTS.md",
           "CLAUDE.md", "docs/parallel/", "tools/check.py", "tools/requirements.txt", "package.json",
           "package-lock.json", "CNAME", ".nojekyll", "_config.yml")


def git(*args, allowed=(0,)):
    p = subprocess.run(["git", "--no-replace-objects", *args], capture_output=True,
                       encoding="utf-8", timeout=90)
    if p.returncode not in allowed:
        raise RuntimeError(f"Git {args[0]} fehlgeschlagen. Historie und Referenzen prüfen.")
    return p


def oid(ref):
    return git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").stdout.strip()


def ancestor(old, new):
    return git("merge-base", "--is-ancestor", old, new, allowed=(0, 1)).returncode == 0


def delta(old, new):
    data = git("diff", "--no-renames", "--name-only", "-z", old, new, "--").stdout
    return set(data.split("\0")) - {""}


def conflicts(left, right):
    # Keine Arbeitskopie, keine Konfliktmarker auf der Platte, keine Updates an Refs.
    result = git("merge-tree", "--write-tree", "--name-only", "-z", left, right, allowed=(0, 1))
    if not result.returncode:
        return set()
    paths = set(result.stdout.split("\0\0", 1)[0].split("\0")[1:])
    if not paths:
        raise RuntimeError("Git meldet einen Konflikt ohne eindeutigen Dateipfad.")
    return paths


def name(value):
    if not isinstance(value, str) or len(value) > 64 or not SLUG.fullmatch(value):
        raise ValueError("Kurze technische Kennung aus a–z, 0–9 und Bindestrichen erforderlich.")
    return value


def entry(key):
    return REGISTRY + name(key) + ".json"


def validate(key, data):
    if not isinstance(data, dict) or set(data) != {"areas", "paths", "after"}:
        raise ValueError(f"Registereintrag {key} unvollständig.")
    for field in ("areas", "paths", "after"):
        values = data[field]
        if (not isinstance(values, list) or (not values and field != "after") or
                not all(isinstance(v, str) and v for v in values) or len(set(values)) != len(values)):
            raise ValueError(f"Ungültiges Feld {field} bei {key}.")
    for word in data["areas"] + data["after"]:
        name(word)
    if key in data["after"]:
        raise ValueError("Auftrag hängt von sich selbst ab.")
    for item in data["paths"]:
        p = PurePosixPath(item)
        if (not p.parts or p.is_absolute() or ".." in p.parts or str(p) != item
                or not re.fullmatch(r"[\w./ -]+", item) or item.startswith(CONTROL)):
            raise ValueError(f"Ungültiger oder geschützter Pfad in {key}.")
    return data


def exists(sha, path):
    return bool(git("ls-tree", "-z", sha, "--", path).stdout)


def read(sha, key):
    path = entry(key)
    mode = git("ls-tree", "-z", sha, "--", path).stdout
    if not mode.startswith("100644 blob ") or int(git("cat-file", "-s", sha + ":" + path).stdout) > 32768:
        raise ValueError(f"Fehlender oder ungültiger Registereintrag für work/{key}.")
    return validate(key, json.loads(git("show", sha + ":" + path).stdout))


def active(base):
    refs = git("for-each-ref", "--format=%(refname) %(objectname)", WORK).stdout.splitlines()
    result = {}
    for line in refs:
        ref, sha = line.split()
        if not ancestor(sha, base):
            result[ref[len(WORK):]] = sha
    return result


def peer(sha, key):
    try:
        return read(sha, key)
    except ValueError:
        print(f"Warnung · work/{key!r} ist nicht korrekt registriert. Git und SQL gesondert prüfen.")
        return {"areas": [], "paths": [], "after": []}


def start(key, target, areas, paths, after):
    # Nur einen neuen lokalen Worktree anlegen. Die laufende Arbeitskopie bleibt unangetastet.
    base = oid(MAIN)
    path = entry(key)
    record = validate(key, dict(areas=areas, paths=paths, after=after))
    peers = active(base)
    if key in peers or exists(base, path) or target.exists() or target.is_symlink():
        raise ValueError("Kennung oder Zielordner bereits vorhanden.")
    for other, sha in peers.items():
        task = peer(sha, other)
        if set(task["areas"]) & set(areas) and other not in after and key not in task["after"]:
            raise ValueError(f"Bereich bei work/{other} belegt. Reihenfolge vereinbaren.")
    for dep in after:
        if dep not in peers and not exists(base, entry(dep)):
            raise ValueError(f"Unbekannte Abhängigkeit {dep}.")
    git("worktree", "add", "-b", "work/" + key, "--", str(target.resolve()), base)
    dest = target / path
    if not dest.resolve().is_relative_to(target.resolve()):
        raise ValueError("Registerpfad liegt ausserhalb des Worktrees.")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("x", encoding="utf-8") as stream:
        print(json.dumps(record, indent=2, ensure_ascii=False), file=stream)
    print(f"work/{key} · {base[:12]} · lokal in {target}. Eintrag prüfen, committen und separat teilen.")


def overview(extra):
    base = oid(MAIN)
    refs = {"work/" + key: sha for key, sha in active(base).items()}
    for ref in extra:
        if not re.fullmatch(r"(?:test|feature|codex)/[a-zA-Z0-9_./-]+", ref) or ".." in ref:
            raise ValueError("Nur explizite ältere Entwicklungszweige zulässig.")
        refs[ref] = oid("refs/remotes/origin/" + ref)
    print(f"Letzter lokaler Stand von origin/main · {base}")
    changes = {}
    for branch, sha in refs.items():
        changes[branch] = delta(git("merge-base", base, sha).stdout.strip(), sha)
        print(f"{branch} · {sha[:12]} · {len(changes[branch])} Dateien")
        if branch.startswith("work/"):
            task = peer(sha, branch[5:])
            print("  Bereiche", ", ".join(task["areas"]), "· nach", ", ".join(task["after"]) or "–")
        if not ancestor(base, sha):
            print("  Bereits integriert" if ancestor(sha, base) else "  Neuer main-Stand, erneut integrieren")
    for left, right in combinations(refs, 2):
        a, b = refs[left], refs[right]
        if ancestor(a, b) or ancestor(b, a):
            first, second = (left, right) if ancestor(a, b) else (right, left)
            print(f"{second} enthält {first}.")
            continue
        shared = changes[left] & changes[right]
        overlap = conflicts(a, b)
        if shared or overlap:
            print(f"{left} + {right}")
            print("  Gemeinsam", ", ".join(sorted(shared)) or "–")
            print("  Git-Konflikte", ", ".join(sorted(overlap)) or "keine")


def verify(key, base, head, *, publishing=False, backend_sha="", allow_plan=False):
    """Überprüft auch im Freigabejob ausschliesslich Git-Objekte, keinen Kandidatencode."""
    path = entry(key)
    if base != oid(MAIN) or head != oid(WORK + key):
        raise ValueError("main oder Auftragszweig hat sich verändert. Erneut prüfen.")
    if not ancestor(base, head) or base == head:
        raise ValueError("Neuesten main integrieren und am neuen Stand vollständig testen.")
    if exists(base, path):
        raise ValueError("Auftragskennung bereits integriert.")
    task = read(head, key)
    changes = delta(base, head) - {path}
    errors = []
    planning = allow_plan and not publishing and not changes
    if not planning and (not changes or changes != set(task["paths"])):
        errors.append("Register und tatsächliche Änderungen stimmen nicht überein.")
        for f in sorted(changes ^ set(task["paths"])):
            errors.append(f"Pfad abgleichen · {f!r}")
    if git("diff", "--no-renames", "--diff-filter=D", "--name-only", "-z",
           base, head, "--", "tests/").stdout:
        errors.append("Bestehende Tests dürfen im normalen Auftragsweg nicht entfernt werden.")
    modes = git("diff", "--no-renames", "--raw", "-z", base, head, "--").stdout.split("\0")
    if any(item.split()[1] not in {"000000", "100644", "100755"} for item in modes[::2] if item):
        errors.append("Nur reguläre Dateien zulässig.")
    if any(f.startswith(CONTROL) for f in changes):
        errors.append("Steuerdateien separat prüfen.")
    if any(f.startswith("supabase/") for f in changes) and publishing and backend_sha != head:
        errors.append("Separate Backend-Abnahme für exakt diesen Stand fehlt.")
    if git("diff", "--check", base, head, "--", allowed=(0, 2)).returncode:
        errors.append("Git meldet Formatfehler oder Konfliktmarker.")
    for dep in task["after"]:
        if not exists(base, entry(dep)) and not (planning and dep in active(base)):
            errors.append(f"Zuerst work/{dep} abschliessen.")
    peers = {k: s for k, s in active(base).items() if k != key}
    for other, sha in peers.items():
        record = peer(sha, other)
        if ancestor(sha, head):
            errors.append(f"Fremder Auftrag work/{other} vor dessen Freigabe enthalten.")
        shared = set(task["areas"]) & set(record["areas"])
        collision = conflicts(head, sha)
        if key in record["after"] and other not in task["after"]:
            # Der nachgelagerte Auftrag muss nach dieser Freigabe neu integrieren.
            continue
        if shared:
            errors.append(f"Gleicher Bereich wie work/{other} · " + ", ".join(sorted(shared)))
        if collision:
            errors.append(f"Konflikt mit work/{other} · " + ", ".join(sorted(collision)))
    errors.extend(validate_migrations(base, head, peers))
    if errors:
        raise ValueError("\n".join(errors))
    if planning:
        print("Nur Auftragsplanung. Keine Freigabe möglich.")
    print(f"Koordination für work/{key} geprüft · {base[:12]} → {head[:12]}")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    commands = p.add_subparsers(dest="cmd", required=True)
    show = commands.add_parser("list")
    show.add_argument("--include", action="append", default=[])
    begin = commands.add_parser("start")
    begin.add_argument("key")
    begin.add_argument("target", type=Path)
    for arg in ("area", "path", "after"):
        begin.add_argument("--" + arg, action="append", required=arg != "after", default=[])
    check = commands.add_parser("check")
    check.add_argument("key")
    check.add_argument("--allow-plan", action="store_true")
    check.add_argument("--base", default=MAIN)
    check.add_argument("--head", default="HEAD")
    args = p.parse_args()
    if args.cmd == "list":
        overview(args.include)
    elif args.cmd == "start":
        start(args.key, args.target, args.area, args.path, args.after)
    else:
        verify(args.key, oid(args.base), oid(args.head), allow_plan=args.allow_plan)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"Prüfung gestoppt · {error}")
