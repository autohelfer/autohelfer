"""Kampagnen im bestehenden Verkauf, ausschliesslich lokale synthetische Daten.

Echte Geräte, Mitarbeiterversuche, Mikrofon und Versand werden nicht behauptet.
Die Basisfixture wird mit dem unveränderten Verkaufsstand bytegleich verglichen.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import urllib.request
from uuid import uuid4

import fitz
from playwright.sync_api import expect, sync_playwright

test_root = Path(__file__).resolve().parents[1]
root = Path(os.environ.get('AH_TEST_REPO_ROOT', str(test_root)))
sys.path.insert(0, str(test_root / 'tests/support'))
from campaign_fixture import install_campaign_fixture, PRIVATE_CAMPAIGN_NOTE

artifacts = Path(os.environ.get('TEST_ARTIFACT_DIR', str(root / 'test-results/campaign')))
artifacts.mkdir(parents=True, exist_ok=True)
baseline = Path(os.environ.get('AH_CAMPAIGN_BASELINE', str(root / 'test-results/crm-alltag/campaign-step6/before')))
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
contexts, errors, checks, external = [], [], [], []
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
 !AH_SYNC.outbox.length && !AH_SYNC.pump && !AH_SYNC.fetching && !AH_SYNC.error && !AH_SYNC.conflict"""

