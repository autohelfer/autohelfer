"""AUTEON-Import mit synthetischen Exportdateien, lokalem Server und isolierten Browsern."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
errors = []
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && !AH_SYNC.outbox.length && !AH_SYNC.conflict"
vin = 'WVWZZZ1KZ6W000001'
items = ('Teilenummer;Bezeichnung;Menge;VK netto;EK;Lieferant;Währung\r\n'
         '001258;"Öl; Filter";2;27,50;13,77;Händler Nord;CHF\r\n'
         '00 1258;"Öl; Filter";2;27,50;13,77;Händler Nord;CHF\r\n'
         'B27;Bremsbeläge;1;80.00;42.11;Händler Süd;CHF')
pl24 = ('Pos;Marke;Teilenummer;Bezeichnung;Rabatt;UPE;Menge;Gesamtpreis\r\n'
        '1;Test;004 502;Luftfilter;10;125.32;2;155.71')


def isolate(route):
    req = route.request
    if req.url.startswith(base + '/'):
        return route.continue_()
    if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    if req.method != 'GET' or req.is_navigation_request() or req.resource_type in ('xhr', 'fetch'):
        errors.append('Unerwarteter externer Zugriff auf ' + req.url.split('?')[0])
    return route.abort()


def session(user, width, height, seed=False):
    context = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH',
                                  timezone_id='Europe/Zurich', service_workers='block',
                                  is_mobile=width < 1000, has_touch=width < 1000, reduced_motion='reduce')
    context.route('**/*', isolate)
    setup = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if seed:
        setup += "if(!localStorage.getItem('autohelfer_v4')){"
        setup += "localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(data)) + ");"
        setup += "localStorage.setItem('ah_mitarbeiter'," + json.dumps(json.dumps(data['mitarbeiter'])) + ");}"
    context.add_init_script(setup)
    page = context.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    if seed:
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function(ready)
    return page


def show_import(page):
    page.evaluate('ahSheet.open(1)')
    toggle = page.locator('#ah-sheet .ahs-extra > summary')
    if page.viewport_size['width'] < 600:
        page.locator('#ah-sheet [data-sheet=import-quick]').click()
    else:
        if not toggle.evaluate('e=>e.parentElement.open'):
            toggle.click()
        page.locator('#ah-sheet [data-sheet=auteon-import]').click()
    panel = page.locator('#ah-parts')
    expect(panel).to_be_visible()
    return panel


def upload(panel, text):
    panel.locator('#ahp-file').set_input_files(dict(
        name='auteon.csv', mimeType='text/csv', buffer=text.encode('utf-8-sig')))


def inspect_layout(page, panel):
    width = page.viewport_size['width']
    for theme in ('light', 'dark'):
        page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
        issues = panel.evaluate("""p=>[p,...p.querySelectorAll('.ahp-part,input,select,button')]
            .filter(e=>{
                const r=e.getBoundingClientRect();
                return r.width && r.height && (r.left < -1 || r.right>innerWidth+1 ||
                    (e.matches('dialog, .ahp-part, button') && e.scrollWidth>e.clientWidth+1));
            }).map(e=>[e.id,e.className,e.clientWidth,e.scrollWidth])""")
        assert not issues, (width, theme, issues)
        if artifacts := os.environ.get('TEST_ARTIFACT_DIR'):
            Path(artifacts).mkdir(exist_ok=True, parents=True)
            panel.locator('.ahp-part').first.scroll_into_view_if_needed()
            page.screenshot(path=str(Path(artifacts) / f'auteon-{width}-{theme}.png'))


def assert_unchanged(page, count):
    assert page.evaluate("db.auftraege[0].material.length") == count
    assert page.evaluate("db.rechnungen.length===0 && !AH_SYNC.outbox.length")


def check_lines(page, count):
    page.wait_for_function(ready + f' && db.auftraege[0].material.length==={count}')
    lines = page.evaluate('db.auftraege[0].material')
    assert all(line['bestellStatus'] == 'offen' and line['typ'] == 'material' for line in lines)
    assert all(key not in json.dumps(lines) for key in ('13.77', '42.11', '155.71', '125.32', 'EK', 'UPE'))
    assert all(line['artNr'].replace(' ', '') != '001258' for line in lines[1:])
    assert page.evaluate("db.rechnungen.length===0 && !db.auftraege[0].teileLogistik?.['material:0']")
    return lines


server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, text=True)
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    data['fahrzeuge'][0]['vin'] = vin
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox', '--disable-background-networking'])
        admin = session('admin', 390, 844, seed=True)
        mechanic = session('pascal', 390, 844)
        mechanic.evaluate("ahSheet.open(1)")
        expect(mechanic.locator('[data-sheet=auteon-import]')).to_have_count(0)
        expect(mechanic.locator('#ah-parts')).to_be_hidden()

        panel = show_import(admin)
        upload(panel, items)
        rows = panel.locator('.ahp-part')
        expect(rows).to_have_count(2)
        expect(panel.locator('.ahp-pick:checked')).to_have_count(0)
        inspect_layout(admin, panel)
        ok = panel.locator('#ahp-ok')
        add = panel.locator('#ahp-add')
        rows.first.locator('.ahp-pick').check()
        expect(panel.locator('#ahp-total')).to_contain_text('55.00')
        expect(ok).not_to_be_checked()
        if add.is_enabled():
            add.click()
        assert_unchanged(admin, 0)
        rows.last.locator('.ahp-pick').check()
        expect(panel.locator('#ahp-total')).to_contain_text('135.00')
        ok.check()
        add.click()
        expect(panel).to_be_hidden()
        lines = check_lines(mechanic, 2)
        assert [(p['artNr'], p['lieferant'], p['menge'], p['preis']) for p in lines] == [
            ('001258', 'Händler Nord', 2, 27.5), ('B27', 'Händler Süd', 1, 80)]
        assert lines[0]['beschreibung'] == 'Öl; Filter'
        admin.context.close()

        admin = session('admin', 820, 1180)
        panel = show_import(admin)
        upload(panel, pl24)
        rows = panel.locator('.ahp-part')
        expect(rows).to_have_count(1)
        price = rows.locator('.ahp-price')
        expect(price).to_have_value('')
        panel.locator('#ahp-name').fill('Testlieferant')
        inspect_layout(admin, panel)
        rows.locator('.ahp-pick').check()
        ok = panel.locator('#ahp-ok')
        ok.check()
        panel.locator('#ahp-add').click()
        expect(panel.locator('[role=status]')).to_contain_text('Netto-VK')
        assert_unchanged(admin, 2)
        panel.locator('[data-upe]').click()
        expect(price).to_have_value('125.32')
        expect(ok).not_to_be_checked()
        expect(panel.locator('#ahp-total')).to_contain_text('250.64')
        price.fill('92,50')
        expect(ok).not_to_be_checked()
        expect(panel.locator('#ahp-total')).to_contain_text('185.00')
        ok.check()
        price.fill('95')
        expect(ok).not_to_be_checked()
        expect(panel.locator('#ahp-total')).to_contain_text('190.00')
        assert_unchanged(admin, 2)
        ok.check()
        panel.locator('#ahp-add').click()
        expect(panel).to_be_hidden()
        last = check_lines(mechanic, 3)[2]
        assert last['artNr'].replace(' ', '') == '004502' and last['lieferant'] == 'Testlieferant'
        assert last['preis'] == 95 and last['menge'] == 2 and last['zwischensumme'] == 190
        admin.context.close()

        admin = session('admin', 1440, 900)
        check_lines(admin, 3)
        panel = show_import(admin)
        upload(panel, items + '\r\n00034;Schraube;8;2.50;0.50;Händler Süd;CHF')
        rows = panel.locator('.ahp-part')
        expect(rows).to_have_count(1)
        expect(rows).to_contain_text('Schraube')
        inspect_layout(admin, panel)
        upload(panel, 'VIN;Teilenummer;Bezeichnung;Menge;VK netto;Lieferant;Währung\n'
                      'WVWZZZ1KZ6W000002;00044;Spiegel;1;23;Fremdhändler;CHF')
        expect(panel.locator('[role=status]')).to_contain_text('VIN')
        expect(rows).to_have_count(0)
        upload(panel, items.replace('CHF', 'EUR'))
        expect(panel.locator('[role=status]')).to_contain_text('Fremdwährung')
        expect(rows).to_have_count(0)
        upload(panel, 'Teilenummer;Bezeichnung;Menge;VK netto;Lieferant\n'
                      '00045;Spiegel;1;55;Nord\n00 045;Spiegel;1;65;Süd')
        expect(panel.locator('[role=status]')).to_contain_text('Zuordnung prüfen')
        expect(rows).to_have_count(0)
        expect(panel.locator('#ahp-add')).to_have_count(0)
        assert_unchanged(admin, 3)
        # Ein anderes Gerät ergänzt Material zwischen Vorschau und Übernahme.
        upload(panel, items + '\r\n00034;Schraube;8;2.50;0.50;Händler Süd;CHF')
        rows.locator('.ahp-pick').check()
        panel.locator('#ahp-ok').check()
        second = session('admin', 1440, 900)
        other = show_import(second)
        upload(other, items + '\r\n00046;Wischer;1;22;12;Händler Nord;CHF')
        other.locator('.ahp-pick').check()
        other.locator('#ahp-ok').check()
        other.locator('#ahp-add').click()
        expect(other).to_be_hidden()
        panel.locator('#ahp-add').click()
        expect(panel.locator('[role=status]')).to_contain_text('nicht bestätigt')
        last = check_lines(admin, 4)
        assert last[-1]['artNr'] == '00046'
        assert not errors, errors
        print('OK · AUTEON und PL24 mit Testdateien, Lieferanten, Netto-VK, VIN, Dubletten, Rollen und 3 Breiten')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
