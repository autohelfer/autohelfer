"""Material im Schnelltermin. Lokale Testwerkstatt, keine externen Anfragen."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
           !AH_SYNC.outbox.length && !AH_SYNC.error && !AH_SYNC.conflict && !AH_SYNC.pump"""
read = "ahMPEdit.read(el('st-mp-editor'))"
errors = []


def isolate(route):
    if route.request.url.startswith(base + '/'):
        return route.continue_()
    if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    return route.abort()


def save_and_reload(page, guest):
    expected = page.evaluate(read)
    count = page.evaluate('db.auftraege.length')
    page.locator('#st-save').click()
    page.wait_for_function(ready + f' && db.auftraege.length==={count + 1}')
    page.reload()
    page.wait_for_function(ready)
    jobs = page.evaluate('g=>db.auftraege.filter(a=>a.materialPlan && !!a.schnellinfo===g)', guest)
    assert len(jobs) == 1
    job = jobs[0]
    assert job['materialPlan'] == expected and not job['positionen'] and not job.get('material')
    if guest:
        assert not job.get('kundeId') and not job.get('fahrzeugId')
        label = page.evaluate('id=>ahMP.summary(db.auftraege.find(a=>a.id===id)).label', job['id'])
        assert label == 'Zuordnung prüfen', label
    else:
        assert job['kundeId'] == job['fahrzeugId'] == 1


def mobile_entry(page):
    # Das Layout bleibt gross, während Safari den sichtbaren Ausschnitt
    # verschiebt. Kein resize zwischen der Kundensuche und dem Arbeitsfeld.
    visible = """() => {
        const field=el('st-work'), box=field.getBoundingClientRect();
        const pane=el('st-content').getBoundingClientRect(), v=visualViewport;
        return document.activeElement===field && box.top>=pane.top && box.bottom<=pane.bottom &&
            box.top>=v.offsetTop && box.bottom<=v.offsetTop+v.height-54;
    }"""
    for width in (320, 390):
        page.set_viewport_size(dict(width=width, height=844))
        page.locator('#at-search').tap()
        page.evaluate("""() => {
            Object.defineProperties(visualViewport,{
                height:{value:358,configurable:true},offsetTop:{value:94,configurable:true}});
            visualViewport.dispatchEvent(new Event('resize'));
        }""")
        page.locator('#at-q').fill('bl')
        assert page.evaluate("""() => {
            const r=el('at-results'),d=el('at-find').getBoundingClientRect(),v=visualViewport;
            r.scrollTop=r.scrollHeight;
            return d.top>=v.offsetTop && d.bottom<=v.offsetTop+v.height &&
                r.scrollTop>0 && el('at-q').getBoundingClientRect().bottom<=r.getBoundingClientRect().top;
        }""")
        page.locator('#at-x').tap()
        page.evaluate('stOpen()')
        page.locator('#st-suche').fill(seed['data']['fahrzeuge'][0]['kennzeichen'])
        page.locator('.at-direct').tap()
        page.wait_for_function(visible)
        assert page.evaluate("""() => {
            const l=document.querySelector('label[for="st-work"]').getBoundingClientRect();
            const b=el('st-voice-draft').getBoundingClientRect();
            return l.right<=b.left && l.top>=b.top && l.bottom<=b.bottom && b.height>=44;
        }""")
        note = 'Kontrolle\nLicht prüfen\nFilter prüfen\nReifendruck prüfen'
        page.keyboard.insert_text(note)
        page.wait_for_function(visible)
        page.evaluate("""() => {
            Object.defineProperty(visualViewport,'offsetTop',{value:32});
            visualViewport.dispatchEvent(new Event('scroll'));
        }""")
        page.wait_for_function(visible)
        expect(page.locator('#st-work')).to_have_value(note)
        page.evaluate("""() => {
            delete visualViewport.height; delete visualViewport.offsetTop;
            visualViewport.dispatchEvent(new Event('resize'));
        }""")
        for key, value in [('ankunft','08:15'), ('abholung','10:07')]:
            field = page.locator('#st-' + key)
            expect(field).to_have_attribute('type','time')
            field.focus()
            expect(page.locator('#st-content .st-zeit-liste')).to_have_count(0)
            field.fill(value)
        page.locator('#st-toggle-warte').click()
        page.locator('#st-toggle-warte').click()
        expect(page.locator('#st-ankunft')).to_have_value('08:15')
        expect(page.locator('#st-abholung')).to_have_value('10:07')
        page.locator('#st-abholung').fill('')
        expect(page.locator('#st-abholung')).to_have_value('')
        page.once('dialog', lambda d: d.dismiss())
        page.locator('#st-request-close').tap()
        expect(page.locator('#st-work')).to_have_value(note)
        page.once('dialog', lambda d: d.accept())
        page.locator('#st-request-close').tap()
        expect(page.locator('#schnelltermin-overlay')).to_be_hidden()


