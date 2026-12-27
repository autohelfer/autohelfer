"""Erzeugt ausschliesslich lokale, deaktivierte GitHub-Regeln für eine separate Prüfung."""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "docs" / "parallel"


def render(kind, actor):
    if kind not in ("Integration", "User") or not isinstance(actor, int) or actor < 1:
        raise ValueError("Gültige ID einer separaten App oder eines Freigabekontos angeben.")
    access, checks = (json.loads((ROOT / f"main-{key}.json").read_text(encoding="utf-8"))
                      for key in ("access", "checks"))
    for rule in (access, checks):
        if (rule["enforcement"] != "disabled" or rule["bypass_actors"] or
                rule["conditions"] != {"ref_name": {"include": ["refs/heads/main"], "exclude": []}}):
            raise ValueError("Vorlage unerwartet verändert.")
    access["bypass_actors"] = [dict(actor_type=kind, actor_id=actor, bypass_mode="always")]
    return {"main-access.json": access, "main-checks.json": checks}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--actor-type", choices=("Integration", "User"), required=True)
    parser.add_argument("--actor-id", type=int, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    rules = render(args.actor_type, args.actor_id)
    args.out.mkdir(exist_ok=False)
    for filename, data in rules.items():
        (args.out / filename).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("Zwei deaktivierte Vorlagen lokal erstellt. Keine GitHub-Einstellungen geändert.")


if __name__ == "__main__":
    main()
