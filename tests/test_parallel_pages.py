"""Die Pages-Abnahme arbeitet hier ausschliesslich mit simulierten Antworten."""

import io
import json
import os
import unittest
from unittest.mock import patch

from tools import parallel_pages as pages

SHA = 'a' * 40
OTHER = 'b' * 40
INDEX = b'<html>synthetisch</html>'
HEAD = {'ref': 'refs/heads/main', 'object': {'type': 'commit', 'sha': SHA}}
RUN = {'event': 'dynamic', 'path': 'dynamic/pages/pages-build-deployment',
       'head_branch': 'main', 'head_sha': SHA, 'id': 50, 'status': 'completed',
       'conclusion': 'success'}


class PagesTest(unittest.TestCase):
    def setUp(self):
        self.now = 0
        self.requests = []
        self.answers = []
        self.git = self.replace(pages.subprocess, 'check_output', return_value=INDEX)
        self.replace(pages, 'HTTPSConnection', side_effect=self.connection)
        self.replace(pages.time, 'monotonic', side_effect=lambda: self.now)
        self.replace(pages.time, 'sleep', side_effect=self.sleep)
        env = patch.dict(os.environ, {'GH_TOKEN': 'only-for-api'})
        env.start()
        self.addCleanup(env.stop)

    def replace(self, obj, attr, **kwargs):
        mocked = patch.object(obj, attr, **kwargs)
        self.addCleanup(mocked.stop)
        return mocked.start()

    def sleep(self, seconds):
        self.now += seconds

    def connection(self, host, timeout):
        test = self

        class FakeConnection:
            def request(self, method, path, headers):
                test.assertEqual(method, 'GET')
                test.requests.append((host, path, headers))

            def getresponse(self):
                answer = test.answers.pop(0)
                status = answer if isinstance(answer, int) else 200
                data = answer if isinstance(answer, bytes) else json.dumps(answer).encode()
                response = io.BytesIO(data)
                response.status = status
                return response

            def close(self):
                pass

        return FakeConnection()

    def check(self, expected, *answers, sha=SHA, timeout=10, base=None):
        self.answers = list(answers)
        args = ['--sha', sha, '--timeout', str(timeout)]
        if base is not None:
            args.extend(['--base', base])
        with patch('sys.stderr', new_callable=io.StringIO) as err, \
                patch('sys.stdout', new_callable=io.StringIO) as out:
            code = pages.main(args)
        message = err.getvalue() + out.getvalue()
        self.assertEqual(code, expected, message)
        self.assertNotIn('only-for-api', message)
        self.assertFalse(self.answers)
        return message

    def test_success_and_isolation(self):
        msg = self.check(0, HEAD, {'workflow_runs': [RUN]}, INDEX, HEAD)
        self.assertIn(SHA, msg)
        args, kwargs = self.git.call_args
        self.assertEqual(args[0], ['git', 'cat-file', 'blob', SHA + ':index.html'])
        self.assertNotIn('GH_TOKEN', kwargs['env'])
        self.assertEqual([r[0] for r in self.requests],
                         ['api.github.com', 'api.github.com', 'autohelfer.github.io', 'api.github.com'])
        for i in (0, 1, 3):
            self.assertEqual(self.requests[i][2]['Authorization'], 'Bearer only-for-api')
        self.assertNotIn('Authorization', self.requests[2][2])
        self.assertTrue(self.requests[2][1].startswith('/autohelfer/index.html?commit=' + SHA))
        self.assertEqual(self.requests[0][1], self.requests[3][1])

    def test_changed_main_before_or_after_download(self):
        other = dict(HEAD, object=dict(HEAD['object'], sha=OTHER))
        self.check(4, other)
        self.check(4, HEAD, {'workflow_runs': [RUN]}, INDEX, other)

    def test_only_dynamic_pages_for_exact_main_commit_qualifies(self):
        wrong = [dict(RUN, head_sha=OTHER), dict(RUN, head_branch='test'),
                 dict(RUN, path='.github/workflows/not-pages.yml'), dict(RUN, event='push')]
        self.check(3, HEAD, {'workflow_runs': wrong})

    def test_newer_failure_overrides_success(self):
        runs = [RUN, dict(RUN, id=51, conclusion='failure')]
        self.assertIn('51', self.check(1, HEAD, {'workflow_runs': runs}))

    def test_pending_then_old_cache_then_success(self):
        waiting = dict(RUN, status='queued', conclusion=None)
        done = {'workflow_runs': [RUN]}
        self.check(0, HEAD, {'workflow_runs': [waiting]}, HEAD, done, INDEX + b' ', HEAD,
                   HEAD, done, INDEX, HEAD, timeout=30)
        paths = [path for host, path, _ in self.requests if host == 'autohelfer.github.io']
        self.assertEqual(len(set(paths)), 2)

    def test_wrong_page_expires_without_confirmation(self):
        msg = self.check(3, HEAD, {'workflow_runs': [RUN]}, b'alte Version', HEAD)
        self.assertIn('index.html', msg)

    def test_changed_assets_and_root_html_without_credentials(self):
        names = (b'index.html\0termin.html\0docs/demo.html\0lib/example.js\0lib/app.css\0'
                 b'lib/pdf/worker.min.mjs\0tools/example.js\0lib/license.txt\0')
        expected = [b'page', b'js', b'css', b'mjs']
        self.git.side_effect = [INDEX, names, *expected]
        self.check(0, HEAD, {'workflow_runs': [RUN]}, INDEX, *expected, HEAD, base=OTHER)
        self.assertEqual(self.git.call_args_list[1].args[0][-3:], [OTHER, SHA, '--'])
        public = [(path.split('?')[0], headers) for host, path, headers in self.requests
                  if host == 'autohelfer.github.io']
        self.assertEqual([path for path, _ in public], [
            '/autohelfer/index.html', '/autohelfer/termin.html', '/autohelfer/lib/example.js',
            '/autohelfer/lib/app.css', '/autohelfer/lib/pdf/worker.min.mjs'])
        self.assertTrue(all('Authorization' not in headers for _, headers in public))

    def test_correct_index_but_stale_script_cannot_pass(self):
        self.git.side_effect = [INDEX, b'lib/app.js\0', b'new']
        msg = self.check(3, HEAD, {'workflow_runs': [RUN]}, INDEX, b'old', HEAD, base=OTHER)
        self.assertIn('lib/app.js', msg)

    def test_invalid_asset_paths_are_rejected_before_any_request(self):
        for path in (b'lib/../file.js', b'lib//file.css', b'lib/%2e%2e/file.js',
                     b'lib/example?x.js', b'lib/dir\\file.js', b'lib/other#file.mjs'):
            self.git.side_effect = [INDEX, path + b'\0']
            self.check(1, base=OTHER)
        self.assertEqual(self.requests, [])

    def test_invalid_or_redirected_responses_never_pass(self):
        for value in (301, 403, 500, b'garbage', {}):
            self.check(1, value)
        self.check(1, HEAD, {'workflow_runs': [RUN]}, 302)

    def test_bad_input_causes_no_request(self):
        self.check(1, sha='main')
        self.check(1, base='main')
        self.check(1, timeout=0)
        self.git.assert_not_called()
        with patch.dict(os.environ, {'GH_TOKEN': ''}):
            self.check(1)
        self.assertEqual(self.requests, [])


if __name__ == '__main__':
    unittest.main()
