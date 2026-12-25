"""Intelligence in der Autohelfer-Kugel. Nur Testgarage und lokale Spracherkennung."""
import json
import os
import shutil
import subprocess
import urllib.request
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('TEST_ARTIFACT_DIR', '/tmp/intelligence'))
shots.mkdir(parents=True, exist_ok=True)
errors = []
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length"
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)


def session(user, width, height, seed=False):
    mobile = width < 1000
    ctx = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH', timezone_id='Europe/Zurich',
                              is_mobile=mobile, has_touch=mobile)
    init = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if seed:
        init += "localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
    ctx.grant_permissions(['microphone'],origin=base)
    ctx.add_init_script(init + """
        window.records=[];
        window.SpeechRecognition=window.webkitSpeechRecognition=class {
            start(){records.push(this);this.onstart?.()}
            abort(){this.aborted=true;this.onend?.()}
        };
        window.heard=words=>{
            const result=[{transcript:words}];result.isFinal=true;
            records.at(-1).onresult({results:[result]});
        };
    """)

    def local_only(route):
        url = route.request.url
        if url.startswith(base + '/'):
            return route.continue_()
        if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        return route.abort()

    ctx.route('**/*', local_only)
    page = ctx.new_page()
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_default_timeout(8500)
    page.goto(base)
    if seed:
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function(ready)
    if user == 'admin':
        page.wait_for_function("ahBills.revision>=0 && !ahBills.busy")
    return page


def orb(page):
    return page.locator('#aa-bubble:visible,#btn-assistent-bar:visible').first


def press(page, target):
    if page.viewport_size['width'] < 1000:
        target.tap()
    else:
        target.click()


def layout(page, label):
    panel = page.locator('#aa-panel')
    expect(panel).to_be_visible()
    expect(page.locator('#aa-close')).to_be_visible()
    panel.evaluate("""async p=>{
        await Promise.allSettled(p.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished));
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    }""")
    # Die Karte darf intern vertikal scrollen. Die Knöpfe müssen horizontal erreichbar bleiben.
    bad = panel.evaluate("""panel=>[panel,document.querySelector('#ix-panel'),...panel.querySelectorAll(
        '#ix-panel button,#ix-panel canvas,#ix-panel input,#aa-input,#aa-close,#aa-send')].filter(e=>{
        const box=e.getBoundingClientRect();
        if(!box.width)return false;
        return box.left < -1 || box.right>innerWidth+1 ||
          (e===panel && (box.top< -1 || box.bottom>innerHeight+1)) ||
          (!e.matches('input') && e.clientWidth && e.scrollWidth>e.clientWidth+2);
    }).map(e=>[e.id||e.className||e.tagName,e.clientWidth,e.scrollWidth,e.getBoundingClientRect().toJSON()])""")
    width = page.viewport_size['width']
    page.screenshot(path=str(shots / f'ix-{label}-{width}.png'), animations='disabled')
    assert not bad, (width, label, bad)


def snapshot(page):
    return page.evaluate("""()=>[AH_SYNC.revision,AH_SYNC.outbox,db.kunden,db.fahrzeuge,db.auftraege,
        db.rechnungen,ahBills.revision,ahShared.rev('tires'),ahStorage.getItem('ah_fzdetail')]""")


def compare(page, hub):
    form = hub.locator('.ix-compare')
    press(page, form.locator('summary'))
    fields = dict(repair='1’200', keep='1800', value='5000', price='20000', trade='7000', newCost='2000', resale='14000')
    for name, value in fields.items():
        form.locator(f'input[name="ix-{name}"]').fill(value)
    result = form.locator('output')
    expect(result).to_contain_text('Behalten')
    assert '300000' in ''.join(c for c in result.text_content() if c.isdigit())
    repair = form.locator('[name=ix-repair]')
    repair.fill('5200')
    expect(result).to_contain_text('Wechseln')
    repair.fill('4200')
    expect(result).to_contain_text('gleich')
    repair.fill('-5')
    expect(result).to_contain_text('prüfen')
    repair.fill('')
    expect(result).not_to_contain_text('CHF')


