"""Ein Garagentag: simuliertes Diktat bis zum geprüften Rechnungsentwurf.

Eine flüchtige lokale Testgarage, ein Kundenauftrag und getrennte Büro-,
Kunden- und Werkstattkontexte. Keine echte Sprache, Bestellung oder Rechnung.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(os.environ.get('AH_TEST_REPO_ROOT') or Path(__file__).resolve().parents[1]).resolve()
artifacts = Path(os.environ.get('TEST_ARTIFACT_DIR') or root / 'test-results/crm-alltag/garage-day-step7/after')
artifacts.mkdir(parents=True, exist_ok=True)
sentence = 'Bremsen vorne ersetzen, zwei Bremsscheiben, ein Satz Beläge, eineinhalb Stunden Arbeit.'
disc = 'Bremsscheiben vorne · geprüft'
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
 !AH_SYNC.outbox.length && !AH_SYNC.pump && !AH_SYNC.conflict && !AH_SYNC.error"""
checks, views, errors, external_actions, contexts = [], [], [], [], []
manifest = {'source': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip(),
            'testSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            'method': 'Lokales PGlite, Chromium-Grössensimulation, bewusste Web-Speech-Attrappe',
            'limits': ['Kein echtes Mikrofon, kein Dialekt- oder Gerätetest.',
                       '90 Minuten sind bewusst eingegebene synthetische Arbeitszeit, keine gemessene Mitarbeiterzeit.',
                       'Kein Versand, kein Lieferantenportal, keine Bestellung und keine ausgestellte Rechnung.'],
            'checks': checks, 'views': views}
voice_mock = """()=>{
 window.voiceRecords=[];
 window.SpeechRecognition=window.webkitSpeechRecognition=class {
  start(){voiceRecords.push(this);this.onstart?.();}
  stop(){this.onend?.();} abort(){this.aborted=true;this.onend?.();}
 };
 window.voiceResult=(text,record=voiceRecords.at(-1),handler=record?.onresult)=>{
  const row=[{transcript:text,confidence:1}];row.isFinal=true;
  handler?.({resultIndex:0,results:[row]});
 };
}"""
cart_mock = """config=>{
 window.partsSimulation={...config,calls:[]};
 Object.defineProperty(_sb,'functions',{value:{invoke:async(name,{body})=>{
  partsSimulation.calls.push({name,body});
  if(body.action==='connection')return {data:{mode:'test',configured:false,enabled:false},error:null};
  const a=db.auftraege.find(a=>a.id===1);
  const data={mode:'test',job:body.job,ready:true,preview:'a'.repeat(64),
   queries:a.material.filter(p=>p.bestellStatus==='offen').map(p=>({query:p.artNr,requested_quantity:p.menge})),omitted:0};
  if(body.action!=='status')data.remoteId='12345678-1234-4123-8123-123456789abc';
  if(body.action==='pull')data.items=structuredClone(partsSimulation.items);
  return {data,error:null};
 }}});
}"""
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          env={**os.environ, 'AH_TEST_MODES': '1'}, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True)

