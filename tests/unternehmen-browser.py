"""Unternehmen in der Kugel, mit lokalem PostgreSQL, Testgarage und gesperrtem Internet."""
import json
import os
import shutil
import subprocess
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('TEST_ARTIFACT_DIR', '/tmp/unternehmen'))
shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
errors = []
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length"


def session(user, width, height, seed=False):
    mobile = width < 1000
    ctx = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH', timezone_id='Europe/Zurich',
                              is_mobile=mobile, has_touch=mobile, reduced_motion='reduce')
    init = "if(!sessionStorage.getItem('test-user'))sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if seed:
        init += "localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
        init += "localStorage.setItem('ah_mitarbeiter'," + json.dumps(json.dumps(source['mitarbeiter'])) + ");"
    ctx.grant_permissions(['microphone'],origin=base)
    ctx.add_init_script(init)

    def local_only(route):
        url = route.request.url
        if url.startswith(base + '/'):
            return route.continue_()
        if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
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


def costs(page, revision, material):
    page.evaluate("""async ([revision,material])=>{
        await ahSyncRpc('ah_cost_sheet',{p_job:1,p_revision:revision,p_values:{rate:65,hours:2,material,external:10}});
        await ahCost.refresh();
    }""", [revision, material])


def seed_invoice(page):
    page.evaluate("""()=>{
        Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'});
        openRechnungFromAuftrag(1);
    }""")
    expect(page.locator('#t-subtotal')).to_have_text('CHF 470.00')
    page.locator('#btn-save-rechnung').click()
    page.wait_for_function("""db.rechnungen[0]?._rev && db.rechnungen[0].snapshot.auftrag.id===1 &&
        db.auftraege.find(a=>a.id===1).status==='fakturiert' && !ahBills.busy""")
    costs(page, 0, 75)
    assert page.evaluate("""saveMechKap(Object.fromEntries(loadMitarbeiter().map(m=>
        [m.vorname+' '+m.nachname,mechKapDefault()])),ahShared.rev('capacity'))""")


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
        '#ix-panel button,#ix-panel input,#ix-panel select,#ix-panel output,#aa-close,#aa-send')].filter(e=>{
        const box=e.getBoundingClientRect();
        if(!box.width)return false;
        return box.left < -1 || box.right>innerWidth+1 ||
          (e===panel && (box.top< -1 || box.bottom>innerHeight+1)) ||
          (!e.matches('input,select') && e.clientWidth && e.scrollWidth>e.clientWidth+2);
    }).map(e=>[e.id||e.className||e.tagName,e.clientWidth,e.scrollWidth,e.getBoundingClientRect().toJSON()])""")
    width = page.viewport_size['width']
    page.screenshot(path=str(shots / f'dna-{label}-{width}.png'), animations='disabled')
    if width == 1440:
        panel.screenshot(path=str(shots / f'dna-{label}-panel.png'), animations='disabled')
    assert not bad, (width, label, bad)


def snapshot(page):
    return page.evaluate("""async()=>[AH_SYNC.revision,AH_SYNC.outbox,db.kunden,db.fahrzeuge,db.auftraege,
        db.rechnungen,ahBills.revision,ahShared.rev('capacity'),GARAGE.stundenansatz,await ahSyncRpc('ah_cost_sheet')]""")


def enter(page):
    press(orb(page))
    press(page.locator('#ix-panel [data-ix=business]'))
    return page.locator('#ix-panel')


def fixtures():
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    data['kunden'][0].update(vorname='', nachname='Testkunde')
    jobs = data['auftraege']
    now = datetime.now(ZoneInfo('Europe/Zurich'))
    start = now.replace(hour=7, minute=30, second=0, microsecond=0)
    if start + timedelta(hours=2) > now:
        start -= timedelta(days=1)
    jobs[0].update(status='freigegeben', kmAusgang='85000',
                   zeiterfassung=[dict(start=start.isoformat(), stop=(start+timedelta(hours=2)).isoformat())],
                   positionen=[dict(typ='arbeit', beschreibung='Service', menge=2, preis=175, rabatt=0)],
                   material=[dict(typ='material', beschreibung='Öl und Filter', menge=1, preis=120, rabatt=0)])
    jobs[1].update(status='freigegeben', positionen=[
        dict(typ='arbeit', beschreibung='Bremsen vorne', menge=1, preis=395, rabatt=0)])
    jobs[2].update(status='fertig')
    return data


def simulator(page, hub):
    press(hub.locator('[data-ix=dna-sim]'))
    scenario = hub.locator('[data-dna-scenario]')
    rate = hub.locator('[data-dna-field=next]')
    slider = hub.locator('[data-dna-slider]')
    output = hub.locator('[data-dna-result]')
    expect(scenario).to_have_value('rate')
    expect(rate).to_have_value('185')
    assert "+CHF 35'000" in output.inner_text().replace('’', "'")
    layout(page, 'simulator')
    slider.fill('180')
    expect(rate).to_have_value('180')
    assert "+CHF 17'500" in output.inner_text().replace('’', "'")
    rate.fill('-1')
    expect(output).to_contain_text('Berechnung offen')
    rate.fill('191')
    expect(slider).to_have_value('191')
    page.evaluate('ahSyncRefresh()')
    expect(rate).to_have_value('191')
    expect(rate).to_be_focused()
    for key in ['mechanic', 'sales', 'commission', 'lift', 'hours', 'stock', 'space']:
        scenario.select_option(key)
        expect(output.locator('strong')).to_be_visible()
        if page.viewport_size['width'] == 320:
            layout(page, key)
    scenario.select_option('mechanic')
    hub.locator('[data-dna-field=payroll]').fill('347512.85')
    scenario.select_option('rate')
    expect(rate).to_have_value('191')
    press(page.locator('#aa-close'))
    assert page.evaluate("""![...Object.values(localStorage),...Object.values(sessionStorage)]
        .some(x=>x.includes('347512.85'))""")
    enter(page)
    press(hub.locator('[data-ix=dna-sim]'))
    expect(rate).to_have_value('185')


def exercise(page, theme):
    page.evaluate("t=>{showPage('dashboard');document.documentElement.dataset.theme=t}", theme)
    page.evaluate("ahSyncRefresh()")
    before = snapshot(page)
    hub = enter(page)
    expect(hub.locator('[data-ix=dna-overview]')).to_have_attribute('aria-pressed', 'true')
    expect(hub.locator('[data-ix=dna-month]')).to_have_attribute('aria-pressed', 'true')
    for phrase in ('Nettoumsatz', 'Deckungsbeitrag', 'Materialmarge', 'Zu verrechnen', 'Produktivität',
                   '255.00', '45.00', '395.00'):
        expect(hub).to_contain_text(phrase)
    layout(page, 'cockpit')
    service = hub.locator('[data-dna-section=service]')
    press(service.locator('summary'))
    for phrase in ('Service', 'CHF 470.00 netto', 'CHF 255.00', '54.26 %'):
        expect(service).to_contain_text(phrase)
    first = source['auftraege'][0]
    if first['zeiterfassung'][0]['start'][:7] == first['datum'][:7]:
        presence = hub.locator('[name=dna-presence]')
        presence.fill('1')
        expect(hub.locator('[data-dna-productivity]')).to_have_text('Eingabe prüfen')
        presence.fill('4')
        expect(hub.locator('[data-dna-productivity]')).to_have_text('50 %')
    for key in ('day', 'year', 'month'):
        choice = hub.locator('[data-ix=dna-' + key + ']')
        expect(choice).to_contain_text('470')
        press(choice)
        expect(choice).to_have_attribute('aria-pressed', 'true')
        expect(hub).to_contain_text('255.00')
    press(hub.locator('[data-ix=dna-control][aria-pressed]'))
    expect(hub).to_contain_text('395.00')
    job = hub.locator('[data-ix=dna-job][data-job="2"]')
    expect(job).to_be_visible()
    layout(page, 'kontrolle')
    simulator(page, hub)
    press(hub.locator('[data-ix=dna-control]'))
    press(job)
    expect(page.locator('#ah-sheet')).to_be_visible()
    expect(page.locator('#ah-sheet')).to_contain_text('Bremsen vorne')
    page.evaluate('ahSheet.close()')
    after = snapshot(page)
    assert before == after, [idx for idx, (old, new) in enumerate(zip(before, after)) if old != new]


def speech(page):
    replies = page.locator('#aa-messages .aa-bot')

    def ask(question):
        count = replies.count()
        page.locator('#aa-input').fill(question)
        page.locator('#aa-send').click()
        expect(replies).to_have_count(count + 1)
        return replies.last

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
        const result=[{transcript:'Was passiert, wenn ich den Stundenansatz von CHF 175 auf CHF 185 erhöhe?'}];
        result.isFinal=true;record.onresult({results:[result]});
    }""")
    original = replies.filter(has_text='CHF 10.00').get_by_role('button', name='Simulator öffnen')
    original.click()
    expect(page.locator('#ix-panel [data-dna-field=base]')).to_have_value('175')
    rate = page.locator('#ix-panel [data-dna-field=next]')
    expect(rate).to_have_value('185')
    rate.fill('203')
    reply = ask('Kann ich mir einen zusätzlichen Mechaniker leisten?')
    reply.get_by_role('button', name='Simulator öffnen').click()
    expect(page.locator('#ix-panel [data-dna-scenario]')).to_have_value('mechanic')
    for request in ('Umsatz heute', 'Und diesen Monat?', 'Und dieses Jahr?'):
        reply = ask(request)
        expect(reply).to_contain_text('CHF 470')
        expect(reply).to_contain_text('CHF 255')
    original.click()
    expect(rate).to_have_value('185')
    reply = ask('Verrechnungspotenzial')
    expect(reply).to_have_attribute('data-dna-chat', 'answer')
    expect(reply).to_contain_text('CHF 395.00')
    reply.get_by_role('button', name='Auftragskontrolle öffnen').click()
    expect(page.locator('#ix-panel [data-ix=dna-control]')).to_have_attribute('aria-pressed', 'true')
    page.locator('#aa-close').click()
    expect(page.locator('#aa-messages [data-dna-chat]')).to_have_count(0)
    for phrase in ('Verrechnungspotenzial', 'CHF 395.00', 'Auftragskontrolle öffnen', 'Simulator öffnen'):
        expect(page.locator('#aa-messages')).not_to_contain_text(phrase)


