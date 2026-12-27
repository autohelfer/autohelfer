"""Ausschliesslich lokale Wegwerf-Repositories, weder Remote-Dienste noch Zugangsdaten."""
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import parallel_publish as release


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        self.env = dict(GITHUB_REPOSITORY="autohelfer/autohelfer", GITHUB_WORKFLOW_REF=release.FLOW,
                        GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main",
                        AH_RELEASE_ENABLED="yes", AH_PUBLISH="true", AH_HEAD="b"*40,
                        GITHUB_SHA="a"*40, AH_TASK="termin")

    def test_explicit(self):
        self.assertEqual(release.parameters(self.env), ("termin", "a"*40, "b"*40))

    def test_missing_or_wrong(self):
        for key in self.env:
            with self.subTest(key=key), self.assertRaises(ValueError):
                release.parameters({k: v for k, v in self.env.items() if k != key})
        for key, value in [("AH_HEAD", "a"*40), ("AH_HEAD", "abc"), ("AH_TASK", "../feature"),
                           ("GITHUB_REF", "refs/heads/work/termin"), ("AH_PUBLISH", "false"),
                           ("GITHUB_EVENT_NAME", "push"), ("AH_RELEASE_ENABLED", "no")]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                release.parameters(dict(self.env, **{key: value}))

    def test_default_no_git_access(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(release, "git") as git:
            with self.assertRaises(ValueError):
                release.publish()
            git.assert_not_called()

    def test_wrong_remote(self):
        with patch.dict(os.environ, self.env), patch.object(release, "git") as git:
            git.return_value.stdout = "https://example.invalid/other\n"
            with self.assertRaisesRegex(ValueError, "Ziel"):
                release.publish()
            self.assertEqual(git.call_count, 1)


class LocalPushTest(unittest.TestCase):
    def git(self, *args):
        return subprocess.check_output(["git", *args], text=True, stderr=subprocess.PIPE).strip()

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(tmp.name)
        settings = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        settings.update(GIT_ALLOW_PROTOCOL="file", GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        env = patch.dict(os.environ, settings, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.git("init", "--bare", "-b", "main", "ziel.git")
        self.git("init", "-b", "main", "quelle")
        os.chdir("quelle")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.invalid")
        self.git("remote", "add", "origin", str(Path("../ziel.git").resolve()))
        self.base = self.commit("Start")
        self.git("push", "origin", "main")
        self.step = self.commit("Zwischenstand")
        self.head = self.commit("Kandidat")
        self.git("checkout", "--detach", self.base)

    def commit(self, value):
        self.git("commit", "--allow-empty", "-m", value)
        return self.git("rev-parse", "HEAD")

    def remote(self):
        return self.git("ls-remote", "origin", "refs/heads/main").split()[0]

    def test_exact(self):
        release.fast_forward(self.base, self.head)
        self.assertEqual(self.remote(), self.head)

    def test_stale_even_if_fast_forward(self):
        self.git("push", "origin", self.step + ":refs/heads/main")
        with self.assertRaises(RuntimeError):
            release.fast_forward(self.base, self.head)
        self.assertEqual(self.remote(), self.step)

    def test_other_work(self):
        other = self.commit("Anderer Auftrag")
        self.git("push", "origin", other + ":refs/heads/main")
        self.git("checkout", "--detach", self.base)
        with self.assertRaises(RuntimeError):
            release.fast_forward(self.base, self.head)
        self.assertEqual(self.remote(), other)

    def test_new_task_commit_or_peer_after_checkout(self):
        branch = "refs/heads/work/termin"
        self.git("push", "origin", self.step + ":" + branch)
        release.remote_snapshot("termin", self.base, self.step)
        self.git("push", "origin", self.head + ":" + branch)
        self.git("update-ref", "refs/remotes/origin/work/termin", self.step)
        with self.assertRaisesRegex(ValueError, "Referenz"):
            release.remote_snapshot("termin", self.base, self.step)
        self.git("update-ref", "refs/remotes/origin/work/termin", self.head)
        self.git("--git-dir=../ziel.git", "update-ref", "refs/heads/work/weiter", self.step)
        with self.assertRaisesRegex(ValueError, "Referenz"):
            release.remote_snapshot("termin", self.base, self.head)

    def test_wrong_checkout(self):
        self.git("checkout", "--detach", self.step)
        with self.assertRaises(ValueError):
            release.fast_forward(self.base, self.head)
        self.assertEqual(self.remote(), self.base)


if __name__ == "__main__":
    unittest.main()
