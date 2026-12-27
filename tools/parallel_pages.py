"""Nach einer separat freigegebenen Auslieferung GitHub Pages nur lesend prüfen."""

import argparse
from http.client import HTTPSConnection, HTTPException
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
REPO = '/repos/autohelfer/autohelfer'
API = 'api.github.com'
SITE = 'autohelfer.github.io'
COMPONENT = re.compile(r'[A-Za-z0-9_-][A-Za-z0-9_.-]*')
PAGES = 'dynamic/pages/pages-build-deployment'
SHA = re.compile('[0-9a-f]{40}')


class VerificationError(Exception):
    """Die Auslieferung ist nicht bestätigt."""


class MainChanged(VerificationError):
    """Eine andere Fassung steht auf main."""


class Deadline(VerificationError):
    """Innerhalb der Frist kam keine Bestätigung."""


def git(*args):
    env = {k: v for k, v in os.environ.items() if k not in ('GH_TOKEN', 'GITHUB_TOKEN')}
    env.update(GIT_NO_REPLACE_OBJECTS='1', GIT_NO_LAZY_FETCH='1')
    try:
        return subprocess.check_output(
            ['git', *args], cwd=ROOT,
            env=env, stderr=subprocess.DEVNULL, timeout=20)
    except (subprocess.SubprocessError, OSError) as exc:
        raise VerificationError('Die lokalen Git-Objekte sind nicht vollständig lesbar.') from exc


def candidate(sha, base=None):
    if not SHA.fullmatch(sha) or (base is not None and not SHA.fullmatch(base)):
        raise VerificationError('Vollständige Commit-ID mit 40 Hexadezimalstellen erwartet.')
    files = {'index.html': git('cat-file', 'blob', sha + ':index.html')}
    if not files['index.html']:
        raise VerificationError('index.html des Kandidaten ist leer.')
    if base is not None:
        changed = git('diff', '--name-only', '-z', '--no-renames', '--no-ext-diff',
                      '--no-textconv', '--diff-filter=AMT', base, sha, '--')
        for raw in changed.split(b'\0'):
            name = raw.decode('utf-8', errors='replace')
            if name in files:
                continue
            html = '/' not in name and name.lower().endswith('.html')
            asset = name.startswith('lib/') and name.lower().endswith(('.js', '.css', '.mjs'))
            if html or asset:
                if not all(COMPONENT.fullmatch(part) for part in name.split('/')):
                    raise VerificationError('Unzulässiger Dateipfad für die Pages-Prüfung.')
                files[name] = git('cat-file', 'blob', sha + ':' + name)
    return files


def remaining(end, reason):
    seconds = end - time.monotonic()
    if seconds <= 0:
        raise Deadline(reason)
    return seconds


def read(host, path, end):
    # Zwei getrennte HTTPS-Verbindungen. Keine Weiterleitungen oder URL aus der Antwort.
    headers = {'User-Agent': 'autohelfer-pages-check', 'Cache-Control': 'no-cache'}
    if host == API:
        token = os.environ.get('GH_TOKEN', '')
        if not re.fullmatch('[A-Za-z0-9_.-]+', token):
            raise VerificationError('Lesetoken GH_TOKEN fehlt oder ist ungültig.')
        headers.update(Authorization='Bearer ' + token, Accept='application/vnd.github+json')
    elif host != SITE:
        raise VerificationError('Unbekannter Zielhost.')
    reason = f'Antwort von {host} ausstehend.'
    conn = HTTPSConnection(host, timeout=min(20, remaining(end, reason)))
    try:
        conn.request('GET', path, headers=headers)
        response = conn.getresponse()
        if response.status != 200:
            raise VerificationError(f'{host} meldet HTTP {response.status}.')
        data = response.read(16_777_217)
        if len(data) > 16_777_216:
            raise VerificationError(f'Antwort von {host} zu gross.')
    except TimeoutError as exc:
        raise Deadline(reason) from exc
    except (OSError, HTTPException) as exc:
        raise VerificationError(f'{host} nicht erreichbar.') from exc
    finally:
        conn.close()
    remaining(end, reason)
    return data


def api(path, end):
    try:
        value = json.loads(read(API, REPO + path, end))
    except (ValueError, UnicodeError) as exc:
        raise VerificationError('Ungültige JSON-Antwort von GitHub.') from exc
    if not isinstance(value, dict):
        raise VerificationError('Unerwartete GitHub-Antwort.')
    return value


def check_main(sha, end):
    ref = api('/git/ref/heads/main', end)
    obj = ref.get('object')
    if (ref.get('ref') != 'refs/heads/main' or not isinstance(obj, dict)
            or obj.get('type') != 'commit' or not SHA.fullmatch(str(obj.get('sha')))):
        raise VerificationError('main ist nicht eindeutig lesbar.')
    if obj['sha'] != sha:
        raise MainChanged(f"main steht auf {obj['sha']} statt auf {sha}.")


def pages_run(sha, end):
    data = api(f'/actions/runs?branch=main&head_sha={sha}&per_page=100', end)
    runs = data.get('workflow_runs')
    if not isinstance(runs, list):
        raise VerificationError('Liste der Actions-Läufe fehlt.')
    matches = [r for r in runs if isinstance(r, dict) and r.get('event') == 'dynamic'
               and r.get('path') == PAGES and r.get('head_branch') == 'main'
               and r.get('head_sha') == sha]
    if not matches:
        return None
    if any(type(r.get('id')) is not int or r['id'] <= 0 for r in matches):
        raise VerificationError('Ungültige Pages-Laufnummer.')
    run = max(matches, key=lambda r: r['id'])
    if run.get('status') != 'completed':
        return None
    if run.get('conclusion') != 'success':
        raise VerificationError(f"Pages-Lauf {run['id']} ohne Erfolg beendet.")
    return run['id']


def verify(sha, timeout, base=None):
    if not 1 <= timeout <= 3600:
        raise VerificationError('Die Prüfzeit muss zwischen 1 und 3600 Sekunden liegen.')
    end = time.monotonic() + timeout
    expected = candidate(sha, base)
    while True:
        check_main(sha, end)
        run = pages_run(sha, end)
        reason = 'Noch kein abgeschlossener Pages-Lauf für die erwartete Commit-ID.'
        if run:
            mismatch = None
            for name, data in expected.items():
                path = f'/autohelfer/{name}?commit={sha}&check={secrets.token_hex(12)}'
                if read(SITE, path, end) != data:
                    mismatch = name
                    break
            check_main(sha, end)
            if mismatch is None:
                return run
            reason = f'Pages-Lauf {run} erfolgreich, ausgelieferte Datei {mismatch} weicht noch ab.'
        time.sleep(min(10, remaining(end, reason)))
        remaining(end, reason)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sha', required=True)
    parser.add_argument('--base', help='Ausgangscommit für geänderte HTML-, JS-, MJS- und CSS-Dateien')
    parser.add_argument('--timeout', type=int, default=600)
    args = parser.parse_args(argv)
    try:
        run = verify(args.sha, args.timeout, args.base)
    except MainChanged as exc:
        print('Andere Version auf main.', exc, file=sys.stderr)
        return 4
    except Deadline as exc:
        print('Zeitüberschreitung.', exc, file=sys.stderr)
        return 3
    except VerificationError as exc:
        print('Prüfung fehlgeschlagen.', exc, file=sys.stderr)
        return 1
    print(f'Bestätigt für {args.sha}. Pages-Lauf {run} erfolgreich, geprüfte Dateien stimmen überein.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
