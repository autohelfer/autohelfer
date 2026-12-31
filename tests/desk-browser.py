"""Test der Alltagsfunktionen mit synthetischen Daten und isolierten Browsern."""
import json,subprocess,urllib.request,os,shutil,re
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
            context.grant_permissions(['microphone'],origin=base)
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
        phone,_=open_page('admin',width=390)
        phone.wait_for_function("!!AH_SYNC.channel && ahShared.ready")
        assert admin.evaluate("""saveErsatzwagen({fahrzeuge:[{id:1,kennzeichen:'BL 987',bezeichnung:'Testauto'}],ausgaben:[],_c:0})""")
        assert admin.evaluate("saveReifenlager([{id:1,kundeId:1,fahrzeugId:1,einlagerungsNr:'2877',regal:'H-11',status:'eingelagert'}])")
        phone.wait_for_function("ahShared.rev('cars')===1&&ahShared.rev('tires')===1")
        def ask(pg,t):
            if not pg.evaluate("AA.isOpen"):pg.locator('#aa-bubble:visible,#btn-assistent-bar:visible').first.click()
            n=pg.locator('#aa-messages .aa-bot').count()
            pg.locator('#aa-input').fill(t)
            pg.locator('#aa-send').click()
            pg.wait_for_function('n=>document.querySelectorAll("#aa-messages .aa-bot").length>n',arg=n)
            return pg.locator('#aa-messages .aa-bot').last.inner_text()
        def click(pg,name):
            pg.locator('#aa-messages .aa-bot').last.get_by_role('button',name=name).first.click()
        for pg in [admin,phone]:
            assert 'Tagesplan' in ask(pg,'Hey Autohelfer, was muss ich zuerst machen?')
            if pg==phone:
                phone.locator('#aa-panel').screenshot(path=str(artifacts/'desk-mobile.png'))
                assert phone.locator('#aa-panel').evaluate('(e)=>e.getBoundingClientRect().right<=innerWidth+1')
            assert 'H-11' in ask(pg,'Wo liegen die Räder von BL 123 450?')
            assert 'Kein eingelagertes' in ask(pg,'Wo sind die Räder von BL 123451?')
            assert 'Kontrollschild' in ask(pg,'Wo liegen die Räder von BL 1234509?')
            assert 'eindeutigen Zeitraum' in ask(pg,'Welche Ersatzwagen sind am 31.02.2028 frei?')
            assert 'eindeutigen Zeitraum' in ask(pg,'Ersatzwagen frei am Montag?')
            assert '1 von 1' in ask(pg,'Welcher Ersatzwagen ist morgen frei?')
            assert 'Testauto' in pg.locator('#aa-messages .aa-bot').last.inner_text()
        phone.evaluate("""()=>{window.SpeechRecognition=class{start(){window.stubSpeech=this;}abort(){}}}""")
        phone.locator('#aa-mic').click()
        phone.evaluate("""()=>{const words=[{transcript:'Hey Autohelfer, Tagesplan'}];words.isFinal=true;stubSpeech.onresult({results:[words]})}""")
        assert 'Tagesplan' in phone.locator('#aa-messages .aa-bot').last.inner_text()
        assert phone.evaluate("stubSpeech.lang==='de-CH'&&db.auftraege.length===4")
        assert '1 von 1' in ask(phone,'Ersatzwagen frei vom 12.04.2029 bis 14.04.2029?')
        click(phone,'Termin mit Testauto')
        phone.wait_for_function("!AA.isOpen")
        phone.locator('#st-suche').fill('BL 123450')
        phone.locator('.st-kunde-item').first.click()
        assert phone.locator('#st-save').is_visible()
        assert phone.locator('#st-ew-fz').input_value()=='1'
        assert phone.evaluate("_st.datum==='2029-04-12'&&_st.abholDatum==='2029-04-14'&&db.auftraege.length===4")
        phone.evaluate("stClose()")
        assert admin.evaluate("""()=>{const v=loadErsatzwagen();v.ausgaben.push({id:1,kundeId:1,fahrzeugId:1,von:isoDate(1),bis:isoDate(1),zurueck:false});return saveErsatzwagen(v)}""")
        assert '0 von 1' in ask(phone,'Ist morgen ein Ersatzwagen frei?')
        assert 'Entwurf' in ask(phone,'Teamübergabe')
        click(phone,'Im Teamformular prüfen')
        assert 'Werkstattübergabe' in phone.locator('#tmsg-text').input_value()
        assert phone.evaluate("loadTeamMsgs().length===0")
        phone.locator('#btn-close-team-msg').click()
        phone.evaluate("""()=>{db.auftraege[0].status='fakturiert';db.auftraege[1].status='erledigt';
          db.rechnungen=[{id:1,auftragId:3,kundeId:1,datum:isoDate(0),total:300,bezahlt:200,status:'ausstehend'}]}""")
        assert 'Beleg fehlt' in ask(phone,'Rechnungskontrolle')
        assert 'CHF 100 offen' in ask(phone,'Welche Rechnungen sind noch nicht verschickt?')
        long_text=ask(phone,'Bitte Teamübergabe')
        assert 'Entwurf' in long_text
        click(phone,'Kurzfassung')
        short=phone.locator('#aa-messages .aa-bot').last.inner_text()
        assert 'Kurzfassung' in short and 'Offene Kundenaufträge' in short
        assert re.findall(r'\d+',long_text)==re.findall(r'\d+',short)
        assert not re.search('Meier|BL 123|CHF|Runser',short)
        assert phone.evaluate('!loadTeamMsgs().length')
        ask(phone,'Teamübergabe')
        phone.evaluate("db.auftraege[2].status='erledigt'")
        click(phone,'Kurzfassung')
        assert 'Stand hat sich geändert' in phone.locator('#aa-messages .aa-bot').last.inner_text()
        assert 'Hilfe' in ask(phone,'Wie hoch ist der Mount Everest?')
        assert 'Probefahrt durchgeführt' in ask(phone,'Text verbessern: Probefahrt gemacht')
        click(phone,'Als Nachricht vorbereiten')
        assert 'Freundliche Grüsse' in phone.locator('#aa-messages .aa-bot').last.inner_text()
        for t in ['Tagesplan','Rechnungskontrolle','Teamübergabe','Ersatzwagen heute','Wo liegen die Räder von BL 123450?']:
            assert mechanic.evaluate("t=>{ahDesk.answer(t);return el('aa-messages').lastElementChild.textContent.includes('Geschäftsleitung')}",t)
        assert phone.evaluate("db.auftraege.length===4&&loadTeamMsgs().length===0")
        assert not errors,errors
        print('Tagesplan, Rechnungskontrolle, Übergabe, Fahrzeuge, Reifen und Zugriff geprüft')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
