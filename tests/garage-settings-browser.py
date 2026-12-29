"""Gemeinsame Garageneinstellungen mit echten lokalen SQL-Funktionen und isolierten Browsern."""
import json
import os
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
errors, external, changes, readers = [], [], [], []
iban = 'CH9300762011623852957'
qr_iban = 'CH4431999123000889012'
logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
ready = """typeof AH_SYNC!=='undefined' && AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
           !AH_SYNC.outbox.length && !AH_SYNC.error && !AH_SYNC.conflict && !ahBills.busy"""


def local_only(route):
    request = route.request
    if request.url == base + '/__test/rpc':
        rpc = request.post_data_json
        if rpc['name'] == 'ah_garage_settings':
            readers.append(request.headers.get('x-test-user'))
            if rpc['args'].get('p_change'):
                changes.append(rpc['args'])
    if request.url.startswith(base + '/'):
        return route.continue_()
    if request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    if request.method != 'GET' or request.resource_type in ('xhr', 'fetch', 'document'):
        external.append(request.url)
    return route.abort()


def open_settings(page, rev):
    page.wait_for_function(ready)
    wait_revision(page, rev)
    page.evaluate("showPage('einstellungen')")
    expect(page.locator('#ah-settings-sync')).to_be_visible()
    expect(page.locator('#fd-name')).to_be_visible()


def wait_revision(page, rev):
    page.wait_for_function('rev=>ahSettings.rev===rev', arg=rev, polling=100)


def device(label, width, height, rev):
    context = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH',
                                  timezone_id='Europe/Zurich', is_mobile=width < 1000, has_touch=width < 1000,
                                  reduced_motion='reduce', service_workers='block')
    seed = dict(user=users['admin'], firma=dict(name=label, rechtsform='GmbH', zusatz='privat-' + label),
                garage=dict(name=label, wallee_space_id='privat-' + label, logo=logo, iban=iban))
    context.add_init_script("""(seed=>{
      if(!sessionStorage.getItem('test-user'))sessionStorage.setItem('test-user',seed.user);
      if(!localStorage.getItem('firma')){
        localStorage.setItem('firma',JSON.stringify(seed.firma));
        localStorage.setItem('ah_garage_settings',JSON.stringify(seed.garage));
        localStorage.setItem('ah_ocr_key','privat-API');
      }
    })(""" + json.dumps(seed) + ");")
    context.route('**/*', local_only)
    page = context.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(base)
    open_settings(page, rev)
    return page


def layout(page):
    issues = page.locator('#ah-settings-sync').evaluate("""panel=>{
        const issues=[];
        for(const el of [panel,...panel.querySelectorAll('summary, details, button, p, li, [role=status]')]){
            const r=el.getBoundingClientRect();
            if(!r.width||!r.height)continue;
            if(r.left < -1 || r.right > innerWidth+1 || (el.clientWidth && el.scrollWidth > el.clientWidth+2))
                issues.push([el.id||el.tagName,el.scrollWidth,el.clientWidth,r.left,r.right]);
        }
        return issues;
    }""")
    assert not issues, (page.viewport_size, issues)


def check_shared(page, label):
    expect(page.locator('#fd-name')).to_have_value('Aare AG')
    expect(page.locator('#fd-m2-geb')).to_have_value('25')
    expect(page.locator('#g-name')).to_have_value('Garage am Fluss')
    expect(page.locator('#g-stundenansatz')).to_have_value('185')
    expect(page.locator('#g-wallee-space')).to_have_value('privat-' + label)
    assert page.evaluate("FIRMA.mahnung2_gebuehr===25 && GARAGE.stundenansatz===185")
    assert page.evaluate('GARAGE.logo') == logo


