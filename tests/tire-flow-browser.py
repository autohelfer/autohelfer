"""Reifenalltag mit lokalem PostgreSQL, zwei Geräten und vorhandenen UI-Wegen.

Ergänzt reifenplanung-, mounted-inspection-, reifenwechsel-, parts-release- und
schnellrechnung-browser.py um die durchgehende Zuordnung des typisierten Plans.
AH_TEST_REPO_ROOT erlaubt die Prüfung gegen bereits integrierte Produktmodule.
Alle Kunden, Messungen, Preise und Bestandsänderungen sind synthetische Testfälle.
Es gibt weder echte Kontakte noch externe Bestellungen oder Gerätemessungen.
"""
import copy
from datetime import date, timedelta
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import urllib.request
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('AH_TEST_REPO_ROOT', str(Path(__file__).resolve().parents[1])))
artifacts = Path(os.environ.get('TEST_ARTIFACT_DIR', str(root / 'test-results/tire-flow')))
artifacts.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
contexts, errors, checks, external = [], [], [], []
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
  !AH_SYNC.outbox.length && !AH_SYNC.pump && !AH_SYNC.fetching && !AH_SYNC.conflict && !AH_SYNC.error"""

try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(line)['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()

    def rpc(name, args=None, user='admin'):
        request = urllib.request.Request(base + '/__test/rpc',
            data=json.dumps({'name': name, 'args': args or {}}).encode(),
            headers={'content-type': 'application/json', 'x-test-user': fixture['users'][user]})
        result = json.load(urllib.request.urlopen(request))
        assert not result.get('error'), (name, args, result)
        return result['data']

    seed = copy.deepcopy(fixture['data'])
    seed['kunden'] = [dict(id=n, vorname='Testperson', nachname=f'Reifen {n}', status='aktiv',
        kundenArt='privat', mobile=f'079 000 02 0{n}', email=f'reifen{n}@example.test',
        strasse='Musterweg 1', plz='4000', ort='Testort') for n in (1, 2)]
    seed['fahrzeuge'] = [dict(id=n, kundeId=2 if n == 6 else 1, status='aktiv',
        marke='Testmarke', modell=f'Werkstattwagen {n}', kennzeichen=f'BL{990000+n}', km='87500')
        for n in range(1, 9)]
    seed.update(auftraege=[], rechnungen=[], verbrauchsmaterial=[])
    seed['_c'].update(k=2, f=8, a=0)
    rpc('ah_workshop_import', {'p_data': seed, 'p_request_id': str(uuid4())})
    day = date.fromisoformat(rpc('ah_contact_manage', {'p_action': 'state'})['day'])

    def at(offset):
        return (day + timedelta(days=offset)).isoformat()

    def wheel(id, vehicle, number, **changes):
        row = dict(id=id, kundeId=2 if vehicle == 6 else 1, fahrzeugId=vehicle,
            einlagerungsNr=str(number), regal='TEST-' + str(number), status='eingelagert',
            saison='winter', umfang='komplett', datumEin=at(-30), pruefDatum=at(-1),
            zustand='ok', ptVL='5', ptVR='5', ptHL='5', ptHR='5',
            hersteller='Testreifen', breite='205', quer='55', rad='R16', groesseSyncHinten=True)
        row.update(changes)
        return row

    stock = [wheel(101, 1, 1001), wheel(102, 1, 1002, ptVR='', dotVL=''),
        wheel(103, 2, 1003, saison='sommer', umfang='reifen'),
        wheel(201, 3, 1004), wheel(202, 6, 1005),
        wheel(105, 5, 1006, zustand='nok', ersatzbedarf=True, ersatzAchse='all',
            handlungsbedarf='Ersatz für beide Achsen dokumentiert',
            breiteH='245', querH='40', radH='R18', groesseSyncHinten=False),
        wheel(108, 8, 1008)]
    rpc('ah_shared', {'p_area': 'tires', 'p_rev': 0,
        'p_value': {'rows': stock, 'next': 1009, 'max': 70}})
    reserved = rpc('ah_workshop_reserve_ids', {'p_request_id': str(uuid4()), 'p_size': 32})
    first_job = reserved['a']['next']

    def job(offset, vehicle, work, set_id=None, status='geplant'):
        result = dict(id=first_job+offset, kundeId=2 if vehicle == 6 else 1, fahrzeugId=vehicle,
            datum=at(0), abholDatum=at(0), ankunft=f'{8+offset:02}:00', abholung='',
            status=status, beschreibung=work, mechanikerName='Pascal Runser', geplantH=0.75,
            positionen=[], material=[], diverses=[], zeiterfassung=[], checkliste=[],
            mechNotizen='', mechFotos=[], kosten=0)
        if set_id is not None:
            result['reifenPlan'] = dict(version=1, source='stock', setId=set_id,
                season='winter', kind='komplett', balance=False)
        return result

    jobs = {'inspect': job(0, 4, 'Service und Reifenkontrolle', status='offen'),
        'missing': job(1, 3, 'Winterräder montieren', 201),
        'wrong': job(2, 6, 'Winterräder montieren', 202),
        'offer': job(3, 5, 'Winterräder montieren', 105)}
    jobs['inspect'].update(eingetroffenAm=at(0)+'T07:00:00Z', kmEingang='87500')
    rpc('ah_workshop_patch', {'p_request_id': str(uuid4()), 'p_operations': [
        {'kind': 'auftraege', 'id': item['id'], 'before': None, 'after': item}
        for item in jobs.values()]})
    (artifacts / 'ausgangsdaten.json').write_text(json.dumps(
        {'day': at(0), 'customers': seed['kunden'], 'vehicles': seed['fahrzeuge'],
         'stock': stock, 'jobs': jobs}, ensure_ascii=False, indent=2))

    pw = sync_playwright().start()
    try:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
            headless=True, args=['--no-sandbox', '--disable-background-networking'])

        def session(user='admin', width=1440):
            context = browser.new_context(viewport={'width': width, 'height': 950}, locale='de-CH',
                timezone_id='Europe/Zurich', service_workers='block', reduced_motion='reduce')
            contexts.append(context)
            context.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(fixture['users'][user]) + ');')
            context.add_init_script("""(()=>{
              window.testExternal=[];window.testWrites=[];
              window.open=url=>{testExternal.push(String(url));return null;};
            })();""")

            def isolate(route):
                request = route.request
                if request.url.startswith(base + '/'):
                    return route.continue_()
                if request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    return route.fulfill(content_type='text/javascript', body=sdk)
                if request.is_navigation_request() or request.resource_type in ('xhr', 'fetch'):
                    external.append(request.url.split('?')[0])
                return route.abort()

            context.route('**/*', isolate)
            page = context.new_page()
            page.set_default_timeout(10000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(base, wait_until='load')
            page.wait_for_function(ready)
            page.evaluate("""()=>{const original=ahSyncRpc;ahSyncRpc=function(name,args){
              const pending=original(name,args);
              if(name==='ah_workshop_patch'||name==='ah_shared'&&args?.p_value||name==='ah_settings_save')
                testWrites.push(Promise.resolve(pending).catch(()=>null));
              return pending;};}""")
            return page

        a, b, mechanic = session(), session(), session('pascal', 390)
        overlay = a.locator('#schnelltermin-overlay')
        source = a.locator('#st-tire-source')
        work = a.locator('#st-work')
        balance = a.locator('#st-tire-balance')
        duration = a.locator('#st-duration')
        hint = a.locator('#st-tire-hint')
        booking_day = a.evaluate('rlNextWorkday(isoDate(0))')

        def open_quick(vehicle, text='Radwechsel'):
            a.evaluate('({vehicle,day})=>stOpenFor(1,vehicle,day)', {'vehicle': vehicle, 'day': booking_day})
            expect(overlay).to_be_visible()
            work.fill(text)
            expect(a.locator('#st-tire-plan')).to_be_visible()

        def minutes(expected):
            value = float(duration.input_value())
            assert math.ceil(value*60) == expected, (value, expected, hint.inner_text())
            assert a.evaluate('Math.ceil(Number(_st.dauer)*60)') == expected
            expect(a.locator('#st-tire-time')).to_contain_text(str(expected) + ' Min.')

        def stock_rows(page=a):
            return page.evaluate('loadReifenlager()')

        def all_jobs(page=a):
            return page.evaluate('db.auftraege')

        def flush(page=a):
            page.evaluate('async()=>{await Promise.all(testWrites);await ahSyncFlush();await ahSyncRefresh();}')
            page.wait_for_function(ready)

        def save_quick(vehicle):
            before = [item['id'] for item in all_jobs()]
            a.locator('#st-save').click()
            expect(overlay).to_be_hidden()
            flush()
            created = [item for item in all_jobs() if item['id'] not in before]
            assert len(created) == 1 and created[0]['fahrzeugId'] == vehicle, created
            a.reload()
            a.wait_for_function(ready)
            saved = a.evaluate('id=>db.auftraege.find(a=>a.id===id)', created[0]['id'])
            assert saved == created[0]
            return saved

        def close_quick():
            a.evaluate('stClose()')
            expect(overlay).to_be_hidden()

        original_stock = stock_rows()
        original_jobs = all_jobs()
        open_quick(1)
        expect(source).to_have_value('auto')
        choices = source.locator('option[value^="stock:"]').all_text_contents()
        assert len(choices) == 2 and all('Winter' in label for label in choices), choices
        assert any('1001' in label for label in choices) and any('1002' in label for label in choices)
        a.locator('#st-save').click()
        expect(overlay).to_be_visible()
        assert all_jobs() == original_jobs, 'Mehrere gleichsaisonale Sätze brauchen eine bewusste Wahl'
        source.select_option('stock:101')
        minutes(45)
        balance.check()
        minutes(60)
        balance.uncheck()
        minutes(45)
        balance.check()
        minutes(60)
        a.locator('#st-time-more > summary').click()
        breakdown = a.locator('#st-tire-breakdown').inner_text()
        assert '30' in breakdown and breakdown.count('15') == 2, breakdown
        duration.select_option('1.50')
        balance.uncheck()
        assert math.ceil(float(duration.input_value())*60) == 90
        expect(hint).to_contain_text('manuell')
        a.locator('#st-toggle-warte').click()
        assert math.ceil(float(duration.input_value())*60) == 90
        a.locator('#st-tire-auto').click()
        minutes(45)
        a.locator('#st-team [data-person="Pascal Runser"]').click()
        saved = save_quick(1)
        assert saved['reifenPlan'] == dict(version=1, source='stock', setId=101,
            season='winter', kind='komplett', balance=False), saved
        assert saved['geplantH'] == 0.75 and not saved.get('reifenwechsel')
        assert not saved['material'] and not saved['positionen'] and stock_rows() == original_stock
        checks.append('Zwei gleichsaisonale Sätze bewusst wählen; Auswuchten einmal; manuelle Dauer bleibt erhalten; typisierter Plan ohne Lagerbewegung gespeichert')

        open_quick(2, 'Sommerreifen montieren')
        expect(source).to_have_value('stock:103')
        minutes(75)
        balance.uncheck()
        minutes(60)
        source.select_option('brought')
        minutes(45)
        balance.check()
        minutes(60)
        close_quick()
        open_quick(7)
        expect(source).to_have_value('brought')
        minutes(30)
        balance.check()
        minutes(45)
        brought = save_quick(7)
        assert brought['reifenPlan'] == dict(version=1, source='brought', setId=None,
            season=None, kind='komplett', balance=True), brought
        assert stock_rows() == original_stock
        checks.append('Lose Reifen, mitgebrachte Räder und fehlende Einlagerung verwenden denselben gespeicherten Plan')

        def set_times(values):
            b.evaluate("showPage('einstellungen')")
            b.locator('[data-setting=preise]').click()
            for field, value in values.items():
                b.locator('#qt-' + field).fill(str(value))
            b.locator('#qt-save').click()
            b.wait_for_function('values=>!ahSettings.busy&&Object.entries(values).every(([k,v])=>ahSettings.tireTimes()[k]===v)', arg=values)
            a.reload()
            a.wait_for_function(ready)

        set_times(dict(wheel=20, tyre=40, stock=10, balance=10))
        for text, balanced, total in (('Radwechsel', False, 20),
                ('Reifenwechsel', False, 40), ('Reifenwechsel', True, 50)):
            open_quick(7, text)
            source.select_option('brought')
            balance.set_checked(balanced)
            minutes(total)
            a.locator('#st-time-more > summary').click()
            expected_base = '20' if text == 'Radwechsel' else '40'
            expect(a.locator('#st-tire-breakdown')).to_contain_text(expected_base)
            if balanced:
                expect(a.locator('#st-tire-breakdown')).to_contain_text('10')
            custom = save_quick(7)
            assert math.ceil(custom['geplantH']*60) == total, custom
            assert abs(custom['geplantH']-total/60) < 0.000001, custom
            assert custom['reifenPlan']['balance'] is balanced
            assert stock_rows() == original_stock
        set_times(dict(wheel=30, tyre=45, stock=15, balance=15))
        checks.append('Garagenzeiten 20/40/50 Minuten sind erklärt und ohne zusätzliche Kalenderminute gespeichert')

        # Die Schrankfunktion verzögert nur den echten Abgleich. Gerät B
        # schreibt weiterhin über den vorhandenen gemeinsamen Datenweg.
        def hold_save():
            a.evaluate("""()=>{
              delete window.testSaveReached;delete window.testContinueSave;
              const refresh=ahSyncRefresh,save=stSave;
              ahSyncRefresh=async()=>{
                ahSyncRefresh=refresh;
                window.testSaveReached=true;
                await new Promise(resolve=>window.testContinueSave=resolve);
                return refresh();
              };
              stSave=function(...args){stSave=save;window.testSaveSettled=false;
                return window.testSave=Promise.resolve(save(...args)).finally(()=>window.testSaveSettled=true);};
            }""")
            a.locator('#st-save').click()
            a.wait_for_function('window.testSaveReached===true')

        def release_save():
            a.evaluate('testContinueSave()')
            a.wait_for_function('window.testSaveSettled===true')
            a.evaluate('testSave')
            a.wait_for_function('!_st.saving')

        open_quick(8, 'Winterräder montieren')
        expect(source).to_have_value('stock:108')
        count = len(all_jobs())
        hold_save()
        b.evaluate("""async()=>{await ahShared.refresh();
          const rows=loadReifenlager();rows.find(r=>r.id===108).umfang='reifen';
          if(!await saveReifenlager(rows))throw Error('Simulierter Lagerabgleich fehlgeschlagen');}""")
        release_save()
        expect(overlay).to_be_visible()
        assert len(all_jobs()) == count and not a.evaluate('AH_SYNC.outbox.length')
        assert next(item for item in stock_rows(b) if item['id'] == 108)['umfang'] == 'reifen'
        close_quick()
        b.evaluate("""async()=>{const rows=loadReifenlager();rows.find(r=>r.id===108).umfang='komplett';
          if(!await saveReifenlager(rows))throw Error('Lagerfixture konnte nicht wiederhergestellt werden');}""")
        a.evaluate('ahShared.refresh()')

        open_quick(7)
        count = len(all_jobs())
        hold_save()
        b.evaluate("""async()=>{await ahSyncRefresh();db.fahrzeuge.find(f=>f.id===7).kundeId=2;
          if(saveDb()===false)throw Error('Halterfixture nicht gespeichert');await ahSyncFlush();}""")
        release_save()
        assert len(all_jobs()) == count and not a.evaluate('AH_SYNC.outbox.length')
        expect(overlay).to_be_visible()
        close_quick()
        b.evaluate("""async()=>{db.fahrzeuge.find(f=>f.id===7).kundeId=1;
          if(saveDb()===false)throw Error('Halterfixture nicht wiederhergestellt');await ahSyncFlush();}""")
        a.evaluate('ahSyncRefresh()')
        checks.append('Lagerart und Halterwechsel auf Gerät B während des Speicherns sperren den alten Entwurf')

        # Simulation der Bildschirmbreite und verfügbaren Höhe, keine echte
        # iPhone-Tastatur und keine gemessene Eingabezeit eines Mitarbeiters.
        open_quick(7)
        a.locator('#st-time-more > summary').click()
        for width, height in ((320, 640), (390, 844), (768, 1024), (1024, 768), (1440, 950), (390, 430)):
            a.set_viewport_size({'width': width, 'height': height})
            for theme in ('light', 'dark'):
                a.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
                work.focus()
                a.keyboard.press('Tab')
                assert a.evaluate("!!document.activeElement?.closest('#st-content')")
                issues = a.locator('#st-content').evaluate("""root=>[root,...root.querySelectorAll('label,button,summary,section')]
                  .filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&
                    (r.left< -1||r.right>innerWidth+1||e.scrollWidth>e.clientWidth+1)})
                  .map(e=>e.id||e.className||e.tagName)""")
                assert not issues and a.evaluate('document.documentElement.scrollWidth<=innerWidth+1'), (width, height, theme, issues)
                a.locator('#st-save').scroll_into_view_if_needed()
                bounds = a.locator('#st-save').bounding_box()
                assert bounds and bounds['height'] >= 44 and bounds['y']+bounds['height'] <= height+1, bounds
                suffix = '-tastaturhoehe' if height == 430 else ''
                a.screenshot(path=str(artifacts / f'schnelltermin-{width}-{theme}{suffix}.png'), animations='disabled')
        close_quick()
        a.set_viewport_size({'width': 1440, 'height': 950})
        checks.append('Fünf Breiten, hell/dunkel, Tastaturnavigation und reduzierte Höhe ohne Überlauf simuliert')

        def sales_case(vehicle, stock_id=None):
            a.evaluate('openReifenVerkaufsliste()')
            dialog = a.locator('#modal-reifen-verkauf')
            expect(dialog.locator('.rv-case').first).to_be_visible()
            dialog.locator('#rv-filter').select_option('all')
            key = str(stock_id) if stock_id is not None else 'v'+str(vehicle)
            candidate = dialog.locator('.rv-case[data-id="' + key + '"]')
            expect(candidate).to_be_visible()
            if not candidate.evaluate('(d)=>d.open'):
                candidate.locator('summary').click()
            return candidate

        # Gemessene Werte allein begründen keine erfundene Verkaufsschwelle.
        # Dieser Satz hat ausdrücklich dokumentierten Ersatzbedarf.
        candidates = a.evaluate('rvCurrent().map(c=>c.r.id)')
        assert candidates == [105], candidates
        unknown_rear = a.evaluate("""()=>{const r={...loadReifenlager().find(r=>r.id===105)};
          for(const key of ['groesseSyncHinten','breiteH','querH','radH'])delete r[key];
          return rvCandidates([r],[],db.fahrzeuge,db.kunden,{},isoDate(0))[0].lines;}""")
        assert len(unknown_rear) == 2 and '205/55 R16' in unknown_rear[0]['beschreibung'], unknown_rear
        assert '205/55 R16' not in unknown_rear[1]['beschreibung'] and '245/40 R18' not in unknown_rear[1]['beschreibung'], unknown_rear
        candidate = sales_case(5, 105)
        candidate.locator('[data-action=offer]').click()
        editor = a.locator('#modal-auftrag')
        expect(editor).to_be_visible()
        rows = editor.locator('#amat-tbody [data-amat-id]')
        descriptions = rows.locator('.apos-desc').evaluate_all('rows=>rows.map(e=>e.value)')
        assert any('205/55 R16' in text for text in descriptions), descriptions
        assert any('245/40 R18' in text for text in descriptions), descriptions
        for index, price in ((0, '120'), (1, '150')):
            expect(rows.nth(index).locator('.apos-preis')).to_have_value('')
            rows.nth(index).locator('.apos-preis').fill(price)
        before_offer_ids = [item['id'] for item in all_jobs()]
        editor.locator('#btn-save-auftrag').click()
        expect(editor).to_be_hidden()
        flush()
        prep_quote, = [item for item in all_jobs() if item['id'] not in before_offer_ids]
        assert prep_quote['status'] == 'offerte' and prep_quote['fahrzeugId'] == 5
        assert not any(item.get('bestellStatus') == 'bestellt' for item in prep_quote['material'])

        # Ein geplanter Wechsel bleibt bei fehlendem/fremdem Satz oder einer
        # noch offenen Offerte als konkrete Vorbereitungsaufgabe sichtbar.
        b.evaluate("""async()=>{await ahShared.refresh();let rows=loadReifenlager().filter(r=>r.id!==201);
          Object.assign(rows.find(r=>r.id===202),{kundeId:1,fahrzeugId:2});
          if(!await saveReifenlager(rows))throw Error('Vorbereitungsfixture nicht gespeichert');}""")
        a.evaluate("async()=>{await ahSyncRefresh();await ahShared.refresh();rlOpenPlan('all');}")
        for key in ('missing', 'wrong', 'offer'):
            task = a.locator('[data-rl-task="' + str(jobs[key]['id']) + '"]')
            expect(task).to_be_visible()
            if task.locator('.rl-job').get_attribute('aria-expanded') != 'true':
                task.locator('.rl-job').click()
            expect(task).to_contain_text(re.compile('Offerte|Freigabe' if key == 'offer' else 'Zuordnung|fehlt|fehlend|prüfen'))
            assert task.locator('[data-rl-mark]').count() == 0 or task.locator('[data-rl-mark]').is_disabled()
        checks.append('Heute bereitstellen nennt fehlende/fremde Sätze und offene Offerten; Mischbereifung behält beide Dimensionen und unbekannte Preise')

        # Der bestehende digitale Wechsel verwendet genau den bewusst
        # gewählten Satz; der zweite Winterradsatz bleibt unangetastet.
        a.evaluate("rlOpenPlan('all','next')")
        mark = a.locator('[data-rl-mark="' + str(saved['id']) + '"]')
        mark.click()
        expect(mark).to_have_attribute('aria-pressed', 'true')
        a.evaluate('id=>ahSheet.open(id)', saved['id'])
        a.locator('#ah-sheet [data-sheet=arrival]').click()
        mechanic.wait_for_function('id=>!!db.auftraege.find(a=>a.id===id)?.eingetroffenAm', arg=saved['id'])
        mechanic.evaluate('id=>mfsOpen(id)', saved['id'])
        mechanic.locator('.mfs-btn-start').click()
        mechanic.locator('.mfs-complete-btn').click()
        mechanic.locator('#mf-split-dialog [data-save]').click()
        change = mechanic.locator('#rw-dialog')
        expect(change).to_be_visible()
        change.locator('#rw-mounted').select_option('stock')
        change.locator('#rw-store').select_option('sommer')
        change.locator('#rw-umfang').select_option('komplett')
        change.locator('#rw-slot').fill('TEST-RUECKLAUF')
        for corner in ('vl', 'vr', 'hl', 'hr'):
            change.locator('#rw-' + corner).fill('5')
        change.locator('[name=rw-replace][value=no]').check()
        change.locator('#rw-review').click()
        expect(change.locator('#rw-summary')).to_contain_text('1001')
        change.locator('#rw-confirm').click()
        expect(change).to_be_hidden()
        a.wait_for_function('id=>db.auftraege.find(a=>a.id===id)?.status===\'fertig\'', arg=saved['id'])
        a.evaluate('ahShared.refresh()')
        completed = a.evaluate('id=>db.auftraege.find(a=>a.id===id)', saved['id'])
        assert completed['reifenwechsel']['setId'] == 101
        outgoing = next(item for item in stock_rows() if item['id'] == 101)
        untouched = next(item for item in stock_rows() if item['id'] == 102)
        assert outgoing['status'] == 'ausgegeben' and outgoing['einlagerungsNr'] == '1001'
        assert untouched == next(item for item in original_stock if item['id'] == 102)
        returned = next(item for item in stock_rows() if item['id'] == completed['reifenwechsel']['newId'])
        assert returned['id'] != 101 and returned['status'] == 'eingelagert' and returned['saison'] == 'sommer'
        assert all(returned.get('dot' + corner) in (None, '') for corner in ('VL', 'VR', 'HL', 'HR'))
        identity = returned['id'], returned['einlagerungsNr']
        a.evaluate('ahSheet.close()')
        a.evaluate('id=>openRlModal(id)', returned['id'])
        a.locator('#rl-regal-manuell').fill('TEST-NEUER-LAGERORT')
        a.locator('#btn-rl-save').click()
        expect(a.locator('#modal-reifenlager')).to_be_hidden()
        a.reload()
        a.wait_for_function(ready)
        moved = next(item for item in stock_rows() if item['id'] == identity[0])
        assert (moved['id'], moved['einlagerungsNr']) == identity and moved['regal'] == 'TEST-NEUER-LAGERORT'
        checks.append('Tatsächlicher Wechsel trennt Montage und Rücklauf; Satz-ID/Nummer bleiben beim Lagerortwechsel erhalten; unbekannte DOT bleiben unbekannt')

        # Ersterfassung am Fahrzeug verwendet den vorhandenen, geschützten
        # Mechanikerweg; vor der Einlagerung wird keine Nummer erfunden.
        mechanic.evaluate('id=>mfsOpen(id)', jobs['inspect']['id'])
        mechanic.locator('.mfs-btn-start').click()
        mechanic.locator('#ti-open').click()
        inspection = mechanic.locator('#ti-inspection')
        expect(inspection.locator('#ti-new')).to_be_visible()
        inspection.locator('[name=season]').select_option('winter')
        inspection.locator('[name=frontBrand]').fill('Testreifen')
        inspection.locator('[name=frontSize]').fill('225/45 R18')
        inspection.locator('[name=same]').uncheck()
        inspection.locator('[name=rearSize]').fill('245/40 R18')
        for i, depth in enumerate(('5.5', '5', '3', '3.5')):
            inspection.locator('#ti-' + str(i)).fill(depth)
        inspection.locator('[name=grade][value=recommend]').check()
        inspection.locator('[name=axle]').select_option('rear')
        counter = a.evaluate('loadRlCounter()')
        inspection.locator('[type=submit]').click()
        expect(inspection).to_be_hidden()
        a.wait_for_function('loadReifenlager().some(r=>r.fahrzeugId===4&&r.amFahrzeug)')
        mounted, = [item for item in stock_rows() if item['fahrzeugId'] == 4]
        assert not mounted.get('einlagerungsNr') and a.evaluate('loadRlCounter()') == counter
        assert mounted['breite'] == '225' and mounted['breiteH'] == '245'
        assert [str(mounted['pt' + corner]) for corner in ('VL', 'VR', 'HL', 'HR')] == ['5.5', '5', '3', '3.5']
        assert all(mounted.get('dot' + corner) in (None, '') for corner in ('VL', 'VR', 'HL', 'HR'))
        assert mechanic.evaluate('loadReifenlager().length') == 0
        cases = a.evaluate('rvCurrent().filter(c=>c.f.id===4).map(c=>({key:c.key,lines:c.lines}))')
        assert len(cases) == 1 and len(cases[0]['lines']) == 1 and cases[0]['lines'][0]['menge'] == 2, cases
        assert '245/40 R18' in cases[0]['lines'][0]['beschreibung'], cases
        checks.append('Erstkontrolle am Fahrzeug hält vier Messwerte, getrennte Dimensionen und Hinterachsbedarf ohne erfundene Nummer oder DOT fest')

        candidate = sales_case(4)
        candidate.locator('[data-action=offer]').click()
        editor = a.locator('#modal-auftrag')
        expect(editor).to_be_visible()
        rows = editor.locator('#amat-tbody [data-amat-id]')
        expect(rows.nth(0).locator('.apos-desc')).to_have_value(re.compile('245/40 R18'))
        expect(rows.nth(0).locator('.apos-menge')).to_have_value('2')
        expect(rows.nth(0).locator('.apos-preis')).to_have_value('')
        rows.nth(0).locator('.apos-preis').fill('110')
        # Explizite lokale Testpreise; keine automatische Preisquelle.
        for index, description, price in ((1, 'Ventilsatz', '15'), (2, 'Reifendrucksensor', '40')):
            rows.nth(index).locator('.apos-desc').fill(description)
            rows.nth(index).locator('.apos-menge').fill('1')
            rows.nth(index).locator('.apos-preis').fill(price)
        ids = [item['id'] for item in all_jobs()]
        editor.locator('#btn-save-auftrag').click()
        expect(editor).to_be_hidden()
        flush()
        quote, = [item for item in all_jobs() if item['id'] not in ids]
        assert quote['status'] == 'offerte' and len(quote['material']) == 3 and quote['fahrzeugId'] == 4
        count = len(all_jobs())
        sales_case(4).locator('[data-action=offer]').click()
        expect(editor).to_be_visible()
        assert a.evaluate('_editId.auftrag') == quote['id'] and len(all_jobs()) == count
        editor.locator('#btn-close-auftrag').click()
        expect(editor).to_be_hidden()
        assert len(a.evaluate('rvCurrent().filter(c=>c.f.id===4)')) == 1
        checks.append('Ein dokumentierter Hinterachsbedarf ergibt eine Verkaufschance und genau eine wiederverwendete Offerte; Mengen und bestätigte Testpreise bleiben bearbeitbar')

        # Bestehende Freigabe- und Einbauwege: drei Teile anbieten, eines
        # ablehnen, nur eines der beiden freigegebenen Teile tatsächlich verbauen.
        a.evaluate('id=>ahSheet.open(id)', quote['id'])
        sheet = a.locator('#ah-sheet')
        approval_button = sheet.locator('[data-sheet=approval]')
        if not approval_button.is_visible():
            sheet.locator('.ahs-extra > summary').click()
        approval_button.click()
        approval = a.locator('#ah-approval')
        approval.locator('[data-optional-line="1"]').check()
        approval.locator('#aha-reviewed').check()
        approval.locator('[data-approval=create]').click()
        expect(approval.locator('#aha-link')).to_be_visible()
        link = approval.locator('#aha-link').input_value()
        assert link.startswith(base + '/freigabe.html#')
        customer_context = browser.new_context(viewport={'width': 390, 'height': 844}, timezone_id='Europe/Zurich')
        contexts.append(customer_context)

        def customer_route(route):
            request = route.request
            if request.url.startswith(base + '/freigabe.html'):
                return route.continue_()
            if request.url.endswith('/rest/v1/rpc/ah_approval_customer'):
                data = rpc('ah_approval_customer', request.post_data_json, 'other')
                return route.fulfill(status=200, json=data, headers={'access-control-allow-origin': '*'})
            return route.abort()

        customer_context.route('**/*', customer_route)
        customer_page = customer_context.new_page()
        customer_page.on('pageerror', lambda error: errors.append(str(error)))
        customer_page.goto(link)
        customer_page.get_by_text('Arbeiten prüfen').wait_for()
        customer_page.locator('input[type=checkbox]').uncheck()
        customer_page.locator('.positive').click()
        customer_page.get_by_text('Auftrag verbindlich freigeben').click()
        customer_page.get_by_text('Auswahl freigegeben').wait_for()
        a.evaluate('async()=>{await ahSyncRefresh();await ahApproval.refresh();}')
        approval.locator('[data-approval=close]').click()
        a.evaluate('ahSheet.close()')

        # Simulierter Wareneingang innerhalb der lokalen Testdaten. Kein
        # Lieferantenportal wird geöffnet oder bestellt.
        a.evaluate("""async id=>{await ahSyncRefresh();const job=db.auftraege.find(a=>a.id===id);
          Object.assign(job,{status:'offen',datum:isoDate(0),abholDatum:isoDate(0),ankunft:'14:00',
            mechanikerName:'Pascal Runser',eingetroffenAm:new Date().toISOString()});
          job.material.forEach((p,index)=>{if(index!==1)p.bestellStatus='eingetroffen';});
          if(saveDb()===false)throw Error('Simulierter Wareneingang nicht gespeichert');await ahSyncFlush();
        }""", quote['id'])
        mechanic.evaluate('ahSyncRefresh()')
        mechanic.evaluate('id=>mfsOpen(id)', quote['id'])
        mechanic.locator('.mfs-btn-start').click()
        fitting = mechanic.locator('.mf-fit')
        expect(fitting).to_contain_text('Abgelehnt')
        expect(fitting.locator('[data-fit]')).to_have_count(4)
        fitting.locator('.mf-fit-row').filter(has_text='245/40 R18').locator('[data-fit=verbaut]').click()
        fitting.locator('.mf-fit-row').filter(has_text='Reifendrucksensor').locator('[data-fit=nicht_verbaut]').click()
        mechanic.locator('.mfs-complete-btn').click()
        mechanic.locator('#mf-split-dialog [data-save]').click()
        a.wait_for_function('id=>db.auftraege.find(a=>a.id===id)?.status===\'fertig\'', arg=quote['id'])
        lines = a.evaluate('id=>ahJobLines(db.auftraege.find(a=>a.id===id),true).rows', quote['id'])
        assert len(lines) == 1 and '245/40 R18' in lines[0]['beschreibung'], lines
        a.evaluate('id=>ahSheet.open(id)', quote['id'])
        sheet.locator('[data-sheet=approve]').click()
        sheet.locator('[data-sheet=bill]').click()
        invoice = a.locator('#modal-rechnung')
        expect(invoice).to_be_visible()
        invoice_rows = invoice.locator('#pos-tbody tr[data-pid]')
        expect(invoice_rows).to_have_count(1)
        expect(invoice_rows.locator('[id^=pdesc-]')).to_have_value(re.compile('245/40 R18'))
        expect(invoice_rows.locator('[id^=pmenge-]')).to_have_value('2')
        expect(invoice_rows.locator('[id^=ppreis-]')).to_have_value('110')
        assert not a.evaluate('db.rechnungen.length'), 'Die Prüfung endet im Rechnungsentwurf'
        assert mechanic.evaluate('db.rechnungen.length') == 0
        checks.append('Kundenteilfreigabe und Einbau sind getrennt; im Rechnungsentwurf steht ausschliesslich der tatsächlich verbaute Hinterreifensatz')

        assert not errors and not external, (errors, external)
        assert all(page.evaluate('testExternal.length') == 0 for page in (a, b, mechanic))
        browser.close()
        print('OK · ' + '\nOK · '.join(checks))
        print('Lokaler Datenbank- und Browserfall; keine echten Geräte oder externen Aktionen')
    except Exception:
        for name in ('a', 'b', 'mechanic'):
            page = locals().get(name)
            if page is not None:
                try:
                    page.screenshot(path=str(artifacts / ('fehler-' + name + '.png')), animations='disabled')
                except Exception:
                    pass
        raise
    finally:
        pw.stop()
finally:
    for context in contexts:
        try:
            context.close()
        except Exception:
            pass
    server.terminate()
    server.wait(timeout=15)
