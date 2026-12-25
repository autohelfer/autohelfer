"""Lernen aus Betriebserfahrung in der Kugel. Lokales PostgreSQL, simulierte Stimme und gesperrte externe Verbindungen."""
import json
import os
import re
import shutil
import subprocess
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('TEST_ARTIFACT_DIR', '/tmp/learn'))
shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
errors, external = [], []
zone = ZoneInfo('Europe/Zurich')
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length"
feedback_key, history_key = 'a:learn.feedback', 'a:learn.history'
quote_key = 'a:learn.quotes'
active_key = 'a:radar.stock.test5'
correction = 'Probefahrt einrechnen <test-lernen>'
noon = datetime(2026, 12, 20, 12, tzinfo=zone)


def fixtures():
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    data['mitarbeiter'] = data['mitarbeiter'][:1]
    data['_c'].update(m=1, a=8)
    template = data['auftraege'][0]
    data['auftraege'] = []
    for i in range(7):
        future = i == 6
        date = (noon + timedelta(days=1 - 7 * (6 - i))).date().isoformat()
        line = dict(typ='arbeit', beschreibung='Zahnriemenwechsel', menge=3, preis=175, rabatt=0)
        job = dict(template, id=i + 1, beschreibung=line['beschreibung'], datum=date, geplantH=3,
                   status='geplant' if future else 'fakturiert', abholung='11:00', positionen=[line])
        if not future:
            job.update(zeiterfassung=[dict(start=date + 'T07:00:00Z', stop=date + 'T11:00:00Z',
                                          mechanikerName=job['mechanikerName'])], freigegebenAt=date + 'T11:15:00Z')
        data['auftraege'].append(job)
    # Die Offerte darf Zeitansätze liefern, aber noch keine Werkstattprognose auslösen.
    data['auftraege'].append(dict(job, id=8, datum=noon.date().isoformat(), status='offerte'))
    return data


def session(user, width, height, seed=False):
    mobile = width < 1000
    context = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH', timezone_id='Europe/Zurich',
                                  is_mobile=mobile, has_touch=mobile, reduced_motion='reduce', service_workers='block')
    init = "if(!sessionStorage.getItem('test-user'))sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if seed:
        init += "localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
        init += "localStorage.setItem('ah_mitarbeiter'," + json.dumps(json.dumps(source['mitarbeiter'])) + ");"
    context.grant_permissions(['microphone'],origin=base)
    context.add_init_script(init + """
        window.SpeechRecognition=window.webkitSpeechRecognition=class {
            start(){window.record=this;this.onstart?.()}
            abort(){this.onend?.()}
        };
        window.open=()=>{throw Error('Unerwarteter externer Aufruf')};
    """)

    def local_only(route):
        url = route.request.url
        if url.startswith(base + '/'):
            return route.continue_()
        if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        if route.request.method != 'GET' or route.request.resource_type in ('xhr', 'fetch', 'document'):
            external.append(url)
        return route.abort()

    context.route('**/*', local_only)
    page = context.new_page()
    page.clock.set_fixed_time(noon)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_default_timeout(10000)
    page.goto(base)
    if seed:
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function(ready)
    if user == 'admin':
        page.wait_for_function("ahBills.revision>=0 && !ahBills.busy && !ahBills.pending()")
    return page


