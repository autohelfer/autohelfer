"""Reifenscanner mit synthetischer Bilddatei, simulierter Erkennung und echter lokaler DB."""
import base64
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready"
corners = ('VL', 'VR', 'HL', 'HR')
dots = ['1824', '1924', '2024', '2124']
errors, writes = [], []


def local_only(route):
    req = route.request
    if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    if not req.url.startswith(base + '/'):
        return route.abort()
    if req.method == 'POST':
        body = req.post_data or ''
        if req.url != base + '/__test/rpc' or any(x in body for x in ('data:image/', 'iVBORw0KGgo', 'probe.png')):
            errors.append('Unerwarteter Upload')
            return route.abort()
        rpc = req.post_data_json
        args = rpc['args']
        if rpc['name'] == 'ah_operation_rpc':
            rpc = {'name': args['p_rpc'], 'args': args['p_args']}
        if rpc['name'] == 'ah_workshop_tire_change':
            data = rpc['args'].get('p_data')
            if data and data.get('action') not in ('inspect_view', 'scan_view'):
                writes.append(rpc['args']['p_order_id'])
    return route.continue_()


def session(user, mobile=False):
    width, height = (390, 844) if mobile else (1440, 900)
    context = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block',
                                  locale='de-CH', timezone_id='Europe/Zurich', is_mobile=mobile, has_touch=mobile)
    context.route('**/*', local_only)
    context.route_web_socket('**/*', lambda ws: ws.close())
    init = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if user == 'admin':
        init += "if(!localStorage.getItem('autohelfer_v4'))localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
        init += "if(!localStorage.getItem('ah_mitarbeiter'))localStorage.setItem('ah_mitarbeiter'," + json.dumps(json.dumps(source['mitarbeiter'])) + ");"
    context.add_init_script(init)
    page = context.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    if user == 'admin':
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function(ready)
    return page


def start(page, order):
    page.evaluate('id=>mfsOpen(id)', order)
    page.locator('.mfs-btn-start').click()
    expect(page.locator('.mfs-complete-btn')).to_be_enabled()
    admin.wait_for_function("id=>db.auftraege.find(a=>a.id===id).status==='in_arbeit'", arg=order)


def layout(page):
    dialog = page.locator('dialog#ts-dialog')
    expect(dialog).to_be_visible()
    for theme in ('dark', 'light'):
        page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
        overflow = dialog.evaluate("""d=>[d,...d.querySelectorAll('button,input:not([type=file]),select')]
            .filter(el=>{const r=el.getBoundingClientRect();return r.width && (r.left < -1 || r.right > innerWidth+1)})
            .map(el=>el.id)""")
        assert not overflow and dialog.evaluate('d=>d.scrollWidth<=d.clientWidth+1'), (page.viewport_size, theme, overflow)


def photograph(page, rear=False):
    # Bilddekodierung, Formular und Parser sind echt. Nur die Textausgabe des Modells ist vorgegeben.
    size, index = ('245/40 R18', '97Y XL') if rear else ('225/45 R18', '95Y XL')
    page.evaluate("""lines=>{globalThis.ahTireVision.read=async canvas=>{
        if (!canvas.width || !canvas.height) throw Error('Leeres Bild');
        return lines;
    }}""", [size + ' ' + index, 'MICHELIN', 'PILOT SPORT 5', 'DOT T8AA 1824'])
    with page.expect_file_chooser() as opened:
        page.locator('#ts-file').click()
    assert opened.value.element.get_attribute('id') == 'ts-input'
    opened.value.set_files({'name': 'probe.png', 'mimeType': 'image/png', 'buffer': png})
    page.locator('#ts-analyse').click()
    for field, value in [('size', size), ('brand', 'Michelin'), ('model', 'Pilot Sport 5'), ('index', index)]:
        expect(page.locator('#ts-' + field)).to_have_value(value)
    layout(page)


