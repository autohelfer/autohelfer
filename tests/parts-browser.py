"""Teileimport und Auftragsformular mit synthetischen Daten und isolierten Browsern."""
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

        admin.set_viewport_size({'width':390,'height':844})
        admin.evaluate("ahSheet.open(1)")
        admin.locator('#ah-sheet .ahs-extra > summary').click()
        panel=admin.locator('#ah-parts')
        def load():
            admin.locator('[data-sheet=parts]').click()
            panel.locator('#ahp-name').fill('Testlieferant')
            csv='Artikelnummer;Bezeichnung;Menge;VK netto;EK\n001258;"Öl; Filter";2;27,50;12\n001258;Doppelt;2;28;12\n841;Ohne Preis;2;;0\nAB3;Wischer;2;14;9'
            panel.locator('#ahp-file').set_input_files({'name':'teile.csv','mimeType':'text/csv','buffer':csv.encode('utf-8-sig')})
            panel.locator('.ahp-rows').wait_for()
        load()
        assert '2 verwendbar · 1 doppelt · 1 unvollständig' in panel.inner_text(),panel.inner_text()
        assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        price=panel.locator('[data-part=preis]')
        price.select_option('4')
        assert 'Einkaufs-' in panel.inner_text()
        assert not panel.locator('#ahp-add').count()
        price.select_option('3')
        panel.locator('.ahp-rows input').first.check()
        assert '55.00' in panel.locator('#ahp-total').inner_text()
        panel.locator('#ahp-add').click()
        assert not admin.evaluate('db.auftraege[0].material.length')
        panel.locator('#ahp-ok').check()
        panel.locator('#ahp-add').click()
        panel.wait_for(state='hidden')
        mechanic.wait_for_function("db.auftraege[0].material.length===1")
        line=mechanic.evaluate("db.auftraege[0].material[0]")
        assert line['preis']==27.5 and line['artNr']=='001258' and line['lieferant']=='Testlieferant' and line['beschreibung']=='Öl; Filter'
        assert 'EK' not in line
        load()
        assert '1 verwendbar · 2 doppelt' in panel.inner_text()
        with admin.expect_download() as event: panel.locator('#ahp-download').click()
        doc=event.value.path().read_text(encoding='utf-8-sig')
        assert '001258' in doc and 'Testlieferant' in doc
        assert 'Meier' not in doc and '27.50' not in doc and 'BL123' not in doc
        panel.locator('#ahp-close').click()
        admin.locator('[data-sheet=edit]').click()
        admin.wait_for_function("_amat.some(p=>p.artNr==='001258') && val('a-fahrzeug')==='1'")
        admin.evaluate("mfsBstToggleModal(_amat.find(p=>p.artNr==='001258')._id);saveAuftrag()")
        mechanic.wait_for_function("bmPart(db.auftraege[0],'material',0)?.bestellStatus==='bestellt'")
        assert mechanic.evaluate("db.auftraege[0].material[0]") == line  # Grundlage der Kundenfreigabe bleibt gleich
        assert mechanic.evaluate("""()=>{
          const html=document.createElement('div');
          html.innerHTML=mechRenderAmatHTML(db.auftraege[0],1);
          return html.querySelector('select').value==='bestellt';
        }""")
        assert mechanic.evaluate("db.auftraege[0].material[0].artNr==='001258' && db.auftraege[0].material[0].lieferant==='Testlieferant'")
        admin.evaluate("openModal('auftrag');aKundeComboboxSet(1);onAKundeSelected(1);setVal('a-notizen','Test Neubuchung');saveAuftrag()")
        admin.wait_for_function("!AH_SYNC.outbox.length && db.auftraege.length===5 && db.auftraege.some(a=>a.notizen==='Test Neubuchung' && a.kundeId===1)")
        mechanic.wait_for_function("db.auftraege.length===5")
        assert mechanic.evaluate("db.auftraege.every(a=>a.notizen!=='Test Neubuchung')")
        admin.evaluate("openModal('auftrag',1);renderFzInfo(1);closeModal('auftrag');openModal('auftrag');renderFzInfo(null)")
        # Alte Formularaktionen dürfen die neue Auswahl auch nach dem früheren 200-ms-Timer nicht überschreiben.
        admin.wait_for_timeout(320)
        assert admin.evaluate("!val('a-kunde') && !val('a-fahrzeug') && el('a-fz-info').style.display==='none' && el('a-ki-wrap').style.display==='none'")
        assert not errors,errors
        print('Teile, EK-Schutz, Preis, Dubletten, Bestellliste und Status nach Bearbeiten bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
