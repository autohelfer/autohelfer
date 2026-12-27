import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import parallel_rules as rules


class RulesTest(unittest.TestCase):
    def test_inactive_and_scoped(self):
        files = rules.render("Integration", 101)
        self.assertEqual(len(files), 2)
        for data in files.values():
            self.assertEqual(data["enforcement"], "disabled")
            self.assertEqual(data["conditions"]["ref_name"], dict(include=["refs/heads/main"], exclude=[]))
        access, checks = files["main-access.json"], files["main-checks.json"]
        self.assertEqual(access["rules"], [dict(type="update")])
        self.assertEqual(access["bypass_actors"], [dict(actor_id=101, actor_type="Integration", bypass_mode="always")])
        self.assertEqual(checks["bypass_actors"], [])
        settings = checks["rules"][-1]["parameters"]
        self.assertTrue(settings["strict_required_status_checks_policy"])
        self.assertEqual({s["context"] for s in settings["required_status_checks"]},
                         {"AH-Kandidat", "AH-Koordination", "AH-Freigabe"})

    def test_no_generic_role_or_missing_id(self):
        for kind, number in [("RepositoryRole", 4), ("Integration", 0), ("User", -1)]:
            with self.assertRaises(ValueError):
                rules.render(kind, number)

    def test_no_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp) / "regeln"
            with patch("sys.argv", ["tool", "--actor-type", "User", "--actor-id", "101",
                                    "--out", str(dest)]), patch("builtins.print"):
                rules.main()
                self.assertEqual(json.loads((dest / "main-access.json").read_text())["enforcement"], "disabled")
                with self.assertRaises(FileExistsError):
                    rules.main()


if __name__ == "__main__":
    unittest.main()