def seed_records(page):
    assert page.evaluate("""saveMechKap(Object.fromEntries(loadMitarbeiter().map(m=>
        [m.vorname+' '+m.nachname,mechKapDefault()])),ahShared.rev('capacity'))""")
    page.evaluate("""async today=>{
        const rows=db.auftraege.filter(a=>a.status==='fakturiert').map(a=>({
            id:a.id,auftragId:a.id,kundeId:a.kundeId,datum:a.datum,status:'bezahlt',subtotal:700,
            mwst:8.1,mwstBetrag:56.7,total:756.7,bezahlt:756.7,
            positionen:[{...a.positionen[0],zwischensumme:525},
                {typ:'arbeit',beschreibung:'Wasserpumpe ersetzen',menge:1,preis:175,rabatt:0,zwischensumme:175}]}));
        await ahSyncRpc('ah_invoice_commit',{p_request_id:ahSyncUuid(),p_payload:{action:'import',rows}});
        await ahBills.refresh();
        const garage=AH_SYNC.garage;
        for(let i=0;i<=5;i++){
            const key='a:radar.stock.test'+i;
            const offer={garageId:garage,kind:'stock',marke:'Toyota',modell:'Yaris',gear:'auto',typ:'',
                         price:17000,year:2022,km:50000+i,status:i===5?'active':'sold'};
            const input=i===5?{boughtOn:today}:{boughtOn:'2026-09-01',soldOn:'2026-09-24',
                receipt:'RE-'+i,purchaseNet:'12000',saleNet:'14850',dealVerified:'on'};
            const r=l5Sales.prepare({db,admin:true,garage,today,key,offer,input});
            if(r.error)throw Error(r.error);
            await ahSyncRpc('ah_sales_save',{p_key:key,p_rev:0,p_data:{...offer,deal:r.deal}});
        }
        await ahSyncRefresh();
        showPage('dashboard');
    }""", noon.date().isoformat())
    assert page.evaluate("db.rechnungen.length===6 && db.auftraege.length===8")


def press(element):
    if element.page.viewport_size['width'] < 1000:
        element.tap()
    else:
        element.click()


def orb(page):
    return page.locator('#aa-bubble:visible,#btn-assistent-bar:visible').first


def item(page, key):
    return page.locator(f'#ix-panel [data-ix=l5-{key}]')


def enter(page, capture=False):
    page.evaluate("showPage('dashboard')")
    press(orb(page))
    if capture:
        layout(page, 'einstieg')
    press(page.locator('#ix-panel [data-ix=learn]'))
    hub = page.locator('#ix-panel .l5-shell')
    expect(hub.locator('.l5-menu')).to_be_visible()
    return hub


def category(page, key):
    press(page.locator(f'#ix-panel .l5-menu [data-ix=l5-{key}]'))
    hub = page.locator('#ix-panel .l5-shell')
    if key != 'history':
        card = hub.locator('[data-l5-card]').first
        expect(card).to_be_visible()
        if not card.evaluate('x=>x.open'):
            press(card.locator(':scope>summary'))
    return hub


def close(page):
    press(page.locator('#aa-close'))
    expect(page.locator('#ix-panel')).to_be_empty()
    expect(page.locator('#aa-messages [data-dna-chat]')).to_have_count(0)


def sales(page):
    return page.evaluate("ahSyncRpc('ah_sales_read')")


def snapshot(page):
    base_data = page.evaluate("""async()=>[AH_SYNC.outbox,db.kunden,db.fahrzeuge,db.auftraege,db.rechnungen,
        ahBills.revision,ahShared.rev('capacity'),GARAGE.stundenansatz,await ahSyncRpc('ah_cost_sheet')]""")
    return base_data + [{k: v for k, v in sales(page).items() if k not in (feedback_key, history_key, quote_key)}]


def layout(page, label):
    panel = page.locator('#aa-panel')
    expect(panel).to_be_visible()
    expect(page.locator('#aa-close')).to_be_visible()
    panel.evaluate("""async p=>{
        await Promise.allSettled(p.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished));
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    }""")
    bad = panel.evaluate("""panel=>[panel,document.querySelector('#ix-panel'),...panel.querySelectorAll(
        '#ix-panel :is(button,input,select,output,textarea,summary),#aa-close,#aa-send')].filter(e=>{
        const box=e.getBoundingClientRect();
        if(!box.width)return false;
        return box.left<-1 || box.right>innerWidth+1 || (e===panel && (box.top<-1 || box.bottom>innerHeight+1)) ||
          (!e.matches('input,select,textarea') && e.clientWidth && e.scrollWidth>e.clientWidth+2);
    }).map(e=>[e.id||e.className||e.tagName,e.clientWidth,e.scrollWidth,e.getBoundingClientRect().toJSON()])""")
    width = page.viewport_size['width']
    if os.environ.get('TEST_ARTIFACT_DIR'):
        panel.screenshot(path=str(shots / f'learn-{label}-{width}.png'), animations='disabled')
    assert not bad, (width, label, bad)


