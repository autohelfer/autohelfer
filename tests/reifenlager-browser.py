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
        admin.evaluate("""()=>{const r={kundeId:1,status:'eingelagert',saison:'winter',umfang:'komplett',ptVL:5,ptVR:5,ptHL:5,ptHR:5,datumEin:isoDate(0),pruefDatum:isoDate(0),zustand:'ok',bemerkung:'Test <b>Text</b>'};return saveReifenlager([{...r,id:1,einlagerungsNr:'1001',fahrzeugId:1,regal:'A-01'},{...r,id:2,einlagerungsNr:'1002',fahrzeugId:2,regal:'A-02'},{...r,id:3,einlagerungsNr:'1003',fahrzeugId:2,regal:'A-03',saison:'sommer'},{...r,id:4,einlagerungsNr:'1004',fahrzeugId:3,regal:'A-04'},{...r,id:5,einlagerungsNr:'1005',fahrzeugId:1,status:'ausgegeben'}]);}""")
        admin.evaluate("showPage('reifenlager')")
        rows=admin.locator('.rl-row')
        assert rows.count()==5
        assert admin.locator('.rl-row[open]').count()==0
        assert admin.locator('#rl-today').inner_text()=='Heute bereitstellen (3)'
        admin.locator('#rl-today').click()
        assert rows.filter(visible=True).count()==3
        assert admin.locator('.rl-review:visible').count()==2
        assert '1 zugeordnet' in admin.locator('#rl-today-note').inner_text()
        entry=admin.locator('[data-rl-row-id="1"]')
        entry.locator('summary').click()
        assert entry.locator('.btn-rl-edit').is_visible()
        assert 'Test <b>Text</b>' in entry.inner_text()
        for width in (320,390,768,1024,1440):
            admin.set_viewport_size({'width':width,'height':900})
            for theme in ('light','dark'):
                admin.evaluate('(theme)=>document.documentElement.dataset.theme=theme',theme)
                assert admin.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),(width,theme)
                assert entry.locator('summary').evaluate('el=>el.scrollWidth<=el.clientWidth+1'),(width,theme)
        # Änderungen von einem zweiten Gerät aktualisieren die offene Liste ohne Neuladen.
        second=session('admin')
        second.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready")
        second.evaluate("db.auftraege.find(a=>a.id===2).datum=isoDate(1); saveDb()")
        admin.wait_for_function("document.getElementById('rl-today').textContent.includes('(1)')")
        assert rows.filter(visible=True).count()==1
        second.evaluate("db.auftraege.find(a=>a.id===2).datum=isoDate(0); saveDb()")
        admin.wait_for_function("document.getElementById('rl-today').textContent.includes('(3)')")
        admin.evaluate("AH_SYNC.error='Test Offline'; ahSyncRenderStatus()")
        assert admin.locator('#rl-today').is_disabled()
        assert rows.filter(visible=True).count()==0
        admin.evaluate("AH_SYNC.error=''; ahSyncRenderStatus()")
        assert rows.filter(visible=True).count()==3
        admin.locator('#rl-search').fill('A-02')
        assert rows.filter(visible=True).count()==1
        admin.locator('#rl-search').fill('no match')
        assert admin.locator('#rl-empty').is_visible()
        admin.locator('#rl-search').fill('')
        admin.locator('#rl-today').click()
        assert rows.filter(visible=True).count()==5
        entry.locator('.btn-rl-edit').click()
        assert admin.locator('#modal-reifenlager').is_visible()
        mech=session('pascal')
        mech.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready")
        assert mech.evaluate("loadReifenlager().length===0")
        assert not errors,errors
        print('Reifenlager: Filter, Mehrdeutigkeit, Details, Suche, Bearbeiten, 5 Breiten, 2 Themes und Rechte bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
