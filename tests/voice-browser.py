"""Sprachdialog mit Testdaten und simulierter Web-Speech-Schnittstelle."""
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
            # Nur Testberechtigung; die Erkennung selbst wird unten simuliert.
            context.grant_permissions(['microphone'],origin=base)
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
        jobs=fixture['data']['auftraege']
        jobs[0].update(status='fertig',abholung='14:00')
        jobs[1].update(ankunft='13:00',abholung='15:15')
        jobs[2].update(ankunft='14:30',abholung='16:00',mechanikerName=jobs[1]['mechanikerName'])
        jobs[3].update(status='freigegeben',abholung='14:30')
        fixture['data']['kunden'][0].update(vorname='S.',nachname='Muster')
        admin,admin_context=open_page('admin',legacy=True)
        admin.get_by_role('button',name='Daten dieses Geräts übernehmen',exact=True).click()
        admin.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        mock="""()=>{
          window.records=[];window.spoken=[];window.cancels=0;
          window.SpeechRecognition=class {
            start(){records.push(this);this.onstart?.();}
            abort(){this.aborted=true;this.onend?.();}
          };
          window.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
          Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
            cancel(){cancels++;},getVoices(){return [];},speak(u){spoken.push(u);}
          }});
          window.heard=(text,final=true,target=records.at(-1))=>{
            const w=[{transcript:text}];w.isFinal=final;target.onresult({results:[w]});
          };
        }"""
        def snap(pg,name):
            pg.wait_for_timeout(375)
            assert pg.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
            pg.screenshot(path=str(artifacts/(name+'.png')))
        def status(pg):
            return pg.locator('#aa-panel').get_attribute('data-voice')
        def waitlisten(pg):
            pg.locator('#aa-panel[data-voice=listening]').wait_for()
        admin.evaluate(mock)
        admin.evaluate("""()=>{
          CURRENT_PROFILE.vorname='Daniele';
          el('sidebar-user-info').textContent='Demo · Kundendienst';showPage('dashboard');
        }""")
        admin.set_viewport_size(dict(width=1366,height=820))
        snap(admin,'voice-home')
        assert not admin.locator('svg.car').count()
        assert admin.locator('#av-desktop canvas').count()<=1
        admin.locator('#aa-bubble').click()
        assert admin.evaluate('records.length===0&&spoken.length===0')
        snap(admin,'voice-open')
        admin.locator('#av-toggle').click()
        waitlisten(admin)
        assert admin.evaluate("records[0].lang==='de-CH'")
        admin.evaluate("heard('Was steht heute',false)")
        assert admin.locator('#av-notice').inner_text()=='Was steht heute'
        assert not admin.locator('#aa-messages .aa-user').count()
        admin.evaluate("heard('Was steht heute an?')")
        assert status(admin)=='speaking'
        assert admin.evaluate("records[0].aborted&&spoken.length===1&&spoken[0].text.includes('VW Golf')&&spoken[0].text.includes('Abnahme')")
        snap(admin,'voice-reply')
        admin.evaluate("spoken[0].onend()")
        waitlisten(admin)
        admin.evaluate("heard('Und danach?')")
        assert admin.evaluate("spoken.length===2&&spoken[1].text.includes('Audi A3')")
        admin.locator('#av-orb').click()
        waitlisten(admin)
        admin.evaluate("spoken[1].onend();heard('Stopp')")
        admin.wait_for_timeout(550)
        assert admin.evaluate("records.length===3&&records.every(r=>r.aborted)&&cancels===1")
        assert status(admin)=='paused'
        admin.locator('#av-toggle').click()
        admin.evaluate("heard('Offene Rechnungen')")
        admin.keyboard.press('Escape')
        assert admin.evaluate("!AA.isOpen&&AA.recognition===null&&cancels===2")
        admin.evaluate("spoken.at(-1).onend();heard('irrelevant',true,records[0])")
        admin.wait_for_timeout(500)
        assert admin.evaluate("records.length===4&&db.auftraege.length===4")
        admin.locator('#aa-bubble').click()
        admin.locator('#av-toggle').click()
        admin.evaluate("heard('Wie viele Stunden haben wir heute frei?')")
        assert admin.evaluate("spoken.at(-1).text.includes('Tagesplan')||spoken.at(-1).text.includes('Kapazität')")
        admin.evaluate("spoken.at(-1).onend()")
        waitlisten(admin)
        admin.evaluate("heard('Öffne den Kalender')")
        assert admin.evaluate("!AA.isOpen&&AA.recognition===null&&el('at-side-calendar').classList.contains('active')")
        admin.locator('#aa-bubble').click()
        admin.locator('#av-toggle').click()
        admin.evaluate("heard('Welches Wetter ist gerade in Sydney?')")
        assert admin.evaluate("spoken.at(-1).text.includes('nicht verstanden')")
        admin.keyboard.press('Escape')
        admin.set_viewport_size(dict(width=390,height=844))
        admin.evaluate("ahDesk.reset()")
        admin.locator('.at-header [data-ah-theme]').click()
        snap(admin,'voice-mobile')
        admin.locator('#btn-assistent-bar').click()
        snap(admin,'voice-mobile-idle')
        admin.locator('#av-orb').click()
        waitlisten(admin)
        admin.evaluate("heard('Nächste Abholung',false)")
        snap(admin,'voice-mobile-live')
        admin.evaluate("heard('Nächste Abholung')")
        snap(admin,'voice-mobile-reply')
        assert admin.locator('.aa-user').last.evaluate("(x)=>getComputedStyle(x).color===getComputedStyle(document.querySelector('#av-state')).color")
        admin.locator('#av-toggle').click()
        admin.locator('#aa-input').fill('Angefangene Notiz')
        admin.locator('#av-toggle').click()
        admin.evaluate("records.at(-1).onerror({error:'not-allowed'})")
        assert status(admin)=='error'
        assert 'gesperrt' in admin.locator('#av-notice').inner_text()
        assert admin.locator('#aa-input').input_value()=='Angefangene Notiz'
        admin.locator('#av-toggle').click()
        admin.evaluate("heard('Was steht an?')")
        admin.evaluate("window.dispatchEvent(new Event('pagehide'))")
        assert status(admin)=='paused'
        admin.evaluate("ahDesk.reset()")
        assert admin.evaluate("!AA.isOpen&&!AA.recognition&&!el('aa-messages').childElementCount&&!el('aa-input').value")
        admin_context.clear_permissions()
        admin_context.grant_permissions([],origin=base)
        admin.locator('#btn-assistent-bar').click()
        blocked_count=admin.evaluate('records.length')
        admin.locator('#av-toggle').click()
        admin.locator('#aa-panel[data-voice=error]').wait_for()
        assert 'gesperrt' in admin.locator('#av-notice').inner_text()
        assert admin.evaluate('!AA.recognition&&records.length')==blocked_count
        admin.locator('#aa-input').fill('Was steht heute an?')
        admin.locator('#aa-send').click()
        assert 'VW Golf' in admin.locator('.aa-bot').last.inner_text()
        admin.evaluate('ahDesk.reset()')
        admin_context.clear_permissions()
        admin.evaluate("window.SpeechRecognition=window.webkitSpeechRecognition=undefined")
        admin.locator('#btn-assistent-bar').click()
        admin.locator('#av-toggle').click()
        assert status(admin)=='error'
        assert 'Spracherkennung fehlt' in admin.locator('#av-notice').inner_text()
        admin.set_viewport_size(dict(width=320,height=568))
        admin.emulate_media(reduced_motion='reduce')
        snap(admin,'voice-small')
        admin.locator('#aa-input').fill('Freie Stunden')
        admin.locator('#aa-send').click()
        assert 'im Tagesplan' in admin.locator('.aa-bot').last.inner_text() or 'reguläre Kapazität' in admin.locator('.aa-bot').last.inner_text()
        admin.keyboard.press('Escape')
        mech,_=open_page('pascal',width=390)
        mech.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        mech.evaluate(mock)
        mech.locator('#btn-assistent-bar').click()
        mech.locator('#av-toggle').click()
        mech.evaluate("heard('Mein nächster Auftrag')")
        assert mech.evaluate("spoken[0].text.includes('Audi A3')")
        mech.evaluate("spoken[0].onend()")
        waitlisten(mech)
        mech.evaluate("heard('Und danach?')")
        assert mech.evaluate("spoken[1].text.includes('Peugeot Boxer')")
        mech.evaluate("spoken[1].onend()")
        waitlisten(mech)
        mech.evaluate("heard('Nächste Abholung')")
        assert mech.evaluate("spoken[2].text.includes('Geschäftsleitung')")
        mech.keyboard.press('Escape')
        assert not errors,errors
        browser.close()
        print('Sprachmodus, Rückfragen, Unterbrechung, Berechtigungen, Textmodus und Sitzungsende bestanden')
finally:
    server.terminate()
    server.wait(timeout=6)
