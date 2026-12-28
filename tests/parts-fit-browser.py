"""Mechaniker und Büro mit isolierter Datenbank und lokalem Testtransport."""
import json,os,shutil,subprocess,urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
errors=[]
try:
    base='http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])
    sdk=urllib.request.urlopen(base+'/__test/sdk.js').read()
    fixture=json.load(urllib.request.urlopen(base+'/__test/seed'))
    seed=fixture['data']
    seed['auftraege'][0].update(status='in_arbeit',eingetroffenAm='2026-12-18T08:00:00Z',
        material=[dict(typ='material',beschreibung='Ölfilter "Premium" & Dichtung',menge=1,preis=43,artNr='M100',bestellStatus='verbaut')],
        positionen=[dict(typ='arbeit',beschreibung='Kontrolle',menge=1,preis=140),
                     dict(typ='material',beschreibung='Luftfilter',menge=1,preis=57)],
        mechMaterial=[dict(bezeichnung='Dichtscheibe',menge=2,katalogId=1,preis=4)])
    seed['auftraege'][2].update(status='in_arbeit',material=[dict(beschreibung='Filter',menge=1,preis=5)])
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH") or shutil.which("chromium"),args=['--no-sandbox'])
        def page_for(user,width):
            ctx=browser.new_context(viewport={'width':width,'height':844},is_mobile=width<600,has_touch=width<600,timezone_id='Europe/Zurich')
            init="sessionStorage.setItem('test-user',"+json.dumps(fixture['users'][user])+");"
            ctx.add_init_script(init)
            def local(route):
                if route.request.url.startswith(base+'/'):return route.continue_()
                if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):return route.fulfill(content_type='text/javascript',body=sdk)
                return route.abort()
            ctx.route('**/*',local)
            page=ctx.new_page()
            page.on('pageerror',lambda err: errors.append(str(err)))
            page.set_default_timeout(7000)
            page.goto(base)
            page.wait_for_function("AH_SYNC.phase==='ready'&&ahShared.ready")
            return page
        res=urllib.request.urlopen(urllib.request.Request(base+'/__test/rpc',data=json.dumps(dict(name='ah_workshop_import',args=dict(p_data=seed,p_request_id='3549a660-e5d2-4599-a3e2-8ef9b984342d'))).encode(),headers={'x-test-user':fixture['users']['admin']}))
        assert json.load(res)['error'] is None
        office=page_for('admin',1440)
        mech=page_for('pascal',375)
        mech.locator("#page-mechaniker.active").wait_for()
        for view in (mech,office):
            view.evaluate('mfsOpen(1)')
            expect(view.locator('.mf-fit')).to_be_visible()
            expect(view.locator('[data-fit]')).to_have_count(6)
            expect(view.locator('[data-fit][aria-pressed=true]')).to_have_count(0)
            expect(view.locator('.mfs-complete-btn')).to_be_disabled()
            assert view.locator('.mf-fit').evaluate("el=>[el,...el.querySelectorAll('button,div')].every(x=>x.scrollWidth<=x.clientWidth+1 && x.getBoundingClientRect().right<=innerWidth+1)")
            if os.environ.get('TEST_ARTIFACT_DIR'):
                view.screenshot(path=str(Path(os.environ['TEST_ARTIFACT_DIR'])/f"parts-{view.viewport_size['width']}.png"))
        mech.locator('[data-fit=verbaut]').nth(0).click()
        mech.locator('[data-fit=nicht_verbaut]').nth(1).click()
        expect(mech.locator('.mfs-complete-btn')).to_be_disabled()
        mech.locator('[data-fit=verbaut]').nth(2).click()
        expect(mech.locator('.mfs-complete-btn')).to_be_enabled()
        mech.evaluate('ahSyncFlush()')
        office.wait_for_function('ahFitMissing(db.auftraege[0])===0')
        expect(office.locator('[data-fit][aria-pressed=true]')).to_have_count(3)
        assert office.evaluate("ahFitState(db.auftraege[0],'positionen',1)==='nicht_verbaut'")
        mech.locator('.mfs-complete-btn').click()
        mech.evaluate('ahSyncFlush()')
        office.wait_for_function("db.auftraege[0].status==='fertig'")
        assert office.evaluate("db.auftraege[0].teileEinbau['material:0'].von==='Pascal Runser'")
        assert office.evaluate("db.auftraege[0].material[0].preis===43&&db.auftraege[0].material[0].bestellStatus==='verbaut'")
        mech.evaluate('mfsOpen(3)')
        # Fremde Belegung enthält bereits im Abgleich weder Teile noch Bedienelemente.
        assert mech.evaluate("db.auftraege[2].nurPlanung===true && !db.auftraege[2].material && _mfsAuftragId===null")
        expect(mech.locator('#mech-fullscreen')).to_be_hidden()
        expect(mech.locator('[data-fit=verbaut]')).to_have_count(0)
        assert office.evaluate("db.auftraege[2].material[0].beschreibung==='Filter' && !db.auftraege[2].teileEinbau")
        assert not errors,errors
        print('OK – Einbau mobil und PC, Rollen, vollständiger Abschluss und Synchronisation')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=15)
