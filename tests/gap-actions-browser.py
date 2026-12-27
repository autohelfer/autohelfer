"""Manuelle Übergabe und Terminentwürfe, ausschliesslich lokale Testdaten."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
errors, external = [], []
try:
    first = server.stdout.readline()
    if not first:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(first)['port'])
    seed = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    data = seed['data']
    data['kunden'][0].update(vorname='Mia', nachname='Testperson', email='mia@example.test', mobile='079 000 00 00')
    for job in data['auftraege'][:2]:
        job.update(status='offerte', beschreibung='Licht einstellen', geplantH=1.5,
                   notizen='Nur intern 17539', ankunft='', abholung='',
                   positionen=[dict(typ='arbeit', beschreibung='Licht einstellen', menge=1, preis=100, rabatt=0)])
    create = urllib.request.Request(base + '/__test/rpc', headers={
        'content-type': 'application/json', 'x-test-user': seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import', args=dict(p_data=data, p_request_id=str(uuid4())))).encode())
    imported = json.load(urllib.request.urlopen(create))
    assert not imported.get('error'), imported.get('error')

    def isolate(route):
        request = route.request
        if request.url.startswith(base + '/'):
            return route.continue_()
        if request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        if request.is_navigation_request() or request.resource_type in ('xhr', 'fetch'):
            external.append(request.url.split('?')[0])
        route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     headless=True, args=['--no-sandbox', '--disable-background-networking'])

        def session(user, width):
            context = browser.new_context(viewport={'width': width, 'height': 900}, locale='de-CH',
                                          timezone_id='Europe/Zurich', service_workers='block', reduced_motion='reduce')
            context.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(seed['users'][user]) + ');')
            context.add_init_script("""window.handoffs=[];
              window.open=url=>{
                if(url!=='about:blank'){handoffs.push('unexpected');return null;}
                return {closed:false,close(){this.closed=true},location:{replace:value=>handoffs.push(value)}};
              };
              document.addEventListener('click', e=>{
                if(e.target.closest('a[href^="mailto:"],a[href^="tel:"],a[href^="whatsapp:"]')){
                  e.preventDefault();handoffs.push('link');
                }
              },true);""")
            context.route('**/*', isolate)
            context.route_web_socket('**/*', lambda ws: ws.close())
            page = context.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.set_default_timeout(20000)
            page.goto(base)
            page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
            return page

        page = session('admin', 1440)
        assert page.evaluate("""()=>saveMechKap({[db.auftraege.find(a=>a.id===1).mechanikerName]:
            {tage:{1:8.5,2:8.5,3:8.5,4:8.5,5:8.5},produktivitaet:100}})""")
        page.wait_for_function("ahShared.rev('capacity')>0 && !ahShared.busy")
        before = page.evaluate('db.auftraege')
        def counts():
            return page.evaluate("""async ()=>{
              const q=await ahSyncRpc('ah_quote_followups',{p_garage:AH_SYNC.garage,p_actor:AH_SYNC.actor,p_action:'list'});
              const profile=(await ahSyncRpc('ah_sales_read'))['a:1'];
              return [q.items.find(i=>i.job===1).contacts,
                (profile?.data?.log||[]).filter(entry=>entry.job===1).length];
            }""")

        page.evaluate("""async()=>{
            await ahQuotes.sent(db.auftraege.find(a=>a.id===1),'paper',10810);
            const now=ahSyncNow;
            ahSyncNow=()=>now()+12*86400000;
            await ahQuotes.sync(true);
            await ahSyncRpc('ah_contact_manage',{p_action:'consent',p_rev:0,p_request:crypto.randomUUID(),
              p_data:{customer:1,purpose:'job_message',channel:'wa',state:'ok',dest:'41790000000',
              source:'Synthetische Zustimmung zur Auftragsnachricht',attested:true}});
            window.gapExample=()=>({key:'test',order:db.auftraege.find(a=>a.id===1),kind:'quote',
              customerId:1,vehicleId:1,minutes:90,wa:true,phone:true,profile:{},title:'Licht einstellen'});
        }""")
        page.wait_for_function("!ahShared.busy&&!AH_SYNC.outbox.length")
        slot = page.evaluate("""()=>{
          const c=gapExample();
          return ahGapSlots.list().find(s=>s.start==='07:30'&&s.minutes>=120&&ahGapSlots.fits(s,c));
        }""")
        assert slot, 'Kein Testfenster'
        page.evaluate('s=>window.testSlot=s', slot)
        text = page.evaluate("ahGapActions.preview(gapExample(),testSlot).text")
        assert 'Testperson' in text and 'VW Golf' in text and '07.30 Uhr' in text
        assert '17539' not in text and slot['staff'] not in text and 'BL123450' not in text
        assert counts() == [0, 0] and not page.evaluate('handoffs.length')
        page.evaluate("""async()=>{
            const c=gapExample(),p=ahGapActions.preview(c,testSlot);
            window.testTicket=await ahGapActions.whatsapp(c,testSlot,
              {text:p.text,reviewed:true,expectedDest:p.wa,valid:()=>true,refresh:async()=>gapExample()});
        }""")
        assert page.evaluate("handoffs.length===1 && handoffs[0].startsWith('https://wa.me/41790000000?text=')")
        assert counts() == [0, 0]
        page.evaluate('ahGapActions.confirm(testTicket)')
        assert counts() == [1, 1]
        page.wait_for_function("!ahShared.busy&&!AH_SYNC.outbox.length")
        page.evaluate('ahGapActions.book(gapExample(),testSlot)')
        expect(page.locator('#modal-auftrag')).to_be_visible()
        assert page.evaluate("_editAuftragId===1")
        for field, value in [('datum',slot['day']),('ankunft','07:30'),('mechaniker',slot['staff']),('status','offerte')]:
            expect(page.locator('#a-'+field)).to_have_value(value)
        assert float(page.locator('#a-geplant').input_value()) == 1.5
        page.evaluate("closeModal('auftrag')")
        page.set_viewport_size({'width': 390, 'height': 844})
        page.evaluate("""()=>ahGapActions.book({...gapExample(),order:null,kind:'service',minutes:120,title:'Service'},testSlot)""")
        expect(page.locator('#schnelltermin-overlay')).to_be_visible()
        expect(page.locator('#st-work')).to_have_value('Service')
        expect(page.locator('#st-ankunft')).to_have_value('07:30')
        expect(page.locator('#st-datum-btn')).to_have_value(slot['day'])
        assert float(page.locator('#st-duration').input_value()) == 2
        assert page.evaluate('_st.fahrzeugId===1&&_st.kundeId===1&&_st.mechanikerName===testSlot.staff')
        page.evaluate('stClose()')
        page.evaluate("""()=>ahGapActions.book({...gapExample(),order:null,kind:'tire',axis:'rear',minutes:60,title:'Reifen ersetzen'},testSlot)""")
        expect(page.locator('#st-work')).to_have_value('2 Reifen hinten wechseln')
        assert page.evaluate("tmMounting(el('st-work').value)&&!!_st.tirePlan")
        assert page.evaluate('db.auftraege') == before
        assert not errors and not external, (errors, external)
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
print('Freie Werkstattzeit · geprüfte WhatsApp-Übergabe simuliert, Bestätigung, Schnelltermin und Offertenvorschlag ohne Buchung')