def sync_and_switch(page):
    hub = enter(page)
    expect(hub).to_contain_text('255.00')
    costs(page, 1, 85)
    expect(hub).to_contain_text('245.00')
    expect(hub).not_to_contain_text('255.00')
    expect(hub).to_contain_text('CHF 35.00')
    # Bei einer Störung bleiben Nettobeträge verfügbar, alte Margen dagegen ausgeblendet.
    page.evaluate("""async()=>{
        const real=ahSyncRpc;
        try{
            ahSyncRpc=(name,args)=>name==='ah_cost_sheet'?Promise.reject(Error('offline')):real(name,args);
            await ahCost.refresh();
        } finally {ahSyncRpc=real;}
    }""")
    expect(hub).to_contain_text('Kostenabgleich offen')
    expect(hub).to_contain_text('CHF 470.00')
    for amount in ('CHF 245.00', 'CHF 35.00'):
        expect(hub).not_to_contain_text(amount)
    page.evaluate('ahCost.refresh()')
    expect(hub).to_contain_text('CHF 245.00')
    # Rechnungsabgleich fehlgeschlagen. Trotz im Speicher verbliebener Rechnung Zahlen ausblenden.
    page.evaluate("""async()=>{
        const real=ahSyncRpc;
        try{
            ahSyncRpc=(name,args)=>name==='ah_invoice_state'?Promise.reject(Error('offline')):real(name,args);
            await ahSyncRefresh();
        } finally {ahSyncRpc=real;}
    }""")
    expect(hub).not_to_contain_text('470')
    expect(hub).not_to_contain_text('245.00')
    page.evaluate("ahSyncRefresh()")
    expect(hub).to_contain_text('245.00')
    for conflict in ('outbox', 'conflict'):
        page.evaluate("""key=>{
            const saved=AH_SYNC[key];
            try{AH_SYNC[key]=key==='outbox'?[{}]:true;ixHub.sync()}finally{AH_SYNC[key]=saved}
        }""", conflict)
        expect(hub).not_to_contain_text('245.00')
        page.evaluate('ahDesk.reset()')
        enter(page)
        expect(hub).to_contain_text('245.00')
    page.evaluate("ahSyncDisconnect(true)")
    assert page.evaluate("!AA.isOpen && !el('ix-panel').textContent.trim() && !el('aa-messages').textContent.trim()")
    page.evaluate("id=>sessionStorage.setItem('test-user',id)", fixture['users']['other'])
    page.goto(base + '/?garage=2')
    page.get_by_role('button', name='Mit leerem gemeinsamen Bestand starten', exact=True).click()
    page.wait_for_function(ready + ' && ahBills.revision>=0')
    assert not page.evaluate("db.rechnungen.length || db.auftraege.length")
    page.evaluate("showPage('dashboard')")
    enter(page)
    expect(hub).to_contain_text('Nettoumsatz')
    for value in ('470.00', '245.00', '395.00', 'Bremsen vorne'):
        expect(hub).not_to_contain_text(value)


