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

        assert not mechanic.locator('#ah-profit').is_visible()
        # Neue Offerte mit ungespeicherten Angaben. Die Kalkulation darf nichts eintragen.
        admin.evaluate("""()=>{
          openModal('auftrag');
          setVal('a-status','offerte');
          addAmat({beschreibung:'Filter',menge:1,preis:30});
          aeShowPane('parts');
        }""")
        draft=admin.evaluate('JSON.stringify([_apos,_amat,_adiv])')
        admin.locator('#mc-edit').click()
        dialog=admin.locator('#mc-dialog')
        assert 'Offertentwurf' in dialog.inner_text()
        dialog.locator('#mc-unit-0').fill('28')
        assert '6.7 %' in dialog.locator('#mc-material').inner_text()
        assert 'Kosten offen' in dialog.locator('#mc-total').inner_text()
        dialog.locator('#mc-lab').fill('0')
        dialog.locator('#mc-ext').fill('0')
        assert 'CHF 2.00' in dialog.locator('#mc-total').inner_text()
        dialog.locator('#mc-goals summary').click()
        dialog.locator('#mc-goal-parts').fill('35')
        dialog.locator('#mc-goals summary').click()
        dialog.locator('#mc-costs summary').click()
        assert '43.10' in dialog.locator('#mc-result-0').inner_text()
        dialog.screenshot(path=str(artifacts/'margin-preview.png'),style='body > :not(#mc-dialog){visibility:hidden!important}')
        dialog.locator('#mc-close').click()
        assert admin.evaluate('JSON.stringify([_apos,_amat,_adiv])')==draft
        admin.reload()
        admin.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        admin.wait_for_function("ahShared.ready && ahCost.costsReady")
        admin.evaluate("""async()=>{
          const a=db.auftraege.find(job=>job.id===2);
          a.positionen=[{typ:'arbeit',beschreibung:'Kontrolle',menge:1,preis:50}];
          a.material=[{typ:'material',beschreibung:'Filter',menge:1,preis:20}];
          a.teileEinbau={'material:0':{status:'nicht_verbaut',ref:ahFitRef(a,'material',0),am:new Date().toISOString(),
            von:[CURRENT_PROFILE.vorname,CURRENT_PROFILE.nachname].join(' ').trim(),actor:CURRENT_PROFILE.id}};
          saveDb();
          await ahSyncFlush();
          openModal('auftrag',a.id);
          aeShowPane('parts');
        }""")
        admin.locator('#mc-edit').click()
        assert 'ausgelassen' in admin.locator('#mc-dialog').inner_text()
        assert not admin.locator('#mc-dialog article').count()
        admin.locator('#mc-close').click()
        admin.locator('#amdesc-1').fill('Batterie')
        admin.locator('#mc-edit').click()
        assert not admin.locator('#mc-dialog').count()
        admin.reload()
        admin.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        admin.set_viewport_size({'width':390,'height':850})
        admin.evaluate("ahSheet.open(1)")
        admin.locator('#ah-sheet .ahs-extra > summary').click()
        admin.wait_for_function("document.querySelector('.ahc-summary').textContent.includes('unvollständig')")
        admin.locator('[data-sheet=cost]').click()
        dialog=admin.locator('#ah-cost')
        def put(key,value): dialog.locator('[name='+key+']').fill(str(value))
        def submit(): dialog.locator('[type=submit]').click()
        assert not dialog.locator('[name=rate]').input_value()
        put('rate',60)
        put('material',25)
        put('external',5)
        submit()
        assert 'Stunden ergänzen' in dialog.inner_text()
        put('hours',1.5)
        assert not dialog.locator('[role=status]').text_content()
        assert '37.50' in dialog.locator('.ahc-totals').inner_text()
        dialog.screenshot(path=str(artifacts/'cost.png'))
        submit()
        dialog.wait_for(state='hidden')
        assert '37.50' in admin.locator('.ahc-summary').inner_text()
        admin.wait_for_function('ahCost.costsReady')
        admin.locator('[data-sheet=margin]').click()
        assert '37.50' in admin.locator('#mc-total').inner_text()
        admin.evaluate('CURRENT_PROFILE.aktiv=false')
        admin.locator('#mc-dialog').wait_for(state='detached')
        admin.evaluate('CURRENT_PROFILE.aktiv=true')
        admin.reload()
        admin.wait_for_function("!!AH_SYNC.channel")
        admin.evaluate("ahToday.openView('cash')")
        admin.evaluate("""async()=>{
          await ahCost.refresh();
          const invoice={id:1,status:'ausstehend',subtotal:200,datum:today(),auftragId:1,kundeId:1,total:216.2};
          db.rechnungen=[invoice,{...invoice,id:2,auftragId:2},{...invoice,id:3,status:'storniert',auftragId:3},{...invoice,id:4,datum:isoDate(-65),auftragId:4}];
          ahCost.render();
        }""")
        profit=admin.locator('#ah-profit')
        assert '80.00' in profit.inner_text() and '1/2' in profit.inner_text(),profit.inner_text()
        profit.locator('summary').click()
        assert '40.0 %' in profit.inner_text()
        assert profit.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        profit.locator('[data-cost="1"]').click()
        admin.locator('#ah-sheet .ahs-extra > summary').click()
        assert '80.00' in admin.locator('.ahc-summary').inner_text()
        admin.locator('[data-sheet=cost]').click()
        assert dialog.locator('[name=hours]').input_value()=='1.5'
        put('material',120)
        assert '-15.00' in dialog.inner_text() or '−15.00' in dialog.inner_text()
        assert admin.evaluate("""()=>{
          const a={...db.auftraege[0],zeiterfassung:[{start:'2026-01-01T10:00:00Z',stop:'2026-01-01T11:30:00Z'}]};
          const n=ahCost.calc(a,{rate:60,material:25,external:5,hours:null},db.rechnungen[0]);
          return n.hours===1.5&&n.margin===8000&&n.labour===9000;
        }""")
        admin.evaluate('ahSyncDisconnect(true)')
        assert not dialog.is_visible() and not dialog.text_content()
        assert not profit.text_content()
        assert not errors,errors
        print('Direkte Kosten, Stunden, Nettomarge, unvollständige Aufträge, Storno und Gerätespeicherung bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
