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
              data.kunden[0].mobile='079 000 00 00';data.kunden[0].email='m@example.org';
              data.fahrzeuge[0].erstzulassung='2009-02-03';
              data.fahrzeuge[1].km=192000;
              data.auftraege[1].kosten=2000;
              data.auftraege[1].mfkDatum=isoDate(10);
              data.auftraege[1].status='offerte';
              data.kunden.slice(0,1).forEach(k=>k.ort='Muttenz');
              data.auftraege.push(...[5,6].map(id=>({...data.auftraege[1],id,status:'erledigt',kosten:300})));
              for(const kind of ['kunden','fahrzeuge','auftraege']) {
                for(const row of data[kind]) {row.id=nextId(({kunden:'k',fahrzeuge:'f',auftraege:'a'})[kind]); db[kind].push(row);}
              }
              saveDb();await ahSyncFlush();
            }""",fixture['data'])
            # Für die Sprachfrage zählt der letzte Besuch der Person über alle Autos.
            p.evaluate("""()=>{
              window.savedVisits=db.auftraege;
              db.auftraege=[{...db.auftraege[0],status:'erledigt',datum:isoDate(-370)}];
              if(!ahSales.inactiveYear())throw Error('Jahresauswahl nicht gestartet');
            }""")
            p.locator('#vs-year-label').wait_for()
            assert p.locator('[name=visit]').input_value() == 'year'
            assert p.locator('.vs-row').count() == 1 and 'Letzter Besuch' in p.locator('.vs-row').inner_text()
            assert p.locator('.vs-row input:checked').count() == 0
            p.evaluate("""()=>{
              db.auftraege.push({...db.auftraege[0],id:98765,fahrzeugId:db.fahrzeuge[1].id,datum:isoDate(-5)});
              ahSales.sync();
            }""")
            assert p.locator('.vs-row').count() == 0
            p.evaluate("db.auftraege=savedVisits; delete window.savedVisits;showPage('dashboard')")
            p.locator('.nav-item[data-page=verkauf]').click()
            legacy()
            p.locator('.vs-row').first.wait_for()
            assert p.locator('.vs-row').count()==1
            assert 'Grosse Reparatur' in p.locator('.vs-row').inner_text()
            assert 'Wiederholte' in p.locator('.vs-row').inner_text()
            assert act('wa').is_disabled()
            act('filters').click()
            p.locator('#vs-options [name=old]').check()
            p.locator('#vs-options [name=high]').check()
            assert p.locator('.vs-row').count()==0, 'Kriterien dürfen sich nicht auf zwei Fahrzeuge verteilen'
            p.locator('#vs-options [name=old]').uncheck()
            p.locator('#vs-options [name=due]').check()
            assert p.locator('.vs-row').count()==1
            act('clear').click()
            act('filters').click()
            act('profile').click()
            field('wish').check()
            field('model').fill('Toyota Yaris')
            field('budget').fill('16500')
            field('gear').select_option('auto')
            field('wa').select_option('ok')
            field('mail').select_option('ok')
            field('tone').select_option('du')
            field('messageLang').select_option('it')
            p.locator('.vs-profile [type=submit]').click()
            assert 'Nachweis' in p.locator('.vs-error').inner_text()
            field('source').fill('Testfreigabe')
            snap('profil')
            p.locator('.vs-profile [type=submit]').click()
            p.locator('#page-verkauf dialog').wait_for(state='hidden')
            p.reload()
            p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
            p.locator('.nav-item[data-page=verkauf]').click()
            legacy()
            p.locator('.vs-row').first.wait_for()
            assert 'Toyota Yaris' in p.locator('.vs-row').inner_text()
            assert p.evaluate("async()=>Object.values(await ahSyncRpc('ah_sales_read')).some(r=>r.data.messageLang==='it')")
            p.evaluate("""async()=>{
              for(const [channel,dest] of [['wa','41790000000'],['mail','m@example.org']])
                await ahSyncRpc('ah_contact_manage',{p_action:'consent',p_rev:0,p_request:crypto.randomUUID(),
                  p_data:{customer:1,purpose:'marketing',channel,state:'ok',dest,
                    source:'Synthetische Marketingfreigabe für diesen Zweck',attested:true}});
            }""")
            p.locator('#vs-all').check()
            act('wa').click()
            assert act('launch').is_disabled()
            field('offer').fill('einen Yaris für CHF 15’500')
            assert 'Hallo Sandra' in p.locator('.vs-preview').inner_text()
            assert 'STOP' in p.locator('.vs-preview').inner_text()
            p.evaluate("window.open=()=>({location:{replace:s=>window.testUrl=s},close(){}})")
            act('personal').click()
            p.locator('#vs-personal textarea').fill('Hallo Sandra, wie besprochen')
            assert 'wie besprochen' in p.locator('.vs-preview').inner_text()
            act('personal').click()
            assert 'wie besprochen' not in p.locator('.vs-preview').inner_text()
            snap('nachricht')
            act('launch').click()
            assert not p.locator('#vs-contact-reviewed').is_checked()
            assert not p.evaluate('window.testUrl')
            p.locator('#vs-contact-reviewed').check()
            act('launch').click()
            act('sent').wait_for()
            assert p.evaluate("window.testUrl.startsWith('https://wa.me/41790000000?text=Hallo%20Sandra')")
            assert p.evaluate("async()=>!(await ahSyncRpc('ah_sales_read'))['a:1'].data.log")
            act('sent').click()
            p.locator('#page-verkauf dialog').wait_for(state='hidden')
            assert 'Kontakt' in p.locator('.vs-row').inner_text()
            act('import').click()
            def upload(csv):
                p.locator('#vs-file').set_input_files({'name':'auszug.csv','mimeType':'text/csv','buffer':csv.encode()})
                act('inspect').click()
            header='Kundennummer;Fahrzeugnummer;Vorname;Nachname;Ort;Marke;Modell;KM;EZ;MFK;Reparaturen24M;Reparaturkosten;OffeneReparatur;E-Mail\n'
            records=['003;1;Gian;Rossi;Pratteln;Ford;Focus;189400;03.04.2011;;3;2300;;rg@example.org',
                     '007;2;Lisa;Baumann;Birsfelden;Toyota;Auris;105221;2017;;1;530;1900;lb@example.org',
                     '008;3;Anna;Kunz;Liestal;Seat;Leon;147000;2010;;0;0;;ak@example.org',
                     '009;4;Noah;Schmid;Basel;VW;Polo;123000;2020;;1;800;;ns@example.org']
            upload(header+'\n'.join(records*2))
            assert 'doppelt' in p.locator('.vs-error').inner_text()
            upload(header+'\n'.join(records))
            act('confirm-import').click()
            p.locator('#page-verkauf dialog').wait_for(state='hidden')
            assert p.locator('.vs-row').count()==5
            assert p.evaluate('db.kunden.length')==1
            p.locator('#vs-all').check()
            assert '(1)' in act('mail').inner_text()
            p.locator('#vs-all').uncheck()
            snap('verkauf')
            p.set_viewport_size({'width':390,'height':844})
            snap('mobil')
            assert p.locator('.vs-list').evaluate('(e)=>e.scrollWidth<=e.clientWidth')
            p.locator('#vs-all').check()
            act('mail').click()
            field('template').select_option('search')
            assert 'Testgarage' in p.locator('.vs-preview').inner_text()
            field('subject').fill('Test & Grüsse für {Vorname}')
            act('launch').click()
            p.locator('#vs-contact-reviewed').check()
            act('launch').click()
            # Auch ein anderer Kanal umgeht den zentralen Marketing-Kontaktabstand nicht.
            p.wait_for_function("/Kontaktabstand|bereits/.test(document.querySelector('.vs-error').textContent)")
            assert not p.evaluate('window.testMail')
            assert act('sent').is_hidden()
            p.evaluate('window.testMail=null')
            await_unsubscribe="""async()=>{const a=(await ahSyncRpc('ah_sales_read'))['a:1'];
              a.data.mail.state='stop'; await ahSyncRpc('ah_sales_save',{p_key:'a:1',p_rev:a.rev,p_data:a.data});}"""
            p.evaluate(await_unsubscribe)
            act('launch').click()
            p.wait_for_function("document.querySelector('.vs-error').textContent.includes('Freigabe')")
            assert not p.evaluate("window.testMail")
            act('close').click()
            p.evaluate("showPage('kunden')")
            p.locator('#btn-mehr').click()
            p.locator('.mehr-item[data-page=verkauf]').click()
            legacy()
            p.locator('#vs-all').check()
            assert act('mail').is_disabled()
            act('import').click()
            upload(header+'\n'.join(f'{x};{x};Test;Person{x};Basel;Ford;Focus;185000;2012;;3;2300;;t{x}@example.org' for x in range(100,2100)))
            act('confirm-import').click()
            p.locator('#page-verkauf dialog').wait_for(state='hidden')
            assert p.locator('.vs-row').count()==35
            # Das Schweizer Tausendertrennzeichen variiert je nach Browser und Sprachdaten.
            assert '2’001' in p.locator('#vs-count').inner_text().replace("'", "’")
            act('next').click()
            p.locator('[name=query]').fill('Person2099')
            assert p.locator('.vs-row').count()==1
            assert 'Person2099' in p.locator('.vs-row').inner_text()
            p.evaluate('async()=>await doLogout()')
            assert not p.locator('#page-verkauf').text_content()
            assert not errors,errors
            print('OK · Kunden, Fahrzeuge, Profile, Freigabe, Widerruf, Entwürfe, CSV, Mobile, Logout')
        except Exception:
            print(errors,p.locator('#page-verkauf').inner_text(timeout=1200)[:380] if p.locator('#page-verkauf').is_visible() else 'Verkauf nicht sichtbar')
            snap('fehler')
            raise
        finally:
            browser.close()
finally:
    server.terminate()
    try: server.wait(timeout=8)
    except subprocess.TimeoutExpired: server.kill()
