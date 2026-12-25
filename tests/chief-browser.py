"""Digitaler Geschäftsführer in der Kugel. Lokales PostgreSQL, simulierte Stimme und gesperrte externe Verbindungen."""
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
shots = Path(os.environ.get('TEST_ARTIFACT_DIR', '/tmp/chief'))
shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
errors, external = [], []
zone = ZoneInfo('Europe/Zurich')
ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length"
memory_key = 'a:chief.memory'
goal = 'Lagerkosten prüfen <test-chief>'
priority = 'Erst Anlieferung für Halle 2 klären'
questions = [
    'Guten Morgen Autohelfer. Was muss ich heute wissen?',
    'Wo verlieren wir momentan Geld?',
    'Was würde ich heute übersehen?',
    'Wie kann ich nächste Woche die Werkstatt füllen?',
    'Welchen Kunden sollte ich heute persönlich anrufen?',
    'Wie steht meine Garage im Vergleich zum letzten Monat da?',
]


def fixtures():
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    data['kunden'][0].update(mobile='+41 79 000 00 01')
    # Die zweite Person hat eine Kontaktsperre und darf in der Anrufliste nicht empfohlen werden.
    data['kunden'].append(dict(data['kunden'][0], id=2, vorname='Ben', nachname='Gesperrt', mobile='+41 79 000 00 02'))
    data['_c']['k'] = len(data['kunden'])
    data['fahrzeuge'][0]['modell'] = 'Tiguan'
    jobs = data['auftraege']
    jobs[0].update(status='freigegeben', kmAusgang='85000',
                   positionen=[dict(typ='arbeit', beschreibung='Service', menge=2, preis=175, rabatt=0)],
                   material=[dict(typ='material', beschreibung='Öl und Filter', menge=1, preis=120, rabatt=0)])
    jobs[1].update(status='freigegeben', positionen=[
        dict(typ='arbeit', beschreibung='Bremsen vorne', menge=1, preis=395, rabatt=0)])
    jobs[2].update(status='fertig')
    jobs[3].update(ankunft='08:00', abholung='10:30')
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
    page.evaluate("""()=>{
        Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'});
        openRechnungFromAuftrag(1);
    }""")
    expect(page.locator('#t-subtotal')).to_have_text('CHF 470.00')
    page.locator('#btn-save-rechnung').click()
    page.wait_for_function("""db.rechnungen[0]?._rev && db.rechnungen[0].snapshot.auftrag.id===1 &&
        db.auftraege.find(a=>a.id===1).status==='fakturiert' && !ahBills.busy""")
    assert page.evaluate("""saveMechKap(Object.fromEntries(loadMitarbeiter().map(m=>
        [m.vorname+' '+m.nachname,mechKapDefault()])),ahShared.rev('capacity'))""")
    page.evaluate("""async today=>{
        await ahSyncRpc('ah_cost_sheet',{p_job:1,p_revision:0,p_values:{rate:65,hours:2,material:75,external:10}});
        await ahCost.refresh();
        const wa=(id,state)=>({state,dest:'4179000000'+id,at:new Date().toISOString(),source:'Testgarage'});
        const profile={wish:true,model:'Skoda Kodiaq',budget:'35000',gear:'auto',
            radarFollow:{date:today,note:'Besichtigung und Eintausch abklären'}};
        for(const [key,data] of Object.entries({
            'a:1':{...profile,wa:wa(1,'ok')},'a:2':{...profile,wa:wa(2,'stop')},
            'a:radar.stock.test':{garageId:AH_SYNC.garage,kind:'stock',marke:'Škoda',modell:'Kodiaq',typ:'SUV',
                year:2021,price:31900,km:51200,gear:'auto',status:'active'}
        }))await ahSyncRpc('ah_sales_save',{p_key:key,p_rev:0,p_data:data});
        await ahSyncRefresh();
        showPage('dashboard');
    }""", noon.date().isoformat())


def press(element):
    if element.page.viewport_size['width'] < 1000:
        element.tap()
    else:
        element.click()


def orb(page):
    return page.locator('#aa-bubble:visible,#btn-assistent-bar:visible').first


def ix(page, key):
    scope = '.ix-tabs ' if key in ('today', 'week', 'month', 'memory') else ''
    return page.locator(f'#ix-panel {scope}[data-ix=g4-{key}]')


def section(page, key):
    node = page.locator(f'#ix-panel [data-g4-area={key}]')
    expect(node).to_be_visible()
    if not node.evaluate("d=>d.open"):
        press(node.locator(':scope>summary'))
    return node


