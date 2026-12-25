"""Verkaufsradar in der Kugel, mit lokalem PostgreSQL, Testgarage und gesperrtem Internet."""
import json
import os
import shutil
import subprocess
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('TEST_ARTIFACT_DIR', '/tmp/radar'))
shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
errors = []
external = []
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length"


def session(user, width, height, seed=False):
    mobile = width < 1000
    ctx = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH', timezone_id='Europe/Zurich',
                              is_mobile=mobile, has_touch=mobile, reduced_motion='reduce', service_workers='block')
    init = "if(!sessionStorage.getItem('test-user'))sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if seed:
        init += "localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
        init += "localStorage.setItem('ah_mitarbeiter'," + json.dumps(json.dumps(source['mitarbeiter'])) + ");"
    # Keine Übergabe an WhatsApp, auch bei einem bewusst getesteten Klick.
    ctx.grant_permissions(['microphone'],origin=base)
    ctx.add_init_script(init + '''
        window.drafts=[];
        window.open=()=>({closed:false,location:{replace:t=>drafts.push(t),set href(t){drafts.push(t);}},close(){this.closed=true;}});
    ''')

    def local_only(route):
        url = route.request.url
        if url.startswith(base + '/'):
            return route.continue_()
        if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        if 'wa.me/' in url or 'whatsapp.com/' in url:
            external.append(url)
        return route.abort()

    ctx.route('**/*', local_only)
    page = ctx.new_page()
    # Den lokalen Tag der Testgarage auch bei einem Lauf über Mitternacht beibehalten.
    midday = datetime.fromisoformat(source['auftraege'][0]['datum']).replace(hour=12, tzinfo=ZoneInfo('Europe/Zurich'))
    page.clock.set_fixed_time(midday)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_default_timeout(8500)
    page.goto(base)
    if seed:
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function(ready)
    if user == 'admin':
        page.wait_for_function("ahBills.revision>=0 && !ahBills.busy && !ahBills.pending()")
    return page


def press(target):
    if target.page.viewport_size['width'] < 1000:
        target.tap()
    else:
        target.click()


def orb(page):
    return page.locator('#aa-bubble:visible,#btn-assistent-bar:visible').first


def layout(page, label):
    panel = page.locator('#aa-panel')
    expect(panel).to_be_visible()
    expect(page.locator('#aa-close')).to_be_visible()
    panel.evaluate("""async p=>{
        await Promise.allSettled(p.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished));
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    }""")
    bad = panel.evaluate("""panel=>[panel,document.querySelector('#ix-panel'),...panel.querySelectorAll(
        '#ix-panel button,#ix-panel input,#ix-panel select,#ix-panel output,#ix-panel textarea,#aa-close,#aa-send')].filter(e=>{
        const box=e.getBoundingClientRect();
        if(!box.width)return false;
        return box.left < -1 || box.right>innerWidth+1 ||
          (e===panel && (box.top< -1 || box.bottom>innerHeight+1)) ||
          (!e.matches('input,select,textarea') && e.clientWidth && e.scrollWidth>e.clientWidth+2);
    }).map(e=>[e.id||e.className||e.tagName,e.clientWidth,e.scrollWidth,e.getBoundingClientRect().toJSON()])""")
    width = page.viewport_size['width']
    page.screenshot(path=str(shots / f'radar-{label}-{width}.png'), animations='disabled')
    if width == 1440:
        panel.screenshot(path=str(shots / f'radar-{label}-panel.png'), animations='disabled')
    assert not bad, (width, label, bad)