def available_times(page):
    page.set_viewport_size(dict(width=390, height=844))
    page.evaluate("stOpen('2030-01-15')")
    page.locator('#st-suche').fill(seed['data']['fahrzeuge'][0]['kennzeichen'])
    page.locator('.at-direct').tap()
    page.locator('#st-picks').get_by_role('button', name='Kleiner Service', exact=True).tap()
    expect(page.locator('#st-slots .st-first')).to_contain_text('07:30')
    for start, pickup in [('08:00','09:10'), ('11:00','13:10'), ('15:50','17:00')]:
        page.locator('#st-ankunft').fill(start)
        expect(page.locator('#st-slots .st-first')).to_contain_text('Abholung '+pickup)
    page.locator('#st-ankunft').fill('16:00')
    expect(page.locator('#st-slots .st-first')).to_contain_text('16.01.2030 07:40')
    page.locator('#st-slots .st-first').tap()
    expect(page.locator('#st-abholdatum-btn')).to_have_value('2030-01-16')
    expect(page.locator('#st-abholung')).to_have_value('07:40')
    assert page.evaluate('stReviewSchedule(_st)')
    page.locator('#st-clear-mech').tap()
    page.locator('#st-abholdatum-btn').fill('2030-01-15')
    page.locator('#st-abholung').fill('17:00')
    expect(page.locator('#st-slots')).to_contain_text('Abholung zu früh')
    page.locator('#st-abholung').fill('')
    page.locator('#st-ankunft').fill('11:30')
    page.locator('#st-toggle-warte').tap()
    expect(page.locator('#st-slots')).to_contain_text('Wartekunde über Mittag')
    expect(page.locator('#st-slots .st-first')).to_contain_text('13:00')
    page.locator('#st-toggle-warte').tap()
    page.locator('#st-abholung').fill('13:30')
    expect(page.locator('#st-slots')).to_contain_text('Abholung zu früh')
    expect(page.locator('#st-abholung')).to_have_value('13:30')
    page.locator('#st-abholung').fill('')
    expect(page.locator('#st-slots .st-first')).to_contain_text('Abholung 13:40')
    page.locator('#st-abholung').fill('16:00')
    page.locator('#st-slots .st-first').tap()
    expect(page.locator('#st-abholung')).to_have_value('16:00')
    person = page.evaluate('_st.mechanikerName')
    assert person
    page.locator('#st-slots summary').tap()
    expect(page.locator('#st-slots details [data-slot="16:00"]')).to_be_disabled()
    assert page.evaluate('el("st-content").clientWidth>=el("st-content").scrollWidth-1')
    page.locator('#st-slots summary').tap()
    page.locator('#st-abholung').fill('')
    page.locator('#st-slots .st-first').tap()
    expect(page.locator('#st-abholung')).to_have_value('13:40')
    results = page.evaluate("""() => {
        const datum=_st.datum,form={datum,geplantH:1,status:'geplant',beschreibung:'Reifenwechsel'};
        const a={...form,ankunft:'08:00',fahrzeugId:2};
        const p={name:'A',jobs:[a],free:4,after:3};
        const q={name:'B',jobs:[],free:6,after:5};
        const get=(args={},team=[p,q],vehicle=1)=>stWindows({...form,...args},team,[a],
          {free:9,capacity:10},{day:datum,time:'07:45'},vehicle).find(s=>s.time==='08:00');
        return [get().reason,get({beschreibung:'Service'}).name,
          get({beschreibung:'Service'},[p,{...q,partial:true}]).reason,
          get({beschreibung:'Service'},[p,q],2).reason,get({},[q]).reason,
          get({beschreibung:'Service',mechanikerName:'A'}).reason,
          get({beschreibung:'Service'},[q]).reason];
    }""")
    assert results == ['Maschine belegt', 'B', 'Teilabsenz prüfen', 'Fahrzeug belegt',
                       'Maschine belegt', 'Belegt', 'Plan prüfen'], results
    # Zwischen Vorschlag und Speichern kommt ein weiterer Termin herein.
    before = page.evaluate("""() => {
        const real=ahSyncRefresh;
        ahSyncRefresh=async()=>{
          await real();
          db.auftraege.push({id:987654,datum:_st.datum,status:'geplant',mechanikerName:_st.mechanikerName,
            ankunft:_st.ankunft,geplantH:1,beschreibung:'Service',fahrzeugId:2});
        };
        return db.auftraege.length;
    }""")
    page.locator('#st-save').tap()
    page.wait_for_function("!_st.saving && !!db.auftraege.find(a=>a.id===987654)")
    expect(page.locator('#st-slots')).to_contain_text('Belegt')
    expect(page.locator('#schnelltermin-overlay')).to_be_visible()
    assert page.evaluate('db.auftraege.length') == before + 1
    page.evaluate('stClose()')
    page.reload()
    page.wait_for_function(ready)


