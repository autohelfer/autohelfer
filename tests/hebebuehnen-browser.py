"""Zwei Arbeitsplätze, eine Bühne. Ausschliesslich lokaler Kalender und lokale SQL-Daten."""
import json, os, shutil, subprocess, urllib.request
from pathlib import Path
from datetime import date, timedelta
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
errors=[]
try:
    base='http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])+'/'
    seed=json.load(urllib.request.urlopen(base+'__test/seed'))
    sdk=urllib.request.urlopen(base+'__test/sdk.js').read()
    data=seed['data']
    first=date.fromisoformat(data['auftraege'][0]['datum'])
    start=date(first.year+1,1,11)
    day=(start+timedelta(days=(-start.weekday())%7)).isoformat()
    data['auftraege'][0].update(datum=day,geplantH=1,hebebuehne=1)
    data['auftraege'][2].update(datum=day,ankunft='08:30',geplantH=.5)
    req=urllib.request.Request(base+'__test/rpc',headers={'content-type':'application/json','x-test-user':seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import',args=dict(p_data=data,p_request_id=str(uuid4())))).encode())
    assert not json.load(urllib.request.urlopen(req)).get('error')

    def local(route):
        req=route.request
        if req.url.startswith(base): return route.continue_()
        if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript',body=sdk)
        if req.resource_type in ('xhr','fetch','document') or req.method!='GET': errors.append(req.resource_type)
        route.abort()

    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
        ctx=browser.new_context(viewport={'width':390,'height':844},locale='de-CH',timezone_id='Europe/Zurich',
            has_touch=True,is_mobile=True,service_workers='block',reduced_motion='reduce')
        ctx.add_init_script("sessionStorage.setItem('test-user',"+json.dumps(seed['users']['admin'])+");")
        ctx.route('**/*',local)
        p=ctx.new_page()
        p.set_default_timeout(20000)
        p.on('pageerror',lambda e: errors.append(str(e)))
        p.on('dialog',lambda d: (errors.append(d.message),d.dismiss()))
        p.goto(base)
        # phase allein ist bereits vor ahSyncApply und der Anmeldung am Kanal gesetzt.
        ready="""AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && ahBills.revision>=0 &&
            !AH_SYNC.outbox.length && !AH_SYNC.fetching && !AH_SYNC.pump && !AH_SYNC.error && !AH_SYNC.conflict"""
        p.wait_for_function(ready)
        field=p.locator

        def save_reload(button,modal):
            field(button).click()
            expect(field(modal)).to_be_hidden()
            p.wait_for_function(ready)
            p.reload()
            p.wait_for_function(ready)

        def layout(prefix):
            lift=field('#'+prefix+'-lift')
            warning=field('#'+prefix+'-machine-warning')
            expect(warning).to_contain_text('Bühne 1 belegt')
            expect(warning).to_contain_text('08:00–09:00 Uhr')
            assert 'Runser' not in warning.inner_text()
            for width,height in [(320,640),(768,1024),(1440,900),(390,844)]:
                p.set_viewport_size(dict(width=width,height=height))
                for theme in ['dark','light']:
                    p.evaluate('v=>document.documentElement.dataset.theme=v',theme)
                    lift.evaluate("e=>e.scrollIntoView({block:'center'})")
                    for loc in [lift,warning]:
                        expect(loc).to_be_visible()
                        assert loc.evaluate("""e=>{const b=e.getBoundingClientRect();
                            return b.left>=-1&&b.right<=innerWidth+1&&e.scrollWidth<=e.clientWidth+1}"""),(prefix,width,theme)
                    if os.getenv('TEST_ARTIFACT_DIR'):
                        p.screenshot(path=str(Path(os.environ['TEST_ARTIFACT_DIR'])/f'{prefix}-{width}-{theme}.png'),animations='disabled')
            print(prefix,'Bühnenwarnung hell/dunkel, vier Breiten',flush=True)

        p.evaluate("openModal('auftrag',1)")
        expect(field('#a-lift')).to_have_value('1')
        expect(field('#a-machine-warning')).to_be_hidden()
        field('#btn-close-auftrag').click()
        p.evaluate("openModal('auftrag',3)")
        lift=field('#a-lift')
        expect(lift).to_have_value('')
        expect(field('#a-lifts option[value="1"]')).to_have_count(1)
        lift.fill('1')
        layout('a')
        field('#btn-save-auftrag').click()
        expect(field('#modal-auftrag')).to_be_visible()
        assert not p.evaluate("db.auftraege.find(a=>a.id===3).hebebuehne")
        lift.fill('0')
        expect(field('#a-machine-warning')).to_contain_text('Nummer')
        lift.fill('2')
        expect(field('#a-machine-warning')).to_be_hidden()
        save_reload('#btn-save-auftrag','#modal-auftrag')
        assert p.evaluate('db.auftraege.find(a=>a.id===3).hebebuehne')==2
        p.evaluate('d=>calJumpToDate(d)',day)
        expect(field('#wp-plan [data-job="3"] .wp-work')).to_contain_text('Bühne 2')
        expect(field('#wp-plan [data-job="1"] .wp-work')).to_contain_text('Bühne 1')
        p.evaluate("d=>stOpenFor(1,4,d)",day)
        field('#st-work').fill('Diagnose')
        field('#st-duration').select_option('0.50')
        field('#st-ankunft').fill('08:30')
        field('#st-lift').fill('1')
        layout('st')
        field('#st-slots summary').click()
        expect(field('#st-slots details [data-slot="08:30"]')).to_be_disabled()
        expect(field('#st-slots details [data-slot="09:00"]')).to_be_enabled()
        field('#st-save').click()
        p.wait_for_function('!_st.saving')
        expect(field('#schnelltermin-overlay')).to_be_visible()
        assert p.evaluate('db.auftraege.length')==4
        field('#st-ankunft').fill('09:00')
        expect(field('#st-machine-warning')).to_be_hidden()
        save_reload('#st-save','#schnelltermin-overlay')
        new=p.evaluate("db.auftraege.find(a=>a.id>4)")
        assert new['hebebuehne']==1 and new['ankunft']=='09:00' and new['datum']==day
        p.evaluate('d=>calJumpToDate(d)',day)
        field(f'#wp-plan [data-job="{new["id"]}"] [data-wp=actions]').click()
        field('#ah-sheet').get_by_role('button',name='Termin verschieben').click()
        expect(field('#modal-terminmove')).to_be_visible()
        field('#tm-arrival').fill('08:45')
        expect(field('#tm-info')).to_contain_text('Bühne 1 belegt')
        expect(field('#tm-save')).to_be_disabled()
        field('#tm-arrival').fill('09:15')
        expect(field('#tm-save')).to_be_enabled()
        field('#tm-cancel').click()
        field('#ah-sheet [data-sheet=close]').click()
        assert p.evaluate('id=>db.auftraege.find(a=>a.id===id).ankunft',new['id'])=='09:00'
        p.evaluate("openModal('auftrag',3)")
        expect(lift).to_have_value('2')
        lift.fill('')
        save_reload('#btn-save-auftrag','#modal-auftrag')
        assert p.evaluate("db.auftraege.find(a=>a.id===3).hebebuehne") is None
        p.evaluate("d=>stOpenFor(1,4,d)",day)
        expect(field('#st-lift')).to_have_value('')
        ctx.close()
        browser.close()
    assert not errors, errors
    print('Auftrag, Schnelltermin, Tagesplan, Sperre, Anschluss, Entfernen und Neuladen geprüft')
finally:
    server.terminate()
    server.wait(timeout=8)
