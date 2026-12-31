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
        source['auftraege'][0].update(positionen=[dict(beschreibung='Service', typ='arbeit', menge=1, preis=100)],
                                      material=[dict(beschreibung='Filter', menge=1, preis=40)])
        init += "if(!localStorage.getItem('autohelfer_v4'))localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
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


def prepare(page, job, km, capture=True, limit='650'):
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
    d.locator('[name=limit]').fill(limit)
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
    expect(d.locator('.fa-budget')).to_have_count(0)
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


def customer_choice(page, choice):
    # Ausschliesslich die lokalen SQL-Funktionen, keine Zustellung eines Links.
    page.evaluate("""async choice=>{
      const a=db.auftraege.find(row=>row.id===1),preview=ahApproval.preview(a,8.1);
      const token=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
      await ahSyncRpc('ah_approval_manage',{p_action:'create',p_job:a.id,
        p_data:{token,preview,vat:8.1,company:preview.company,basis:ahApproval.basis(a),optionalLines:[1]}});
      const result=await ahSyncRpc('ah_approval_customer',{p_token:token,p_choice:choice});
      if(!result?.choice)throw Error('Lokale Freigabe fehlt');
      await ahSyncRefresh();
    }""", choice)


def check_budget(page, d, limit):
    panel = d.locator('.fa-budget')
    if not limit:
        expect(d.locator('.fa-receipt')).to_contain_text('Kein Kostendach vereinbart')
        expect(panel).to_have_count(0)
        return
    if limit == '900':
        customer_choice(page, 'approved')
    summary = panel.locator('summary')
    summary.click()
    base, extra, output = panel.locator('#fa-base'), panel.locator('#fa-extra'), panel.locator('output')
    use = panel.locator('#fa-offer')
    expect(base).to_have_value('')
    expect(extra).to_have_value('')
    expect(panel).to_contain_text('Zusatzarbeiten nur nach Rücksprache')
    extra.fill('90')
    expect(output).to_contain_text('Betrag prüfen')
    if limit == '0':
        expect(use).to_be_hidden()
        base.fill('0')
        expect(output).to_contain_text('um CHF 90.00 überschritten')
    else:
        expect(use).to_contain_text('Kundenfreigabe · CHF 151.35')
        expect(base).to_have_value('')
        use.click()
        expect(base).to_have_value('151.35')
        expect(output).to_contain_text('Total CHF 241.35')
        base.fill('')
        summary.click()
        customer_choice(page, 'approved:[1]')
        summary.click()
        expect(use).to_contain_text('Teilfreigabe · CHF 108.10')
        layout(page, 'kostendach-teilfreigabe')
        use.click()
        expect(base).to_have_value('108.10')
        expect(output).to_contain_text('Total CHF 198.10')
        # Derselbe Auftrag und unveränderte Positionen, aber eine neuere Entscheidung.
        customer_choice(page, 'approved')
        page.evaluate('ahApproval.refresh()')
        expect(base).to_have_value('')
        expect(extra).to_have_value('90')
        expect(output).not_to_contain_text('198.10')
        expect(panel.locator('#fa-source')).to_contain_text('nicht mehr bestätigt')
        customer_choice(page, 'approved:[1]')
        summary.click()
        expect(base).to_be_hidden()
        summary.click()
        expect(use).to_be_visible()
        # Eine inzwischen ersetzte Freigabe darf weder die alte noch die neue Summe übernehmen.
        customer_choice(page, 'approved')
        use.click()
        expect(panel.locator('#fa-source')).to_contain_text('nicht mehr bestätigt')
        expect(base).to_have_value('')
        summary.click()
        expect(base).to_be_hidden()
        summary.click()
        expect(use).to_be_visible()
        # Die manuelle Eingabe während der zweiten Prüfung hat Vorrang.
        page.evaluate("""async()=>{
          const pending=el('fa-offer').onclick();
          el('fa-base').value='800';
          el('fa-base').dispatchEvent(new Event('input',{bubbles:true}));
          await pending;
        }""")
        customer_choice(page, 'approved:[1]')
        page.evaluate('ahApproval.refresh()')
        expect(base).to_have_value('800')
        expect(use).to_be_hidden()
        expect(output).to_contain_text('CHF 10.00 verbleiben')
        extra.fill('100')
        expect(output).to_contain_text('genau erreicht')
        prepare=panel.locator('#fa-call')
        expect(prepare).to_be_hidden()
        extra.fill('110')
        expect(output).to_contain_text('Total CHF 910.00')
        expect(output).to_contain_text('um CHF 10.00 überschritten')
        expect(output).to_contain_text('anrufen')
        # Beträge und Auftragsnummer gelangen nur in die Notiz. Abbrechen erhält die Vorschau.
        calls=page.evaluate("ahSyncRpc('ah_callbacks_v2')")
        prepare.click()
        draft=page.locator('#ah-call-form')
        expect(draft).to_be_visible()
        expect(draft.locator('#ahcl-topic')).to_have_value('Rückruf')
        expect(draft.locator('#ahcl-confirm')).not_to_be_checked()
        text=draft.locator('#ahcl-note').input_value()
        assert 'Kostendach CHF 900.00' in text and 'Vorschlag CHF 910.00' in text
        expect(draft.locator('#ahcl-day')).to_have_value('')
        draft.locator('[data-ahcl-close]').click()
        expect(draft).to_be_hidden()
        expect(extra).to_have_value('110')
        assert page.evaluate("ahSyncRpc('ah_callbacks_v2')")==calls
        extra.fill('110.001')
        expect(output).not_to_contain_text('910.00')
        expect(prepare).to_be_hidden()
        expect(extra).to_have_attribute('aria-invalid', 'true')
        extra.fill('110,00')
        expect(extra).to_have_attribute('aria-invalid', 'false')
    layout(page, 'kostendach')
    page.once('dialog', lambda alert: alert.dismiss())
    d.locator('[data-fa=close]').click()
    expect(d).to_be_visible()
    expect(output).to_contain_text('überschritten')
    assert page.evaluate('!AH_SYNC.outbox.length')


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
            limit = {1: '900', 2: '0', 3: ''}[job]
            d = prepare(page, job, km, limit=limit)
            d.locator('[data-fa=save]').click()
            receipt = d.locator('.fa-receipt')
            expect(receipt).to_be_visible()
            expect(receipt).to_contain_text('Bremsen kontrollieren.')
            expect(receipt).to_contain_text('Kratzer vorne')
            expect(receipt).to_contain_text('Stossfänger <links> & Lack')
            layout(page, 'protokoll')
            check_budget(page, d, limit)
            d.locator('[data-fa=finish]').click()
            expect(page.locator('#ah-sheet [data-sheet=arrival]')).to_have_attribute('aria-pressed', 'true')
            page.reload()
            page.wait_for_function(ready)
            assert page.evaluate('id=>Number(db.auftraege.find(a=>a.id===id).kmEingang)', job) == km
            protocol = page.evaluate("async id=>(await ahSyncRpc('ah_vehicle_intake',{p_job:id})).protocol", job)
            assert protocol['basis']['job'] == protocol['basis']['fid'] == job
            assert protocol['km'] == str(km) and protocol['limitCents'] == (int(limit)*100 if limit else None)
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
            if limit:
                expect(d.locator('#fa-base')).to_have_value('')
                expect(d.locator('#fa-extra')).to_have_value('')
            else:
                expect(d.locator('.fa-budget')).to_have_count(0)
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