def enter(page):
    page.evaluate("showPage('dashboard')")
    press(orb(page))
    press(page.locator('#ix-panel [data-ix=chief]'))
    expect(ix(page, 'today')).to_be_visible()
    return page.locator('#ix-panel')


def close(page):
    press(page.locator('#aa-close'))
    expect(page.locator('#ix-panel')).to_be_empty()
    expect(page.locator('#aa-messages [data-dna-chat]')).to_have_count(0)


def sales(page):
    return page.evaluate("ahSyncRpc('ah_sales_read')")


def snapshot(page):
    base_data = page.evaluate("""async()=>[AH_SYNC.outbox,db.kunden,db.fahrzeuge,db.auftraege,db.rechnungen,
        ahBills.revision,ahShared.rev('capacity'),GARAGE.stundenansatz,await ahSyncRpc('ah_cost_sheet')]""")
    return base_data + [{k: v for k, v in sales(page).items() if k != memory_key}]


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
        panel.screenshot(path=str(shots / f'chief-{label}-{width}.png'), animations='disabled')
    assert not bad, (width, label, bad)


def exercise(page, theme):
    page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
    before = snapshot(page)
    hub = enter(page)
    expect(hub.locator('[data-g4-brief]')).to_contain_text('Morgenbriefing')
    expect(hub.locator('[data-g4-brief]')).to_have_attribute('data-g4-level', 'urgent')
    for node in ('av-main', 'av-mobile', 'av-desktop'):
        expect(page.locator('#' + node)).to_have_attribute('data-ix-signal', 'urgent')
    layout(page, 'morgen')
    expect(section(page, 'urgent')).to_contain_text('Rückstand')
    expect(section(page, 'urgent')).to_contain_text('Abnahme')
    finance = section(page, 'finance')
    expect(finance).to_contain_text('CHF 395.00')
    expect(finance).to_contain_text('CHF 255.00')
    sell = section(page, 'sales')
    expect(sell).to_contain_text('Kodiaq')
    expect(sell).to_contain_text('Sandra Meier')
    expect(sell).not_to_contain_text('Ben Gesperrt')
    expect(sell).not_to_contain_text('41790000001')
    expect(section(page, 'workshop')).to_contain_text('Tagesplan')
    expect(section(page, 'future')).to_contain_text('MFK')
    layout(page, 'bereiche')
    for key, title in [('week', 'Wochenbericht'), ('month', 'Monatsbericht')]:
        press(ix(page, key))
        report = hub.locator('.g4-report')
        expect(report).to_contain_text(title)
        expect(report).to_contain_text('Nettoumsatz')
        expect(report).to_contain_text('Auslastung')
        assert not re.search(r'\b(?:NaN|undefined|Infinity)\b', report.inner_text())
        layout(page, key)
    press(ix(page, 'memory'))
    press(hub.locator('[data-g4-mem=new]'))
    expect(hub.locator('[name=confirmed]')).not_to_be_checked()
    layout(page, 'formular')
    press(hub.locator('[data-g4-mem=cancel]'))
    press(ix(page, 'today'))
    expect(hub.locator('[data-g4-brief]')).to_be_visible()
    press(ix(page, 'refresh'))
    expect(hub.locator('[data-g4-area=finance]')).to_contain_text('395.00')
    close(page)
    assert before == snapshot(page)
    assert memory_key not in sales(page)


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


def speech(page):
    before = snapshot(page)
    page.evaluate("()=>{ahDesk.reset();showPage('dashboard')}")
    orb(page).click(delay=700)
    first = ask(page, questions[0], speech=True)
    expect(first).to_contain_text(re.compile('Abnahme|Rückstand|Abholung|Termine'))
    expect(first.locator('button').first).to_be_visible()
    expect(ask(page, questions[1])).to_contain_text('395.00')
    expect(ask(page, questions[2])).to_contain_text(re.compile('Abnahme|Rückstand|Abholung|Termine'))
    expect(ask(page, questions[3])).to_contain_text(re.compile('Woche|Kapazität|Planstunden'))
    contacts = ask(page, questions[4])
    expect(contacts).to_contain_text('Sandra Meier')
    expect(contacts).to_contain_text('Telefonfreigabe')
    expect(contacts).not_to_contain_text('Ben Gesperrt')
    expect(contacts).not_to_contain_text('41790000001')
    follow_up = ask(page, 'Wer genau?')
    expect(follow_up).to_contain_text('Sandra Meier')
    expect(follow_up).not_to_contain_text('Ben Gesperrt')
    expect(ask(page, questions[5])).to_contain_text('470.00')
    proposed = ask(page, 'Merke dir, die Marge prüfen')
    press(proposed.locator('button').first)
    proposal = page.locator('#g4-memory-form')
    expect(proposal.locator('[name=text]')).to_have_value(re.compile('Marge prüfen'))
    expect(proposal.locator('[name=confirmed]')).not_to_be_checked()
    press(proposal.locator('[data-g4-mem=cancel]'))
    assert memory_key not in sales(page)
    assert page.evaluate("AA.history.length===0")
    close(page)
    expect(page.locator('#aa-messages')).not_to_contain_text('Meier')
    enter(page)
    finance = section(page, 'finance')
    press(finance.locator('[data-ix=g4-discuss]').first)
    reply = page.locator('#aa-messages .aa-bot[data-dna-chat=answer]').last
    expect(reply).to_be_visible()
    expect(reply).to_contain_text(re.compile('Rechnung|Beträge|CHF|Verrechnung|Deckungsbeitrag'))
    close(page)
    assert before == snapshot(page)


