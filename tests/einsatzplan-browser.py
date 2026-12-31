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
    monday,tuesday,wednesday='2026-12-28','2026-12-29','2026-12-30'
    seed['auftraege'][0].update(datum=monday,eingetroffenAm='2026-12-28T08:00:00+01:00',ankunft='08:00',abholDatum=wednesday,abholung='16:00',geplantH=6)
    for job in seed['auftraege'][1:]:
        job.update(datum='2026-12-18')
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
        page.evaluate("ahSyncNow=()=>Date.now();ahDelay.reset();ahToday.calendar();calOpenJob(1)")
        editor=page.locator('#modal-auftrag .modal')
        panel=page.locator('#ae-einsaetze')
        save=page.locator('#btn-save-auftrag')
        rows=panel.locator('.ae-einsatz')
        def field(i,kind):
            return rows.nth(i).locator('input[id$="-'+kind+'"]')
        panel.locator('summary').click()
        for i,(day,start,minutes,text) in enumerate([(monday,'08:00',90,'Diagnose'),
                (tuesday,'08:00',210,'Reparatur'),(wednesday,'13:00',60,'Kontrolle')]):
            page.locator('#ae-add-day').click()
            expect(field(i,'tag')).to_have_value(day)
            field(i,'beginn').fill(start)
            field(i,'minuten').fill(str(minutes))
            field(i,'arbeit').fill(text)
        expect(page.locator('#ae-day-total')).to_have_text('6 h von 6 h')
        # Ungespeicherter Entwurf, Summenprüfung und verschobene Tagesgrenzen.
        for i,kind,bad,good,reason in [(1,'minuten','209','210','Summe'),(1,'tag',monday,tuesday,'Pro Tag'),
                (0,'beginn','07:30','08:00','Ankunft'),(2,'beginn','15:00','13:00','Abholung'),
                (1,'beginn','12:15','08:00','Arbeitszeit'),(2,'tag','2026-12-31',wednesday,'Arbeitstage')]:
            field(i,kind).fill(bad)
            expect(page.locator('#ae-day-hint')).to_contain_text(reason)
            save.click()
            expect(editor).to_be_visible()
            assert page.evaluate("!db.auftraege.find(a=>a.id===1).einsatzplan")
            field(i,kind).fill(good)
        # Explizite Übernahme einer Auftragsdauer über der ursprünglichen Auswahl von acht Stunden.
        field(0,'minuten').fill('270')
        page.locator('#ae-take-total').click()
        expect(page.locator('#ae-day-total')).to_have_text('9 h von 9 h')
        field(0,'minuten').fill('90')
        page.locator('#ae-take-total').click()
        expect(page.locator('#ae-day-total')).to_have_text('6 h von 6 h')
        page.mouse.click(1250,460)
        expect(page.locator('#confirm-cancel')).to_have_text('Weiter bearbeiten')
        page.locator('#confirm-cancel').click()
        expect(field(1,'arbeit')).to_have_value('Reparatur')
        page.locator('#app-toast').wait_for(state='hidden')
        for width,theme in [(320,'light'),(390,'dark'),(768,'light'),(1366,'light')]:
            page.set_viewport_size(dict(width=width,height=844))
            page.evaluate("theme=>document.documentElement.dataset.theme=theme",theme)
            rows.nth(1).scroll_into_view_if_needed()
            page.screenshot(path=str(out/f'zeiten-{width}.png'))
            assert panel.evaluate("p=>p.scrollWidth<=p.clientWidth+1 && [...p.querySelectorAll('input,button:not([hidden])')].every(f=>f.getBoundingClientRect().width>60&&f.getBoundingClientRect().right<=innerWidth+1)"),width
        page.evaluate("loadMitarbeiter=(()=>{const orig=loadMitarbeiter;window.realTeam=orig;return ()=>orig().map(m=>({...m,abwesenheiten:[{von:isoDate(0),bis:isoDate(0),typ:'ferien'}]}))})();acPlan.render()")
        expect(page.locator('#ac-note')).to_contain_text('Abwesend')
        save.click()
        expect(editor).to_be_visible()
        page.evaluate("loadMitarbeiter=window.realTeam;db.auftraege.find(a=>a.id===2).datum=isoDate(0);acPlan.render()")
        expect(page.locator('#ac-note')).to_contain_text('belegt')
        save.click()
        expect(editor).to_be_visible()
        page.evaluate("db.auftraege.find(a=>a.id===2).datum='2026-12-18';acPlan.render()")
        expect(page.locator('#ac-team [aria-pressed=true]')).to_contain_text('Alle Einsätze frei')
        save.click()
        expect(editor).to_be_hidden()
        page.wait_for_function("!AH_SYNC.outbox.length&&AH_SYNC.phase==='ready'&&db.auftraege.find(a=>a.id===1).einsatzplan?.length===3")
        page.reload()
        page.wait_for_function("AH_SYNC.phase==='ready'&&ahShared.ready&&!!AH_SYNC.channel")
        page.evaluate("ahSyncNow=()=>Date.now();ahDelay.reset();ahToday.calendar()")
        for day,work,hours in [(monday,'Diagnose',1.5),(tuesday,'Reparatur',3.5),(wednesday,'Kontrolle',1)]:
            page.evaluate("d=>{wpState.day=d;wpRender()}",day)
            item=page.locator('.wp-row[data-job="1"]')
            expect(item).to_have_count(1)
            expect(item).to_contain_text(work)
            expect(item.locator('.wp-duration')).to_contain_text(str(hours)+' h')
            expect(item.locator('.wp-duration')).to_contain_text('Total 6 h')
            assert page.evaluate("d=>[wpCapacity(d).booked,fuocoCapacity(d,null,0)[0].booked]",day)==[hours,hours]
        page.evaluate("calOpenJob(1)")
        expect(field(2,'arbeit')).to_have_value('Kontrolle')
        rows.nth(1).locator('button').click()
        expect(rows).to_have_count(2)
        save.click()
        expect(editor).to_be_visible()
        page.mouse.click(1250,460)
        page.locator('#confirm-ok').click()
        expect(editor).to_be_hidden()
        assert page.evaluate("db.auftraege.find(a=>a.id===1).einsatzplan.length===3")
        page.evaluate("openTagAnsicht(isoDate(0))")
        expect(page.locator('.cd-card[data-id="1"]')).to_contain_text('Reparatur')
        mech=page_for('pascal',390)
        expect(mech.locator('.mech-card')).to_have_count(1)
        expect(mech.locator('.mech-card')).to_contain_text('Reparatur')
        expect(mech.locator('#mech-planned-total-val')).to_contain_text('3.5h')
        mech.locator('[data-work-action="work"][data-work-id="1"]').click()
        page.wait_for_function("mechHatLaufendeSession(db.auftraege.find(a=>a.id===1))")
        mech.locator('.mfs-btn-stop').click()
        page.wait_for_function("mechIstPausiert(db.auftraege.find(a=>a.id===1))")
        mech.locator('#mfs-pause-grund').select_option('Warten auf Ersatzteil')
        page.wait_for_function("db.auftraege.find(a=>a.id===1).zeitPause.grund==='Warten auf Ersatzteil'")
        mech.evaluate("mfsClose()")
        mech.wait_for_function("mechIstPausiert(db.auftraege.find(a=>a.id===1))")
        assert page.evaluate("wpCapacity(isoDate(0)).booked===3.5&&db.auftraege[0].zeiterfassung.length===1")
        expect(mech.locator('.mech-card')).to_have_count(1)
        expect(mech.locator('.mech-card')).to_contain_text('Reparatur')
        expect(mech.locator('.mech-card')).to_contain_text('Pausiert')
        mech.evaluate("MECHANIC_SESSION.activeTab='morgen';renderMechanik()")
        expect(mech.locator('.mech-card')).to_contain_text('Kontrolle')
        expect(mech.locator('#mech-planned-total-val')).to_contain_text('1h')
        mech.evaluate("MECHANIC_SESSION.activeTab='offen';renderMechanik()")
        for work in ['Diagnose','Reparatur','Kontrolle']:
            expect(mech.locator('#mech-card-list')).to_contain_text(work)
        assert not errors,errors
        print('Drei Einsätze gespeichert und neu geladen. Kalender, Tagesansicht und Mechaniker stimmen überein.')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
