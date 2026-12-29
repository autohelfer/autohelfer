"""Tagescheck, Teile und Wareneingang mit zwei Rollen und isolierter PostgreSQL-Datenbank."""
import csv, io, json, os, shutil, subprocess, urllib.request
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('TEST_ARTIFACT_DIR', '/tmp/werkstattcheck'))
shots.mkdir(parents=True, exist_ok=True)
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready"
errors = []
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)


def session(user, seed=False, touch=True):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, locale='de-CH',
                              timezone_id='Europe/Zurich', is_mobile=touch, has_touch=touch)
    init = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if seed:
        init += "if(!localStorage.getItem('autohelfer_v4')) localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
    ctx.add_init_script(init)

    def local_only(route):
        if route.request.url.startswith(base + '/'):
            return route.continue_()
        if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        return route.abort()

    ctx.route('**/*', local_only)
    page = ctx.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(base)
    if seed:
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function(ready)
    return page


def layout(element, label):
    overflow = element.evaluate("""d=>[document.documentElement,d,...d.querySelectorAll('summary,div,details,button,input,label')]
      .filter(e=>{const b=e.getBoundingClientRect();return b.width && (b.left< -1 || b.right>innerWidth+1 ||
         (e.clientWidth && !e.matches('input') && e.scrollWidth>e.clientWidth+1))})
      .map(e=>e.id || e.className || e.tagName)""")
    width = admin.viewport_size['width']
    assert not overflow, (width, label, overflow)
    admin.screenshot(path=str(shots / f'{label}-{width}.png'), animations='disabled')


def expand(element):
    summary = element.locator('summary').first
    if not summary.evaluate("e=>e.parentElement.open"):
        summary.click()


def open_parts():
    admin.locator('#ahd-prep > [data-bm="parts"]').click()
    expect(dialog).to_be_visible()


