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
        phone,phone_context=open_page('admin',width=390)
        phone.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
        admin.evaluate("showPage('ersatzwagen')")
        admin.locator('#page-ersatzwagen').get_by_text('+ Fahrzeug',exact=True).click()
        for k,v in [('car','Testwagen'),('plate','BL 80012'),('rate','50')]:
            admin.locator('#ah-new-loaner input[name="'+k+'"]').fill(v)
        admin.locator('#ah-new-loaner button.btn-primary').click()
        admin.wait_for_function("ahShared.rev('cars')===1")
        phone.wait_for_function("ahShared.rev('cars')===1")
        for pg in [phone,admin]:
            pg.evaluate("""()=>{stOpen(isoDate(2)); Object.assign(_st,{step:1,kundeId:1,fahrzeugId:1,ankunft:'09:00',beschreibung:'Ölservice',ersatzwagen:true,abholDatum:isoDate(3)});stRender();}""")
            assert pg.locator('select#st-ew-fz').count()==0
            pg.locator('[data-st-ew-fz="1"]').click()
            assert pg.locator('[data-st-ew-fz="1"]').get_attribute('aria-pressed')=='true'
            assert pg.locator('#st-ew-fz').input_value()=='1'
        admin.evaluate('stSave()')
        phone.wait_for_function("ahShared.rev('cars')===2")
        assert phone.evaluate("ewVergeben(1,isoDate(3),isoDate(4))")
        dialogs=[]
        def cancel_dialog(dialog):
            dialogs.append(dialog.message)
            dialog.dismiss()
        phone.on('dialog',cancel_dialog)
        phone.evaluate('stSave()')
        phone.remove_listener('dialog',cancel_dialog)
        assert not dialogs, dialogs
        assert 'Kein Ersatzwagen frei' in phone.locator('.st-rental').inner_text()
        assert phone.locator('#st-work').input_value()=='Ölservice'
        assert phone.locator('#st-ew-fz').count()==0
        assert phone.evaluate("db.auftraege.length===5&&loadErsatzwagen().ausgaben.length===1")
        phone.evaluate('stClose()')
        assert admin.evaluate("saveReifenlager([{id:1,kundeId:1,einlagerungsNr:'1001',regal:'A-01',status:'eingelagert'}])")
        assert admin.evaluate("saveLieferanten([{id:1,name:'Zentral',docs:[]}])")
        assert admin.evaluate("saveMechKap({'Pascal Runser':{tage:{2:6},produktivitaet:75}})")
        admin.evaluate("showPage('team');openTeamMsgModal()")
        admin.locator('#tmsg-text').fill('Freitag Räder abholen')
        admin.locator('#btn-save-team-msg').click()
        mechanic.wait_for_function("loadTeamMsgs().length===1")
        assert mechanic.evaluate("loadTeamMsgs()[0].text==='Freitag Räder abholen'&&!loadLieferanten().length&&!loadErsatzwagen().fahrzeuge.length")
        phone.wait_for_function("loadTeamMsgs().length===1&&ahShared.rev('capacity')===1")
        assert phone.evaluate("loadLieferanten()[0].name==='Zentral'&&loadRlCounter()===1002&&mechKapNettoH('Pascal Runser',2)===4.5")
        for mod in ['lieferanten','reifenlager','ersatzwagen','mitarbeiter','team']:
            phone.evaluate('x=>showPage(x)',mod)
            phone.locator('#page-'+mod+' .ah-shared').wait_for()
        phone.evaluate("showPage('lieferanten');openLieferantModal(1)")
        assert admin.evaluate("saveLieferanten([{id:1,name:'Neuer Stand',docs:[]}])")
        phone.wait_for_function("ahShared.rev('vendors')===2")
        phone.locator('#lief-name').fill('Veraltet')
        phone.locator('#btn-lief-save').click()
        assert phone.evaluate("loadLieferanten()[0].name==='Neuer Stand'")
        phone.evaluate("ahStorage.setItem('ah_lieferanten',JSON.stringify([{id:2,name:'Altbestand'}]))")
        phone.reload()
        phone.wait_for_function("!!AH_SYNC.channel&&ahShared.ready")
        phone.evaluate("showPage('lieferanten')")
        assert phone.evaluate('loadLieferanten().length===1')
        phone.once('dialog',lambda d:d.accept())
        phone.get_by_text('Übernahme prüfen',exact=True).click()
        admin.wait_for_function('loadLieferanten().length===2')
        assert phone.evaluate("JSON.parse(ahStorage.getItem('ah_lieferanten'))[0].name==='Altbestand'")
        admin.evaluate("""()=>{showPage('dashboard');db.auftraege[0].status='fakturiert';db.auftraege[1].status='erledigt';ahRenderMoney()}""")
        admin.evaluate("ahToday.openView('cash')")
        admin.locator('#ah-review summary').click()
        assert admin.locator('#ah-review button').count()==2
        assert 'Beleg fehlt' in admin.locator('#ah-review').inner_text()
        assert admin.evaluate("db.rechnungen.length===0")
        assert admin.evaluate("""()=>{const bill={id:1,auftragId:1,kundeId:1,status:'bezahlt'};
          const check=rechnungen=>ahInvoiceReview({...db,rechnungen}).map(x=>x.kind).join();
          return check([bill])==='done'&&check([bill,{...bill,id:2}])==='duplicate,done'&&check([{...bill,status:'storniert'}])==='missing,done'}""")
        phone.evaluate('ahSyncDisconnect(true)')
        assert phone.evaluate("ahShared.rev('vendors')===0&&!ahShared.ready&&!loadLieferanten().some(x=>x.name==='Neuer Stand')")
        assert not errors,errors
        print('Reservierung, Teams, Räder, Lieferanten, Kapazität, Übernahme und Kontrolle bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