def synchronise(pc, phone):
    expect(pc.locator('#fd-name')).to_have_value('Büro GmbH')
    expect(phone.locator('#fd-name')).to_have_value('Mobil GmbH')
    previous_header = phone.locator('#g-name').input_value()
    assert not changes, 'Keine automatische Übernahme lokaler Daten'
    pc.locator('#fd-name').fill('Aare AG')
    pc.locator('#fd-m2-geb').fill('25')
    pc.locator('#btn-firma-save').click()
    wait_revision(pc, 1)
    wait_revision(phone, 1)
    expect(phone.locator('#fd-m2-geb')).to_have_value('25')
    expect(phone.locator('#g-name')).to_have_value(previous_header)
    assert set(changes[0]['p_change']) == {'f'}

    pc.locator('#g-name').fill('Garage am Fluss')
    pc.locator('#g-stundenansatz').fill('185')
    pc.locator('#g-wallee-link').fill('https://example.test/privat-zahlung')
    expect(pc.locator('#apikey-input, #settings-ki, [data-setting="ki"]')).to_have_count(0)
    assert pc.evaluate("localStorage.getItem('ah_ocr_key')===null")
    pc.locator('#btn-garage-save').click()
    expect(pc.locator('#confirm-msg')).to_contain_text(iban[-4:])
    pc.locator('#confirm-ok').click()
    wait_revision(pc, 2)
    wait_revision(phone, 2)
    check_shared(phone, 'Mobil')
    assert set(changes[1]['p_change']) == {'g'}
    expect(phone.locator('#g-wallee-link')).to_have_value('')
    phone.reload()
    open_settings(phone, 2)
    check_shared(phone, 'Mobil')
    pc.reload()
    open_settings(pc, 2)
    check_shared(pc, 'Büro')
    expect(pc.locator('#g-wallee-link')).to_have_value('https://example.test/privat-zahlung')
    assert len(changes) == 2
    print('Getrennte Übernahme, Abgleich und Neustart zweier Geräte geprüft.', flush=True)


def conflict(pc, phone):
    phone.locator('#fd-m2-geb').fill('45')
    pc.locator('#fd-m2-geb').fill('35')
    pc.locator('#btn-firma-save').click()
    wait_revision(pc, 3)
    phone.evaluate('ahSettings.refresh()')
    expect(phone.locator('#ah-settings-reload')).to_be_visible()
    expect(phone.locator('#fd-m2-geb')).to_have_value('45')
    layout(phone)
    phone.locator('#ah-settings-reload').click()
    expect(phone.locator('#fd-m2-geb')).to_have_value('35')
    wait_revision(phone, 3)
    assert len(changes) == 3, 'Ein Entwurf darf den anderen Stand nicht überschreiben'
    print('Parallele Eingaben und bewusstes Neuladen geprüft.', flush=True)


def failed_save(tablet):
    def offline(route):
        rpc = route.request.post_data_json
        if rpc['name'] == 'ah_garage_settings' and rpc['args'].get('p_change'):
            return route.abort('failed')
        return route.fallback()

    tablet.route('**/__test/rpc', offline)
    tablet.locator('#fd-name').fill('Nur Entwurf AG')
    status = tablet.locator('#ah-settings-status')
    with tablet.expect_event('requestfailed', predicate=lambda r: r.url == base + '/__test/rpc'):
        tablet.locator('#btn-firma-save').click()
    expect(status).to_contain_text(re.compile('Fehler|prüfen|fehl|nicht|Verbindung|erneut|unklar', re.I))
    expect(tablet.locator('#btn-firma-save')).not_to_contain_text('✓')
    expect(tablet.locator('#fd-name')).to_have_value('Nur Entwurf AG')
    assert tablet.evaluate("FIRMA.name==='Aare AG' && ahSettings.rev===3")
    tablet.unroute('**/__test/rpc', offline)
    tablet.reload()
    open_settings(tablet, 3)
    expect(tablet.locator('#fd-name')).to_have_value('Aare AG')
    print('Netzwerkfehler ohne falsche Bestätigung oder lokale Übernahme geprüft.', flush=True)


def bank(pc, phone, tablet):
    pc.locator('#fd-iban').fill(iban)
    pc.locator('#fd-qriban').fill(qr_iban)
    pc.locator('#btn-firma-save').click()
    pc.locator('#confirm-cancel').click()
    assert len(changes) == 3
    assert pc.evaluate("FIRMA.iban===''")
    pc.locator('#btn-firma-save').click()
    pc.locator('#confirm-ok').click()
    for page in (pc, phone, tablet):
        wait_revision(page, 4)
        expect(page.locator('#fd-iban')).to_have_value(iban)
        expect(page.locator('#fd-qriban')).to_have_value(qr_iban)
        history = page.locator('#ah-settings-history')
        expect(history).to_contain_text('Test Leitung')
        expect(history).to_contain_text(re.compile('IBAN|Bankverbindung', re.I))
        log = ''.join(history.text_content().split())
        assert iban not in log and qr_iban not in log
        assert page.evaluate('n=>!JSON.stringify(localStorage).includes(n)', qr_iban)
        page.locator('#ah-settings-sync details').evaluate_all('els=>els.forEach(el=>el.open=true)')
        for theme in ('light', 'dark'):
            page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
            layout(page)
            shots = os.environ.get('TEST_ARTIFACT_DIR')
            if shots and page == phone:
                Path(shots).mkdir(parents=True, exist_ok=True)
                page.locator('#ah-settings-sync').screenshot(path=str(Path(shots) / f'settings-{theme}.png'))
    phone.set_viewport_size(dict(width=320, height=568))
    layout(phone)
    print('Bankbestätigung und Verlauf bei 320, 390, 768 und 1440 Pixeln geprüft.', flush=True)


