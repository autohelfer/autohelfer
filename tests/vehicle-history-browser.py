"""Private Fahrzeugperioden: lokaler Lebenszyklus, zwei Geräte und Offenlegungsschutz.

Alle Preise, Personen, Zusagen und Dokumente sind synthetisch. Fremdanfragen
werden gesperrt; Sprache, Popup und Druck werden bewusst lokal simuliert.
AH_TEST_REPO_ROOT erlaubt einen unabhängigen Testworktree gegen integrierten Code.
Die Datumsbasis stammt ausschliesslich aus der privaten serverseitigen Antwort.
"""
import copy
from datetime import date, timedelta
import io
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
              if(name==='ah_vehicle_history')testHistoryCalls.push({args:structuredClone(args),promise:Promise.resolve(pending).catch(()=>null)});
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
            count = page.evaluate("testHistoryCalls.filter(c=>!['read','hint'].includes(c.args.p_action)).length")
            button.click()
            page.wait_for_function("n=>testHistoryCalls.filter(c=>!['read','hint'].includes(c.args.p_action)).length>n", arg=count)
            settle(page)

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
        editor.locator('[data-ae-view=more]').click()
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

        a.evaluate('id=>ahVehicleBilling.openInternal(id)', internal['id'])
        billing = a.locator('#avb-dialog')
        form = billing.locator('#avb-cost-form')
        expect(form).to_be_visible()
        expect(form.locator('[name=period]')).to_have_value(period['id'])
        expect(form.locator('[name=period] option:checked')).to_contain_text(at(-30))
        for key, value in {'rate': '65', 'hours': '1.5', 'material': '120.25', 'external': '35'}.items():
            form.locator('[name=' + key + ']').fill(value)
        form.locator('[name=reviewed]').check()
        write_click(form.locator('[type=submit]'))
        expect(billing).to_contain_text('Interne Rechnung')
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
        assert not errors and not external, (errors, external)
        browser.close()
    except Exception:
        for name in ('a', 'b', 'mechanic'):
            page = locals().get(name)
            if page is not None:
                try:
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
