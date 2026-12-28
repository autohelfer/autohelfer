"""Tagesansichten und Farben mit synthetischen Daten in getrennten Browsersitzungen."""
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
        legacy_backup=admin.evaluate("localStorage.getItem('autohelfer_v4')")
        mechanic,mechanic_context=open_page('pascal',width=390)
        mechanic.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert mechanic.locator('.mech-card').count()==2
        def capture(pg,name,width=390,height=844):
            pg.set_viewport_size(dict(width=width,height=height))
            pg.wait_for_timeout(280)
            pg.screenshot(path=str(artifacts/(name+'.png')))
            assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),(name,width)
        for pg in (admin,mechanic):
            assert pg.evaluate("document.documentElement.dataset.theme")== 'light'
        assert admin.locator('#at-today').is_visible()
        assert mechanic.locator('#at-today').is_hidden()
        assert mechanic.locator('#at-search').is_hidden()
        assert mechanic.locator('#mech-card-list .at-first').count()==1
        assert mechanic.locator('#at-shift b').inner_text()=='0 von 2'
        assert '4h' in mechanic.locator('#mech-planned-total-val').inner_text()
        orders=admin.locator('#ahd-orders')
        assert '4 Aufträge' in orders.inner_text()
        assert '0 abholbereit' in orders.inner_text()
        assert admin.locator('#ahd-grid [data-at-day]').count()>=5
        assert admin.locator('#ahd-adjust').is_visible()
        admin.locator('#ahd-adjust').click()
        tiles=admin.locator('#ahd-grid > [data-ahd-widget]:visible')
        first=tiles.first.get_attribute('data-ahd-widget')
        second=tiles.nth(1).get_attribute('data-ahd-widget')
        tiles.first.locator('[data-move="down"]').click()
        assert tiles.first.get_attribute('data-ahd-widget')==second
        tiles.first.locator('.ahd-handle').drag_to(tiles.nth(1))
        assert tiles.first.get_attribute('data-ahd-widget')==first
        tiles.first.locator('[data-move="down"]').click()
        for size in ('small','full','medium'):
            orders.locator('[data-size="'+size+'"]').click()
            assert orders.get_attribute('data-ahd-size')==size
        admin.locator('#ahd-adjust').click()
        assert admin.locator('#ahd-grid > [data-ahd-widget]').first.get_attribute('data-ahd-widget')==second
        admin.locator('#ahd-links summary').click()
        pin=admin.locator('#ahd-links [data-ahd-pin="list"]')
        pin.click()
        assert admin.locator('#ahd-list').is_visible()
        admin.locator('#ahd-links [data-ahd-open="list"]').click()
        assert admin.locator('#ahd-home').is_visible()
        assert admin.locator('#ahd-detail [data-ahd-part="list"]').is_visible()
        admin.locator('#ahd-side').click()
        assert admin.locator('#ahd-detail').get_attribute('data-side')=='left'
        admin.keyboard.press('Escape')
        assert admin.locator('#ahd-detail').is_hidden()
        assert admin.locator('#ahd-links').evaluate('el=>el.open')
        pin.click()
        assert admin.locator('#ahd-list').is_hidden()
        admin.set_viewport_size(dict(width=390,height=844))
        admin.locator('.at-header [data-ah-theme]').click()
        assert admin.locator('.at-header [data-ah-theme]').get_attribute('aria-pressed')=='true'
        admin.reload()
        admin.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert admin.evaluate('document.documentElement.dataset.theme')=='dark'
        assert mechanic.evaluate('document.documentElement.dataset.theme')=='light'
        assert admin.locator('#ahd-adjust').is_hidden()
        assert admin.locator('#ahd-grid > [data-ahd-widget]').first.get_attribute('data-ahd-widget')==first
        admin.set_viewport_size(dict(width=1024,height=844))
        admin.locator('#ahd-adjust').wait_for()
        admin.wait_for_function("key=>document.querySelector('#ahd-grid > [data-ahd-widget]').dataset.ahdWidget===key",arg=second)
        admin.set_viewport_size(dict(width=390,height=844))
        admin.locator('#ahd-adjust').wait_for(state='hidden')
        assert admin.locator('#cal-grid').is_hidden()
        assert admin.locator('#ah-money').is_hidden()
        assert admin.locator('#dash-werkstatt-wrap').is_hidden()
        admin.locator('#btn-mehr').click()
        admin.locator('#mehr-sheet [data-ahd-open="work"]').click()
        assert admin.locator('#dash-werkstatt-wrap').is_visible()
        assert admin.locator('#ahd-side').is_hidden()
        admin.locator('#ahd-back').click()
        assert orders.locator('[data-at-job]:visible').count()==3
        orders.locator('[data-ahd-all]').click()
        assert orders.locator('[data-at-job]:visible').count()==4
        def check_direct_order(trigger):
            trigger.click()
            admin.locator('#modal-auftrag.open').wait_for()
            assert admin.evaluate('_editId.auftrag')==1
            assert not admin.locator('#ah-sheet[open]').count()
            admin.locator('#btn-close-auftrag').click()
        check_direct_order(orders.locator('[data-at-job]').first)
        admin.locator('.at-header [data-ah-theme]').click()
        admin.locator('#at-nav-calendar').click()
        assert admin.locator('#page-dashboard').get_attribute('data-ahd-view')=='calendar'
        assert admin.locator('#wp-plan').is_visible()
        assert admin.locator('#wp-plan .wp-day').count()==7
        assert admin.locator('#wp-plan [aria-current="date"]').get_attribute('aria-pressed')=='true'
        job=admin.locator('#wp-plan .wp-row[data-job="1"]')
        check_direct_order(job.locator('.wp-work'))
        job.locator('[data-wp=actions]').click()
        admin.locator('#ah-sheet[open]').wait_for()
        admin.locator('#ah-sheet [data-sheet=close]').click()
        admin.locator('#wp-plan [data-wp="week"]').click()
        assert admin.locator('#cal-grid .cw-open').count()==7
        assert admin.locator('#cal-grid [aria-current="date"]').count()==1
        admin.locator('#cal-grid [aria-current="date"]').click()
        admin.locator('#modal-tag-ansicht.open').wait_for()
        check_direct_order(admin.locator('#modal-tag-ansicht .cd-card[data-id="1"] .cd-title'))
        assert admin.locator('.cal-wrap').is_visible()
        admin.locator('#wp-back').click()
        assert admin.locator('#wp-plan').is_visible()
        admin.locator('#at-nav-dashboard').click()
        assert admin.locator('#at-today').bounding_box()['y']<120
        admin.locator('[data-at-call]').click()
        admin.locator('#ah-call-form[open]').wait_for()
        admin.keyboard.press('Escape')
        admin.locator('#at-search').click()
        admin.locator('#at-q').fill('bl 123-450')
        assert admin.locator('#at-results .at-hit').first.get_by_role('button',name='Termin für',exact=False).is_visible()
        admin.locator('#at-results button').first.click()
        admin.locator('#ah-sheet[open]').wait_for()
        admin.keyboard.press('Escape')
        admin.locator('#at-search').click()
        admin.locator('#at-q').fill('BL123450')
        admin.locator('#at-results .at-hit button:last-child').first.click()
        assert admin.locator('#st-fz').input_value()=='1'
        assert admin.locator('select#st-fz').count()==0
        assert admin.locator('[data-st-fz="1"]').get_attribute('aria-pressed')=='true'
        admin.locator('#st-work').fill('Service und Radwechsel')
        admin.locator('#st-duration').select_option('1.50')
        selected_car=admin.locator('#st-content .st-car-choice')
        assert 'BL 123 450' in selected_car.inner_text()
        assert not admin.locator('[data-st-fz="2"]').is_visible()
        selected_car.click()
        admin.locator('[data-st-fz="2"]').click()
        assert admin.locator('#st-fz').input_value()=='2'
        assert admin.locator('[data-st-fz][aria-pressed="true"]').count()==1
        assert admin.locator('[data-st-fz="2"]').get_attribute('aria-pressed')=='true'
        assert 'BL 123 451' in selected_car.inner_text()
        selected_car.click()
        admin.locator('[data-st-fz=""]').click()
        assert admin.locator('#st-fz').input_value()==''
        assert admin.evaluate('_st.fahrzeugId===null')
        assert admin.locator('#st-work').input_value()=='Service und Radwechsel'
        assert admin.locator('#st-duration').input_value()=='1.50'
        assert admin.locator('#st-work').is_visible()
        admin.evaluate('stClose()')
        for query,kind,page in [('123450','Fahrzeug','fahrzeug'),('Meier','Kunde','kunden')]:
            admin.locator('#at-search').click()
            admin.locator('#at-q').fill(query)
            admin.locator('#at-results button').filter(has_text=kind+' ·').first.click()
            admin.locator('#page-'+page+'-detail.active').wait_for()
            if page=='kunden':
                assert 'Meier' in admin.locator('#kd-name').inner_text()
                assert not admin.locator('#kd-info').is_visible()
                admin.locator('#kd-show-info').click()
                assert admin.locator('#kd-info').is_visible()
                admin.locator('#kd-show-info').click()
                admin.locator('#btn-neues-fz-fuer-kunde').click()
                assert admin.locator('#f-kunde').input_value()==admin.evaluate('String(_currentKundeId)')
                admin.evaluate("closeModal('fahrzeug')")
            admin.locator('#at-nav-dashboard').click()
        admin.locator('#btn-mehr').click()
        admin.locator('#mehr-sheet [data-page="kunden"]').click()
        admin.locator('#page-kunden.active').wait_for()
        admin.locator('#at-nav-dashboard').click()
        admin.locator('[data-at-new]').click()
        admin.locator('#st-suche').fill('BL 123 450')
        admin.locator('.at-direct').click()
        assert admin.locator('#st-fz').input_value()=='1'
        admin.locator('.st-beschr-zeile').first.fill('Testtermin')
        when=admin.evaluate('isoDate(3)')
        admin.locator('#st-datum-btn').fill(when)
        assert admin.locator('#st-abholdatum-btn').input_value()==when
        assert admin.locator('.st-beschr-zeile').first.input_value()=='Testtermin'
        admin.locator('#st-ankunft').fill('2561')
        admin.locator('#st-save').click()
        assert admin.locator('#st-ankunft').get_attribute('aria-invalid')=='true'
        admin.locator('#st-ankunft').fill('915')
        admin.locator('#st-abholung').fill('900')
        admin.locator('#st-save').click()
        assert admin.locator('#st-abholung').get_attribute('aria-invalid')=='true'
        assert admin.evaluate('db.auftraege.length')==4
        admin.locator('#st-abholung').fill('1100')
        admin.locator('#st-save').click()
        admin.wait_for_function("!AH_SYNC.outbox.length&&db.auftraege.length===5&&!AH_SYNC.error")
        mechanic.wait_for_function("db.auftraege.length===5")
        assert mechanic.evaluate("db.auftraege.some(a=>a.nurPlanung===true&&!a.beschreibung&&!a.kundeId&&a.datum===isoDate(3)&&a.ankunft==='09:15'&&a.abholung==='11:00')")
        assert admin.evaluate("db.auftraege.some(a=>a.beschreibung==='Testtermin'&&a.datum===isoDate(3)&&a.ankunft==='09:15'&&a.abholung==='11:00')")
        mechanic.locator('#mech-tabs [data-tab=morgen]').click()
        assert mechanic.locator('.mech-card').count()==0
        mechanic.locator('#at-nav-dashboard').click()
        assert mechanic.locator('.mech-card').count()==2
        admin.locator("#app-toast").wait_for(state="detached")
        # Statusfälle ausschliesslich im Speicher des Test-Browsers durchspielen.
        for pg,prefix in [(admin,'service'),(mechanic,'mech')]:
            pg.evaluate("""()=>{
                const a=db.auftraege;
                Object.assign(a[0],{status:'fertig',abholung:'14:00',notizen:''});
                Object.assign(a[1],{status:'geplant',ankunft:'13:00',abholung:'15:00',notizen:''});
                Object.assign(a[2],{status:'in_arbeit',abholung:'16:00',notizen:''});
                Object.assign(a[3],{status:'freigegeben',abholung:'14:30',notizen:''});
                Object.assign(db.kunden[0],{vorname:'S.',nachname:'Muster'});
                el('sidebar-user-info').textContent=CURRENT_PROFILE.rolle==='admin'?'Demo · Kundendienst':'Demo · Werkstatt';
                if(CURRENT_PROFILE.rolle==='admin'){_calWeekOffset=0;showPage('dashboard');}else showPage('mechaniker');
            }""")
            if pg==admin:
                assert '4 Aufträge' in orders.inner_text()
                assert '1 abholbereit' in orders.inner_text()
                if not orders.locator('[data-at-job="1"]').is_visible():
                    orders.locator('[data-ahd-all]').click()
                orders.locator('[data-at-job="1"]').click()
                pg.locator('#ah-sheet[open]').wait_for()
                assert pg.locator('#ah-sheet [data-sheet="approve"]').is_visible()
                pg.keyboard.press('Escape')
                pg.locator('#at-nav-calendar').click()
                assert '8 h geplant' in pg.locator('#at-capacity').inner_text()
                pg.locator('#at-nav-dashboard').click()
            else:
                assert pg.locator('#at-shift b').inner_text()=='1 von 2'
                assert pg.locator('.at-first .mech-card-vehicle').inner_text()=='Audi A3'
                assert 'Offen' not in pg.locator('.mech-card-done').inner_text()
            for width,height in [(320,680),(390,844),(1024,768),(1366,820)]:
                for mode in ['light','dark']:
                    if pg.evaluate("document.documentElement.dataset.theme")!=mode:
                        pg.locator('.at-header [data-ah-theme]').click()
                    capture(pg,prefix+str(width)+mode,width,height)
                    assert pg.locator('.at-header [data-ah-theme]').is_visible()
                    assert pg.evaluate("document.documentElement.dataset.theme")==mode
            pg.emulate_media(reduced_motion='reduce')
            pg.locator('.at-header [data-ah-theme]').click()
            assert pg.locator('.at-header [data-ah-theme] svg').evaluate("e=>getComputedStyle(e).animationName")=='none'
        # Synthetische interne Arbeiten, ohne die geteilten Daten zu ändern.
        admin.set_viewport_size(dict(width=390,height=844))
        admin.evaluate("""() => {
            const sample={typ:'intern',auftragstyp:'intern',kundeId:null,fahrzeugId:null,
                internObjekt:'Prüfstand',beschreibung:'Prüfstand',datum:isoDate(0),
                status:'geplant',positionen:[],ankunft:'08:15',geplantH:2};
            db.auftraege=[{...sample,id:61},{...sample,id:62,beschreibung:'Kalibrieren'},
                          {...sample,id:63,auftragstyp:null,internFahrzeugId:1}];
            showPage('dashboard');
            // Der vorherige Schnelltermin kann in derselben Woche einen anderen Tag ausgewählt haben.
            calJumpToDate(isoDate(0));
        }""")
        assert admin.locator('#wp-plan [aria-current="date"]').get_attribute('aria-pressed')=='true'
        for width in (390, 1440):
            admin.set_viewport_size(dict(width=width,height=844))
            cards=admin.locator('#wp-plan .wp-row')
            assert cards.count()==3
            for jobid in (61,62,63):
                row=admin.locator(f'#wp-plan .wp-row[data-job="{jobid}"]')
                assert row.inner_text().count('Prüfstand')==1
                assert 'Intern' in row.inner_text()
            assert 'Kalibrieren' in cards.nth(1).inner_text()
            assert 'BL 123450' in cards.nth(2).inner_text()
        admin.evaluate("showPage('auftraege')")
        assert admin.locator('#auftraege-tbody [data-job="61"]').inner_text().count('Prüfstand')==1
        admin.evaluate("showPage('dashboard');openTagAnsicht(isoDate(0))")
        assert admin.locator('.cd-card[data-id="61"]').inner_text().count('Prüfstand')==1
        admin.evaluate("closeModal('tag-ansicht')")
        admin.evaluate("db.auftraege=[];ahToday.render()")
        assert 'Heute sind keine Termine geplant.' in orders.inner_text()
        assert not orders.locator('[data-at-job]').count()
        # Ältere Formulare müssen dieselbe Lesbarkeit und Touchfläche bieten.
        for width in (320,390,440,768,1366):
            admin.set_viewport_size(dict(width=width,height=800))
            admin.evaluate("openModal('auftrag',null,false,'2026-12-21')")
            assert admin.locator('#modal-auftrag.open .ae-times').evaluate("""row => {
                const fields = ['a-datum-btn','a-ankunft','a-abholdatum','a-abholung'].map(id=>row.querySelector('#'+id));
                const [day,start,pickup,end] = fields.map(el=>el.getBoundingClientRect());
                return fields.every(el=>el.offsetHeight===48 && el.scrollWidth<=el.clientWidth+1) &&
                    getComputedStyle(fields[2]).appearance==='none' &&
                    getComputedStyle(fields[0]).fontSize===getComputedStyle(fields[2]).fontSize &&
                    Math.abs(day.width-pickup.width)<1 && Math.abs(pickup.top-end.top)<1 &&
                    Math.abs((start.left-day.right)-(end.left-pickup.right))<1 && end.left-pickup.right>=11;
            }"""),width
            admin.evaluate("closeModal('auftrag')")
            admin.evaluate("openModal('kunde')")
            admin.locator('#k-art-firma').click()
            assert admin.locator('#modal-kunde.open').evaluate("""dialog => {
                const title = dialog.querySelector('h2');
                const tel = dialog.querySelector('#k-asp-tel');
                const label = tel.closest('.form-group').querySelector('label');
                const save = dialog.querySelector('#btn-save-kunde');
                const size = el => parseFloat(getComputedStyle(el).fontSize);
                const body = dialog.querySelector('.modal-body');
                return [title,tel,label,save].every(el => el.offsetWidth > 0 &&
                    getComputedStyle(el).fontFamily === getComputedStyle(title).fontFamily) &&
                    size(title) >= 20 && size(tel) >= 16 && size(label) >= 15 && size(save) >= 16 &&
                    tel.offsetHeight >= 44 && save.offsetHeight >= 44 && body.scrollWidth <= body.clientWidth + 1;
            }"""),width
            admin.locator('#btn-close-kunde-x').click()
        assert not errors,errors
        browser.close()
        print('Hell und Dunkel, beide Rollen, Zeit und Status, Schnelltermin, Suche und 4 Breiten geprüft')
finally:
    server.terminate()
    server.wait(timeout=6)
