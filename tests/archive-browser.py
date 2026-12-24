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

        import zipfile,io,fitz
        admin.set_viewport_size({'width':390,'height':844})
        admin.evaluate("""async()=>{
          Object.assign(db.auftraege[0],{status:'freigegeben'});
          Object.assign(db.auftraege[1],{status:'offerte',positionen:Array.from({length:86},(_,i)=>({beschreibung:'Ölwechsel '+(i+1),menge:1,preis:175}))});
          Object.assign(db.kunden[0],{strasse:'Musterweg 2',ort:'Muttenz',plz:'4132'});
          saveDb();await ahSyncFlush();
          ahStorage.setItem('ah_ocr_key','VERTRAULICH_TEST');
          localStorage.setItem('ah_garage:fremd:ah_fzp_12','VERTRAULICH_TEST');
          ahStorage.setItem('ah_lieferanten',JSON.stringify([{name:'Müller'}]));
          Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'});
          openRechnungFromAuftrag(1);
        }""")
        admin.wait_for_function("val('r-auftrag')==='1'")
        admin.locator('#btn-save-rechnung').click()
        admin.wait_for_function("db.rechnungen.length===1 && !ahBills.busy")
        admin.evaluate("""async()=>{
          db.kunden[0].nachname='Nachträglich';
          saveDb();await ahSyncFlush();
          await ahSyncRpc('ah_cost_sheet',{p_job:1,p_values:{rate:60,material:5,external:0,hours:1}});
          showPage('einstellungen');
        }""")
        mechanic.evaluate("showPage('einstellungen')")
        assert not mechanic.locator('#ah-export').count()
        admin.locator('#ah-export-go').click()
        admin.wait_for_function("el('ah-export-go').disabled===false")
        assert admin.locator('#ah-export-download').is_visible(),admin.locator('#ah-export-status').text_content()
        with admin.expect_download() as event: admin.locator('#ah-export-download').click()
        with zipfile.ZipFile(event.value.path()) as archive:
            assert archive.testzip() is None
            contents=archive.namelist()
            assert len(contents)==len(set(contents))
            manifest=json.loads(archive.read('Verzeichnis.json'))
            assert set(manifest['files'])==set(contents)-{'Verzeichnis.json'}
            assert not manifest['notizen']
            raw=archive.read('Daten/Autohelfer.json')
            assert b'VERTRAULICH_TEST' not in raw
            data=json.loads(raw)
            assert data['device']['settings']['ah_lieferanten'][0]['name']=='Müller'
            assert data['costs'][0]['rate']==60
            assert len(data['workshop']['data']['auftraege'])==4
            assert 'Nachträglich' in archive.read('Tabellen/Kunden.csv').decode('utf-8-sig')
            assert 'data:image/png' in archive.read(next(n for n in contents if n.endswith('.html'))).decode()
            docs=[n for n in contents if n.endswith('.pdf')]
            assert len(docs)==5
            for n in docs:
                pdf=fitz.open(stream=archive.read(n),filetype='pdf')
                assert not pdf.is_repaired
                text=''.join(p.get_text() for p in pdf)
                assert 'Archivkopie' in text
                if n.startswith('Rechnungen/'):
                    assert 'Meier' in text and 'Nachträglich' not in text
                    assert '170.25' in text and '157.50' in text
                    pdf[0].get_pixmap().save(str(artifacts/'invoice-archive.png'))
                if n.startswith('Auftraege/O-'):
                    assert len(pdf)>=3 and 'Ölwechsel 86' in text
                for page in pdf:
                    assert all(0<=b[0] and b[2]<595.5 and 0<=b[1] and b[3]<842 for b in page.get_text('blocks'))
        # 35 · Ein alter Gerätestand darf bei fehlgeschlagenem Abgleich nicht ins ZIP.
        other,_=open_page('admin')
        other.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready")
        def outage(route):
            body=route.request.post_data_json
            if body.get('name')=='ah_shared' or body.get('args',{}).get('p_rpc')=='ah_shared':
                route.fulfill(json={'data':None,'error':{'message':'Test: Kein Abgleich'}})
            else:
                route.continue_()
        admin.route('**/__test/rpc',outage)
        assert other.evaluate("""saveErsatzwagen({fahrzeuge:[{id:1,kennzeichen:'BL35',bezeichnung:'Test'}],ausgaben:[],_c:0})""")
        admin.evaluate("ahArchive.start()")
        assert admin.locator('#ah-export-download').is_hidden()
        assert not admin.locator('#ah-export-download').get_attribute('href')
        assert 'Abgleich' in admin.locator('#ah-export-status').text_content()
        admin.unroute('**/__test/rpc',outage)
        admin.evaluate("ahArchive.start()")
        with admin.expect_download() as event:
            admin.locator('#ah-export-download').click()
        with zipfile.ZipFile(event.value.path()) as archive:
            data=json.loads(archive.read('Daten/Autohelfer.json'))
            assert data['shared']['checked']
            assert data['shared']['areas']['ah_ersatzwagen']['fahrzeuge'][0]['kennzeichen']=='BL35'
        assert not errors,errors
        print('Export als echtes ZIP mit gültigen PDF-Seiten, QR-Druckansicht, Daten und Zugriffstrennung bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
