"""Vor-Ort-Unterschrift für eine rabattierte Teilfreigabe. Alle Zugriffe bleiben lokal."""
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
        return route.abort()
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


def sign(page, canvas):
    # Synthetic zigzag drawn through real pointer events, independent of screen density.
    canvas.scroll_into_view_if_needed()
    rect = canvas.bounding_box()
    assert rect and rect['width'] > 80 and rect['height'] > 30, rect
    points = [(0.12, 0.70), (0.23, 0.24), (0.35, 0.74), (0.52, 0.30), (0.62, 0.65),
              (0.78, 0.27), (0.87, 0.70)]
    for i, (x, y) in enumerate(points):
        page.mouse.move(rect['x'] + x * rect['width'], rect['y'] + y * rect['height'], steps=7)
        if i == 0:
            page.mouse.down()
    page.mouse.up()


def screenshot(page, name):
    folder = os.environ.get('TEST_ARTIFACT_DIR')
    if folder:
        target = Path(folder)
        target.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(target / name))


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
        admin.evaluate("""async()=>{
            const job=db.auftraege[0];
            if(job.status!=='offerte'||job.material.length!==3||
               !job.material.every(p=>p.bestellStatus==='offen'))throw Error('Warenkorb');
            Object.assign(job.material[0],{rabatt:10,zwischensumme:22.50});
            job.updatedAt=new Date().toISOString();
            if(!saveDb())throw Error('Rabatt');
            await ahSyncFlush();
        }""")
        admin.wait_for_function(ready)
        admin.locator('[data-sheet=approval]').click()
        panel = admin.locator('#ah-approval')
        expect(panel).to_contain_text('10 % Rabatt')
        expect(panel).to_contain_text('CHF 78.35')
        panel.locator('[data-optional-line="1"]').check()
        panel.locator('#aha-onsite').check()
        panel.locator('#aha-reviewed').check()
        panel.locator('[data-approval=create]').click()
        expect(panel.locator('[data-approval=present]')).to_be_visible()
        link = panel.locator('#aha-link').input_value()
        assert re.fullmatch(re.escape(base) + r'/freigabe\.html#[0-9a-f]{64}', link)
        expect(admin.locator('[data-sheet=buy]')).to_have_count(0)
        assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')

        # Customer has no admin session. Intercept the API before it leaves the browser.
        customer = browser.new_context(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True,
                                       locale='de-CH', timezone_id='Europe/Zurich', service_workers='block')
        answers = []

        def public_page(route):
            req = route.request
            if req.url == base + '/freigabe.html' or req.url.startswith(base + '/freigabe.html#'):
                return route.continue_()
            if req.method == 'POST' and req.url.endswith('/rest/v1/rpc/ah_approval_customer'):
                args = req.post_data_json
                if args.get('p_choice', 'read') != 'read':
                    answers.append(True)
                body = json.dumps({'name':'ah_approval_customer', 'args':args}).encode()
                rpc = urllib.request.Request(base + '/__test/rpc', data=body,
                    headers={'content-type':'application/json', 'x-test-user':users['other']})
                data = json.load(urllib.request.urlopen(rpc))
                assert not data.get('error'), data.get('error')
                return route.fulfill(status=200, content_type='application/json', body=json.dumps(data['data']),
                                     headers={'access-control-allow-origin':'*'})
            if req.method != 'GET' or req.is_navigation_request() or req.resource_type in ('xhr', 'fetch'):
                errors.append('Nicht freigegebener Gastzugriff')
            return route.abort()

        customer.route('**/*', public_page)
        guest = customer.new_page()
        guest.set_default_timeout(8000)
        guest.on('pageerror', lambda error: errors.append(str(error)))
        guest.goto(link)
        guest.get_by_text('Arbeiten prüfen').wait_for()
        offer = guest.locator('#offer')
        expect(offer).to_contain_text('Klemme')
        expect(offer).to_contain_text('10 % Rabatt')
        expect(offer).to_contain_text('22.50')
        expect(offer.locator('.sum')).to_contain_text('CHF 78.35')
        assert '13.77' not in offer.inner_text() and 'Süd' not in offer.inner_text()
        guest.locator('input[type=checkbox][value="1"]').uncheck()
        expect(offer.locator('.sum')).to_contain_text('CHF 51.35')
        expect(offer.locator('.skipped')).to_contain_text('Innenraumfilter')
        confirm = guest.locator('.positive')
        confirm.click()
        pad = guest.locator('canvas#guest-pad')
        expect(pad).to_be_visible()
        expect(confirm).to_be_disabled()
        assert not answers
        blank = pad.evaluate('c=>c.toDataURL()')
        sign(guest, pad)
        expect(confirm).to_be_enabled()
        assert pad.evaluate('c=>c.toDataURL()') != blank
        guest.locator('#guest-clear').click()
        expect(confirm).to_be_disabled()
        assert pad.evaluate('c=>c.toDataURL()') == blank
        assert not answers
        sign(guest, pad)
        expect(confirm).to_be_enabled()
        expect(offer.locator('.sum')).to_contain_text('CHF 51.35')
        screenshot(guest, 'parts-guest-signed.png')
        confirm.click()
        guest.get_by_text('Auswahl freigegeben').wait_for()
        expect(offer.locator('.sum')).to_contain_text('CHF 51.35')
        assert len(answers) == 1
        admin.evaluate('ahSyncRefresh()')
        admin.evaluate('ahApproval.refresh(1)')
        signed = panel.locator('canvas.aha-signed')
        expect(signed).to_have_count(1)
        record = panel.locator('details').filter(has=admin.locator('canvas.aha-signed'))
        if record.count() and not record.evaluate('d=>d.open'):
            record.locator('summary').click()
        expect(signed).to_be_visible()
        signed.scroll_into_view_if_needed()
        admin.wait_for_function("""()=>{
           const canvas=document.querySelector('canvas.aha-signed');
           if(!canvas||!canvas.width||!canvas.height)return false;
           const px=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
           let n=0;
           for(let i=0;i<px.length;i+=4)if(px[i+3]&&px[i]<190&&++n>=15)return true;
           return false;
        }""")
        expect(panel).to_contain_text('CHF 51.35')
        screenshot(admin, 'parts-admin-signed.png')
        panel.locator('[data-approval=close]').click()
        expect(admin.locator('[data-sheet=buy]')).to_contain_text('2 Positionen')
        admin.locator('[data-sheet=buy]').click()
        buy = admin.locator('#ah-buy')
        expect(buy).to_contain_text('Ausgeschlossen oder erledigt · 1')
        for title in ['Klemme', 'Dichtung', 'Innenraumfilter']:
            expect(buy).to_contain_text(title)
        assert admin.evaluate("""()=>{
          const job=db.auftraege[0];
          return job.material.length===3&&ahPartDeclined(job,'material',1)&&
            job.material.every((p,i)=>bmPart(job,'material',i).bestellStatus!=='bestellt')&&
            api.calls.every(c=>['status','pull','connection'].includes(c.body.action));
        }""")
        assert not portal_visits and not errors, errors
        print('OK – Rabatt, Teilfreigabe, Unterschrift mit Löschen, Verlauf und zwei bestellbare Positionen')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=15)