def switch(page, first=False):
    page.locator('#m51-badge').click()
    if first:
        page.locator('#m51-dialog [name=confirm]').check()
    with page.expect_navigation(wait_until='domcontentloaded'):
        page.locator('#m51-switch').click()


def isolated_modes(pc, phone):
    switch(pc, first=True)
    open_settings(pc, 0)
    expect(pc.locator('#m51-badge')).to_contain_text('Echtbetrieb')
    expect(pc.locator('#fd-name')).to_have_value('')
    expect(pc.locator('#fd-iban')).to_have_value('')
    pc.locator('#fd-name').fill('Zweite Werkstatt AG')
    pc.locator('#btn-firma-save').click()
    wait_revision(pc, 1)
    assert changes[-1]['p_garage'].startswith('live-')
    phone.evaluate('ahSettings.refresh()')
    expect(phone.locator('#fd-name')).to_have_value('Aare AG')
    expect(phone.locator('#fd-iban')).to_have_value(iban)
    # Die zweite Sitzung kennt die erstmalige Einrichtung nach dem nächsten Start.
    phone.reload()
    open_settings(phone, 4)
    switch(phone)
    open_settings(phone, 1)
    expect(phone.locator('#fd-name')).to_have_value('Zweite Werkstatt AG')
    expect(phone.locator('#fd-iban')).to_have_value('')
    # Der zweite, bereits geöffnete Echtbetrieb muss die reine Ereignismeldung verarbeiten.
    phone.evaluate('clearInterval(AH_SYNC.poll)')
    pc.locator('#fd-m2-geb').fill('12')
    pc.locator('#btn-firma-save').click()
    wait_revision(pc, 2)
    wait_revision(phone, 2)
    expect(phone.locator('#fd-m2-geb')).to_have_value('12')
    switch(phone)
    open_settings(phone, 4)
    expect(phone.locator('#fd-m2-geb')).to_have_value('35')
    expect(phone.locator('#fd-name')).to_have_value('Aare AG')
    expect(phone.locator('#fd-iban')).to_have_value(iban)
    print('Test- und Echtbetrieb über zwei Geräte in der lokalen Testdatenbank geprüft.', flush=True)


def mechanic(page):
    page.evaluate("id=>sessionStorage.setItem('test-user',id)", users['pascal'])
    page.reload()
    page.wait_for_function(ready)
    assert page.evaluate("CURRENT_PROFILE.rolle==='mechaniker' && !FIRMA.qr_iban")
    expect(page.locator('#ah-settings-sync')).not_to_be_visible()
    assert set(readers) == {users['admin']}
    print('Keine Übernahme von Bankdaten und kein Abruf als Mechaniker.', flush=True)


server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE,
                          text=True, env={**os.environ, 'AH_TEST_MODES': '1'})
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    users = json.load(urllib.request.urlopen(base + '/__test/seed'))['users']
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        pc = device('Büro', 1440, 900, 0)
        phone = device('Mobil', 390, 844, 0)
        synchronise(pc, phone)
        tablet = device('Tablet', 768, 1024, 2)
        check_shared(tablet, 'Tablet')
        conflict(pc, phone)
        wait_revision(tablet, 3)
        failed_save(tablet)
        bank(pc, phone, tablet)
        isolated_modes(pc, phone)
        mechanic(tablet)
        assert len(changes) == 6
        for marker in ('privat-', 'wallee', 'logo', 'ah_ocr_key', 'zusatz'):
            assert marker not in json.dumps(changes), marker
        assert not errors, errors
        assert not external, external
        browser.close()
        print('Keine lokalen Zusätze in den Änderungen, keine Browserfehler oder externen Aktionen.')
finally:
    server.terminate()
    server.wait(timeout=8)
