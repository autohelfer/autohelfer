"""Lokaler CRM-Assistent, simulierte Spracherkennung und FELP!-Übergabe ohne externe API."""
import json, os, shutil, subprocess, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(os.environ.get('AH_TEST_REPO_ROOT',str(Path(__file__).resolve().parents[1])))
server = subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
try:
    base = 'http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base+'/__test/seed'))
    sdk = urllib.request.urlopen(base+'/__test/sdk.js').read()
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
        context = browser.new_context(viewport={'width':1440,'height':915},timezone_id='Europe/Zurich')
        context.grant_permissions(['microphone'],origin=base)
        context.add_init_script("sessionStorage.setItem('test-user',"+json.dumps(fixture['users']['admin'])+");")
        def route(r):
            if r.request.url.startswith(base+'/'):
                return r.continue_()
            if 'cdn.jsdelivr.net/npm/@supabase/' in r.request.url:
                return r.fulfill(status=200,content_type='text/javascript',body=sdk)
            return r.abort()
        context.route('**/*',route)
        p=context.new_page()
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.set_default_timeout(5000)
        def snap(name):
            if os.environ.get('TEST_ARTIFACT_DIR'):
                p.screenshot(path=str(Path(os.environ['TEST_ARTIFACT_DIR'])/(name+'.png')))
        def act(name): return p.locator('#page-verkauf [data-vs="'+name+'"]')
        def field(name): return p.locator('#page-verkauf dialog [name="'+name+'"]')
        try:
            p.goto(base)
            p.get_by_role('button',name='Daten dieses Geräts übernehmen').click()
            p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
            p.evaluate("""async data=>{
              for (const [kind,short] of Object.entries({kunden:'k',fahrzeuge:'f',mitarbeiter:'m'})){
                for(const item of data[kind]) {
                  item.id=short==='m'?nextMaId():nextId(short);
                  if(kind!=='mitarbeiter') db[kind].push(item);
                }
              }
              const day='2025-09-08';
              for (const [i,desc] of ['Service, Ölwechsel','Klimaservice','Inspektion','Service'].entries()){
                db.auftraege.push({id:nextId('a'),datum:day,kundeId:1,fahrzeugId:1,status:i===3?'offerte':'erledigt',beschreibung:desc,zeiterfassung:[]});
              }
              saveMechKap({'Pascal Runser':mechKapDefault()});
              saveMitarbeiter(data.mitarbeiter);
              await ahSyncFlush();
              for(const [key,profile] of Object.entries({
                'a:1':{wish:true,model:'Toyota Yaris',budget:16500,gear:'auto'},
                'filaks':{rows:[2,3,4,5].map(id=>({kid:String(id),id:String(id),nachname:'Test '+id}))},
                'f:2':{wish:true,model:'Toyota Yaris',budget:14500},
                'f:3':{wish:true,model:'Kleinwagen',budget:17500},
                'f:4':{wish:true,model:'Yaris',gear:'manual'},
                'f:5':{wish:false,model:'Toyota Yaris',budget:19999}
              })) await ahSyncRpc('ah_sales_save',{p_rev:0,p_key:key,p_data:profile});
            }""",fixture['data'])
            link='#felp=Toyota+Yaris+Hybrid&vk=15900&art=Kleinwagen'
            p.goto(base+'/'+link)
            legacy=p.locator('#vs-legacy')
            legacy.wait_for()
            if not legacy.evaluate('e=>e.open'):
                legacy.locator(':scope > summary').click()
            p.locator('.vs-felp').wait_for()
            assert p.locator('.vs-row').count()==2
            assert 'Sandra' in p.locator('.vs-row').first.inner_text()
            assert 'Typ oder Marke' in p.locator('.vs-list').inner_text()
            assert 'Test 2' not in p.locator('.vs-list').inner_text()
            assert 'Test 4' not in p.locator('.vs-list').inner_text()
            assert 'Test 5' not in p.locator('.vs-list').inner_text()
            assert '#felp' not in p.url
            snap('felp')
            act('end-offer').click()
            assert p.locator('.vs-row').count()==5
            p.locator('.vs-head [data-vs="offer"]').click()
            field('code').fill('FELP! | Toyota Yaris Hybrid | 15900 | Kleinwagen')
            p.locator('#vs-offer [type=submit]').click()
            assert p.locator('.vs-row').count()==2
            p.evaluate("""()=>{
              db.rechnungen=['ausstehend','mahnung','storniert','bezahlt'].map((status,i)=>({id:i+1,kundeId:1,status,total:500,bezahlt:i===0?200:0,datum:'2025-08-10'}));
              const z={start:'2025-09-08T08:00:00Z',stop:'2025-09-08T11:00:00Z',mechanikerName:'Pascal Runser'};
              db.auftraege[0].zeiterfassung=[z,{...z,start:'2025-09-08T09:00:00Z'}];
            }""")
            def ask(t):
                count=p.locator('#aa-messages .aa-bot').count()
                p.locator('#aa-input').fill(t)
                p.locator('#aa-send').click()
                p.wait_for_function('n=>document.querySelectorAll("#aa-messages .aa-bot").length>n',arg=count)
                return p.locator('#aa-messages .aa-bot').last.inner_text()
            p.locator('#aa-bubble').click()
            assert 'CHF 800' in ask('Offene Rechnungen')
            assert 'Büroübersicht' in ask('Hey Autohelfer, was steht im Büro an?')
            assert 'Zu verrechnen · 3' in ask('Was ist noch nicht verrechnet?')
            assert 'Digitale Kundenfreigaben · 0' in ask('Wer hat freigegeben?')
            assert '3 Rechnungen · Nettobeträge fehlen' in ask('Wie hoch war der Umsatz im August 2025?')
            assert '0 Rechnungen' in ask('Und im September 2025?')
            assert 'Service, Ölwechsel' in ask('Öffne Auftrag A-250001')
            assert 'Tageskapazität' in ask('Wann sind drei Stunden frei?')
            assert '2 Serviceaufträge' in ask('Wieviele Services haben wir im September 2025 gemacht?')
            assert 'keine abgeschlossenen' in ask('Und im August 2025?')
            assert '3 h gestempelt' in ask('Zeige mir die Produktivität von Pascal Runser im Jahr 2025')
            assert '75 %' in ask('4 Stunden')
            assert 'Service durchgeführt' in ask('Rechnungstext für Auftrag 1') or 'Service' in p.locator('.aa-bot').last.inner_text()
            assert 'Service' in ask('Rechnungstext für Auftrag A-250001')
            assert 'Service durchgeführt' in ask('WhatsApp: Service gemacht')
            assert 'Auftragskontrolle' in ask('Welche Vorschläge hast du?')
            assert 'Tageskapazität' in ask('Autohelfer, wann haben wir 5h Zeit für einen Zahnriemenwechsel?')
            snap('desk')
            future=p.evaluate("()=>{for(let i=1;i<90;i++){let iso=isoDate(i);if(new Date(iso).getDay()===4&&!getSchweizFeiertage(+iso.slice(0,4))[iso]) return iso;}}")
            date='.'.join(future.split('-')[::-1])
            command='Termin für Sandra Meier mit Mercedes S, Radwechsel am '+date+' um 9:30'
            p.locator('#aa-input').fill(command)
            p.locator('#aa-send').click()
            p.locator('#avd-dialog[open]').wait_for()
            p.locator('#avd-review').click()
            assert 'Kein eindeutiger Fahrzeugbezug' in p.locator('#avd-status').inner_text()
            p.evaluate('ahVoiceDraft.close()')
            m=['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'][int(future[5:7])-1]
            assert '09:30' in ask('Termin für Sandra Meier mit VW Golf Radwechsel am '+date[:3]+' '+m+' '+future[:4]+' um 9 Uhr 30')
            assert 'Terminvorschlag' in ask('neuer Termin für Sandra Meier mit VW Golf: Radwechsel und Wintercheck am '+date+' um 9:30')
            before=p.evaluate('db.auftraege.length')
            p.get_by_text('Termin vorbereiten',exact=True).last.click()
            assert p.evaluate('[_st.ankunft,_st.datum,_st.beschreibung,_st.kundeId,_st.fahrzeugId]')==['09:30',future,'Radwechsel und Wintercheck',1,1]
            assert p.evaluate('db.auftraege.length')==before
            p.evaluate('stClose()')
            p.set_viewport_size({'width':390,'height':844})
            p.locator('#btn-assistent-bar').click()
            p.evaluate("""()=>{window.SpeechRecognition=class{start(){const r=[{transcript:'Autohelfer, zeig mir alle offenen Rechnungen'}];r.isFinal=true;this.onresult({results:[r]});}abort(){}};}""")
            p.locator('#aa-mic').click()
            p.locator('#avd-dialog[open]').wait_for()
            assert p.locator('#avd-text').input_value()=='Autohelfer, zeig mir alle offenen Rechnungen'
            p.locator('#avd-review').click()
            snap('desk-mobile')
            p.locator('#avd-apply').click()
            assert p.evaluate('_reFilter')=='ah-offen'
            assert p.locator('#rechnungen-tbody tr.r-row').count()==2
            p.evaluate("showPage('dashboard')")
            p.locator('#btn-assistent-bar').click()
            assert 'Notiz ergänzen' in ask('Notiz zu Auftrag 1, Kunde ruft zurück')
            assert not p.evaluate("db.auftraege[0].notizen")
            p.locator('.aa-bot').last.get_by_text('Notiz speichern').click()
            p.wait_for_function("document.querySelector('#aa-messages').innerText.includes('A-250001 gespeichert')")
            assert p.evaluate("async()=> (await ahSyncRpc('ah_workshop_snapshot')).data.auftraege[0].notizen")=='Kunde ruft zurück'
            p.locator('.aa-bot').last.get_by_text('Auftrag öffnen').click()
            assert 'Kunde ruft zurück' in p.locator('#ah-sheet').inner_text()
            p.keyboard.press('Escape')
            p.evaluate("CURRENT_PROFILE.rolle='mechaniker'")
            p.locator('#btn-assistent-bar').click()
            assert 'Geschäftsleitung' in ask('Offene Rechnungen')
            assert 'Geschäftsleitung' in ask('Deckungsbeitrag im September')
            assert 'Geschäftsleitung' in ask('Wer hat freigegeben?')
            p.evaluate("ahSyncDisconnect(true)")
            assert not p.locator('#aa-messages').text_content()
            assert not errors,errors
            print('OK · FELP!, Filter, Rechnungen, Services, Produktivität, Kontrolle, Kapazität, Termin, Spracheingabe und Rolle')
        except Exception:
            print(errors,p.locator('#aa-messages').text_content()[-600:])
            snap('desk-error')
            raise
        finally: browser.close()
finally:
    server.terminate()
    try: server.wait(timeout=8)
    except subprocess.TimeoutExpired: server.kill()
