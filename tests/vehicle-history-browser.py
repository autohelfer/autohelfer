"""Private Fahrzeugperioden: lokaler Lebenszyklus, zwei Geräte und Offenlegungsschutz.

Alle Preise, Personen, Zusagen und Dokumente sind synthetisch. Fremdanfragen
werden gesperrt; Sprache, Popup und Druck werden bewusst lokal simuliert.
AH_TEST_REPO_ROOT erlaubt einen unabhängigen Testworktree gegen integrierten Code.
Die Datumsbasis stammt ausschliesslich aus der privaten serverseitigen Antwort.
"""
import copy
from datetime import date, timedelta
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import urllib.request
from uuid import uuid4
import zipfile

import fitz
from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('AH_TEST_REPO_ROOT', str(Path(__file__).resolve().parents[1])))
artifacts = Path(os.environ.get('TEST_ARTIFACT_DIR', str(root / 'test-results/vehicle-history')))
artifacts.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
    env={**os.environ, 'AH_TEST_MODES': '1'}, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
contexts, errors, external, checks = [], [], [], []
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
  !AH_SYNC.outbox.length && !AH_SYNC.pump && !AH_SYNC.fetching && !AH_SYNC.conflict && !AH_SYNC.error"""
private_note = 'PRIVAT_PERIODE_ANKAUF_71'
private_warranty = 'PRIVAT_QUALITY1_REFERENZ_83'
private_promise = 'PRIVAT_ZUSAGE_NOTIZ_97'
public_promise = 'Ein zugesagter Gratisservice gemäss Fahrzeugakte'
private_markers = (private_note, private_warranty, private_promise)

try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(line)['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()

    def raw_rpc(name, args=None, user='admin'):
        request = urllib.request.Request(base + '/__test/rpc',
            data=json.dumps({'name': name, 'args': args or {}}).encode(),
            headers={'content-type': 'application/json', 'x-test-user': fixture['users'][user]})
        return json.load(urllib.request.urlopen(request))

    def rpc(name, args=None, user='admin'):
        result = raw_rpc(name, args, user)
        assert not result.get('error'), (name, args, result)
        return result['data']

    def history_args(action='read', vehicle=1, data=None, current=None, id=None, request=None):
        args = {'p_action': action, 'p_vehicle': vehicle, 'p_data': data or {}}
        if current is not None:
            args['p_rev'] = current['rev']
        if id is not None:
            args['p_id'] = id
        if action not in ('read', 'hint'):
            args['p_request'] = request or str(uuid4())
        return args

    def history(action='read', vehicle=1, data=None, current=None, id=None, request=None, user='admin'):
        return rpc('ah_vehicle_history', history_args(action, vehicle, data, current, id, request), user)

    def state(vehicle=1):
        return history(vehicle=vehicle)

    def no_private(value, purpose):
        text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
        assert not any(marker in text for marker in private_markers), (purpose, text[:700])

    # Gemeinsame Beispieldaten enthalten bewusst keine privaten Perioden,
    # Preise oder Zusagen. Diese entstehen ausschliesslich im privaten RPC.
    before = rpc('ah_workshop_snapshot')['data']
    seed = copy.deepcopy(before)
    seed['kunden'][0].update(vorname='Mara', nachname='Muster', firma='', mobile='079 000 04 01',
        email='mara@example.test', strasse='Musterweg 1', plz='4000', ort='Testort')
    reserved = rpc('ah_workshop_reserve_ids', {'p_size': 32, 'p_request_id': str(uuid4())})
    buyer_id = reserved['k']['next']
    other_buyer_id = buyer_id + 1
    seed['kunden'].extend([dict(id=id, vorname='Testperson', nachname=f'Käufer {index}', firma='',
        kundenArt='privat', status='aktiv', mobile=f'079 000 04 0{index+1}', email=f'kaeufer{index}@example.test',
        strasse='Testweg 2', plz='4000', ort='Testort') for index, id in enumerate((buyer_id, other_buyer_id), 1)])
    for index, car in enumerate(seed['fahrzeuge'], 1):
        car.update(marke='Testmarke', modell=f'Occasion {index}', kennzeichen=f'BL{990100+index}',
            vin=f'WVWZZZ1KZ6W9{index:05}', farbe='blau', km='87500')
    for index, job in enumerate(seed['auftraege'], 1):
        job.update(status='storniert', beschreibung=f'Abgeschlossener Testfall {index}',
            positionen=[], material=[], diverses=[], zeiterfassung=[], checkliste=[], notizen='')
    operations = []
    for kind in ('kunden', 'fahrzeuge', 'auftraege'):
        original = {item['id']: item for item in before[kind]}
        for item in seed[kind]:
            if item != original.get(item['id']):
                operations.append({'kind': kind, 'id': item['id'], 'before': original.get(item['id']), 'after': item})
    rpc('ah_workshop_patch', {'p_operations': operations, 'p_request_id': str(uuid4())})
    initial = state()
    assert initial.get('day') and initial.get('serverNow') and initial.get('ownerRev') is not None, initial
    day = date.fromisoformat(initial['day'])
    company = dict(name='Synthetische Testgarage', rechtsform='', strasse='Musterweg', nr='1',
        plz='4000', ort='Testort', uid='CHE-000.000.000 MWST', telefon='+41 61 000 00 00',
        email='info@example.test', iban='CH93 0076 2011 6238 5295 7', qr_iban='CH4431999123000889012',
        bank='Testbank', website='www.example.test', mwst_satz=8.1, zahlungsfrist_tage=30,
        mahnung1_frist_tage=14, mahnung1_gebuehr=0, mahnung2_frist_tage=14, mahnung2_gebuehr=20,
        mahnung3_frist_tage=14, mahnung3_gebuehr=40)
    setting_args = {'p_garage': initial['garage'], 'p_actor': fixture['users']['admin']}
    settings = rpc('ah_garage_settings', {**setting_args, 'p_rev': -1})
    rpc('ah_garage_settings', {**setting_args, 'p_rev': settings['rev'], 'p_change': {'f': company}})

    def at(offset):
        return (day + timedelta(days=offset)).isoformat()

    (artifacts / 'manifest.json').write_text(json.dumps({'root': str(root), 'serverDay': at(0),
        'synthetic': True, 'viewports': [320, 390, 768, 1024, 1440], 'keyboardHeight': 430,
        'baseline': 'test-results/crm-alltag/vehicle-step5/before',
        'limitations': ['Keine echten Geräte', 'Keine echte Aufnahme', 'Kein externer Versand oder Druck']},
        ensure_ascii=False, indent=2) + '\n')

    pw = sync_playwright().start()
    try:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
            headless=True, args=['--no-sandbox', '--disable-background-networking'])

        def session(user='admin', width=1440):
            context = browser.new_context(viewport={'width': width, 'height': 950}, locale='de-CH',
                timezone_id='Europe/Zurich', service_workers='block', reduced_motion='reduce')
            contexts.append(context)
            context.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(fixture['users'][user]) + ');')
            context.add_init_script("""(()=>{
              window.testExternal=[];window.testPrints=0;window.testHistoryCalls=[];
              window.testNativeOpen=window.open.bind(window);
              window.open=url=>{testExternal.push(String(url));return null;};
              window.print=()=>testPrints++;
              window.SpeechRecognition=window.webkitSpeechRecognition=class{
                start(){this.onstart?.()}stop(){this.onend?.()}abort(){this.onend?.()}
              };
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
            page.wait_for_function("typeof ahVehicleHistory!=='undefined' && typeof ahVehicleBilling!=='undefined'")
            page.evaluate("""()=>{const original=ahSyncRpc;ahSyncRpc=function(name,args){
              const pending=original(name,args);
              if(name==='ah_vehicle_history'){const call={args:structuredClone(args)};testHistoryCalls.push(call);
                call.promise=Promise.resolve(pending).then(r=>{call.result=r;return r},e=>{call.error={message:e.message,code:e.code};return null});}
              return pending;};}""")
            return page

        a, b, mechanic = session(), session(), session('pascal', 390)

        def open_history(vehicle=1, page=a):
            page.evaluate('fid=>ahVehicleHistory.open(fid)', vehicle)
            expect(page.locator('#avh-dialog')).to_be_visible()

        def settle(page=a):
            page.evaluate('async()=>{await Promise.all(testHistoryCalls.map(c=>c.promise));await ahSyncRefresh();}')
            page.wait_for_function(ready)

        def write_click(button, page=a):
            # Der periodische Abgleich kann auch zwischen dem Warten und dem Klick starten.
            # Nur bei ausdrücklicher lokaler Sperre und ohne Schreibaufruf nochmals klicken.
            writes = "testHistoryCalls.filter(c=>!['read','hint'].includes(c.args.p_action)).length"
            page.wait_for_function(ready)
            count = page.evaluate(writes)
            button.click()
            if page.evaluate(writes) == count and page.locator('#avh-status').text_content() == 'Zuerst die offenen Änderungen vollständig abgleichen.':
                page.wait_for_function(ready)
                assert page.evaluate(writes) == count
                button.click()
            page.wait_for_function('n=>' + writes + '>n', arg=count)
            settle(page)
            assert page.evaluate(writes) == count + 1

        def history_submit(page=a):
            review = page.locator('#avh-reviewed')
            if review.count():
                review.check()
                expect(review).to_be_checked()
            write_click(page.locator('#avh-save'), page)

        def reveal(control):
            details = control.locator('xpath=ancestor::details[1]')
            if details.count() and not details.evaluate('(d)=>d.open'):
                details.locator(':scope > summary').click()

        def common_change(kind, id, fields, page=b):
            page.evaluate("""async ({kind,id,fields})=>{await ahSyncRefresh();
              const record=db[kind].find(x=>x.id===id);Object.assign(record,fields);
              if(saveDb()===false)throw Error('Lokale Teständerung nicht gespeichert');await ahSyncFlush();
            }""", {'kind': kind, 'id': id, 'fields': fields})
            page.wait_for_function(ready)

        def customer_job(description='Service gemäss zugesagter Leistung', customer_id=None, vehicle=1):
            current = rpc('ah_workshop_snapshot')['data']
            allocation = rpc('ah_workshop_reserve_ids', {'p_size': 4, 'p_request_id': str(uuid4())})
            job = copy.deepcopy(current['auftraege'][0])
            job.update(id=allocation['a']['next'], kundeId=buyer_id if customer_id is None else customer_id, fahrzeugId=vehicle,
                typ='kunde', auftragstyp='kunde', datum=at(0), status='freigegeben',
                beschreibung=description, mechanikerName='Pascal Runser', geplantH=1,
                positionen=[dict(typ='arbeit', beschreibung='Servicearbeit', menge=1, preis=150,
                    rabatt=0, priceKnown=True)], material=[], diverses=[], checkliste=[],
                zeiterfassung=[], werkstattFragen=[], mechFotos=[], mechNotizen='',
                notizen='', teileEinbau={}, kmAusgang='87500')
            for key in ('updatedAt', 'gratisErledigt', 'internFahrzeugId', 'schnellinfo'):
                job.pop(key, None)
            rpc('ah_workshop_patch', {'p_operations': [dict(kind='auftraege', id=job['id'],
                before=None, after=job)], 'p_request_id': str(uuid4())})
            for page in (a, b, mechanic):
                page.evaluate('ahSyncRefresh()')
                page.wait_for_function(ready)
            return next(j for j in rpc('ah_workshop_snapshot')['data']['auftraege'] if j['id'] == job['id'])

        def benefit(page, job_id, promise_id):
            page.evaluate('id=>openRechnungFromAuftrag(id)', job_id)
            expect(page.locator('#modal-rechnung')).to_be_visible()
            page.locator('#avb-invoice').get_by_role('button', name='Gratisleistung prüfen').click()
            form = page.locator('#avb-benefit-form')
            expect(form).to_be_visible()
            expect(form.locator('[name=promise]')).to_have_value('')
            assert form.locator('[name=line]:checked').count() == 0
            expect(form.locator('[name=scope]')).not_to_be_checked()
            form.locator('[name=promise]').select_option(promise_id)
            form.locator('[name=scope]').check()
            return form

        def contains_private_storage(page):
            return page.evaluate("""markers=>[localStorage,sessionStorage].some(store=>Object.keys(store)
              .some(key=>markers.some(marker=>String(store.getItem(key)).includes(marker))))""", private_markers)

        def public_snapshot(user='admin'):
            result = rpc('ah_workshop_snapshot', user=user)
            no_private(result, 'gemeinsames Werkstattdokument ' + user)
            return result

        assert initial['summary']['soldByUs'] == 'unknown' and not initial['periods'], initial
        for user in ('pascal', 'ruben'):
            denied = raw_rpc('ah_vehicle_history', history_args(), user)
            assert denied.get('error') and denied.get('data') is None, denied
        foreign = raw_rpc('ah_vehicle_history', history_args(), 'other')
        assert foreign.get('error') or not foreign.get('data', {}).get('periods'), foreign
        checks.append('Fehlende Verkaufsaltwerte bleiben unbekannt; private Vollansicht ist serverseitig auf berechtigte Garage und Rolle begrenzt')

        open_history()
        dialog = a.locator('#avh-dialog')
        dialog.locator('#avh-acquire').click()
        dialog.locator('#avh-purchase-date').fill(at(-30))
        dialog.locator('#avh-purchase-price').fill('18500.25')
        history_submit()
        acquired = state()
        assert len(acquired['periods']) == 1 and acquired['periods'][0]['state'] == 'owned', acquired
        period = acquired['periods'][0]
        assert period['boughtOn'] == at(-30) and period['purchaseCHF'] == 18500.25
        assert acquired['ownerRev'] > initial['ownerRev']
        assert next(f for f in public_snapshot()['data']['fahrzeuge'] if f['id'] == 1).get('kundeId') is None
        assert not contains_private_storage(a)

        # Bestehender interner Auftrag, bewusst am Fahrzeug zugeordnet.
        dialog.locator('#avh-close').click()
        expect(dialog).not_to_be_visible()
        a.evaluate("openModal('auftrag')")
        editor = a.locator('#modal-auftrag')
        editor.locator('#btn-typ-intern').click()
        editor.locator('[data-ae-view=plan]').click()
        editor.locator('#a-intern-objekt').fill('Aufbereitung der synthetischen Occasion')
        editor.locator('#a-intern-fahrzeug').select_option('1')
        editor.locator('#a-geplant').select_option('1.50')
        editor.locator('#ac-team [data-person="Pascal Runser"]').click()
        ids = a.evaluate('db.auftraege.map(a=>a.id)')
        editor.locator('#btn-save-auftrag').click()
        expect(editor).not_to_be_visible()
        settle()
        internal, = [job for job in public_snapshot()['data']['auftraege'] if job['id'] not in ids]
        assert internal['auftragstyp'] == internal['typ'] == 'intern' and internal['internFahrzeugId'] == 1
        assert not internal.get('kundeId') and not internal.get('fahrzeugId')
        mechanic.evaluate('ahSyncRefresh()')
        mechanic.evaluate('id=>mfsOpen(id)', internal['id'])
        mechanic.locator('.mfs-btn-start').click()
        mechanic.locator('.mfs-complete-btn').click()
        a.wait_for_function('id=>db.auftraege.find(a=>a.id===id)?.status===\'erledigt\'', arg=internal['id'])
        assert a.evaluate('id=>!ahCanInvoice(db.auftraege.find(a=>a.id===id))', internal['id'])
        bill_before = rpc('ah_invoice_state')

        private_calls = a.evaluate('testHistoryCalls.length')
        a.evaluate('id=>ahVehicleBilling.openInternal(id)', internal['id'])
        billing = a.locator('#avb-dialog')
        expect(billing.locator('#avb-fix-date')).to_be_visible()
        expect(billing).to_contain_text('Arbeitsdatum fehlt')
        assert a.evaluate('testHistoryCalls.length') == private_calls
        assert state()['documents'] == []
        billing.locator('#avb-fix-date').click()
        expect(editor).to_be_visible()
        expect(editor.locator('#a-datum-btn')).to_be_focused()
        editor.locator('#a-datum-btn').click()
        a.locator('#cal-grid .cal-day[data-date="' + at(0) + '"] .cw-open').click()
        expect(editor.locator('#a-datum')).to_have_value(at(0))
        editor.locator('#btn-save-auftrag').click()
        expect(editor).not_to_be_visible()
        settle()
        a.evaluate('id=>ahVehicleBilling.openInternal(id)', internal['id'])
        form = billing.locator('#avb-cost-form')
        expect(form).to_be_visible()
        expect(form.locator('[name=period]')).to_have_value(period['id'])
        expect(form.locator('[name=period] option:checked')).to_contain_text(at(-30))
        for key, value in {'rate': '65', 'hours': '1.5', 'material': '120.25', 'external': '35'}.items():
            form.locator('[name=' + key + ']').fill(value)
        form.locator('[name=reviewed]').check()
        write_click(form.locator('[type=submit]'))
        assert billing.locator('#avb-print').count(), a.evaluate('testHistoryCalls.map(({promise,...c})=>c)')
        receipt_state = state()
        internal_doc, = [d for d in receipt_state['documents'] if d['kind'] == 'internal']
        assert internal_doc['job'] == internal['id'] and internal_doc['period'] == period['id']
        assert internal_doc['status'] == 'final' and internal_doc['complete'] is True
        assert internal_doc['total'] == 252.75 and internal_doc['number'].startswith('INT-'), internal_doc
        assert receipt_state['summary']['totalCHF'] == 18753
        assert rpc('ah_invoice_state') == bill_before, 'Interner Beleg verändert weder Rechnungsnummern noch Kundenforderungen'
        assert len(rpc('ah_cost_sheet', {'p_job': internal['id']})) == 1
        billing.locator('[data-avb-close]').click()
        checks.append('Ankauf und intern zugeordnete Aufbereitung erzeugen genau eine private Kostenaufstellung mit eigener Nummer und ohne Kundenforderung')

        open_history()
        note_button = dialog.locator('#avh-note-new')
        reveal(note_button)
        note_button.click()
        dialog.locator('#avh-note').fill(private_note)
        history_submit()
        assert state()['notes'][0]['text'] == private_note
        open_history()
        dialog.locator('[data-avh-sell="' + period['id'] + '"]').click()
        dialog.locator('#avh-sale-date').fill(at(-10))
        dialog.locator('#avh-buyer').select_option(str(buyer_id))
        dialog.locator('#avh-sale-price').fill('22500.75')
        dialog.locator('#avh-warranty-type').select_option('quality1')
        dialog.locator('#avh-warranty-from').fill(at(-10))
        dialog.locator('#avh-warranty-until').fill(at(355))
        dialog.locator('#avh-warranty-ref').fill(private_warranty)
        dialog.locator('#avh-warranty-note').fill('Interne Garantienotiz ' + private_warranty)
        history_submit()
        sold = state()
        sold_period, = sold['periods']
        assert sold_period['id'] == period['id'] and sold_period['state'] == 'sold'
        assert sold_period['buyer'] == buyer_id and sold_period['saleCHF'] == 22500.75
        assert sold_period['warranty']['type'] == 'quality1' and sold_period['warranty']['reference'] == private_warranty
        assert next(f for f in public_snapshot()['data']['fahrzeuge'] if f['id'] == 1)['kundeId'] == buyer_id
        assert sold['ownerRev'] > acquired['ownerRev']

        open_history()
        dialog.locator('#avh-promise-new').click()
        dialog.locator('#avh-buyer').select_option(str(buyer_id))
        dialog.locator('#avh-promise-scope').fill(private_promise + ' · Nächster Service gratis')
        dialog.locator('#avh-promise-public').fill(public_promise)
        dialog.locator('#avh-promise-qty').fill('1')
        dialog.locator('#avh-promise-from').fill(at(-10))
        dialog.locator('#avh-promise-until').fill(at(355))
        dialog.locator('#avh-promise-released').check()
        history_submit()
        promised = state()
        promise, = promised['promises']
        assert promise['period'] == period['id'] and promise['buyer'] == buyer_id
        assert promise['remaining'] == 1 and promise['eligible'] is True and promise['released'] is True
        assert promised['summary']['openServices'] == 1
        dialog.locator('#avh-close').click()
        a.evaluate("showFahrzeugDetail(1,'infos')")
        header = a.locator('#fzd-private-history')
        expect(header).to_contain_text('Von uns verkauft')
        expect(header).to_contain_text('Quality1')
        expect(header).to_contain_text('1 Gratisservice offen')
        no_private(header.inner_text(), 'kompakter Fahrzeughinweis')
        owner_revision = promised['ownerRev']
        common_change('fahrzeuge', 1, {'kennzeichen': 'BL990909'})
        a.evaluate('ahSyncRefresh()')
        changed_plate = state()
        assert changed_plate['ownerRev'] == owner_revision and changed_plate['promises'][0]['eligible']
        assert changed_plate['periods'][0]['id'] == period['id']
        checks.append('Verkauf mit Quality1 und einmaligem Gratisservice bleibt beim Kontrollschildwechsel am stabilen Fahrzeug; der Kopf zeigt nur den freigegebenen Hinweis')

        open_history()
        layout_results = []
        for width, height in ((320, 640), (390, 844), (768, 1024), (1024, 768), (1440, 950)):
            a.set_viewport_size({'width': width, 'height': height})
            for theme in ('light', 'dark'):
                a.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
                issues = dialog.evaluate("""d=>[d,...d.querySelectorAll('article,header,footer,button,label,summary')]
                  .filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&
                    (r.left< -1||r.right>innerWidth+1||e.scrollWidth>e.clientWidth+1)})
                  .map(e=>e.id||e.className||e.tagName)""")
                assert not issues and a.evaluate('document.documentElement.scrollWidth<=innerWidth+1'), (width, theme, issues)
                counts = dialog.evaluate("""d=>({buttons:[...d.querySelectorAll('button')].filter(e=>e.offsetWidth&&e.offsetHeight).length,
                  required:[...d.querySelectorAll('[required]')].filter(e=>e.offsetWidth&&e.offsetHeight).length})""")
                layout_results.append({'width': width, 'height': height, 'theme': theme, **counts})
                a.screenshot(path=str(artifacts / f'fahrzeugakte-{width}-{theme}.png'), animations='disabled')
        a.set_viewport_size({'width': 390, 'height': 430})
        reveal(dialog.locator('#avh-note-new'))
        dialog.locator('#avh-note-new').click()
        draft_text = 'Noch nicht gespeicherte synthetische Notiz'
        dialog.locator('#avh-note').fill(draft_text)
        for theme in ('light', 'dark'):
            a.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
            dialog.locator('#avh-note').focus()
            a.keyboard.press('Tab')
            assert a.evaluate("!!document.activeElement?.closest('#avh-dialog')")
            dialog.locator('#avh-save').scroll_into_view_if_needed()
            bounds = dialog.locator('#avh-save').bounding_box()
            assert bounds and bounds['y']+bounds['height'] <= 431, bounds
            a.screenshot(path=str(artifacts / f'fahrzeugakte-390-tastaturhoehe-{theme}.png'), animations='disabled')
        dialog.locator('#avh-close').click()
        expect(dialog.locator('#avh-unsaved')).to_be_visible()
        dialog.locator('#avh-keep').click()
        expect(dialog).not_to_be_visible()
        open_history()
        expect(dialog.locator('#avh-note')).to_have_value(draft_text)
        assert len(state()['notes']) == 1 and not contains_private_storage(a)
        dialog.locator('#avh-close').click()
        dialog.locator('#avh-discard').click()
        dialog.locator('#avh-close').click()
        a.set_viewport_size({'width': 1440, 'height': 950})
        (artifacts / 'layout.json').write_text(json.dumps(layout_results, ensure_ascii=False, indent=2) + '\n')
        checks.append('Fünf Breiten in hell/dunkel und reduzierte Tastaturhöhe sind simuliert; private ungespeicherte Notizen bleiben nur in derselben Sitzung erhalten')

        a.evaluate('({vehicle,id})=>ahVehicleBilling.openDocument(vehicle,id)', {'vehicle': 1, 'id': internal_doc['id']})
        a.evaluate('()=>{window.testBlockedOpen=window.open;window.open=testNativeOpen;}')
        try:
            with a.expect_popup() as event:
                a.locator('#avb-print').click()
            printed = event.value
            printed.wait_for_function("document.body.innerText.includes('Interne Rechnung')")
            printed.pdf(path=str(artifacts / 'interne-rechnung.pdf'), format='A4')
            text = ''.join(page.get_text() for page in fitz.open(artifacts / 'interne-rechnung.pdf'))
            assert 'Interne Rechnung' in text and internal_doc['number'] in text and '252.75' in text
            assert not re.search(r'\b[0-9]{27}\b', text)
            printed.close()
        finally:
            a.evaluate('()=>{window.open=testBlockedOpen;delete window.testBlockedOpen;}')
        billing.locator('[data-avb-close]').click()
        assert rpc('ah_invoice_state') == bill_before
        checks.append('Private interne Rechnung ist druckbar und nummeriert; Druck erzeugt keine Kundenrechnung oder Zahlungsreferenz')

        service = customer_job()
        own_hint = history('hint', data={'job': service['id']}, user='pascal')
        no_private(own_hint, 'freigegebener Hinweis des zuständigen Mechanikers')
        assert public_promise in json.dumps(own_hint, ensure_ascii=False)
        assert 'purchaseCHF' not in own_hint and 'periods' not in own_hint
        foreign_hint = raw_rpc('ah_vehicle_history', history_args('hint', data={'job': service['id']}), 'ruben')
        assert foreign_hint.get('error') or not foreign_hint.get('data', {}).get('hints'), foreign_hint
        for user in ('admin', 'pascal', 'ruben'):
            public_snapshot(user)
        assert not contains_private_storage(a) and not contains_private_storage(b)

        link_job = customer_job('Service · Prüfung des bestehenden Kundenlinks')
        a.evaluate('id=>ahSheet.open(id)', link_job['id'])
        a.locator('[data-sheet=approval]').click()
        approval = a.locator('#ah-approval')
        approval.locator('#aha-reviewed').check()
        approval.locator('[data-approval=create]').click()
        expect(approval.locator('#aha-link')).to_be_visible()
        public_link = approval.locator('#aha-link').input_value()
        public_offer = rpc('ah_approval_customer', {'p_token': public_link.split('#')[1], 'p_choice': 'read'}, 'other')
        no_private(public_offer, 'bestehender öffentlicher Kundenfreigabelink')
        assert 'Servicearbeit' in json.dumps(public_offer, ensure_ascii=False)
        guest_context = browser.new_context(viewport={'width': 390, 'height': 844}, locale='de-CH')
        contexts.append(guest_context)

        def guest_route(route):
            request = route.request
            if request.url.startswith(base + '/freigabe.html'):
                return route.continue_()
            if request.url.endswith('/rest/v1/rpc/ah_approval_customer'):
                result = raw_rpc('ah_approval_customer', request.post_data_json, 'other')
                assert not result.get('error'), result
                return route.fulfill(json=result['data'], headers={'access-control-allow-origin': '*'})
            return route.abort()

        guest_context.route('**/*', guest_route)
        guest = guest_context.new_page()
        guest.goto(public_link)
        expect(guest.get_by_text('Arbeiten prüfen')).to_be_visible()
        no_private(guest.locator('body').inner_text(), 'öffentliche Kundenlink-Ansicht')
        guest.screenshot(path=str(artifacts / 'kundenlink-390.png'), animations='disabled')
        guest_context.close()
        approval.locator('[data-approval=close]').click()
        a.evaluate('ahSheet.close()')
        checks.append('Der bestehende öffentliche Freigabelink bleibt nutzbar und enthält weder Einkauf, Garantievermerk noch private Zusage oder Notiz')

        # Beide getrennten Geräte prüfen denselben Anspruch bewusst. Der zweite
        # Save muss am privaten CAS scheitern, auch wenn der Plan gleich bleibt.
        forms = [(a, benefit(a, service['id'], promise['id'])),
                 (b, benefit(b, service['id'], promise['id']))]
        before_redemption = state()
        for page, form in forms:
            form.locator('details > summary').click()
            form.locator('[name=whole]').check()
        for page, form in forms:
            form.locator('#avb-whole').evaluate('(button)=>button.click()')
        for page, form in forms:
            settle(page)
        redeemed = state()
        active = [r for r in redeemed['redemptions'] if r['status'] == 'active']
        assert len(active) == 1 and active[0]['job'] == service['id'] and active[0]['qty'] == 1, redeemed
        free_doc, = [d for d in redeemed['documents'] if d['kind'] == 'free']
        assert free_doc['total'] == 0 and free_doc['number'].startswith('GL-')
        assert redeemed['promises'][0]['remaining'] == 0
        assert rpc('ah_invoice_state') == bill_before
        public_service = next(j for j in public_snapshot()['data']['auftraege'] if j['id'] == service['id'])
        assert public_service['gratisErledigt'] is True
        assert a.evaluate('id=>!ahCanInvoice(db.auftraege.find(a=>a.id===id))', service['id'])
        requests = [page.evaluate("testHistoryCalls.filter(c=>c.args.p_action==='redeem').map(c=>c.args)")
                    for page in (a, b)]
        replayed = [raw_rpc('ah_vehicle_history', args) for group in requests for args in group]
        success, = [r for r in replayed if not r.get('error')]
        assert success['data']['replayed'] is True and success['data']['redemption'] == active[0]['id'], replayed
        assert state()['rev'] == redeemed['rev'] and len(state()['redemptions']) == 1
        assert redeemed['rev'] == before_redemption['rev'] + 1
        winner, = [page for page in (a, b) if page.locator('#avb-dialog .avb-document').count()]
        loser = b if winner == a else a
        expect(loser.locator('#avb-benefit-form')).to_be_visible()
        assert loser.locator('#avb-dialog [role=status]').inner_text().strip()
        expect(loser.locator('#avb-benefit-form [name=promise]')).to_have_value(promise['id'])
        loser.locator('#avb-whole').evaluate('(button)=>button.click()')
        settle(loser)
        assert state()['rev'] == redeemed['rev'] and len(state()['redemptions']) == 1
        for page in (a, b):
            page.evaluate("()=>{ahVehicleBilling.reset();closeModal('rechnung');}")
        checks.append('Zwei unabhängig geprüfte Geräte lösen dieselbe Zusage nur einmal ein; Wiederholung derselben Anfrage liefert denselben privaten Gratisnachweis und keine Forderung')

        # Eine nachvollziehbare Korrektur macht denselben Anspruch wieder offen.
        # Eine neue Einlösung bleibt an Auftrag und aktuellen Halter gebunden.
        reversed_result = history('reverse', current=redeemed, id=active[0]['id'],
            data={'reason': 'Synthetischer Stornotest: Leistung noch nicht übergeben'})
        restored = reversed_result['state']
        assert restored['promises'][0]['remaining'] == 1
        assert restored['redemptions'][0]['status'] == 'reversed'
        assert next(d for d in restored['documents'] if d['id'] == free_doc['id'])['status'] == 'void'
        assert not next(j for j in public_snapshot()['data']['auftraege'] if j['id'] == service['id']).get('gratisErledigt')
        assert rpc('ah_invoice_state') == bill_before
        checks.append('Storno erhält den privaten Verlauf, verwirft den Gratisbeleg und korrigiert den Anspruch nachvollziehbar')

        mixed = customer_job('Service und separate entgeltliche Zusatzarbeit')
        common_change('auftraege', mixed['id'], {'positionen': [
            dict(typ='arbeit', beschreibung='Servicearbeit', menge=1, preis=150, rabatt=0, priceKnown=True),
            dict(typ='arbeit', beschreibung='Separate Zusatzarbeit', menge=1, preis=50, rabatt=0, priceKnown=True)]})
        a.evaluate('ahSyncRefresh()')
        form = benefit(a, mixed['id'], promise['id'])
        form.locator('[name=line][value="0"]').check()
        form.locator('[type=submit]').click()
        expect(billing).not_to_be_visible()
        assert a.evaluate('_positionen.map(p=>p.rabatt||0)') == [100, 0]
        assert state()['promises'][0]['remaining'] == 1, 'Entwurfszuordnung ist noch keine Einlösung'
        assert a.evaluate("""()=>{const p=_positionen[0],old=p.beschreibung;p.beschreibung+=' geändert';
          const a=db.auftraege.find(a=>a.id===Number(val('r-auftrag')));
          const blocked=!!ahVehicleBilling.invoiceProblem(a);p.beschreibung=old;return blocked;}""")
        expect(a.locator('#ah-checked')).not_to_be_checked()
        a.locator('#ah-checked').check()
        settings = rpc('ah_garage_settings', {**setting_args, 'p_rev': -1})
        rpc('ah_garage_settings', {**setting_args, 'p_rev': settings['rev'],
            'p_change': {'f': {**company, 'name': 'Synthetische Testgarage · geprüfter Stand'}}})
        a.evaluate('async()=>{await ahSettings.refresh(true);ahCheckDraft();}')
        expect(a.locator('#ah-checked')).not_to_be_checked()
        a.locator('#ah-checked').check()
        a.locator('#btn-save-rechnung').click()
        a.wait_for_function('id=>db.rechnungen.some(r=>r.auftragId===id)&&!ahBills.busy', arg=mixed['id'])
        mixed_book = rpc('ah_invoice_state')
        bill, = [r for r in mixed_book['rows'] if r['auftragId'] == mixed['id']]
        assert bill['subtotal'] == 50 and bill['total'] == 54.05, bill
        assert [p.get('rabatt', 0) for p in bill['positionen']] == [100, 0]
        mixed_state = state()
        mixed_redemption, = [r for r in mixed_state['redemptions'] if r['status'] == 'active']
        assert mixed_redemption['bill'] == bill['id'] and mixed_redemption['job'] == mixed['id']
        assert mixed_state['promises'][0]['remaining'] == 0
        customer_html = a.evaluate('bill=>generatePdfRechnung(bill.id,bill)', bill)
        assert isinstance(customer_html, str) and '<html' in customer_html
        no_private(customer_html, 'Kundenrechnung und Zahlungsdruckansicht')
        assert internal_doc['number'] not in customer_html and 'Interne Rechnung' not in customer_html
        customer_print = a.context.new_page()
        customer_print.set_content(customer_html, wait_until='load')
        customer_print.pdf(path=str(artifacts / 'kundenrechnung.pdf'), format='A4')
        no_private(''.join(p.get_text() for p in fitz.open(artifacts / 'kundenrechnung.pdf')), 'Kunden-PDF')
        customer_print.close()
        rpc('ah_invoice_commit', {'p_request_id': str(uuid4()), 'p_payload': {'action': 'change',
            'rows': [{**bill, 'status': 'storniert'}]}})
        after_void = state()
        assert after_void['promises'][0]['remaining'] == 1
        assert next(r for r in after_void['redemptions'] if r['id'] == mixed_redemption['id'])['status'] == 'reversed'
        bill_before = rpc('ah_invoice_state')
        for page in (a, b):
            page.evaluate("()=>{ahVehicleBilling.reset();closeModal('rechnung');}")
        checks.append('Gemischte Rechnung verbraucht die geprüfte Zusage atomar nur für bewusst gewählte Positionen; geänderter Entwurf wird gesperrt und Rechnungsstorno korrigiert den Anspruch')

        open_history()
        reveal(dialog.locator('#avh-note-new'))
        dialog.locator('#avh-note-new').click()
        conflicted_note = 'Eigener noch ungeprüfter Entwurf ' + private_note
        dialog.locator('#avh-note').fill(conflicted_note)
        history('note', current=state(), data={'text': 'Notiz des zweiten synthetischen Geräts'})
        history_submit()
        expect(dialog.locator('#avh-conflict')).to_be_visible()
        expect(dialog.locator('#avh-note')).to_have_value(conflicted_note)
        notes_after_conflict = state()['notes']
        for attempt in range(2):
            dialog.locator('#avh-save').evaluate('(button)=>button.click()')
            settle()
            assert state()['notes'] == notes_after_conflict
        dialog.locator('#avh-refresh').click()
        expect(dialog.locator('#avh-rebase')).to_be_visible()
        expect(dialog.locator('#avh-note')).to_have_value(conflicted_note)
        dialog.locator('#avh-rebase').click()
        history_submit()
        assert state()['notes'][-1]['text'] == conflicted_note
        dialog.locator('#avh-close').click()
        checks.append('Privater Entwurf übersteht CAS-Konflikt; wiederholtes Speichern überschreibt nichts und erst der bewusste Vergleich erlaubt die Übernahme')

        # A→B→A darf eine alte Zusage und einen offenen Entwurf nicht wieder
        # still aktivieren. Die aktuelle sichtbare Halter-ID allein genügt nicht.
        open_history()
        dialog.locator('#avh-promise-new').click()
        dialog.locator('#avh-promise-scope').fill('Alter Entwurf vor Halterwechsel ' + private_promise)
        stale_rev = state()['rev']
        owner_before = state()['ownerRev']
        common_change('fahrzeuge', 1, {'kundeId': other_buyer_id})
        common_change('fahrzeuge', 1, {'kundeId': buyer_id})
        after_aba = state()
        assert after_aba['ownerRev'] > owner_before and after_aba['rev'] > stale_rev
        assert after_aba['promises'][0]['eligible'] is False
        assert after_aba['promises'][0]['remaining'] == 1
        dialog.locator('#avh-reviewed').check()
        dialog.locator('#avh-save').evaluate('(button)=>button.click()')
        settle()
        expect(dialog.locator('#avh-conflict')).to_be_visible()
        assert len(state()['promises']) == 1
        # Ohne neuen Kontextabgleich ist auch ein zweiter Save gesperrt.
        dialog.locator('#avh-save').evaluate('(button)=>button.click()')
        settle()
        assert len(state()['promises']) == 1
        dialog.locator('#avh-close').click()
        dialog.locator('#avh-discard').click()
        dialog.locator('#avh-close').click()
        checks.append('Halterwechsel A→B→A bleibt über ownerRev erkennbar; alte Zusage und alter Entwurf werden nicht ungeprüft übertragen')

        closed_period = copy.deepcopy(state()['periods'][0])
        open_history()
        dialog.locator('#avh-acquire').click()
        dialog.locator('#avh-purchase-date').fill(at(0))
        dialog.locator('#avh-purchase-price').fill('17200')
        history_submit()
        reacquired = state()
        assert len(reacquired['periods']) == 2
        assert next(p for p in reacquired['periods'] if p['id'] == period['id']) == closed_period
        second, = [p for p in reacquired['periods'] if p['id'] != period['id']]
        assert second['state'] == 'owned' and second['purchaseCHF'] == 17200
        assert reacquired['summary']['currentPeriod'] == second['id']
        assert reacquired['promises'][0]['eligible'] is False
        assert next(f for f in public_snapshot()['data']['fahrzeuge'] if f['id'] == 1).get('kundeId') is None
        assert rpc('ah_invoice_state') == bill_before
        dialog.locator('#avh-close').click()
        checks.append('Erneuter Ankauf eröffnet eine zweite Besitzperiode; der abgeschlossene Verkauf mit Garantie, Kosten und alter Käuferzusage bleibt unverändert')

        older_job = customer_job('Service des früheren Halters', customer_id=1, vehicle=3)
        common_change('fahrzeuge', 3, {'kundeId': buyer_id})
        other_vehicle = state(3)
        history('promise', vehicle=3, current=other_vehicle, data={'buyer': buyer_id, 'period': None,
            'kind': 'service', 'text': 'Zusage an aktuellen Halter ' + private_promise,
            'publicText': public_promise, 'qty': 1, 'validFrom': at(0), 'validUntil': at(365),
            'released': True, 'reviewed': True})
        for user in ('admin', 'pascal'):
            old_hint = raw_rpc('ah_vehicle_history', history_args('hint', vehicle=3,
                data={'job': older_job['id']}), user)
            assert old_hint.get('error') or (not old_hint['data'].get('hints') and not old_hint['data'].get('openServices')), old_hint
        current_job = customer_job('Service des aktuellen Halters', customer_id=buyer_id, vehicle=3)
        current_hint = history('hint', vehicle=3, data={'job': current_job['id']}, user='pascal')
        assert public_promise in json.dumps(current_hint, ensure_ascii=False)
        no_private(current_hint, 'Werkstatthinweis des passenden aktuellen Halters')
        checks.append('Ein alter Auftrag eines früheren Halters zeigt keine Zusage des neuen Käufers; der passende aktuelle Auftrag erhält nur den freigegebenen Hinweis')

        stock_key = 'a:radar.stock.vehicle-history-local'
        garage_id = reacquired['garage']
        stock_offer = {'kind': 'stock', 'garageId': garage_id, 'status': 'sold',
            'marke': 'Testmarke', 'modell': 'Occasion 4', 'gear': 'manual', 'year': 2020,
            'typ': 'Combi', 'km': 87500}
        stock_offer['deal'] = {'garageId': garage_id,
            'identity': json.dumps([stock_key, 'testmarke', 'occasion 4', 'manual', 2020, 'combi', 87500], separators=(',', ':')),
            'boughtOn': at(-100), 'soldOn': at(-80), 'receipt': 'SYNTHETISCH-2026-4',
            'verified': True, 'purchase': 1234567, 'sale': 1500001}
        source = rpc('ah_sales_save', {'p_key': stock_key, 'p_rev': 0, 'p_data': stock_offer})
        owner4 = state(4)['ownerRev']
        current_holder4 = next(f for f in public_snapshot()['data']['fahrzeuge'] if f['id'] == 4)['kundeId']
        open_history(4)
        dialog.locator('#avh-stock-attach').click()
        expect(dialog.locator('#avh-stock-source')).to_be_visible()
        expect(dialog.locator('#avh-stock-source')).to_have_value('')
        expect(dialog.locator('#avh-buyer')).to_have_value('')
        expect(dialog.locator('#avh-reviewed')).not_to_be_checked()
        dialog.locator('#avh-stock-source').select_option(stock_key)
        dialog.locator('#avh-buyer').select_option(str(buyer_id))
        changed_offer = copy.deepcopy(stock_offer)
        changed_offer['internalNote'] = 'Bewusst nachträglich auf Gerät B geändert'
        changed_source = rpc('ah_sales_save', {'p_key': stock_key, 'p_rev': source['rev'], 'p_data': changed_offer})
        history_submit()
        expect(dialog.locator('#avh-conflict')).to_be_visible()
        assert state(4)['periods'] == []
        dialog.locator('#avh-save').evaluate('(button)=>button.click()')
        settle()
        assert state(4)['periods'] == []
        dialog.locator('#avh-close').click()
        dialog.locator('#avh-discard').click()
        dialog.locator('#avh-close').click()
        open_history(4)
        dialog.locator('#avh-stock-attach').click()
        dialog.locator('#avh-stock-source').select_option(stock_key)
        dialog.locator('#avh-buyer').select_option(str(buyer_id))
        history_submit()
        attached = state(4)
        attached_period, = attached['periods']
        assert attached_period['source'] == stock_key and attached_period['buyer'] == buyer_id
        assert attached_period['purchaseCHF'] == 12345.67 and attached_period['saleCHF'] == 15000.01
        assert attached_period['warranty']['type'] == 'unknown'
        assert attached['ownerRev'] == owner4
        assert next(f for f in public_snapshot()['data']['fahrzeuge'] if f['id'] == 4)['kundeId'] == current_holder4
        assert rpc('ah_sales_read', {'p_key': stock_key})[stock_key] == changed_source
        duplicate_source = raw_rpc('ah_vehicle_history', history_args('attach_stock', vehicle=4,
            current=attached, data={'key': stock_key, 'stockRev': changed_source['rev'], 'buyer': buyer_id, 'reviewed': True}))
        assert 'AH_VEHICLE_STOCK_ATTACHED' in duplicate_source.get('error', {}).get('message', ''), duplicate_source
        assert len(state(4)['periods']) == 1
        dialog.locator('#avh-close').click()
        checks.append('Bestehender bestätigter Abschluss wird nach bewusster Fahrzeug-/Käuferwahl einmalig übernommen; veraltete Quellrevision sperrt, Centbeträge und heutiger Halter bleiben erhalten')

        # Der vorhandene Voll-Export ist eine bewusst geschützte Adminfunktion.
        # Private Perioden gehören dort in die gesonderten JSON-Vollstände; sie
        # dürfen keine Kundenbelege oder allgemeineren Export-PDFs verändern.
        archive = rpc('ah_garage_archive')
        private_export = archive.get('vehicleHistory')
        assert isinstance(private_export, list)
        assert all(marker in json.dumps(private_export, ensure_ascii=False) for marker in private_markers)
        no_private({k: v for k, v in archive.items() if k != 'vehicleHistory'}, 'allgemeine Bereiche des geschützten Voll-Exports')
        a.evaluate("showPage('einstellungen')")
        a.locator('#ah-export-go').click()
        expect(a.locator('#ah-export-download')).to_be_visible(timeout=20000)
        with a.expect_download() as event:
            a.locator('#ah-export-download').click()
        with zipfile.ZipFile(event.value.path()) as bundle:
            assert bundle.testzip() is None
            for name in bundle.namelist():
                raw = bundle.read(name)
                if name.endswith('.pdf'):
                    no_private(''.join(p.get_text() for p in fitz.open(stream=raw, filetype='pdf')), 'Export-PDF ' + name)
                elif name == 'Daten/Autohelfer.json':
                    data = json.loads(raw)
                    assert all(marker in json.dumps(data.get('vehicleHistory'), ensure_ascii=False) for marker in private_markers)
                    no_private({k: v for k, v in data.items() if k != 'vehicleHistory'}, 'allgemeine Exportdaten')
                else:
                    no_private(raw.decode('utf-8-sig', errors='replace'), 'Exportdatei ' + name)
        mechanic.evaluate("showPage('einstellungen')")
        assert mechanic.locator('#ah-export').count() == 0
        for name in ('ah_garage_archive', 'ah_invoice_state'):
            blocked = raw_rpc(name, user='pascal')
            assert blocked.get('error') and blocked.get('data') is None, blocked

        # Die vorhandene KI-Suche wird nur durch einen simulierten fetch bedient.
        # Ihr tatsächlich erzeugter Request muss die private Akte ausschliessen.
        a.evaluate("""async()=>{showPage('fahrzeuge');const original=fetch;testSearchPayload=null;
          window.fetch=async(url,options)=>{if(String(url).includes('api.anthropic.com')){
            testSearchPayload=JSON.parse(options.body);return new Response(JSON.stringify({content:[
              {text:JSON.stringify({ids:[1],erklaerung:'Lokaler simulierter Treffer'})}]}),
              {status:200,headers:{'content-type':'application/json'}});}return original(url,options);};
          try{el('fz-ki-input').value='Testmarke Occasion';await fzKiSearch();}finally{window.fetch=original;}
        }""")
        no_private(a.evaluate('testSearchPayload'), 'simulierter Suchdienst-Request')
        assert a.evaluate('testSearchPayload!==null')
        a.evaluate("ahDesk.answer('Zeig mir die offenen Rechnungen.')")
        no_private(a.locator('body').inner_text(), 'sichtbare Antwort des bestehenden Assistenten')
        for page in (a, b, mechanic):
            assert not contains_private_storage(page)
        checks.append('Mechaniker-RPC, gemeinsamer Stand, Assistent, simulierter Suchdienst und Kundenbelege sind markerfrei; private Vollstände werden nur im geschützten Admin-Export gesondert ausgegeben')

        # Absichtlich angehaltene echte RPC-Antworten kommen nach Rollen-,
        # Benutzer-, Garagen-, Epoch- und Betriebsmoduswechseln zurück. Sie dürfen
        # keinen privaten DOM und keinen gespeicherten Sitzungsentwurf beleben.
        delay_read = """()=>{const original=ahSyncRpc;testDelayHeld=false;testDelayRelease=null;testDelayError=null;
          ahSyncRpc=function(name,args){if(name==='ah_vehicle_history'&&args.p_action==='read'&&!testDelayHeld){
            testDelayHeld=true;ahSyncRpc=original;
            const actual=Promise.resolve(original(name,args)).then(value=>({value}),error=>({error}));
            return new Promise((resolve,reject)=>{testDelayRelease=async()=>{
              const result=await actual;testDelayError=result.error?.message||null;
              if(result.error)reject(result.error);else resolve(result.value);};});}
            return original(name,args);};testDelayedOpen=ahVehicleHistory.open(1);}"""
        changes = {
            'rolle': "CURRENT_PROFILE.rolle='mechaniker'",
            'benutzer': "AH_SYNC.actor='synthetischer-anderer-benutzer'",
            'garage': "AH_SYNC.garage='synthetische-andere-garage'",
            'epoch': 'AH_SYNC.epoch++',
            'betriebsart': "document.documentElement.dataset.m51='live'",
        }
        for label, change in changes.items():
            probe = session()
            if label == 'rolle':
                open_history(page=probe)
                reveal(probe.locator('#avh-note-new'))
                probe.locator('#avh-note-new').click()
                probe.locator('#avh-note').fill('Privater Sitzungsentwurf ' + private_note)
                probe.locator('#avh-close').click()
                probe.locator('#avh-keep').click()
            probe.evaluate(delay_read)
            probe.wait_for_function('testDelayHeld')
            probe.evaluate(change)
            expect(probe.locator('#avh-dialog')).not_to_be_visible()
            probe.evaluate('async()=>{await testDelayRelease();await testDelayedOpen;}')
            assert probe.evaluate('testDelayError') in (None, 'AH_SESSION_CHANGED'), label
            assert not probe.locator('#avh-dialog').inner_text()
            no_private(probe.locator('body').inner_text(), 'verspätete Antwort nach ' + label)
            assert not contains_private_storage(probe)
            probe.context.close()
        probe = session()
        probe.evaluate(delay_read)
        probe.wait_for_function('testDelayHeld')
        probe.locator('#avh-close').click()
        open_history(2, probe)
        probe.evaluate('async()=>{await testDelayRelease();await testDelayedOpen;}')
        assert probe.evaluate('testDelayError') is None
        no_private(probe.locator('#avh-dialog').inner_text(), 'verspätete Antwort nach Fahrzeugwechsel')
        assert internal_doc['number'] not in probe.locator('#avh-dialog').inner_text()
        probe.context.close()
        checks.append('Verspätete echte Antworten bleiben nach Rollen-, Benutzer-, Garagen-, Epoch-, Modus- und Fahrzeugwechsel verworfen; private Sitzungsentwürfe verschwinden beim Scopewechsel')
        assert not errors and not external, (errors, external)
        (artifacts / 'checks.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps({'checks': checks, 'screenshots': len(list(artifacts.glob('fahrzeugakte-*.png'))),
            'realDevices': False, 'externalActions': 0}, ensure_ascii=False))
        browser.close()
    except Exception:
        for name in ('a', 'b', 'mechanic'):
            page = locals().get(name)
            if page is not None:
                try:
                    diagnostic = page.evaluate("""()=>({history:testHistoryCalls.map(({promise,...call})=>call),
                      historyText:document.getElementById('avh-dialog')?.innerText,
                      billingText:document.getElementById('avb-dialog')?.innerText,
                      vehicles:db.fahrzeuge.map(f=>({id:f.id,kundeId:f.kundeId,besitzHistory:f.besitzHistory})),
                      sync:{phase:AH_SYNC.phase,epoch:AH_SYNC.epoch,error:AH_SYNC.error,conflict:AH_SYNC.conflict}})""")
                    (artifacts / ('fehler-' + name + '.json')).write_text(json.dumps(diagnostic, ensure_ascii=False, indent=2) + '\n')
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
