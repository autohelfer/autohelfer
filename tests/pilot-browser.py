"""Pilotregistrierung mit synthetischen Daten und isolierten Browsern."""
import json,subprocess,urllib.request,os,shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
artifacts=Path(os.environ.get('TEST_ARTIFACT_DIR',str(root/'test-results')))
artifacts.mkdir(parents=True,exist_ok=True)
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,env={**os.environ,"AH_TEST_PILOT":"1"},stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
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
            init="if(!sessionStorage.getItem('skip-test-init')&&!sessionStorage.getItem('test-user'))sessionStorage.setItem('test-user',"+json.dumps(fixture['users'][user])+");"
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
        p,_=open_page('admin',width=390)
        p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        p.evaluate("showPage('einstellungen')")
        p.locator('#ah-pilots').click()
        d=p.locator('#ah-pilot')
        assert d.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        def invite():
            d.locator('[name=label]').fill('Garage Test AG')
            d.locator('[name=email]').fill('garage@example.test')
            d.locator('button[type=submit]').click()
            code=d.locator('textarea').input_value().splitlines()[-1]
            assert len(code)==64
            return code
        invite()
        d.locator('[data-revoke]').first.click()
        d.locator('[data-revoke]').first.click()
        d.get_by_text('Widerrufen',exact=True).wait_for()
        code=invite()
        assert d.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        p.evaluate("doLogout()")
        d.wait_for(state='hidden')
        assert code not in p.content()
        p.evaluate("sessionStorage.setItem('skip-test-init','true');sessionStorage.removeItem('test-user')")
        p.reload()
        p.locator('#ah-pilot-login').click()
        d.locator('[name=email]').fill('garage@example.test')
        d.locator('[name=password]').fill('NurImLokalenTest13')
        d.locator('input[type=checkbox]').check()
        d.locator('button[type=submit]').click()
        p.wait_for_function("window.testSignup==='garage@example.test'")
        assert d.locator('form').is_hidden()
        p.evaluate("sessionStorage.setItem('test-user',"+json.dumps(fixture['users']['pilot'])+")")
        p.reload()
        d.locator('[name=code]').fill('0'*64)
        d.locator('[name=name]').fill('Garage Test AG')
        d.locator('[name=first]').fill('Anna')
        d.locator('[name=last]').fill('Test')
        d.locator('[type=submit]').click()
        d.get_by_text('Einrichtung nicht bestätigt.',exact=False).wait_for()
        d.locator('[name=code]').fill(code)
        d.locator('[type=submit]').click()
        p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert p.evaluate("db.kunden.length===0 && db.auftraege.length===0 && db.rechnungen.length===0 && !ahStorage.legacy")
        p.evaluate("showPage('einstellungen')")
        assert p.locator('#ah-pilots').count()==0
        assert p.evaluate("FIRMA.name==='Testgarage' && GARAGE.name===FIRMA.name && !FIRMA.qr_iban && !GARAGE.iban")
        p.locator('#ah-fleet-go').click()
        fleet=p.locator('#ah-fleet')
        with p.expect_download() as event:fleet.locator('#ahfl-sample').click()
        assert 'Kundennummer' in event.value.path().read_text(encoding='utf-8-sig')
        def load(rows):
            csv='Kundennummer;Fahrzeugnummer;Nachname;Marke;Kennzeichen;VIN;Kilometer;Ort;Firma;EMail\n'+rows
            fleet.locator('#ahfl-file').set_input_files({'name':'kunden.csv','mimeType':'text/csv','buffer':csv.encode('cp1252')})
            fleet.locator('select[name=marke]').wait_for()
            fleet.locator('[type=submit]').click()
        row='001;11;Müller;Renault;BL123;AAA00000000001234;85000;Rüttenen;;m@example.test\n'
        load(row+row.replace(';11;',';12;'))
        assert 'doppelte Fahrgestellnummer' in fleet.inner_text(),fleet.inner_text()
        assert not p.evaluate('db.kunden.length')
        load(row+row.replace('01234','02345').replace('BL123','BL1001').replace(';11;',';12;')+'002;03;;VW;BS123;;;Basel;Test AG;info@example.test')
        assert '2 Kunden · 3 Fahrzeuge' in fleet.inner_text(),fleet.inner_text()
        assert fleet.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        check=fleet.locator('#ahfl-check')
        assert check.locator('button').is_disabled()
        check.locator('input').check()
        check.locator('button').click()
        fleet.wait_for(state='hidden')
        assert p.evaluate('db.kunden.length===2 && db.fahrzeuge.length===3 && db.kunden[0].nachname==="Müller" && db.kunden[0].importNr==="001"')
        assert p.evaluate("db.fahrzeuge[1].kundeId===db.kunden[0].id && db.fahrzeuge[2].kundeId===db.kunden[1].id")
        p.evaluate("showPage('fahrzeuge');showPage('einstellungen')")
        assert not p.locator('#ah-fleet-go').count()
        assert p.evaluate("(async()=> (await ahSyncRpc('ah_workshop_snapshot')).data.fahrzeuge.length===3)()")
        assert not errors,errors
        print('Pilot · Einladung, Widerruf, simulierte Anmeldung, leere Garage im selben Browser und Kundenimport bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
