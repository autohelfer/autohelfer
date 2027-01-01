"""Zwei unabhängige Sitzungen, echte SQL-Funktionen und künstliche Ausweise."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path
from uuid import uuid4

import fitz
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
errors, external, saves = [], [], []
try:
    first = server.stdout.readline()
    if not first:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(first)['port']) + '/'
    sdk = urllib.request.urlopen(base + '__test/sdk.js').read()
    seed = json.load(urllib.request.urlopen(base + '__test/seed'))
    data = seed['data']
    data['auftraege'] = []
    data['fahrzeuge'][0].update(versicherung='AXA', treibstoff='Unverändert', vin='WVWZZZ1KZBW123456')
    data['kunden'][0].update(strasse='Teststrasse 1')
    req = urllib.request.Request(base + '__test/rpc', headers={
        'content-type': 'application/json', 'x-test-user': seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import', args=dict(p_data=data, p_request_id=str(uuid4())))).encode())
    assert not json.load(urllib.request.urlopen(req)).get('error')
    with fitz.open() as src:
        doc = src.new_page(width=740, height=410)
        for i, text in enumerate(['Testausweis', 'Meier Sandra', 'Musterweg 4', '09 Versicherung Mobiliar',
                                  '15 Kontrollschild BL 123450', '23 Fahrgestellnummer WVWZZZ1KZBW123456']):
            doc.insert_text((40, 60 + i * 54), text, fontsize=22)
        photo = dict(name='ausweis.jpg', mimeType='image/jpeg', buffer=doc.get_pixmap().tobytes('jpeg'))
        pdf = dict(name='ausweis.pdf', mimeType='application/pdf', buffer=src.tobytes())
    known = dict(kennzeichen='BL123450', vin='WVWZZZ1KZBW123456', versicherung='Mobiliar',
                 halter_nachname='Meier', halter_vorname='Sandra', halter_strasse='Musterweg 4',
                 treibstoff='Nicht übernehmen', marke='VW', modell='Golf')
    new = dict(halter_vorname='Mia', halter_nachname='Beispiel', kennzeichen='BL909998',
               marke='Opel', versicherung='Helvetia', stammnummer='345.123.998')
    network = {'interrupt': False}

    def isolate(route):
        request = route.request
        # WebKit meldet auch rein lokale Blob-Bilder an das Testnetz.
        if request.url.startswith('blob:' + base):
            return route.continue_()
        if request.url.startswith(base):
            if request.url.endswith('/__test/rpc'):
                args = request.post_data_json
                if args['name'] == 'ah_registration' and args['args']['p_action'] == 'save':
                    saves.append(args['args']['p_request_id'])
                    if network['interrupt']:
                        network['interrupt'] = False
                        assert not route.fetch().json().get('error')
                        return route.abort()
            return route.continue_()
        if request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        if request.is_navigation_request() or request.resource_type in ('xhr', 'fetch'):
            external.append(request.url.split('?')[0])
        route.abort()

    with sync_playwright() as pw:
        browser = (pw.webkit.launch(executable_path=os.getenv('WEBKIT_PATH')) if os.getenv('REG_WEBKIT') else
                   pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                      args=['--no-sandbox', '--disable-background-networking']))

        def session(user, width, suffix=''):
            ctx = browser.new_context(viewport={'width': width, 'height': 850}, locale='de-CH',
                                      timezone_id='Europe/Zurich', service_workers='block', reduced_motion='reduce',
                                      is_mobile=width < 500, has_touch=width < 500)
            ctx.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(seed['users'][user]) + ');')
            ctx.route('**/*', isolate)
            ctx.route_web_socket('**/*', lambda ws: ws.close())
            p = ctx.new_page()
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.set_default_timeout(15000)
            p.goto(base + suffix)
            p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
            return p

        page = session('admin', 1440)
        # Die echte Bilderkennung wird separat mit Foto und PDF geprüft.
        page.evaluate("""raw=>{window.scanResult=raw;ahRegistrationOCR.recognize=async ()=>window.scanResult}""", known)
        dialog = page.locator('#reg-dialog')

        def btn(key, p=page):
            return p.locator('#reg-dialog [data-reg="'+key+'"]')

        def layout(p=page):
            for width in [320, 390, 820, 1440]:
                p.set_viewport_size({'width': width, 'height': 820})
                for theme in ['dark', 'light']:
                    p.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
                    assert p.locator('#reg-dialog').evaluate("""d=>d.scrollWidth<=d.clientWidth+1 &&
                        Array.from(d.querySelectorAll('button,input,select')).every(e=>{
                          const r=e.getBoundingClientRect();return !r.width || r.right<=innerWidth+1 && r.left>=-1
                        })"""), (width, theme)
                shots = os.environ.get('REG_SHOTS')
                if shots and width in (390, 1440):
                    p.screenshot(path=str(Path(shots) / (str(len(saves))+'-'+str(width)+'.png')))

        def archive():
            page.evaluate('showFahrzeugDetail(1)')
            page.locator('[data-reg-entry="archive"]').click()
            expect(btn('home')).to_be_visible()

        page.evaluate("openModal('kunde')")
        page.locator('[data-reg-form="kunde"]').click()
        btn('pair').click()
        expect(page.locator('#reg-qr img')).to_be_visible()
        code = page.locator('#reg-digits').inner_text()
        assert len(code) == 6
        layout()
        phone = session('admin', 390, '#ausweis='+code+'&modus=standard')
        expect(phone.locator('#reg-code')).to_have_value(code)
        assert '#ausweis' not in phone.url
        phone.locator('#reg-camera').set_input_files(photo)
        expect(btn('send', phone)).to_be_visible()
        expect(phone.locator('[data-quality]')).to_contain_text('Bildpunkte')
        btn('send', phone).click()
        expect(phone.locator('#reg-title')).to_have_text('Foto übergeben')
        phone.get_by_role('button', name='Fertig').click()
        expect(page.locator('#reg-field-versicherung')).to_have_value('Mobiliar', timeout=20000)
        assert not saves
        expect(dialog.locator('[data-quality]')).to_contain_text('Bildpunkte')
        expect(dialog.locator('details #reg-field-vin')).to_have_count(1)
        expect(dialog.locator('.reg-diff #reg-field-versicherung')).to_have_count(1)
        expect(page.locator('#reg-field-treibstoff')).to_have_value('')
        expect(dialog.get_by_role('checkbox', name='Treibstoff / Antrieb übernehmen')).not_to_be_checked()
        expect(dialog).to_contain_text('Bisher · AXA')
        layout()
        btn('zoom').click()
        expect(btn('save')).not_to_be_visible()
        btn('zoom').click()
        insurance = dialog.get_by_role('checkbox', name='Versicherung', exact=False)
        expect(insurance).not_to_be_checked()
        insurance.check()
        page.locator('#reg-keep').uncheck()
        btn('compare').click()
        expect(page.locator('#reg-alert')).to_contain_text('neu geprüft')
        expect(page.locator('#reg-keep')).not_to_be_checked()
        page.locator('#reg-keep').check()
        insurance.check()
        network['interrupt'] = True
        btn('save').click()
        expect(btn('save')).to_have_text('Bestätigung erneut abrufen', timeout=20000)
        btn('save').click()
        expect(dialog).not_to_be_visible()
        assert len(saves) == 2 and saves[0] == saves[1]
        car = page.evaluate('db.fahrzeuge[0]')
        assert car['versicherung'] == 'Mobiliar' and car['treibstoff'] == 'Unverändert'
        assert page.evaluate('db.kunden[0].strasse') == 'Teststrasse 1'
        assert len(page.evaluate('db.fahrzeuge')) == 4
        archive()
        expect(dialog.locator('.reg-row')).to_have_count(1)
        btn('doc-0').click()
        expect(btn('print')).to_be_visible()
        with page.expect_download() as dl:
            btn('download').click()
        assert dl.value.path().read_bytes() == photo['buffer']
        btn('archive').click()
        btn('home').click()
        page.evaluate('window.scanResult={}')
        page.locator('#reg-upload').set_input_files(pdf)
        expect(dialog).to_contain_text('Keine Angaben erkannt')
        expect(btn('zoom')).to_be_visible()
        btn('save').click()
        expect(dialog).not_to_be_visible()
        archive()
        expect(dialog.locator('.reg-row')).to_have_count(2)
        expect(btn('doc-1')).to_contain_text('Früher')
        btn('doc-0').click()
        with page.expect_download() as dl:
            btn('download').click()
        assert dl.value.path().read_bytes() == pdf['buffer']
        btn('close').click()
        # Firma und Privatperson lassen sich nicht über die Adresse vermischen.
        page.evaluate("openModal('fahrzeug',1)")
        page.locator('[data-reg-form="fahrzeug"]').click()
        page.evaluate("window.scanResult={halter_firma:'Beispiel AG',halter_strasse:'Testplatz 7',vin:'WVWZZZ1KZBW123456'}")
        page.locator('#reg-upload').set_input_files(photo)
        expect(page.locator('#reg-mismatch')).to_be_visible()
        expect(dialog.get_by_role('checkbox', name='Firma übernehmen')).not_to_be_checked()
        btn('save').click()
        expect(page.locator('#reg-alert')).to_contain_text('Halterangaben')
        page.once('dialog', lambda d: d.accept())
        btn('close').click()
        page.evaluate("closeModal('fahrzeug');openModal('fahrzeug',2)")
        page.locator('#f-km').fill('23000')
        page.locator('[data-reg-form="fahrzeug"]').click()
        page.evaluate('raw=>window.scanResult=raw', known)
        page.locator('#reg-upload').set_input_files(photo)
        btn('save').click()
        expect(page.locator('#reg-alert')).to_contain_text('Fahrzeugidentität')
        page.once('dialog', lambda d: d.accept())
        btn('close').click()
        expect(page.locator('#f-km')).to_have_value('23000')
        page.evaluate("closeModal('fahrzeug');stOpen()")
        page.locator('[data-reg-entry="quick"]').click()
        page.evaluate('raw=>window.scanResult=raw',dict(known,uncertain=['vin','modell'],modell='Golf TDI'))
        page.locator('#reg-upload').set_input_files(photo)
        expect(dialog).to_contain_text('Fahrzeugnummer unsicher')
        expect(dialog.locator('#reg-choice-vehicle .reg-target')).to_contain_text('Neues Fahrzeug')
        expect(dialog.get_by_role('checkbox',name='Fahrgestellnummer übernehmen')).not_to_be_checked()
        expect(dialog.locator('#reg-field-treibstoff')).to_have_value('')
        dialog.get_by_role('checkbox',name='Modell übernehmen').check()
        expect(dialog.locator('#reg-field-treibstoff')).to_have_value('diesel')
        expect(dialog.get_by_role('checkbox',name='Treibstoff / Antrieb übernehmen')).not_to_be_checked()
        page.once('dialog',lambda d:d.accept())
        btn('close').click()
        page.evaluate('raw=>window.scanResult=raw',known)
        page.locator('[data-reg-entry="quick"]').click()
        page.locator('#reg-upload').set_input_files(photo)
        btn('choose-vehicle').click()
        dialog.get_by_text('+ Neues Fahrzeug', exact=True).click()
        dialog.get_by_role('checkbox', name='Fahrgestellnummer übernehmen').uncheck()
        page.locator('#reg-field-kennzeichen').fill('BL544333')
        btn('save').click()
        expect(page.locator('#reg-alert')).to_contain_text('Fahrzeugidentität')
        page.once('dialog', lambda d: d.accept())
        btn('close').click()
        assert len(saves) == 3
        page.locator('[data-reg-entry="quick"]').click()
        page.evaluate('raw=>window.scanResult=raw', dict(new,uncertain=['versicherung']))
        page.locator('#reg-camera').set_input_files(photo)
        expect(dialog.locator('.reg-attention #reg-field-versicherung')).to_be_visible()
        expect(dialog.locator('.reg-attention #reg-field-vin')).to_be_visible()
        expect(insurance).not_to_be_checked()
        expect(dialog).to_contain_text('Unsicher')
        layout()
        insurance.check()
        expect(dialog.locator('.reg-attention #reg-field-versicherung')).to_have_count(0)
        page.locator('#reg-field-treibstoff').select_option('benzin')
        btn('save').click()
        expect(dialog).not_to_be_visible()
        assert page.evaluate("""()=>_st.step===1&&db.auftraege.length===0&&db.kunden.length===2&&
          db.kunden.at(-1).id===_st.kundeId&&db.fahrzeuge.at(-1).id===_st.fahrzeugId&&
          db.fahrzeuge.at(-1).versicherung==='Helvetia'&&db.fahrzeuge.at(-1).treibstoff==='benzin'""")
        page.evaluate("stClose();openModal('kunde')")
        page.locator('#k-mobile').fill('790000000')
        page.locator('[data-reg-form="kunde"]').click()
        page.locator('#reg-upload').set_input_files(photo)
        btn('save').click()
        expect(dialog).not_to_be_visible()
        expect(page.locator('#k-mobile')).to_have_value('790000000')
        assert page.evaluate('db.kunden.length===2')
        page.evaluate("closeModal('kunde');openModal('fahrzeug')")
        page.locator('[data-reg-form="fahrzeug"]').click()
        btn('phone').click()
        page.locator('#reg-code').fill(code)
        page.locator('#reg-camera').set_input_files(photo)
        btn('send').click()
        expect(page.locator('#reg-alert')).to_contain_text('Code nicht verfügbar')
        page.evaluate('ahSyncDisconnect()')
        expect(dialog).to_have_count(0)
        mech = session('pascal', 390)
        mech.evaluate("ahRegistration.open('archive',1)")
        assert not mech.locator('#reg-dialog').count()
        assert not errors and not external, (errors, external)
        print('OK · QR, zwei Geräte simuliert, erneuter Abruf, Originale, PDF, Zuordnung, Schnelltermin, Zugriff und 4 Breiten')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=15)
