"""Nur für den geschützten Freigabejob. Ohne alle Freigaben kein Schreibzugriff."""
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

from parallel import git, name, oid, verify

REMOTE = "https://github.com/autohelfer/autohelfer"
FLOW = "autohelfer/autohelfer/.github/workflows/parallel-release.yml@refs/heads/main"
SHA = re.compile("[0-9a-f]{40}")


def parameters(env):
    required = {
        "GITHUB_REPOSITORY": "autohelfer/autohelfer",
        "GITHUB_WORKFLOW_REF": FLOW,
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_REF": "refs/heads/main",
        "AH_RELEASE_ENABLED": "yes",
        "AH_PUBLISH": "true",
    }
    if any(env.get(k) != v for k, v in required.items()):
        raise ValueError("Veröffentlichung ist deaktiviert oder der Aufruf stammt nicht aus dem Freigabejob.")
    base, head = env.get("GITHUB_SHA", ""), env.get("AH_HEAD", "")
    if not SHA.fullmatch(base) or not SHA.fullmatch(head) or base == head:
        raise ValueError("Vollständige, verschiedene Commit-IDs erforderlich.")
    return name(env.get("AH_TASK", "")), base, head


def fast_forward(base, head):
    # Der Hook liest den vom Server für diesen Push angebotenen Stand. Ein normaler
    # Push prüft danach die erwartete alte ID auch beim Aktualisieren der Referenz.
    if not SHA.fullmatch(base) or not SHA.fullmatch(head) or base == head:
        raise ValueError("Ungültiger Versionswechsel.")
    if oid("HEAD") != base or git("merge-base", "--is-ancestor", base, head).returncode:
        raise ValueError("Nur Fast-Forward vom bestätigten Ausgangsstand.")
    with TemporaryDirectory() as hooks:
        hook = Path(hooks) / "pre-push"
        hook.write_text(
            "#!/bin/sh\nset -eu\n"
            "read -r local_ref local_sha remote_ref remote_sha || exit 1\n"
            f'[ "$remote_ref" = refs/heads/main ] && [ "$remote_sha" = {base} ] '
            f'&& [ "$local_sha" = {head} ] || exit 1\n'
            "if read -r extra; then exit 1; fi\nexit 0\n", encoding="ascii")
        hook.chmod(0o700)
        git("-c", f"core.hooksPath={hooks}", "-c", "push.followTags=false",
            "push", "--porcelain", "--recurse-submodules=no", "origin", head + ":refs/heads/main")
    result = git("ls-remote", "--exit-code", "origin", "refs/heads/main").stdout.split()
    if result != [head, "refs/heads/main"]:
        raise RuntimeError("Zielstand nach Push unbestätigt. Vor jedem weiteren Versuch manuell abgleichen.")


def remote_snapshot(key, base, head):
    # Auch einen neuen oder verschobenen Parallelauftrag seit dem Checkout erkennen.
    rows = git("ls-remote", "--heads", "origin", "refs/heads/main", "refs/heads/work/*").stdout
    actual = {ref: sha for sha, ref in (line.split() for line in rows.splitlines())}
    known = git("for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes/origin/work/").stdout
    expected = {ref.replace("refs/remotes/origin/", "refs/heads/", 1): sha
                for ref, sha in (line.split() for line in known.splitlines())}
    expected["refs/heads/main"] = base
    if actual != expected or actual.get("refs/heads/work/" + key) != head:
        raise ValueError("Neue oder verschobene Referenz seit der Prüfung. Erneut abgleichen.")


def publish():
    key, base, head = parameters(os.environ)
    urls = git("remote", "get-url", "--push", "--all", "origin").stdout.splitlines()
    if len(urls) != 1 or urls[0] not in (REMOTE, REMOTE + ".git"):
        raise ValueError("Unerwartetes Ziel.")
    if git("status", "--porcelain").stdout or oid("HEAD") != base:
        raise ValueError("Sauberer Checkout des vertrauenswürdigen main-Stands erforderlich.")
    verify(key, base, head, publishing=True, backend_sha=os.getenv("AH_BACKEND_VERIFIED_SHA", ""))
    remote_snapshot(key, base, head)
    fast_forward(base, head)
    print("main aktualisiert. Auslieferung noch nicht bestätigt.")


if __name__ == "__main__":
    try:
        publish()
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as exc:
        sys.exit(f"Keine bestätigte Freigabe · {exc}")