try:
    first = server.stdout.readline()
    if not first:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(first)['port'])
    seed = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()

    def raw_rpc(name, args=None, user='admin'):
        request = urllib.request.Request(base + '/__test/rpc',
            data=json.dumps({'name': name, 'args': args or {}}).encode(),
            headers={'content-type': 'application/json', 'x-test-user': seed['users'][user]})
        return json.load(urllib.request.urlopen(request))

    def rpc(name, args=None, user='admin'):
        result = raw_rpc(name, args, user)
        assert not result.get('error'), (name, args, result)
        return result['data']

    plan = install_campaign_fixture(rpc, seed['data'])
    fixture_text = json.dumps(plan, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    assert fixture_text == (baseline / 'fixture.json').read_text(), 'Vorher/Nachher benötigt dieselbe synthetische Datums- und Eingabebasis'
    (artifacts / 'fixture.json').write_text(fixture_text)
    manifest = dict(synthetic=True, fixtureSha256=hashlib.sha256(fixture_text.encode()).hexdigest(),
        sourceCommit=subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip(),
        testCommit=subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=test_root, text=True).strip(),
        serverDay=plan['day'], baseline=str(baseline), views=[], groups=[], externalActions=0,
        limitations=['Gerätesimulation statt echter Geräte', 'Keine Mitarbeiterzeiten gemessen', 'Kein Versand'])

    def campaign(action='list', data=None, group=None, user='admin'):
        args = {'p_action': action, 'p_data': data or {}}
        if group:
            args.update(p_id=group['id'], p_rev=group['rev'])
        if action not in ('list', 'evaluate'):
            args['p_request'] = str(uuid4())
        return rpc('ah_campaign_manage', args, user)

    def no_private(value, context):
        text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
        assert PRIVATE_CAMPAIGN_NOTE not in text, context

    pw = sync_playwright().start()
    try:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
            headless=True, args=['--no-sandbox', '--disable-background-networking'])

        def session(user='admin', width=1440):
            context = browser.new_context(viewport={'width': width, 'height': 950}, locale='de-CH',
                timezone_id='Europe/Zurich', service_workers='block', reduced_motion='reduce')
            contexts.append(context)
            context.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(seed['users'][user]) + ');')
            context.add_init_script("""(()=>{window.testCalls=[];window.testHandoffs=[];window.testPopups=[];
              window.testPopupNull=false;window.open=(url)=>{if(testPopupNull)return null;
                const popup={closed:false,opener:null,close(){this.closed=true},location:{}};
                Object.defineProperty(popup.location,'href',{set(value){testHandoffs.push(String(value))}});
                popup.location.replace=value=>testHandoffs.push(String(value));testPopups.push(popup);return popup;};
              window.SpeechRecognition=window.webkitSpeechRecognition=class{start(){this.onstart?.()}stop(){this.onend?.()}abort(){this.onend?.()}};
            })();""")

            def isolate(route):
                request = route.request
                if request.url.startswith(base + '/'):
                    return route.continue_()
                if request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    return route.fulfill(content_type='text/javascript', body=sdk)
                if request.is_navigation_request() or request.resource_type in ('xhr', 'fetch'):
                    external.append(request.url.split('?')[0])
                return route.abort()

            context.route('**/*', isolate)
            page = context.new_page()
            page.set_default_timeout(10000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(base, wait_until='load')
            page.wait_for_function(ready)
            page.wait_for_function("typeof ahCampaign!=='undefined'")
            page.evaluate("""()=>{const original=ahSyncRpc;ahSyncRpc=function(name,args){const pending=original(name,args);
              if(['ah_campaign_manage','ah_contact_manage'].includes(name)){const call={name,args:structuredClone(args)};testCalls.push(call);
                call.promise=Promise.resolve(pending).then(result=>{call.result=result;return result},error=>{call.error={message:error.message,code:error.code};return null});}
              return pending;};}""")
            return page

        a, b, mechanic = session(), session(), session('pascal', 390)

        def settle(page=a):
            page.evaluate('async()=>{await Promise.all(testCalls.map(c=>c.promise));await ahSyncRefresh();}')
            page.wait_for_function(ready)

        def open_sales(page=a):
            page.evaluate("showPage('verkauf')")
            expect(page.locator('#acu-root')).to_be_visible()
            expect(page.locator('#acu-group')).to_be_visible()

        def reveal(control):
            details = control.locator('xpath=ancestor::details[1]')
            if details.count() and not details.evaluate('(node)=>node.open'):
                details.locator(':scope > summary').click()

        def group_for(page=a):
            id = page.locator('#acu-group').input_value()
            groups = campaign()['groups']
            return next(group for group in groups if group['id'] == id)

        def run_group(page=a):
            count = page.evaluate("testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='evaluate').length")
            page.locator('#acu-run').click()
            page.wait_for_function("n=>testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='evaluate').length>n", arg=count)
            settle(page)
            expect(page.locator('#acu-stats')).to_be_visible()
            assert page.locator('#acu-root [data-acu-select]:checked').count() == 0
            group = group_for(page)
            result = campaign('evaluate', {'channel': page.locator('#acu-channel').input_value()}, group)
            no_private(result, 'Kampagnentreffer und Vorlagengrundlage')
            return group, result

        for user in ('pascal', 'ruben'):
            denied = raw_rpc('ah_campaign_manage', {'p_action': 'list', 'p_data': {}}, user)
            assert denied.get('error') and denied.get('data') is None, denied
        assert not campaign(user='other')['groups']
        mechanic.evaluate('ahCampaign.open()')
        if mechanic.locator('#acu-root').count():
            assert not mechanic.locator('#acu-root').inner_text()
        checks.append('Zielgruppen und konkrete Kontaktvorbereitung sind serverseitig nach Garage, Rolle und Benutzer geschützt')

        open_sales()
        assert a.locator('#acu-root [data-acu-select]:checked').count() == 0
        assert not a.locator('#vs-legacy').evaluate('(details)=>details.open')
        examples = []
        expected_members = ({1: [1, 2], 10: [11], 11: [12]}, {3: [4], 4: [5]}, {5: [6], 6: [7]})
        for number in range(3):
            a.locator('#acu-new').click()
            before_writes = a.evaluate("testCalls.filter(c=>c.name==='ah_campaign_manage'&&['save','draft','archive'].includes(c.args.p_action)).length")
            reveal(a.locator('#acu-example'))
            a.locator('#acu-example').select_option(str(number))
            a.locator('#acu-use-example').click()
            assert a.evaluate("testCalls.filter(c=>c.name==='ah_campaign_manage'&&['save','draft','archive'].includes(c.args.p_action)).length") == before_writes
            group, result = run_group()
            members = {row['customer']: row['vehicleIds'] for row in result['rows']}
            assert members == expected_members[number], (number, result)
            assert result['stats']['persons'] == len(members)
            assert result['stats']['vehicles'] == sum(map(len, members.values()))
            assert all(not row['eligible'] or row['destination'] for row in result['rows'])
            examples.append(group)
            manifest['groups'].append({'definition': group, 'stats': result['stats'], 'members': members})
        assert len(campaign()['groups']) == 3
        checks.append('Drei bewusste Beispielgruppen speichern nur Regeln; Treffer werden neu berechnet und mehrere passende Fahrzeuge je Person gebündelt')

        a.locator('#acu-new').click()
        a.locator('#acu-name').fill('Alle synthetischen Kontakte')
        all_group, all_result = run_group()
        assert all_result['stats']['persons'] == 12 and all_result['stats']['vehicles'] == 13, all_result
        assert all_result['stats']['eligibleContacts'] == 8 and all_result['stats']['excludedContacts'] == 4, all_result
        excluded = {row['customer']: row for row in all_result['excluded']}
        assert set(excluded) == {4, 6, 8, 10}, excluded
        assert any(word in excluded[10]['reason'].lower() for word in ('kontakt', 'abstand'))
        manifest['allCounts'] = all_result['stats']
        for width, height in ((320, 640), (390, 844), (768, 1024), (1024, 768), (1440, 950), (390, 430)):
            a.set_viewport_size({'width': width, 'height': height})
            for theme in ('light', 'dark'):
                a.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
                if height == 430:
                    a.locator('#acu-name').focus()
                    a.keyboard.press('Tab')
                    assert a.evaluate("!!document.activeElement?.closest('#acu-root')")
                    a.locator('#acu-run').scroll_into_view_if_needed()
                    a.locator('#acu-run').click(trial=True)
                metrics = a.locator('#acu-root').evaluate("""r=>({
                  buttons:[...r.querySelectorAll('button')].filter(e=>e.offsetWidth&&e.offsetHeight).length,
                  fields:[...r.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(e=>e.offsetWidth&&e.offsetHeight).length,
                  selected:r.querySelectorAll('[data-acu-select]:checked').length,
                  visiblePersons:r.querySelectorAll('[data-acu-person]').length,
                  overflow:document.documentElement.scrollWidth>innerWidth+1,
                  offenders:[r,...r.querySelectorAll('article,button,label,summary,input,select,textarea')]
                    .filter(e=>{const b=e.getBoundingClientRect();return b.width&&b.height&&(b.left< -1||b.right>innerWidth+1)})
                    .map(e=>e.id||e.className||e.tagName)})""")
                assert not metrics['overflow'] and not metrics['offenders'], (width, height, theme, metrics)
                assert metrics['selected'] == 0 and metrics['visiblePersons'] == 12
                manifest['views'].append({'width': width, 'height': height, 'theme': theme, **metrics})
                a.screenshot(path=str(artifacts / f'verkauf-{width}-{height}-{theme}.png'), animations='disabled')
        a.set_viewport_size({'width': 1440, 'height': 950})
        checks.append('Identische zwölf Personen und dreizehn Fahrzeuge zeigen vier begründete Kontaktausschlüsse; fünf Breiten, hell/dunkel und reduzierte Tastaturhöhe bleiben ohne Überlauf bedienbar')

        assert not errors and not external, (errors, external)
        manifest['checks'] = checks
        (artifacts / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps({'checks': checks, 'groups': manifest['groups'], 'externalActions': 0}, ensure_ascii=False))
        browser.close()
    except Exception:
        for name in ('a', 'b', 'mechanic'):
            page = locals().get(name)
            if page is not None:
                try:
                    trace = page.evaluate("()=>({calls:testCalls.map(({promise,...c})=>c),text:document.getElementById('acu-root')?.innerText,sync:{phase:AH_SYNC.phase,error:AH_SYNC.error,conflict:AH_SYNC.conflict}})")
                    (artifacts / ('fehler-' + name + '.json')).write_text(json.dumps(trace, ensure_ascii=False, indent=2) + '\n')
                    page.screenshot(path=str(artifacts / ('fehler-' + name + '.png')), animations='disabled')
                except Exception:
                    pass
        raise
    finally:
        pw.stop()
finally:
    for context in contexts:
        try:
            context.close()
        except Exception:
            pass
    server.terminate()
    server.wait(timeout=15)