def changes_during_save(page):
    day = '2030-02-11'
    for action in ('warte', 'ersatz', 'material'):
        count = page.evaluate('db.auftraege.length')
        page.evaluate("day=>stOpenFor(1,1,day)", day)
        page.locator('#st-work').fill('Ölservice')
        page.locator('#st-ankunft').fill('08:15')
        if action == 'ersatz':
            page.locator('#st-toggle-ersatz').tap()
        page.evaluate("""()=>{
            const refresh=ahSyncRefresh;
            window.continuePlan=null;
            ahSyncRefresh=async()=>{
                ahSyncRefresh=refresh;
                await refresh();
                await new Promise(resolve=>window.continuePlan=resolve);
            };
        }""")
        page.locator('#st-save').tap()
        page.wait_for_function('!!window.continuePlan && _st.saving')
        if action == 'material':
            page.locator('#st-mp > summary').tap()
            page.locator('#st-mp [data-mpe-mode=none]').tap()
        else:
            page.locator('#st-toggle-' + action).tap()
        page.evaluate("window.continuePlan()")
        page.wait_for_function("!_st.saving")
        assert page.evaluate('db.auftraege.length') == count, action
        expect(page.locator('#schnelltermin-overlay')).to_be_visible()
        expect(page.locator('#st-work')).to_have_value('Ölservice')
        expect(page.locator('#app-toast')).to_contain_text('geändert')
        if action == 'material':
            expect(page.locator('#st-mp [data-mpe-mode=none]')).to_have_attribute('aria-pressed', 'true')
        else:
            expect(page.locator('#st-toggle-' + action)).to_have_attribute('aria-pressed', 'true' if action == 'warte' else 'false')
        page.evaluate('stClose()')


def duplicate_visit(page):
    other = browser.new_page(viewport=dict(width=390, height=844), locale='de-CH', timezone_id='Europe/Zurich',
                             service_workers='block', reduced_motion='reduce', has_touch=True, is_mobile=True)
    other.set_default_timeout(12000)
    other.route('**/*', isolate)
    other.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(seed['users']['admin']) + ");")
    other.on('pageerror', lambda err: errors.append(str(err)))
    other.goto(base)
    other.wait_for_function(ready)
    day = '2030-01-16'
    appointments = "db.auftraege.filter(a=>a.datum==='2030-01-16' && a.fahrzeugId===1)"
    for device in (page, other):
        device.evaluate("day=>stOpenFor(1,1,day)", day)
        device.locator('#st-work').fill('Ölwechsel')
        device.locator('#st-ankunft').fill('08:30')
        expect(device.locator('#st-duplicate')).to_be_hidden()
    other.locator('#st-save').tap()
    other.wait_for_function(ready + ' && ' + appointments + '.length===1')
    messages = []
    def dismiss(dialog):
        messages.append(dialog.message)
        dialog.dismiss()
    page.once('dialog', dismiss)
    page.locator('#st-save').tap()
    expect(page.locator('#st-duplicate')).to_contain_text('Doppeltermin')
    page.wait_for_function("!_st.saving && !AH_SYNC.fetching")
    assert len(messages) == 1 and 'Doppeltermin' in messages[0], (messages, page.evaluate(
        "[_st.ankunft,el('st-ankunft').value,el('app-toast')?.textContent,AH_SYNC.error,el('st-duplicate').textContent]"))
    assert page.evaluate(appointments + '.length') == 1
    expect(page.locator('#st-work')).to_have_value('Ölwechsel')
    page.locator('#st-ankunft').fill('10:00')
    expect(page.locator('#st-duplicate')).to_be_hidden()
    page.evaluate('stClose()')
    other.close()


