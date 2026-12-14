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
        revoked=invite()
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
        p.locator('#ah-offer').click()
        p.locator('a.open').click()
        d.wait_for(state='visible')
        assert p.evaluate("!location.search && !window.testSignup && !CURRENT_USER")
        assert not d.locator('[name=code]').input_value()
        d.locator('header button').click()
        d.wait_for(state='hidden')
        p.locator('#ah-pilot-login').click()
        d.locator('[name=email]').fill('garage@example.test')
        d.locator('[name=password]').fill('NurImLokalenTest13')
        checks=[]
        p.on('request',lambda r:checks.append(r.post_data_json['args']) if r.url.endswith('/__test/rpc') and r.post_data_json['name']=='ah_pilot_check' else None)
        for key,address in [(revoked,'garage@example.test'),(code,'other@example.test'),('0'*64,'garage@example.test')]:
            d.locator('[name=email]').fill(address)
            d.locator('[name=code]').fill(key)
            d.locator('button[type=submit]').click()
            d.get_by_text('Bitte prüfe die eingeladene',exact=False).wait_for()
            assert not p.evaluate('window.testSignup')
        assert len(checks)==3 and all(list(x)==['p_proof'] and len(x['p_proof'])==64 for x in checks)
        assert code not in str(checks) and revoked not in str(checks)
        assert d.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        d.locator('[name=code]').fill(' '+code.upper()+' ')
        d.locator('button[type=submit]').click()
        p.wait_for_function("window.testSignup==='garage@example.test'")
        assert d.locator('form').is_hidden()
        assert d.locator('[name=code]').input_value()==d.locator('[name=password]').input_value()==''
        assert code not in p.evaluate('JSON.stringify([localStorage,sessionStorage])')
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
        template=event.value.path().read_text(encoding='utf-8-sig')
        assert template==(root/'vorlagen/Autohelfer_Erstimport.csv').read_text(encoding='utf-8-sig')
        imports=[]
        p.on('request',lambda r:imports.append(1) if r.url.endswith('/__test/rpc') and r.post_data_json['name']=='ah_fleet_import' else None)
        def preview(csv,encoding):
            fleet.locator('#ahfl-file').set_input_files({'name':'kunden.csv','mimeType':'text/csv','buffer':csv.encode(encoding)})
            fleet.locator('select[name=marke]').wait_for()
            fleet.locator('[type=submit]').click()
        def load(rows):
            preview('Kundennummer;Fahrzeugnummer;Nachname;Marke;Kennzeichen;VIN;Kilometer;Ort;Firma;EMail\n'+rows,'cp1252')
        example='007;F1;Anna;Müller;;0790000000;m@example.test;Rüttenen;Škoda;Fabia;23.11.2022;85’100;0610000000;"Obere Gasse; 2";4000;BL 123;AAA00000000001234'
        preview(template+example,'utf-8-sig')
        assert fleet.locator('select').evaluate_all('(sels)=>sels.length===17 && sels.every((s,i)=>s.value===String(i+1))')
        assert '85100 km' in fleet.locator('#ahfl-check').inner_text().replace('’','').replace("'",'')
        fleet.locator('select[name=km]').select_option('')
        assert not fleet.locator('#ahfl-check button').count()
        fleet.locator('[type=submit]').click()
        assert '12 · Kilometer' in fleet.locator('#ahfl-check').inner_text()
        preview('Kundennummer;Fahrzeugnummer;Nachname;Name;Marke\n1;1;Meier;Muster;Ford','utf-8')
        assert not fleet.locator('select[name=nachname]').input_value()
        assert not fleet.locator('#ahfl-check button').count()
        row='001;11;Müller;Renault;BL123;AAA00000000001234;85000;Rüttenen;;m@example.test\n'
        load(row.replace('85000','-3'))
        assert 'Kilometer prüfen' in fleet.inner_text()
        load(row+row.replace(';11;',';12;'))
        assert 'doppelte Fahrgestellnummer' in fleet.inner_text(),fleet.inner_text()
        assert not p.evaluate('db.kunden.length')
        load(row+row.replace('01234','02345').replace('BL123','BL1001').replace(';11;',';12;')+'002;03;;VW;BS123;;;Basel;Test AG;info@example.test')
        assert '2 Kunden · 3 Fahrzeuge' in fleet.inner_text(),fleet.inner_text()
        assert fleet.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        check=fleet.locator('#ahfl-check')
        assert check.locator('button').is_disabled()
        assert not imports
        check.locator('input').check()
        check.locator('button').click()
        fleet.wait_for(state='hidden')
        assert len(imports)==1
        assert p.evaluate('db.fahrzeuge[0].km===85000 && db.kunden[0].ort==="Rüttenen"')
        assert p.evaluate('db.kunden.length===2 && db.fahrzeuge.length===3 && db.kunden[0].nachname==="Müller" && db.kunden[0].importNr==="001"')
        assert p.evaluate("db.fahrzeuge[1].kundeId===db.kunden[0].id && db.fahrzeuge[2].kundeId===db.kunden[1].id")
        p.evaluate("showPage('fahrzeuge');showPage('einstellungen')")
        assert not p.locator('#ah-fleet-go').count()
        assert p.evaluate("(async()=> (await ahSyncRpc('ah_workshop_snapshot')).data.fahrzeuge.length===3)()")
        admin,_=open_page('admin',width=390)
        admin.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        admin.evaluate("showPage('einstellungen')")
        admin.locator('#ah-sub-go').click()
        subs=admin.locator('#ah-sub')
        plan=subs.locator('#ahs-plan')
        amount=plan.locator('[name=amount]')
        assert amount.input_value()==''
        amount.fill('0')
        plan.locator('button').click()
        assert not subs.locator('#ahs-confirm').count()
        amount.fill('399,50')
        plan.locator('button').click()
        assert 'CHF 399.50' in subs.inner_text(),subs.inner_text()
        confirm=subs.locator('#ahs-confirm')
        confirm.click()
        article=subs.locator('article')
        article.locator('[name=ref]').fill('ab-100/2')
        sums=subs.locator('.ahs-totalbox b')
        assert sums.all_text_contents()==['CHF 399.50','CHF 399.50','CHF 0.00']
        assert subs.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        article.locator('[type=submit]').click()
        confirm.click()
        article.get_by_text('AB-100/2',exact=False).wait_for()
        assert sums.all_text_contents()==['CHF 399.50','CHF 0.00','CHF 399.50']
        assert 'Offene Rechnungen · CHF 399.50' in subs.inner_text()
        article.locator('[type=submit]').click()
        confirm.click()
        article.locator('[data-action=reopen]').wait_for()
        assert sums.all_text_contents()==['CHF 399.50','CHF 0.00','CHF 0.00']
        assert 'Offene Rechnungen · CHF 0.00' in subs.inner_text()
        p.locator('#ah-sub-go').click()
        own=p.locator('#ah-sub')
        own.get_by_text('AB-100/2',exact=False).wait_for()
        assert 'bezahlt am' in own.inner_text()
        assert not own.locator('form,select,[data-action],.ahs-totalbox').count()
        assert own.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        article.locator('[data-action=reopen]').click()
        confirm.click()
        article.locator('[data-action=unassign]').click()
        confirm.click()
        article.locator('[name=ref]').wait_for()
        assert 'AB-100/2' not in subs.inner_text()
        # Ein Bestätigungslink kann im zweiten Tab eine andere Anmeldung aktivieren.
        # Erneuerung derselben Anmeldung darf keine Arbeit unterbrechen.
        p.evaluate("testAuthEvent('TOKEN_REFRESHED',{user:{id:CURRENT_USER.id}})")
        assert p.evaluate("AH_SYNC.phase==='ready' && !!CURRENT_PROFILE && !!CURRENT_GARAGE")
        p.evaluate("testAuthEvent('SIGNED_IN',{user:{id:"+json.dumps(fixture['users']['admin'])+"}})")
        assert p.locator('#login-screen').is_visible(), 'Vorherige Garage ist noch sichtbar'
        assert p.evaluate("!CURRENT_USER && !CURRENT_PROFILE && !CURRENT_GARAGE && !ahStorage.garage && !AH_SYNC.channel")
        assert 'Konto' in p.locator('#login-error').inner_text()
        own.wait_for(state='hidden')
        assert 'AB-100/2' not in p.content()
        print('Abos · Betrag, Beleg, Zahlung, Korrektur, Leserechte, Abmeldung und Mobilansicht bestanden')
        assert not errors,errors
        print('Pilot · Einladung, Widerruf, simulierte Anmeldung, leere Garage im selben Browser und Kundenimport bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
