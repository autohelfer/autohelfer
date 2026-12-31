"""Termin und Ersatzwagen über den Kalender und den Auftragseditor verschieben.

Ein lokaler SQL-Testserver, drei getrennte Browserkontexte und nur Beispieldaten.
"""
import json
import os
import shutil
import subprocess
import urllib.request
from datetime import date, timedelta
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
    !AH_SYNC.outbox.length && !AH_SYNC.pump && !AH_SYNC.conflict && !AH_SYNC.error"""
errors, external = [], []
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, text=True)
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    seed = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    admin = seed['users']['admin']

    def rpc(name, **args):
        request = urllib.request.Request(base + '/__test/rpc',
                                         data=json.dumps(dict(name=name, args=args)).encode(),
                                         headers={'content-type': 'application/json', 'x-test-user': admin})
        reply = json.load(urllib.request.urlopen(request))
        assert not reply.get('error'), reply
        return reply['data']

    def local(route):
        req = route.request
        if req.url.startswith(base + '/'):
            return route.continue_()
        if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        if req.method != 'GET' or req.resource_type in ('document', 'xhr', 'fetch'):
            external.append((req.method, req.resource_type))
        return route.abort()

    # Eine normale Arbeitswoche in der Zukunft, auch nach einem Jahreswechsel.
    data = seed['data']
    today = date.fromisoformat(data['auftraege'][0]['datum'])
    year = today.year + 2
    start = date(year, 1, 10)
    monday = start + timedelta(days=(-start.weekday()) % 7)
    mon, tue, wed, thu, fri = [(monday + timedelta(days=i)).isoformat() for i in range(5)]
    for job, day in zip(data['auftraege'], [mon, fri, wed, thu], strict=True):
        job.update(datum=day, abholDatum=day, ersatzwagen=job['id'] != 2)
    # Mehrtägiger Auftrag mit zwei getrennten Einsätzen. Der Wagen ist noch offen.
    later = [(monday + timedelta(days=i)).isoformat() for i in range(14, 19)]
    work = [dict(tag=later[i], beginn='09:00', minuten=60, arbeit=name)
            for i, name in enumerate(['Prüfen', 'Service'])]
    data['auftraege'].append(dict(data['auftraege'][0], id=5, datum=later[0],
                                 abholDatum=later[1], einsatzplan=work))
    data['_c']['a'] = 5
    rpc('ah_workshop_import', p_data=data, p_request_id=str(uuid4()))

    def reservation(job, car, day):
        return dict(id=job, fahrzeugId=car, kundeId=1, auftragId=job, von=day, bis=day,
                    notiz='Reservation aus Schnelltermin', zurueck=False)

    # Wagen 1 ist am Mittwoch, Wagen 2 erst am Donnerstag anderweitig vergeben.
    fleet = dict(fahrzeuge=[dict(id=i, bezeichnung=f'Testwagen {i}', kennzeichen=f'BL 123{i}')
                            for i in (1, 2)],
                 ausgaben=[reservation(1, 1, mon), reservation(3, 1, wed), reservation(4, 2, thu)],
                 _c=4)
    rpc('ah_shared', p_area='cars', p_rev=0, p_value=fleet)
    # Am Dienstag arbeitet die eingeteilte Person nur am Vormittag.
    worker = data['auftraege'][0]['mechanikerName']
    rpc('ah_shared', p_area='capacity', p_rev=0, p_value={
        worker: dict(tage={str(i): 8 for i in range(1, 6)}, produktivitaet=100,
                     werkstattzeiten={'2': dict(von='08:00', bis='12:00')})})

    def saved():
        jobs = rpc('ah_workshop_snapshot')['data']['auftraege']
        cars = rpc('ah_shared')['areas']['cars']['value']
        return {job['id']: job for job in jobs}, cars

    def check_move(day, until, car):
        jobs, cars = saved()
        job = jobs[1]
        assert (job['datum'], job['ankunft'], job['abholDatum'], job['abholung']) == (
            day, '09:15', until, '16:30'), job
        assert job['ersatzwagen'] and job['fahrzeugId'] == 1 and job['kundeId'] == 1
        issues = sorted(cars['ausgaben'], key=lambda item: item['id'])
        assert len(issues) == 3 and issues[1:] == fleet['ausgaben'][1:], issues
        expected = dict(reservation(1, car, day), bis=until)
        assert all(issues[0].get(k) == v for k, v in expected.items()), issues[0]

    def calendar(page, day, job=1):
        page.wait_for_function(ready)
        page.evaluate('day => calJumpToDate(day)', day)
        row = page.locator(f'#wp-plan .wp-row[data-job="{job}"]')
        expect(row).to_be_visible()
        return row

    def open_move(page, row):
        row.locator('[data-wp=actions]').tap()
        page.locator('#ah-sheet').get_by_role('button', name='Termin verschieben').tap()
        dialog = page.locator('#modal-terminmove')
        expect(dialog).to_be_visible()
        return dialog

    def blocked_car(dialog, car):
        select = dialog.locator('#tm-car')
        expect(select).to_be_visible()
        expect(select).to_have_value('')
        expect(select.locator(f'option[value="{car}"]:enabled')).to_have_count(0)
        expect(dialog.locator('#tm-save')).to_be_disabled()
        assert dialog.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        return select

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox', '--disable-background-networking'])

        def visit(width, height):
            ctx = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH',
                                      timezone_id='Europe/Zurich', is_mobile=width <= 820, has_touch=width <= 820,
                                      service_workers='block', reduced_motion='reduce')
            ctx.route('**/*', local)
            ctx.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(admin) + ");")
            page = ctx.new_page()
            page.set_default_timeout(20000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(base)
            return page

        # Telefon. Allein die geplante Rückgabe am Mittwoch macht Wagen 1 unmöglich.
        phone = visit(390, 844)
        row = calendar(phone, mon)
        expect(row.locator('.wp-car')).to_contain_text('Testwagen 1')
        before = saved()
        for cancel in (True, False):
            dialog = open_move(phone, row)
            expect(dialog.locator('#tm-day')).to_have_value(mon)
            expect(dialog.locator('#tm-arrival')).to_have_value('08:00')
            dialog.locator('#tm-day').fill(tue)
            dialog.locator('#tm-arrival').fill('15:00')
            expect(dialog.locator('#tm-info')).to_contain_text('08:00–12:00')
            expect(dialog.locator('#tm-save')).to_be_disabled()
            assert saved() == before
            dialog.locator('#tm-arrival').fill('09:15')
            dialog.locator('#tm-pickup').fill('16:30')
            expect(dialog.locator('#tm-until')).to_have_value(tue)
            expect(dialog.locator('#tm-save')).to_be_enabled()
            dialog.locator('#tm-until').fill(thu)
            expect(dialog.locator('#tm-info')).to_contain_text('Kein Wagen')
            expect(dialog.locator('#tm-save')).to_be_disabled()
            expect(dialog.locator('#tm-car')).to_be_hidden()
            dialog.locator('#tm-until').fill(wed)
            # Auch wenn der Ankunftstag beim Tippen kurz leer ist, bleibt die Dauer erhalten.
            dialog.locator('#tm-day').fill('')
            expect(dialog.locator('#tm-save')).to_be_disabled()
            dialog.locator('#tm-day').fill(thu)
            expect(dialog.locator('#tm-until')).to_have_value(fri)
            dialog.locator('#tm-day').fill(tue)
            expect(dialog.locator('#tm-until')).to_have_value(wed)
            blocked_car(dialog, 1).select_option('2')
            expect(dialog.locator('#tm-save')).to_be_enabled()
            assert saved() == before
            dialog.locator('#tm-cancel' if cancel else '#tm-save').tap()
            expect(dialog).to_be_hidden(timeout=15000)
            phone.wait_for_function(ready)
            if cancel:
                assert saved() == before
                # Beim Abbrechen kehrt der Fokus zur vorherigen Auftragsübersicht zurück.
                phone.locator('#ah-sheet [data-sheet=close]').tap()
                expect(row.locator('.wp-in')).to_contain_text('08:00')
        phone.reload()
        row = calendar(phone, tue)
        expect(row.locator('.wp-in')).to_contain_text('09:15')
        expect(row.locator('.wp-car')).to_contain_text('Testwagen 2')
        check_move(tue, wed, 2)
        phone.context.close()

        # Tablet. Eine reine Zeitänderung ohne Wagen darf das Wagenbuch nicht berühren.
        tablet = visit(820, 1180)
        before_cars = saved()[1]
        dialog = open_move(tablet, calendar(tablet, fri, 2))
        expect(dialog.locator('#tm-car')).to_be_hidden()
        # Zwei gleichnamige Personen im geladenen Team sind keine eindeutige Zuteilung.
        tablet.evaluate("""() => {
            const people = AH_SYNC.people;
            AH_SYNC.people = [...people, {...people.find(m => m.id === 1), id: 99}];
            try {
                el('tm-arrival').value = '11:00';
                el('tm-arrival').dispatchEvent(new Event('input', {bubbles:true}));
            } finally { AH_SYNC.people = people; }
        }""")
        expect(dialog.locator('#tm-info')).to_contain_text('Zuteilung im Auftrag prüfen')
        expect(dialog.locator('#tm-save')).to_be_disabled()
        dialog.locator('#tm-arrival').fill('13:00')
        expect(dialog.locator('#tm-save')).to_be_enabled()
        dialog.locator('#tm-pickup').fill('16:45')
        dialog.locator('#tm-save').tap()
        expect(dialog).to_be_hidden(timeout=15000)
        tablet.wait_for_function(ready)
        tablet.reload()
        row = calendar(tablet, fri, 2)
        expect(row.locator('.wp-in')).to_contain_text('13:00')
        expect(row.locator('.wp-out')).to_contain_text('16:45')
        jobs, cars = saved()
        assert jobs[2]['datum'] == fri and not jobs[2].get('ersatzwagen') and cars == before_cars
        dialog = open_move(tablet, calendar(tablet, later[0], 5))
        dialog.locator('#tm-day').fill(later[2])
        expect(dialog.locator('#tm-until')).to_have_value(later[3])
        expect(dialog.locator('#tm-vehicle')).to_contain_text('Zuteilung bleibt offen')
        dialog.locator('#tm-until').fill(later[2])
        expect(dialog.locator('#tm-save')).to_be_disabled()
        dialog.locator('#tm-until').fill(later[3])
        expect(dialog.locator('#tm-save')).to_be_enabled()
        dialog.locator('#tm-save').tap()
        expect(dialog).to_be_hidden(timeout=15000)
        jobs, cars = saved()
        assert jobs[5]['einsatzplan'] == [dict(e, tag=later[i+2]) for i, e in enumerate(work)]
        assert cars == before_cars
        tablet.context.close()

        # PC. Auch der bestehende Auftragseditor muss vor dem Wagenwechsel nachfragen.
        pc = visit(1255, 794)
        calendar(pc, tue).locator('[data-wp=open]').click()
        pc.locator('#a-datum-btn').click()
        pc.locator(f'.cal-day[data-date="{thu}"] .cw-open').click()
        expect(pc.locator('#a-datum')).to_have_value(thu)
        expect(pc.locator('#a-abholdatum')).to_have_value(fri)
        dialog = pc.locator('#modal-terminmove')
        pc.locator('#a-status').select_option('offerte')
        pc.locator('#btn-save-auftrag').click()
        expect(dialog).to_be_hidden()
        expect(pc.locator('#modal-auftrag')).to_be_visible()
        check_move(tue, wed, 2)
        pc.locator('#a-status').select_option('geplant')
        pc.locator('#btn-save-auftrag').click()
        expect(dialog).to_be_visible()
        check_move(tue, wed, 2)
        blocked_car(dialog, 2).select_option('1')
        dialog.locator('#tm-save').click()
        expect(dialog).to_be_hidden(timeout=15000)
        pc.wait_for_function(ready)
        pc.reload()
        expect(calendar(pc, thu).locator('.wp-car')).to_contain_text('Testwagen 1')
        check_move(thu, fri, 1)

        # Der bisherige Wagen ist am Montag frei. Die Antwort geht erst nach
        # dem Commit verloren. Den Status nachschlagen, nicht erneut schreiben.
        previous_rev = rpc('ah_shared')['areas']['cars']['rev']
        requests = []

        def lose_reply(route):
            body = route.request.post_data_json
            op = body['args'].get('p_rpc', body['name'])
            if op in ('ah_workshop_patch', 'ah_workshop_command_status'):
                requests.append(op)
            if op == 'ah_workshop_patch' and len(requests) == 1:
                reply = route.fetch()
                assert not reply.json().get('error')
                return route.abort()
            return route.continue_()

        pc.route(base + '/__test/rpc', lose_reply)
        pc.locator('#wp-plan .wp-row[data-job="1"] [data-wp=actions]').click()
        pc.locator('#ah-sheet [data-sheet=shift]').click()
        dialog.locator('#tm-day').fill(mon)
        expect(dialog.locator('#tm-vehicle')).to_contain_text('Testwagen 1')
        expect(dialog.locator('#tm-car')).to_be_hidden()
        dialog.locator('#tm-save').click()
        expect(dialog).to_be_hidden(timeout=15000)
        assert requests == ['ah_workshop_patch', 'ah_workshop_command_status'], requests
        check_move(mon, tue, 1)
        assert rpc('ah_shared')['areas']['cars']['rev'] == previous_rev + 1
        expect(pc.locator('#wp-plan .wp-date input')).to_have_value(mon)
        pc.unroute(base + '/__test/rpc', lose_reply)

        # Eine spätere echte Ausgabe mit Kilometerstand ist keine Reservation.
        occupied = rpc('ah_shared')['areas']['cars']
        occupied['value']['ausgaben'][0]['kmAusgabe'] = 100
        rpc('ah_shared', p_area='cars', p_rev=occupied['rev'], p_value=occupied['value'])
        pc.reload()
        calendar(pc, mon).locator('[data-wp=actions]').click()
        pc.locator('#ah-sheet [data-sheet=shift]').click()
        dialog.locator('#tm-day').fill(tue)
        expect(dialog.locator('#tm-info')).to_contain_text('Ausgabe')
        expect(dialog.locator('#tm-save')).to_be_disabled()
        dialog.locator('#tm-cancel').click()
        assert saved()[1] == occupied['value']

        # Auch im Editor und ohne Wagen darf ein offener Terminlink nicht übergangen werden.
        pc.locator('#ah-sheet [data-sheet=close]').click()
        calendar(pc, fri, 2).locator('[data-wp=open]').click()
        pc.locator('#a-ankunft').select_option('14:00')
        snap = rpc('ah_workshop_snapshot')
        # Der Kundenlink akzeptiert Vorschläge für die nächsten 90 Tage.
        offer = today + timedelta(days=15-today.weekday())
        rpc('ah_book_manage', p_action='create', p_job=2, p_data=dict(
            company='Testgarage', mechanic=data['auftraege'][1]['mechanikerName'], hours=2,
            revision=snap['revision'], token=uuid4().hex + uuid4().hex,
            slots=[dict(at=offer.isoformat()+' 09:00', capacity=6.8)]))
        pc.locator('#btn-save-auftrag').click()
        expect(dialog).to_be_visible()
        expect(dialog.locator('#tm-car')).to_be_hidden()
        dialog.locator('#tm-save').click()
        expect(dialog.locator('#tm-info')).to_contain_text('Terminlink')
        dialog.locator('#tm-cancel').click()
        expect(pc.locator('#a-ankunft')).to_have_value('14:00')
        assert saved()[0][2]['ankunft'] == '13:00'
        assert saved()[1] == occupied['value']
        pc.context.close()
        browser.close()
    assert not errors, errors
    assert not external, external
    print('Termin verschieben geprüft · 390 / 820 / 1255 px · Abbruch, Rückgabetag, Wagenwechsel, Editor, Antwortverlust und Ausgabe')
finally:
    server.terminate()
    server.wait(timeout=8)