def fixtures():
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    base_customer = data['kunden'][0]
    people = [('Sandra', 'Meier'), ('Luca', 'Beispiel'), ('Nina', 'Klein'), ('Alex', 'Test'), ('Toni', 'Muster')]
    data['kunden'] = [dict(base_customer, id=i, vorname=first, nachname=last, mobile='+41 79 000 00 0'+str(i))
                      for i, (first, last) in enumerate(people, 1)]
    data['_c']['k'] = len(people)
    for i, car in enumerate(data['fahrzeuge'], 1):
        car['kundeId'] = i
        data['auftraege'][i-1]['kundeId'] = i
    data['fahrzeuge'][0].update(modell='Tiguan', km=212000, erstzulassung='2013-05-07')
    data['auftraege'][0].update(status='offerte', beschreibung='Reparatur Getriebe', kosten=2400,
                                positionen=[dict(typ='arbeit', beschreibung='Reparatur', preis=2400, menge=1, rabatt=0)])
    return data


def seed_profiles(page):
    page.evaluate("""async()=>{
        const consent=id=>({state:'ok',dest:'4179000000'+id,at:new Date().toISOString(),source:'Testfreigabe'});
        for (const [key,data] of Object.entries({
            'a:1':{wish:true,model:'Skoda Kodiaq',budget:'35000',gear:'auto',wa:consent(1),tone:'du'},
            'a:2':{wish:true,model:'Volkswagen Tiguan',budget:'14000',gear:'auto',wa:consent(2)},
            'a:3':{wish:true,model:'Skoda Kodiaq',budget:'12000',gear:'auto'},
            'a:4':{wish:true,model:'Skoda Kodiaq',budget:'50000',gear:'manual'},
            'a:5':{wish:true,model:'SUV',budget:'50000',gear:'auto',wa:consent(5)},
            'filaks':{rows:[{kid:'1',id:'1',vorname:'Import',nachname:'Getrennt',marke:'VW',modell:'Tiguan'}]},
            'f:1':{wish:true,model:'Skoda Kodiaq',budget:'50000',gear:'auto'}
        })) await ahSyncRpc('ah_sales_save',{p_rev:0,p_key:key,p_data:data});
        await ahSyncRefresh();
    }""")


def sales(page):
    return page.evaluate("ahSyncRpc('ah_sales_read')")


def snapshot(page):
    return page.evaluate("""()=>[AH_SYNC.outbox,db.kunden,db.fahrzeuge,db.auftraege,db.rechnungen,
        ahBills.revision,ahShared.rev('cars'),GARAGE.stundenansatz]""")


def ix(page, action):
    return page.locator('#ix-panel [data-ix=r3-'+action+']')


def person(page, identity, car=None):
    if car is None:
        car = identity
    return page.locator(f'#ix-panel [data-ix=r3-person][data-id="{identity}"][data-car="{car}"]')


def enter(page):
    page.evaluate("showPage('dashboard')")
    press(orb(page))
    press(page.locator('#ix-panel [data-ix=radar]').first)
    expect(ix(page, 'leads')).to_be_visible()
    return page.locator('#ix-panel')


def close(page):
    press(page.locator('#aa-close'))
    expect(page.locator('#ix-panel')).to_be_empty()


def fill(form, **values):
    for key, value in values.items():
        field = form.locator('[name='+key+']')
        if field.evaluate('x=>x.tagName') == 'SELECT':
            field.select_option(value)
        else:
            field.fill(value)


def submit(form):
    press(form.locator('[type=submit]'))


def dealer(page):
    hub = enter(page)
    expect(hub).to_contain_text('Sandra Meier')
    expect(hub).not_to_contain_text('Import Getrennt')
    press(ix(page, 'stock'))
    press(ix(page, 'new'))
    form = page.locator('#r3-stock-form')
    fill(form, marke='Škoda', modell='Kodiaq', typ='SUV', year='2021', km='51200', price='31900', gear='auto')
    layout(page, 'bestand-neu')
    submit(form)
    expect(person(page, 1)).to_be_visible()
    # Budget und Getriebe sind Ausschlusskriterien, die gleichnamige FILAKS-Nummer bleibt getrennt.
    for i in (2, 3, 4):
        expect(person(page, i)).to_have_count(0)
    expect(hub).not_to_contain_text('Import Getrennt')
    keys = [k for k in sales(page) if k.startswith('a:radar.stock.')]
    assert len(keys) == 1
    assert sales(page)[keys[0]]['data']['status'] == 'active'
    # Nur eine Kategorie passt. Die WA-Freigabe allein genügt für dieses Angebot nicht.
    partial = person(page, 5, 0)
    expect(partial).to_contain_text('Prüfen')
    press(partial)
    expect(hub).to_contain_text('Kodiaq')
    expect(ix(page, 'wa')).to_have_count(0)
    expect(hub.locator('[data-r3-draft]')).to_have_count(0)
    close(page)
    return keys[0]


