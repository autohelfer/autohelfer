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
                fixture['data']['auftraege'][0].update(kmAusgang='85000',maengel=[dict(text='Wischer <prüfen>')],positionen=[dict(beschreibung='Diagnose',typ='arbeit',preis=175,menge=1,rabatt=10)])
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

        try:
            second,_=open_page('admin',width=390)
            second.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
            admin.evaluate("ahToday.openView('approvals')")
            admin.evaluate('ahSheet.open(1)')
            admin.locator('#ah-sheet [data-sheet="arrival"][aria-pressed="false"]').click()
            admin.locator('#ah-sheet [data-sheet="arrival"][aria-pressed="true"]').wait_for()
            admin.locator('#ah-sheet footer [data-sheet="close"]').click()
            admin.evaluate('async()=>await ahSyncFlush()')
            mechanic.wait_for_function('mechStartklar(db.auftraege[0])')
            mechanic.evaluate("mfsOpen(1)")
            mechanic.locator('.mfs-btn-start').click()
            mechanic.wait_for_function('mechHatLaufendeSession(db.auftraege[0])')
            mechanic.locator('.mfs-complete-btn').click()
            mechanic.locator('#mf-split-dialog [data-save]').click()
            admin.locator(".btn-dash-freigeben").wait_for()
            admin.reload()
            admin.wait_for_function("!!AH_SYNC.channel")
            admin.evaluate("ahToday.openView('approvals')")
            admin.locator('.btn-dash-freigeben[data-aufid="1"]').click()
            second.wait_for_function("db.auftraege[0].status==='freigegeben'")
            assert mechanic.evaluate('db.rechnungen.length')==0
            for p in [admin,second]:
                p.evaluate('openRechnungFromAuftrag(1)')
                p.wait_for_function("document.querySelector('#prab-1')?.value==='10'")
                assert p.locator('#t-subtotal').inner_text()=='CHF 157.50'
            admin.locator('#btn-save-rechnung').click()
            assert admin.evaluate("db.rechnungen.length===0 && db.auftraege[0].status==='freigegeben'")
            assert admin.evaluate("(async()=> (await ahSyncRpc('ah_invoice_state')).last===0)()")
            for p in [admin,second]:
                p.evaluate("""Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'})""")
            admin.locator('#btn-save-rechnung').click()
            admin.wait_for_function("db.rechnungen.length===1 && !ahBills.busy")
            second.wait_for_function("db.rechnungen.length===1 && db.auftraege[0].status==='fakturiert'")
            second.locator('#btn-save-rechnung').click()
            assert second.evaluate('db.rechnungen[0].subtotal')==157.5
            assert second.evaluate('db.rechnungen.length')==1
            second.evaluate("closeModal('rechnung');db.fahrzeuge[0].km=92000;db.kunden[0].nachname='Neu';db.auftraege[0].maengel=[];generatePdfRechnung(1)")
            doc=second.evaluate("sessionStorage.getItem('ah_print_doc')")
            assert 'Wischer &lt;prüfen&gt;' in doc and 'Wischer <prüfen>' not in doc
            assert 'Meier' in doc and '85’000 km' in doc.replace("'",'’') and 'data:image/png' in doc
            second.evaluate("closePrintOverlay();showPage('rechnungen');openTeilzahlungModal(1)")
            second.locator('#tz-betrag').fill('50')
            second.locator('#tz-save').click()
            admin.wait_for_function('db.rechnungen[0].bezahlt===50')
            admin.reload()
            admin.wait_for_function("!!AH_SYNC.channel && db.rechnungen[0]?.bezahlt===50")
            assert admin.evaluate('db.rechnungen[0].snapshot.fahrzeug.km')=='85000'
            admin.evaluate("showPage('rechnungen');openTeilzahlungModal(1)")
            admin.locator('#tz-art').select_option(label='Karte')
            admin.locator('#tz-betrag').fill('15')
            admin.locator('#tz-save').click()
            second.wait_for_function('db.rechnungen[0].bezahlt===65')
            payments=second.evaluate("debGetBewegungen(1).filter(x=>x.type==='payment').map(x=>[x.desc,x.amount])")
            assert sorted(payments)==[['Bar',50],['Karte',15]],payments
            assert mechanic.evaluate('db.rechnungen.length')==0
            # Erst nach ausdrücklicher Bestätigung wird ein lokaler Altbeleg übertragen.
            admin.evaluate("""async()=>{
              db.rechnungen.push({id:42,auftragId:3,kundeId:1,status:'ausstehend',total:200,datum:'2026-11-20',positionen:[]});
              await ahSyncCacheApp();
            }""")
            admin.reload()
            admin.wait_for_function('!!AH_SYNC.channel')
            admin.evaluate("showPage('rechnungen')")
            assert second.evaluate("db.rechnungen.length") == 1
            admin.locator('#ah-bill-note button').first.click()
            admin.locator('#confirm-ok').click()
            second.evaluate('ahSyncRefresh()')
            second.wait_for_function('db.rechnungen.some(r=>r.id===42&&r._rev)',timeout=15000)
            assert admin.evaluate('db.rechnungen.length') == 2
            admin.evaluate("saveFirma({...FIRMA,name:'Nur Garage A'});saveFzDetail(1,{bemerkungen:'Nur Garage A'})")
            admin.evaluate("sessionStorage.setItem('test-user',"+json.dumps(fixture['users']['other'])+")")
            admin_context.clear_cookies()
            admin.goto(base+'/?garage=2')
            # Sessionwechsel auf demselben Gerät, ohne lokale Daten zu löschen.
            admin.get_by_role("button",name="Mit leerem gemeinsamen Bestand starten",exact=True).click()
            admin.wait_for_function("!!AH_SYNC.channel")
            assert admin.evaluate("db.rechnungen.length===0 && !db.auftraege.length && FIRMA.name!=='Nur Garage A' && !loadFzDetail(1).bemerkungen")
            assert not errors,errors
            print('Abnahme, Rabatt, QR-Vorprüfung, Doppelversuch, Druck, Teilzahlung, Mobilansicht und Neuladen bestanden')
        except Exception:
            print('Fehler',errors)
            for who in [admin,second,mechanic]:
                print(who.evaluate("""()=>({phase:AH_SYNC.phase,error:AH_SYNC.error,revision:ahBills.revision,counts:db.rechnungen.length,
                  status:db.auftraege[0]?.status,notice:el('ah-bill-note').textContent,toast:document.querySelector('.toast')?.textContent})"""))
            raise
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
