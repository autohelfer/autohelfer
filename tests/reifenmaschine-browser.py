"""Reifenmontiermaschine im Schnelltermin und Auftrag mit isolierter Werkstatt testen."""
import json, os, re, shutil, subprocess, urllib.request
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('AH_TEST_REPO_ROOT', str(Path(__file__).resolve().parents[1])))
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    first, wheels, service, mixed = data['auftraege']
    first.update(beschreibung='Reifenwechsel', geplantH=1)
    wheels.update(beschreibung='Radwechsel', ankunft='09:00', geplantH=1)
    service.update(ankunft='08:30', geplantH=0.5)
    mixed.update(ankunft='14:00', geplantH=1, positionen=[
        dict(typ='arbeit', beschreibung='Reifenmontage', menge=1, preis=90, rabatt=0)])
    errors = []

    def local_only(route):
        url = route.request.url
        if url.startswith(base + '/'):
            return route.continue_()
        if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(status=200, content_type='text/javascript', body=sdk)
        return route.abort()

    def capture(name):
        if os.environ.get('TEST_ARTIFACT_DIR'):
            directory = Path(os.environ['TEST_ARTIFACT_DIR'])
            directory.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(directory / ('reifenmaschine-' + name + '.png')), animations='disabled')

    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='de-CH',
                                      timezone_id='Europe/Zurich', is_mobile=bool(webkit), has_touch=bool(webkit))
        context.route('**/*', local_only)
        context.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(fixture['users']['admin']) + ");" +
                                "if(!localStorage.getItem('autohelfer_v4')) localStorage.setItem('autohelfer_v4',JSON.stringify(" +
                                json.dumps(data) + "));")
        page = context.new_page()
        page.set_default_timeout(10000)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.on('dialog', lambda dialog: (errors.append(dialog.message), dialog.dismiss()))
        page.goto(base)
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
        ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready"
        page.wait_for_function(ready)
        today = page.evaluate('isoDate(0)')
        other = page.evaluate('isoDate(new Date().getDay()===0 ? -1 : 1)')
        initial = page.evaluate('db.auftraege')
        quick = page.locator('#schnelltermin-overlay')
        editor = page.locator('#modal-auftrag')
        st = quick.locator('#st-machine-warning')
        a = editor.locator('#a-machine-warning')
        work = quick.locator('#st-work')
        time = quick.locator('#st-ankunft')
        def set_time(digits):
            if time.get_attribute('type') != 'time':
                time.fill(digits)
                return
            # Der native Zeitwähler verwirft ungültige Uhrzeiten selbst.
            value = digits.zfill(4)
            if digits == '2561':
                time.evaluate("""e=>{e.value='25:61';e.dispatchEvent(new Event('input',{bubbles:true}))}""")
                expect(time).to_have_value('')
            else:
                time.fill(value[:2] + ':' + value[2:])
        duration = quick.locator('#st-duration')
        description = editor.locator('#a-beschreibung')
        arrival = editor.locator('#a-ankunft')
        hours = editor.locator('#a-geplant')

        def warning(box, start='08:00', end='09:00'):
            expect(box).to_be_visible()
            message = box.inner_text()
            assert 'Achtung, um diese Zeit ist die Reifenmontiermaschine besetzt.' in message, message
            assert f'{start}–{end} Uhr' in message, message
            assert all(s not in message for s in ['Meier', 'BL123450', 'Runser']), message

        def layout(box, name, save=None):
            for width, height in [(320, 568), (390, 844), (440, 840), (768, 1024), (1024, 768), (1440, 900)]:
                page.set_viewport_size({'width': width, 'height': height})
                for theme in ['light', 'dark']:
                    page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
                    box.scroll_into_view_if_needed()
                    warning(box)
                    if save is not None:
                        expect(save).to_be_visible()
                        expect(save).to_be_enabled()
                    assert box.evaluate("""e=>{
                        const r=e.getBoundingClientRect();
                        return r.left>=-1 && r.right<=innerWidth+1 &&
                               e.scrollWidth<=e.clientWidth+1 && e.scrollHeight<=e.clientHeight+1;
                    }"""), (name, width, theme)
                    capture(f'{name}-{width}-{theme}')

        def save_and_reload(button, container, count):
            button.click()
            container.wait_for(state='hidden')
            page.wait_for_function('n=>db.auftraege.length===n && !AH_SYNC.outbox.length && !AH_SYNC.fetching', arg=count)
            page.reload()
            page.wait_for_function(ready)
            assert page.evaluate('db.auftraege.length') == count
            assert page.evaluate('db.auftraege.filter(a=>[1,2,4].includes(a.id))') == [
                order for order in initial if order['id'] != 3]

        try:
            # Eigene Termine nie als Konflikt zählen, auch bei einer Arbeitsposition.
            page.evaluate("openModal('auftrag',1)")
            expect(description).to_have_value('Reifenwechsel')
            expect(a).to_be_hidden()
            editor.locator('#btn-close-auftrag').click()
            page.evaluate("openModal('auftrag',4)")
            expect(a).to_be_hidden()
            arrival.select_option('08:15')
            warning(a)
            editor.locator('[data-target="apos-list"]').click()
            position = editor.locator('#apos-tbody .apos-desc').first
            position.fill('Radwechsel')
            expect(a).to_be_hidden()
            position.fill('Reifenmontage')
            warning(a)
            editor.locator('#apos-tbody .apos-del').first.click()
            expect(a).to_be_hidden()
            editor.locator('#btn-close-auftrag').click()

            # Unabhängig vom Mechaniker. Abholung um 16 Uhr verlängert die Belegung nicht.
            page.evaluate("openModal('auftrag',3)")
            expect(a).to_be_hidden()
            description.fill('Radwechsel')
            expect(a).to_be_hidden()
            description.fill('Reifenwechsel')
            warning(a)
            arrival.select_option('')
            expect(a).to_be_hidden()
            arrival.select_option('09:00')
            expect(a).to_be_hidden()
            arrival.select_option('07:30')
            expect(a).to_be_hidden()
            hours.select_option('0.75')
            warning(a)
            arrival.select_option('14:15')
            warning(a, '14:00', '15:00')
            hours.select_option('0.50')
            arrival.select_option('08:30')
            for day in [other, today]:
                editor.locator('#a-datum-btn').click()
                page.locator(f'#cal-grid .cal-day[data-date="{day}"] .cw-open').click()
                expect(editor.locator('#a-datum')).to_have_value(day)
                if day == today:
                    warning(a)
                else:
                    expect(a).to_be_hidden()
            layout(a, 'auftrag', editor.locator('#btn-save-auftrag'))
            assert page.evaluate('db.auftraege') == initial
            save_and_reload(editor.locator('#btn-save-auftrag'), editor, 4)
            saved = page.evaluate('db.auftraege.find(a=>a.id===3)')
            assert saved['beschreibung'] == 'Reifenwechsel' and saved['ankunft'] == '08:30'
            assert saved['geplantH'] == 0.5 and saved['datum'] == today

            # Im Werkstattplan jeweils die Belegung des anderen Termins zeigen.
            page.set_viewport_size({'width': 390, 'height': 844})
            page.locator('#at-nav-calendar').click()
            plan = page.locator('#wp-plan')
            expect(plan.locator('.wp-row')).to_have_count(4)
            alerts = {i: plan.locator(f'.wp-row[data-job="{i}"] .wp-work .wp-alert') for i in range(1, 5)}
            warning(alerts[1], '08:30', '09:00')
            warning(alerts[3])
            for i in [2, 4]:
                expect(alerts[i]).to_have_count(0)
            expect(plan.locator('.wp-row[data-job="2"] .wp-work .wp-supply')).to_have_text(re.compile(r'Räder fehlen|Radsatz|Reifenzustand'))
            expect(plan.locator('.wp-row[data-job="3"] .wp-duration')).to_contain_text('Plan')
            layout(alerts[3], 'werkstattplan')
            plan.locator('[data-filter="check"]').click()
            warning(alerts[1], '08:30', '09:00')
            warning(alerts[3])

            # Gasttermin direkt aus einer Kurznotiz, ohne Fahrzeugdaten.
            page.set_viewport_size({'width': 390, 'height': 844})
            page.evaluate('stOpen(isoDate(0))')
            search = quick.locator('#st-suche')
            guest = 'Walter Beispiel 079 000 00 00 BMW X5 '
            search.fill(guest + 'Radwechsel')
            set_time('815')
            expect(st).to_be_hidden()
            search.fill(guest + 'Reifenwechsel')
            warning(st)
            set_time('900')
            expect(st).to_be_hidden()
            set_time('1415')
            warning(st, '14:00', '15:00')
            # Ohne bekannten Bestand muss die Herkunft vor dem Buchen bewusst gewählt werden.
            quick.locator('#st-save').click()
            expect(quick).to_be_visible()
            expect(quick.locator('#st-tire-source')).to_have_value('auto')
            assert page.evaluate('db.auftraege.length') == 4
            expect(quick.locator('#st-tire-hint')).to_contain_text('bewusst wählen')
            quick.locator('#st-tire-source').select_option('brought')
            warning(st, '14:00', '15:00')
            save_and_reload(quick.locator('#st-save'), quick, 5)
            saved = page.evaluate('db.auftraege.find(a=>a.schnellinfo)')
            assert saved['ankunft'] == '14:15' and saved['beschreibung'] == 'Reifenwechsel · Reifen mitgebracht'
            assert saved['reifenPlan'] == dict(version=1,source='brought',setId=None,season=None,kind='reifen',balance=True)

            # Auch nach einem Neuzeichnen und bei manuell gewählter Dauer aktuell.
            page.evaluate('stOpenFor(1,3,isoDate(0))')
            picks = quick.locator('#st-picks')
            picks.get_by_role('button', name='Reifenwechsel', exact=True).click()
            expect(work).to_have_value('Reifenwechsel')
            quick.locator('#st-time-more > summary').click()
            expect(quick.locator('#st-tire-breakdown')).to_contain_text('Reifenwechsel')
            expect(st).to_be_hidden()
            set_time('815')
            warning(st)
            set_time('2561')
            expect(st).to_be_hidden()
            set_time('815')
            warning(st)
            work.fill('')
            picks.get_by_role('button', name='Radwechsel', exact=True).click()
            expect(work).to_have_value('Radwechsel')
            expect(st).to_be_hidden()
            work.fill('Reifenwechsel')
            quick.locator('#st-tire-source').select_option('brought')
            warning(st)
            set_time('900')
            expect(st).to_be_hidden()
            duration.select_option('0.50')
            set_time('730')
            expect(st).to_be_hidden()
            duration.select_option('0.75')
            warning(st)
            quick.locator('#st-datum-btn').fill(other)
            expect(st).to_be_hidden()
            quick.locator('#st-datum-btn').fill(today)
            warning(st)
            quick.locator('#st-toggle-warte').click()
            warning(st)
            layout(st, 'schnelltermin', quick.locator('#st-save'))
            save_and_reload(quick.locator('#st-save'), quick, 6)
            saved = page.evaluate('db.auftraege.find(a=>a.id>4&&!a.schnellinfo)')
            assert saved['ankunft'] == '07:30' and saved['geplantH'] == 0.75 and saved['wartekunde']
            assert saved['beschreibung'] == 'Reifenwechsel · Reifen mitgebracht' and saved['datum'] == today
            assert saved['reifenPlan'] == dict(version=1,source='brought',setId=None,season=None,kind='reifen',balance=True)
            assert not errors, errors
            print('OK · Reifenmontiermaschine, Auftrag, Werkstattplan, Gast, Schnelltermin, Zeitgrenzen, Radwechsel, Speichern, 6 Breiten, 2 Themes')
        except Exception:
            print(errors)
            capture('fehler')
            raise
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
