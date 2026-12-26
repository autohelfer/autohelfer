"""Kampagnen im bestehenden Verkauf, ausschliesslich lokale synthetische Daten.

Echte Geräte, Mitarbeiterversuche, Mikrofon und Versand werden nicht behauptet.
Die Basisfixture wird mit dem unveränderten Verkaufsstand bytegleich verglichen.
"""
import hashlib
import json
import os
from datetime import date, timedelta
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
    day = date.fromisoformat(plan['day'])
    at = lambda n: (day + timedelta(days=n)).isoformat()
    fixture_text = json.dumps(plan, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    baseline_available = (baseline / 'fixture.json').is_file()
    if baseline_available:
        assert fixture_text == (baseline / 'fixture.json').read_text(), 'Vorher/Nachher benötigt dieselbe synthetische Datums- und Eingabebasis'
    (artifacts / 'fixture.json').write_text(fixture_text)
    manifest = dict(synthetic=True, fixtureSha256=hashlib.sha256(fixture_text.encode()).hexdigest(),
        sourceCommit=subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip(),
        testCommit=subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=test_root, text=True).strip(),
        serverDay=plan['day'], baseline=str(baseline), baselineAvailable=baseline_available, views=[], groups=[], externalActions=0,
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
        assert all(secret not in text for secret in (PRIVATE_CAMPAIGN_NOTE, '12345.67', '12’345.67', "12'345.67")), context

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

        def choose_group(group, page=a):
            count = page.evaluate("testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='evaluate').length")
            page.locator('#acu-group').select_option(group['id'])
            if page.locator('#acu-guard').is_visible():
                page.locator('#acu-guard-discard').click()
            page.wait_for_function("n=>testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='evaluate').length>n", arg=count)
            settle(page)
            group = group_for(page)
            return group, campaign('evaluate', {'channel': page.locator('#acu-channel').input_value()}, group)

        def common_change(kind, id, values):
            b.evaluate("""async({kind,id,values})=>{await ahSyncRefresh();const row=db[kind].find(r=>r.id===id);
              Object.assign(row,values);if(saveDb()===false)throw Error('Lokale Änderung nicht gespeichert');await ahSyncFlush();}
            """, {'kind': kind, 'id': id, 'values': values})
            b.wait_for_function(ready)

        rule_labels = {'vehicle.brand': 'Marke', 'vehicle.model': 'Modell', 'vehicle.ageYears': 'Fahrzeugalter in Jahren',
            'vehicle.km': 'Kilometerstand', 'customer.city': 'Ort'}

        def add_rule(field, op, value=None, bucket='all'):
            a.locator('#acu-filter-toggle').click()
            a.locator('#acu-add-field').select_option(field)
            a.locator('#acu-add').click()
            condition = a.locator('[data-acu-condition]').filter(has=a.get_by_text(rule_labels[field], exact=True))
            condition.locator('[data-acu-op]').select_option(op)
            if op != 'is_unknown':
                control = condition.locator('[data-acu-value]')
                if isinstance(value, bool):
                    control.select_option(str(value).lower())
                elif isinstance(value, list) and op == 'between':
                    for index, entry in enumerate(value):
                        control.nth(index).fill(str(entry))
                else:
                    control.fill(', '.join(map(str, value)) if isinstance(value, list) else str(value))
            else:
                assert condition.locator('[data-acu-value]').count() == 0
            if bucket != 'all':
                condition.locator('[data-acu-bucket]').select_option(bucket)

        def new_rules(name, rules):
            a.locator('#acu-new').click()
            if a.locator('#acu-guard').is_visible():
                a.locator('#acu-guard-discard').click()
            a.locator('#acu-name').fill(name)
            for field, op, value, bucket in rules:
                add_rule(field, op, value, bucket)
            return run_group()

        def contact_state():
            return rpc('ah_contact_manage', {'p_action': 'read', 'p_data': {}})

        def proposal(id):
            return next(p for p in contact_state()['proposals'] if p['id'] == id)

        def review_row(p, page=a):
            return page.locator('#acr-dialog [data-acr-id="' + p['id'] + '"]')

        def wait_proposals(ids, status, page=a):
            page.wait_for_function("""async({ids,status})=>{const s=await ahSyncRpc('ah_contact_manage',{p_action:'read',p_data:{}});
              return ids.every(id=>s.proposals.some(p=>p.id===id&&p.status===status));}""", arg={'ids': ids, 'status': status}, polling=100)
            page.evaluate('ahContact.sync(true)')

        def contact_log(p):
            profile = rpc('ah_sales_read', {'p_key': 'a:' + str(p['customer'])}).get('a:' + str(p['customer']), {})
            return [entry for entry in profile.get('data', {}).get('log', []) if entry.get('contactReviewId') == p['id']]

        def corrected_text(customer, page=a):
            control = page.locator('[data-acu-text="' + str(customer) + '"]')
            reveal(control)
            text = control.input_value().replace('{Garage}', 'Synthetische Testgarage')
            control.fill(text)
            return text

        def prepare_selected(customers, page=a):
            count = page.evaluate("testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='draft').length")
            for customer in customers:
                page.locator('[data-acu-select="' + str(customer) + '"]').check()
            page.locator('#acu-prepare').click()
            page.wait_for_function("n=>testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='draft').length>n", arg=count)
            settle(page)
            expect(page.locator('#acr-dialog')).to_be_visible()
            result = page.evaluate("testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='draft').at(-1).result")
            assert result and len(result['proposals']) == len(customers), result
            pending = result['proposals']
            assert {p['customer'] for p in pending} == set(customers)
            current = campaign('evaluate', {'channel': page.locator('#acu-channel').input_value()}, group_for(page))
            for p in pending:
                expected = next(row['vehicleIds'] for row in current['rows'] if row['customer'] == p['customer'])
                displayed = p.get('reviewBasis', {}).get('campaign', {}).get('vehicles', [])
                assert {row['vehicle'] for row in displayed} == set(expected), (p, expected)
                assert all('facts' not in row and 'ownerBasis' not in row for row in displayed), displayed
                for vehicle in expected:
                    expect(review_row(p, page)).to_contain_text(next(f['kennzeichen'] for f in plan['fahrzeuge'] if f['id'] == vehicle))
                expect(review_row(p, page)).to_contain_text({'de': 'Deutsch', 'fr': 'Français', 'it': 'Italiano'}[p['language']])
            shown = page.locator('#acr-dialog [data-acr-id]').evaluate_all('(rows)=>rows.map(row=>row.dataset.acrId)')
            assert set(shown) == {p['id'] for p in pending}, (shown, pending)
            assert page.locator('#acr-dialog [data-acr-select]:checked').count() == 0
            expect(page.locator('#acr-reviewed')).not_to_be_checked()
            return pending

        def approve_selected(pending, page=a):
            for p in pending:
                review_row(p, page).locator('[data-acr-select]').check()
            page.locator('#acr-reviewed').check()
            page.locator('#acr-approve').click()
            wait_proposals([p['id'] for p in pending], 'approved', page)
            return [proposal(p['id']) for p in pending]

        def block_claim(p, reason, page=a):
            before = sum(len(x.evaluate('testHandoffs')) for x in (a, b))
            result = page.evaluate("""async p=>{try{return {ticket:await ahContact.claimApproved(p)}}catch(e){return {error:e.message}}}""", p)
            assert result.get('error') and not result.get('ticket'), (reason, result)
            current = proposal(p['id'])
            assert not current.get('claim') and current['status'] not in ('claimed', 'confirmed'), (reason, current)
            assert sum(len(x.evaluate('testHandoffs')) for x in (a, b)) == before, reason
            assert not contact_log(p), reason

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
                    reveal(a.locator('#acu-name'))
                    a.locator('#acu-name').focus()
                    a.keyboard.press('Tab')
                    assert a.evaluate("!!document.activeElement?.closest('#acu-root')")
                    a.locator('#acu-run').scroll_into_view_if_needed()
                    a.locator('#acu-run').click(trial=True)
                metrics = a.locator('#acu-root').evaluate("""r=>({
                  buttons:[...r.querySelectorAll('button')].filter(e=>e.checkVisibility()&&e.offsetWidth&&e.offsetHeight).length,
                  fields:[...r.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(e=>e.checkVisibility()&&e.offsetWidth&&e.offsetHeight).length,
                  selected:r.querySelectorAll('[data-acu-select]:checked').length,
                  visiblePersons:r.querySelectorAll('[data-acu-person]').length,
                  overflow:document.documentElement.scrollWidth>innerWidth+1,
                  offenders:[r,...r.querySelectorAll('article,button,label,summary,input,select,textarea')]
                    .filter(e=>{const b=e.getBoundingClientRect();return e.checkVisibility()&&b.width&&b.height&&(b.left< -1||b.right>innerWidth+1)})
                    .map(e=>e.id||e.className||e.tagName)})""")
                assert not metrics['overflow'] and not metrics['offenders'], (width, height, theme, metrics)
                assert metrics['selected'] == 0 and metrics['visiblePersons'] == 12
                manifest['views'].append({'width': width, 'height': height, 'theme': theme, **metrics})
                a.screenshot(path=str(artifacts / f'verkauf-{width}-{height}-{theme}.png'), animations='disabled')
        a.set_viewport_size({'width': 1440, 'height': 950})
        checks.append('Identische zwölf Personen und dreizehn Fahrzeuge zeigen vier begründete Kontaktausschlüsse; fünf Breiten, hell/dunkel und reduzierte Tastaturhöhe bleiben ohne Überlauf bedienbar')

        common_change('fahrzeuge', 1, {'km': 120000})
        common_change('fahrzeuge', 2, {'km': 210000})
        a.evaluate('ahSyncRefresh()')
        _, same_car = new_rules('Alter UND Kilometer am selben Fahrzeug', [
            ('vehicle.ageYears', 'gte', 12, 'all'), ('vehicle.km', 'gte', 180000, 'all')])
        assert {r['customer']: r['vehicleIds'] for r in same_car['rows']} == {5: [6]}, same_car
        assert 1 not in [r['customer'] for r in same_car['rows']], 'Altes Auto und anderes Auto mit hohen Kilometern dürfen nicht zusammengezählt werden'
        _, logic = new_rules('Ort UND eine Fahrzeugbedingung mit Ausschluss', [
            ('customer.city', 'eq', 'Basel', 'all'), ('vehicle.brand', 'eq', 'VW', 'any'),
            ('vehicle.km', 'gte', 180000, 'any'), ('vehicle.model', 'eq', 'Golf', 'exclude')])
        assert {r['customer']: r['vehicleIds'] for r in logic['rows']} == {1: [2], 4: [5]}, logic
        assert 'Golf' not in a.locator('#acu-people').inner_text()
        unknown_group, unknown = new_rules('Unbekannte Kilometer ausdrücklich prüfen', [
            ('vehicle.km', 'is_unknown', None, 'all')])
        assert {r['customer']: r['vehicleIds'] for r in unknown['rows']} == {7: [8], 8: [9]}, unknown
        assert not next(r for r in unknown['rows'] if r['customer'] == 8)['eligible']
        common_change('fahrzeuge', 1, {'km': plan['fahrzeuge'][0]['km']})
        common_change('fahrzeuge', 2, {'km': plan['fahrzeuge'][1]['km']})
        all_group, all_result = choose_group(all_group)
        assert all_result['stats'] == manifest['allCounts']
        checks.append('UND, ODER und Ausschlüsse bleiben am selben Fahrzeug; fehlende Kilometer werden ausdrücklich gesucht und nie als bekannte Werte ergänzt')

        for customer, language in ((1, 'de'), (2, 'fr'), (3, 'it')):
            control = a.locator('[data-acu-text="' + str(customer) + '"]')
            reveal(control)
            expect(a.locator('[data-acu-language="' + str(customer) + '"]')).to_have_value(language)
            expect(a.locator('[data-acu-language="' + str(customer) + '"]')).to_be_disabled()
            no_private(control.input_value(), 'persönliche WhatsApp-Vorschau')
        a.locator('#acu-channel').select_option('mail')
        assert a.locator('#acu-root [data-acu-select]:checked').count() == 0
        all_group, mail_result = run_group()
        assert mail_result['stats']['persons'] == 12 and mail_result['stats']['vehicles'] == 13
        texts = {customer: corrected_text(customer) for customer in (1, 2, 3)}
        assert texts[1].count('Anna Beispiel') == 1 and 'Golf' in texts[1] and 'Yaris' in texts[1]
        assert 'Nous vous conseillons' in texts[2] and 'Siamo a disposizione' in texts[3]
        for customer in (1, 2, 3):
            no_private(a.locator('[data-acu-subject="' + str(customer) + '"]').input_value(), 'persönlicher E-Mail-Betreff')
        a.locator('[data-acu-text="1"]').fill('{NichtBekannt}\n' + texts[1])
        a.locator('[data-acu-select="1"]').check()
        expect(a.locator('#acu-prepare')).to_be_disabled()
        expect(a.locator('[data-acu-problem="1"]')).to_contain_text('Platzhalter')
        assert not a.evaluate("testCalls.some(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='draft')")
        a.locator('[data-acu-text="1"]').fill(texts[1])
        a.locator('[data-acu-select="1"]').uncheck()
        pending = prepare_selected([1, 2, 3])
        assert all(p['status'] == 'draft' for p in pending)
        assert not a.evaluate("testCalls.some(c=>c.name==='ah_contact_manage'&&['approve','claim','confirm'].includes(c.args.p_action))")
        assert not a.evaluate('testHandoffs')
        a.locator('#acr-close').click()
        for customer in (1, 2, 3):
            expect(a.locator('[data-acu-text="' + str(customer) + '"]')).to_have_attribute('readonly', '')
            expect(a.locator('[data-acu-reset-person="' + str(customer) + '"]')).to_be_disabled()
        a.locator('#acu-contact').click()
        expect(a.locator('#acr-reviewed')).not_to_be_checked()
        approved = approve_selected(pending)
        checks.append('Drei Kundensprachen und beide Kanäle führen in bearbeitbare Vorschauen; fehlende Platzhalter sperren, Auswahl bleibt bewusst und Kontaktvorschläge brauchen eine getrennte konkrete Admin-Freigabe')

        by_customer = {p['customer']: p for p in approved}
        consent = next(c for c in contact_state()['consents'] if c['customer'] == 3 and c['purpose'] == 'marketing' and c['channel'] == 'mail')
        b.evaluate("args=>ahSyncRpc('ah_contact_manage',args)", {'p_action': 'consent',
            'p_id': consent['id'], 'p_rev': consent['rev'], 'p_request': str(uuid4()),
            'p_data': {'customer': 3, 'purpose': 'marketing', 'channel': 'mail', 'state': 'stop',
                'dest': 'kampagne03@example.test', 'source': 'Bewusste synthetische Abmeldung auf Gerät B', 'attested': True}})
        block_claim(by_customer[3], 'Zwischenzeitliche Abmeldung nach Freigabe')
        french = by_customer[2]
        for page in (a, b):
            page.evaluate('async ids=>{await ahContact.sync(true);await ahContact.open({ids});}', [french['id']])
            expect(review_row(french, page).locator('[data-acr-action=claim]')).to_be_visible()
        for page in (a, b):
            page.evaluate("id=>document.querySelector('#acr-dialog [data-acr-id=\"'+id+'\"] [data-acr-action=claim]')?.click()", french['id'])
        wait_proposals([french['id']], 'claimed')
        for page in (a, b):
            settle(page)
        opened = [(page, url) for page in (a, b) for url in page.evaluate('testHandoffs')]
        assert len(opened) == 1 and opened[0][1].startswith('mailto:kampagne02@example.test?'), opened
        winner = opened[0][0]
        no_private(opened[0][1], 'simulierte kanonische E-Mail-Übergabe')
        assert not contact_log(french), 'Ein geöffneter App-Entwurf ist kein tatsächlicher Kontakt'
        sent = review_row(french, winner).locator('[data-acr-sent]')
        expect(sent).not_to_be_checked()
        review_row(french, winner).locator('[data-acr-action=confirm]').evaluate('(button)=>button.click()')
        settle(winner)
        assert not contact_log(french)
        sent.check()
        review_row(french, winner).locator('[data-acr-action=confirm]').click()
        wait_proposals([french['id']], 'confirmed', winner)
        assert len(contact_log(french)) == 1
        winner.evaluate('p=>ahContact.confirm(p)', proposal(french['id']))
        assert len(contact_log(french)) == 1
        for page in (a, b):
            page.locator('#acr-close').click()
        checks.append('Abmeldung nach Freigabe sperrt jede Übergabe; zwei getrennte Browser erhalten zusammen nur einen kanonischen App-Entwurf, erst die bewusste Versandbestätigung protokolliert einmaligen Kontakt')

        winter_group, winter = choose_group(examples[0])
        assert all(not row['eligible'] for row in winter['rows']), 'Marketingnachweise dürfen betriebliche Termineinladungen nicht freigeben'
        for customer in (1, 2, 10, 11):
            person = next(k for k in plan['kunden'] if k['id'] == customer)
            for channel, destination in (('wa', '41' + person['mobile'].replace(' ', '')[1:]), ('mail', person['email'])):
                rpc('ah_contact_manage', {'p_action': 'consent', 'p_rev': 0, 'p_request': str(uuid4()),
                    'p_data': {'customer': customer, 'purpose': 'appointment_invite', 'channel': channel,
                        'state': 'ok', 'dest': destination, 'source': 'Separater synthetischer betrieblicher Nachweis', 'attested': True}})
        dues = {}
        for tire in plan['tires']:
            result = rpc('ah_contact_manage', {'p_action': 'due', 'p_rev': 0, 'p_request': str(uuid4()),
                'p_data': {'customer': tire['kundeId'], 'vehicle': tire['fahrzeugId'], 'topic': 'wheels',
                    'setId': tire['id'], 'state': 'date', 'due': at(-1), 'source': 'manual', 'attested': True}})
            dues[tire['fahrzeugId']] = result['due']
        rpc('ah_contact_manage', {'p_action': 'daily', 'p_data': {}})
        winter_group, winter = run_group()
        assert next(row for row in winter['rows'] if row['customer'] == 1)['vehicleIds'] == [1, 2]
        assert next(row for row in winter['rows'] if row['customer'] == 10)['eligible'], 'Früheres Marketing und eine andere gebuchte Arbeit sperren die betriebliche Einladung nicht pauschal'
        corrected_text(1)
        winter_pending = prepare_selected([1])
        target = a.evaluate("testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='draft').at(-1).args.p_data.targets[0]")
        assert {(case['vehicle'], case['setId']) for case in target['cases']} == {(1, 101), (2, 102)}
        assert all(case['dueId'] == dues[case['vehicle']]['id'] and case['due'] == at(-1) for case in target['cases'])
        winter_approved, = approve_selected(winter_pending)
        allocation = rpc('ah_workshop_reserve_ids', {'p_size': 4, 'p_request_id': str(uuid4())})
        booked = dict(id=allocation['a']['next'], kundeId=1, fahrzeugId=2, datum=at(7), abholDatum=at(7),
            ankunft='14:00', abholung='15:00', status='geplant', beschreibung='Radwechsel mit eingelagertem Satz',
            mechanikerName='Pascal Runser', geplantH=0.75, positionen=[], material=[], diverses=[],
            checkliste=[], zeiterfassung=[], mechNotizen='', mechFotos=[], kosten=0,
            reifenPlan={'version': 1, 'source': 'stock', 'setId': 102, 'season': 'winter', 'kind': 'komplett', 'balance': False})
        b.evaluate("""async job=>{await ahSyncRefresh();db.auftraege.push(job);
          if(saveDb()===false)throw Error('Lokale Buchung nicht gespeichert');await ahSyncFlush();}""", booked)
        b.wait_for_function(ready)
        block_claim(winter_approved, 'Passende Buchung des zweiten Fahrzeugs nach Admin-Freigabe')
        assert not any(p['purpose'] == 'appointment_reminder' for p in contact_state()['proposals'])
        fresh_winter = campaign('evaluate', {'channel': 'mail'}, winter_group)
        assert next(row for row in fresh_winter['rows'] if row['customer'] == 1)['vehicleIds'] == [1]
        a.locator('#acr-close').click()
        a.locator('#acu-channel').select_option('wa')
        winter_group, winter = run_group()
        corrected_text(11)
        phone_pending = prepare_selected([11])
        phone_approved, = approve_selected(phone_pending)
        common_change('kunden', 11, {'mobile': '079 000 07 99'})
        block_claim(phone_approved, 'Geänderte Nummer nach Freigabe')
        a.locator('#acr-close').click()
        checks.append('Betriebliche Einladung braucht eigene Zweckberechtigung und genaue Fälligkeit/Radsätze; eine Buchung am zweiten Gerät oder geänderte Nummer stoppt die gesamte alte Freigabe ohne Ersatznachricht')

        all_group, _ = choose_group(all_group)
        corrected_text(12)
        popup_pending = prepare_selected([12])
        popup_approved, = approve_selected(popup_pending)
        claims_before = a.evaluate("testCalls.filter(c=>c.name==='ah_contact_manage'&&c.args.p_action==='claim').length")
        a.evaluate('testPopupNull=true')
        review_row(popup_approved).locator('[data-acr-action=claim]').click()
        assert a.evaluate("testCalls.filter(c=>c.name==='ah_contact_manage'&&c.args.p_action==='claim').length") == claims_before
        assert proposal(popup_approved['id'])['status'] == 'approved'
        a.evaluate('testPopupNull=false')
        definition = {key: value for key, value in all_group.items()
            if key in ('version', 'name', 'purpose', 'topic', 'rules', 'sort', 'archived')}
        definition['name'] = 'Auf Gerät B bewusst geänderte Zielgruppe'
        b.evaluate("args=>ahSyncRpc('ah_campaign_manage',args)", {'p_action': 'save', 'p_id': all_group['id'],
            'p_rev': all_group['rev'], 'p_data': definition, 'p_request': str(uuid4())})
        block_claim(popup_approved, 'Gespeicherte Gruppenrevision nach Freigabe geändert')
        a.locator('#acr-close').click()
        owner_group, _ = new_rules('Aktuellen Halter vor jeder Übergabe prüfen', [])
        corrected_text(9)
        owner_pending = prepare_selected([9])
        owner_approved, = approve_selected(owner_pending)
        owner_before = rpc('ah_vehicle_history', {'p_action': 'read', 'p_vehicle': 10})['ownerRev']
        common_change('fahrzeuge', 10, {'kundeId': 12})
        common_change('fahrzeuge', 10, {'kundeId': 9})
        owner_after = rpc('ah_vehicle_history', {'p_action': 'read', 'p_vehicle': 10})['ownerRev']
        assert owner_after > owner_before
        block_claim(owner_approved, 'Halterwechsel A→B→A nach Freigabe')
        a.locator('#acr-close').click()
        checks.append('Fehlendes Popup erzeugt keinen Claim; geänderte Regeln und Halterwechsel A→B→A entwerten die alte konkrete Freigabe ohne externe Übergabe')

        reveal(a.locator('#acu-name'))
        a.locator('#acu-name').fill('Eigener ungespeicherter Kampagnenentwurf')
        remote = {key: value for key, value in owner_group.items()
            if key in ('version', 'name', 'purpose', 'topic', 'rules', 'sort', 'archived')}
        remote['name'] = 'Neuere Fassung des zweiten Geräts'
        b.evaluate("args=>ahSyncRpc('ah_campaign_manage',args)", {'p_action': 'save', 'p_id': owner_group['id'],
            'p_rev': owner_group['rev'], 'p_data': remote, 'p_request': str(uuid4())})
        a.locator('#acu-run').click()
        settle()
        expect(a.locator('#acu-conflict')).to_be_visible()
        expect(a.locator('#acu-name')).to_have_value('Eigener ungespeicherter Kampagnenentwurf')
        a.locator('#acu-run').evaluate('(button)=>button.click()')
        settle()
        latest = next(g for g in campaign()['groups'] if g['id'] == owner_group['id'])
        assert latest['name'] == remote['name']
        expect(a.locator('#acu-name')).to_have_value('Eigener ungespeicherter Kampagnenentwurf')
        checks.append('Ein Konflikt erhält eigene Regeln und Texte; auch ein zweites Speichern überschreibt die neuere Fassung des anderen Geräts nicht')

        for user in ('admin', 'pascal', 'ruben'):
            no_private(rpc('ah_workshop_snapshot', user=user), 'gemeinsamer Stand nach Kampagnennutzung')
        denied_export = raw_rpc('ah_garage_archive', user='pascal')
        assert denied_export.get('error') and denied_export.get('data') is None
        for page in (a, b, mechanic):
            stored = page.evaluate("[localStorage,sessionStorage].flatMap(s=>Object.keys(s).map(k=>s.getItem(k)))")
            assert not any(PRIVATE_CAMPAIGN_NOTE in str(entry) for entry in stored)
        common_change('kunden', 7, {'vorname': '', 'nachname': '', 'firma': ''})
        current_all = next(g for g in campaign()['groups'] if g['id'] == all_group['id'])
        unnamed = next(row for row in campaign('evaluate', {'channel': 'wa'}, current_all)['rows'] if row['customer'] == 7)
        assert not unnamed['eligible'] and any(word in unnamed['reason'].lower() for word in ('anrede', 'name'))
        common_change('auftraege', 4, {'positionen': [dict(typ='arbeit', beschreibung='Synthetische Diagnose', menge=1, preis=100, rabatt=0, priceKnown=True)]})
        job = next(job for job in rpc('ah_workshop_snapshot')['data']['auftraege'] if job['id'] == 4)
        token = uuid4().hex + uuid4().hex
        rpc('ah_approval_manage', {'p_action': 'create', 'p_job': 4, 'p_data': {'company': 'Synthetische Testgarage', 'token': token, 'vat': 8.1,
            'basis': {key: job.get(key) for key in ('kundeId', 'fahrzeugId', 'beschreibung', 'positionen', 'material', 'diverses')},
            'preview': {'company': 'Synthetische Testgarage', 'lines': [dict(label='Synthetische Diagnose', qty=1, price=100, discount=0, amount=100)], 'net': 100, 'vat': 8.1, 'tax': 8.1, 'total': 108.1}}})
        no_private(rpc('ah_approval_customer', {'p_token': token, 'p_choice': 'read'}, 'other'), 'öffentlicher Kundenfreigabelink')
        guest_context = browser.new_context(viewport={'width': 390, 'height': 844}, locale='de-CH')
        contexts.append(guest_context)
        def guest_route(route):
            request = route.request
            if request.url.startswith(base + '/freigabe.html'):
                return route.continue_()
            if request.url.endswith('/rest/v1/rpc/ah_approval_customer'):
                data = raw_rpc('ah_approval_customer', request.post_data_json, 'other')
                assert not data.get('error'), data
                return route.fulfill(json=data['data'], headers={'access-control-allow-origin': '*'})
            return route.abort()
        guest_context.route('**/*', guest_route)
        guest = guest_context.new_page()
        guest.goto(base + '/freigabe.html#' + token)
        expect(guest.get_by_text('Arbeiten prüfen')).to_be_visible()
        no_private(guest.locator('body').inner_text(), 'öffentliche Kundenvorschau')
        guest.pdf(path=str(artifacts / 'kundenfreigabe.pdf'), format='A4')
        pdf_text = ''.join(page.get_text() for page in fitz.open(artifacts / 'kundenfreigabe.pdf'))
        assert 'Synthetische Diagnose' in pdf_text
        no_private(pdf_text, 'Kunden-PDF nach Kampagnenauswahl')
        guest.screenshot(path=str(artifacts / 'kundenfreigabe-390.png'), animations='disabled')
        guest_context.close()
        checks.append('Fehlende Anrede bleibt gesperrt; gemeinsame Daten, öffentliche Kundenvorschau/PDF und fremde Exportrollen erhalten keine privaten Garantienotizen oder Einkaufspreise')

        delay_list = """()=>{const original=ahSyncRpc;testDelayHeld=false;testDelayRelease=null;
          ahSyncRpc=function(name,args){if(name==='ah_campaign_manage'&&args.p_action==='list'&&!testDelayHeld){
            ahSyncRpc=original;
            // Erst die fertig gelesene Antwort festhalten. Der Epochwechsel darf
            // nicht schon den RPC selbst abbrechen, bevor der UI-Test beginnt.
            return original(name,args).then(data=>new Promise(resolve=>{
              testDelayRelease=()=>resolve(data);testDelayHeld=true;
            }));}return original(name,args);};testLateOpen=ahCampaign.open();}"""
        for label, change in {'rolle': "CURRENT_PROFILE.rolle='mechaniker'", 'benutzer': "AH_SYNC.actor='synthetischer-anderer-benutzer'",
                'garage': "AH_SYNC.garage='synthetische-andere-garage'", 'epoch': 'AH_SYNC.epoch++', 'betriebsart': "document.documentElement.dataset.m51='live'"}.items():
            probe = session()
            probe.evaluate(delay_list)
            probe.wait_for_function('testDelayHeld')
            probe.evaluate(change)
            probe.wait_for_function("!document.getElementById('acu-root')?.textContent?.trim()")
            probe.evaluate('async()=>{await testDelayRelease();await testLateOpen;}')
            if probe.locator('#acu-root').count():
                assert not probe.locator('#acu-root').inner_text()
            assert not probe.evaluate('testHandoffs')
            probe.context.close()
        checks.append('Verspätete echte Antworten bleiben nach Rollen-, Benutzer-, Garagen-, Epoch- und Moduswechsel ohne private Zielgruppe oder externe Übergabe')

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
