"""Digitaler Reifenwechsel mit zwei Rollen und einer isolierten PostgreSQL-Testdatenbank."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('TEST_ARTIFACT_DIR', '/tmp/rwshots'))
shots.mkdir(parents=True, exist_ok=True)
errors = []
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready"
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def session(user, width, height, legacy=False, touch=False):
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              timezone_id='Europe/Zurich', is_mobile=touch, has_touch=touch)
    init = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if legacy:
        init += "if(!localStorage.getItem('autohelfer_v4'))localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
        init += "if(!localStorage.getItem('ah_mitarbeiter'))localStorage.setItem('ah_mitarbeiter'," + json.dumps(json.dumps(source['mitarbeiter'])) + ");"
    ctx.add_init_script(init)

    def local_only(route):
        url = route.request.url
        if url.startswith(base + '/'):
            route.continue_()
        elif url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            route.fulfill(content_type='text/javascript', body=sdk)
        else:
            route.fulfill(content_type='text/css', body='')

    ctx.route('**/*', local_only)
    page = ctx.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base, wait_until='load')
    if legacy:
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function(ready)
    return page


def check_layout(page, phase):
    dialog = page.locator('#rw-dialog')
    expect(dialog).to_be_visible()
    width = page.viewport_size['width']
    for theme in ('light', 'dark'):
        page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
        overflow = dialog.evaluate("""d=>{
            const off = el=>{
                const b=el.getBoundingClientRect();
                return b.width && (b.left < -1 || b.right > innerWidth+1);
            };
            return [document.documentElement,d,...d.querySelectorAll('form,fieldset,section,div,button,input,select')]
                .filter(e=>off(e) || (e.clientWidth && !e.matches('input,select') && e.scrollWidth>e.clientWidth+1))
                .map(e=>e.id || e.className || e.tagName);
        }""")
        assert not overflow, (width, phase, theme, overflow)
        assert dialog.evaluate("""d=>[...d.querySelectorAll('button,select,input[type=text],.rw-choice label')]
            .every(e=>!e.getClientRects().length||e.getBoundingClientRect().height>=44)""")
        page.screenshot(path=str(shots / f'rw-{phase}-{width}-{theme}.png'), animations='disabled')


def start(page, order):
    page.evaluate('id=>mfsOpen(id)', order)
    page.locator('.mfs-btn-start').click()
    expect(page.locator('.mfs-complete-btn')).to_be_visible()


def open_change(page):
    page.locator('.mfs-complete-btn').click()
    expect(page.locator('#rw-dialog')).to_be_visible()
    page.locator('#rw-mounted').select_option('stock')


def review(page, capture=False, validate=False):
    page.locator('#rw-store').select_option('sommer')
    page.locator('#rw-umfang').select_option('komplett')
    expect(page.locator('#rw-slot')).to_have_value('')
    page.locator('#rw-slot').fill('A-01')
    for corner, value in zip(('vl', 'vr', 'hl'), ('2,5', '3', '4')):
        page.locator('#rw-' + corner).fill(value)
    page.locator('[name="rw-replace"][value="yes"]').check()
    if validate:
        button = page.locator('#rw-review')
        if button.is_enabled():
            button.click()
        expect(page.locator('#rw-confirm')).to_be_hidden()
    page.locator('#rw-hr').fill('5')
    expect(page.locator('#rw-error')).to_be_hidden()
    if capture:
        check_layout(page, 'eingabe')
        slot = page.locator('#rw-slot')
        slot.scroll_into_view_if_needed()
        assert slot.evaluate("""e=>e.getBoundingClientRect().bottom<=document.querySelector('#rw-dialog footer').getBoundingClientRect().top+1""")
    page.locator('#rw-review').click()
    expect(page.locator('#rw-confirm')).to_be_visible()
    expect(page.locator('#rw-summary')).to_contain_text('A-01')
    expect(page.locator('#rw-summary')).to_contain_text('Ersatz notwendig')
    if capture:
        check_layout(page, 'kontrolle')


def assert_running(page):
    assert page.evaluate("""()=>{
        const a=db.auftraege.find(a=>a.id===1);
        return a.status==='in_arbeit' && !a.reifenwechsel && a.zeiterfassung.length===1 && !a.zeiterfassung[0].stop;
    }""")


try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(line)['port'])
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read().decode()
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    source = {**fixture['data'], 'rechnungen': [], 'verbrauchsmaterial': []}
    for job in source['auftraege'][:3]:
        job['eingetroffenAm'] = job['datum'] + 'T07:45:00Z'
    source['auftraege'][0].update(kmEingang='87500')
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
        admin=session('admin',1440,920,legacy=True)
        mech=session('pascal',390,844,touch=True)
        start(mech,1)
        launch=mech.locator('#ti-open')
        launch.click()
        dialog=mech.locator('#ti-inspection')
        expect(dialog.locator('#ti-new')).to_be_visible()
        expect(dialog).not_to_contain_text('Die Nummer wird beim Speichern vergeben')
        dialog.locator('footer button[type=button]').click()
        assert not admin.evaluate('loadReifenlager().length')
        launch.click()
        dialog.locator('[name=season]').select_option('winter')
        dialog.locator('[name=frontBrand]').fill('Continental')
        dialog.locator('[name=frontSize]').fill('225/45 R18')
        dialog.locator('[name=same]').uncheck()
        expect(dialog.locator('[name=rearBrand]')).to_have_value('Continental')
        dialog.locator('[name=rearSize]').fill('245/40r18')
        mech.screenshot(path=str(shots/'first-car.png'))
        expect(dialog.locator('input[name=km]')).to_have_value('87500')
        for width,height in [(320,568),(390,844),(820,920),(1440,900)]:
            mech.set_viewport_size({'width':width,'height':height})
            assert dialog.evaluate('d=>d.scrollWidth<=d.clientWidth+1 && d.querySelector(".ti-body").scrollWidth<=d.querySelector(".ti-body").clientWidth+1')
        mech.set_viewport_size({'width':390,'height':844})
        for i,value in enumerate(['5,5','5','3','3.5']):
            dialog.locator('#ti-'+str(i)).fill(value)
        dialog.locator('[value=recommend]').check()
        dialog.locator('[name=axle]').select_option('rear')
        mech.screenshot(path=str(shots/'inspect-mobile.png'))
        dialog.locator('[type=submit]').click()
        expect(dialog).to_be_hidden()
        assert_running(mech)
        expect(mech.locator('#mfs-body')).to_contain_text('Ersatz hinten empfohlen')
        assert not mech.evaluate('loadReifenlager().length')
        admin.wait_for_function('loadReifenlager()[0]?.montagePruefung?.km===87500')
        assert admin.evaluate('!loadReifenlager()[0].einlagerungsNr && loadRlCounter()===1001')
        launch.click()
        expect(dialog).to_contain_text('245/40 R18')
        expect(dialog).not_to_contain_text('Nr.')
        expect(dialog).not_to_contain_text('1001')
        expect(dialog.locator('#ti-new')).to_have_count(0)
        dialog.locator('footer button[type=button]').click()
        assert admin.evaluate('loadReifenlager().length')==1
        admin.reload()
        admin.wait_for_function(ready)
        admin.evaluate('stOpenFor(1,1,isoDate(1))')
        card=admin.locator('#st-rl-box .rl-mounted')
        for token in ['Service am','Pascal Runser','Ersatz hinten empfohlen','Continental','245/40 R18']:
            expect(card).to_contain_text(token)
        expect(card).not_to_contain_text('Nr.')
        expect(card).not_to_contain_text('1001')
        admin.evaluate('stClose()')
        admin.evaluate("showFahrzeugDetail(1,'infos')")
        vehicle=admin.locator('#fzd-infos-content .rl-mounted')
        expect(vehicle).to_contain_text('Ersatz hinten empfohlen')
        expect(vehicle).not_to_contain_text('Nr.')
        admin.evaluate('openReifenVerkaufsliste()')
        case=admin.locator('.rv-case')
        expect(case).to_have_count(1)
        case.locator('summary').click()
        for token in ['Am Fahrzeug','Ersatz hinten empfohlen','Service am','Pascal Runser']:
            expect(case).to_contain_text(token)
        expect(case.locator('.rv-reason')).not_to_contain_text('Nr.')
        lines=admin.evaluate('rvCurrent()[0].lines')
        assert len(lines)==1 and lines[0]['menge']==2 and '245/40 R18' in lines[0]['beschreibung'],lines
        assert admin.evaluate('!loadReifenlager()[0].einlagerungsNr && loadRlCounter()===1001')
        # Den beim Service erfassten Satz später einlagern, ohne ihn nochmals zu erfassen.
        admin.locator('#modal-reifen-verkauf [data-action=close]').click()
        initial=admin.evaluate('loadReifenlager()[0]')
        admin.evaluate('id=>openRlModal(id)',initial['id'])
        editor=admin.locator('#modal-reifenlager')
        expect(editor.locator('#rl-location')).to_have_value('mounted')
        editor.locator('#rl-location').select_option('eingelagert')
        expect(editor.locator('#rl-einl-nr')).to_have_value('')
        editor.locator('#btn-rl-save').click()
        expect(editor).to_be_hidden()
        admin.reload()
        admin.wait_for_function(ready)
        stored,=admin.evaluate('loadReifenlager()')
        assert stored['id']==initial['id'] and stored['status']=='eingelagert'
        assert stored['einlagerungsNr']=='1001' and admin.evaluate('loadRlCounter()')==1002
        after=admin.evaluate('rvCurrent()[0].lines')
        assert after==lines,(after,stored)
        assert stored['hersteller']=='Continental' and stored['breiteH']=='245'
        assert stored['montagePruefung']==initial['montagePruefung']
        admin.evaluate('id=>openRlModal(id)',stored['id'])
        editor.locator('#rl-regal-manuell').fill('D-06')
        editor.locator('#btn-rl-save').click()
        expect(editor).to_be_hidden()
        admin.reload()
        admin.wait_for_function(ready)
        moved,=admin.evaluate('loadReifenlager()')
        assert moved['montagePruefung']==initial['montagePruefung'] and moved['regal']=='D-06'
        assert moved['einlagerungsNr']=='1001'
        assert not errors,errors
        print('OK – Ersterfassung ohne Einlagerungsnummer, Service, Montagezuordnung, vier Messwerte, Verkauf, Schnelltermin, Fahrzeug und Rechte')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
