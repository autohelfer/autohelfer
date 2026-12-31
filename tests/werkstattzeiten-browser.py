"""Einsatzplanung mit isoliertem Testbestand, ohne externe Aufrufe."""
import json,os,shutil,subprocess,urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
out=Path(os.environ.get('TEST_ARTIFACT_DIR',root/'test-results'))
out.mkdir(parents=True,exist_ok=True)
errors=[]
try:
    base='http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])
    sdk=urllib.request.urlopen(base+'/__test/sdk.js').read()
    fixture=json.load(urllib.request.urlopen(base+'/__test/seed'))
    seed=fixture['data']
    seed['mitarbeiter'][2]['rolle']='Büro'
    for job in seed['auftraege']:
        job['datum']='2026-12-18'
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
        def page_for(user,width):
            ctx=browser.new_context(viewport={'width':width,'height':844},is_mobile=width<1000,has_touch=width<1000,
                                    locale='de-CH',service_workers='block',reduced_motion='reduce',timezone_id='Europe/Zurich')
            ctx.add_init_script("sessionStorage.setItem('test-user',"+json.dumps(fixture['users'][user])+");")
            def local(route):
                if route.request.url.startswith(base+'/'):return route.continue_()
                if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    return route.fulfill(content_type='text/javascript',body=sdk)
                return route.abort()
            ctx.route('**/*',local)
            page=ctx.new_page()
            page.clock.set_fixed_time('2026-12-29T09:00:00+01:00')
            page.on('pageerror',lambda err:errors.append(str(err)))
            page.set_default_timeout(20000)
            page.goto(base)
            page.wait_for_function("AH_SYNC.phase==='ready'&&!!AH_SYNC.channel&&db.auftraege.length===4")
            return page
        data=dict(name='ah_workshop_import',args=dict(p_data=seed,p_request_id='3549a660-e5d2-4599-a3e2-8ef9b984342d'))
        req=urllib.request.Request(base+'/__test/rpc',data=json.dumps(data).encode(),headers={'x-test-user':fixture['users']['admin']})
        assert json.load(urllib.request.urlopen(req))['error'] is None
        page=page_for('admin',1366)
        page.wait_for_function("ahShared.ready")
        page.evaluate("ahSyncNow=()=>Date.now();showPage('mitarbeiter');openMitarbeiterModal(1)")
        profile=page.locator('#modal-mitarbeiter')
        expect(profile).to_be_visible()
        save=profile.locator('#btn-ma-save')
        page.locator('#ma-bereich').select_option('werkstatt')
        page.locator('#ma-prod').fill('100')
        page.locator('#ma-tag-3').fill('4')
        page.locator('#ma-modus-3').select_option('fest')
        page.locator('#ma-von-3').fill('07:30')
        page.locator('#ma-bis-3').fill('12:00')
        save.click()
        expect(page.locator('#ma-fehler')).to_contain_text('Anwesenheit')
        assert page.evaluate("ahShared.rev('capacity')")==0
        page.locator('#ma-von-3').fill('08:00')
        page.locator('#ma-modus-4').select_option('frei')
        page.once('dialog',lambda d:d.dismiss())
        page.locator('#ma-close-x').click()
        expect(profile).to_be_visible()
        expect(page.locator('#ma-von-3')).to_have_value('08:00')
        save.click()
        expect(profile).to_be_hidden()
        page.wait_for_function("ahShared.rev('capacity')===1 && !AH_SYNC.outbox.length")
        expect(page.locator('#mitarbeiter-list')).to_contain_text('08:00–12:00')
        page.evaluate("openMitarbeiterModal(2)")
        page.locator('#ma-bereich').select_option('ohne')
        expect(page.locator('#ma-prod')).to_be_disabled()
        save.click()
        expect(profile).to_be_hidden()
        page.wait_for_function("ahShared.rev('capacity')===2 && !AH_SYNC.outbox.length")
        page.reload()
        # Die Ressourcen können schon vor dem ersten vollständigen Werkstattstand geladen sein.
        page.wait_for_function("AH_SYNC.phase==='ready'&&!!AH_SYNC.channel&&db.auftraege.length===4&&ahShared.ready&&ahShared.rev('capacity')===2")
        page.evaluate("ahSyncNow=()=>Date.now();showPage('mitarbeiter')")
        page.locator('#mitarbeiter-list .btn-ma-edit[data-id="1"]').click()
        expect(profile).to_be_visible()
        expect(page.locator('#ma-modus-4')).to_have_value('frei')
        expect(page.locator('#ma-von-3')).to_have_value('08:00')
        expect(page.locator('#ma-bis-3')).to_have_value('12:00')
        for width,height in [(1366,900),(820,1080),(390,844),(320,700)]:
            page.set_viewport_size(dict(width=width,height=height))
            for theme in ['light','dark']:
                page.evaluate('t=>document.documentElement.dataset.theme=t',theme)
                page.locator('.ma-plan').evaluate('e=>e.scrollIntoView({block:"start"})')
                assert profile.evaluate("""p=>[...p.querySelectorAll('.modal,.modal-body,.ma-plan,.ma-tag')].every(e=>e.scrollWidth<=e.clientWidth+1)"""),(width,theme)
                assert page.locator('#ma-von-3').bounding_box()['width']>=130
                page.screenshot(path=out/f'zeiten-{width}-{theme}.png')
        page.set_viewport_size(dict(width=1366,height=900))
        page.locator('#btn-ma-close').click()
        assert page.evaluate("""()=>{
          const d='2026-12-30',m=id=>loadMitarbeiter().find(x=>x.id===id);
          const options=id=>ahBooking.options(db.auftraege[0],m(id),1,d).map(s=>s.at);
          const board=document.createElement('div'),note=document.createElement('p');
          const name='Pascal Runser',form={datum:d,ankunft:'15:00',geplantH:1,mechanikerName:name};
          acPlan.paint(board,note,form,'',false);
          const blocked=board.querySelector('button[data-person="Pascal Runser"]').disabled;
          const multi=beginn=>({...form,datum:'2026-12-29',abholDatum:d,ankunft:'08:00',abholung:'16:00',
            geplantH:2,einsatzplan:[{tag:'2026-12-29',beginn:'08:00',minuten:60},{tag:d,beginn,minuten:60}]});
          acPlan.paint(board,note,multi('11:00'),name,false);
          const late=note.textContent.includes('10 Min. Abnahme');
          acPlan.paint(board,note,multi('10:50'),name,false);
          const fits=board.textContent.includes('Alle Einsätze frei');
          return late&&fits&&blocked&&!board.textContent.includes('Ruben')&&!board.textContent.includes('Ammar')&&
            wpCapacity(d).capacity===4&&wpCapacity('2026-12-31').capacity===0&&
            !acPlan.allow(null,form)&&acPlan.allow(null,{...form,ankunft:'09:00'})&&
            options(1)[0]===d+' 08:00'&&!options(1).includes(d+' 13:00')&&!options(2).length&&!options(3).length;
        }"""
        )
        mech=page_for('pascal',390)
        mech.evaluate("openMitarbeiterModal(1)")
        expect(mech.locator('#modal-mitarbeiter')).to_have_count(0)
        assert not errors,errors
        print('W-06 · Profil, Speichern, Aufgaben, Kalender, Tageszeiten und Terminlinks im Testbetrieb geprüft.')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