def shortcuts(page):
    before = snapshot(page)
    hub = enter(page)
    finance = section(page, 'finance')
    press(finance.locator('[data-g4-kind=unbilled] [data-ix=g4-item]').first)
    expect(page.locator('#ah-sheet')).to_be_visible()
    expect(page.locator('#ah-sheet')).to_contain_text('Bremsen vorne')
    page.evaluate('ahSheet.close()')
    enter(page)
    sell = section(page, 'sales')
    press(sell.locator('[data-g4-kind=calls] [data-ix=g4-item]').first)
    expect(hub.locator('.r3-shell h2')).to_have_text('Sandra Meier')
    expect(hub.locator('[data-ix=r3-select]')).to_contain_text('Kodiaq')
    close(page)
    enter(page)
    sell = section(page, 'sales')
    press(sell.locator('[data-g4-kind=matches] [data-ix=g4-item]').first)
    expect(hub.locator('.r3-spot')).to_contain_text('Kodiaq')
    close(page)
    assert before == snapshot(page)


def calendar(page):
    # Vor der ersten Abholfrist gibt es bereits eine Abnahme und einen offenen Auftrag.
    page.clock.set_fixed_time(noon.replace(hour=8))
    page.evaluate('ixHub.sync()')
    hub = enter(page)
    expect(hub.locator('[data-g4-brief]')).to_have_attribute('data-g4-level', 'attention')
    expect(page.locator('#av-main')).to_have_attribute('data-ix-signal', 'news')
    close(page)
    # Der 30. April 2027 ist ein Freitag und ein Monatsletzter.
    when = datetime(2027, 4, 30, 7, 14, tzinfo=zone)
    page.clock.set_fixed_time(when)
    page.evaluate("()=>{showPage('dashboard');ixHub.sync()}")
    press(orb(page))
    launch = page.locator('#ix-panel [data-ix=chief]')
    expect(launch).to_contain_text('Vorschau')
    page.clock.set_fixed_time(when + timedelta(minutes=1))
    page.evaluate('ixHub.sync()')
    expect(launch).to_contain_text('Morgenbriefing')
    press(launch)
    expect(page.locator('[data-g4-brief]')).to_contain_text('Morgenbriefing')
    expect(ix(page, 'due')).to_have_count(2)
    for key, start in [('week', '26.04.2027'), ('month', '01.04.2027')]:
        press(ix(page, key))
        report = page.locator('#ix-panel .g4-report')
        expect(report).to_contain_text(start)
        expect(report).to_contain_text('30.04.2027')
        expect(report).to_contain_text('Zwischenstand')
    close(page)
    page.clock.set_fixed_time(when + timedelta(days=1))
    enter(page)
    press(ix(page, 'month'))
    expect(report).to_contain_text('01.04.2027')
    expect(report).to_contain_text('30.04.2027')
    expect(report).not_to_contain_text('Zwischenstand')
    close(page)