def ask(page, question, speech=False):
    replies = page.locator('#aa-messages .aa-bot[data-dna-chat=answer]')
    count = replies.count()
    if speech:
        page.locator('#aa-panel[data-voice=listening]').wait_for()
        page.evaluate("""transcript=>{
            const result=[{transcript}];
            result.isFinal=true;record.onresult({results:[result]});
        }""", question)
    else:
        page.locator('#aa-input').fill(question)
        press(page.locator('#aa-send'))
    expect(replies).to_have_count(count + 1)
    expect(replies.last).to_be_visible()
    return replies.last


def exercise(page, theme):
    page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
    before = snapshot(page)
    hub = enter(page, capture=True)
    for key, expected in [
            ('work', ['Zahnriemenwechsel', 'Offerte 8 mit 180 Min.']), ('quote', ['Wasserpumpe ersetzen']),
            ('sales', ['Yaris', '23 Tage', re.compile('2[’\' ]?850')]),
            ('plan', ['Montag', 'Auslastung', 'Freigabe']),
            ('history', ['Yaris'])]:
        category(page, key)
        for text in expected:
            expect(hub).to_contain_text(text, ignore_case=True)
        assert not re.search(r'\b(?:NaN|undefined|Infinity)\b', hub.inner_text())
        if key == 'work':
            source_list = hub.locator('[data-l5-card] .l5-info').first
            press(source_list.locator('summary'))
            expect(source_list).to_contain_text('240 Min.')
            press(source_list.locator('summary'))
        if key == 'history':
            expect(hub.locator('[data-l5-row]')).to_have_count(3)
        page.locator('#ix-panel').evaluate('el=>el.scrollTop=0')
        layout(page, key)
    estimates = sales(page)[quote_key]
    assert estimates['rev'] == 1
    rows = estimates['data']['rows']
    assert len(rows) == 1 and rows[0][0] == 8 and rows[0][2:] == [180, '2026-12-20']
    frozen = sales(page)[history_key]
    assert {r['kind']: r['value'] for r in frozen['data']['rows']} == {'work': 240, 'sales': 23, 'plan': 58.8}
    press(item(page, 'refresh'))
    expect(hub.locator('.l5-menu')).to_be_visible()
    close(page)
    assert sales(page)[history_key] == frozen and feedback_key not in sales(page)
    assert snapshot(page) == before


def voice(page):
    before = snapshot(page)
    page.evaluate("()=>{ahDesk.reset();showPage('dashboard')}")
    orb(page).click(delay=700)
    answer = ask(page, 'Was hast Du gelernt?', speech=True)
    expect(answer.locator('button').first).to_be_visible()
    press(answer.locator('button').first)
    expect(page.locator('.l5-shell')).to_be_visible()
    answer = ask(page, 'Wie genau sind deine Prognosen?')
    press(answer.locator('button').first)
    expect(page.locator('.l5-shell [data-l5-row]')).to_have_count(3)
    assert page.evaluate("AA.history.length===0")
    close(page)
    assert before == snapshot(page)