def exercise(page, theme):
    page.evaluate("t=>{showPage('dashboard');document.documentElement.dataset.theme=t}", theme)
    # Beim Öffnen eines Tabs werden serverseitig IDs reserviert, wodurch sich die Revision erhöht.
    # Vor der Prüfung den Abgleich dieser Reservierung bis zum Ende abwarten.
    page.evaluate("ahSyncRefresh()")
    before = snapshot(page)
    hub = page.locator('#ix-panel')
    press(page, orb(page))
    expect(hub).to_be_visible()
    assert page.evaluate("records.length===0")
    expect(hub.locator('button.ix-tile')).to_have_count(4)
    layout(page, 'start')
    press(page, hub.locator('[data-ix=business]'))
    expect(hub).to_contain_text('Zu verrechnen')
    press(page, page.locator('#ix-home'))
    press(page, hub.locator('button[data-ix=fleet]'))
    field = hub.locator('input[name=ix-search]')
    field.fill('BL123450')
    match = hub.locator('button[data-ix=vehicle][data-id="1"]')
    expect(match).to_be_visible()
    expect(hub.locator('button[data-ix=vehicle][data-id="2"]')).to_have_count(0)
    press(page, match)
    car = hub.locator('.ix-car')
    expect(car).to_be_visible()
    expect(hub).to_contain_text('Golf')
    expect(hub).to_contain_text('BL123450')
    layout(page, 'modell')
    if page.viewport_size['width'] == 1440:
        canvas = car.locator('canvas')
        canvas.evaluate('c=>{window.carView=c.toDataURL()}')
        canvas.press('ArrowRight')
        page.wait_for_function("document.querySelector('.ix-car canvas').toDataURL()!==window.carView")
        canvas.press('Home')
    for name in ('battery', 'engine'):
        point = car.locator(f'button[data-part={name}]')
        press(page, point)
        expect(point).to_have_attribute('aria-pressed', 'true')
    press(page, hub.locator('[data-ix=history]'))
    expect(hub).to_contain_text('Zahnriemen ersetzt')
    assert 'Fremdauftrag' not in hub.text_content()
    assert not hub.locator('ix-test').count()
    layout(page, 'verlauf')
    press(page, hub.locator('[data-ix=future]'))
    expect(hub).to_contain_text('MFK')
    expect(hub).to_contain_text(mfk.strftime('%d.%m.%Y'))
    layout(page, 'prognose')
    if page.viewport_size['width'] in (390, 1440):
        compare(page, hub)
    press(page, hub.locator('[data-ix=health]'))
    expect(car).to_be_visible()
    press(page, page.locator('#aa-close'))
    assert page.evaluate("!AA.isOpen")
    after = snapshot(page)
    assert after == before, [(i, str(a)[:250], str(b)[:250]) for i, (a, b) in enumerate(zip(before, after)) if a != b]
    # In der Fahrzeugkartei öffnet ein Tippen direkt den richtigen Zwilling.
    page.evaluate("showFahrzeugDetail(1)")
    press(page, orb(page))
    expect(car).to_be_visible()
    expect(hub).to_contain_text('BL123450')
    page.locator('#aa-input').fill('Wann ist die nächste MFK?')
    press(page, page.locator('#aa-send'))
    reply = page.locator('#aa-messages .aa-bot').last
    expect(reply).to_contain_text('MFK')
    expect(reply).to_contain_text('BL123450')
    expect(reply).to_contain_text(mfk.strftime('%d.%m.%Y'))
    page.locator('#aa-input').fill('Wie hoch ist der Unterhalt in 12 Monaten?')
    press(page, page.locator('#aa-send'))
    expect(reply).to_contain_text('BL123450')
    expect(reply).to_contain_text('Rechnungen')
    expect(reply).not_to_contain_text('Zuordnung prüfen')
    page.locator('#aa-input').fill('Was haben wir zuletzt gemacht?')
    press(page, page.locator('#aa-send'))
    expect(reply).to_contain_text('Zahnriemen ersetzt')
    page.locator('#aa-input').fill('Was hat dieses Auto 2024 gekostet?')
    press(page, page.locator('#aa-send'))
    expect(reply).to_contain_text('Für 2024 fehlen zugeordnete Rechnungen')
    page.locator('#aa-input').fill('Wann ist die nächste MFK für BL123451?')
    press(page, page.locator('#aa-send'))
    expect(reply).to_contain_text('Zuordnung prüfen')
    expect(reply).not_to_contain_text(mfk.strftime('%d.%m.%Y'))
    page.keyboard.press('Escape')
    assert page.evaluate("!AA.isOpen")
    assert snapshot(page) == before
    # Dasselbe Kundenprofil enthält auch einen Audi. Keine VW-Ergebnisse weiterverwenden.
    page.evaluate('ahDesk.reset();showFahrzeugDetail(2)')
    press(page, orb(page))
    expect(car).to_be_visible()
    expect(hub).to_contain_text('BL123451')
    assert 'BL123450' not in hub.text_content()
    press(page, hub.locator('[data-ix=future]'))
    assert mfk.strftime('%d.%m.%Y') not in hub.text_content()
    assert hub.locator('[name=ix-keep]').input_value() == ''
    page.keyboard.press('Escape')


