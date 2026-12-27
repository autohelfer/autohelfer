"""Eine bestätigte Absage öffnet nur einen Hinweis. Echte lokale Datenbank, kein Versand."""
import json
import os
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, text=True)
errors, writes = [], []
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    data = fixture['data']
    mechanic = data['auftraege'][0]['mechanikerName']
    for job, (start, end, hours) in zip(data['auftraege'], [
        ('07:30', '12:00', 4.5), ('13:00', '16:00', 3), ('16:00', '17:00', 1)
    ]):
        job.update(ankunft=start, abholung=end, geplantH=hours, mechanikerName=mechanic)
    payload = dict(name='ah_workshop_import', args=dict(p_data=data, p_request_id=str(uuid4())))
    req = urllib.request.Request(base + '/__test/rpc', data=json.dumps(payload).encode(), headers={
        'content-type': 'application/json', 'x-test-user': fixture['users']['admin']})
    imported = json.load(urllib.request.urlopen(req))
    assert not imported.get('error'), imported.get('error')

    def isolate(route):
        request = route.request
        if request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        if not request.url.startswith(base + '/'):
            if request.is_navigation_request() or request.resource_type in ('xhr', 'fetch'):
                errors.append(request.url.split('?')[0])
            return route.abort()
        if request.method == 'POST':
            rpc = request.post_data_json
            name = rpc['args'].get('p_rpc', rpc['name'])
            if name == 'ah_workshop_patch':
                writes.append(name)
        return route.continue_()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox', '--disable-background-networking'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, service_workers='block',
                                  timezone_id='Europe/Zurich', locale='de-CH', reduced_motion='reduce')
        ctx.route('**/*', isolate)
        ctx.route_web_socket('**/*', lambda ws: ws.close())
        ctx.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(fixture['users']['admin']) + ');')
        ctx.add_init_script("window.handoffs=0; window.open=()=>{window.handoffs++;return null;}")
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_default_timeout(12000)
        page.goto(base)
        page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
        assert page.evaluate("""name=>saveMechKap({[name]:
            {tage:{1:8.5,2:8.5,3:8.5,4:8.5,5:8.5},produktivitaet:100}})""", mechanic)
        page.wait_for_function("ahShared.rev('capacity')>0 && !ahShared.busy")
        day = page.evaluate("""async ()=>{
            const day=rlNextWorkday(garageClock(new Date(ahSyncNow())).day);
            for(const job of db.auftraege)job.datum=day;
            if(!saveDb())throw Error('Testplanung');
            await ahSyncFlush();return day;
        }""")
        panel = page.locator('#gap-dialog')
        hint = page.locator('#gap-cancel')
        assert not page.evaluate("day=>ahGapSlots.list().some(s=>s.day===day)", day)
        expect(hint).not_to_be_visible()
        expect(panel).not_to_be_visible()

        def set_status(value):
            return page.evaluate("""async status=>{
                const a=db.auftraege.find(a=>a.id===2);
                a.status=status;
                if(!saveDb())throw Error('Status speichern');
                await ahSyncFlush();
                if(AH_SYNC.conflict||AH_SYNC.error||AH_SYNC.outbox.length)throw Error('Abgleich');
                return db.auftraege.find(a=>a.id===2).status;
            }""", value)

        assert set_status('storniert') == 'storniert'
        slots = page.evaluate("day=>ahGapSlots.list().filter(s=>s.day===day)", day)
        assert slots == [dict(day=day, start='13:00', end='16:00', minutes=180, staff=mechanic)], slots
        expect(hint).to_be_visible()
        expect(hint).to_contain_text(re.compile(r'3\s*(?:h|Stunden|Std[.])'))
        expect(panel).not_to_be_visible()
        original = page.evaluate('db.auftraege')
        count = len(writes)
        assert count >= 1
        hint.locator('[data-gap="open"]').click()
        expect(panel).to_be_visible()
        expect(panel).to_contain_text(re.compile(r'13[.:]00'))
        assert panel.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
        assert page.evaluate('db.auftraege') == original and len(writes) == count
        page.keyboard.press('Escape')
        expect(panel).not_to_be_visible()

        # Eine Wiedereinsetzung darf die alte Lücke nicht als buchbar stehen lassen.
        assert set_status('geplant') == 'geplant'
        restored = page.evaluate('db.auftraege')
        assert not page.evaluate("day=>ahGapSlots.list().some(s=>s.day===day)", day)
        # Der alte Suchknopf kann im Moment der zweiten Änderung bereits verschwunden sein.
        page.evaluate("document.querySelector('#gap-cancel [data-gap=open]')?.click()")
        assert page.evaluate('db.auftraege') == restored and len(writes) == count + 1
        if panel.is_visible():
            expect(panel.locator('[data-gap="book"]')).not_to_be_visible()
            page.keyboard.press('Escape')
        expect(panel).not_to_be_visible()

        # Derselbe Ablauf über den Papierkorb einschliesslich der Bestätigungsfrage.
        page.evaluate('deleteAuftrag(2)')
        page.locator('#confirm-ok').click()
        page.wait_for_function('db.auftraege.find(a=>a.id===2).geloescht && !AH_SYNC.outbox.length')
        expect(hint).to_be_visible()
        expect(panel).not_to_be_visible()
        assert page.evaluate("day=>ahGapSlots.list().filter(s=>s.day===day)", day) == slots
        page.evaluate('restoreAuftrag(2)')
        page.wait_for_function('!db.auftraege.find(a=>a.id===2).geloescht && !AH_SYNC.outbox.length')
        assert not page.evaluate("day=>ahGapSlots.list().some(s=>s.day===day)", day)
        assert len(writes) == count + 3
        expect(hint).not_to_be_visible(timeout=3000)
        expect(panel).not_to_be_visible()
        assert page.evaluate('window.handoffs') == 0 and not errors, errors
        browser.close()
        print('Werkstatt · Absage von 3 h, bewusste Suche und erneute Belegung, 390 px')
finally:
    server.terminate()
    server.wait(timeout=10)
