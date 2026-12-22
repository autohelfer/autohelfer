"""Reifenlager mit synthetischen Daten, ohne Produktionszugriff."""
import json,subprocess,urllib.request,os,shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    line=server.stdout.readline()
    if not line: raise RuntimeError(server.stderr.read())
    base='http://127.0.0.1:'+str(json.loads(line)['port'])
    fixture=json.load(urllib.request.urlopen(base+'/__test/seed'))
    fixture['data']['auftraege'][0]['beschreibung']='Winterräder montieren'
    fixture['data']['auftraege'][1]['beschreibung']='Radwechsel'
    fixture['data']['auftraege'][0]['ankunft']='09:30'
    fixture['data']['auftraege'][2].update(beschreibung='Winterräder montieren',ankunft='11:00')
    fixture['data']['auftraege'][3].update(beschreibung='Winterräder montieren',ankunft='07:30')
    source={**fixture['data'],'rechnungen':[],'verbrauchsmaterial':[]}
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),headless=True,args=['--no-sandbox'])
        def session(user,legacy=False):
            ctx=browser.new_context(viewport={'width':1440,'height':900},timezone_id='Europe/Zurich')
            init="sessionStorage.setItem('test-user',"+json.dumps(fixture['users'][user])+");"
            if legacy:
                init+="if(!localStorage.getItem('autohelfer_v4'))localStorage.setItem('autohelfer_v4',JSON.stringify("+json.dumps(source)+"));"
            ctx.add_init_script(init)
            def route(request):
                url=request.request.url
                if url.startswith(base): request.continue_()
                elif url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    request.fulfill(status=200,content_type='text/javascript',body=urllib.request.urlopen(base+'/__test/sdk.js').read().decode())
                else: request.fulfill(status=200,body='',content_type='text/css')
            ctx.route('**/*',route)
            page=ctx.new_page();page.set_default_timeout(10000)
            page.on('pageerror',lambda err:errors.append(str(err)))
            page.goto(base,wait_until='load')
            return page
        errors=[]
        admin=session('admin',True)
        admin.get_by_role('button',name='Daten dieses Geräts übernehmen',exact=True).click()
        admin.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
        # Das im Test verwendete Datum folgt auch an Feiertagen dem Werkstattkalender.
        admin.evaluate("""()=>{const a=db.auftraege.find(a=>a.id===4);
            const next=rlNextWorkday(isoDate(0));
            if(a.datum!==next){a.datum=next;saveDb();}} """)
        admin.wait_for_function("!AH_SYNC.outbox.length")
        assert admin.evaluate("""()=>{const r={kundeId:1,status:'eingelagert',saison:'winter',umfang:'komplett',ptVL:5,ptVR:5,ptHL:5,ptHR:5,datumEin:isoDate(0),pruefDatum:isoDate(0),zustand:'ok',bemerkung:'Test <b>Text</b>'};return saveReifenlager([{...r,id:1,einlagerungsNr:'1001',fahrzeugId:1,regal:'A-01'},{...r,id:2,einlagerungsNr:'1002',fahrzeugId:2,regal:'A-02'},{...r,id:3,einlagerungsNr:'1003',fahrzeugId:2,regal:'A-03',saison:'sommer'},{...r,id:4,einlagerungsNr:'1004',fahrzeugId:3,regal:'A-04',zustand:'nok',handlungsbedarf:'Reifen ersetzen'},{...r,id:5,einlagerungsNr:'1005',fahrzeugId:1,status:'ausgegeben'},{...r,id:6,einlagerungsNr:'1006',fahrzeugId:4,regal:'A-06'}]);}""")
        tile=admin.locator('#ahd-tires')
        tile.locator('summary').wait_for()
        assert tile.is_visible()
        tile.locator('summary').click()
        assert tile.locator('details').evaluate('e=>e.open')
        assert tile.locator('.ahd-rl-metrics b').all_text_contents()==['3','0','3','2'],tile.inner_text()
        def capture(page,name):
            where=os.getenv('TEST_ARTIFACT_DIR')
            if where:
                Path(where).mkdir(exist_ok=True,parents=True)
                page.screenshot(path=str(Path(where)/(name+'.png')),animations='disabled')
        for w in (320,390,768,1440):
            admin.set_viewport_size({'width':w,'height':900})
            assert admin.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            capture(admin,'tile-'+str(w))
        tile.locator('button[data-rl-view="action"]').click()
        tasks=admin.locator('.rl-task:visible')
        assert tasks.count()==2
        assert admin.locator('#rl-progress').input_value()=='action'
        assert admin.locator('#rl-today').inner_text()=='Heute (3)'
        assert admin.locator('#rl-next').inner_text()=='Nächster Arbeitstag (1)'
        assert admin.locator('[data-rl-task="2"] .rl-row').count()==2
        assert admin.locator('[data-rl-task="2"] .rl-mark').count()==0
        assert admin.locator('[data-rl-task="3"] .rl-mark').count()==0
        assert 'Zuordnung prüfen' in admin.locator('[data-rl-task="2"]').inner_text()
        assert 'Reifen ersetzen' in admin.locator('[data-rl-task="3"]').inner_text()
        admin.locator('#rl-progress').select_option('all')
        assert tasks.count()==3
        assert tasks.evaluate_all('els=>els.map(el=>el.dataset.rlTask)')==['2','1','3']
        entry=admin.locator('[data-rl-task="1"]')
        assert entry.locator('.rl-job').get_attribute('aria-expanded')=='false'
        entry.locator('.rl-job').click()
        assert entry.locator('.btn-rl-edit').is_visible()
        assert 'Test <b>Text</b>' in entry.inner_text()
        entry.locator('.rl-job').click()
        for width in (320,390,768,820,1024,1440):
            admin.set_viewport_size({'width':width,'height':900})
            for theme in ('light','dark'):
                admin.evaluate('(theme)=>document.documentElement.dataset.theme=theme',theme)
                assert admin.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),(width,theme)
                assert entry.locator('.rl-job').evaluate('el=>el.scrollWidth<=el.clientWidth+1'),(width,theme)
                assert entry.locator('.rl-mark').bounding_box()['height']>=44
                capture(admin,'board-'+str(width)+'-'+theme)
        # Lange Bezeichnungen dürfen auch auf dem kleinsten Bildschirm den Haken nicht überdecken.
        admin.set_viewport_size({'width':320,'height':780})
        entry.locator('.rl-vehicle').evaluate('e=>e.lastElementChild.textContent="BL 123456 · Beispielunternehmen für Fahrzeugtransporte und Flottenmanagement AG"')
        assert entry.locator('.rl-vehicle').evaluate('el=>el.getBoundingClientRect().bottom<=el.closest("article").querySelector(".rl-mark").getBoundingClientRect().top')
        admin.evaluate('renderReifenlager()')
        admin.set_viewport_size({'width':1440,'height':900})
        second=session('admin')
        second.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready")
        tile2=second.locator('#ahd-tires')
        tile2.locator('summary').click()
        mark=entry.locator('.rl-mark')
        # Abgewiesenen Schreibvorgang simulieren. Kein grüner Haken ohne Bestätigung.
        rejected=[]
        def reject_once(route):
            data=route.request.post_data_json
            if data['name']=='ah_shared' and data['args'].get('p_area')=='tires':
                rejected.append(True)
                route.fulfill(status=200,json={'data':None,'error':{'message':'AH_SHARED_CHANGED','code':'P0001'}})
            else:
                route.continue_()
        admin.route(base+'/__test/rpc',reject_once)
        mark.click()
        admin.wait_for_function("!document.querySelector('.rl-mark').disabled")
        assert rejected and mark.get_attribute('aria-pressed')=='false'
        admin.unroute(base+'/__test/rpc',reject_once)
        mark.click()
        admin.wait_for_function("document.querySelector('[data-rl-mark=\"1\"]').ariaPressed==='true'")
        second.wait_for_function("document.querySelector('#ahd-tires .ahd-rl-progress').textContent.includes('1 von 3')")
        assert tile2.locator('.ahd-rl-metrics b').all_text_contents()==['3','1','2','2']
        assert admin.evaluate("loadReifenlager().find(r=>r.id===1).status==='eingelagert'")
        tile2.locator('[data-rl-view="ready"]').click()
        assert second.locator('.rl-task:visible').count()==1
        second.locator('.rl-mark:visible').click()
        admin.wait_for_function("document.querySelector('[data-rl-mark=\"1\"]').ariaPressed==='false'")
        second.wait_for_function("document.querySelectorAll('.rl-task:not([hidden])').length===0")
        second.evaluate("showPage('dashboard')")
        admin.locator('#rl-next').click()
        assert tasks.count()==1
        assert tasks.first.get_attribute('data-rl-task')=='4'
        assert 'A-06' in tasks.inner_text()
        tasks.locator('.rl-mark').click()
        second.wait_for_function("loadReifenlager().some(r=>r.id===6 && r.bereitstellung)")
        assert '0 von 3' in tile2.inner_text()
        tile2.locator('[data-rl-view="open"]').click()
        assert second.locator('#rl-progress').input_value()=='open'
        assert second.locator('.rl-task:visible').count()==3
        second.evaluate("showPage('dashboard')")
        admin.reload()
        admin.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready")
        admin.evaluate("showPage('reifenlager')")
        admin.locator('#rl-next').click()
        assert tasks.locator('.rl-mark').get_attribute('aria-pressed')=='true'
        admin.set_viewport_size({'width':390,'height':844})
        capture(admin,'next-ready')
        tasks.locator('.rl-job').click()
        assert tasks.locator('.rl-task-detail').is_visible()
        assert admin.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        capture(admin,'next-detail')
        admin.locator('#rl-today').click()
        assert tasks.count()==3
        second.evaluate("db.auftraege.find(a=>a.id===2).datum=isoDate(10); saveDb()")
        admin.wait_for_function("document.getElementById('rl-today').textContent.includes('(2)')")
        assert tasks.count()==2
        second.evaluate("db.auftraege.find(a=>a.id===2).datum=isoDate(0); saveDb()")
        admin.wait_for_function("document.getElementById('rl-today').textContent.includes('(3)')")
        admin.evaluate("AH_SYNC.error='Test Offline'; ahSyncRenderStatus()")
        assert admin.locator('#rl-today').is_disabled()
        assert tasks.count()==0
        admin.evaluate("AH_SYNC.error=''; ahSyncRenderStatus()")
        assert tasks.count()==3
        admin.locator('.rl-filter > details > summary').click()
        admin.locator('#rl-search').fill('A-02')
        assert tasks.count()==1
        assert 'Zuordnung prüfen' in tasks.first.inner_text()
        admin.locator('#rl-search').fill('no match')
        assert admin.locator('#rl-empty').is_visible()
        admin.evaluate("showPage('dashboard')")
        tile.locator('button[aria-label^="Arbeitsliste"]').click()
        assert admin.locator('#rl-search').input_value()==''
        assert tasks.count()==3
        admin.locator('#rl-today').click()
        assert admin.locator('.rl-row:visible').count()==6
        stock=admin.locator('[data-rl-row-id="1"]')
        stock.locator('summary').click()
        stock.locator('.btn-rl-edit').click()
        editor=admin.locator('#modal-reifenlager')
        assert editor.is_visible()
        # Das iPhone-Datumsfeld darf weder aus der Spalte ragen noch die Notiz überdecken.
        date=admin.evaluate('isoDate(0)')
        status=editor.locator('#rl-zustand')
        checked=editor.locator('#rl-pruefdatum')
        stored=editor.locator('#rl-datum')
        note=editor.locator('#rl-bem')
        assert status.input_value()=='ok' and checked.input_value()==stored.input_value()==date
        for width,height in ((320,568),(390,710),(440,750),(768,1024),(1440,900)):
            admin.set_viewport_size({'width':width,'height':height})
            for theme in ('light','dark'):
                admin.evaluate('(theme)=>document.documentElement.dataset.theme=theme',theme)
                problems=editor.evaluate("""m=>{
                    const faults=[], box=e=>e.getBoundingClientRect();
                    if(m.querySelector('#rl-foto-lbl').getBoundingClientRect().height<44)faults.push('photo');
                    const voice=document.getElementById('aa-bubble');
                    if(voice&&box(voice).width>0&&getComputedStyle(voice).visibility==='visible')faults.push('voice');
                    for(const area of m.querySelectorAll('.modal-body,.modal')){
                        area.scrollTo({top:area.scrollHeight,behavior:'instant'});
                        if(area.scrollWidth>area.clientWidth+1)faults.push(area.className);
                    }
                    const fields=['rl-zustand','rl-pruefdatum','rl-datum','rl-bem','btn-rl-close','btn-rl-save'].map(id=>m.querySelector('#'+id));
                    for(const [i,e] of fields.entries()){
                        const r=box(e);
                        if(r.left<0 || r.right>innerWidth+1 || r.height<44 || r.width<44)faults.push(e.id);
                        if(i<4){
                            const column=box(e.parentElement);
                            if(r.left<column.left-1 || r.right>column.right+1)faults.push(e.id+' column');
                            const label=e.labels[0],range=document.createRange();
                            if(!label){faults.push(e.id+' label');continue;}
                            range.selectNodeContents(label.firstChild);
                            const text=range.getBoundingClientRect();
                            if(text.left<r.left-1 || text.right>r.right+1 || text.bottom>r.top+1)faults.push(e.id+' label');
                        }else if(r.top<0 || r.bottom>innerHeight+1 || !e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))faults.push(e.id+' footer');
                        if(i%2===1){
                            const a=box(fields[i-1]);
                            if(r.top<a.bottom && (a.right>r.left || Math.abs(r.top-a.top)>1 || Math.abs(r.height-a.height)>1))faults.push(e.id+' overlap');
                        }
                    }
                    return faults;
                }""")
                assert not problems,(width,theme,problems)
                capture(admin,'editor-'+str(width)+'-'+theme)
        assert checked.input_value()==stored.input_value()==date
        admin.set_viewport_size({'width':440,'height':750})
        status.select_option('offen')
        assert checked.is_hidden()
        status.select_option('ok')
        assert checked.is_visible() and checked.input_value()==date
        note.fill('Alu Winterräder sauber')
        editor.locator('#btn-rl-close').click()
        stock.locator('.btn-rl-edit').click()
        assert note.input_value()=='Test <b>Text</b>'
        note.fill('Alu Winterräder sauber')
        editor.locator('#btn-rl-save').click()
        editor.wait_for(state='hidden')
        row=admin.evaluate('loadReifenlager().find(r=>r.id===1)')
        assert row['bemerkung']=='Alu Winterräder sauber' and row['datumEin']==row['pruefDatum']==date
        # Der Platz kann später erfasst werden. Eine Kontrolle behält die Nummer.
        admin.evaluate("openRlModal(1)")
        assert editor.locator('#rl-einl-nr').evaluate('n=>n.readOnly')
        editor.locator('#rl-regal').select_option('')
        editor.locator('#btn-rl-save').click()
        editor.wait_for(state='hidden')
        admin.locator('#rl-search').fill('')
        admin.locator('#rl-missing').click()
        assert admin.locator('.rl-row:visible').count()==1
        assert '1001' in admin.locator('.rl-row:visible').inner_text()
        admin.evaluate('openRlModal(1)')
        editor.locator('#rl-regal-manuell').fill('Nord-17')
        editor.locator('#btn-rl-save').click()
        editor.wait_for(state='hidden')
        assert admin.locator('.rl-row:visible').count()==0
        admin.evaluate('openRlModal(1)')
        for key,value in [('location','mounted'),('hersteller','Goodyear'),('breite','225'),('quer','75'),('rad','R16'),('reason','Service'),('zustand','ok')]:
            editor.locator('#rl-'+key).select_option(value)
        editor.locator('#btn-rl-save').click()
        editor.wait_for(state='hidden')
        admin.evaluate("stOpenFor(1,1,isoDate(1))")
        card=admin.locator('#st-rl-box .rl-mounted')
        card.wait_for()
        for token in ['Am Fahrzeug','1001','Goodyear','225/75 R16','Service am','Zustand gut']:
            assert token in card.inner_text(),card.inner_text()
        admin.evaluate('stClose()')
        admin.evaluate("showFahrzeugDetail(1,'infos')")
        assert 'Service am' in admin.locator('#fzd-infos-content .rl-mounted').text_content()
        admin.evaluate('openRlModal(1)')
        editor.locator('#rl-location').select_option('eingelagert')
        editor.locator('#rl-regal-manuell').fill('B-12')
        editor.locator('#btn-rl-save').click()
        editor.wait_for(state='hidden')
        same=admin.evaluate('loadReifenlager().find(r=>r.id===1)')
        assert same['einlagerungsNr']=='1001' and same['regal']=='B-12' and not same['amFahrzeug']
        mech=session('pascal')
        mech.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready")
        assert mech.evaluate("loadReifenlager().length===0")
        assert mech.locator('#ahd-tires').is_hidden()
        second.evaluate("ahSyncDisconnect(true)")
        assert second.locator('#ahd-tires').is_hidden()
        assert second.locator('#ahd-tires').text_content()==''
        assert not errors,errors
        print('Reifenservice: Tageswahl, Kachel, Statusfilter, Zählung, Prüfung, Synchronisierung, Rücknahme, Übersicht in 6 Breiten, Formular in 5 Breiten, 2 Themes, Lager und Rechte bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