def gestures(page):
    page.evaluate("ahDesk.reset();showFahrzeugDetail(1)")
    button = orb(page)
    initial = button.bounding_box()
    x = initial['x'] + initial['width'] / 2
    y = initial['y'] + initial['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x-165, y-130, steps=4)
    page.mouse.up()
    assert button.evaluate("b=>b.classList.contains('ix-free')")
    moved = button.bounding_box()
    assert moved['x'] < initial['x']-75 and moved['y'] < initial['y']-70
    assert page.evaluate('!AA.isOpen && !records.length')
    button.focus()
    page.keyboard.press('Home')
    page.wait_for_function("!document.querySelector('#aa-bubble').classList.contains('ix-free')")
    button.click(delay=700)
    page.locator('#aa-panel[data-voice=listening]').wait_for()
    assert page.evaluate("records.length===1 && records[0].lang==='de-CH'")
    page.evaluate("heard('Wie viele Kilometer hat dieses Fahrzeug?')")
    reply = page.locator('#aa-messages .aa-bot').last
    expect(reply).to_contain_text('BL123450')
    expect(reply).to_contain_text('km')
    assert '86420' in ''.join(c for c in reply.inner_text() if c.isdigit())
    page.evaluate('ahDesk.reset()')
    assert page.evaluate("!AA.isOpen && !AA.recognition && !el('ix-panel').textContent.trim() && !el('aa-messages').textContent")


def order_and_sync(a):
    a.emulate_media(reduced_motion='reduce')
    a.evaluate("ahSheet.open(1)")
    a.wait_for_function("!document.querySelector('#ah-sheet [data-cost-job]')?.innerText.includes('werden geladen')")
    a.locator('#ah-sheet button[data-sheet=intelligence]').click()
    hub=a.locator('#ix-panel')
    expect(hub.locator('.ix-car')).to_be_visible()
    expect(hub).to_contain_text('Zurück zum Auftrag')
    a.locator('#aa-input').fill('Verdiene ich an diesem Auftrag?')
    a.locator('#aa-send').click()
    reply=a.locator('#aa-messages .aa-bot').last
    expect(reply).to_contain_text('BL123450')
    expect(reply).to_contain_text('Kalkulation unvollständig')
    a.evaluate("""()=>{
      db.rechnungen.push({id:550,auftragId:1,kundeId:55,datum:isoDate(0),status:'bezahlt',subtotal:300,total:324.30});
      ahDesk.answer('Verdiene ich an diesem Auftrag?')
    }""")
    expect(reply).to_contain_text('Zuordnung prüfen')
    a.evaluate("db.rechnungen.pop()")
    a.locator('#ix-home').click()
    hub.locator('[data-ix=order]').click()
    expect(a.locator('#ah-sheet')).to_be_visible()
    a.evaluate('ahSheet.close();showFahrzeugDetail(1)')
    orb(a).click()
    hub.locator('[data-ix=future]').click()
    hub.locator('.ix-compare summary').click()
    keep=hub.locator('[name=ix-keep]')
    keep.fill('2200')
    a.evaluate("""async()=>{
      const ok=await saveReifenlager([{id:403,kundeId:1,fahrzeugId:1,einlagerungsNr:'8844',regal:'A-1',status:'eingelagert',
       saison:'winter',zustand:'nok',handlungsbedarf:'Abrieb vorne',umfang:'komplett'}]);
      if(!ok)throw Error('test setup tyres');
      await ahSyncRefresh()
    }""")
    expect(hub).to_contain_text('Abrieb vorne')
    expect(keep).to_be_visible()
    expect(keep).to_have_value('2200')
    a.evaluate("ahSyncRefresh()")
    expect(keep).to_be_focused()
    a.evaluate("""()=>{db.fahrzeuge[0].kundeId=99;ixHub.sync()}""")
    expect(hub).to_contain_text('Zuordnung')
    assert 'BL123450' not in hub.text_content()
    a.evaluate('ahSyncDisconnect(true)')
    a.context.close()


try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    source = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    jobs = source['auftraege']
    today = date.fromisoformat(jobs[0]['datum'])
    mfk = today + timedelta(days=19)
    source['fahrzeuge'][0].update(km=86420, naechsteMfk=mfk.isoformat())
    jobs[2].update(beschreibung='Fremdauftrag', kmEingang='222001')
    for i, (age, km, work) in enumerate([(378, 69020, 'Inspektion'), (13, 86420, 'Zahnriemen ersetzt')], 5):
        jobs.append(dict(jobs[0], id=i, datum=(today-timedelta(days=age)).isoformat(), status='erledigt',
                         beschreibung=work, kmAusgang=str(km), mechNotizen='Motor <ix-test> & Ölfilter'))
    source['_c']['a'] = len(jobs)
    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        for width, height, theme in [(1440, 900, 'light'), (768, 1024, 'dark'), (390, 844, 'light'), (320, 568, 'dark')]:
            pg = session('admin', width, height, seed=width == 1440)
            if width == 320:
                pg.emulate_media(reduced_motion='reduce')
            exercise(pg, theme)
            if width == 1440:
                gestures(pg)
            pg.evaluate("ahDesk.reset();showFahrzeugDetail(1)")
            press(pg, orb(pg))
            expect(pg.locator('#ix-panel .ix-car')).to_be_visible()
            pg.evaluate('ahSyncDisconnect(true)')
            assert pg.evaluate("!AA.isOpen && !el('ix-panel').textContent.trim()")
            pg.context.close()
        order_and_sync(session('admin', 1440, 900))
        mechanic = session('pascal', 390, 844)
        press(mechanic, orb(mechanic))
        expect(mechanic.locator('#ix-panel [data-ix=fleet]')).to_have_count(0)
        mechanic.locator('#aa-input').fill('Wann ist die nächste MFK für BL123452?')
        mechanic.locator('#aa-send').tap()
        expect(mechanic.locator('#aa-messages .aa-bot').last).to_be_visible()
        assert all(t not in ''.join(mechanic.locator('#ix-panel,#aa-messages .aa-bot').all_text_contents())
                   for t in ('Fremdauftrag', 'Peugeot', '222001'))
        assert not errors, errors
        browser.close()
        print('Intelligence, 3D, Verlauf, Prognose, Kontext, Gesten, Sprachsimulation, Rollen und Abmeldung bestanden.')
finally:
    server.terminate()
    server.wait(timeout=6)
