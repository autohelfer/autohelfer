"""Frühwarnsystem: echte lokale SQL-Funktionen, synthetische Aufträge, keine Nachrichtenübergabe."""
import json, os, shutil, subprocess, urllib.request, re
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
    data=seed['data'];today='2026-12-21'
    data['kunden'][0]['mobile']='0791234567'
    data['auftraege']=[dict(id=i,kundeId=1,fahrzeugId=i,datum=today,abholDatum=today,ankunft='08:00',abholung=due,
         status='geplant',mechanikerName='Pascal Runser' if i<3 else 'Ruben Costa',geplantH=h,beschreibung='Testarbeit',
         positionen=[],material=[],mechMaterial=[],eingetroffenAm=today+'T08:00:00+01:00',zeiterfassung=[]) for i,due,h in [(1,'16:30',3),(2,'14:00',1),(3,'16:30',.5)]]
    data['_c']['a']=3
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
        browser=pw.webkit.launch(executable_path=webkit) if os.getenv('DELAY_WEBKIT') else pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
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
        for width in [1440,768,390,320]:
            ctx,p=session('admin',width)
            p.wait_for_function("ahBills.revision>=0 && !ahBills.busy && !ahBills.pending()")
            # The isolated browser time, not the database server's clock.
            p.evaluate("ahSyncNow=()=>Date.now();ahDelay.reset();showPage('dashboard');ahToday.home();ahToday.render()")
            p.wait_for_function("ahDelay.risk(2)?.level==='red' && ahDelay.risk(3)?.level==='green'")
            tile=p.locator('#ahd-delay')
            expect(tile).to_be_visible()
            expect(tile.locator('[data-delay-job="2"]')).to_contain_text('Abholung')
            expect(tile.locator('[data-delay-job="3"]')).to_have_count(0)
            panel=p.locator('#ahd-shift')
            expect(panel).to_be_visible()
            first=panel.locator('[data-delay-job]').first
            expect(first).to_have_attribute('data-delay-job','2')
            expect(first.locator('.shift-when')).to_contain_text('14:00')
            expect(first.locator('.shift-main')).to_contain_text('Zuständig · Pascal Runser')
            expect(first.locator('.shift-main')).to_contain_text('Audi')
            assert first.locator('.shift-main').bounding_box()['y']<760
            assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            # Frühere orange Abholung vor roter. Eine Rückfrage ohne Abholzeit bleibt separat erreichbar.
            p.evaluate("""()=>{
              const [a,b,c]=AH_SYNC.server.auftraege;
              window.beforeShift=structuredClone([a,b,c]);
              Object.assign(a,{abholung:'12:15',mechanikerName:'',wartekunde:true,
                eingetroffenAm:new Date(ahSyncNow()-900000).toISOString()});
              Object.assign(c,{abholung:'',zeitPause:{start:new Date(ahSyncNow()).toISOString()}});
              ahDelay.reset();ahDelay.render();
            }""")
            expect(first).to_have_attribute('data-delay-job','1')
            expect(first.locator('.delay-status')).to_have_attribute('data-delay-level','amber')
            expect(first).to_contain_text('Zuteilung offen')
            expect(first).to_contain_text('Wartet seit 15 Min.')
            expect(panel.locator('[data-at-job="1"]')).to_have_count(1)
            expect(panel.locator('#ahd-blocked')).to_contain_text('Arbeit pausiert')
            expect(panel.locator('#ahd-blocked [data-delay-message]')).to_have_count(0)
            expect(panel.locator('#ahd-blocked')).to_contain_text('Ruben Costa')
            expect(tile.locator('[data-delay-job="2"]')).to_be_hidden()
            expect(tile.locator('summary')).to_contain_text('1 voraussichtlich verspätet')
            if os.getenv('TEST_ARTIFACT_DIR'):
                panel.screenshot(path=str(Path(os.environ['TEST_ARTIFACT_DIR'])/f'uebersicht-{width}.png'))
            tile.locator('summary').click()
            expect(tile.locator('[data-delay-job="2"]')).to_be_visible()
            for theme in ['light','dark']:
                if p.evaluate('document.documentElement.dataset.theme')!=theme:
                    p.locator('.at-header [data-ah-theme]').click()
                assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
                if os.getenv('TEST_ARTIFACT_DIR'):
                    panel.screenshot(path=str(Path(os.environ['TEST_ARTIFACT_DIR'])/f'werkstatt-{width}-{theme}.png'))
            p.locator('.at-header [data-ah-theme]').click()
            assert p.evaluate("""()=>{
              const target=()=>document.querySelector('#ahd-delay [data-at-job="2"]');
              target().focus();
              AH_SYNC.server.auftraege[0].eingetroffenAm=new Date(ahSyncNow()-960000).toISOString();
              ahDelay.tick();
              return document.activeElement===target()&&target().closest('details').open;
            }""")
            expect(first).to_contain_text('Wartet seit 16 Min.')
            p.evaluate("""()=>{
              AH_SYNC.conflict=true;ahDelay.render();
            }""")
            expect(panel).to_be_hidden()
            assert not panel.locator('[data-at-job]').count()
            p.evaluate("""()=>{
              AH_SYNC.conflict=false;
              AH_SYNC.server.auftraege=window.beforeShift;delete window.beforeShift;
              ahDelay.reset();ahDelay.render();
            }""")
            assert p.evaluate("ahDelay.answer('welche termine sind gefahrdet').includes('Audi')")
            if width==1440:
                p.evaluate('aaToggle();ixHub.voice()')
                p.locator('#aa-input').fill('Welche Termine sind gefährdet?')
                p.locator('#aa-send').click()
                expect(p.locator('#aa-messages .aa-bot[data-dna-chat=answer]').last).to_contain_text('Audi')
                p.evaluate('aaToggle()')
            assert tile.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            p.locator('[data-delay-message="2"]').click()
            expect(p.locator('#ahx-text')).to_have_value(re.compile('voraussichtlich etwas mehr Zeit'))
            expect(p.locator('#ahx-go')).to_be_disabled()
            p.locator('#ahx-close').click()
            p.evaluate("ahToday.calendar();wpState.day='2026-12-21';_calWeekOffset=0;wpRender()")
            expect(p.locator('#wp-plan [data-job="2"] .delay-status')).to_have_attribute('data-delay-level','red')
            expect(p.locator('#wp-plan [data-job="3"] .delay-status')).to_have_attribute('data-delay-level','green')
            assert p.evaluate("(()=>{AH_SYNC.conflict=true;ahDelay.render();const hidden=el('ahd-delay').hidden;AH_SYNC.conflict=false;return hidden})()")
            # Wartehinweis separat von der Prognose, auch ohne Abholzeit.
            p.evaluate('''()=>{
              ahToday.home();
              const a=AH_SYNC.server.auftraege[2];
              Object.assign(a,{wartekunde:true,abholung:'',eingetroffenAm:new Date(ahSyncNow()-599999).toISOString()});
              ahDelay.reset();ahDelay.tick();
            }''')
            wait=p.locator('#ahd-wait')
            expect(wait).to_be_hidden()
            p.evaluate("AH_SYNC.server.auftraege[2].eingetroffenAm=new Date(ahSyncNow()-600000).toISOString();ahDelay.tick()")
            expect(wait).to_contain_text('Wartet seit 10 Min.')
            assert wait.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            expect(wait.locator('[data-delay-message]')).to_have_count(0)
            assert not p.evaluate("ahDelay.risk(3)")
            p.evaluate("AH_SYNC.server.auftraege[2].zeiterfassung=[{start:new Date(ahSyncNow()).toISOString()}];ahDelay.tick()")
            expect(wait).to_be_hidden()
            p.locator('#ahd-shift [data-at-job="2"]').click()
            expect(p.locator('#modal-auftrag.open')).to_be_visible()
            expect(p.locator('#a-abholung')).to_have_value('14:00')
            ctx.close()
            print(f'Frühwarnsystem {width}px geprüft',flush=True)
        ctx,p=session('pascal',390)
        assert p.evaluate("ahDelay.warnings().length===0 && ahDelay.answer('welche termine sind gefahrdet').includes('Geschäftsleitung')")
        assert p.evaluate('''()=>{
          const a=db.auftraege[0],b=db.auftraege[1];
          ahSyncNow=()=>Date.now();
          Object.assign(a,{ankunft:'07:30',abholung:'17:00'});
          Object.assign(b,{wartekunde:true,abholung:''});
          renderMechanik();
          const first=()=>document.querySelector('#mech-card-list .at-first')?.dataset.id;
          if(first()!=='2')return false;
          a.zeiterfassung=[{start:new Date().toISOString(),mechanikerName:a.mechanikerName}];
          renderMechanik();ahDelay.render();
          return first()==='1'&&el('ahd-wait').hidden;
        }''')
        expect(p.locator('#ahd-shift')).to_be_hidden()
        expect(p.locator('#ahd-shift [data-at-job]')).to_have_count(0)
        ctx.close();browser.close()
    assert not errors,errors
    assert not external,external
finally:
    server.terminate()
    server.wait(timeout=6)
