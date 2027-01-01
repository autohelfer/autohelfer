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
    page.locator('#mf-split-dialog [data-save]').click()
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
    source['auftraege'][0].update(beschreibung='Winterräder montieren', reifenhotel=True,
                                   checkliste=[dict(text='Radschrauben kontrolliert', erledigt=False)])
    source['auftraege'][2].update(beschreibung='Radwechsel mit mitgebrachten Rädern', mechanikerName='Pascal Runser')
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                    headless=True, args=['--no-sandbox'])
        admin = session('admin', 1440, 900, legacy=True)
        assert admin.evaluate("""()=>{
            const r={kundeId:1,status:'eingelagert',saison:'winter',umfang:'komplett',
                     ptVL:6,ptVR:6,ptHL:6,ptHR:6,datumEin:isoDate(0),pruefDatum:isoDate(0),zustand:'ok'};
            return saveReifenlager([
                {...r,id:1,fahrzeugId:1,einlagerungsNr:'1001',regal:'A-01'},
                {...r,id:2,fahrzeugId:2,einlagerungsNr:'1002',regal:'B-02',bemerkung:'Lagerintern'}
            ]);
        }""")
        admin.evaluate("rlOpenPlan('all')")
        mark = admin.locator('[data-rl-mark="1"]')
        mark.click()
        expect(mark).to_have_attribute('aria-pressed', 'true')
        original = admin.evaluate('loadReifenlager()')
        assert original[0]['bereitstellung']

        mech = session('pascal', 390, 844, touch=True)
        assert mech.evaluate("loadReifenlager().length===0 && !('tires' in ahShared.archive().versions)")
        assert mech.evaluate("async()=>!('tires' in (await ahSyncRpc('ah_shared')).areas)")
        start(mech, 1)
        complete = mech.locator('.mfs-complete-btn')
        expect(complete).to_be_disabled()
        mech.locator('.mf-check input').check()
        expect(complete).to_be_enabled()
        mech.evaluate('ahSyncFlush()')
        mech.locator('details[data-mf-section="notes"] summary').click()
        mech.locator('#mfs-notiz').fill('Drehmoment geprüft')
        mech.evaluate('ahSyncFlush()')
        open_change(mech)
        dialog = mech.locator('#rw-dialog')
        expect(dialog).not_to_contain_text('Lagerintern')
        review(mech, capture=True, validate=True)
        mech.locator('#rw-back').click()
        expect(mech.locator('#rw-vl')).to_have_value('2,5')
        mech.locator('#rw-cancel').click()
        expect(dialog).to_be_hidden()
        assert_running(mech)
        admin.evaluate('ahSyncRefresh()')
        assert_running(admin)
        assert admin.evaluate('loadReifenlager()') == original

        for width, height, touch in ((320, 568, True), (768, 1024, True), (1440, 900, False)):
            other = session('pascal', width, height, touch=touch)
            other.evaluate('mfsOpen(1)')
            open_change(other)
            review(other, capture=True)
            other.locator('#rw-cancel').click()
            expect(other.locator('#rw-dialog')).to_be_hidden()
            assert_running(other)
            other.context.close()

        # Ein anderer Benutzer zieht den Satz nach der Vorschau zurück.
        open_change(mech)
        review(mech)
        mark.click()
        expect(mark).to_have_attribute('aria-pressed', 'false')
        mech.locator('#rw-confirm').click()
        expect(mech.locator('#rw-error')).to_contain_text('geändert')
        admin.evaluate('ahSyncRefresh()')
        assert_running(admin)
        assert_running(mech)
        stock = admin.evaluate('loadReifenlager()')
        assert len(stock) == 2 and stock[0]['status'] == 'eingelagert' and not stock[0].get('bereitstellung')
        mech.locator('#rw-refresh').click()
        expect(dialog).to_contain_text('Zuordnung prüfen')
        expect(dialog.locator('#rw-mounted option[value="stock"]:enabled')).to_have_count(0)
        expect(dialog).not_to_contain_text('A-01')
        mech.locator('#rw-cancel').click()
        assert_running(mech)
        mark.click()
        expect(mark).to_have_attribute('aria-pressed', 'true')

        # Ein neu geladener Auftrag mit geänderter Arbeit darf nicht automatisch abschliessen.
        open_change(mech)
        review(mech)
        admin.evaluate("""async()=>{db.auftraege.find(a=>a.id===1).beschreibung='Bremsen prüfen';saveDb();await ahSyncFlush();}""")
        mech.wait_for_function("db.auftraege.find(a=>a.id===1).beschreibung==='Bremsen prüfen'")
        mech.locator('#rw-confirm').click()
        expect(mech.locator('#rw-error')).to_contain_text('geändert')
        mech.locator('#rw-refresh').click()
        expect(dialog).to_be_hidden()
        mech.evaluate('ahSyncFlush()')
        admin.evaluate('ahSyncRefresh()')
        assert_running(mech)
        assert_running(admin)
        admin.evaluate("""async()=>{db.auftraege.find(a=>a.id===1).beschreibung='Winterräder montieren';saveDb();await ahSyncFlush();}""")
        mech.wait_for_function("db.auftraege.find(a=>a.id===1).beschreibung==='Winterräder montieren'")

        # Der beim Service erfasste Sommersatz kommt erstmals ins Lager.
        assert admin.evaluate("""()=>saveReifenlager([...loadReifenlager(),{
            id:27,kundeId:1,fahrzeugId:1,status:'ausgegeben',amFahrzeug:true,saison:'sommer',
            umfang:'komplett',hersteller:'Continental',breite:'205',quer:'55',rad:'R16',pruefDatum:isoDate(0)
        }])""")
        assert admin.evaluate('loadRlCounter()') == 1003
        open_change(mech)
        mech.locator('#rw-store').select_option('sommer')
        expect(mech.locator('#rw-id')).to_have_value('27')
        chosen = mech.locator('#rw-id option:checked')
        expect(chosen).to_contain_text('Erste Einlagerung')
        expect(chosen).to_contain_text('Continental 205/55 R16')
        expect(chosen).not_to_contain_text('Nr.')
        review(mech)
        assert admin.evaluate('loadRlCounter()') == 1003
        mech.locator('#rw-confirm').click()
        expect(dialog).to_be_hidden()
        mech.wait_for_function("db.auftraege.find(a=>a.id===1).status==='fertig'")
        admin.wait_for_function("db.auftraege.find(a=>a.id===1).status==='fertig' && loadReifenlager().length===3")
        admin.reload()
        admin.wait_for_function(ready)
        job = admin.evaluate('db.auftraege.find(a=>a.id===1)')
        assert job['status'] == 'fertig' and job['reifenwechsel']
        assert job['mechNotizen'] == 'Drehmoment geprüft' and job['checkliste'][0]['erledigt']
        assert len(job['zeiterfassung']) == 1 and job['zeiterfassung'][0]['stop'] and not job.get('zeitPause')
        stock = admin.evaluate('loadReifenlager()')
        old, untouched = (next(r for r in stock if r['id'] == n) for n in (1, 2))
        new, = [r for r in stock if r['id'] not in (1, 2)]
        assert new['id'] == 27 and new['einlagerungsNr'] == '1003' and new['hersteller'] == 'Continental'
        assert admin.evaluate('loadRlCounter()') == 1004
        assert untouched == original[1]
        assert old['status'] == 'ausgegeben' and old['datumAus'] and not old.get('bereitstellung')
        assert new['status'] == 'eingelagert' and new['saison'] == 'sommer' and new['umfang'] == 'komplett'
        assert new['regal'] == 'A-01' and new['kundeId'] == 1 and new['fahrzeugId'] == 1
        assert [new['pt' + pos] for pos in ('VL', 'VR', 'HL', 'HR')] == ['2.5', '3', '4', '5']
        assert new['zustand'] == 'nok' and new['handlungsbedarf'] == 'Ersatz notwendig'
        record = job['reifenwechsel']
        assert record['mounted'] == 'winter' and record['store'] == 'sommer'
        assert record['setId'] == old['id'] and record['newId'] == new['id'] and record['replace']
        assert admin.evaluate("rlBewertung(loadReifenlager().find(r=>r.saison==='sommer')).state==='action'")
        assert mech.evaluate("loadReifenlager().length===0")
        assert mech.locator('#ahd-tires').is_hidden()
        admin.evaluate('ahSheet.open(1)')
        for panel in (admin.locator('#ah-sheet'), mech.locator('#mfs-body')):
            expect(panel).to_contain_text('A-01')
            expect(panel).to_contain_text('Ersatz notwendig')

        # Der Bremsenauftrag behält seinen direkten Abschluss, auch mit einem Satz im Lager.
        start(mech, 2)
        complete.click()
        mech.locator('#mf-split-dialog [data-save]').click()
        expect(dialog).to_be_hidden()
        admin.wait_for_function("db.auftraege.find(a=>a.id===2).status==='fertig'")
        assert admin.evaluate('!db.auftraege.find(a=>a.id===2).reifenwechsel')
        assert admin.evaluate('loadReifenlager()') == stock

        # Die Bestätigung erreicht die Datenbank, aber ihre Antwort geht verloren.
        # Der Status muss ohne zweite Buchung abgefragt werden.
        requests = []

        def lose_reply(route):
            body = route.request.post_data_json
            if body['name'] == 'ah_workshop_tire_change' and body['args'].get('p_data'):
                requests.append(body['args']['p_request_id'])
                response = route.fetch()
                assert response.json()['error'] is None
                route.fulfill(json={'data': None, 'error': {'message': 'Antwort verloren'}})
            else:
                if body['name'] == 'ah_workshop_command_status':
                    requests.append(body['args']['p_request_id'])
                route.continue_()

        mech.route(base + '/__test/rpc', lose_reply)
        start(mech, 3)
        complete.click()
        mech.locator('#mf-split-dialog [data-save]').click()
        mech.locator('#rw-mounted').select_option('winter')
        mech.locator('#rw-store').select_option('none')
        expect(mech.locator('#rw-slot')).to_be_hidden()
        mech.locator('#rw-review').click()
        expect(mech.locator('#rw-unchanged')).to_be_visible()
        expect(mech.locator('#rw-unchanged')).to_contain_text('Montagezustand')
        mech.locator('#rw-confirm').click()
        expect(dialog).to_be_hidden()
        assert len(requests) == 2 and requests[0] == requests[1], requests
        admin.wait_for_function("db.auftraege.find(a=>a.id===3).status==='fertig'")
        assert admin.evaluate("db.auftraege.find(a=>a.id===3).reifenwechsel.store==='none'")
        assert admin.evaluate('loadReifenlager()') == stock
        assert not errors, errors
        print('Reifenwechsel bestanden mit 4 Bildschirmgrössen, Hell/Dunkel, Checkliste, Abbruch, Konflikt, Lager, Zeiterfassung und Berechtigungen.')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