def memory(page):
    before = snapshot(page)
    hub = enter(page)
    press(ix(page, 'memory'))
    mem = hub.locator('.g4-mem')
    form = mem.locator('#g4-memory-form')
    confirmation = form.locator('[name=confirmed]')
    save = form.locator('[type=submit]')

    def submit():
        confirmation.check()
        press(save)
        expect(form).to_have_count(0)

    def activate(key):
        press(mem.locator('[data-g4-mem=' + key + ']').first)

    activate('new')
    form.locator('[name=type]').select_option('goal')
    form.locator('[name=area]').select_option('sales')
    form.locator('[name=text]').fill(goal)
    expect(confirmation).not_to_be_checked()
    press(save)
    expect(form).to_be_visible()
    assert memory_key not in sales(page)
    confirmation.check()
    form.locator('[name=due]').fill(noon.date().isoformat())
    expect(confirmation).not_to_be_checked()
    submit()
    expect(mem).to_contain_text(goal)
    expect(mem.locator('test-chief')).to_have_count(0)
    assert sales(page)[memory_key]['data']['entries'][0]['text'] == goal
    activate('edit')
    expect(confirmation).not_to_be_checked()
    form.locator('[name=type]').select_option('priority')
    form.locator('[name=area]').select_option('workshop')
    form.locator('[name=text]').fill(priority)
    submit()
    expect(mem).to_contain_text(priority)
    expect(mem).not_to_contain_text(goal)
    assert sales(page)[memory_key]['data']['entries'][0]['type'] == 'priority'

    # Zwei Geräte können nicht gegenseitig bestätigte Änderungen überschreiben.
    second = session('admin', 390, 844)
    second_hub = enter(second)
    press(ix(second, 'memory'))
    expect(second_hub.locator('.g4-mem')).to_contain_text(priority)
    press(second_hub.locator('[data-g4-mem=edit]'))
    second_form = second_hub.locator('#g4-memory-form')
    second_form.locator('[name=text]').fill('Zwischenzeitlich geänderter Eintrag')
    second_form.locator('[name=confirmed]').check()
    page.once('dialog', lambda dialog: dialog.accept())
    activate('done')
    expect(mem.locator('details summary')).to_contain_text('Erledigt')
    press(second_form.locator('[type=submit]'))
    expect(second_hub.locator('[data-g4-error]')).not_to_be_empty()
    entry = sales(page)[memory_key]['data']['entries'][0]
    assert entry['done'] and entry['text'] == priority
    second.context.close()
    press(mem.locator('details summary'))
    page.once('dialog', lambda dialog: dialog.accept())
    activate('done')
    expect(mem.locator('details')).to_have_count(0)
    expect(mem).to_contain_text(priority)
    # Einen weiteren Entscheid bewusst löschen. Die Priorität bleibt erhalten.
    activate('new')
    form.locator('[name=type]').select_option('decision')
    form.locator('[name=text]').fill('Zweite Halle prüfen')
    submit()
    row = mem.locator('article').filter(has_text='Zweite Halle prüfen')
    delete = row.locator('[data-g4-mem=delete]')
    page.once('dialog', lambda dialog: dialog.dismiss())
    press(delete)
    expect(row).to_be_visible()
    page.once('dialog', lambda dialog: dialog.accept())
    press(delete)
    expect(row).to_have_count(0)
    assert len(sales(page)[memory_key]['data']['entries']) == 1
    press(ix(page, 'today'))
    expect(hub).to_contain_text(priority)
    close(page)
    assert before == snapshot(page)
    assert page.evaluate("""secret=>![...Object.values(localStorage),...Object.values(sessionStorage)]
        .some(value=>value.includes(secret))""", priority)


