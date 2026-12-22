"""Portalzugriffe im Auftrag. Browser und Zwischenablage bleiben vollständig lokal."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
vin = 'WVWZZZ1KZ6W000001'
article = '001258'
portal = 'https://portal.auteon.com/'
catalog = 'https://www.partslink24.com/'
mobile = 'https://m.partslink24.com/'
requests, errors = [], []


def offline(route):
    req = route.request
    if req.url.startswith(base + '/'):
        return route.continue_()
    if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    if req.is_navigation_request() or 'partslink24.com' in req.url or 'auteon.com' in req.url:
        requests.append((req.url, req.method, req.post_data, req.headers.get('referer')))
        return route.fulfill(content_type='text/html', body='<title>Lokaler Portaltest</title>')
    return route.abort()


def session(user, width, height, seed=False):
    ctx = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH',
                              timezone_id='Europe/Zurich', service_workers='block',
                              is_mobile=width < 1000, has_touch=width < 1000, reduced_motion='reduce')
    ctx.route('**/*', offline)
    setup = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if seed:
        setup += "localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(data)) + ");"
        setup += "localStorage.setItem('ah_mitarbeiter'," + json.dumps(json.dumps(data['mitarbeiter'])) + ");"
    ctx.add_init_script("if(location.origin===" + json.dumps(base) + "){" + setup + """
      window.writes=[];
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{
        window.writes.push(value);
        if(window.deny)throw new DOMException('Test','NotAllowedError');
      }}});
    }""")
    page = ctx.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(base)
    if seed:
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && !AH_SYNC.outbox.length")
    return page


def launch(page, key, url, expected, part=None):
    button = page.locator(f'#ah-sheet [data-sheet="{key}"]')
    if part is not None:
        button = button.filter(has_text=part)
    snapshot = page.evaluate('db.auftraege[0]')
    assert not requests, requests
    page.evaluate('window.writes=[]')
    with page.context.expect_page(timeout=5000) as opened:
        button.click()
    popup = opened.value
    popup.wait_for_load_state()
    assert requests == [(url, 'GET', None, None)], requests
    requests.clear()
    assert popup.url == url and popup.evaluate('window.opener===null')
    popup.close()
    assert page.evaluate('window.writes') == expected
    assert page.evaluate('db.auftraege[0]') == snapshot
    expect(page.locator('#ah-sheet')).to_be_visible()


def check_layout(page, width):
    sheet = page.locator('#ah-sheet')
    for theme in ['light', 'dark']:
        page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
        for key in ['partslink24', 'auteon', 'auteon-part']:
            buttons = sheet.locator(f'[data-sheet="{key}"]')
            expect(buttons).to_have_count(2 if key == 'auteon-part' else 1)
            button = buttons.first
            expect(button).to_be_visible()
            assert button.evaluate("""b=>{
              const r=b.getBoundingClientRect();
              return r.left>=0 && r.right<=innerWidth+1 && r.height>=44 &&
                b.scrollWidth<=b.clientWidth+1 && b.scrollHeight<=b.clientHeight+1
            }"""), (width, theme, key)
        assert sheet.locator('.ahs-body').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        if artifacts := os.environ.get('TEST_ARTIFACT_DIR'):
            Path(artifacts).mkdir(parents=True, exist_ok=True)
            sheet.screenshot(path=str(Path(artifacts) / f'teilezugriff-{width}-{theme}.png'))


server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, text=True)
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    data['fahrzeuge'][0]['vin'] = vin
    # Eine Arbeitsposition darf die Zuordnung der Materialzeilen nicht verschieben.
    data['auftraege'][0]['positionen'] = [dict(typ='arbeit', beschreibung='Kontrolle', menge=1, preis=15)]
    data['auftraege'][0]['material'] = [
        dict(typ='material', artNr=article, beschreibung='Bremsscheibe', menge=2, preis=85),
        dict(typ='material', artNr='002111', beschreibung='Beläge', menge=1, preis=45, bestellStatus='bestellt')
    ]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox', '--disable-background-networking'])
        for width, height in [(390, 844), (320, 568), (375, 667), (820, 1180), (1440, 900)]:
            admin = session('admin', width, height, seed=width == 390)
            admin.evaluate('ahSheet.open(1)')
            check_layout(admin, width)
            target = mobile if width < 640 else catalog
            assert not admin.evaluate('window.writes')
            launch(admin, 'partslink24', target, [vin])
            launch(admin, 'auteon', portal, [article])
            launch(admin, 'auteon-part', portal, ['002111'], part='002111')
            if width == 390:
                admin.evaluate('window.deny=true')
                launch(admin, 'partslink24', target, [vin])
                fallback = admin.locator('#ah-sheet .ahp-copy-fallback input[readonly]')
                expect(fallback).to_be_visible()
                expect(fallback).to_have_value(vin)
                launch(admin, 'auteon-part', portal, [article], part=article)
                expect(fallback).to_have_value(article)
                admin.evaluate('window.deny=false')
            if width == 1440:
                # Lokale Abweichungen werden nie an den Testserver geschrieben.
                admin.evaluate('db.fahrzeuge[1].vin=db.fahrzeuge[0].vin;ahSheet.open(1)')
                launch(admin, 'partslink24', target, [])
                admin.evaluate("db.fahrzeuge[1].vin=''")
                for table in ('kunden','fahrzeuge'):
                    admin.evaluate('t=>{db[t].push({...db[t][0],vin:""});ahSheet.open(1)}',table)
                    expect(admin.locator('[data-sheet=partslink24]')).to_contain_text('ohne VIN')
                    launch(admin, 'partslink24', target, [])
                    admin.evaluate('t=>{db[t].pop()}',table)
                for change in [dict(vin=''), dict(vin=vin[:-1]), dict(vin=vin[:-1] + 'I'),
                               dict(vin=vin, kundeId=99)]:
                    admin.evaluate('change=>{Object.assign(db.fahrzeuge[0],change);ahSheet.open(1)}', change)
                    launch(admin, 'partslink24', target, [])
                admin.evaluate('db.fahrzeuge[0].kundeId=1;db.auftraege[0].material[1].bestellStatus="offen";ahSheet.open(1)')
                expect(admin.locator('[data-sheet=auteon]')).to_contain_text('VIN kopieren')
                launch(admin, 'auteon', portal, [vin])
                launch(admin, 'auteon-part', portal, [article], part=article)
                launch(admin, 'auteon-part', portal, ['002111'], part='002111')
                admin.evaluate('db.auftraege[0].material=[];ahSheet.open(1)')
                expect(admin.locator('[data-sheet=auteon]')).to_contain_text('VIN kopieren')
                launch(admin, 'auteon', portal, [vin])
                admin.evaluate("db.fahrzeuge[0].vin='';ahSheet.open(1)")
                expect(admin.locator('[data-sheet=auteon]')).to_contain_text('Nur Portal')
                launch(admin, 'auteon', portal, [])
            admin.context.close()
            print(f'OK · {width} px · Portal, Zwischenablage, unveränderter Auftrag, Hell und Dunkel')
        mechanic = session('pascal', 390, 844)
        mechanic.evaluate('ahSheet.open(1)')
        expect(mechanic.locator('[data-sheet="partslink24"],[data-sheet="auteon"]')).to_have_count(0)
        assert not requests and not errors, (requests, errors)
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
