"""Rückrufe mit synthetischen Daten und isolierten Browsern."""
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
                fixture["data"]["kunden"][0]["mobile"]="079 000 00 01"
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
        results.append('Erstimport und neuer Browser laden denselben Bestand; alter lokaler Bestand bleibt erhalten')

        admin.set_viewport_size({'width':390,'height':844})
        box=admin.locator('#ah-call')
        admin.wait_for_function('ahCalls.openCount()===0')
        # Die leere To-do-Kachel bietet weiterhin das Plus für eine neue Notiz.
        assert box.is_visible() and box.locator('[data-new-call]').is_visible()
        assert box.locator('article.ahcl-memo').count()==0
        assert not mechanic.locator('#ah-call').is_visible()
        admin.locator('#btn-assistent-bar').click()
        admin.locator('#aa-input').fill('Hey Autohelfer, Rückruf 079 000 00 01 brucht e Termin für d Pneu')
        admin.locator('#aa-send').click()
        admin.get_by_text("Rückruf prüfen",exact=True).click()
        form=admin.locator('#ah-call-form')
        form.wait_for()
        assert form.evaluate("d=>d.scrollWidth<=d.clientWidth+1")
        assert form.locator('#ahcl-phone').input_value()=='+41790000001'
        assert 'Meier' in form.inner_text()
        assert form.locator('select').input_value()=='Termin'
        save=form.locator('[type=submit]')
        check=form.locator('#ahcl-confirm')
        priority=form.locator('#ahcl-priority')
        assert priority.get_attribute('aria-pressed')=='false'
        assert form.locator('[data-color=yellow]').get_attribute('aria-pressed')=='true'
        save.click()
        assert admin.evaluate('ahCalls.openCount()')==0
        check.check()
        form.locator('#ahcl-phone').fill('123')
        assert not check.is_checked()
        check.check()
        save.click()
        assert 'mit Vorwahl' in form.inner_text()
        form.locator('#ahcl-phone').fill('079 000 00 01')
        form.locator('[data-color=blue]').click()
        priority.click()
        check.check()
        save.click()
        form.wait_for(state='hidden')
        admin.evaluate("ahDesk.reset()")
        memo=box.locator('article.ahcl-memo:visible').first
        memo.wait_for()
        assert admin.evaluate('ahCalls.openCount()')==1
        assert memo.get_attribute('data-paper')=='blue'
        assert memo.get_attribute('data-urgent')=='true' and 'Dringend' in memo.inner_text()
        assert memo.locator('a[href^="tel:"]').get_attribute('href')=='tel:+41790000001'
        assert box.evaluate("d=>d.scrollWidth<=d.clientWidth+1")
        memo.locator('[data-call-edit]').click()
        assert priority.get_attribute('aria-pressed')=='true'
        form.locator('[data-color=mint]').click()
        form.locator('#ahcl-note').fill('Räder reservieren')
        assert not check.is_checked()
        check.check()
        save.click()
        form.wait_for(state='hidden')
        other,_=open_page('admin',width=390)
        other.wait_for_function('ahCalls.openCount()===1')
        remote=other.locator('#ah-call article.ahcl-memo:visible').first
        assert remote.get_attribute('data-paper')=='mint' and 'Räder reservieren' in remote.inner_text()
        remote.locator('[data-call]').click()
        other.wait_for_function('ahCalls.openCount()===0')
        other.locator('#ah-call [data-call-undo]').click()
        other.wait_for_function('ahCalls.openCount()===1')
        remote.locator('[data-call]').click()
        other.wait_for_function('ahCalls.openCount()===0')
        admin.evaluate('ahCalls.refresh()')
        assert admin.evaluate('ahCalls.openCount()')==0
        admin.evaluate('ahCalls.openList()')
        if not form.locator('details').evaluate('el=>el.open'):
            form.locator('details summary').click()
        form.locator('details [data-call]').click()
        admin.wait_for_function('ahCalls.openCount()===1')
        if form.is_visible():
            admin.keyboard.press('Escape')
            form.wait_for(state='hidden')
        box.locator('[data-new-call]').click()
        form.locator('#ahcl-contact summary').click()
        form.locator('#ahcl-phone').fill('079 000 00 02')
        form.locator('#ahcl-note').fill('Regulärer Rückruf')
        assert form.locator('[data-color=yellow]').get_attribute('aria-pressed')=='true'
        assert priority.get_attribute('aria-pressed')=='false'
        check.check()
        save.click()
        form.wait_for(state='hidden')
        admin.wait_for_function('ahCalls.openCount()===2')
        assert box.locator('article.ahcl-memo:visible').count()==1
        assert 'Räder reservieren' in memo.inner_text() and 'Dringend' in memo.inner_text()
        box.locator('.ahcl-more[data-call-list]:visible').click()
        assert form.locator('article.ahcl-memo').count()==2
        assert 'Regulärer Rückruf' in form.inner_text()
        admin.keyboard.press('Escape')
        form.wait_for(state='hidden')
        admin.evaluate("db.kunden.push({...db.kunden[0],id:19});ahCalls.start('Rüggruef 079 000 00 01 was koscht en Service?')")
        assert 'Mehrere Kontakte' in form.inner_text() and 'bereits' in form.inner_text()
        assert form.locator('select').input_value()=='Offerte'
        admin.evaluate('ahSyncDisconnect(true)')
        assert not box.inner_text() and not form.inner_text()
        assert not errors,errors
        print('Assistent, Farben, Priorität, Bearbeiten, Doppelkontakt, Erledigen, Rückgängig, Zweitgerät und Abmeldung bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
