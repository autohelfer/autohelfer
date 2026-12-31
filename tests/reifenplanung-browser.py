"""Schnelltermin und Reifenplanung mit isolierten Daten und den echten Werkstatt-RPCs."""
import json, os, shutil, subprocess, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    errors = []

    def local_only(route):
        url = route.request.url
        if url.startswith(base + '/'):
            return route.continue_()
        if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(status=200, content_type='text/javascript', body=sdk)
        return route.abort()

    def capture(name):
        if os.environ.get('TEST_ARTIFACT_DIR'):
            directory = Path(os.environ['TEST_ARTIFACT_DIR'])
            directory.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(directory / ('reifenplanung-' + name + '.png')), animations='disabled')

    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='de-CH',
                                      timezone_id='Europe/Zurich', is_mobile=bool(webkit), has_touch=bool(webkit))
        context.route('**/*', local_only)
        context.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(fixture['users']['admin']) + ");" +
                                "if(!localStorage.getItem('autohelfer_v4')) localStorage.setItem('autohelfer_v4',JSON.stringify(" +
                                json.dumps(data) + "));")
        page = context.new_page()
        page.set_default_timeout(10000)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.goto(base)
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
        ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && ahSettings.tireTimes().valid"
        page.wait_for_function(ready)
        assert page.evaluate("""()=>{
          const r={kundeId:1,status:'eingelagert',saison:'winter',umfang:'komplett',datumEin:isoDate(-10),
            pruefDatum:isoDate(0),zustand:'ok',ptVL:5,ptVR:5,ptHL:5,ptHR:5,bemerkung:'Interner Testhinweis'};
          return saveReifenlager([
            {...r,id:1,fahrzeugId:1,einlagerungsNr:'1001',regal:'A1'},
            {...r,id:2,fahrzeugId:1,einlagerungsNr:'1002',regal:'A2',saison:'sommer',umfang:'reifen'},
            {...r,id:3,fahrzeugId:2,einlagerungsNr:'1003',regal:'A3',umfang:'reifen'},
            {...r,id:4,fahrzeugId:3,einlagerungsNr:'1004',regal:'A4',status:'ausgegeben'}
          ]);
        }""")
        stock = page.evaluate('loadReifenlager()')
        orders = page.evaluate('db.auftraege')
        overlay = page.locator('#schnelltermin-overlay')
        plan = page.locator('#st-tire-plan')
        hint = page.locator('#st-tire-hint')
        work = page.locator('#st-work')
        duration = page.locator('#st-duration')
        source = page.locator('#st-tire-source')
        kind = page.locator('#st-tire-kind')
        balance = page.locator('#st-tire-balance')
        order = page.locator('#st-tire-request')
        extra = page.locator('#st-tire-extra')
        capacity = page.locator('#st-balance')

        def expand():
            plan.wait_for()
            page.locator('#st-time-more').evaluate('e=>e.open=true')

        def check_minutes(minutes):
            actual = duration.input_value()
            assert actual and float(actual) * 60 == minutes, (actual, minutes, plan.text_content())
            assert page.evaluate('Number(_st.dauer)*60') == minutes
            expected = page.evaluate("""minutes=>{
                const c=wpCapacity(_st.datum);
                return wpBalance({...c,free:Math.round((c.free-minutes/60)*1000)/1000});
            }""", minutes)
            assert expected in capacity.text_content(), (expected, capacity.text_content())

        def save_and_reload(count):
            page.locator('#st-save').click()
            overlay.wait_for(state='hidden')
            page.wait_for_function('n=>db.auftraege.length===n && !AH_SYNC.outbox.length && !AH_SYNC.fetching', arg=count)
            page.reload()
            page.wait_for_function(ready)
            assert page.evaluate('db.auftraege.length') == count
            assert page.evaluate('loadReifenlager()') == stock
            assert page.evaluate('db.auftraege.filter(a=>a.id<=4)') == orders

        try:
            page.evaluate("stOpenFor(1,1,isoDate(1))")
            page.evaluate('stClose()')
            page.evaluate("stOpenFor(1,2,'2027-06-08')")
            work.fill('Radwechsel')
            source.select_option('stock:3')
            assert work.input_value() == 'Radwechsel'
            assert page.evaluate('_st.tirePlan.set[0]===3')
            page.evaluate('stClose()')
            page.evaluate("stOpenFor(1,1,isoDate(1))")
            work.fill('Ölwechsel')
            assert plan.is_hidden()
            work.fill('Radwechsel')
            assert hint.is_visible() and 'Zuordnung prüfen' in hint.text_content()
            work.fill('Winterräder montieren')
            check_minutes(45)
            # Geänderter Bestand während der letzten Prüfung. Vorschlag aktualisieren,
            # die bisherige Dauer darf dabei keinen Auftrag mehr auslösen.
            page.evaluate("""async rows=>{
              const original=ahSyncRefresh;
              ahSyncRefresh=async()=>{
                ahSyncRefresh=original;
                if(!await saveReifenlager(rows))throw Error('Lagerstand konnte nicht aktualisiert werden');
                await original();
              };
              try{ stSyncFelder(); await stSave(); }finally{ ahSyncRefresh=original; }
            }""", [dict(r, umfang='reifen') if r['id']==1 else r for r in stock])
            assert overlay.is_visible() and page.evaluate('db.auftraege') == orders
            check_minutes(75)
            assert page.evaluate('rows=>saveReifenlager(rows)', stock)
            check_minutes(45)
            expand()
            original = capacity.text_content()
            balance.check()
            check_minutes(60)
            assert original != capacity.text_content()
            extra.select_option('15')
            check_minutes(75)
            assert work.input_value() == 'Winterräder montieren'
            # Manuell gewählte Zeit beim Neuzeichnen und beim Fahrzeugwechsel beibehalten.
            duration.select_option('1.50')
            page.locator('#st-toggle-warte').click()
            check_minutes(90)
            page.locator('#st-content .st-car-choice').click()
            page.locator('[data-st-fz="2"]').click()
            assert work.input_value() == 'Winterräder montieren'
            check_minutes(90)
            expand()
            page.locator('#st-tire-auto').click()
            work.fill('Winterreifen montieren')
            check_minutes(75)
            assert 'Interner Testhinweis' not in work.input_value()
            page.locator('#st-content .st-car-choice').click()
            page.locator('[data-st-fz="3"]').click()
            work.fill('Radwechsel')
            check_minutes(30)
            assert hint.is_hidden() or 'Zuordnung prüfen' not in hint.text_content()
            expand()
            source.select_option('brought')
            kind.select_option('reifen')
            check_minutes(60)
            kind.select_option('komplett')
            check_minutes(30)
            order.select_option('order')
            check_minutes(60)
            extra.select_option('30')
            check_minutes(90)
            assert work.input_value() == 'Radwechsel'
            work.fill('Bremsen prüfen')
            assert plan.is_hidden() and duration.input_value() == ''
            assert page.evaluate('db.auftraege') == orders
            page.evaluate('stClose()')

            # Bei ergänzenden Arbeiten ist die Reifenzeit keine vollständige Auftragsdauer.
            page.evaluate("stOpenFor(1,1,isoDate(1))")
            work.fill('Radwechsel')
            check_minutes(30)
            work.fill('Service und Radwechsel')
            assert not duration.input_value()
            assert 'Gesamtdauer wählen' in hint.text_content()
            duration.select_option('3.00')
            assert 'Gesamtdauer manuell gewählt' in hint.text_content()
            expand()
            extra.select_option('15')
            check_minutes(180)
            page.evaluate('stClose()')

            # Abweichende Lagerart kann erst nach Klärung als Auftrag gespeichert werden.
            page.evaluate("stOpenFor(1,2,isoDate(1))")
            work.fill('Winterreifen montieren')
            expand()
            kind.select_option('komplett')
            assert 'Zuordnung prüfen' in hint.text_content()
            page.locator('#st-save').click()
            assert overlay.is_visible() and page.evaluate('db.auftraege') == orders
            page.evaluate('stClose()')

            # Ein mitgebrachter Satz darf trotz anderer Einlagerungen keinen Lagerauftrag auslösen.
            page.evaluate("stOpenFor(1,1,isoDate(1))")
            work.fill('Radwechsel')
            expand()
            source.select_option('brought')
            kind.select_option('komplett')
            balance.check()
            extra.select_option('15')
            check_minutes(60)
            page.locator('#app-toast').wait_for(state='hidden')
            for width, height in [(320,568), (390,844), (440,840), (768,1024), (1024,700), (1440,900)]:
                page.set_viewport_size({'width': width, 'height': height})
                for theme in ['light', 'dark']:
                    page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
                    plan.scroll_into_view_if_needed()
                    issues = plan.evaluate("""p=>{
                      const errors=[];
                      for(const e of [p,...p.querySelectorAll('label,summary,button,select,input')]){
                        const r=e.getBoundingClientRect();
                        if(!r.width)continue;
                        if(r.left < -1 || r.right > innerWidth+1 || e.scrollWidth>e.clientWidth+1)
                          errors.push(e.id||e.className||e.tagName);
                      }
                      return errors;
                    }""")
                    assert not issues, (width, theme, issues)
                    assert page.locator('#st-save').is_visible()
                    capture(str(width)+'-'+theme)
            assert page.evaluate('db.auftraege') == orders
            assert page.evaluate('loadReifenlager()') == stock
            expected_count = len(orders) + 1
            save_and_reload(expected_count)
            saved = page.evaluate("db.auftraege.find(a=>a.id>4)")
            assert saved['kundeId'] == saved['fahrzeugId'] == saved['geplantH'] == 1
            assert 'mitgebracht' in saved['beschreibung'].lower()
            assert 'wucht' in saved['notizen'].lower() and '15' in saved['notizen']
            assert 'Interner Testhinweis' not in json.dumps(saved)
            assert not saved['material'] and not saved.get('reifenwechsel') and not saved.get('reifenhotel')
            assert not page.evaluate("""()=>rlPlanFor(loadReifenlager(),isoDate(1)).items.some(t=>
              !t.reason&&t.sets.length&&t.order.id>4)""")

            # Bestellwunsch bleibt ein Hinweis. Keine Bestellung, Lagerbuchung oder Offerte.
            page.evaluate("stOpenFor(1,3,isoDate(2))")
            work.fill('Radwechsel')
            expand()
            order.select_option('order')
            check_minutes(60)
            expected_count += 1
            save_and_reload(expected_count)
            job = page.evaluate("db.auftraege.find(a=>a.id>4 && a.fahrzeugId===3)")
            assert 'bestell' in job['notizen'].lower()
            assert job['geplantH']==1 and job['status']=='geplant' and not job['material']

            # Auch Zeitvorschläge ausserhalb des normalen Viertelstundenrasters verlustfrei speichern.
            page.evaluate("stOpenFor(1,2,isoDate(4))")
            work.fill('Winterreifen montieren')
            expand()
            extra.select_option('60')
            check_minutes(135)
            expected_count += 1
            save_and_reload(expected_count)
            job = page.evaluate("db.auftraege.find(a=>a.id>4 && a.fahrzeugId===2)")
            assert job['geplantH'] == 2.25 and job['beschreibung'].startswith('Winterreifen montieren')
            assert 'eingelagert' in job['notizen'].lower() and 'lose' in job['notizen'].lower()
            assert page.evaluate("""()=>rlPlanFor(loadReifenlager(),isoDate(4)).items.some(t=>
              !t.reason && t.sets.length===1 && t.sets[0].id===3 && t.order.id>4)""")

            # Direkter Gasttermin ohne Fahrzeugdaten und ohne Lagerzuordnung.
            page.evaluate('stOpen(isoDate(3))')
            page.locator('#st-suche').fill('Walter Beispiel 079 000 00 00 BMW X5 Radwechsel wartet')
            assert '30 Min' in page.locator('#st-quick-info').inner_text()
            page.locator('#st-save').click()
            assert overlay.is_visible() and not page.evaluate('db.auftraege.some(a=>a.schnellinfo)')
            source.select_option('brought')
            save_and_reload(expected_count + 1)
            guest = page.evaluate("db.auftraege.find(a=>a.schnellinfo)")
            assert guest['geplantH']==0.5 and guest['wartekunde'] and not guest['fahrzeugId']
            assert not errors, errors
            print('OK · Reifenplanung, Dauer, Kapazität, Fahrzeugwechsel, Zuordnung, Gast, Speichern, 6 Breiten, 2 Themes')
        except Exception:
            print(errors, page.locator('#st-content').inner_text()[:1000] if overlay.is_visible() else 'Schnelltermin geschlossen')
            capture('fehler')
            raise
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
