import json, os, subprocess, urllib.request
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
errors,external=[],[]
try:
    base='http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])+'/'
    seed=json.load(urllib.request.urlopen(base+'__test/seed'))
    sdk=urllib.request.urlopen(base+'__test/sdk.js').read()
    data=seed['data']
    data['kunden'][0]['rabatt']=15
    data['auftraege']=[]
    req=urllib.request.Request(base+'__test/rpc',headers={'content-type':'application/json','x-test-user':seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import',args=dict(p_data=data,p_request_id=str(uuid4())))).encode())
    assert not json.load(urllib.request.urlopen(req)).get('error')
    def isolate(route):
        if route.request.url.startswith(base):return route.continue_()
        if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):return route.fulfill(content_type='text/javascript',body=sdk)
        if route.request.resource_type in ('xhr','fetch','document'):external.append(route.request.url)
        route.abort()
    with sync_playwright() as pw:
        webkit=os.getenv('WEBKIT_PATH')
        browser=pw.webkit.launch(executable_path=webkit) if os.getenv('LOOKUP_WEBKIT') else pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
        def session(user,width):
            ctx=browser.new_context(viewport={'width':width,'height':844},locale='de-CH',timezone_id='Europe/Zurich',is_mobile=width<500,has_touch=width<500,service_workers='block')
            ctx.add_init_script('sessionStorage.setItem("test-user",'+json.dumps(seed['users'][user])+');')
            ctx.route('**/*',isolate)
            p=ctx.new_page()
            p.on('pageerror',lambda e:errors.append(str(e)))
            p.clock.set_fixed_time(datetime(2026,12,21,12,tzinfo=ZoneInfo('Europe/Zurich')))
            p.goto(base)
            p.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready && !AH_SYNC.outbox.length")
            return ctx,p

        for width in (1440,768,390):
            ctx,p=session('admin',width)
            p.evaluate("el('at-search').click()")
            p.locator('#at-q').fill('Meier BL 123451')
            p.locator('#at-results .at-hit button:last-child').first.click(timeout=6000)
            expect(p.locator('#st-fz')).to_have_value('2')
            p.evaluate('stClose()')
            before=p.evaluate("""() => {
              openModal('auftrag');
              el('a-status').value='offerte';
              el('a-status').dispatchEvent(new Event('change',{bubbles:true}));
              _apos=[{typ:'arbeit',beschreibung:'Testposition',menge:2,preis:123,rabatt:3}];
              return JSON.stringify([_apos,db.auftraege]);
            }""")
            field=p.locator('#a-kunde-search')
            field.fill('Meier BL 123451')
            pick=p.locator('#a-kunde-dropdown [data-fid="2"]')
            expect(pick).to_have_count(1)
            expect(pick).to_contain_text('Audi')
            expect(p.locator('#a-kunde')).to_have_value('')
            pick.click(timeout=6000)
            expect(p.locator('#a-kunde')).to_have_value('1')
            expect(p.locator('#a-fahrzeug')).to_have_value('2')
            expect(p.locator('#a-status')).to_have_value('offerte')
            assert before==p.evaluate('JSON.stringify([_apos,db.auftraege])')
            field.fill('Golf')
            p.evaluate('db.fahrzeuge.find(f=>f.id===1).kundeId=999')
            p.locator('#a-kunde-dropdown [data-fid="1"]').click(timeout=6000)
            expect(p.locator('#a-kunde')).to_have_value('')
            expect(p.locator('#a-fahrzeug')).to_have_value('')
            field.fill('KeinTestTreffer')
            expect(p.locator('#a-kunde-dropdown [data-create="kunde"]')).to_be_visible()
            assert before==p.evaluate('JSON.stringify([_apos,db.auftraege])')
            ctx.close()
        browser.close()
    assert not errors,errors
    assert not external,external
finally:
    server.terminate()
    server.wait(timeout=10)