def known_set(page, expected_dots, mixed=False):
    details = page.locator('#ts-details')
    expect(details).to_contain_text('Michelin Pilot Sport 5 225/45 R18 95Y XL')
    if mixed:
        expect(details).to_contain_text('245/40 R18 97Y XL')
    page.locator('#ts-keep').click()
    # Die DOT gehört zum Reifen. Die Messung und die Beurteilung sind jedes Mal neu.
    expect(page.locator('#ts-need')).to_have_value('')
    for i, value in enumerate(expected_dots):
        expect(page.locator(f'#ts-mm-{i}')).to_have_value('')
        expect(page.locator(f'#ts-dot-{i}')).to_have_value(value)


def apply_scan(page, profiles, axle):
    for i in range(4):
        page.locator(f'#ts-dot-{i}').fill(dots[i])
        page.locator(f'#ts-mm-{i}').fill(profiles[i])
    page.locator('#ts-need').select_option(axle)
    layout(page)
    page.locator('#ts-apply').click()
    expect(page.locator('#ts-dialog')).to_be_hidden()


def check_saved(row, profiles, axle, mixed=False):
    assert [float(row['pt' + c]) for c in corners] == list(map(float, profiles))
    assert [row['dot' + c] for c in corners] == dots
    assert row['ersatzbedarf'] and row['ersatzAchse'] == axle
    for side in ('', 'H'):
        assert row['hersteller' + side] == 'Michelin' and row['modell' + side] == 'Pilot Sport 5'
        dims = ('245', '40', '97') if mixed and side else ('225', '45', '95')
        assert tuple(row[key + side] for key in ('breite', 'quer', 'lastindex')) == dims
        assert row['rad' + side] == 'R18' and row['speedindex' + side] == 'Y'
        assert row['xl' + side] is True, 'XL fehlt auf der ' + ('Hinterachse' if side else 'Vorderachse')