def feedback(page):
    stale = session('admin', 768, 1024)
    page.evaluate('ahSyncRefresh()')
    before = snapshot(page)
    hub = enter(page)
    category(page, 'work')
    row = hub.locator('[data-l5-card]').first

    def action(key):
        if not row.evaluate('x=>x.open'):
            press(row.locator(':scope>summary'))
        press(row.locator(f'[data-ix=l5-{key}]').first)

    # Zwei Geräte sehen dieselbe erste Fassung. Das zweite darf sie nicht blind überschreiben.
    outdated = enter(stale)
    category(stale, 'work')
    press(item(stale, 'correct').first)
    outdated.locator('[name=correction]').fill('Veraltete Rückmeldung')
    action('confirm')
    expect(hub.locator('[data-l5-state=confirmed]')).to_be_visible()
    saved = sales(page)[feedback_key]
    press(item(stale, 'save'))
    expect(outdated.locator('.l5-error').filter(has_text=re.compile('aktualisieren', re.I)).first).to_be_visible()
    assert sales(page)[feedback_key] == saved
    stale.context.close()
    action('undo')
    expect(hub.locator('[data-l5-state=confirmed]')).to_have_count(0)
    action('dismiss')
    expect(hub.locator('[data-l5-state=dismissed]')).to_be_visible()
    action('undo')
    expect(hub.locator('[data-l5-state=dismissed]')).to_have_count(0)
    action('correct')
    field = hub.locator('[name=correction]')
    expect(field).to_be_visible()
    stored = sales(page)[feedback_key]
    press(item(page, 'save'))
    expect(field).to_be_visible()
    assert sales(page)[feedback_key] == stored
    field.fill(correction)
    hub.locator('[name=minutes]').fill('255')
    layout(page, 'korrektur')
    press(item(page, 'save'))
    expect(hub.locator('[data-l5-state=corrected]')).to_be_visible()
    expect(hub).to_contain_text(correction)
    expect(hub.locator('test-lernen')).to_have_count(0)
    close(page)
    assert before == snapshot(page)
    assert page.evaluate("""secret=>![...Object.values(localStorage),...Object.values(sessionStorage)]
        .some(value=>value.includes(secret))""", correction)
    second = session('admin', 390, 844)
    other = enter(second)
    category(second, 'work')
    expect(other).to_contain_text(correction)
    expect(other.locator('[data-l5-state=corrected]')).to_be_visible()
    assert before == snapshot(second)
    close(second)
    draft(second, expected=255)
    second.context.close()


def draft(page, expected=240, via_card=False):
    before = snapshot(page)
    if via_card:
        enter(page)
        category(page, 'work')
        press(item(page, 'job').first)
    else:
        page.evaluate("openModal('auftrag',7)")
    assert page.evaluate('_editAuftragId') == (8 if via_card else 7)
    panel = page.locator('#l5-draft')
    press(panel.locator(':scope>summary'))
    hours = page.locator('#a-geplant')
    notes = page.locator('#a-notizen')
    assert float(hours.input_value()) == 3 and 'Wasserpumpe' not in notes.input_value()
    press(panel.locator('[data-l5-apply=work]'))
    assert float(hours.input_value()) * 60 == expected
    press(panel.locator('[data-l5-apply=quote]'))
    expect(notes).to_have_value(re.compile('.*Wasserpumpe.*', re.S))
    press(page.locator('#btn-close-auftrag'))
    assert before == snapshot(page)
    page.evaluate("openModal('auftrag',1)")
    expect(panel).to_be_hidden()
    page.evaluate("closeModal('auftrag')")


def sold(page):
    # Neuer Abschluss im echten Bestandsformular. Prognose vom Dezember muss unverändert bleiben.
    final = noon + timedelta(days=20)
    page.clock.set_fixed_time(final)
    page.evaluate("()=>{showPage('dashboard');ixHub.sync()}")
    before = sales(page)
    enter(page)
    category(page, 'sales')
    press(item(page, 'stock').first)
    hub = page.locator('#ix-panel')
    expect(hub.locator('.r3-shell')).to_contain_text('Yaris')
    press(hub.locator('[data-ix=r3-edit]'))
    form = page.locator('#r3-stock-form')
    form.locator('[name=status]').select_option('sold')
    press(form.locator('[data-l5-deal]>summary'))
    expect(form.locator('[name=boughtOn]')).to_have_value(noon.date().isoformat())
    for name, value in dict(soldOn=final.date().isoformat(), receipt='RE-10',
                            purchaseNet='14000', saleNet='17100').items():
        form.locator(f'[name={name}]').fill(value)
    save = form.locator('[type=submit]')
    checked = form.locator('[name=dealVerified]')
    expect(checked).not_to_be_checked()
    press(save)
    expect(form).to_be_visible()
    assert sales(page)[active_key] == before[active_key]
    expect(form).to_contain_text('Abschluss anhand')
    form.locator('[name=receipt]').fill('RE-0')
    checked.check()
    press(save)
    expect(form).to_be_visible()
    assert sales(page)[active_key] == before[active_key]
    expect(form).to_contain_text('Beleg bereits')
    layout(page, 'verkauf')
    form.locator('[name=receipt]').fill('RE-10')
    checked.check()
    press(save)
    expect(form).to_have_count(0)
    assert sales(page)[active_key]['data']['status'] == 'sold'
    close(page)
    enter(page)
    learning = category(page, 'history')
    record = learning.locator('[data-l5-row]').filter(has_text='Yaris')
    expect(record).to_contain_text('23 Tage')
    expect(record).to_contain_text('20 Tage')
    assert sales(page)[history_key]['data']['rows'] == before[history_key]['data']['rows']
    layout(page, 'abgleich')
    close(page)