def virtual(page):
    hub = enter(page)
    press(ix(page, 'virtual'))
    expect(ix(page, 'offer')).to_have_count(0)
    press(ix(page, 'leads'))
    press(person(page, 1))
    press(ix(page, 'permit'))
    form = page.locator('#r3-stock-form')
    fill(form, gear='auto', price='12900', source='Testfreigabe vor Ort', confirmedOn=today.isoformat(),
         until=(today + timedelta(days=25)).isoformat())
    confirmed = form.locator('[name=confirmed]')
    expect(confirmed).not_to_be_checked()
    submit(form)
    expect(form).to_be_visible()
    assert vkey not in sales(page)
    confirmed.check()
    layout(page, 'zustimmung')
    submit(form)
    expect(person(page, 2)).to_be_visible()
    expect(person(page, 1)).to_have_count(0)
    expect(hub).to_contain_text('Tiguan')
    signed = sales(page)[vkey]['data']
    assert signed['confirmed'] is True and int(signed['ownerId']) == 1 and int(signed['vehicleId']) == 1
    assert signed['source'] == 'Testfreigabe vor Ort'
    close(page)


def selection(page, key):
    press(page.locator(f'#ix-panel [data-ix=r3-select][data-key="{key}"]'))


def section(page, name):
    box = page.locator(f'#ix-panel [data-r3-section={name}]')
    if not box.evaluate('x=>x.open'):
        press(box.locator('summary'))
    box.evaluate("x=>x.scrollIntoView({block:'start'})")
    return box


def exercise(page, theme):
    page.evaluate("t=>document.documentElement.dataset.theme=t", theme)
    before = sales(page)
    hub = enter(page)
    expect(person(page, 1)).to_be_visible()
    expect(hub).not_to_contain_text('Import Getrennt')
    layout(page, 'chancen')
    press(person(page, 1))
    selection(page, stock_key)
    expect(hub).to_contain_text('Kodiaq')
    layout(page, 'gespraech')
    section(page, 'trade')
    for key, value in dict(sale='15000', prep='1500', other='500', target='2000').items():
        hub.locator('[data-r3-field='+key+']').fill(value)
    trade = hub.locator('[data-r3-result=trade]')
    assert "11'000" in trade.inner_text().replace('’', "'"), trade.inner_text()
    layout(page, 'eintausch')
    section(page, 'compare')
    expect(hub.locator('[data-r3-field=price]')).to_have_value('31900')
    for key, value in dict(repair='3000', keep='2000', value='8500', trade='11000',
                           newCost='1000', resale='24000').items():
        hub.locator('[data-r3-field='+key+']').fill(value)
    comparison = hub.locator('[data-r3-result=compare]')
    assert "1'400" in comparison.inner_text().replace('’', "'"), comparison.inner_text()
    layout(page, 'vergleich')
    section(page, 'offer')
    draft = hub.locator('[data-r3-draft]')
    expect(ix(page, 'wa')).to_be_visible()
    message = draft.input_value().replace('’', '').replace("'", '')
    assert 'Kodiaq' in message and '31900' in message
    assert all(internal not in message for internal in ('15000', '2000', '11000', '24000', 'Zielbeitrag'))
    layout(page, 'offerte')
    close(page)
    enter(page)
    press(ix(page, 'stock'))
    layout(page, 'bestand')
    press(page.locator(f'#ix-panel [data-ix=r3-offer][data-key="{stock_key}"]'))
    expect(person(page, 1)).to_be_visible()
    expect(person(page, 3)).to_have_count(0)
    expect(person(page, 4)).to_have_count(0)
    close(page)
    enter(page)
    press(ix(page, 'virtual'))
    press(page.locator(f'#ix-panel [data-ix=r3-offer][data-key="{vkey}"]'))
    expect(person(page, 2)).to_be_visible()
    layout(page, 'vermittlung')
    press(person(page, 2))
    section(page, 'offer')
    message = draft.input_value()
    assert 'Tiguan' in message
    assert all(secret not in message for secret in ('Sandra', 'Meier', 'BL123450', '41790000001', 'Testfreigabe'))
    close(page)
    assert not page.evaluate('drafts.length')
    assert sales(page) == before