try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(line)['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()

    def rpc(name, args, user='admin'):
        request = urllib.request.Request(base + '/__test/rpc',
                                        data=json.dumps({'name': name, 'args': args}).encode(),
                                        headers={'content-type': 'application/json', 'x-test-user': fixture['users'][user]})
        reply = json.load(urllib.request.urlopen(request))
        assert not reply.get('error'), reply
        return reply['data']

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     headless=True, args=['--no-sandbox', '--disable-background-networking'])

        def visit(user='admin', width=390):
            context = browser.new_context(viewport={'width': width, 'height': 844}, locale='de-CH',
                                          timezone_id='Europe/Zurich', service_workers='block',
                                          is_mobile=width < 600, has_touch=width < 600, reduced_motion='reduce')
            contexts.append(context)
            context.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");")

            def local(route):
                req = route.request
                if req.url.startswith(base + '/'):
                    return route.continue_()
                if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    return route.fulfill(content_type='text/javascript', body=sdk)
                if req.method != 'GET' or req.is_navigation_request() or req.resource_type in ('xhr', 'fetch'):
                    external_actions.append({'method': req.method, 'type': req.resource_type})
                return route.abort()

            context.route('**/*', local)
            page = context.new_page()
            page.set_default_timeout(10000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(base, wait_until='load')
            page.wait_for_function(ready)
            expect(page.locator('#m51-badge')).to_contain_text('Testbetrieb')
            page.evaluate(voice_mock)
            return page

        def shot(page, name, target):
            assert target.evaluate('e=>e.scrollWidth<=e.clientWidth+1'), name
            page.screenshot(path=str(artifacts / (name + '.png')), animations='disabled')
            views.append({'name': name, 'width': page.viewport_size['width'],
                          'height': page.viewport_size['height'], 'theme': page.evaluate('document.documentElement.dataset.theme')})

        def job(page):
            return page.evaluate('structuredClone(db.auftraege.find(a=>a.id===1))')

        try:
            admin = visit()
            admin.evaluate("""async()=>{
              Object.assign(FIRMA,{name:'Synthetische Testgarage',strasse:'Testweg',nr:'1',plz:'4000',ort:'Teststadt'});
              Object.assign(db.kunden[0],{vorname:'Mara',nachname:'Muster',firma:'',email:'mara@example.test',
                mobile:'079 000 00 00',sprache:'de',strasse:'Testweg 1',plz:'4000',ort:'Teststadt'});
              Object.assign(db.fahrzeuge[0],{marke:'VW',modell:'Golf',kennzeichen:'BL 100001',vin:'WVWZZZ1KZ6W000001'});
              for(const a of db.auftraege)Object.assign(a,{datum:isoDate(0),abholDatum:isoDate(0),
                status:a.id===1?'offerte':'storniert',beschreibung:a.id===1?'Bremsen prüfen':'Nicht Teil des Beispieltags',
                material:[],positionen:[],diverses:[],mechMaterial:[],zeiterfassung:[],checkliste:[],notizen:'',
                geplantH:1.5,mechanikerName:'Pascal Runser',materialPlan:{mode:'none',diagnosis:false,items:[]}});
              if(saveDb()===false)throw Error('Lokale Beispielgarage nicht gespeichert');await ahSyncFlush();
            }""")
            admin.wait_for_function(ready)
            original = job(admin)
            manifest['fixture'] = {'day': original['datum'], 'customer': 'Mara Muster', 'vehicle': 'VW Golf · BL 100001',
                                   'job': 1, 'sentence': sentence, 'explicitTestPricesCHF': {'workPerHour': 120, 'discEach': 80, 'padSet': 60}}
            admin.evaluate("openModal('auftrag',1)")
            editor = admin.locator('#modal-auftrag')
            voice = admin.locator('#avd-dialog')
            admin.locator('#ae-voice-draft').click()
            expect(voice).to_be_visible()
            assert admin.evaluate('voiceRecords.length') == 0
            admin.locator('#avd-mic').click()
            assert admin.evaluate("voiceRecords.length===1&&voiceRecords[0].lang==='de-CH'")
            admin.evaluate('text=>voiceResult(text)', sentence)
            admin.evaluate('voiceRecords.at(-1).onend?.()')
            expect(admin.locator('#avd-text')).to_have_value(sentence)
            assert job(admin) == original
            assert admin.evaluate('[...(aeDraft().positionen||[]),...(aeDraft().material||[])]') == []
            admin.locator('#avd-review').click()

            def prices_and_correction(check_unknown=False):
                rows = voice.locator('[data-avd-row]')
                expect(rows).to_have_count(3)
                review = []
                for i in range(rows.count()):
                    row = rows.nth(i)
                    description = row.locator('[data-avd-description]').input_value()
                    qty = float(row.locator('[data-avd-qty]').input_value().replace(',', '.'))
                    unit = row.locator('[data-avd-unit]').input_value()
                    if check_unknown:
                        expect(row.locator('[data-avd-price]')).to_have_value('')
                    if 'bremsscheib' in description.lower():
                        assert qty == 2 and unit.lower() in ('stk', 'stk.', 'stück', 'stueck')
                        row.locator('[data-avd-description]').fill(disc)
                        price = 80
                    elif 'beläg' in description.lower() or 'belaeg' in description.lower():
                        assert qty == 1 and unit.lower() == 'satz'
                        price = 60
                    else:
                        assert qty == 1.5 and unit.lower() in ('h', 'std', 'std.', 'stunde', 'stunden')
                        price = 120
                    row.locator('[data-avd-price]').fill(str(price))
                    review.append({'description': row.locator('[data-avd-description]').input_value(),
                                   'quantity': qty, 'unit': unit, 'priceCHF': price})
                return review

            expect(admin.locator('#avd-apply')).to_be_disabled()
            manifest['reviewedLines'] = prices_and_correction(True)
            admin.locator('#avd-reviewed').check()
            voice.locator('[data-avd-row]').first.locator('[data-avd-price]').fill('120')
            expect(admin.locator('#avd-reviewed')).not_to_be_checked()
            admin.set_viewport_size({'width': 1440, 'height': 900})
            shot(admin, 'voice-reviewed-lines-1440', voice)
            admin.set_viewport_size({'width': 390, 'height': 430})
            admin.locator('#avd-text').focus()
            admin.keyboard.press('Tab')
            assert voice.evaluate('e=>e.contains(document.activeElement)')
            shot(admin, 'voice-review-390-keyboard-height', voice)
            admin.set_viewport_size({'width': 390, 'height': 844})
            admin.locator('#avd-reviewed').check()
            admin.locator('#avd-apply').click()
            first_draft = admin.evaluate('[...aeDraft().positionen,...aeDraft().material]')
            assert len(first_draft) == 3 and job(admin) == original
            admin.evaluate('text=>ahVoiceDraft.open(text)', sentence)
            admin.locator('#avd-review').click()
            prices_and_correction()
            admin.locator('#avd-reviewed').check()
            admin.locator('#avd-apply').click()
            assert admin.evaluate('[...aeDraft().positionen,...aeDraft().material]') == first_draft
            admin.locator('[data-ae-view=parts]').click()
            material_rows = editor.locator('[data-amat-id]:has(input[value="' + disc + '"])')
            expect(material_rows).to_have_count(1)
            material_rows.locator('[id^=amart-]').fill('TEST-BR-01')
            admin.locator('#btn-save-auftrag').click()
            expect(editor).to_be_hidden()
            admin.wait_for_function(ready)
            saved = job(admin)
            assert len(saved['positionen']) == 1 and len(saved['material']) == 2
            assert saved['material'][0]['artNr'] == 'TEST-BR-01'
            assert all(p.get('voiceKey') for p in saved['positionen'] + saved['material'])
            checks.append('Bewusstes de-CH-Mikrofon, Originalsatz, korrigierbarer Text, Mengen/Einheiten und ausschliesslich explizite Testpreise; doppelte Übernahme bleibt bei drei Positionen.')

            # Derselbe offene Warenkorb wird zweimal bewusst abgeglichen. Die
            # Edge-Antwort ist vollständig lokal; push/order/Portal sind verboten.
            admin.evaluate(cart_mock, {'items': [{'id': 'cart-disc', 'article': 'TEST-BR-01', 'supplierArticle': 'TEST-S-01',
                             'description': disc, 'supplier': 'Synthetischer Händler', 'qty': 2, 'currency': 'CHF',
                             'purchase': 40, 'rrp': 99, 'availability': 'AVAILABLE', 'originalQuery': 'TEST-BR-01',
                             'state': 'open', 'orderNumber': ''}]})
            for attempt in range(2):
                admin.evaluate('ahSheet.open(1)')
                sheet = admin.locator('#ah-sheet')
                cart_button = sheet.locator('[data-sheet=auteon-cart]')
                if not cart_button.is_visible():
                    sheet.locator('.ahs-extra > summary').click()
                cart_button.click()
                cart = admin.locator('#ah-parts')
                expect(cart.locator('.ahad-pick')).to_have_count(1)
                expect(cart).to_contain_text(re.compile('Position aktualisieren|Nur Netto-VK aktualisieren'))
                expect(cart).not_to_contain_text('Neue Position')
                cart.locator('.ahad-pick').check()
                cart.locator('.ahad-price').fill('80')
                cart.locator('#ahad-ok').check()
                cart.locator('#ahad-add').click()
                expect(cart).to_be_hidden()
                admin.wait_for_function(ready)
                assert len(job(admin)['material']) == 2
                assert job(admin)['material'][0]['preis'] == 80
                assert job(admin)['material'][0]['bestellStatus'] == 'offen'
                admin.evaluate('ahSheet.close()')
            assert admin.evaluate("partsSimulation.calls.every(c=>['connection','status','pull'].includes(c.body.action))")
            manifest['auteonActions'] = admin.evaluate('partsSimulation.calls.map(c=>c.body.action)')
            checks.append('Derselbe simulierte AUTEON-Artikel wird zweimal abgeglichen: zwei Materialpositionen bleiben erhalten, kein doppeltes Teil, keine Bestellung.')

            admin.evaluate('ahSheet.open(1)')
            sheet = admin.locator('#ah-sheet')
            approval_button = sheet.locator('[data-sheet=approval]')
            if not approval_button.is_visible():
                sheet.locator('.ahs-extra > summary').click()
            approval_button.click()
            approval = admin.locator('#ah-approval')
            # Position 0 = Arbeit, 1 = Bremsscheiben, 2 = Satz Beläge.
            expect(approval).to_contain_text(disc)
            expect(approval).to_contain_text('Bremsbeläge vorne')
            approval.locator('[data-optional-line="2"]').check()
            approval.locator('#aha-reviewed').check()
            approval.locator('[data-approval=create]').click()
            expect(approval.locator('#aha-link')).to_be_visible()
            link = approval.locator('#aha-link').input_value()
            assert re.fullmatch(re.escape(base) + r'/freigabe\.html#[0-9a-f]{64}', link)
            customer_context = browser.new_context(viewport={'width': 390, 'height': 844}, locale='de-CH',
                                                   timezone_id='Europe/Zurich', service_workers='block')
            contexts.append(customer_context)

            def public_route(route):
                req = route.request
                if req.url.startswith(base + '/freigabe.html'):
                    return route.continue_()
                if req.url.endswith('/rest/v1/rpc/ah_approval_customer'):
                    return route.fulfill(status=200, json=rpc('ah_approval_customer', req.post_data_json, 'other'),
                                         headers={'access-control-allow-origin': '*'})
                return route.abort()

            customer_context.route('**/*', public_route)
            customer = customer_context.new_page()
            customer.on('pageerror', lambda error: errors.append(str(error)))
            customer.goto(link)
            customer.get_by_text('Arbeiten prüfen').wait_for()
            public_text = customer.locator('body').inner_text()
            assert all(text in public_text for text in ('Bremsen vorne ersetzen', disc, 'Bremsbeläge vorne', '120.00', '80.00', '60.00'))
            assert 'Synthetischer Händler' not in public_text and '40.00' not in public_text
            customer.locator('input[type=checkbox]').uncheck()
            customer.locator('.positive').click()
            customer.get_by_text('Auftrag verbindlich freigeben').click()
            customer.get_by_text('Auswahl freigegeben').wait_for()
            shot(customer, 'customer-partial-approval-390', customer.locator('body'))
            admin.evaluate('async()=>{await ahSyncRefresh();await ahApproval.refresh();}')
            approval.locator('[data-approval=close]').click()
            admin.evaluate('ahSheet.close()')
            assert admin.evaluate("ahPartDeclined(db.auftraege.find(a=>a.id===1),'material',1)")
            assert not admin.evaluate("ahPartDeclined(db.auftraege.find(a=>a.id===1),'material',0)")
            assert admin.evaluate("!ahFitState(db.auftraege.find(a=>a.id===1),'material',0)")
            assert len(job(admin)['material']) == 2
            checks.append('Der lokale öffentliche Kundenlink bestätigt Arbeit/Bremsscheiben und lehnt den Satz Beläge ab; Freigabe erzeugt noch keinen Einbau.')

            # Explizit simulierter Eingang bereits vorhandenen Materials. Kein
            # Lieferantenaufruf und kein Bestellstatus aus einer Sprachübernahme.
            admin.evaluate("""async()=>{const a=db.auftraege.find(a=>a.id===1);
              Object.assign(a,{status:'offen',eingetroffenAm:new Date().toISOString()});
              // Zusätzlich ein eigener offener Auftrag für den Wechsel und eine geschützte Teambelegung.
              Object.assign(db.auftraege.find(j=>j.id===2),{status:'offen',eingetroffenAm:new Date().toISOString()});
              Object.assign(db.auftraege.find(j=>j.id===3),{status:'offen',mechanikerName:'Ruben Costa'});
              a.material[0].bestellStatus='eingetroffen';
              if(saveDb()===false)throw Error('Lokaler Eingang nicht gespeichert');await ahSyncFlush();
            }""")
            admin.wait_for_function(ready)
            mechanic = visit('pascal')
            mechanic.evaluate('mfsOpen(1)')
            # Der Zeitentwurf gehört zum geöffneten Auftrag. Ein bereits
            # zugestellter Klick des alten Dialogs darf nach dem Wechsel weder
            # dem alten noch dem neuen Auftrag Zeit hinzufügen.
            before_time_switch = mechanic.evaluate('db.auftraege.map(a=>({id:a.id,sessions:a.zeiterfassung}))')
            mechanic.locator('[data-mf-section=time] > summary').click()
            mechanic.locator('#mfs-add-time').click()
            mechanic.locator('#mfs-zeit-manuell').fill('15')
            mechanic.evaluate("window.obsoleteTimeButton=el('mfs-zeit-ok');mfsOpen(2)")
            expect(mechanic.locator('[data-mfs-cancel=zeit]')).to_have_count(0)
            assert mechanic.evaluate("_mfsAuftragId===2 && el('mfs-body').dataset.mfJob==='2'")
            mechanic.evaluate('obsoleteTimeButton.click()')
            mechanic.evaluate('ahSyncRefresh()')
            mechanic.wait_for_function(ready)
            assert mechanic.evaluate('db.auftraege.map(a=>({id:a.id,sessions:a.zeiterfassung}))') == before_time_switch
            checks.append('Auftragswechsel schliesst den alten Zeitdialog; auch dessen verspäteter Klick bucht weder beim alten noch beim neuen Auftrag Zeit.')
            # Auch bei einem gesperrten Wechsel darf der alte Zeitentwurf nicht mehr auslösen.
            assert mechanic.evaluate("db.auftraege.find(a=>a.id===3).nurPlanung===true")
            mechanic.locator('[data-mf-section=time] > summary').click()
            mechanic.locator('#mfs-add-time').click()
            mechanic.locator('#mfs-zeit-manuell').fill('20')
            mechanic.evaluate("""()=>{
              window.obsoleteTimeButton=el('mfs-zeit-ok');
              mfsAddPos('material');el('mfp-desc').value='Alter Entwurf';window.oldPosition=el('mfp-save');
              mfsDocsAdd({files:[new File(['Beispiel'],'Beispiel.pdf')]});
              window.oldLabel=document.querySelector('.mfs-doc-lbl-btn');
              mfsOpen(3)
            }""")
            expect(mechanic.locator('[data-mfs-cancel=doc],#mfs-add-panel')).to_have_count(0)
            expect(mechanic.locator('[data-mfs-cancel=zeit]')).to_have_count(0)
            assert mechanic.evaluate("_mfsAuftragId===null && !el('mech-fullscreen').classList.contains('open') && !el('mfs-body').childElementCount")
            mechanic.evaluate('obsoleteTimeButton.click();oldPosition.click();oldLabel.click()')
            mechanic.evaluate('ahSyncRefresh()')
            mechanic.wait_for_function(ready)
            assert mechanic.evaluate('db.auftraege.map(a=>({id:a.id,sessions:a.zeiterfassung}))') == before_time_switch
            assert mechanic.evaluate("db.auftraege.some(a=>a.id===2 && !a.material.length && !a.dokumente.length)")
            assert all(not a['zeiterfassung'] for a in rpc('ah_workshop_snapshot', {})['data']['auftraege'])
            checks.append('Bei einer fremden Teambelegung bleiben Details gesperrt. Der alte Zeitdialog kann keine Buchung mehr auslösen.')
            mechanic.evaluate('mfsOpen(1)')
            mechanic.locator('.mfs-btn-start').click()
            fit = mechanic.locator('.mf-fit')
            expect(fit).to_contain_text('Abgelehnt')
            expect(fit.locator('[data-fit]')).to_have_count(2)
            expect(mechanic.locator('.mfs-complete-btn')).to_be_disabled()
            fit.locator('.mf-fit-row').filter(has_text=disc).locator('[data-fit=verbaut]').click()
            mechanic.locator('.mfs-btn-stop').click()
            time_details = mechanic.locator('[data-mf-section=time]')
            time_details.locator('summary').click()
            time_details.locator('button[onclick="mfsAddZeit()"]').click()
            mechanic.locator('#mfs-zeit-manuell').fill('90')
            mechanic.locator('#mfs-zeit-ok').click()
            mechanic.wait_for_function("db.auftraege.find(a=>a.id===1).zeiterfassung.some(s=>s.manuell&&Math.round((new Date(s.stop)-new Date(s.start))/60000)===90)")
            expect(mechanic.locator('.mfs-complete-btn')).to_be_enabled()
            mechanic.locator('.mfs-complete-btn').click()
            mechanic.evaluate('ahSyncFlush()')
            admin.evaluate('ahSyncRefresh()')
            admin.wait_for_function("db.auftraege.find(a=>a.id===1).status==='fertig'")
            assert admin.evaluate("ahFitState(db.auftraege.find(a=>a.id===1),'material',0)==='verbaut'")
            assert admin.evaluate("ahPartDeclined(db.auftraege.find(a=>a.id===1),'material',1)")
            assert len(job(admin)['material']) == 2
            manifest['fulfilledLines'] = admin.evaluate('ahJobLines(db.auftraege.find(a=>a.id===1),true).rows')
            assert [p['beschreibung'] for p in manifest['fulfilledLines']] == ['Bremsen vorne ersetzen', disc]
            checks.append('Werkstatt bestätigt nur die freigegebenen Bremsscheiben als verbaut und erfasst bewusst 90 synthetische Arbeitsminuten; abgelehnte Beläge bleiben gesperrt.')

            # Verspätete Erkennung nach Abbruch darf keinen anderen Auftrag ändern.
            admin.evaluate("openModal('auftrag',2);ahVoiceDraft.open()")
            admin.locator('#avd-mic').click()
            admin.evaluate("window.lateRecord=voiceRecords.at(-1);window.lateVoice=lateRecord.onresult;ahVoiceDraft.close();closeModal('auftrag');openModal('auftrag',3)")
            before_foreign = admin.evaluate('JSON.stringify(aeDraft())')
            admin.evaluate('text=>voiceResult(text,lateRecord,lateVoice)', sentence)
            assert admin.evaluate('JSON.stringify(aeDraft())') == before_foreign
            assert admin.evaluate('db.auftraege.find(a=>a.id===3).material.length') == 0
            admin.evaluate("closeModal('auftrag')")
            checks.append('Verspätetes simuliertes Mikrofonresultat nach Abbruch und Auftragswechsel verändert keinen fremden Entwurf.')

            admin.evaluate('ahSheet.open(1)')
            sheet.locator('[data-sheet=approve]').click()
            sheet.locator('[data-sheet=bill]').click()
            invoice = admin.locator('#modal-rechnung')
            expect(invoice).to_be_visible()
            invoice_rows = invoice.locator('#pos-tbody tr[data-pid]')
            expect(invoice_rows).to_have_count(2)
            final_lines = []
            for i in range(invoice_rows.count()):
                row = invoice_rows.nth(i)
                final_lines.append({'description': row.locator('[id^=pdesc-]').input_value(),
                                    'quantity': float(row.locator('[id^=pmenge-]').input_value()),
                                    'priceCHF': float(row.locator('[id^=ppreis-]').input_value())})
            assert final_lines == [{'description': 'Bremsen vorne ersetzen', 'quantity': 1.5, 'priceCHF': 120},
                                   {'description': disc, 'quantity': 2, 'priceCHF': 80}], final_lines
            assert admin.evaluate('db.rechnungen.length') == 0
            assert rpc('ah_invoice_state', {})['rows'] == []
            manifest['invoiceDraftLines'] = final_lines
            for width in (390, 1440):
                admin.set_viewport_size({'width': width, 'height': 844})
                for theme in ('light', 'dark'):
                    admin.evaluate('t=>document.documentElement.dataset.theme=t', theme)
                    shot(admin, f'invoice-draft-{width}-{theme}', invoice)
            admin.set_viewport_size({'width': 390, 'height': 430})
            invoice_rows.first.locator('[id^=pdesc-]').focus()
            admin.keyboard.press('Tab')
            assert invoice.evaluate('e=>e.contains(document.activeElement)')
            shot(admin, 'invoice-draft-390-keyboard-height', invoice)
            checks.append('Nach eigener interner Abnahme enthält der Rechnungsentwurf genau 1.5 Stunden Arbeit und zwei verbaute Bremsscheiben; keine Beläge und kein ausgestellter Beleg.')
            assert not errors and not external_actions, (errors, external_actions)
            manifest['result'] = 'passed'
            manifest['externalActions'] = external_actions
            browser.close()
            print('OK · ' + '\nOK · '.join(checks))
            print('Lokale Simulation: keine echten Geräte, Spracherkennung, Bestellungen oder ausgestellten Rechnungen.')
        except Exception:
            for name in ('admin', 'mechanic', 'customer'):
                page = locals().get(name)
                if page is not None and not page.is_closed():
                    page.screenshot(path=str(artifacts / (name + '-failure.png')), full_page=True, animations='disabled')
                    (artifacts / (name + '-failure.txt')).write_text(page.locator('body').inner_text())
            raise

except Exception as error:
    manifest['result'] = 'failed'
    manifest['error'] = str(error)
    raise
finally:
    (artifacts / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    server.terminate()
    server.wait(timeout=15)