try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    source = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    jobs = source['auftraege']
    supplier = 'Müller & Söhne <Nord> "A"'
    part = dict(typ='material', beschreibung='Ölfilter <XL> & Dichtung', artNr='001-AB', menge=2, preis=27.5, bestellStatus='offen')
    jobs[0].update(ersatzwagen=True, material=[part, part])
    jobs[1].update(eingetroffenAm='2026-12-18T07:00:00Z', material=[dict(part, artNr='200-B', beschreibung='Bremsen ' + 'X'*60)])
    jobs[2].update(mechMaterial=[dict(bezeichnung='Dichtring', menge=1)])
    jobs[3].update(status='storniert', material=[part])
    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        admin = session('admin', seed=True, touch=False)
        # Die Tagesprioritäten nutzen dieselbe Fachprüfung wie die Vorbereitung.
        admin.evaluate("async()=>{await ahSyncFlush();await ahSyncRefresh();await ahApproval.overview()}")
        sample = admin.wait_for_function("""()=>{
          if(AH_SYNC.fetching||AH_SYNC.outbox.length||!ahToday.tomorrow().ready)return false;
          const jobs=structuredClone(db.auftraege);
          const a=db.auftraege[0],b=db.auftraege[1];
          const day=garageClock().day;
          try{
            Object.assign(a,{datum:day,abholDatum:day,status:'geplant',ersatzwagen:true});
            Object.assign(b,{datum:day,abholDatum:day,status:'freigegeben',kundeInformiert:null,
              fahrzeugId:a.fahrzeugId,kundeId:a.kundeId,zeiterfassung:[],abgeholtAm:null});
            ahToday.render();
            const buttons=()=>Array.from(document.querySelectorAll('[data-priority]'),e=>e.dataset.priority);
            const before=buttons(), text=el('at-today').textContent;
            const invoice=document.querySelector('#at-today [data-priority=invoice][data-task="2"]');
            if(invoice.closest('details'))invoice.closest('details').open=true;
            invoice.focus({preventScroll:true});
            b.kundeInformiert={bestaetigt:true};
            ahToday.render();
            const kept=document.activeElement.dataset.task==='2'&&document.activeElement.dataset.priority==='invoice';
            b.gratisErledigt=true;
            ahToday.render();
            const after=buttons(),neutral=document.activeElement===el('at-today').querySelector('h1');
            a.datum=ahToday.tomorrow().day;
            return {before,text,after,kept,neutral,tomorrow:ahToday.tomorrow(),sync:[!!ahApproval.pendingView(),rlTodayReady(),!ahShared.unreviewed,bmBoard.synced()]};
          }finally{db.auftraege=jobs;ahToday.render();}
        }""").json_value()
        assert all(v in sample['before'] for v in ['car','parts','invoice','contact']), sample
        assert sample['kept'] and sample['neutral'], sample
        assert 'Jetzt erledigen' in sample['text'] and 'Fahrzeug' in sample['text']
        assert 'contact' not in sample['after'] and 'invoice' not in sample['after'], sample
        assert sample['tomorrow']['ready'] and any(r['id'] == 1 and len(r['issues']) >= 2
            for r in sample['tomorrow']['rows']), (sample['tomorrow'],sample['sync'])
        eta = admin.evaluate("""async()=>{
          const day=rlNextWorkday(isoDate(0));
          Object.assign(db.auftraege[0],{datum:day,ankunft:'',geplantH:0,mechanikerName:''});
          saveDb(); await ahSyncFlush(); return day;
        }""")
        mechanic = session('pascal')
        expect(mechanic.locator('#ahd-prep [data-bm="parts"]')).to_be_hidden()
        mechanic.evaluate('bmBoard.open()')
        expect(mechanic.locator('#bm-parts')).to_be_hidden()
        assert not mechanic.evaluate('ahSales.allowed()')
        assert not mechanic.evaluate('ahToday.tomorrow().rows.length')
        expect(mechanic.locator('#at-today [data-priority]')).to_have_count(0)
        state = "bmPart(db.auftraege.find(j=>j.id===1),'material',1)"
        for w, h in [(1440, 900), (768, 1024), (390, 844)]:
            if w != 1440:
                admin.context.close()
                admin = session('admin')
            admin.set_viewport_size({'width': w, 'height': h})
            prep = admin.locator('#ahd-prep > details')
            dialog = admin.locator('#bm-parts')
            target = dialog.locator('.bm-line[data-job="1"][data-key="material:1"]')
            expand(prep)
            expect(prep).to_contain_text('Ersatzwagen')
            expect(prep).to_contain_text('Teil')
            layout(prep, 'tagescheck')
            for key, selector in [('a-ankunft','#a-ankunft'),('a-geplant','#a-geplant'),('a-mechaniker','#ac-team button:focus')]:
                expand(prep)
                prep.locator(f'[data-job="1"] [data-bm="{key}"]').click()
                expect(admin.locator(selector)).to_be_focused()
                admin.locator('#btn-close-auftrag').click()
                expect(admin.locator('#modal-auftrag')).to_be_hidden()
            expand(prep)
            prep.locator('[data-bm=parts]').click()
            expect(dialog.locator('.bm-line[data-job="1"]')).to_have_count(2)
            expect(dialog.locator('.bm-line')).to_have_count(2)
            dialog.locator('[data-bm=all]').click()
            expect(dialog.locator('.bm-line[data-job="3"]')).to_contain_text('Dichtring')
            expect(dialog.locator('.bm-line[data-job="4"]')).to_have_count(0)
            expand(target)
            expect(target).to_contain_text(part['beschreibung'])
            target.locator('[name=lieferant]').fill(supplier)
            target.locator('[name=lieferDatum]').fill(eta)
            layout(dialog, 'teile')
            if w != 390:
                dialog.locator('[data-bm=close]').click()
        target.locator('[data-bm=save]').click()
        expect(dialog.locator('[role=status]')).to_contain_text('Gespeichert')
        assert admin.evaluate(state)['lieferant'] == supplier
        with admin.expect_download() as purchase:
            dialog.locator('section').filter(has_text=supplier).locator('[data-bm=csv]').click()
        details = list(csv.reader(io.StringIO(purchase.value.path().read_text(encoding='utf-8-sig')), delimiter=';'))
        assert details == [['Artikelnummer', 'Menge', 'Lieferant'], ['001-AB', '2', supplier]], details
        expand(target)
        target.locator('[data-bm=order]').click()
        expect(dialog.locator('[role=status]')).to_contain_text('Bestellt · Gespeichert')
        expand(target)
        # Auf einem zweiten Gerät ändert sich ein anderer Auftrag während der Warenkontrolle.
        assert mechanic.evaluate("async()=>await mechStarteArbeit(2)")
        admin.wait_for_function("mechHatLaufendeSession(db.auftraege[1])")
        target.locator('[data-bm=receive]').click()
        expect(dialog.locator('[role=status]')).to_contain_text('Wareneingang bestätigt')
        admin.reload()
        admin.wait_for_function(ready)
        saved = admin.evaluate(state)
        assert (saved['bestellStatus'], saved['lieferant'], saved['lieferDatum']) == ('eingetroffen', supplier, eta)
        assert admin.evaluate("bmPart(db.auftraege[0],'material',0).bestellStatus") == 'offen'
        assert admin.evaluate('db.auftraege.map(a=>a.material)') == [j['material'] for j in jobs]
        open_parts()
        expect(target).to_have_count(0)
        dialog.locator('[data-bm=received]').click()
        expect(target).to_contain_text(supplier)
        layout(dialog, 'wareneingang')
        dialog.locator('[data-bm=open]').click()
        stale = dialog.locator('.bm-line[data-job="2"][data-key="material:0"]')
        expand(stale)
        # Ohne Echtzeitmeldung muss die letzte Kontrolle den fremden Austausch trotzdem erkennen.
        admin.evaluate('_sb.removeChannel(AH_SYNC.channel)')
        mechanic.evaluate("""async()=>{db.auftraege[1].material[0].artNr='NEU'; saveDb(); await ahSyncFlush()}""")
        stale.locator('[data-bm=order]').click()
        expect(dialog.locator('[role=status]')).to_contain_text('Stand geändert')
        admin.wait_for_function("db.auftraege[1].material[0].artNr==='NEU' && !AH_SYNC.fetching && !AH_SYNC.outbox.length")
        assert admin.evaluate("bmPart(db.auftraege[1],'material',0).bestellStatus") == 'offen'
        dialog.locator('[data-bm=close]').click()
        admin.evaluate('ahSheet.open(1)')
        admin.locator('#ah-sheet .ahs-extra > summary').click()
        admin.locator('[data-sheet=parts]').click()
        with admin.expect_download() as download:
            admin.locator('#ahp-download').click()
        rows = list(csv.reader(io.StringIO(download.value.path().read_text(encoding='utf-8-sig')), delimiter=';'))
        assert rows == [['Artikelnummer', 'Menge', 'Lieferant'], ['001-AB', '2', '']], rows
        admin.evaluate("ahSheet.close()")
        assert admin.evaluate("saveErsatzwagen({fahrzeuge:[{id:5,kennzeichen:'BL 111',bezeichnung:'Testauto'}],ausgaben:[],_c:0})")
        expand(prep)
        prep.locator('[data-job="1"] [data-bm=car]').click()
        assert admin.locator('#ew-auftrag').input_value() == '1'
        assert admin.locator('#ew-kunde').input_value() == '1'
        assert admin.locator('#ew-von').input_value() == eta
        assert admin.locator('#ew-fz').input_value() == ''
        admin.locator('#ew-fz').select_option('5')
        admin.locator('#btn-ew-save').click()
        admin.wait_for_function("loadErsatzwagen().ausgaben.some(r=>r.auftragId===1 && r.fahrzeugId===5)")
        expect(prep.locator('[data-job="1"] [data-bm=car]')).to_have_count(0)
        prep.locator('[data-job="1"] [data-bm=parts]').click()
        dialog.locator('.bm-line summary').click()
        dialog.locator('[data-bm=receive]').click()
        expect(dialog.locator('[role=status]')).to_contain_text('Wareneingang bestätigt')
        dialog.locator('[data-bm=close]').click()
        expect(admin.locator('#ahd-prep')).to_have_attribute('data-state','warn')
        expand(prep)
        prep.locator('[data-job="1"] [data-bm="a-ankunft"]').click()
        admin.locator('#a-ankunft').select_option('08:00')
        admin.locator('#a-geplant').select_option('1.00')
        admin.locator('#ac-team button').first.click()
        admin.locator('#btn-save-auftrag').click()
        expect(admin.locator('#modal-auftrag')).to_be_hidden()
        expect(admin.locator('#ahd-prep')).to_have_attribute('data-state','ok')
        admin.context.set_offline(True)
        expect(admin.locator('#ahd-prep')).to_have_attribute('data-state','wait')
        admin.context.set_offline(False)
        expect(admin.locator('#ahd-prep')).to_have_attribute('data-state','ok')
        open_parts()
        admin.evaluate("ahSyncDisconnect(true)")
        expect(dialog).to_be_hidden()
        assert not dialog.text_content() and not prep.count()
        assert not errors, errors
        print('Tagescheck, Rollen, Teile, Wareneingang, Fremdänderung und CSV bestanden.')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
