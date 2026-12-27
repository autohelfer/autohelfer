"""Freigabe vor dem Fast-Forward. Dieser Schritt hat nur Leserechte."""
import os
import sys
import time
from urllib.parse import quote

import parallel as coord
import parallel_pages as pages

CHECK = ".github/workflows/parallel-check.yml"
EXPECTED = {"AH-Koordination", "AH-Kandidat"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def evidence(branch, head, deadline):
    """Nur der letzte Prüflauf am exakten Stand und Zweig gilt."""
    data = pages.api(f"/actions/runs?event=push&head_sha={head}&per_page=100", deadline)
    runs = [r for r in data.get("workflow_runs", []) if r.get("path") == CHECK
            and r.get("event") == "push" and r.get("head_branch") == branch
            and r.get("head_sha") == head and r.get("head_repository", {}).get("full_name") == "autohelfer/autohelfer"]
    require(runs, "Keine passende Auftragsprüfung.")
    run = max(runs, key=lambda r: int(r["id"]))
    require(run["status"] == "completed" and run["conclusion"] == "success", "Auftragsprüfung nicht grün.")
    run_id, attempt = int(run["id"]), int(run["run_attempt"])
    jobs = pages.api(f"/actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100", deadline)
    successful = {j["name"] for j in jobs["jobs"] if j.get("conclusion") == "success"
                  and j.get("status") == "completed" and j.get("head_sha") == head}
    require(EXPECTED <= successful, "Beide Prüfungen müssen tatsächlich bestanden sein.")
    return run_id


def ref(branch, head, deadline):
    path = "/git/ref/heads/" + quote(branch, safe="/")
    current = pages.api(path, deadline)
    obj = current.get("object", {})
    require(current.get("ref") == "refs/heads/" + branch and obj.get("type") == "commit"
            and obj.get("sha") == head, "Referenz verändert. Erneut abgleichen.")


def gate(key, head):
    coord.name(key)
    require(pages.SHA.fullmatch(head), "Vollständige Kandidaten-ID erforderlich.")
    base = coord.oid("HEAD")
    release = "release/" + key
    require(coord.oid("refs/remotes/origin/" + release) == head, "Veralteter Freigabezweig.")
    branch = "work/" + key
    coord.verify(key, base, head, publishing=True, backend_sha=os.getenv("AH_BACKEND_VERIFIED_SHA", ""))
    # Eine nicht bestätigte vorherige Auslieferung sperrt diese Freigabe.
    previous = pages.verify(base, 600)
    deadline = time.monotonic() + 90
    run = evidence(branch, head, deadline)
    ref(branch, head, deadline)
    ref(release, head, deadline)
    pages.check_main(base, deadline)
    print(f"Geprüft · {base} → {head} · Test {run} · bisheriger Pages-Lauf {previous}")
    print("Kein Schreibzugriff. Vor dem Fast-Forward alle Referenzen nochmals vergleichen.")


if __name__ == "__main__":
    try:
        gate(*sys.argv[1:])
    except (pages.VerificationError, ValueError, RuntimeError, KeyError, TypeError, OSError) as error:
        sys.exit(f"Freigabe gestoppt · {error}")
