"""Direkter Abgleich im Testbetrieb. Lokales PostgreSQL, simuliertes Portal und Edge-Antworten."""
import json
import os
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
errors = []
portal_visits = []
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && !AH_SYNC.outbox.length &&
    !AH_SYNC.pump && !AH_SYNC.conflict && !AH_SYNC.error && ahShared.ready"""
uuid = '12345678-1234-4123-8123-123456789abc'
portal = 'https://portal.test.auteon.io/search/job/' + uuid
part = dict(id='cart-A', article='001258', supplierArticle='S-11', description='Ölfilter',
            supplier='Händler Nord', qty=2, currency='CHF', purchase=13.77, rrp=85.99,
            availability='AVAILABLE', originalQuery='001258', state='ordered', orderNumber='Order-248')
pending = dict(part, id='cart-B', article='B456', supplierArticle='S-12', originalQuery='B456', state='pending', orderNumber='')
new = dict(part, id='cart-C', article='C37', supplierArticle='S-13', originalQuery='', description='Klemme',
           qty=1, state='open', orderNumber='', supplier='Süd & Partner')
mock = """config=>{
  window.api={...config,calls:[],ready:true};
  Object.defineProperty(_sb,'functions',{value:{invoke:async(name,{body})=>{
    api.calls.push({name,body});
    const access=api.ownerPortal?{ownerPortal:true}:{};
    if(body.action==='connection')return {data:{mode:'test',configured:false,enabled:false,...access},error:null};
    if(api.fail)return {data:null,error:{message:'UNSAFE_INTERNAL_MESSAGE'}};
    const material=db.auftraege[0].material;
    const queries=material.filter(p=>p.bestellStatus==='offen')
      .map(p=>({query:p.artNr,requested_quantity:p.menge}));
    const reply={mode:'test',job:body.job,ready:api.ready,queries,omitted:material.length-queries.length,
      preview:'a'.repeat(64),...access};
    if(body.portal==='live'){reply.portal='live';reply.preview='b'.repeat(64);}
    if(api.vehicle)reply.vehicle=structuredClone(api.vehicle);
    if(api.waitStatus&&body.action==='status')await new Promise(resolve=>{api.resume=resolve;});
    if(body.action!=='status')reply.remoteId=api.uuid;
    if(body.action!=='status'&&typeof api.referenceMatch==='boolean')reply.referenceMatch=api.referenceMatch;
    if(body.action==='pull'){
      reply.items=structuredClone(api.items);
      if(api.wait)await new Promise(resolve=>{api.finish=resolve;});
    }
    return {data:reply,error:null};
  }}});
}"""


def isolate(route):
    req = route.request
    if req.url.startswith(base + '/'):
        return route.continue_()
    if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    if req.url == portal and req.is_navigation_request():
        portal_visits.append((req.method, req.post_data, req.headers.get('referer')))
        return route.fulfill(content_type='text/html; charset=utf-8',
                             body='<title>Lokaler AUTEON-Test</title><button>Testbestellung bestätigen</button>')
    if req.method != 'GET' or req.is_navigation_request() or req.resource_type in ('xhr', 'fetch'):
        errors.append('Externer Aufruf ' + req.url.split('?')[0])
    return route.abort()


def session(width, height, user='admin'):
    context = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH',
                                  timezone_id='Europe/Zurich', service_workers='block',
                                  is_mobile=width < 1000, has_touch=width < 1000, reduced_motion='reduce')
    context.route('**/*', isolate)
    context.add_init_script("if(location.origin===" + json.dumps(base) +
                            ")sessionStorage.setItem('test-user'," + json.dumps(users[user]) + ");")
    page = context.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.wait_for_function(ready)
    expect(page.locator('#m51-badge')).to_contain_text('Testbetrieb')
    page.evaluate(mock, dict(uuid=uuid, items=[part, pending, new]))
    return page


def show(page, shortcut=None):
    page.evaluate('ahSheet.open(1)')
    if shortcut:
        page.locator(f'#ah-sheet [data-sheet={shortcut}]').click()
    elif page.viewport_size['width'] < 600:
        page.locator('#ah-sheet [data-sheet=import-quick]').click()
    else:
        toggle = page.locator('#ah-sheet .ahs-extra > summary')
        if not toggle.evaluate('e=>e.parentElement.open'):
            toggle.click()
        page.locator('#ah-sheet [data-sheet=auteon-import]').click()
    panel = page.locator('#ah-parts')
    expect(panel).to_be_visible()
    expect(panel.locator('#ahp-file')).to_be_attached()
    expect(panel.locator('#ahad-status')).to_be_visible()
    return panel


server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, text=True, env={**os.environ, 'AH_TEST_MODES': '1'})
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    users = json.load(urllib.request.urlopen(base + '/__test/seed'))['users']
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox', '--disable-background-networking'])

        admin = session(390,844)
        admin.set_default_timeout(10000)
        fixture=dict(users=users)
        admin.evaluate('''async()=>{
          const job=db.auftraege[0];
          db.fahrzeuge[0].vin='WVWZZZ1KZ6W000001';
          Object.assign(job,{material:[],status:'offerte',beschreibung:'Testofferte',positionen:[],diverses:[],updatedAt:new Date().toISOString()});
          if(!saveDb())throw Error('Testdaten');
          await ahSyncFlush();api.items=[api.items[2],{...api.items[2],article:'M01',id:'cart-D',description:'Innenraumfilter'},
              {...api.items[2],article:'AX',id:'cart-E',description:'Dichtung'}];
        }''')
        admin.wait_for_function(ready)
        panel=show(admin,'auteon-cart')
        panel.locator('#ahad-all').click()
        for i in range(3):panel.locator('.ahad-price').nth(i).fill('25.00')
        panel.locator('#ahad-ok').check()
        panel.locator('#ahad-add').click()
        expect(panel).to_be_hidden(timeout=5000)
        admin.wait_for_function(ready)
        assert admin.evaluate("db.auftraege[0].material[0].bestellStatus==='offen'")
        panel=admin.locator('#ah-approval')
        def start():
            admin.locator('[data-sheet=approval]').click()
            panel.locator('#aha-reviewed').wait_for()
        def create():
            panel.locator('#aha-reviewed').check()
            panel.locator('[data-approval=create]').click()
            admin.wait_for_function("el('aha-link')||el('aha-err')?.textContent")
            assert panel.locator('#aha-link').count(),panel.inner_text()
            return panel.locator('#aha-link').input_value()
        start()
        panel.locator('[data-optional-line="1"]').check()
        link=create()
        assert admin.locator('[data-sheet=buy]').count()==0
        assert link.startswith(base+'/freigabe.html#') and len(link.split('#')[1])==64
        assert panel.evaluate('(e)=>e.clientWidth>=e.scrollWidth')
        customer=browser.new_context(viewport={'width':390,'height':844},timezone_id='Europe/Zurich')
        def public_page(route):
            req=route.request
            if req.url.startswith(base+'/freigabe.html'):
                route.continue_()
            elif req.url.endswith('/rest/v1/rpc/ah_approval_customer'):
                body=json.dumps({'name':'ah_approval_customer','args':req.post_data_json}).encode()
                test=urllib.request.Request(base+'/__test/rpc',data=body,headers={'content-type':'application/json','x-test-user':fixture['users']['other']})
                data=json.load(urllib.request.urlopen(test))
                assert not data.get('error'),data
                route.fulfill(status=200,content_type='application/json',body=json.dumps(data['data']),headers={'access-control-allow-origin':'*'})
            else: route.abort()
        customer.route('**/*',public_page)
        guest=customer.new_page();guest.set_default_timeout(6000)
        guest.on('pageerror',lambda error:errors.append(str(error)))
        guest.goto(link)
        guest.get_by_text('Arbeiten prüfen').wait_for()

        visible=guest.locator('body').inner_text()
        assert 'Klemme' in visible and '25.00' in visible and '13.77' not in visible and 'Süd' not in visible
        guest.locator('input[type=checkbox]').uncheck()
        guest.locator('.positive').click()
        guest.get_by_text('Auftrag verbindlich freigeben').click()
        guest.get_by_text('Auswahl freigegeben').wait_for()
        admin.evaluate('ahSyncRefresh()')
        admin.evaluate('ahApproval.refresh()')
        panel.locator('[data-approval=close]').click()
        expect(admin.locator('[data-sheet=buy]')).to_contain_text('2 Positionen')
        admin.locator('[data-sheet=buy]').click()
        buy=admin.locator('#ah-buy')
        expect(buy).to_contain_text('Ausgeschlossen oder erledigt · 1')
        assert buy.evaluate('e=>e.clientWidth>=e.scrollWidth')
        with admin.expect_download() as download:
            buy.locator('[data-buy=csv]').click()
        export=download.value.path().read_text()
        assert all(article in export for article in ['C37','AX']) and 'M01' not in export
        buy.locator('[data-buy=check]').click()
        expect(buy.locator('[data-buy=review]')).to_be_visible()
        expect(buy.locator('[data-buy=portal]')).to_have_count(0)
        assert not portal_visits
        if os.environ.get('TEST_ARTIFACT_DIR'):
            admin.screenshot(path=str(Path(os.environ['TEST_ARTIFACT_DIR'])/'buy-denied.png'))
        admin.evaluate('api.items.splice(1,1);api.items[0].qty=2')
        buy.locator('[data-buy=check]').click()
        expect(buy).to_contain_text('Keine eindeutige Freigabe')
        expect(buy.locator('[data-buy=portal]')).to_have_count(0)
        admin.evaluate('api.items[0].qty=1')
        buy.locator('[data-buy=check]').click()
        expect(buy.locator('[data-buy=portal]')).to_be_visible()
        admin.evaluate('api.items[0].purchase=23')
        buy.locator('[data-buy=portal]').click()
        expect(buy).to_contain_text('Warenkorb oder Preis geändert')
        assert not portal_visits
        buy.locator('[data-buy=check]').click()
        expect(buy.locator('[data-buy=portal]')).to_be_visible()
        if os.environ.get('TEST_ARTIFACT_DIR'):
            admin.screenshot(path=str(Path(os.environ['TEST_ARTIFACT_DIR'])/'buy-ready.png'))
        with admin.context.expect_page() as opened:
            buy.locator('[data-buy=portal]').click()
        popup=opened.value
        popup.wait_for_url(portal, timeout=6000)
        assert portal_visits==[('GET',None,None)],portal_visits
        popup.get_by_text('Testbestellung bestätigen').click()
        popup.close()
        admin.evaluate("api.items.forEach(x=>{x.state='ordered';x.orderNumber='SIM-1'})")
        buy.locator('[data-buy=check]').click()
        buy.locator('[data-buy=sync]').click()
        expect(buy).to_be_hidden()
        assert admin.evaluate("""()=>{const a=db.auftraege[0];return bmPart(a,'material',0).bestellStatus==='bestellt'&&
              a.material[0].bestellStatus==='offen'&&ahPartDeclined(a,'material',1)&&
              api.calls.every(c=>['status','pull','connection'].includes(c.body.action))}""")
        admin.evaluate("ahSheet.close()")
        admin.evaluate("""async()=>{let a=db.auftraege[0];Object.assign(a,{status:'in_arbeit',eingetroffenAm:new Date().toISOString(),
             updatedAt:new Date().toISOString()});saveDb();await ahSyncFlush()}""")
        admin.wait_for_function(ready)
        mech=session(375,844,'pascal')
        mech.locator('#page-mechaniker.active').wait_for()
        mech.evaluate('mfsOpen(1)')
        expect(mech.locator('[data-fit]')).to_have_count(4)
        expect(mech.locator('.mf-fit')).to_contain_text('Abgelehnt')
        mech.locator('[data-fit=verbaut]').nth(0).click()
        expect(mech.locator('.mfs-complete-btn')).to_be_disabled()
        mech.locator('[data-fit=nicht_verbaut]').nth(1).click()
        expect(mech.locator('.mfs-complete-btn')).to_be_enabled()
        mech.locator('.mfs-complete-btn').click()
        mech.evaluate('ahSyncFlush()')
        admin.evaluate('ahSyncRefresh()')
        admin.wait_for_function("db.auftraege[0].status==='fertig'")
        assert admin.evaluate('ahJobLines(db.auftraege[0],true).rows.map(p=>p.beschreibung)')==['Klemme']
        admin.evaluate('ahSheet.open(1)')
        sheet=admin.locator('#ah-sheet')
        expect(sheet).to_contain_text('Nicht verbaut')
        expect(sheet).to_contain_text('Vom Kunden abgelehnt')
        expect(sheet).to_contain_text('Rückgabe prüfen')
        assert sheet.evaluate('e=>e.clientWidth>=e.scrollWidth')
        assert not errors,errors
        print('OK – von der Offerte über Teilfreigabe und manuelle Bestellung bis zur Rechnung')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=15)
