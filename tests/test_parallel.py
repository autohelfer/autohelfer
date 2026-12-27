"""Echte, vollständig lokale Git-Verläufe für die Auftragskoordination."""
from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
try:
    import parallel as coord
finally:
    sys.path.pop(0)


class ParallelTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        self.root = Path(tmp.name)
        self.repo = self.root / "projekt"
        self.repo.mkdir()
        os.chdir(self.repo)
        # Auch unter Git-Hooks ausschliesslich im temporären Repository arbeiten.
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                   GIT_ALLOW_PROTOCOL="", GIT_TERMINAL_PROMPT="0")
        isolated = patch.dict(os.environ, env, clear=True)
        isolated.start()
        self.addCleanup(isolated.stop)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.invalid")
        self.write("index.html", "Kopf\nInhalt\nFuss\n")
        self.base = self.commit(coord.MAIN)

    def git(self, *args):
        return subprocess.run(["git", *args], capture_output=True, text=True,
                              check=True, timeout=20).stdout.strip()

    def write(self, path, value):
        dest = Path(path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(value, encoding="utf-8")

    def commit(self, ref):
        self.git("add", "-A")
        self.git("commit", "-qm", "Synthetischer Stand")
        sha = self.git("rev-parse", "HEAD")
        self.git("update-ref", ref, sha)
        return sha

    def work(self, key, files, *, area=None, after=(), paths=None, base=None):
        self.git("switch", "--detach", base or self.base)
        record = dict(areas=[area or key], paths=list(files) if paths is None else paths,
                      after=list(after))
        self.write(coord.entry(key), json.dumps(record) + "\n")
        for path, content in files.items():
            self.write(path, content)
        return self.commit(coord.WORK + key)

    def check(self, key, head, **kwargs):
        with redirect_stdout(StringIO()):
            coord.verify(key, self.base, head, **kwargs)

    def test_start_isolates_dirty_worktree_and_reserves_nothing_remotely(self):
        self.write("index.html", "Unerledigte Arbeit\n")
        dest = self.root / "neue Aufgabe"
        with redirect_stdout(StringIO()):
            coord.start("termine", dest, ["kalender"], ["index.html"], [])
        self.assertEqual("main", self.git("branch", "--show-current"))
        self.assertEqual("Unerledigte Arbeit\n", Path("index.html").read_text())
        self.assertEqual("Kopf\nInhalt\nFuss\n", (dest / "index.html").read_text())
        self.assertEqual("work/termine", self.git("-C", str(dest), "branch", "--show-current"))
        self.assertEqual(self.base, self.git("-C", str(dest), "rev-parse", "HEAD"))
        data = json.loads((dest / coord.entry("termine")).read_text())
        self.assertEqual(dict(areas=["kalender"], paths=["index.html"], after=[]), data)
        self.assertEqual({}, coord.active(self.base))
        with self.assertRaises(ValueError):
            coord.start("zweiter", dest, ["zeit"], ["zeit.js"], [])

    def test_start_checks_areas_and_dependencies_before_creating_files(self):
        self.work("planung", {"termin.js": "A\n"}, area="kalender")
        target = self.root / "spaeter"
        for after in ([], ["planung", "unbekannt"]):
            with self.subTest(after=after), self.assertRaises(ValueError):
                coord.start("dauer", target, ["kalender"], ["dauer.js"], after)
            self.assertFalse(target.exists())
        with redirect_stdout(StringIO()):
            coord.start("dauer", target, ["kalender"], ["dauer.js"], ["planung"])
        self.assertTrue((target / coord.entry("dauer")).is_file())

    def test_invalid_entries_do_not_create_worktrees(self):
        cases = [("../pfad", "index.html"), ("zeit", "../fremd"),
                 ("zeit", ".github/workflows/ci.yml"), ("zeit", "tools/check.py"),
                 ("zeit", "/extern"), ("zeit", "tools/parallel.py")]
        for key, path in cases:
            dest = self.root / "ziel"
            with self.subTest(key=key, path=path), self.assertRaises(ValueError):
                coord.start(key, dest, ["zeit"], [path], [])
            self.assertFalse(dest.exists())

    def test_two_independent_tasks_and_completed_task(self):
        one = self.work("lager", {"lager.js": "A\n"})
        two = self.work("rechnung", {"position.js": "B\n"})
        self.assertEqual({"lager": one, "rechnung": two}, coord.active(self.base))
        self.check("lager", one)
        self.check("rechnung", two)
        self.git("update-ref", coord.MAIN, one)
        self.assertEqual({"rechnung": two}, coord.active(one))
        with self.assertRaises(ValueError):
            coord.verify("rechnung", one, two)
        with self.assertRaises(ValueError):
            coord.start("lager", self.root / "neu", ["lager"], ["lager.js"], [])

    def test_old_main_and_old_task_tip_rejected(self):
        old = self.work("rad", {"rad.js": "A\n"})
        self.write("rad.js", "Korrektur\n")
        current = self.commit(coord.WORK + "rad")
        with self.assertRaises(ValueError):
            self.check("rad", old)
        self.check("rad", current)
        self.git("update-ref", coord.MAIN, current)
        with self.assertRaises(ValueError):
            self.check("rad", current)

    def test_scope_and_missing_registration(self):
        head = self.work("plan", {"plan.js": "A\n", "fremd.js": "B\n"}, paths=["plan.js"])
        with self.assertRaisesRegex(ValueError, "fremd.js"):
            self.check("plan", head)
        Path(coord.entry("plan")).unlink()
        head = self.commit(coord.WORK + "plan")
        with self.assertRaises(ValueError):
            self.check("plan", head)

    def test_unresolved_dependency_without_any_peer(self):
        head = self.work("zwei", {"zwei.js": "B\n"}, after=["eins"])
        with self.assertRaisesRegex(ValueError, "work/eins"):
            self.check("zwei", head)

    def test_same_area_blocks_unordered_tasks(self):
        one = self.work("links", {"links.js": "A\n"}, area="leiste")
        two = self.work("rechts", {"rechts.js": "B\n"}, area="leiste")
        with self.assertRaisesRegex(ValueError, "work/rechts"):
            self.check("links", one)
        with self.assertRaisesRegex(ValueError, "work/links"):
            self.check("rechts", two)

    def test_explicit_order_requires_new_base_for_second_task(self):
        one = self.work("eins", {"index.html": "Erste Fassung\n"}, area="seite")
        two = self.work("zwei", {"index.html": "Zweite Fassung\n"}, area="seite", after=["eins"])
        self.check("eins", one)
        with self.assertRaisesRegex(ValueError, "work/eins"):
            self.check("zwei", two)
        self.git("update-ref", coord.MAIN, one)
        with self.assertRaises(ValueError):
            coord.verify("zwei", one, two)
        combined = self.work("zwei", {"index.html": "Beide Änderungen\n"},
                             area="seite", after=["eins"], base=one)
        with redirect_stdout(StringIO()):
            coord.verify("zwei", one, combined)

    def test_real_conflict_detected_without_changing_worktree(self):
        one = self.work("eins", {"index.html": "Kopf\nA\nFuss\n"})
        two = self.work("zwei", {"index.html": "Kopf\nB\nFuss\n"})
        self.write("index.html", "Ungespeicherter Inhalt\n")
        out = StringIO()
        with redirect_stdout(out):
            coord.overview([])
        self.assertIn("work/eins", out.getvalue())
        self.assertIn("work/zwei", out.getvalue())
        self.assertIn("Git-Konflikte index.html", out.getvalue())
        with self.assertRaisesRegex(ValueError, "index.html"):
            self.check("eins", one)
        self.assertEqual("Ungespeicherter Inhalt\n", Path("index.html").read_text())
        self.assertEqual(two, self.git("rev-parse", "HEAD"))
        self.assertEqual("", self.git("ls-files", "-u"))

    def test_plan_is_visible_but_never_releasable(self):
        head = self.work("planung", {}, paths=["index.html"])
        self.check("planung", head, allow_plan=True)
        with self.assertRaises(ValueError):
            self.check("planung", head)
        with self.assertRaises(ValueError):
            self.check("planung", head, publishing=True, allow_plan=True)

    def test_unregistered_peer_still_checked_for_conflicts(self):
        self.write("index.html", "Eine unabhängige Fassung\n")
        self.commit(coord.WORK + "alter/zweig")
        out = StringIO()
        with redirect_stdout(out):
            coord.overview([])
        self.assertIn("nicht korrekt registriert", out.getvalue())
        ok = self.work("anderes", {"termin.js": "Beispiel\n"})
        self.check("anderes", ok)
        bad = self.work("konflikt", {"index.html": "Kollision\n"})
        with self.assertRaisesRegex(ValueError, "Konflikt"):
            self.check("konflikt", bad)

    def test_existing_tests_cannot_disappear(self):
        self.write("tests/alt-browser.py", "# Bestand\n")
        self.base = self.commit(coord.MAIN)
        self.write(coord.entry("neu"), json.dumps(dict(
            areas=["tests"], paths=["tests/alt-browser.py"], after=[])))
        Path("tests/alt-browser.py").unlink()
        head = self.commit(coord.WORK + "neu")
        with self.assertRaisesRegex(ValueError, "Bestehende Tests"):
            self.check("neu", head)

    def test_legacy_list_includes_only_requested_refs(self):
        self.git("update-ref", "refs/remotes/origin/test/bestehend", self.base)
        self.git("update-ref", "refs/remotes/origin/test/weiter", self.base)
        out = StringIO()
        with redirect_stdout(out):
            coord.overview(["test/bestehend"])
        self.assertIn("test/bestehend", out.getvalue())
        self.assertNotIn("test/weiter", out.getvalue())
        with self.assertRaises(ValueError):
            coord.overview(["test/../main"])

    def test_backend_approval_must_match_candidate(self):
        head = self.work("dienst", {"supabase/functions/test/index.ts": "// Test\n"})
        self.check("dienst", head)
        for stamp in ("", self.base):
            with self.subTest(stamp=stamp), self.assertRaisesRegex(ValueError, "Backend"):
                self.check("dienst", head, publishing=True, backend_sha=stamp)
        self.check("dienst", head, publishing=True, backend_sha=head)


if __name__ == "__main__":
    unittest.main()
