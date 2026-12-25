"""Geburtstagsentwürfe und Admin-Prüfung: lokale synthetische SQL-Daten.

Kein Versand, keine externen Dienste. Rollenwechsel während verzögerter Antworten
sind Browser-Simulationen; der echte serverseitige Mechanikerzugriff wird separat geprüft.
AH_TEST_REPO_ROOT erlaubt diesen Test gegen den aktuellen integrierten Arbeitsstand.
"""
import copy
from datetime import date, datetime, timedelta
import json
import os
from pathlib import Path
import shutil
import subprocess
import urllib.request
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

test_root = Path(__file__).resolve().parents[1]
root = Path(os.environ.get('AH_TEST_REPO_ROOT', str(test_root)))
artifacts = Path(os.environ.get('TEST_ARTIFACT_DIR', str(root / 'test-results/marketing-review')))
artifacts.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
contexts, checks, errors, external = [], [], [], []
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
 !AH_SYNC.outbox.length && !AH_SYNC.pump && !AH_SYNC.fetching && !AH_SYNC.error && !AH_SYNC.conflict"""
try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(line)['port'])
    seed = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()

    def raw(name, args=None, user='admin'):
        req = urllib.request.Request(base + '/__test/rpc',
            data=json.dumps({'name': name, 'args': args or {}}).encode(),
            headers={'content-type': 'application/json', 'x-test-user': seed['users'][user]})
        return json.load(urllib.request.urlopen(req))

    def rpc(name, args=None, user='admin'):
        result = raw(name, args, user)
        assert not result.get('error'), (name, result)
        return result['data']

    data = copy.deepcopy(seed['data'])
    day = date.fromisoformat(rpc('ah_contact_manage', {'p_action': 'read'})['day'])
    at = lambda n: (day + timedelta(days=n)).isoformat()
    people = [dict(id=100+n, vorname='Sina', nachname=f'Geburtstag {n:02}', firma='',
        kundenArt='privat', status='aktiv', mobile=f'079 000 09 {n:02}', telefon='',
        email=f'geburtstag{n:02}@example.test', sprache='' if n == 3 else 'de',
        geburtsdatum='1980-' + (at(10) if n == 2 else at(0))[5:]) for n in range(1, 13)]
    cars = [dict(id=201+n, kundeId=101 if n < 2 else 102, marke='Synthetisch', modell=f'Prüfwagen {n+1}',
        kennzeichen=f'BL99000{n+1}', status='aktiv') for n in range(3)]
    data.update(kunden=people, fahrzeuge=cars, auftraege=[])
    data['_c'].update(k=112, f=203, a=0)
    rpc('ah_workshop_import', {'p_data': data, 'p_request_id': str(uuid4())})
    proofs = {}
    for person in people:
        kid = person['id']
        profile = {'tone': 'sie', **({'messageLang': 'de'} if kid != 103 else {})}
        rpc('ah_sales_save', {'p_key': f'a:{kid}', 'p_rev': 0, 'p_data': profile})
        dest = '41' + person['mobile'].replace(' ', '')[1:]
        answer = rpc('ah_contact_manage', {'p_action': 'consent', 'p_rev': 0, 'p_request': str(uuid4()),
            'p_data': dict(customer=kid, purpose='marketing', channel='wa', state='stop' if kid == 106 else 'ok',
                dest=dest, source='Bewusster synthetischer Geburtstagsnachweis', attested=True)})
        proofs[kid] = answer['consent']

    def proposals(kid=None):
        rows = rpc('ah_contact_manage', {'p_action': 'read'})['proposals']
        return [p for p in rows if kid is None or p['customer'] == kid]

    def patch_customer(kid, **fields):
        before = next(k for k in rpc('ah_workshop_snapshot')['data']['kunden'] if k['id'] == kid)
        rpc('ah_workshop_patch', {'p_request_id': str(uuid4()),
            'p_operations': [dict(kind='kunden', id=kid, before=before, after={**before, **fields})]})

    def stop(kid):
        record = next(c for c in rpc('ah_contact_manage', {'p_action': 'read'})['consents']
            if c['customer'] == kid and c['purpose'] == 'marketing' and c['channel'] == 'wa')
        rpc('ah_contact_manage', {'p_action': 'consent', 'p_id': record['id'], 'p_rev': record['rev'],
            'p_request': str(uuid4()), 'p_data': dict(customer=kid, purpose='marketing', channel='wa',
                state='stop', dest=record['dest'], source='Synthetischer Widerruf auf Gerät B', attested=True)})

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
            headless=True, args=['--no-sandbox', '--disable-background-networking'])

        def session(user='admin'):
            context = browser.new_context(viewport={'width': 390, 'height': 844}, locale='de-CH',
                timezone_id='Europe/Zurich', service_workers='block', reduced_motion='reduce')
            contexts.append(context)
            context.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(seed['users'][user]) + ');')
            context.add_init_script("""(()=>{window.testCalls=[];window.testApps=[];window.testPopups=[];
              window.open=()=>{const popup={closed:false,opener:null,close(){this.closed=true},location:{}};
                Object.defineProperty(popup.location,'href',{set(value){testApps.push(String(value))}});
                popup.location.replace=value=>testApps.push(String(value));testPopups.push(popup);return popup;};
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
            page.clock.install(time=datetime.fromisoformat(at(0) + 'T12:00:00+01:00'))
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(base, wait_until='load')
            page.wait_for_function(ready)
            page.wait_for_function("typeof ahMarketingReview!=='undefined' && typeof ahContact!=='undefined'")
            page.evaluate("""()=>{const original=ahSyncRpc;window.testHold=null;window.testRelease=null;
              ahSyncRpc=function(name,args){const call={name,args:structuredClone(args)};testCalls.push(call);
                const run=()=>Promise.resolve(original(name,args));
                const matches=testHold&&testHold.name===name&&(!testHold.action||testHold.action===args.p_action);
                let pending=matches&&testHold.phase==='before'?new Promise(resolve=>{testRelease=()=>resolve(run())}):run();
                if(matches&&testHold.phase!=='before')pending=pending.then(value=>new Promise(resolve=>{testRelease=()=>resolve(value)}));
                call.promise=pending.then(value=>{call.result=value;return value},error=>{call.error=String(error.message||error);throw error});
                return call.promise;};}""")
            return page

        a = session()

        def settle(page=a):
            page.evaluate('async()=>{await Promise.allSettled(testCalls.map(c=>c.promise));await ahSyncRefresh();}')
            page.wait_for_function(ready)

        def birthday(kid, page=a):
            page.evaluate('id=>void ahMarketingReview.birthday(id)', kid)
            expect(page.locator('#amr-form')).to_be_visible()

        def submit(kid, page=a):
            count = page.evaluate("testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='draft_single').length")
            page.locator('#amr-form button[type=submit]').click()
            page.wait_for_function("n=>testCalls.filter(c=>c.name==='ah_campaign_manage'&&c.args.p_action==='draft_single').length>n", arg=count)
            settle(page)
            return proposals(kid)

        def approve(kid, page=a):
            q = proposals(kid)[-1]
            row = page.locator(f'[data-acr-id="{q["id"]}"]')
            expect(row).to_be_visible()
            assert page.locator('#acr-proposals [data-acr-id]').count() == 1
            expect(row.locator('[data-acr-select]')).not_to_be_checked()
            expect(row.locator('[data-acr-action=claim]')).to_be_disabled()
            row.locator('[data-acr-select]').check()
            page.locator('#acr-reviewed').check()
            page.locator('#acr-approve').click()
            page.wait_for_function("id=>testCalls.some(c=>c.name==='ah_contact_manage'&&c.args.p_action==='approve'&&c.args.p_id===id&&c.result?.ok)", arg=q['id'])
            settle(page)
            return proposals(kid)[-1]

        # Bestehende Übersicht bleibt der Einstieg, einschliesslich der nächsten zehn Tage.
        a.evaluate('openGeburtstagModal()')
        expect(a.locator('[data-birthday-review="101"]')).to_be_visible()
        expect(a.locator('[data-birthday-review="102"]')).to_be_visible()
        a.locator('[data-birthday-review="101"]').click()
        expect(a.locator('#amr-form')).to_be_visible()
        assert a.evaluate('testApps.length') == 0 and not proposals(101)
        q = submit(101)[-1]
        assert q.get('vehicle') is None, 'Geburtstagsnachricht darf keinen der zwei Wagen auswählen'
        expect(a.locator('#acr-dialog')).to_contain_text('Personenbezogene Nachricht')
        assert not any(p['claim'] for p in proposals(101)) and a.evaluate('testApps.length') == 0
        a.screenshot(path=str(artifacts / 'geburtstag-admin-auswahl-leer.png'), animations='disabled')
        q = approve(101)
        assert a.evaluate('testApps.length') == 0
        a.locator(f'[data-acr-id="{q["id"]}"] [data-acr-action=claim]').click()
        a.wait_for_function('testApps.length===1')
        url = a.evaluate('testApps[0]')
        assert urlparse(url).path.lstrip('/') == '41790000901'
        assert 'Sina Geburtstag 01' in parse_qs(urlparse(url).query)['text'][0]
        assert not proposals(101)[-1].get('confirmedAt')
        a.locator('#acr-close').click()
        checks.append('Heute: zwei Fahrzeuge bleiben ungewählt; Auswahl, Freigabe und einmalige simulierte Übergabe sind getrennt')

        birthday(102)
        assert submit(102)[-1]['status'] == 'draft'
        assert a.evaluate('testApps.length') == 1
        a.locator('#acr-close').click()
        checks.append('Geburtstag in zehn Tagen bleibt als ungeprüfter Entwurf vorbereitbar')

        birthday(103)
        expect(a.locator('#amr-form select')).to_have_value('')
        expect(a.locator('#amr-status')).to_contain_text('Bewusst wählen')
        a.locator('#amr-form button[type=submit]').click()
        assert not proposals(103)
        a.locator('#amr-form select').select_option('fr')
        assert 'Joyeux anniversaire' in a.locator('#amr-form textarea').input_value()
        assert submit(103)[-1]['language'] == 'fr'
        a.locator('#acr-close').click()
        checks.append('Fehlende Kundensprache verlangt eine bewusste Wahl; dieselbe bearbeitbare Vorschau wird übernommen')

        birthday(104)
        patch_customer(104, geburtsdatum='1980-' + at(20)[5:])
        settle()
        a.locator('#amr-form button[type=submit]').click()
        expect(a.locator('#amr-status')).to_contain_text('Geburtstagsdaten oder Garagentag geändert')
        assert not proposals(104)
        a.locator('#amr-close').click()
        birthday(105)
        a.clock.set_fixed_time(datetime.fromisoformat(at(1) + 'T12:00:00+01:00'))
        a.locator('#amr-form button[type=submit]').click()
        expect(a.locator('#amr-status')).to_contain_text('Geburtstagsdaten oder Garagentag geändert')
        assert not proposals(105)
        a.clock.set_fixed_time(datetime.fromisoformat(at(0) + 'T12:00:00+01:00'))
        a.locator('#amr-close').click()
        birthday(106)
        assert submit(106) == []
        expect(a.locator('#amr-status')).to_contain_text('Entwurf nicht bestätigt')
        a.locator('#amr-close').click()
        checks.append('Geändertes Geburtsdatum, neuer Garagentag und bestehendes STOP halten bereits die Vorbereitung')

        for kid, change in ((107, lambda: stop(107)), (108, lambda: patch_customer(108, geburtsdatum='1980-' + at(15)[5:]))):
            birthday(kid)
            submit(kid)
            q = approve(kid)
            change()
            result = a.evaluate("""async q=>{try{return {ticket:await ahContact.claimApproved(q)}}catch(e){return {error:e.message}}}""", q)
            assert not result.get('ticket'), result
            assert a.evaluate('testApps.length') == 1
            a.locator('#acr-close').click()
        checks.append('STOP oder DOB-Änderung auf Gerät B entwertet eine bereits geprüfte Freigabe vor Übergabe')

        for kid, name, action in ((109, 'ah_sales_read', None), (110, 'ah_campaign_manage', 'draft_single')):
            page = session()
            page.evaluate('v=>testHold=v', dict(name=name, action=action, phase='after'))
            page.evaluate('id=>void ahMarketingReview.birthday(id)', kid)
            if action:
                expect(page.locator('#amr-form')).to_be_visible()
                page.locator('#amr-form button[type=submit]').click()
            page.wait_for_function('typeof testRelease===\'function\'')
            page.evaluate("CURRENT_PROFILE={...CURRENT_PROFILE,rolle:'mechaniker'}")
            page.wait_for_function("!document.getElementById('amr-dialog')?.open")
            page.evaluate('()=>{testHold=null;testRelease();}')
            page.wait_for_function("!document.getElementById('acr-dialog')?.open")
            assert page.evaluate('testApps.length') == 0
            if not action:
                assert not proposals(kid)
            else:
                assert all(p['status'] == 'draft' and not p.get('claim') for p in proposals(kid))
        checks.append('Verspätete Profil-/Entwurfsantworten öffnen nach simuliertem Rollenwechsel keine Admin-Ansicht und keine App')

        role_page = session()
        birthday(111, role_page)
        submit(111, role_page)
        q = approve(111, role_page)
        role_page.evaluate("testHold={name:'ah_contact_manage',action:'claim',phase:'after'}")
        role_page.locator(f'[data-acr-id="{q["id"]}"] [data-acr-action=claim]').click()
        role_page.wait_for_function('typeof testRelease===\'function\'')
        role_page.evaluate("CURRENT_PROFILE={...CURRENT_PROFILE,rolle:'mechaniker'}")
        role_page.wait_for_function("!document.getElementById('acr-dialog')?.open")
        role_page.evaluate('()=>{testHold=null;testRelease();}')
        role_page.wait_for_function('testPopups.every(p=>p.closed)')
        assert role_page.evaluate('testApps.length') == 0
        assert not proposals(111)[-1].get('confirmedAt')
        mechanic = session('pascal')
        mechanic.evaluate('void ahMarketingReview.birthday(112)')
        assert not mechanic.locator('#amr-dialog[open]').count()
        denied = raw('ah_campaign_manage', {'p_action': 'draft_single', 'p_request': str(uuid4()),
            'p_data': dict(source=dict(kind='birthday', day=at(0), dob=people[-1]['geburtsdatum']),
                customer=112, vehicle=None, channel='wa', text='Synthetisch', subject='Geburtstag', language='de')}, 'pascal')
        assert denied.get('error') and 'ADMIN' in denied['error']['message']
        checks.append('Verspäteter Claim wird nach Rollenverlust geschlossen; echter Mechaniker-RPC wird serverseitig abgewiesen')

        assert not external and not errors, (external, errors)
        manifest = dict(synthetic=True, sourceCommit=subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip(),
            testCommit=subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=test_root, text=True).strip(), serverDay=at(0),
            checks=checks, externalActions=0, simulatedHandoffs=1, simulatedConfirmedContacts=0,
            limitations=['Gerätesimulation 390 px', 'Kein echtes Gerät', 'Kein Versand', 'Verzögerte Rollenwechsel im Browser simuliert'],
            proposals=[dict(id=p['id'], customer=p['customer'], status=p['status'], vehicle=p.get('vehicle'), claim=p.get('claim'), confirmedAt=p.get('confirmedAt')) for p in proposals()])
        (artifacts / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps(manifest, ensure_ascii=False))
        browser.close()
except Exception:
    for index, context in enumerate(contexts):
        for page in context.pages:
            try:
                page.screenshot(path=str(artifacts / f'fehler-{index}.png'), animations='disabled')
                trace = page.evaluate("()=>({text:document.body.innerText,calls:testCalls.map(({promise,...c})=>c),apps:testApps,scope:{phase:AH_SYNC.phase,error:AH_SYNC.error,role:CURRENT_PROFILE?.rolle}})")
                (artifacts / f'fehler-{index}.json').write_text(json.dumps(trace, ensure_ascii=False, indent=2) + '\n')
            except Exception:
                pass
    raise
finally:
    for context in contexts:
        try:
            context.close()
        except Exception:
            pass
    server.terminate()
    server.wait(timeout=15)