def mechanic(page):
    press(orb(page))
    expect(page.locator('#ix-panel [data-ix=business]')).to_have_count(0)
    page.locator('#aa-input').fill('Verrechnungspotenzial')
    press(page.locator('#aa-send'))
    reply = page.locator('#aa-messages .aa-bot').last
    expect(reply).to_be_visible()
    assert not page.evaluate("db.rechnungen.length")
    assert all(t not in reply.inner_text() for t in ('395.00', '245.00', '470.00', 'Auftragskontrolle öffnen'))
    expect(page.locator('#ix-panel [data-ix=dna-overview]')).to_have_count(0)


try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    source = fixtures()
    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        for width, height, theme in [(1440, 900, 'light'), (768, 1024, 'dark'), (390, 844, 'light'), (320, 568, 'dark')]:
            pg = session('admin', width, height, seed=width == 1440)
            if width == 1440:
                seed_invoice(pg)
            exercise(pg, theme)
            if width == 1440:
                speech(pg)
            pg.context.close()
        pg = session('admin', 1440, 900)
        sync_and_switch(pg)
        pg.context.close()
        mechanic(session('pascal', 390, 844))
        assert not errors, errors
        browser.close()
        print('Unternehmen, Nachkalkulation, Kontrolle, Simulation, Sprache, Abgleich und Rollen bestanden.')
finally:
    server.terminate()
    server.wait(timeout=6)
