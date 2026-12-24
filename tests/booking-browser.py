"""Digitale Terminangebote mit synthetischen Daten und isolierten Browsern."""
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
        assert admin.evaluate("['eingetroffenAm','fahrzeugannahme','abgeholtAm'].every(k=>!ahBooking.sheet({...db.auftraege[0],[k]:k==='fahrzeugannahme'?{}:'heute'}))")

        # Eine Korrektur des Namens darf keine neue freie Schicht erzeugen.
        assert admin.evaluate("""()=>{
          const worker=loadMitarbeiter()[0],a=db.auftraege[0],base=ahBooking.options(a,worker,1,isoDate(1))[0];
          const same=m=>ahBooking.options(a,m,1,isoDate(1))[0].at===base.at;
          const job={...db.auftraege[1],id:999,datum:base.at.slice(0,10),ankunft:'07:30',geplantH:1,mechanikerName:' Pascal  Runser '};
          db.auftraege.push(job);
          try{
            return !same({...worker,nachname:'RUNSER'})&&!same({...worker,nachname:'Neuer',planNamen:['Pascal Runser']})
              &&same({...worker,nachname:'Anderer'});
          }finally{db.auftraege.pop();}
        }""")
        legacy_backup=admin.evaluate("localStorage.getItem('autohelfer_v4')")
        mechanic,mechanic_context=open_page('pascal',width=390)
        mechanic.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert mechanic.locator('.mech-card').count()==2
        assert admin.evaluate('db.auftraege.length')==mechanic.evaluate('db.auftraege.length')==4
        results.append('Erstimport und neuer Browser laden denselben Bestand; alter lokaler Bestand bleibt erhalten')

        admin.set_viewport_size({'width':390,'height':844})
        admin.evaluate("""async()=>{
          Object.assign(db.kunden[0],{mobile:'079 000 00 00'});
          saveDb();await ahSyncFlush();ahSheet.open(1);
        }""")
        admin.locator('[data-sheet=book]').click()
        panel=admin.locator('#ah-book')
        panel.locator('#ahb-list input').first.wait_for()
        assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        assert admin.evaluate("ahBooking.options({...db.auftraege[0]},loadMitarbeiter()[0],5,isoDate(1)).every(v=>v.at.endsWith('07:30'))")
        # Zwei verschiedene Fahrzeuge und Mechaniker. Der erste Vorschlag beginnt
        # um 07.30 Uhr, die andere Arbeit erst um 08.00 Uhr desselben Werktags.
        warning=panel.locator('#ahb-list .ahb-machine')
        for work,other in [('Radwechsel','Reifenwechsel'),('Reifenwechsel','Radwechsel'),('Reifenwechsel','Reifenwechsel')]:
            panel.locator('#ahb-close').click()
            admin.evaluate("""async ([work,other])=>{
              const a=db.auftraege.find(x=>x.id===1),b=db.auftraege.find(x=>x.id===3);
              const day=ahBooking.options(a,loadMitarbeiter()[0],1,isoDate(1))[0].at.slice(0,10);
              Object.assign(a,{beschreibung:work,positionen:[],geplantH:1});
              Object.assign(b,{beschreibung:other,datum:day,abholDatum:day,ankunft:'08:00',abholung:'09:00',geplantH:1});
              saveDb();await ahSyncFlush();
            }""",[work,other])
            admin.locator('[data-sheet=book]').click()
            panel.locator('#ahb-list input').first.wait_for()
            assert '07:30' in panel.locator('#ahb-list').inner_text()
            if 'Radwechsel' in (work,other):
                assert warning.count()==0,(work,other)
        assert warning.count()==1 and warning.is_visible()
        assert 'Achtung, um diese Zeit ist die Reifenmontiermaschine besetzt.' in warning.inner_text()
        assert '08:00–09:00 Uhr' in warning.inner_text()
        assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        # Direkt aneinandergrenzende Termine überschneiden sich nicht.
        panel.locator('#ahb-h').fill('0.5')
        assert warning.count()==0
        panel.locator('#ahb-h').fill('1')
        assert warning.count()==1
        assert panel.locator('#ahb-list input').first.is_disabled()
        assert panel.locator('#ahb-list input:enabled').count()==6
        assert '09:00' in panel.locator('#ahb-list label:has(input:enabled)').first.inner_text()
        # Erst zwei konfliktfreie Angebote versenden. Die halbe Stunde endet vor der anderen Montage.
        panel.locator('#ahb-h').fill('0.5')
        assert panel.locator('#ahb-list input').first.is_enabled()
        for i in [0,1]: panel.locator('#ahb-list input').nth(i).check()
        panel.locator('#ahb-start').click()
        assert not panel.locator('#ahb-link').count()
        panel.locator('#ahb-ok').check()
        with admin.expect_request(lambda req: req.url==base+'/__test/rpc' and
                                  req.post_data_json['name']=='ah_book_manage' and req.post_data_json['args']['p_action']=='create') as create:
            panel.locator('#ahb-start').click()
        slots=create.value.post_data_json['args']['p_data']['slots']
        assert len(slots)==2 and all(set(slot)=={'at','capacity'} for slot in slots)
        assert slots[0]['at'].endswith('07:30') and slots[1]['at'].endswith('13:00')
        admin.wait_for_function("el('ahb-link')||el('ah-book').querySelector('[role=status]').textContent.includes('nicht bestätigt')")
        assert panel.locator('#ahb-link').count(),panel.inner_text()
        link=panel.locator('#ahb-link').input_value()
        assert link.startswith(base+'/termin.html#')
        panel.locator('#ahb-message').click()
        assert 'termin.html?lang=de#' in admin.locator('#ahx-text').input_value()
        assert 'Reifenmontiermaschine' not in admin.locator('#ahx-text').input_value()
        admin.locator('#ahx-lang').select_option('fr')
        assert 'termin.html?lang=fr#'+link.split('#')[-1] in admin.locator('#ahx-text').input_value()
        assert 'date de dépôt' in admin.locator('#ahx-text').input_value()
        admin.locator('#ahx-close').click()
        admin.locator('#ahb-close').click()
        customer=browser.new_context(viewport={'width':390,'height':844},timezone_id='Europe/Zurich')
        def public_page(route):
            req=route.request
            if req.url.startswith(base+'/termin.html'):
                route.continue_()
            elif req.url.endswith('/rest/v1/rpc/ah_book_customer'):
                body=json.dumps({'name':'ah_book_customer','args':req.post_data_json}).encode()
                test=urllib.request.Request(base+'/__test/rpc',data=body,headers={'content-type':'application/json','x-test-user':fixture['users']['other']})
                data=json.load(urllib.request.urlopen(test))
                assert not data.get('error'),data
                route.fulfill(status=200,content_type='application/json',body=json.dumps(data['data']),headers={'access-control-allow-origin':'*'})
            else: route.abort()
        customer.route('**/*',public_page)
        guest=customer.new_page();guest.set_default_timeout(6000)
        guest.on('pageerror',lambda error:errors.append(str(error)))
        guest.goto(link)
        guest.get_by_text('Termin auswählen',exact=True).wait_for()
        assert 'Meier' not in guest.locator('body').inner_text()
        assert 'Reifenmontiermaschine' not in guest.locator('body').inner_text()
        assert guest.locator('#actions button').count()==2
        guest.locator('#actions button').first.click()
        guest.get_by_text('Zurück').click()
        guest.locator('#actions button').last.click()
        assert not admin.evaluate("db.auftraege[0].kundenBuchungAm")
        guest.get_by_text('Verbindlich buchen').click()
        guest.get_by_text('Termin bestätigt').wait_for()
        guest.screenshot(path=str(artifacts/'booking.png'))
        guest.reload()
        guest.get_by_text('Termin bestätigt').wait_for()
        admin.wait_for_function("!!db.auftraege[0].kundenBuchungAm")
        mechanic.wait_for_function("!!db.auftraege[0].kundenBuchungAm")
        assert admin.evaluate("db.auftraege[0].ankunft")==mechanic.evaluate("db.auftraege[0].ankunft")=='13:00'
        assert admin.evaluate("db.auftraege[0].abholung")=='' and admin.evaluate("db.auftraege[0].status")== 'geplant'
        assert 'Digital gebucht' in admin.locator('#ah-sheet').inner_text()
        assert not errors,errors
        print('Terminvorschläge, interne Maschinenwarnung, Entwurf, Auswahl, Bestätigung, Abgleich und erneuter Aufruf bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
