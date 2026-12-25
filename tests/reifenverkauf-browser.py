"""Reifenverkauf mit lokaler Werkstatt, echten SQL-Funktionen und abgefangenem WhatsApp-Aufruf."""
import json, os, shutil, subprocess, urllib.request
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    data['kunden'][0]['mobile'] = '079 000 00 00'
    data['auftraege'][0].update(beschreibung='Winterräder montieren', ankunft='09:30')
    data['auftraege'][1]['beschreibung'] = 'Radwechsel'
    errors = []

    def local_only(route):
        url = route.request.url
        if url.startswith(base + '/'):
            return route.continue_()
        if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(status=200, content_type='text/javascript', body=sdk)
        return route.abort()

    def session(user, seed=False):
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='de-CH',
                                      timezone_id='Europe/Zurich', is_mobile=bool(webkit), has_touch=bool(webkit))
        context.route('**/*', local_only)
        init = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
        if seed:
            init += "if (!localStorage.getItem('autohelfer_v4')) localStorage.setItem('autohelfer_v4',JSON.stringify(" + json.dumps(data) + "));"
        context.add_init_script(init + """
          window.testLinks=[]; window.testClosed=0;
          window.open=()=>({location:{replace:s=>window.testLinks.push(s)},close(){window.testClosed++}});
        """)
        page = context.new_page()
        page.set_default_timeout(8000)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.goto(base)
        if seed:
            page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
        page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
        return page

    def capture(name):
        if os.environ.get('TEST_ARTIFACT_DIR'):
            directory = Path(os.environ['TEST_ARTIFACT_DIR'])
            directory.mkdir(parents=True, exist_ok=True)
            admin.screenshot(path=str(directory / ('reifenverkauf-' + name + '.png')), animations='disabled')

    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        admin = session('admin', seed=True)
        admin.evaluate("db.auftraege.find(a=>a.id===1).datum=isoDate(5); saveDb()")
        admin.wait_for_function("!AH_SYNC.outbox.length")
        assert admin.evaluate("""()=>{
          const r={ersatzAchse:'all',groesseSyncHinten:true,kundeId:1,status:'eingelagert',saison:'winter',umfang:'komplett',datumEin:isoDate(-10),
            pruefDatum:isoDate(0),zustand:'ok',ptVL:5,ptVR:5,ptHL:5,ptHR:5,breite:'205',quer:'55',rad:'R16',
            bemerkung:'Interner Hinweis <b>geheim</b>'};
          return saveReifenlager([
            {...r,id:1,fahrzeugId:1,einlagerungsNr:'1001',ptVL:'1,5',ersatzbedarf:true,zustand:'nok',handlungsbedarf:'Ersatzbedarf bei Kontrolle dokumentiert'},
            {...r,id:2,fahrzeugId:1,einlagerungsNr:'1002',ptVR:2.5,saison:'sommer',ersatzbedarf:true,zustand:'nok',handlungsbedarf:'Reifenschaden bei Kontrolle dokumentiert'},
            {...r,id:3,fahrzeugId:2,einlagerungsNr:'1003',ptHL:0},
            {...r,id:4,fahrzeugId:2,einlagerungsNr:'1004',saison:'sommer'},
            {...r,id:5,fahrzeugId:3,einlagerungsNr:'1005',zustand:'nok',handlungsbedarf:'Ersatz notwendig'},
            {...r,id:6,fahrzeugId:4,einlagerungsNr:'1006',ptHR:1,status:'ausgegeben'}
          ]);
        }""")
        stock = admin.evaluate('loadReifenlager()')
        orders = admin.evaluate('db.auftraege')
        dialog = admin.locator('#modal-reifen-verkauf')
        cases = dialog.locator('details.rv-case')

        def case(number):
            return dialog.locator('details.rv-case[data-id="'+str(number)+'"]')

        def expand(number):
            entry = case(number)
            if not entry.evaluate('e=>e.open'):
                entry.locator('summary').click()
            return entry

        def open_sales(reload=False):
            if reload:
                # Laufende Realtime-Abfragen vor dem Seitenwechsel noch abschliessen lassen.
                admin.wait_for_function("!AH_SYNC.fetching && !AH_SYNC.outbox.length")
                admin.reload()
                admin.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready")
            admin.evaluate("showPage('reifenlager')")
            admin.locator('#btn-rl-verkauf').click()
            cases.first.wait_for()

        def consent(state, dest='41790000000', key='a:1'):
            admin.evaluate("""async ([state,dest,key])=>{
              const entry=(await ahSyncRpc('ah_sales_read'))[key];
              const wa={state,dest,at:new Date().toISOString(),source:'Testfreigabe'};
              await ahSyncRpc('ah_sales_save',{p_key:key,p_rev:entry?.rev||0,
                p_data:{...entry?.data,wa,tone:'du',messageLang:'de',model:'Audi A4'}});
              if(key==='a:1'&&dest==='41790000000'){
                const current=await ahSyncRpc('ah_contact_manage',{p_action:'state'});
                const consent=current.consents.find(c=>c.customer===1&&c.purpose==='marketing'&&c.channel==='wa');
                await ahSyncRpc('ah_contact_manage',{p_action:'consent',p_rev:consent?.rev||0,p_request:crypto.randomUUID(),
                  p_data:{customer:1,purpose:'marketing',channel:'wa',state,dest,
                    source:'Synthetische Freigabe für Reifenverkaufsansprache',attested:true}});
              }
            }""", [state, dest, key])

        def profile():
            return admin.evaluate("async()=> (await ahSyncRpc('ah_sales_read'))['a:1']")

        target = case(1)
        wa = target.locator('[data-action=wa]')
        offer = target.locator('[data-action=offer]')
        handoff = target.locator('[data-action=handoff]')
        status = target.locator('select.rv-status')
        try:
            # Fehlende Freigabedaten verhindern Verkaufsaktionen bis zum erfolgreichen Abgleich.
            def offline(route):
                if route.request.post_data_json['name'] == 'ah_sales_read':
                    return route.fulfill(status=200, json={'error': {'message':'Offline'}, 'data':None})
                return route.continue_()

            admin.route(base + '/__test/rpc', offline)
            admin.evaluate("showPage('reifenlager')")
            admin.locator('#btn-rl-verkauf').click()
            retry = dialog.locator('[data-action=retry]')
            retry.wait_for()
            assert cases.count() == 0
            admin.unroute(base + '/__test/rpc', offline)
            retry.click()
            cases.first.wait_for()
            dialog.locator('[data-action=close]').click()
            open_sales()
            assert set(cases.evaluate_all('rows=>rows.map(r=>r.dataset.id)')) == {'1','2','3','5'}, dialog.inner_text()
            assert 'Zuordnung prüfen' in case(3).text_content()
            assert 'Ersatz notwendig' in case(5).text_content()
            filters = dialog.locator('#rv-filter')
            filters.select_option('booked')
            assert cases.count() == 1 and target.is_visible()
            filters.select_option('review')
            assert cases.count() == 1 and case(3).is_visible()
            filters.select_option('open')
            dialog.locator('#rv-search').fill('BL 123450')
            assert cases.count() == 2
            dialog.locator('#rv-search').fill('')
            expand(1)
            appointment = admin.evaluate("formatDateDE(db.auftraege.find(a=>a.id===1).datum)")
            assert appointment in target.text_content() and appointment not in case(2).text_content()
            assert wa.is_disabled()
            assert offer.is_enabled()
            # Der Abbruch darf weder Termin noch Offerte anlegen oder den nächsten Auftrag beeinflussen.
            offer.click()
            editor = admin.locator('#modal-auftrag')
            editor.locator('#btn-close-auftrag').click()
            assert admin.evaluate('db.auftraege') == orders
            admin.evaluate("openModal('auftrag')")
            assert not admin.evaluate("el('modal-auftrag').rvSource")
            assert editor.locator('#amat-tbody .apos-preis').first.is_hidden()
            admin.evaluate("closeModal('auftrag')")
            consent('ok', dest='41790000001')
            open_sales(reload=True)
            expand(1)
            assert wa.is_disabled(), 'Freigabe für eine andere Nummer'

            consent('ok')
            open_sales(reload=True)
            expand(1)
            wa.click()
            draft = target.locator('textarea')
            text = draft.input_value()
            assert 'Sandra' in text and 'Golf' in text and 'geheim' not in text, text
            assert appointment in text and 'STOP' in text and '1.5 mm' in text and 'Testgarage' in text, text
            assert handoff.is_disabled()
            for width, height in [(320,568), (390,844), (440,750), (768,1024), (1440,900)]:
                admin.set_viewport_size({'width': width, 'height': height})
                for theme in ['light', 'dark']:
                    admin.evaluate('t=>document.documentElement.dataset.theme=t', theme)
                    draft.scroll_into_view_if_needed()
                    assert draft.bounding_box()['height'] >= 150
                    clipped = dialog.evaluate("""d=>{
                      const issues=[];
                      for(const e of [d,...d.querySelectorAll('details[open],summary,button,select,textarea,input')]){
                        const rect=e.getBoundingClientRect();
                        if(!rect.width)continue;
                        if(rect.left < -1 || rect.right > innerWidth+1 || e.scrollWidth>e.clientWidth+1)
                          issues.push(e.id||e.dataset.action||e.className||e.tagName);
                      }
                      return issues;
                    }""")
                    assert not clipped, (width, theme, clipped)
                    capture(str(width)+'-'+theme)

            # Der Entwurf bleibt individuell editierbar. Das Öffnen von WhatsApp ist kein Versand.
            draft.fill(text + ' Individuelle Ergänzung.')
            target.locator('input[type=checkbox]').check()
            draft.fill(text)
            assert handoff.is_disabled() and target.locator('[data-action=confirm]').is_hidden()
            draft.fill(text + ' Individuelle Ergänzung.')
            target.locator('input[type=checkbox]').check()
            before = profile()
            handoff.click()
            admin.wait_for_function('window.testLinks.length===1')
            url = urlsplit(admin.evaluate('window.testLinks[0]'))
            assert (url.scheme, url.netloc, url.path) == ('https','wa.me','/41790000000')
            assert 'Individuelle Ergänzung.' in parse_qs(url.query)['text'][0]
            assert profile() == before
            # Nur die bewusste Bestätigung des tatsächlichen simulierten Versands erzeugt einen Kontakt.
            confirm = target.locator('[data-action=confirm]')
            assert confirm.is_visible()
            confirm.click()
            target.wait_for(state='hidden')
            before = profile()
            assert len(before['data']['log'])==1 and before['data']['log'][0]['purpose']=='marketing'
            assert before['data']['log'][0]['topic']=='tire_damage'

            # Separates Profil sperrt dieselbe Nummer erst nach der Vorschau.
            open_sales(reload=True)
            filters.select_option('all')
            expand(1)
            wa.click()
            target.locator('input[type=checkbox]').check()
            consent('stop', key='f:10')
            handoff.click()
            admin.wait_for_function('window.testClosed>0')
            assert not admin.evaluate('window.testLinks')
            assert profile() == before
            open_sales(reload=True)
            filters.select_option('all')
            expand(1)
            assert wa.is_disabled()
            status.select_option('contacted')
            target.locator('[data-action=status]').click()
            admin.wait_for_function("document.querySelector('.rv-info').textContent.includes('Kontaktstatus gespeichert')")
            saved = profile()
            assert saved['rev'] == before['rev'] + 1
            assert saved['data']['wa'] == before['data']['wa'] and saved['data']['model'] == 'Audi A4'
            assert saved['data']['log']==before['data']['log'], 'Manueller Status darf keinen weiteren Versand protokollieren'
            open_sales(reload=True)
            assert target.is_hidden()
            assert expand(2).locator('select.rv-status').input_value() == 'open'
            filters.select_option('all')
            expand(1)
            assert status.input_value() == 'contacted'

            offer.click()
            editor.wait_for()
            assert dialog.is_hidden()
            assert admin.evaluate("val('a-kunde')==='1' && val('a-fahrzeug')==='1' && val('a-status')==='offerte'")
            assert not admin.evaluate("val('a-datum')")
            assert admin.evaluate('db.auftraege') == orders
            line = editor.locator('#amat-tbody [data-amat-id]').first
            assert '205' in line.locator('.apos-desc').input_value()
            assert not line.locator('.apos-preis').input_value()
            for width, height in [(320,568), (390,844), (768,1024), (1440,900)]:
                admin.set_viewport_size({'width': width, 'height': height})
                line.scroll_into_view_if_needed()
                assert line.evaluate("""row=>[...row.querySelectorAll('.apos-desc,.apos-menge,.apos-preis')].every(e=>{
                  const b=e.getBoundingClientRect();
                  return b.left>=0 && b.right<=innerWidth+1 && b.width>=40 && b.height>=32;
                })"""), ('Offertposition', width)
                capture('offerte-'+str(width))
            assert editor.locator('#btn-save-auftrag').inner_text() == 'Offerte speichern'
            editor.locator('#btn-save-auftrag').click()
            assert editor.is_visible() and admin.evaluate('db.auftraege') == orders, 'Kein Speichern ohne Preis'
            line.locator('.apos-menge').fill('2')
            line.locator('.apos-preis').fill('122.50')
            assert editor.locator('#a-grand-total-val').text_content() == 'CHF 245.00'
            assert editor.locator('#a-total-inkl-val').text_content() == 'CHF 264.85'
            admin.evaluate("setVal('a-fahrzeug','2')")
            editor.locator('#btn-save-auftrag').click()
            assert editor.is_visible() and admin.evaluate('db.auftraege') == orders, 'Falsches Fahrzeug derselben Kundin'
            admin.evaluate("setVal('a-fahrzeug','1')")
            editor.locator('#btn-save-auftrag').click()
            editor.wait_for(state='hidden')
            admin.wait_for_function("!AH_SYNC.outbox.length && db.auftraege.length===5")
            open_sales(reload=True)
            quote = admin.evaluate("db.auftraege.find(a=>a.status==='offerte')")
            assert quote['kundeId'] == quote['fahrzeugId'] == 1 and not quote['datum']
            assert quote['material'][0]['zwischensumme'] == 245
            assert 'geheim' not in json.dumps(quote)
            assert admin.evaluate("db.auftraege.filter(a=>a.status!=='offerte')") == orders
            assert admin.evaluate('loadReifenlager()') == stock
            filters.select_option('offers')
            assert cases.count() == 1
            expand(1)
            offer.click()
            editor.wait_for()
            assert admin.evaluate('_editId.auftrag') == quote['id'], 'Bestehende Offerte erneut öffnen'
            assert admin.evaluate('db.auftraege.length') == 5
            line.locator('.apos-preis').fill('')
            editor.locator('#btn-save-auftrag').click()
            assert editor.is_visible() and admin.evaluate("db.auftraege.find(a=>a.status==='offerte')") == quote
            line.locator('.apos-preis').fill('130')
            editor.locator('#btn-save-auftrag').click()
            editor.wait_for(state='hidden')
            admin.wait_for_function("!AH_SYNC.outbox.length && db.auftraege.find(a=>a.status==='offerte')?.material[0].zwischensumme===260")

            # Ein zweiter Satz desselben Kunden umgeht den Marketing-Kontaktabstand nicht.
            consent('ok', key='f:10')
            open_sales(reload=True)
            second = expand(2)
            second.locator('[data-action=wa]').click()
            assert appointment not in second.locator('textarea').input_value()
            second.locator('input[type=checkbox]').check()
            second.locator('[data-action=handoff]').click()
            admin.wait_for_function("/Kontaktabstand|bereits/.test(document.querySelector('.rv-info').textContent)")
            assert second.locator('[data-action=confirm]').is_hidden()
            assert not admin.evaluate('window.testLinks')
            log = profile()['data']['log']
            assert len(log)==1 and log[0]['ch']=='wa' and log[0]['topic']=='tire_damage'
            filters.select_option('contacted')
            assert cases.count()==1

            # Ein Werkstattauftrag ist keine Lieferantenbestellung und bleibt separat prüfbar.
            dialog.locator('[data-action=close]').click()
            admin.evaluate('id=>offertZuAuftrag(id)', quote['id'])
            open_sales(reload=True)
            filters.select_option('ordered')
            assert cases.count() == 0, 'Auftragsumwandlung darf keine Lieferantenbestellung behaupten'
            filters.select_option('all')
            expand(1)
            assert 'Auftrag prüfen' in target.inner_text()
            assert offer.is_hidden() and wa.is_hidden()
            target.locator('[data-action=order]').click()
            editor.wait_for()
            assert admin.evaluate('_editId.auftrag') == quote['id'] and admin.evaluate("val('a-status')") == 'offen'
            assert admin.evaluate('db.auftraege.length') == 5

            mech = session('pascal')
            mech.evaluate('openReifenVerkaufsliste()')
            assert mech.locator('#modal-reifen-verkauf').is_hidden()
            open_sales(reload=True)
            admin.evaluate('ahSyncDisconnect(true)')
            assert dialog.is_hidden() and not cases.count()
            assert not errors, errors
            print('OK · Bedarf pro Satz, Zuordnung, Nummernfreigabe, STOP, Entwurf, Kontaktstatus, Offerte, Rechte, 5 Breiten, 2 Themes')
        except Exception:
            print(errors, dialog.inner_text()[:600] if dialog.is_visible() else 'Verkaufsdialog geschlossen')
            capture('fehler')
            raise
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