server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    source = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    for job in source['auftraege'][:2]:
        job.update(eingetroffenAm=job['datum'] + 'T07:45:00Z', kmEingang='87500')
    source['auftraege'][1].update(beschreibung='Radwechsel mit mitgebrachten Rädern')

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox'])
        admin = session('admin')
        initial = admin.evaluate('db.auftraege.filter(a=>a.id>2)')
        assert admin.evaluate("""()=>saveReifenlager([{id:7,kundeId:1,fahrzeugId:3,status:'eingelagert',
            saison:'winter',umfang:'komplett',einlagerungsNr:'1001',regal:'B-02',datumEin:isoDate(0),
            ptVL:6,ptVR:6,ptHL:6,ptHR:6,pruefDatum:isoDate(0),zustand:'ok'},
            {id:8,kundeId:1,fahrzeugId:2,status:'ausgegeben',amFahrzeug:true,saison:'sommer',umfang:'komplett',
             hersteller:'Michelin',modell:'Pilot Sport 5',breite:'225',quer:'45',rad:'R18',lastindex:'95',
             speedindex:'Y',xl:true,groesseSyncHinten:true,herstellerSyncHinten:true,dotVL:'1824',dotVR:'1924',
             ptVL:7,ptVR:7,ptHL:8,ptHR:8,ersatzbedarf:false,pruefDatum:isoDate(-1),zustand:'ok'}])""")
        original = admin.evaluate('loadReifenlager()')
        png = base64.b64decode(admin.evaluate("""()=>{
            const c=document.createElement('canvas');c.width=1000;c.height=600;
            const ctx=c.getContext('2d');ctx.fillRect(0,0,1000,600);ctx.fillStyle='#eee';
            ctx.font='48px sans-serif';ctx.fillText('PROBE',430,310);return c.toDataURL().split(',')[1];
        }"""))

        # Ersterfassung am Fahrzeug. Abbrechen bewahrt den angefangenen Entwurf.
        mech = session('pascal', mobile=True)
        start(mech, 1)
        mech.locator('#ti-open').click()
        inspection = mech.locator('#ti-inspection')
        inspection.locator('[name=season]').select_option('sommer')
        inspection.locator('[name=frontBrand]').fill('Pirelli')
        inspection.locator('#ti-scan').click()
        layout(mech)
        # Ein lokaler Canvas liefert das Kamerabild. Es gibt keinen Gerätezugriff.
        mech.evaluate("""()=>{
            navigator.mediaDevices.getUserMedia=async options=>{
                if(options.audio!==false||!options.video)throw Error('Kamera erwartet');
                const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;
                const stream=canvas.captureStream(15);
                window.probeTrack=stream.getVideoTracks()[0];
                canvas.getContext('2d').fillRect(0,0,640,480);
                return stream;
            };
            ahTireVision.read=async canvas=>canvas.width===640&&canvas.height===480?['205/55 R16 91V']:[];
        }""")
        mech.locator('#ts-camera').click()
        mech.locator('#ts-take').click()
        expect(mech.locator('#ts-size')).to_have_value('205/55 R16')
        assert mech.evaluate("probeTrack.readyState==='ended'")
        mech.locator('#ts-close').click()
        expect(mech.locator('#ts-dialog')).to_be_hidden()
        expect(inspection.locator('[name=frontBrand]')).to_have_value('Pirelli')
        expect(inspection.locator('[name=frontSize]')).to_have_value('')
        assert not writes and admin.evaluate('loadReifenlager()') == original

        # Manuelle Eingabe ohne Erkennung. Ungültige Kalenderwoche und Profil abweisen.
        inspection.locator('#ti-scan').click()
        mech.locator('#ts-manual').click()
        mech.locator('#ts-brand').fill('Pirelli')
        mech.locator('#ts-size').fill('205/55R16')
        mech.locator('#ts-same').click()
        mech.locator('#ts-dot-1').fill('5424')
        mech.locator('#ts-apply').click()
        expect(mech.locator('#ts-error')).to_contain_text('DOT')
        mech.locator('#ts-dot-1').fill('1724')
        mech.locator('#ts-mm-0').fill('21')
        mech.locator('#ts-apply').click()
        expect(mech.locator('#ts-error')).to_contain_text('20 mm')
        mech.once('dialog', lambda d: d.accept())
        mech.locator('#ts-close').click()
        expect(mech.locator('#ts-dialog')).to_be_hidden()
        expect(inspection.locator('[name=frontSize]')).to_have_value('')

        inspection.locator('#ti-scan').click()
        photograph(mech)
        expect(mech.locator('#ts-compare')).to_be_visible()
        mech.locator('#ts-rescan').click()
        mech.locator('#ts-manual').click()
        expect(mech.locator('#ts-date')).to_have_value('1824')
        mech.locator('#ts-front').click()
        photograph(mech, rear=True)
        profiles = ['5.5', '5', '2.5', '3']
        mech.locator('#ts-same').click()
        for i, value in enumerate(['1824', '', '1824', '']):
            expect(mech.locator(f'#ts-dot-{i}')).to_have_value(value)
        apply_scan(mech, profiles, 'rear')
        expect(inspection.locator('[name=same]')).not_to_be_checked()
        for name, value in [('frontBrand', 'Michelin'), ('frontSize', '225/45 R18'), ('rearSize', '245/40 R18'),
                            ('axle', 'rear'), ('km', '87500'), ('season', 'sommer')]:
            expect(inspection.locator(f'[name={name}]')).to_have_value(value)
        for i, mm in enumerate(profiles):
            assert inspection.locator(f'#ti-{i}').input_value().replace(',', '.') == mm
        assert not writes and admin.evaluate('loadReifenlager()') == original
        inspection.locator('[type=submit]').click()
        expect(inspection).to_be_hidden()
        admin.wait_for_function('loadReifenlager().length===3')
        assert writes == [1]
        mounted = admin.evaluate('loadReifenlager().find(r=>r.fahrzeugId===1)')
        assert mounted['amFahrzeug'] and not mounted.get('einlagerungsNr')
        assert mounted['montagePruefung']['axle'] == 'rear' and mounted['montagePruefung']['km'] == 87500
        check_saved(mounted, profiles, 'rear', mixed=True)
        mech.locator('#ti-open').click()
        inspection.locator('#ti-scan').click()
        known_set(mech, dots, mixed=True)
        mech.locator('#ts-close').click()
        inspection.locator('footer button[type=button]').click()
        expect(inspection).to_be_hidden()
        mech.locator('.mfs-complete-btn').click()
        admin.wait_for_function("db.auftraege.find(a=>a.id===1).status==='fertig'")
        mech.context.close()

        # Erst die separate Bestätigung des Wechsels bucht die Sommerräder ein.
        mech = session('pascal')
        start(mech, 2)
        mech.locator('.mfs-complete-btn').click()
        change = mech.locator('#rw-dialog')
        change.locator('#rw-mounted').select_option('winter')
        expect(change.locator('#rw-scan')).to_be_hidden()
        change.locator('#rw-store').select_option('sommer')
        expect(change.locator('#rw-id')).to_have_value('8')
        change.locator('#rw-slot').fill('A-01')
        change.locator('#rw-extra #rw-scan').click()
        known_set(mech, ['1824', '1924', '', ''])
        profiles = ['2', '2.5', '5', '6']
        apply_scan(mech, profiles, 'front')
        mech.once('dialog', lambda d: d.dismiss())
        change.locator('#rw-id').select_option('new')
        expect(change.locator('#rw-id')).to_have_value('8')
        expect(change.locator('#rw-slot')).to_have_value('A-01')
        expect(change.locator('#rw-axis')).to_have_value('front')
        expect(change.locator('[name=rw-replace][value=yes]')).to_be_checked()
        for corner, mm in zip(corners, profiles):
            assert change.locator('#rw-' + corner.lower()).input_value().replace(',', '.') == mm
        change.locator('#rw-review').click()
        expect(change.locator('#rw-summary')).to_contain_text('A-01')
        assert writes == [1] and admin.evaluate('loadReifenlager()') == original + [mounted]
        assert admin.evaluate("db.auftraege.find(a=>a.id===2).status==='in_arbeit'")
        change.locator('#rw-confirm').click()
        expect(change).to_be_hidden()
        admin.wait_for_function("db.auftraege.find(a=>a.id===2).status==='fertig' && loadReifenlager().length===3")
        admin.reload()
        admin.wait_for_function(ready)
        stock = admin.evaluate('loadReifenlager()')
        stored, = [r for r in stock if r['fahrzeugId'] == 2]
        assert stored['status'] == 'eingelagert' and stored['saison'] == 'sommer' and stored['regal'] == 'A-01'
        assert stored['id'] == 8 and stored['einlagerungsNr'] == '1002' and admin.evaluate('loadRlCounter()') == 1003
        check_saved(stored, profiles, 'front')
        assert admin.evaluate('db.auftraege.filter(a=>a.id>2)') == initial
        assert [r for r in stock if r['fahrzeugId'] != 2] == [original[0], mounted]
        assert not mech.evaluate('loadReifenlager().length')
        # Eine spätere Platzänderung darf die bestätigten Achsdaten nicht entfernen.
        admin.evaluate('openRlModal(8)')
        admin.locator('#rl-regal').select_option('')
        admin.locator('#rl-regal-manuell').fill('Nord-17')
        admin.locator('#btn-rl-save').click()
        admin.wait_for_function("loadReifenlager().find(r=>r.id===8)?.regal==='Nord-17'")
        check_saved(admin.evaluate('loadReifenlager().find(r=>r.id===8)'), profiles, 'front')
        assert writes == [1, 2] and not errors, (writes, errors)
        browser.close()
        print('OK · Reifenscanner, simulierte Kamera und OCR, manuelle Prüfung, Abbruch, Mischbereifung, bekannter Satz, Einlagerung, 390 und 1440 px')
finally:
    server.terminate()
    server.wait(timeout=10)
