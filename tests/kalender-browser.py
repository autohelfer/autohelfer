"""Tagesplan mit lokalem Testbetrieb, ohne externe Buchung oder Änderung eines Termins."""
import json, os, shutil, subprocess, urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
errors = []
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port']) + '/'
    seed = json.load(urllib.request.urlopen(base + '__test/seed'))
    sdk = urllib.request.urlopen(base + '__test/sdk.js').read()
    # Fester Arbeitstag, damit Wochenenden und Feiertage die Prognose nicht verändern.
    day = '2026-12-29'
    jobs = seed['data']['auftraege']
    for job in jobs:
        job['datum'] = day
    jobs[1]['wartekunde'] = True
    jobs[2]['geplantH'] = 0
    # Auch nach einem Hintergrundabgleich gelten dieselben Filter und Zeilen.
    busy = '2026-12-30'
    for i in range(5,23):
        seed['data']['fahrzeuge'].append(dict(seed['data']['fahrzeuge'][0],id=i,kennzeichen=f'BL{123450+i}'))
        jobs.append(dict(jobs[0], id=i, fahrzeugId=i, datum=busy, geplantH=1))
    part = dict(typ='material',beschreibung='Bremsbeläge vorne (Satz)',menge=1,bestellStatus='offen')
    received = dict(part, bestellStatus='eingetroffen')
    ordered = dict(part, bestellStatus='bestellt',lieferDatum=day)
    jobs[4]['positionen'] = [part]
    jobs[5]['material'] = [ordered]
    jobs[6]['material'] = [received]
    jobs[7]['material'] = [received,dict(ordered,beschreibung='Ölfilter')]
    jobs[8]['materialPlan'] = dict(mode='plan',items=[dict(name='Filter',days=1,qty=1)])
    jobs[9]['materialPlan'] = dict(mode='none',items=[])
    jobs[10]['material'] = [dict(ordered,lieferDatum='')]
    jobs[11]['materialPlan'] = dict(mode='check',items=[])
    jobs[12].update(material=[received],teileLogistik={'material:0':dict(ref='alt',bestellStatus='eingetroffen')})
    jobs[13]['ersatzwagen'] = True
    seed['data']['_c'].update(a=22,f=22)
    request = urllib.request.Request(base+'__test/rpc',
        headers={'content-type':'application/json','x-test-user':seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import', args=dict(p_data=seed['data'],p_request_id=str(uuid4())))).encode())
    assert not json.load(urllib.request.urlopen(request)).get('error')
    now = datetime.fromisoformat(day + 'T07:42:00').replace(tzinfo=ZoneInfo('Europe/Zurich'))

    def isolate(route):
        if route.request.url.startswith(base):
            return route.continue_()
        if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox'])
        for w,h in [(375,667),(820,1180),(1366,768),(320,640)]:
            ctx = browser.new_context(viewport={'width':w,'height':h}, locale='de-CH', timezone_id='Europe/Zurich',
                                      is_mobile=w<=1024, has_touch=w<=1024, reduced_motion='reduce', service_workers='block')
            ctx.route('**/*', isolate)
            ctx.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(seed['users']['admin']) + ");")
            p = ctx.new_page()
            p.set_default_timeout(20000)
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.clock.set_fixed_time(now)
            p.goto(base)
            p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length")
            p.evaluate('ahSyncNow=()=>Date.now();ahDelay.reset();ahToday.calendar()')
            plan = p.locator('#wp-plan')
            row = plan.locator('[data-job="1"]')
            expect(plan.locator('.wp-day')).to_have_count(7)
            expect(plan.locator('.wp-row')).to_have_count(4)
            expect(row.locator('.delay-status')).to_be_visible()
            if w==375:
                box = row.bounding_box()
                assert box['y']<350 and box['y']+box['height']<=p.locator('#mobile-bottombar').bounding_box()['y'], box
            expect(row.locator('.wp-handover .delay-status')).to_contain_text('Fertig ca. ')
            expect(row.locator('.wp-task .delay-status')).to_have_count(0)
            expect(plan.locator('[data-filter=check]')).to_be_visible()
            expect(plan.locator('[data-wp="absent"]')).to_be_hidden()
            plan.locator('[data-wp="more"]').click()
            expect(plan.locator('[data-wp="absent"]')).to_be_visible()
            plan.locator('[data-filter=wait]').click()
            expect(plan.locator('.wp-row')).to_have_count(1)
            expect(plan.locator('.wp-row')).to_have_attribute('data-job','2')
            expect(plan.locator('#wp-options')).to_be_hidden()
            plan.locator('[data-filter=all]').click()
            expect(plan.locator('.wp-row')).to_have_count(4)
            if w<1000:
                plan.locator('[data-wp=sort]').click()
            else:
                plan.locator('[data-sort=departure]').click()
            expect(plan.locator('.wp-row').first).to_have_attribute('data-job','2')
            assert plan.evaluate('e=>e.scrollWidth<=e.clientWidth+1')

            # Auch nach weit unten gescrollten Aufträgen muss das Datum bedienbar bleiben.
            plan.locator(f'[data-day="{busy}"]').click()
            expect(plan.locator('.wp-row')).to_have_count(18)
            def material(job):
                return plan.locator(f'.wp-row[data-job="{job}"] [data-wp=material]')
            expect(plan.locator('.wp-head')).to_contain_text('Material')
            expect(plan.locator('[data-job="5"] .wp-work')).not_to_contain_text('Bremsbeläge')
            expect(material(5)).to_contain_text('Bestellen bis')
            expect(material(5)).to_contain_text('überfällig')
            expect(material(6)).to_contain_text('Bestellt')
            expect(material(6)).to_contain_text('Lieferung 29.12.')
            expect(material(7)).to_have_text('Da')
            expect(material(8)).to_contain_text('Bestellt')
            expect(material(9)).to_contain_text('29.12. · heute')
            expect(material(10)).to_have_text('Kein Bedarf')
            expect(material(11)).to_contain_text('Lieferung prüfen')
            expect(material(12)).to_have_text('Bedarf prüfen')
            expect(material(13)).to_have_text('Zuordnung prüfen')
            expect(plan.locator('[data-job="14"] .wp-car')).to_contain_text('Zuteilung fehlt')
            expect(plan.locator('[data-job="5"] .wp-car')).to_have_count(0)
            assert plan.evaluate("""e=>e.scrollWidth<=e.clientWidth+1 &&
                [...e.querySelectorAll('.wp-row,[data-wp=material]')].every(x=>x.scrollWidth<=x.clientWidth+1)""")
            assert material(7).evaluate("b=>b.offsetWidth>=44 && b.offsetHeight>=44")
            original = p.evaluate("JSON.stringify(db.auftraege)")
            material(5).click()
            expect(p.locator('#ah-mp[open] [data-order="5"]')).to_contain_text('Bremsbeläge vorne')
            expect(p.locator('#modal-auftrag.open')).to_have_count(0)
            p.keyboard.press('Escape')
            expect(p.locator('#ah-mp')).not_to_be_visible()
            assert p.evaluate("JSON.stringify(db.auftraege)") == original
            plan.evaluate("root=>root.closest('.content').scrollTop=730")
            action = plan.locator('[data-wp=new]:visible')
            assert action.evaluate("""b=>{
              const r=b.getBoundingClientRect();
              return r.top>=b.closest('.content').getBoundingClientRect().top &&
                     b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
            }""")
            plan.locator('[data-wp="next-day"]').click()
            tomorrow = '2026-12-31'
            expect(plan.locator('.wp-empty')).to_be_visible()
            expect(plan.locator('.wp-date input')).to_have_value(tomorrow)
            expect(plan.locator('.wp-day[aria-pressed=true]')).to_have_attribute('data-day',tomorrow)
            expect(plan.locator('[data-wp="new"]:visible')).to_have_count(1)
            action.click()
            expect(p.locator('#schnelltermin-overlay')).to_be_visible()
            assert p.evaluate('[_st.datum,_st.abholDatum,_st.ankunft,_st.abholung]')==[tomorrow,tomorrow,'','']
            p.evaluate('stClose()')
            plan.locator('[data-wp="prev-day"]').click()
            expect(plan.locator('.wp-date input')).to_have_value(busy)
            plan.locator('[data-wp="today"]:visible').click()
            plan.locator('[data-wp="next"]').click()
            expect(plan.locator('.wp-date input')).to_have_value((now+timedelta(days=7)).date().isoformat())
            plan.locator('[data-wp="today"]:visible').click()
            expect(plan.locator('.wp-date input')).to_have_value(day)
            if w==375:
                week = plan.locator('.wp-week').bounding_box()
                x,y = week['x']+week['width']*.8,week['y']+week['height']/2
                p.mouse.move(x,y)
                p.mouse.down()
                p.mouse.move(x-120,y,steps=8)
                p.mouse.up()
                expect(plan.locator('.wp-date input')).to_have_value('2027-01-05')
                expect(plan.locator('.wp-day')).to_have_count(7)
                plan.locator('.wp-date input').fill('2026-12-31')
                plan.locator('[data-wp="next-day"]').click()
                expect(plan.locator('.wp-date input')).to_have_value('2027-01-01')
            ctx.close()
            print(f'Kalender {w} px geprüft',flush=True)
        browser.close()
    assert not errors,errors
finally:
    server.terminate()
    server.wait(timeout=8)