def isolation(page):
    hub = enter(page)
    category(page, 'work')
    expect(hub).to_contain_text(correction)
    page.evaluate('AH_SYNC.conflict=true;ixHub.sync()')
    expect(hub).to_have_count(0)
    page.evaluate('AH_SYNC.conflict=false;ahDesk.reset()')
    enter(page)
    category(page, 'sales')
    expect(hub).to_contain_text('Yaris')
    page.evaluate("""()=>{
        const real=ahSyncRpc;
        ahSyncRpc=(name,args)=>name==='ah_sales_read'?
            Promise.reject(Object.assign(Error('AH_ADMIN_REQUIRED'),{code:'42501'})):real(name,args);
    }""")
    press(item(page, 'refresh'))
    expect(hub).to_have_count(0)
    expect(page.locator('#aa-messages')).not_to_contain_text('Yaris')
    page.evaluate("ahSyncDisconnect(true)")
    page.evaluate("id=>sessionStorage.setItem('test-user',id)", fixture['users']['other'])
    page.goto(base + '/?garage=2')
    page.get_by_role('button', name='Mit leerem gemeinsamen Bestand starten', exact=True).click()
    page.wait_for_function(ready + ' && ahBills.revision>=0')
    assert sales(page) == {}
    enter(page)
    for key in ('work', 'quote', 'sales', 'plan', 'history'):
        press(hub.locator(f'.l5-menu [data-ix=l5-{key}]'))
        expect(hub.locator('[data-l5-card],[data-l5-row]')).to_have_count(0)
        for secret in (correction, 'Yaris', 'Zahnriemen', 'Wasserpumpe'):
            expect(hub).not_to_contain_text(secret)
    close(page)
    assert sales(page) == {}


def mechanic(page):
    press(orb(page))
    expect(page.locator('#ix-panel [data-ix=learn],.l5-shell')).to_have_count(0)
    answers = page.locator('#aa-messages .aa-bot')
    for question in ['Was hast Du gelernt?', 'Wie genau sind deine Prognosen?']:
        before = answers.count()
        page.locator('#aa-input').fill(question)
        press(page.locator('#aa-send'))
        expect(answers).to_have_count(before + 1)
        assert all(text not in answers.last.inner_text() for text in (correction, 'Yaris', 'Wasserpumpe', 'CHF'))
        expect(answers.last.locator('button')).to_have_count(0)
    for key in (history_key, feedback_key, quote_key):
        assert page.evaluate("""async key=>{
            for(const [rpc,args] of [['ah_sales_read',{p_key:key}],['ah_sales_save',{p_key:key,p_rev:0,p_data:{}}]]){
                try{await ahSyncRpc(rpc,args);return false}
                catch(e){if(!/AH_ADMIN_REQUIRED/.test(e.message))return false}
            }
            return true;
        }""", key)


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
                seed_records(pg)
            exercise(pg, theme)
            print(f'Lernbereiche und Prognosen {width} × {height} geprüft.', flush=True)
            if width == 1440:
                voice(pg)
                draft(pg, via_card=True)
                print('Sprache, Dauer und Offertenvorschläge im Entwurf geprüft.', flush=True)
            pg.context.close()
        pg = session('admin', 390, 844)
        feedback(pg)
        print('Bestätigen, Ablehnen, Korrigieren und Synchronisierung geprüft.', flush=True)
        isolation(pg)
        pg.context.close()
        mechanic(session('pascal', 390, 844))
        print('Rechte und Garagenwechsel geprüft.', flush=True)
        sold(session('admin', 390, 844))
        assert not errors, errors
        assert not external, external
        browser.close()
        print('Prognose und tatsächlicher Verkauf geprüft. Keine externen Aktionen oder Browserfehler.')
finally:
    server.terminate()
    server.wait(timeout=6)