def reminders(page):
    hub = enter(page)
    press(person(page, 1))
    old = sales(page)['a:1']['data']
    press(ix(page, 'wish'))
    wish = hub.locator('#r3-wish-form')
    expect(wish.locator('[name=wish]')).to_be_checked()
    fill(wish, budget='35500', trade='Bisheriges Fahrzeug')
    layout(page, 'wunsch')
    submit(wish)
    expect(ix(page, 'follow')).to_be_visible()
    new = sales(page)['a:1']['data']
    assert str(new['budget']) == '35500' and new['trade'] == 'Bisheriges Fahrzeug'
    assert new['wa'] == old['wa']
    press(ix(page, 'follow'))
    follow = hub.locator('#r3-follow-form')
    note = 'Eintausch prüfen <test-radar>'
    fill(follow, date=today.isoformat(), note=note)
    submit(follow)
    expect(ix(page, 'done')).to_be_visible()
    expect(hub.locator('test-radar')).to_have_count(0)
    close(page)
    entry = sales(page)['a:1']['data']
    assert entry['radarFollow']['note'] == note and entry['wa'] == old['wa']
    enter(page)
    press(hub.locator('button[data-filter=follow]').first)
    expect(person(page, 1)).to_contain_text(note)
    press(person(page, 1))
    press(ix(page, 'done'))
    expect(ix(page, 'done')).to_have_count(0)
    close(page)
    current = sales(page)['a:1']['data']
    assert current.get('radarFollow') != entry['radarFollow']
    assert current['wa'] == old['wa']


def speech_and_profile(page):
    before = sales(page)
    page.evaluate("""()=>{
        ahDesk.reset();showPage('dashboard');
        window.SpeechRecognition=window.webkitSpeechRecognition=class {
            start(){window.record=this;this.onstart?.()}
            abort(){this.onend?.()}
        }
    }""")
    orb(page).click(delay=700)
    page.locator('#aa-panel[data-voice=listening]').wait_for()
    page.evaluate("""()=>{
        const result=[{transcript:'Wer sucht einen Tiguan?'}];
        result.isFinal=true;record.onresult({results:[result]});
    }""")
    press(page.locator('#aa-messages').get_by_role('button', name='Verkaufsradar öffnen').last)
    # Luca sucht einen Tiguan. Sandra hat bereits einen und sucht einen Kodiaq.
    expect(person(page, 2)).to_be_visible()
    expect(ix(page, 'person')).to_have_count(1)
    press(person(page, 2))
    press(ix(page, 'profile'))
    profile = page.locator('#page-verkauf dialog[open]')
    expect(profile.locator('#vs-title')).to_have_text('Luca Beispiel')
    expect(profile.locator('.vs-summary')).to_contain_text('Audi A3')
    expect(profile.locator('[name=model]')).to_have_value('Volkswagen Tiguan')
    expect(profile.locator('[name=wa]')).to_have_value('ok')
    press(profile.get_by_role('button', name='Schliessen'))
    expect(profile).to_have_count(0)
    assert sales(page) == before


def change(page, key, patch):
    page.evaluate("""async([key,patch])=>{
        const current=(await ahSyncRpc('ah_sales_read',{p_key:key}))[key];
        await ahSyncRpc('ah_sales_save',{p_key:key,p_rev:current.rev,p_data:{...current.data,...patch}});
    }""", [key, patch])


