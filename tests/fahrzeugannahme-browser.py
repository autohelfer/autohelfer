"""Fahrzeugannahme im isolierten CRM mit Testbildern und simulierter Spracherkennung."""
import base64, json, os, shutil, subprocess, urllib.request
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('TEST_ARTIFACT_DIR', '/tmp/fahrzeugannahme'))
shots.mkdir(parents=True, exist_ok=True)
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready"
errors = []
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)


def session(user, size, seed=False):
    w, h = size
    ctx = browser.new_context(viewport=dict(width=w, height=h), locale='de-CH', timezone_id='Europe/Zurich',
                              is_mobile=w < 1000, has_touch=w < 1000)
    init = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if seed:
        source = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
        init += "if(!localStorage.getItem('autohelfer_v4'))localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
        init += "if(!localStorage.getItem('ah_mitarbeiter'))localStorage.setItem('ah_mitarbeiter'," + json.dumps(json.dumps(source['mitarbeiter'])) + ");"
    ctx.add_init_script(init + """
      window.SpeechRecognition=window.webkitSpeechRecognition=class {
        start(){window.dictation=this;this.onstart?.()}
        stop(){this.onend?.()}
        abort(){this.onend?.()}
      };
    """)

    def local_only(route):
        # WebKit routes local object URLs for photo previews through Playwright.
        if route.request.url.startswith((base + '/', 'blob:' + base + '/')):
            return route.continue_()
        if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        return route.abort()

    ctx.route('**/*', local_only)
    page = ctx.new_page()
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_default_timeout(10000)
    page.goto(base)
    if seed:
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function(ready)
    return page


def intake(page, job):
    page.evaluate('id=>ahSheet.open(id)', job)
    page.locator('#ah-sheet [data-sheet=intake]').click()
    d = page.locator('#fa-dialog')
    expect(d).to_be_visible()
    return d


def layout(page, label):
    d = page.locator('#fa-dialog')
    bad = d.evaluate("""d=>[document.documentElement,d,...d.querySelectorAll(
      'header,footer,section,button,img,canvas,textarea,label,input:not([type=file])')].filter(e=>{
        const b=e.getBoundingClientRect();
        return b.width && (b.left< -1 || b.right>innerWidth+1 ||
          (e.clientWidth && !e.matches('input,textarea') && e.scrollWidth>e.clientWidth+1));
      }).map(e=>e.id||e.className||e.tagName)""")
    width = page.viewport_size['width']
    assert not bad, (width, label, bad)
    page.screenshot(path=str(shots / f'{label}-{width}.png'), animations='disabled')


def test_image(page, side):
    data = page.evaluate("""side=>{
      const c=document.createElement('canvas'),ctx=c.getContext('2d');
      c.width=1400;c.height=850;
      ctx.fillStyle='#dee4eb';ctx.fillRect(0,0,c.width,c.height);
      ctx.fillStyle='#67849e';ctx.fillRect(70,270,1260,400);
      ctx.fillStyle='white';ctx.font='65px sans-serif';ctx.fillText('Test · '+side,120,365);
      ctx.fillRect(610,425,180,5);
      return c.toDataURL('image/jpeg').split(',')[1];
    }""", side)
    return dict(name=side + '.jpg', mimeType='image/jpeg', buffer=base64.b64decode(data))


def prepare(page, job, km, capture=True):
    d = intake(page, job)
    if not capture:
        d.locator('[name=km]').fill('10.5')
        d.locator('[data-fa=next]').click()
        expect(d.locator('[role=status]')).to_contain_text('ganze Zahl')
        d.locator('[name=km]').fill('80’000')
        d.locator('[name=limit]').fill('85,999')
        d.locator('[data-fa=next]').click()
        expect(d.locator('[role=status]')).to_contain_text('Nachkommastellen')
    d.locator('[name=km]').fill(str(km))
    d.locator('[name=limit]').fill('650')
    d.locator('[data-fa=voice]').click()
    page.wait_for_function("window.dictation?.lang==='de-CH'")
    page.evaluate("""()=>{
      const words=[{transcript:'Bremsen kontrollieren.'}];words.isFinal=true;
      dictation.onresult({resultIndex:0,results:[words]});dictation.onend?.();
    }""")
    expect(d.locator('[name=wishes]')).to_have_value('Bremsen kontrollieren.')
    if capture:
        layout(page, 'annahme')
    d.locator('[data-fa=next]').click()
    if not capture:
        d.locator('[data-fa=next]').click()
        expect(d.locator('[role=status]')).to_contain_text('Zustand')
        d.locator('[name=notes]').fill('Notiz vor Foto')
        d.locator('[data-side=front]').set_input_files(dict(name='test.jpg', mimeType='image/jpeg', buffer=b'broken'))
        expect(d.locator('[role=status]')).to_contain_text('Foto nicht lesbar')
        expect(d.locator('[name=notes]')).to_be_enabled()
    for i, side in enumerate(('front', 'right', 'rear', 'left', 'detail')):
        d.locator('input[type=file][data-side=' + side + ']').set_input_files(test_image(page, side))
        expect(d.locator('button[data-fa=photo]')).to_have_count(i + 1)
    if not capture:
        expect(d.locator('[name=notes]')).to_have_value('Notiz vor Foto')
    d.locator('button[data-fa=photo]').first.click()
    d.locator('.fa-image').click()
    d.locator('[name=mark]').fill('Kratzer vorne')
    if capture:
        layout(page, 'markierung')
    d.locator('[data-fa=done]').click()
    expect(d.locator('[name=condition][value=damage]')).to_be_checked()
    d.locator('[name=notes]').fill('Stossfänger <links> & Lack')
    if capture:
        layout(page, 'fotos')
    d.locator('[data-fa=next]').click()
    canvas = d.locator('#fa-sign')
    expect(canvas).to_be_visible()
    if not capture:
        d.locator('[data-fa=save]').click()
        expect(d.locator('[role=status]')).to_contain_text('unterschreiben')
    canvas.scroll_into_view_if_needed()
    rect = canvas.bounding_box()
    for i, (x, y) in enumerate(((.2,.6),(.3,.2),(.45,.67),(.61,.45),(.81,.55))):
        page.mouse.move(rect['x'] + rect['width'] * x, rect['y'] + rect['height'] * y, steps=5)
        if i == 0:
            page.mouse.down()
    page.mouse.up()
    if capture:
        layout(page, 'unterschrift')
    return d


