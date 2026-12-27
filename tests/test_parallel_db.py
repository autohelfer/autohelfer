"""Migrationsprüfung an flüchtigen Git-Historien mit synthetischen Platzhaltern."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from tools import parallel_db as db

FIRST = "20240229090000_basis.sql"
SECOND = "20240229090100_beispiel.sql"
LATER = "20240229090200_modul.sql"


class MigrationTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(tmp.name)
        settings = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        settings.update(GIT_ALLOW_PROTOCOL="", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        env = patch.dict(os.environ, settings, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.git("init", "-q")
        self.base = self.commit([FIRST])

    def git(self, *args, content=""):
        return subprocess.run(
            ["git", "-c", "user.name=Tests", "-c", "user.email=test@example.invalid",
             "-c", "commit.gpgSign=false", *args],
            input=content, text=True, capture_output=True, check=True
        ).stdout.strip()

    def commit(self, files, parent=None, *, changed="", link=""):
        placeholder = self.git("hash-object", "-w", "--stdin", content="Beispiel")
        updated = self.git("hash-object", "-w", "--stdin", content="Anderer Stand")
        entries = "".join(
            f"{'120000' if name == link else '100644'} blob "
            f"{updated if name == changed else placeholder}\t{name}\n"
            for name in files
        )
        tree = self.git("mktree", content=entries)
        for directory in ("migrations", "supabase"):
            tree = self.git("mktree", content=f"040000 tree {tree}\t{directory}\n")
        args = ["-p", parent] if parent else []
        return self.git("commit-tree", tree, *args, "-m", "Teststand")

    def test_append(self):
        head = self.commit([FIRST, SECOND, LATER], self.base)
        self.assertEqual([], db.validate_migrations(self.base, head, {}))

    def test_history_immutable(self):
        for head in (self.commit([SECOND], self.base),
                     self.commit([FIRST], self.base, changed=FIRST),
                     self.commit([FIRST, SECOND], self.base, link=FIRST)):
            with self.subTest(head=head):
                self.assertTrue(db.validate_migrations(self.base, head, {}))

    def test_bad_additions(self):
        for bad in ("20240230090000_tag.sql", "20240229250000_stunde.sql",
                    "20240228090000_alt.sql", "20240229090000_doppelt.sql",
                    "20240229090100_gleich.sql", "20240229130000_basis.sql",
                    "20240229140000_.sql", "123_kurz.sql", "falsch.txt"):
            with self.subTest(bad=bad):
                head = self.commit([FIRST, SECOND, bad], self.base)
                self.assertTrue(db.validate_migrations(self.base, head, {}))

    def test_new_symlink_rejected(self):
        head = self.commit([FIRST, SECOND], self.base, link=SECOND)
        self.assertTrue(db.validate_migrations(self.base, head, {}))

    def test_peer_new_version_or_name_collides(self):
        base = self.commit([FIRST, SECOND], self.base)
        head = self.commit([FIRST, SECOND, LATER], base)
        for other in ("20240229090200_anderes.sql", "20240229100500_modul.sql",
                      "20240229090200_Noch-In-Arbeit.sql", LATER):
            with self.subTest(other=other):
                peer = self.commit([FIRST, other], self.base)
                errors = db.validate_migrations(base, head, {"zweig": peer})
                self.assertTrue(any("zweig" in message for message in errors))

    def test_peer_old_change_does_not_block(self):
        base = self.commit([FIRST, SECOND], self.base)
        head = self.commit([FIRST, SECOND, LATER], base)
        peer = self.commit([FIRST, "20240229100000_anderes.sql"], self.base, changed=FIRST)
        for candidate in (base, head):
            self.assertEqual([], db.validate_migrations(base, candidate, {"zweig": peer}))

    def test_missing_history_aborts(self):
        head = self.commit([FIRST, SECOND], self.base)
        with self.assertRaises(RuntimeError):
            db.validate_migrations(self.base, "0" * 40, {})
        with self.assertRaises(RuntimeError):
            db.validate_migrations(self.base, head, {"zweig": self.commit([LATER])})

    def compare(self, data):
        path = Path("journal.json")
        path.write_text(json.dumps(data), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, "-B", db.__file__, "--commit", self.base, "--journal", str(path)],
            text=True, capture_output=True
        )
        return result.returncode

    def test_journal_exact(self):
        row = {"version": "20240229090000", "name": "basis"}
        self.assertEqual(0, self.compare({"migrations": [row]}))
        self.assertEqual(0, self.compare([row]))
        self.assertEqual(1, self.compare([]))
        self.assertEqual(1, self.compare([dict(row, name="anders")]))
        self.assertEqual(1, self.compare([row, {"version": "20240229100000", "name": "mehr"}]))
        self.assertEqual(2, self.compare([row, row]))
        self.assertEqual(2, self.compare([{}]))
        self.assertEqual(2, self.compare({"migrations": "falsch"}))


if __name__ == "__main__":
    unittest.main()