def stale_profile(page):
    hub = enter(page)
    press(person(page, 1))
    press(ix(page, 'wish'))
    form = hub.locator('#r3-wish-form')
    fill(form, budget='36500')
    # Ein anderes Gerät hat seit dem Öffnen des Formulars das Budget geändert.
    change(page, 'a:1', {'budget': '36000'})
    submit(form)
    expect(hub.locator('[data-r3-error]')).not_to_be_empty()
    assert sales(page)['a:1']['data']['budget'] == '36000'
    close(page)


def whatsapp(page):
    hub = enter(page)
    press(person(page, 1))
    selection(page, stock_key)
    section(page, 'offer')
    before = sales(page)
    expect(ix(page, 'wa')).to_be_enabled()
    assert page.evaluate('drafts.length') == 0
    press(ix(page, 'wa'))
    review = page.locator('#acr-dialog')
    expect(review).to_be_visible()
    assert page.evaluate('drafts.length') == 0
    candidate = review.locator('[data-acr-id]').first
    candidate.locator('[data-acr-select]').check()
    review.locator('#acr-reviewed').check()
    review.locator('#acr-approve').click()
    expect(candidate.locator('[data-acr-action=claim]')).to_be_enabled()
    candidate.locator('[data-acr-action=claim]').click()
    page.wait_for_function('drafts.length===1')
    url = urlparse(page.evaluate('drafts[0]'))
    assert (url.scheme, url.netloc, url.path) == ('https', 'wa.me', '/41790000001')
    body = parse_qs(url.query)['text'][0]
    assert all(s in body for s in ('Sandra', 'Kodiaq', 'STOP'))
    assert sales(page) == before
    review.locator('#acr-close').click()
    close(page)
    # Nach dem Laden des Entwurfs wurde auf einem anderen Gerät die Freigabe widerrufen.
    enter(page)
    press(person(page, 1))
    selection(page, stock_key)
    section(page, 'offer')
    stop = dict(before['a:1']['data']['wa'], state='stop')
    change(page, 'a:1', {'wa': stop})
    press(ix(page, 'wa'))
    expect(hub).to_contain_text('Empfänger, Angebot und Text erneut prüfen')
    assert page.evaluate('drafts.length') == 1
    close(page)
    enter(page)
    press(person(page, 1))
    selection(page, stock_key)
    expect(ix(page, 'wa')).to_have_count(0)
    expect(hub.locator('[data-r3-draft]')).to_have_count(0)
    assert page.evaluate('drafts.length') == 1
    close(page)


def withdrawal(page):
    # Auf einem zweiten Gerät bleibt der ursprüngliche Entwurf während des Widerrufs offen.
    second = session('admin', 390, 844)
    pending = enter(second)
    press(person(second, 2))
    selection(second, vkey)
    section(second, 'offer')
    expect(ix(second, 'wa')).to_be_enabled()
    enter(page)
    press(ix(page, 'virtual'))
    press(page.locator(f'#ix-panel [data-ix=r3-offer][data-key="{vkey}"]'))
    page.once('dialog', lambda dialog: dialog.accept())
    press(ix(page, 'withdraw'))
    expect(ix(page, 'withdraw')).to_have_count(0)
    saved = sales(page)[vkey]['data']
    assert saved['status'] == 'withdrawn'
    assert not saved.get('confirmed')
    assert not any(k in saved for k in ('source', 'ownerId', 'vehicleId', 'identity'))
    press(ix(second, 'wa'))
    expect(pending).to_contain_text('Empfänger, Angebot und Text erneut prüfen')
    assert not second.evaluate('drafts.length')
    second.context.close()
    close(page)
    enter(page)
    press(ix(page, 'virtual'))
    expect(page.locator(f'#ix-panel [data-ix=r3-offer][data-key="{vkey}"]')).to_have_count(0)
    press(ix(page, 'leads'))
    press(person(page, 2))
    expect(page.locator(f'#ix-panel [data-ix=r3-select][data-key="{vkey}"]')).to_have_count(0)
    close(page)


