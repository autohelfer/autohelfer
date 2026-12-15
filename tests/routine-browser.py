"""Test der Alltagsfunktionen mit synthetischen Daten und isolierten Browsern."""
import json,subprocess,urllib.request,os,shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
artifacts=Path(os.environ.get('TEST_ARTIFACT_DIR',str(root/'test-results')))
artifacts.mkdir(parents=True,exist_ok=True)
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
contexts=[];errors=[];results=[]
try:
    line=server.stdout.readline()
    if not line: raise RuntimeError(server.stderr.read())
    base='http://127.0.0.1:'+str(json.loads(line)['port'])
    fixture=json.load(urllib.request.urlopen(base+'/__test/seed'))
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),headless=True,args=['--no-sandbox'])
        def open_page(user,legacy=False,width=1440):
            context=browser.new_context(viewport={'width':width,'height':1000},timezone_id='Europe/Zurich')
            contexts.append(context)
            init="if(!sessionStorage.getItem('test-user'))sessionStorage.setItem('test-user',"+json.dumps(fixture['users'][user])+");"
            if legacy:
                fixture['data']['auftraege'][0].update(kmAusgang='85000',positionen=[dict(beschreibung='Diagnose',typ='arbeit',preis=175,menge=1,rabatt=10)])
                source={**fixture['data'],'rechnungen':[],'verbrauchsmaterial':[]}
                init+="if(!localStorage.getItem('autohelfer_v4')){localStorage.setItem('autohelfer_v4',JSON.stringify("+json.dumps(source)+"));localStorage.setItem('ah_mitarbeiter',JSON.stringify("+json.dumps(fixture['data']['mitarbeiter'])+"));}"
            context.add_init_script(init)
            def route(request):
                url=request.request.url
                if url.startswith(base): request.continue_()
                elif url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    request.fulfill(status=200,content_type='text/javascript',body=urllib.request.urlopen(base+'/__test/sdk.js').read().decode())
                else: request.fulfill(status=200,body='',content_type='text/css')
            context.route('**/*',route)
            page=context.new_page();page.set_default_timeout(7000)
            page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(base,wait_until='load')
            return page,context
        admin,admin_context=open_page('admin',legacy=True)
        admin.get_by_role('button',name='Daten dieses Geräts übernehmen',exact=True).click()
        admin.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert admin.locator('.wl-mechanic').count()==3
        legacy_backup=admin.evaluate("localStorage.getItem('autohelfer_v4')")
        mechanic,mechanic_context=open_page('pascal',width=390)
        mechanic.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert mechanic.locator('.mech-card').count()==2
        assert admin.evaluate('db.auftraege.length')==mechanic.evaluate('db.auftraege.length')==4
        # Templates must be usable both with a legacy import and with a clean profile.
        def templates(page):
            page.evaluate("showPage('vorlagen')")
            assert 'Fahrzeugannahme Standard' in page.locator('#vorlagen-content').inner_text()
            page.locator('#btn-new-vorlage').click()
            page.locator('#vl-name').fill('Prüfung Annahme')
            page.locator('#btn-save-vorlage').click()
            assert page.evaluate("db.vorlagen.map(v=>v.id)") == [1,2]
        templates(admin)
        admin.wait_for_function("!AH_SYNC.outbox.length")
        admin.evaluate("async()=>await ahSyncCacheApp()")
        admin.reload()
        admin.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert admin.evaluate("db.vorlagen[1].name")== 'Prüfung Annahme'
        assert admin.evaluate("()=>{const copies=db.vorlagen; db.vorlagen=[]; ahInitVorlagen(); const result=db.vorlagen.length; db.vorlagen=copies;return result;}")==0
        mobile,_=open_page('admin',width=390)
        mobile.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        templates(mobile)
        for page in [admin,mobile]:
            page.evaluate("showPage('dashboard')")
            page.get_by_role('button',name='Schnelltermin',exact=True).click()
            plate=page.locator('#st-suche')
            first=page.locator('.st-kunde-item').first
            plate.fill('bL 123 452')
            first.click()
            assert page.evaluate("_st.fahrzeugId===3")
            page.locator('#st-change-customer').click()
            plate.fill('xyz')
            assert page.evaluate('_st.kundeId===null && _st.fahrzeugId===null')
            assert not page.locator('.st-kunde-item').count()
            for query in ['Meier','BL12']:
                plate.fill(query);first.click()
                assert page.evaluate('_st.fahrzeugId===null')
                page.locator('#st-change-customer').click()
            page.evaluate("db.fahrzeuge[0].kennzeichen='BL 123452'")
            plate.fill('BL-123452');first.click()
            assert page.evaluate('_st.fahrzeugId===null')
            page.locator('#st-change-customer').click()
            page.evaluate("db.fahrzeuge[0].kennzeichen='BL123450'")
            plate.fill('BL123452');first.click()
            assert page.locator('.st-btn-save').is_visible()
            assert page.locator('#st-fz').input_value()=='3'
            page.locator('#schnelltermin-overlay .btn-close-x').click()
        # Compare a list and its counter using purely in-memory invoices.
        admin.evaluate("showPage('rechnungen')")
        admin.evaluate('''() => {
          db.rechnungen=['ausstehend','mahnung','bezahlt','storniert','ausstehend','ausstehend'].map((status,i)=>({
            status,id:i+1,kundeId:1,datum:isoDate(0),auftragId:1,geloescht:i===5,total:100,positionen:[],
            sent_log:i===4?[{via:'email',at:new Date().toISOString()}]:[]
          }));
          renderRechnungen();
        }''')
        assert admin.locator('#kpi-nicht-verschickt').inner_text()=='2'
        admin.locator('#kpi-card-nicht-verschickt').click()
        assert admin.locator('#rechnungen-tbody .btn-teilzahl').count()==2
        admin.evaluate("db.rechnungen[0].sent_log.push({via:'email',at:new Date().toISOString()});renderRechnungen()")
        assert admin.locator('#kpi-nicht-verschickt').inner_text()=='1'
        assert admin.locator('#rechnungen-tbody .btn-teilzahl').count()==1
        for now,case,expected in [('2026-12-15T06:30:00+01:00','2026-12-15',0),
            ('2026-12-15T00:02:00+01:00','2026-12-14',1),('2026-03-30T00:01:00+02:00','2026-03-29',1),
            ('2026-10-26T00:01:00+01:00','2026-10-25',1),('2026-12-15T06:00:00+01:00','2026-12-16',None),
            ('2026-12-15T06:00:00+01:00','2026-11-31',None)]:
            admin.clock.set_fixed_time(now)
            assert admin.evaluate('v=>tageSeit(v)',case)==expected
        assert not errors,errors
        print('Vorlagen, Neuladen, Wechselschilder, Suche, Versand und Kalendertage bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