try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        pc = session('admin', (1440, 900), seed=True)
        mechanic = session('pascal', (390, 844))
        mechanic.evaluate('ahSheet.open(1)')
        expect(mechanic.locator('[data-sheet=intake]')).to_be_hidden()
        expect(mechanic.locator('#fa-dialog')).to_be_hidden()
        pc.evaluate("openModal('auftrag',1)")
        pc.locator('#ae-intake').click()
        dialog = pc.locator('#fa-dialog')
        dialog.locator('[name=km]').fill('81234')
        pc.once('dialog', lambda alert: alert.accept())
        dialog.locator('[data-fa=close]').click()
        expect(dialog).to_be_hidden()
        assert pc.evaluate("!db.auftraege[0].eingetroffenAm && !db.auftraege[0].kmEingang && !AH_SYNC.outbox.length")
        pc.evaluate("closeModal('auftrag')")
        stale = prepare(pc, 1, 81000, capture=False)
        phone = session('admin', (390, 844))
        tablet = session('admin', (768, 1024))
        for job, page in enumerate((phone, tablet, pc), 1):
            km = 84230 + job
            d = prepare(page, job, km)
            d.locator('[data-fa=save]').click()
            receipt = d.locator('.fa-receipt')
            expect(receipt).to_be_visible()
            expect(receipt).to_contain_text('Bremsen kontrollieren.')
            expect(receipt).to_contain_text('Kratzer vorne')
            expect(receipt).to_contain_text('Stossfänger <links> & Lack')
            layout(page, 'protokoll')
            d.locator('[data-fa=close]').click()
            expect(page.locator('#ah-sheet [data-sheet=arrival]')).to_have_attribute('aria-pressed', 'true')
            page.reload()
            page.wait_for_function(ready)
            assert page.evaluate('id=>Number(db.auftraege.find(a=>a.id===id).kmEingang)', job) == km
            protocol = page.evaluate("async id=>(await ahSyncRpc('ah_vehicle_intake',{p_job:id})).protocol", job)
            assert protocol['basis']['job'] == protocol['basis']['fid'] == job
            assert protocol['km'] == str(km) and protocol['limitCents'] == 65000
            assert protocol['wishes'] == 'Bremsen kontrollieren.' and protocol['condition'] == 'damage'
            assert protocol['notes'] == 'Stossfänger <links> & Lack'
            assert protocol['signature'].startswith('data:image/png;base64,')
            photos = {p['side']: p for p in protocol['photos']}
            assert set(photos) == {'front', 'right', 'rear', 'left', 'detail'}
            assert all(p['src'].startswith('data:image/jpeg;base64,') for p in photos.values())
            mark, = photos['front']['marks']
            assert mark['text'] == 'Kratzer vorne' and 480 <= mark['x'] <= 520 and 480 <= mark['y'] <= 520
            intake(page, job)
            expect(receipt).to_contain_text('Kratzer vorne')
            expect(receipt).to_contain_text(protocol['basis']['terms'])
            expect(receipt).to_contain_text(protocol['by'])
            if job == 1:
                mechanic.wait_for_function('mechStartklar(db.auftraege[0])')
                assert not mechanic.evaluate("['Kratzer vorne','data:image','limitCents'].some(k=>JSON.stringify(db.auftraege[0]).includes(k))")
                stale.locator('[data-fa=save]').click()
                expect(stale).to_contain_text('bereits')
                pc.wait_for_function("Number(db.auftraege[0].kmEingang)===84231")
                pc.reload()
                pc.wait_for_function(ready)
                assert pc.evaluate("Number(db.auftraege[0].kmEingang)") == km
            if job == 2:
                page.evaluate('()=>{db.kunden[0].geloescht=true;ahIntake.sync()}')
                expect(d).to_be_hidden()
                assert not d.text_content()
            page.evaluate('ahSyncDisconnect(true)')
            expect(d).to_be_hidden()
            assert not d.text_content()
        assert not errors, errors
        print('Fahrzeugannahme, Diktat, Marker, Unterschrift, Zugriff, Konflikt und Reload bestanden.')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
