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

        admin.set_viewport_size({'width':390,'height':850})
        admin.evaluate("""async()=>{
          const day=rlNextWorkday(isoDate(0));
          Object.assign(db.auftraege[0],{datum:day,abholDatum:day,ankunft:'08:00',mechNotizen:'Interne Notiz',ersatzwagen:true,
            material:[{beschreibung:'Wischer',preis:40,menge:1}]});
          saveDb();await ahSyncFlush();ahSheet.open(1);
        }""")
        panel=admin.locator('#ah-approval')
        def start():
            admin.locator('[data-sheet=approval]').click()
            panel.locator('#aha-reviewed').wait_for()
        def create():
            panel.locator('#aha-reviewed').check()
            panel.locator('[data-approval=create]').click()
            admin.wait_for_function("el('aha-link')||el('aha-err')?.textContent")
            assert panel.locator('#aha-link').count(),panel.inner_text()
            return panel.locator('#aha-link').input_value()
        start()
        assert 'Interne Notiz' not in panel.inner_text()
        assert 'Wischer' in panel.inner_text()
        panel.locator('[data-approval=create]').click()
        assert 'Vorschau bestätigen' in panel.inner_text()
        assert not panel.locator('#aha-link').count()
        link=create()
        assert link.startswith(base+'/freigabe.html#') and len(link.split('#')[1])==64
        assert panel.evaluate('(e)=>e.clientWidth>=e.scrollWidth')
        customer=browser.new_context(viewport={'width':390,'height':844},timezone_id='Europe/Zurich')
        def public_page(route):
            req=route.request
            if req.url.startswith(base+'/freigabe.html'):
                route.continue_()
            elif req.url.endswith('/rest/v1/rpc/ah_approval_customer'):
                body=json.dumps({'name':'ah_approval_customer','args':req.post_data_json}).encode()
                test=urllib.request.Request(base+'/__test/rpc',data=body,headers={'content-type':'application/json','x-test-user':fixture['users']['other']})
                data=json.load(urllib.request.urlopen(test))
                assert not data.get('error'),data
                route.fulfill(status=200,content_type='application/json',body=json.dumps(data['data']),headers={'access-control-allow-origin':'*'})
            else: route.abort()
        customer.route('**/*',public_page)
        guest=customer.new_page();guest.set_default_timeout(6000)
        guest.on('pageerror',lambda error:errors.append(str(error)))
        guest.goto(link)
        guest.get_by_text('Arbeiten prüfen').wait_for()
        admin.wait_for_function("el('ahd-prep').querySelector('[data-job] [data-bm=approval]')")
        visible=guest.locator('body').inner_text()
        assert 'Wischer' in visible and '197.50' in visible and '213.50' in visible,visible
        assert 'Meier' not in visible and 'Interne Notiz' not in visible and 'BL123' not in visible
        assert guest.evaluate('document.body.scrollWidth<=innerWidth')
        guest.screenshot(path=str(artifacts/'guest.png'))
        guest.get_by_text('Ablehnen',exact=True).click()
        guest.get_by_text('Zurück',exact=True).click()
        assert 'Antwort ausstehend' in panel.inner_text()
        guest.locator('.positive').click()
        guest.get_by_text('Auftrag verbindlich freigeben').click()
        guest.get_by_text('Arbeiten freigegeben').wait_for()
        admin.evaluate("ahApproval.refresh()")
        assert 'Vom Kunden freigegeben' in panel.inner_text()
        admin.wait_for_function("el('aha-inbox').textContent.includes('1 zugesagt')")
        assert 'Vom Kunden freigegeben' in admin.locator('#aha-inbox').text_content()
        panel.locator('[data-approval=close]').click()
        assert 'Vom Kunden freigegeben' in admin.locator('#ah-sheet').inner_text()
        admin.evaluate("ahSheet.close()")
        prep=admin.locator('#ahd-prep')
        prep.locator('summary').first.click()
        prep.locator('[data-bm=approval]').wait_for(state='detached')
        prep.locator('[data-job="1"] [data-bm=parts]').click()
        receipt=admin.locator('#bm-parts')
        receipt.locator('summary').click()
        receipt.locator('[name=lieferant]').fill('Testlieferant')
        receipt.locator('[data-bm=receive]').click()
        receipt.get_by_text('Wareneingang bestätigt.',exact=True).wait_for()
        receipt.locator('[data-bm=close]').click()
        prep.locator('[data-job="1"] [data-bm=car]').wait_for()
        assert not prep.locator('[data-job="1"] [data-bm=parts]').count()
        assert admin.evaluate("ahApproval.pendingView().some(r=>r.job===1&&r.state==='approved')")
        admin.evaluate('ahSheet.open(1)')
        guest.reload()
        guest.get_by_text('Arbeiten freigegeben').wait_for()
        assert guest.locator('button').count()==0
        start()
        newlink=create()
        assert newlink!=link
        guest.reload()
        guest.get_by_text('Angebot nicht verfügbar').wait_for()
        guest.goto(newlink)
        guest.get_by_text('Arbeiten prüfen').wait_for()
        panel.locator('[data-approval=revoke]').click()
        panel.get_by_text('Link widerrufen',exact=True).first.wait_for()
        guest.reload()
        guest.get_by_text('Angebot nicht verfügbar').wait_for()
        # Erst bei der dritten Offerte ist das Material frei wählbar.
        option=panel.locator('[data-optional-line]')
        assert option.count()==1 and option.get_attribute('data-optional-line')=='1'
        assert not option.is_checked()
        panel.locator('#aha-reviewed').check()
        option.check()
        assert not panel.locator('#aha-reviewed').is_checked()
        panel.locator('#aha-vat').select_option('2.6')
        panel.locator('#aha-vat').select_option('8.1')
        assert option.is_checked()
        optional_link=create()
        guest.goto(optional_link)
        cb=guest.locator('input[type=checkbox]')
        cb.wait_for()
        assert cb.count()==1 and cb.is_checked()
        cb.uncheck()
        assert '170.25' in guest.locator('.positive').inner_text()
        guest.locator('#language').select_option('fr')
        assert not cb.is_checked()
        guest.locator('.positive').click()
        assert cb.count()==0 and 'Non sélectionné' in guest.locator('#offer').inner_text()
        guest.locator('#language').select_option('it')
        guest.get_by_text('Indietro',exact=True).click()
        assert not cb.is_checked()
        guest.locator('.positive').click()
        guest.get_by_text('Autorizza definitivamente i lavori',exact=True).click()
        guest.get_by_text('Selezione autorizzata').wait_for()
        guest.reload()
        guest.get_by_text('Auswahl freigegeben').wait_for()
        assert 'Nicht beauftragt' in guest.locator('#offer').inner_text()
        assert '170.25' in guest.locator('.sum').inner_text()
        assert guest.locator('button,input').count()==0
        assert guest.evaluate('document.body.scrollWidth<=innerWidth')
        admin.evaluate('ahApproval.refresh()')
        panel.locator('details summary').first.click()
        assert 'Teilfreigabe' in panel.inner_text() and 'Abgewählt' in panel.inner_text()
        assert '170.25' in panel.inner_text() and '213.50' in panel.inner_text()
        admin.wait_for_function("ahApproval.pendingView()?.some(r=>r.job===1&&r.state==='approved'&&r.declinedLines?.[0]===1)")
        admin.evaluate("ahSyncDisconnect(true)")
        assert not panel.text_content()
        assert not errors,errors
        print('Kundenvorschau, Link, Entscheidung, Verlauf, Widerruf, Mobilansicht und Abmeldung bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