def service(page):
    page.locator('[data-at-new]:visible').click()
    page.locator('#st-suche').fill(seed['data']['fahrzeuge'][0]['kennzeichen'])
    page.locator('.at-direct').click()
    page.locator('#st-picks').get_by_role('button', name='Kleiner Service', exact=True).click()
    page.locator('#st-mp summary').click()
    assert page.evaluate(read) == dict(mode='check', items=[], diagnosis=False)
    for mode in ['none', 'diagnosis', 'check']:
        page.locator(f'[data-mpe-mode={mode}]').click()
        assert page.evaluate(read) == dict(mode=mode, items=[], diagnosis=False)
    page.locator('[data-mpe-mode=plan]').click()
    assert [i['name'] for i in page.evaluate(read)['items']] == ['Ölfilter', 'Ablassschraube', 'Pollenfilter']
    page.locator('[data-mpe-days]').first.fill('0')
    page.locator('[data-mpe-extra]').select_option(label='Zündkerzen')
    page.locator('[data-mpe-qty]').last.fill('4')
    page.locator('[data-mpe-diagnosis]').check()
    page.locator('[data-mpe-add]').click()
    page.locator('[data-mpe-name]').last.fill('Test <Teil> & Sicherheit')
    page.locator('[data-mpe-days]').last.fill('31')
    page.locator('#st-save').click()
    expect(page.locator('[data-mpe-days]').last).to_be_focused()
    page.locator('[data-mpe-days]').last.fill('30')
    plan = page.evaluate(read)
    assert len(plan['items']) == 5 and plan['diagnosis']
    assert plan['items'][0]['days'] == 0 and plan['items'][3]['qty'] == 4
    assert plan['items'][4] == dict(name='Test <Teil> & Sicherheit', qty=1, days=30)
    page.locator('#st-toggle-warte').click()
    assert page.evaluate(read) == plan
    for width in (320, 820, 1440, 390):
        page.set_viewport_size(dict(width=width, height=844))
        for theme in ('dark', 'light'):
            page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
            bad = page.locator('#st-mp').evaluate("""el=>[el,...el.querySelectorAll('input,select,button')]
                .filter(e=>e.offsetWidth && (e.getBoundingClientRect().left < -1 ||
                    e.getBoundingClientRect().right > innerWidth+1 ||
                    (e.matches('button,details') && e.scrollWidth>e.clientWidth+1)))
                .map(e=>e.outerHTML.slice(0,100))""")
            assert not bad, (width, theme, bad)
    save_and_reload(page, False)


def guest(page):
    page.locator('[data-at-new]:visible').click()
    note = page.locator('#st-suche')
    note.fill('Test Petra 079 299 99 99 BMW X5 Kleiner Service')
    page.locator('#st-mp summary').click()
    page.locator('[data-mpe-mode=plan]').click()
    assert len(page.evaluate(read)['items']) == 3
    note.fill('Test Petra 079 299 99 99 BMW X5 Grosser Service')
    expect(page.locator('.mpe-review')).to_be_visible()
    count = page.evaluate('db.auftraege.length')
    page.locator('#st-save').click()
    expect(page.locator('.mpe-review')).to_be_visible()
    assert page.evaluate('db.auftraege.length') == count
    page.locator('[data-mpe-days]').first.fill('1')
    expect(page.locator('.mpe-review')).to_be_hidden()
    note.fill('Test Peter 079 299 99 98 BMW X4 Grosser Service')
    assert page.evaluate(read)['mode'] == 'check'
    page.locator('#st-mp summary').click()
    page.locator('[data-mpe-mode=plan]').click()
    assert len(page.evaluate(read)['items']) == 4
    page.locator('[data-mpe-days]').first.fill('2')
    save_and_reload(page, True)


def links(page):
    plan = dict(mode='plan', diagnosis=False, items=[
        dict(name='Lager', qty=2, days=0, stock=True),
        dict(name='Lieferung', qty=3, days=4, link=dict(key='material:0', ref='ref'))])
    before, changed = page.evaluate("""p=>{
        const el=document.createElement('div');
        ahMPEdit.mount(el,p,'Service');
        const before=ahMPEdit.read(el);
        el.querySelector('[data-mpe-name]').value='Neu';
        el.querySelectorAll('[data-mpe-qty]')[1].value='4';
        return [before,ahMPEdit.read(el)];
    }""", plan)
    assert before == plan
    assert 'stock' not in changed['items'][0] and 'link' not in changed['items'][1]


server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, text=True, env={**os.environ, 'AH_TEST_MODES': '1'})
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    seed = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox'])
        page = browser.new_page(viewport=dict(width=390, height=844), locale='de-CH', timezone_id='Europe/Zurich',
                                service_workers='block', reduced_motion='reduce', has_touch=True, is_mobile=True)
        page.route('**/*', isolate)
        page.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(seed['users']['admin']) + ");")
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.set_default_timeout(12000)
        page.goto(base)
        page.wait_for_function(ready)
        mobile_entry(page)
        available_times(page)
        changes_during_save(page)
        service(page)
        guest(page)
        links(page)
        duplicate_visit(page)
        assert not errors, errors
        browser.close()
        print('OK · Material im Schnelltermin, Gast, Neuladen und Zuordnung · 320/390/820/1440 px')
finally:
    server.terminate()
    server.wait(timeout=10)
