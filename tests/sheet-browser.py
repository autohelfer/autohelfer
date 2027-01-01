"""Test der Abrechnung mit synthetischen Daten und isolierten Browsern."""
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
        results.append('Erstimport und neuer Browser laden denselben Bestand; alter lokaler Bestand bleibt erhalten')

        admin.evaluate("""async()=>{
          Object.assign(db.auftraege[0],{material:[{beschreibung:'Öl',preis:20,menge:2}],diverses:[{beschreibung:'Entsorgung',preis:6,menge:4}],
            notizen:'<b>Bitte anrufen</b>',maengel:[{text:'Wischer',prio:'dringend'}],abholung:'17:00',ersatzwagen:true});
          saveDb();await ahSyncFlush();showPage('auftraege');
        }""")
        admin.locator('.btn-open-drawer[data-id="1"]').click()
        panel=admin.locator('#ah-sheet')
        assert panel.is_visible()
        def action(key): return panel.locator('[data-sheet="'+key+'"]')
        for part in ['Ersatzwagen','Sandra Meier','VW','17:00','Diagnose','Entsorgung','Öl','10 % Rabatt','221.50','<b>Bitte anrufen</b>','Wischer','85000']:
            assert part in panel.inner_text(),(part,panel.inner_text())
        for width in [1440,390,320]:
            admin.set_viewport_size({'width':width,'height':850})
            assert panel.evaluate("(e)=>e.scrollWidth<=e.clientWidth+1&&e.querySelector('.ahs-body').scrollWidth<=e.querySelector('.ahs-body').clientWidth+1")
            panel.screenshot(path=str(artifacts/('sheet-'+str(width)+'.png')))
        admin.keyboard.press('Escape')
        panel.wait_for(state='hidden')
        admin.evaluate("ahSheet.open(1)")
        action("edit").click()
        admin.wait_for_function("el('modal-auftrag').classList.contains('open') && val('a-beschreibung')==='Service'")
        admin.evaluate("closeModal('auftrag');showPage('dashboard');ahSheet.open(1)")
        action("work").click()
        assert admin.locator('#mech-fullscreen').is_visible()
        admin.evaluate("showPage('dashboard');ahSheet.open(1)")
        # Auch der normale Abschluss setzt die bestätigte Ankunft und den Arbeitsbeginn voraus.
        action('arrival').click()
        admin.wait_for_function('!!db.auftraege[0].eingetroffenAm && !AH_SYNC.outbox.length')
        mechanic.wait_for_function('mechStartklar(db.auftraege[0])')
        mechanic.evaluate("mfsOpen(1)")
        mechanic.locator('.mfs-btn-start').click()
        mechanic.wait_for_function('mechHatLaufendeSession(db.auftraege[0])')
        admin.wait_for_function('mechHatLaufendeSession(db.auftraege[0])')
        assert mechanic.locator('.mfs-complete-btn').is_disabled()
        mechanic.locator('[data-fit=verbaut]').click()
        mechanic.evaluate('ahSyncFlush()')
        admin.wait_for_function("ahFitState(db.auftraege[0],'material',0)==='verbaut'")
        # Während der Chef noch den alten Stand lädt, trifft eine neue Fertigmeldung ein.
        admin.evaluate("""async()=>{
          await AH_SYNC.fetching;
          const rpc=ahSyncRpc;
          const read=new Promise(ready=>{
            ahSyncRpc=async(name,args)=>{
              const result=await rpc(name,args);
              if(name==='ah_workshop_snapshot'){
                ahSyncRpc=rpc;
                await new Promise(resume=>{window.releaseRead=resume;ready();});
              }
              return result;
            };
          });
          void ahSyncRefresh();
          await read;
        }""")
        mechanic.locator('.mfs-complete-btn').click()
        mechanic.locator('#mf-split-dialog [data-save]').click()
        mechanic.wait_for_function("db.auftraege[0].status==='fertig' && !AH_SYNC.outbox.length")
        # Die Fertigmeldung aus dem zweiten Browser muss den laufenden Abruf überholen.
        admin.wait_for_function("AH_SYNC.refreshAgain && db.auftraege[0].status!=='fertig'",timeout=3500)
        admin.evaluate("releaseRead()")
        admin.wait_for_function("db.auftraege[0].status==='fertig'",timeout=3500)
        action('approve').click(timeout=3500)
        mechanic.wait_for_function("db.auftraege[0].status==='freigegeben'")
        action('bill').click()
        admin.wait_for_function("val('r-auftrag')==='1' && el('t-subtotal').textContent.includes('221.50')")
        admin.evaluate("closeModal('rechnung')")
        admin.evaluate("ahToday.openView('cash')")
        admin.locator('[data-group="unbilled"]').click()
        admin.locator('.ahm-item').first.click()
        assert panel.is_visible()
        admin.evaluate("ahSyncDisconnect(true)")
        assert not panel.is_visible() and panel.text_content()==''
        assert not errors,errors
        print('Ein-Seiten-Ansicht mit Handy, Live-Abnahme, Werkstatt, Bearbeiten und Abrechnung bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
