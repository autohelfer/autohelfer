"""Isolierte Verkaufsabläufe mit lokaler Testdatenbank und abgefangenen Entwürfen."""
import json, os, shutil, subprocess, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
try:
    base = 'http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base+'/__test/seed'))
    sdk = urllib.request.urlopen(base+'/__test/sdk.js').read()
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
        context = browser.new_context(viewport={'width':1440,'height':915},timezone_id='Europe/Zurich')
        context.add_init_script("sessionStorage.setItem('test-user',"+json.dumps(fixture['users']['admin'])+");")
        def route(r):
            if r.request.url == base+'/':
                # Den Mail-Entwurf vor jeder Übergabe an ein externes Programm abfangen.
                html=urllib.request.urlopen(base+'/').read().decode()
                html=html.replace("window.location.href='mailto:'","window.testMail='mailto:'")
                return r.fulfill(status=200,content_type='text/html',body=html)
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
        def legacy():
            panel=p.locator('#vs-legacy')
            panel.wait_for()
            if not panel.evaluate('e=>e.open'):
                panel.locator(':scope > summary').click()
        try:
            p.goto(base)
            p.get_by_role('button',name='Daten dieses Geräts übernehmen').click()
            p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
            p.evaluate("""async data=>{
              const profiles=[];
              for(let i=1;i<=9;i++){
                const k={...data.kunden[0],id:nextId('k'),nachname:'Test'+i,email:'test'+i+'@example.org'};
                const f={...data.fahrzeuge[0],id:nextId('f'),kundeId:k.id,modell:'Golf '+i};
                const a={...data.auftraege[0],id:nextId('a'),datum:isoDate(-399),status:'erledigt',kundeId:k.id,fahrzeugId:f.id,mechanikerName:''};
                // Nur beim ersten Fahrzeug wurde ein Service durchgeführt. Besuch allein setzt keinen Servicetermin.
                a.beschreibung=i===1?'Service':'Radwechsel';
                if(i===4)a.status='in_arbeit';
                if(i===6){a.status='geplant';a.datum=isoDate(1);}
                if(i===9){a.datum=isoDate(-14);}
                db.kunden.push(k);db.fahrzeuge.push(f);db.auftraege.push(a);
                if(i===1)saveFzDetail(f.id,{naechsterService:isoDate(14)});
                if(i===2)saveFzDetail(f.id,{naechsteMfk:isoDate(-3)});
                const prefs={tone:'du',mail:{state:'ok',dest:k.email,source:'Test',at:new Date().toISOString()}};
                if(i===1)delete prefs.mail;
                if(i===5)prefs.mail.state='stop';
                if(i===7)prefs.log=[{ch:'mail',at:new Date().toISOString()}];
                if(i===8)prefs.recallAfter=isoDate(12);
                profiles.push({p_key:'a:'+k.id,p_rev:0,p_data:prefs});
              }
              saveDb();await ahSyncFlush();for(const args of profiles)await ahSyncRpc('ah_sales_save',args);
              for(const i of [1,2,3]){
                const f=db.fahrzeuge.find(f=>f.modell==='Golf '+i),k=db.kunden.find(k=>k.id===f.kundeId);
                await ahSyncRpc('ah_contact_manage',{p_action:'consent',p_rev:0,p_request:crypto.randomUUID(),
                  p_data:{customer:k.id,purpose:'appointment_invite',channel:'mail',state:'ok',dest:k.email,
                    source:'Synthetisch geprüfte Terminkontaktberechtigung',attested:true}});
                await ahSyncRpc('ah_contact_manage',{p_action:'due',p_rev:0,p_request:crypto.randomUUID(),
                  p_data:{customer:k.id,vehicle:f.id,topic:i===2?'mfk':'service',state:'date',due:isoDate(i===1?14:i===2?-3:0),
                    source:i<3?'legacy_reviewed':'manual',attested:true,...(i===1?{completedReviewed:true}:{})}});
              }
              await ahContact.sync(true);
            }""",fixture['data'])
            p.locator('.nav-item[data-page=verkauf]').click()
            legacy()
            p.locator('.vs-recall').click()
            assert p.locator('.vs-row').count()==3,p.locator('.vs-list').inner_text()
            reasons=p.locator('.vs-reason').all_inner_texts()
            assert reasons[0].startswith('MFK') and reasons[1].startswith('Service') and reasons[2].startswith('Service'), reasons
            p.set_viewport_size({'width':390,'height':844})
            assert p.locator('.vs-recall').evaluate("e=>e.scrollWidth<=e.clientWidth+1")
            snap('recall')
            p.locator('#vs-all').check()
            act('mail').click()
            preview=p.locator('.vs-preview')
            assert 'MFK' in preview.inner_text() and 'Hallo Sandra' in preview.inner_text()
            assert chr(92)+'n' not in preview.inner_text()
            assert 'Keine weiteren Angebote' not in preview.inner_text()
            act('skip').click()
            assert 'Golf 3' in preview.inner_text() and 'Servicedatum' in preview.inner_text()
            act('launch').click()
            p.locator('#vs-contact-reviewed').check()
            # Inzwischen wurde ein Termin gebucht. Der veraltete Entwurf darf nicht übergeben werden.
            p.evaluate("""async()=>{
              const a=db.auftraege.find(a=>a.fahrzeugId===db.fahrzeuge.find(f=>f.modell==='Golf 3').id);
              a.status='geplant';a.datum=isoDate(7);a.beschreibung='Service';saveDb();await ahSyncFlush();await ahContact.sync(true);
            }""")
            act('launch').click()
            # Erst die neue Warnung belegt, dass der Abgleich den veralteten Entwurf gesperrt hat.
            p.wait_for_function("document.querySelector('.vs-error').textContent.includes('Entwurf bleibt erhalten. Bitte neu prüfen.')")
            assert not p.evaluate("!!window.testMail")
            act('close').click()
            p.locator('#page-verkauf dialog').wait_for(state='hidden')
            assert p.locator('.vs-row').count()==2
            act('profile').first.click()
            field('recallAfter').fill(p.evaluate("isoDate(45)"))
            p.locator('.vs-profile [type=submit]').click()
            p.locator('#page-verkauf dialog').wait_for(state='hidden')
            p.wait_for_function("document.querySelectorAll('.vs-row').length===1")
            assert not errors,errors
            print('Wiederkontakt mit Einwilligung, Sperren, Terminen, Priorität, Texten und Wiedervorlage bestanden')
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