def reserve(page):
    hub = enter(page)
    press(ix(page, 'stock'))
    press(hub.locator(f'[data-ix=r3-offer][data-key="{stock_key}"]'))
    press(ix(page, 'edit'))
    form = hub.locator('#r3-stock-form')
    fill(form, status='reserved')
    submit(form)
    expect(hub.locator('#r3-stock-form')).to_have_count(0)
    assert sales(page)[stock_key]['data']['status'] == 'reserved'
    expect(person(page, 1)).to_have_count(0)
    close(page)
    enter(page)
    press(person(page, 1))
    expect(hub.locator(f'[data-ix=r3-select][data-key="{stock_key}"]')).to_have_count(0)
    close(page)


def isolation(page):
    hub = enter(page)
    expect(person(page, 1)).to_be_visible()
    page.evaluate("AH_SYNC.conflict=true;ixHub.sync()")
    expect(hub).not_to_contain_text('Meier')
    page.evaluate("AH_SYNC.conflict=false;ahDesk.reset()")
    enter(page)
    press(ix(page, 'stock'))
    expect(hub).to_contain_text('Kodiaq')
    page.evaluate('ahSyncDisconnect(true)')
    assert page.evaluate("!AA.isOpen && !el('ix-panel').textContent.trim() && !el('aa-messages').textContent.trim()")
    page.evaluate("id=>sessionStorage.setItem('test-user',id)", fixture['users']['other'])
    page.goto(base + '/?garage=2')
    page.get_by_role('button', name='Mit leerem gemeinsamen Bestand starten', exact=True).click()
    page.wait_for_function(ready + ' && ahBills.revision>=0')
    assert sales(page) == {}
    enter(page)
    expect(hub).not_to_contain_text('Meier')
    press(ix(page, 'stock'))
    expect(ix(page, 'new')).to_be_visible()
    expect(hub).not_to_contain_text('Kodiaq')
    close(page)


def mechanic(page):
    press(orb(page))
    expect(page.locator('#ix-panel [data-ix=radar]')).to_have_count(0)
    page.locator('#aa-input').fill('Verkaufsradar')
    press(page.locator('#aa-send'))
    reply = page.locator('#aa-messages .aa-bot').last
    expect(reply).to_be_visible()
    assert all(word not in reply.inner_text() for word in ('Meier', 'Kodiaq', 'Tiguan'))
    expect(ix(page, 'stock')).to_have_count(0)
    assert page.evaluate("""async()=>{
        try{await ahSyncRpc('ah_sales_read');return false;}
        catch(e){return /AH_ADMIN_REQUIRED/.test(e.message)}
    }""")


try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    source = fixtures()
    today = datetime.fromisoformat(source['auftraege'][0]['datum']).date()
    vkey = 'a:radar.virtual.1'
    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        for width, height, theme in [(1440, 900, 'light'), (768, 1024, 'dark'), (390, 844, 'light'), (320, 568, 'dark')]:
            pg = session('admin', width, height, seed=width == 1440)
            if width == 1440:
                seed_profiles(pg)
                before = snapshot(pg)
                stock_key = dealer(pg)
                virtual(pg)
                speech_and_profile(pg)
                assert snapshot(pg) == before
            exercise(pg, theme)
            print(f'Verkaufsradar {width} × {height} geprüft.', flush=True)
            pg.context.close()
        pg = session('admin', 390, 844)
        before = snapshot(pg)
        reminders(pg)
        stale_profile(pg)
        whatsapp(pg)
        withdrawal(pg)
        reserve(pg)
        assert snapshot(pg) == before
        isolation(pg)
        pg.context.close()
        mechanic(session('pascal', 390, 844))
        assert not errors, errors
        assert not external, external
        browser.close()
        print('Verkaufsradar, Bestand, Zustimmung, Kalkulation, Wiedervorlage, Rollen und gesperrte Entwürfe geprüft.')
finally:
    server.terminate()
    server.wait(timeout=6)
