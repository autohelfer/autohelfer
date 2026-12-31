"""Zeitwahl während des Kundengesprächs in einer flüchtigen lokalen Testgarage."""
import json
import os
import shutil
import subprocess
import urllib.request
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
    !AH_SYNC.outbox.length && !AH_SYNC.pump && !AH_SYNC.conflict && !AH_SYNC.error"""
errors, external = [], []
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, text=True, env={**os.environ, 'AH_TEST_MODES': '1'})
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    seed = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    year = date.fromisoformat(seed['data']['auftraege'][0]['datum']).year + 2
    start = date(year, 1, 10)
    monday = start + timedelta(days=(-start.weekday()) % 7)

    def local(route):
        req = route.request
        if req.url.startswith(base + '/'):
            return route.continue_()
        if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        if req.method != 'GET' or req.resource_type in ('document', 'xhr', 'fetch'):
            external.append((req.method, req.resource_type))
        return route.abort()

    def call(browser, width, height, day):
        touch = width <= 820
        ctx = browser.new_context(viewport=dict(width=width, height=height), has_touch=touch,
                                  is_mobile=touch, locale='de-CH', timezone_id='Europe/Zurich',
                                  service_workers='block', reduced_motion='reduce')
        ctx.route('**/*', local)
        ctx.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(seed['users']['admin']) + ");")
        page = ctx.new_page()
        page.set_default_timeout(20000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base)
        page.wait_for_function(ready)
        tomorrow = (day + timedelta(days=1)).isoformat()
        day = day.isoformat()
        page.evaluate('day => calJumpToDate(day)', day)
        field = page.locator

        def choose(selector):
            target = field(selector)
            if touch:
                target.tap()
            else:
                target.click()

        choose('#wp-plan [data-wp=new]')
        field('#st-suche').fill(seed['data']['fahrzeuge'][0]['kennzeichen'])
        choose('#st-kunde-list .at-direct')
        field('#st-work').fill('Service')
        field('#st-duration').select_option('1.00')
        # Eindeutige Wahl kompakt, bei mehreren Fahrzeugen keine automatische Neuzuteilung.
        compact = '#st-content .st-car-choice'
        expect(field(compact)).to_be_visible()
        expect(field(compact)).to_contain_text('VW Golf')
        expect(field('#st-vehicle-choices')).to_be_hidden()
        choose(compact)
        choose('[data-st-fz=""]')
        expect(field(compact)).to_be_hidden()
        expect(field('#st-fz')).to_have_value('')
        expect(field('[data-st-fz="2"]')).to_be_visible()
        choose('[data-st-fz="1"]')
        expect(field('#st-vehicle-choices')).to_be_hidden()
        expect(field(compact)).to_have_attribute('aria-expanded', 'false')
        expect(field('#st-work')).to_have_value('Service')
        expect(field('#st-duration')).to_have_value('1.00')
        expect(field('#st-learn-apply')).to_be_hidden()
        offers = '#st-slots .st-offers'
        menu = '#st-slots details'
        arrival = field('#st-ankunft')
        pickup = field('#st-abholung')
        until = field('#st-abholdatum-btn')
        expect(arrival).to_have_value('')
        expect(field(offers + ' button')).to_have_count(2)
        expect(field(offers)).to_contain_text('Abholung 08:40')
        expect(field(offers)).to_contain_text('Abholung 14:10')
        assert field('#st-content').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        assert field(offers + ' button').evaluate_all('items=>items.every(b=>b.offsetHeight>=44)')

        def offer(time):
            choose(offers + f' [data-slot="{time}"]')
            expect(arrival).to_have_value(time)
            expect(field(offers + ' [aria-pressed=true]')).to_have_attribute('data-slot', time)
            expect(field('#st-duration')).to_have_value('1.00')

        # Eine automatisch berechnete Abholung darf keine spätere Alternative sperren.
        offer('07:30')
        expect(pickup).to_have_value('08:40')
        offer('13:00')
        expect(pickup).to_have_value('14:10')
        offer('07:30')
        choose(menu + ' summary')
        expect(field(menu + ' [data-slot="14:00"]')).to_be_enabled()
        choose(menu + ' [data-slot="14:00"]')
        expect(arrival).to_have_value('14:00')
        expect(pickup).to_have_value('15:10')

        # Tageswechsel in beide Richtungen, auch der nächste Morgen ist nur berechnet.
        choose(menu + ' summary')
        choose(menu + ' [data-slot="16:00"]')
        expect(until).to_have_value(tomorrow)
        expect(pickup).to_have_value('07:40')
        offer('07:30')
        expect(until).to_have_value(day)
        expect(pickup).to_have_value('08:40')

        # Gleicher Wert, diesmal bewusst erfasst. Am PC auch die Viertelstundenliste prüfen.
        pickup.fill('')
        pickup.fill('08:40')
        choose(menu + ' summary')
        expect(field(menu + ' [data-slot="14:00"]')).to_be_disabled()
        choose(menu + ' summary')
        if touch:
            pickup.fill('16:30')
        else:
            pickup.click()
            choose('#st-abholung-liste [data-z="16:30"]')
        offer('13:00')
        expect(pickup).to_have_value('16:30')
        expect(field('#st-slots')).to_contain_text('Abholung fest')
        until.fill(tomorrow)
        offer('07:30')
        expect(until).to_have_value(tomorrow)
        expect(pickup).to_have_value('16:30')
        until.fill(day)
        pickup.fill('')
        offer('13:00')
        expect(pickup).to_have_value('14:10')
        assert page.evaluate('day=>!db.auftraege.some(a=>a.datum===day)', day)
        choose('#st-save')
        expect(field('#schnelltermin-overlay')).to_be_hidden(timeout=15000)
        page.wait_for_function(ready)
        page.reload()
        page.wait_for_function(ready)
        jobs = page.evaluate('day=>db.auftraege.filter(a=>a.datum===day)', day)
        assert len(jobs) == 1 and jobs[0]['abholDatum'] == day, jobs
        assert jobs[0]['fahrzeugId'] == 1
        assert (jobs[0]['ankunft'], jobs[0]['abholung'], jobs[0]['geplantH']) == ('13:00', '14:10', 1)
        ctx.close()
        print(f'Schnelltermin · {width} px · Zeitwechsel, Abholzusage und Speicherung geprüft', flush=True)

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox', '--disable-background-networking'])
        for i, (width, height) in enumerate([(390, 844), (820, 1180), (1255, 794)]):
            call(browser, width, height, monday + timedelta(weeks=i))
        browser.close()
    assert not errors, errors
    assert not external, external
finally:
    server.terminate()
    server.wait(timeout=8)