def isolation(page):
    hub = enter(page)
    expect(hub).to_contain_text(priority)
    expect(hub).to_contain_text('Kodiaq')
    page.evaluate("AH_SYNC.conflict=true;ixHub.sync()")
    for text in (priority, 'Kodiaq', '395.00'):
        expect(hub).not_to_contain_text(text)
    page.evaluate('AH_SYNC.conflict=false;ahDesk.reset()')
    enter(page)
    expect(hub).to_contain_text(priority)
    expect(ask(page, 'Was hast Du Dir gemerkt?')).to_contain_text(priority)
    expect(ask(page, 'Was haben wir für Prioritäten?')).to_contain_text(priority)
    page.evaluate("ahSyncDisconnect(true)")
    assert page.evaluate("!AA.isOpen && !el('ix-panel').textContent.trim() && !el('aa-messages').textContent.trim()")
    page.evaluate("id=>sessionStorage.setItem('test-user',id)", fixture['users']['other'])
    page.goto(base + '/?garage=2')
    page.get_by_role('button', name='Mit leerem gemeinsamen Bestand starten', exact=True).wait_for()
    # Gleiche laufende Kundennummer, andere Garage. Erst nach einigen Tagen wird die MFK relevant.
    target = (noon + timedelta(days=42)).date().isoformat()
    page.evaluate("""async target=>{
        const data={kunden:[{id:1,vorname:'Sara',nachname:'Zweite'}],
            fahrzeuge:[{id:1,kundeId:1,marke:'Kia',modell:'Ceed',kennzeichen:'SO444444',status:'aktiv',naechsteMfk:target}],
            auftraege:[],mitarbeiter:[],_c:{k:1,f:1,a:0,m:0}};
        await ahSyncRpc('ah_workshop_import',{p_data:data,p_request_id:ahSyncUuid()});
    }""", target)
    page.reload()
    page.wait_for_function(ready + ' && ahBills.revision>=0')
    assert page.evaluate("db.kunden[0].nachname==='Zweite' && !db.auftraege.length && !db.rechnungen.length")
    assert sales(page) == {}
    enter(page)
    expect(hub.locator('[data-g4-brief]')).to_have_attribute('data-g4-level', 'normal')
    expect(page.locator('#av-main')).to_have_attribute('data-ix-signal', 'idle')
    for text in (priority, '395.00', '255.00', 'Sandra Meier', 'Kodiaq'):
        expect(hub).not_to_contain_text(text)
    press(ix(page, 'memory'))
    expect(hub.locator('.g4-mem [data-g4-mem=new]')).to_be_visible()
    expect(hub).not_to_contain_text(priority)
    close(page)
    page.clock.set_fixed_time(noon + timedelta(days=15))
    page.evaluate('ixHub.sync()')
    enter(page)
    expect(hub.locator('[data-g4-brief]')).to_have_attribute('data-g4-level', 'chance')
    expect(page.locator('#av-main')).to_have_attribute('data-ix-signal', 'chance')
    expect(section(page, 'future')).to_contain_text('MFK')
    # Die UI muss auch eine während der Sitzung vom Server entzogene Berechtigung beachten.
    page.evaluate("""()=>{
        const real=ahSyncRpc;
        ahSyncRpc=(name,args)=>name==='ah_sales_read'?
            Promise.reject(Object.assign(Error('AH_ADMIN_REQUIRED'),{code:'42501'})):real(name,args);
    }""")
    press(ix(page, 'refresh'))
    expect(hub).to_be_empty()
    assert page.evaluate("!AA.isOpen && !el('aa-messages').textContent.trim()")


def mechanic(page):
    press(orb(page))
    expect(page.locator('#ix-panel [data-ix=chief]')).to_have_count(0)
    expect(page.locator('#ix-panel .g4-mem')).to_have_count(0)
    expect(page.locator('#av-main')).to_have_attribute('data-ix-signal', 'idle')
    answers = page.locator('#aa-messages .aa-bot')
    for question in [*questions, 'Was sind unsere Ziele?']:
        before = answers.count()
        page.locator('#aa-input').fill(question)
        press(page.locator('#aa-send'))
        expect(answers).to_have_count(before + 1)
        assert all(text not in answers.last.inner_text() for text in
                   ('CHF', 'Meier', 'Kodiaq', 'Tiguan', priority, '395.00', '470.00', '255.00'))
        expect(answers.last.locator('button')).to_have_count(0)
    assert page.evaluate("""async key=>{
        for(const [rpc,args] of [['ah_sales_read',{p_key:key}],['ah_sales_save',{p_key:key,p_rev:0,p_data:{}}]]){
            try{await ahSyncRpc(rpc,args);return false}
            catch(e){if(!/AH_ADMIN_REQUIRED/.test(e.message))return false}
        }
        return true;
    }""", memory_key)


try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    source = fixtures()
    noon = datetime.fromisoformat(source['auftraege'][0]['datum']).replace(hour=12, tzinfo=zone)
    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        for width, height, theme in [(1440, 900, 'light'), (768, 1024, 'dark'), (390, 844, 'light'), (320, 568, 'dark')]:
            pg = session('admin', width, height, seed=width == 1440)
            if width == 1440:
                seed_records(pg)
            exercise(pg, theme)
            print(f'Briefing, Berichte und Formulare {width} × {height} geprüft.', flush=True)
            if width == 1440:
                speech(pg)
                shortcuts(pg)
                calendar(pg)
                print('Sprachsimulation, Morgenwechsel, Freitag und Monatsende geprüft.', flush=True)
            pg.context.close()
        pg = session('admin', 390, 844)
        memory(pg)
        print('Gedächtnis mit Freigaben und Parallelbearbeitung geprüft.', flush=True)
        isolation(pg)
        pg.context.close()
        mechanic(session('pascal', 390, 844))
        assert not errors, errors
        assert not external, external
        browser.close()
        print('Garagewechsel und Mechaniker geprüft. Keine externen Aktionen oder Browserfehler.')
finally:
    server.terminate()
    server.wait(timeout=6)
