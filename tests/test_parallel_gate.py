import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import parallel_gate as gate

BASE, HEAD = "a"*40, "b"*40
RUN = dict(path=gate.CHECK, event="push", head_branch="work/plan", head_sha=HEAD,
           head_repository={"full_name": "autohelfer/autohelfer"}, id=15, run_attempt=2,
           status="completed", conclusion="success")
JOBS = [dict(name=name, head_sha=HEAD, status="completed", conclusion="success")
        for name in ("AH-Koordination", "AH-Kandidat")]


class GateTest(unittest.TestCase):
    def evidence(self, runs, jobs=JOBS):
        with patch.object(gate.pages, "api", side_effect=[dict(workflow_runs=runs), dict(jobs=jobs)]):
            return gate.evidence("work/plan", HEAD, 100)

    def test_green(self):
        self.assertEqual(self.evidence([RUN]), 15)

    def test_skipped_incomplete_and_wrong_sha(self):
        for bad in ([], JOBS[:1], [JOBS[0], dict(JOBS[1], conclusion="skipped")],
                    [dict(JOBS[0], head_sha=BASE), JOBS[1]]):
            with self.assertRaises(ValueError):
                self.evidence([RUN], bad)

    def test_newer_failure_cannot_reuse_old_success(self):
        with self.assertRaises(ValueError):
            self.evidence([RUN, dict(RUN, id=16, conclusion="failure")])

    def test_other_source(self):
        for changed in (dict(path="other.yml"), dict(event="workflow_dispatch"),
                        dict(head_branch="work/anders"), dict(head_sha=BASE),
                        dict(head_repository={"full_name": "other/project"})):
            with self.assertRaises(ValueError):
                self.evidence([dict(RUN, **changed)])

    def test_moved_after_approval(self):
        with patch.object(gate.pages, "api", return_value={
                "ref": "refs/heads/work/plan", "object": {"type": "commit", "sha": BASE}}):
            with self.assertRaises(ValueError):
                gate.ref("work/plan", HEAD, 100)

    def test_unconfirmed_previous_delivery(self):
        with patch.object(gate.coord, "oid", side_effect=[BASE, HEAD]), \
                patch.object(gate.coord, "verify"), patch.object(gate, "evidence") as proof, \
                patch.object(gate.pages, "verify", side_effect=gate.pages.Deadline("offen")):
            with self.assertRaises(gate.pages.Deadline):
                gate.gate("plan", HEAD)
            proof.assert_not_called()


if __name__ == "__main__":
    unittest.main()
