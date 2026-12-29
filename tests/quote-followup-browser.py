"""Offerten vom dokumentierten Versand bis zum Entscheid, ausschliesslich lokale Testdaten."""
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
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
errors, external = [], []
try:
    first = server.stdout.readline()
    if not first:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(first)['port'])
    seed = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    data = seed['data']
    data['kunden'][0].update(vorname='Mia', nachname='Testperson', email='mia@example.test', mobile='079 000 00 00')
    for job in data['auftraege'][:2]:
        job.update(status='offerte', beschreibung='Licht einstellen', geplantH=1.5,
                   notizen='Nur intern 17539', ankunft='', abholung='',
                   positionen=[dict(typ='arbeit', beschreibung='Licht einstellen', menge=1, preis=100, rabatt=0)])
    create = urllib.request.Request(base + '/__test/rpc', headers={
        'content-type': 'application/json', 'x-test-user': seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import', args=dict(p_data=data, p_request_id=str(uuid4())))).encode())
    imported = json.load(urllib.request.urlopen(create))
    assert not imported.get('error'), imported.get('error')

    def isolate(route):
        request = route.request
        if request.url.startswith(base + '/'):
            return route.continue_()
        if request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        if request.is_navigation_request() or request.resource_type in ('xhr', 'fetch'):
            external.append(request.url.split('?')[0])
        route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     headless=True, args=['--no-sandbox', '--disable-background-networking'])

        def session(user, width):
            context = browser.new_context(viewport={'width': width, 'height': 900}, locale='de-CH',
                                          timezone_id='Europe/Zurich', service_workers='block', reduced_motion='reduce')
            context.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(seed['users'][user]) + ');')
            context.add_init_script("""window.handoffs=[];
              window.open=url=>{
                if(url!=='about:blank'){handoffs.push('unexpected');return null;}
                return {closed:false,close(){this.closed=true},location:{replace:value=>handoffs.push(value)}};
              };
              document.addEventListener('click', e=>{
                if(e.target.closest('a[href^="mailto:"],a[href^="tel:"],a[href^="whatsapp:"]')){
                  e.preventDefault();handoffs.push('link');
                }
              },true);""")
            context.route('**/*', isolate)
            page = context.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.set_default_timeout(8000)
            page.goto(base)
            page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
            return page

        page = session('admin', 1440)
        assert page.evaluate("""()=>saveMechKap({[db.auftraege.find(a=>a.id===1).mechanikerName]:
            {tage:{1:8.5,2:8.5,3:8.5,4:8.5,5:8.5},produktivitaet:100}})""")
        page.wait_for_function("ahShared.rev('capacity')>0 && !ahShared.busy")
        before = page.evaluate('db.auftraege')
        panel = page.locator('dialog#fu-offerten')
        tile = page.locator('#fo-tile')

        def button(action):
            return panel.locator('[data-do="' + action + '"]:visible')

        def contacts(job_id):
            return page.evaluate("""async id=>{
                const quotes=await ahSyncRpc('ah_quote_followups',{
                  p_garage:AH_SYNC.garage,p_actor:AH_SYNC.actor,p_action:'list'});
                const profile=(await ahSyncRpc('ah_sales_read'))['a:1'];
                return [quotes.items.find(i=>i.job===id).contacts,
                  (profile?.data?.log||[]).filter(entry=>entry.job===id).length];
            }""", job_id)

        def open_job(job_id):
            if panel.is_visible():
                button('close').click()
                expect(panel).not_to_be_visible()
            page.evaluate('id=>ahQuotes.open(id)', job_id)
            expect(panel).to_be_visible()
            entry = panel.locator('.fo-entry[data-job="' + str(job_id) + '"]')
            expect(entry).to_be_visible()
            expect(entry.locator('.fo-open')).to_have_attribute('aria-expanded', 'true')
            assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            assert entry.evaluate('e=>e.scrollWidth<=e.clientWidth+1')

        def saved(action, job_id):
            def mutation(response):
                if response.url != base + '/__test/rpc':
                    return False
                body = response.request.post_data_json
                args = body['args']
                name = args.get('p_rpc', body['name'])
                return name == 'ah_quote_followups' and args.get('p_args', args).get('p_action') != 'list'

            with page.expect_response(mutation) as result:
                button(action).click()
            answer = result.value.json()
            assert not answer.get('error'), (action, answer.get('error'))
            expect(button(action)).not_to_be_visible()
            return next(r for r in answer['data']['items'] if r['job'] == job_id)

        page.evaluate('ahQuotes.sync(true)')
        expect(tile).not_to_be_visible()
        page.locator('.nav-item[data-page="auftraege"]:visible').first.click()
        more = page.locator('#ao-more')
        expect(more).to_be_visible()
        assert not more.locator('option[value="quote-followup"]').evaluate('e=>e.hidden')
        more.select_option('quote-followup')
        expect(panel).to_be_visible()
        button('all').click()
        expect(panel.locator('.fo-entry:visible')).to_have_count(2)
        button('close').click()
        expect(more).to_have_value('')
        page.locator('.nav-item[data-page="dashboard"]:visible').first.click()
        for job_id, channel in [(1, 'mail'), (2, 'paper')]:
            open_job(job_id)
            panel.locator('#fo-channel').select_option(channel)
            item = saved('sent', job_id)
            assert item['channel'] == channel and item['contacts'] == 0 and item['state'] == 'open'
        sent_month = page.evaluate('stamp=>ahQuoteCore.day(stamp).slice(0,7)', item['sentAt'])
        button('close').click()
        expect(tile).not_to_be_visible()

        # Nur die im Browser gelesene Zeit vorsetzen. Die Testdatenbank bleibt unverändert.
        page.evaluate("""async()=>{
          const now=ahSyncNow;
          ahSyncNow=()=>now()+12*86400000;
          await ahQuotes.sync(true);
        }""")
        expect(tile).to_be_visible()
        page.set_viewport_size({'width': 390, 'height': 844})
        tile.click()
        expect(panel).to_be_visible()
        expect(panel.locator('.fo-entry:visible')).to_have_count(2)
        button('later').click()
        expect(panel.locator('.fo-entry:visible')).to_have_count(0)
        button('all').click()
        panel.locator('#fo-search').fill('Golf')
        expect(panel.locator('.fo-entry:visible')).to_have_count(1)
        panel.locator('.fo-entry[data-job="1"] .fo-open').click()
        expect(button('message')).to_be_visible()
        button('now').click()
        panel.locator('.fo-entry[data-job="1"] .fo-open').click()
        button('message').click()
        field = panel.locator('#fo-text')
        checkbox = panel.locator('#fo-slot')
        expect(field).to_be_visible()
        assert 'Testperson' in field.input_value() and 'VW Golf' in field.input_value()
        assert '17539' not in field.input_value() and 'BL123450' not in field.input_value()
        expect(checkbox).not_to_be_checked()
        checkbox.check()
        assert '07.30 Uhr' in field.input_value() and 'Pascal' not in field.input_value()
        original = field.input_value()
        panel.locator('#fo-check').check()
        button('wording').click()
        assert 'noch etwas' in field.input_value() and '07.30 Uhr' in field.input_value()
        expect(panel.locator('#fo-check')).not_to_be_checked()
        button('wording').click()
        assert field.input_value() == original
        custom = original.replace(original.split('\n\n')[1], 'Eigene Frage?')
        field.fill(custom)
        button('wording').click()
        assert field.input_value() == custom
        field.fill(original)
        checkbox.uncheck()
        assert '07.30 Uhr' not in field.input_value()
        button('back').click()
        assert page.evaluate('db.auftraege') == before
        assert not page.evaluate('handoffs') and contacts(1) == [0, 0]

        # Das Testfenster speichert nur die Adresse. Weder Vorschau noch Übergabe zählen als Kontakt.
        page.evaluate("""()=>ahSyncRpc('ah_contact_manage',{p_action:'consent',p_rev:0,p_request:crypto.randomUUID(),
          p_data:{customer:1,purpose:'job_message',channel:'wa',state:'ok',dest:'41790000000',
          source:'Synthetische Zustimmung zur Auftragsnachricht',attested:true}})""")
        open_job(2)
        button('message').click()
        panel.locator('#fo-via').select_option('wa')
        expect(button('handoff')).to_be_disabled()
        assert contacts(2) == [0, 0]
        panel.locator('#fo-check').check()
        button('handoff').click()
        expect(button('confirm')).to_be_visible()
        assert page.evaluate("handoffs.length===1 && handoffs[0].startsWith('https://wa.me/41790000000?text=')")
        assert contacts(2) == [0, 0]
        button('confirm').click()
        expect(button('confirm')).not_to_be_visible()
        assert contacts(2) == [1, 1]

        # Rückruf mit Uhrzeit ist kein Anlass für eine weitere Textnachricht.
        open_job(1)
        button('outcome').click()
        button('defer').click()
        today = date.fromisoformat(page.evaluate('garageClock(new Date(ahSyncNow())).day'))
        due = (today + timedelta(days=7)).isoformat()
        panel.locator('#fo-day').fill(due)
        panel.locator('#fo-time').fill('10:15')
        panel.locator('#fo-note').fill('Testnotiz zum Rückruf')
        item = saved('save-defer', 1)
        assert (item['due'], item['time'], item['note']) == (due, '10:15', 'Testnotiz zum Rückruf')
        open_job(1)
        expect(button('message')).not_to_be_visible()
        # Auch an einem jetzt fälligen Rückruftag nur zum Anrufen auffordern.
        page.evaluate("""()=>{
          const now=ahSyncNow;
          ahSyncNow=()=>now()+11*86400000;
        }""")
        open_job(1)
        expect(button('now')).to_have_attribute('aria-pressed', 'true')
        expect(button('message')).not_to_be_visible()
        expect(panel.locator('.fo-body')).to_contain_text('10:15')
        button('outcome').click()
        assert saved('won', 1)['state'] == 'won'
        panel.locator('#fo-feedback').get_by_role('button', name='Auftrag vorbereiten').click()
        expect(page.locator('#modal-auftrag')).to_be_visible()
        expect(page.locator('#a-status')).to_have_value('offen')
        assert page.evaluate('_editAuftragId') == 1
        assert page.evaluate('db.auftraege') == before
        page.locator('#btn-close-auftrag').click()
        if page.locator('#modal-confirm.open').count():
            page.locator('#confirm-ok').click()
        expect(page.locator('#modal-auftrag')).not_to_be_visible()
        assert page.evaluate('db.auftraege') == before
        open_job(2)
        button('outcome').click()
        button('decline').click()
        panel.locator('#fo-reason').select_option('price')
        item = saved('lost', 2)
        assert item['state'] == 'lost' and item['reason'] == 'price'
        open_job(2)
        assert saved('undo', 2)['state'] == 'open'
        open_job(2)
        later = saved('week', 2)
        assert later['due'] == (today + timedelta(days=18)).isoformat()
        open_job(2)
        previous_due = page.evaluate('d=>[1,2,3,4,5].includes(wpWeekday(d))?d:rlNextWorkday(d)', later['due'])
        assert saved('week', 2)['due'] == (date.fromisoformat(previous_due) + timedelta(days=7)).isoformat()
        open_job(2)
        button('outcome').click()
        missed = saved('miss', 2)
        assert missed['state'] == 'open' and 'nicht erreicht' in missed['note']
        assert missed['due'] == (today + timedelta(days=12)).isoformat()
        assert contacts(2) == [1, 1]
        button('stats').click()
        panel.locator('#fo-month').fill(sent_month)
        expect(panel.locator('.fo-panel dl').first.locator('dd').nth(1)).to_have_text('2')
        expect(panel.locator('.fo-panel dl').first.locator('dd').nth(3)).to_contain_text('50 %')
        button('settings').click()
        for key, value in [('first', '4'), ('second', '8'), ('close', '35')]:
            panel.locator('#fo-' + key).fill(value)
        button('save-settings').click()
        expect(panel.locator('#fo-feedback')).to_contain_text('gespeichert')
        button('close').click()
        page.evaluate('ahQuotes.sync(true)')
        expect(tile).not_to_be_visible()
        page.evaluate('ahQuotes.open()')
        button('settings').click()
        for key, value in [('first', '4'), ('second', '8'), ('close', '35')]:
            expect(panel.locator('#fo-' + key)).to_have_value(value)
        button('close').click()
        assert page.evaluate('db.auftraege') == before
        assert page.evaluate('handoffs.length') == 1

        mechanic = session('pascal', 390)
        mechanic.evaluate('ahQuotes.open(1)')
        expect(mechanic.locator('dialog#fu-offerten')).not_to_be_visible()
        expect(mechanic.locator('#fo-tile')).not_to_be_visible()
        assert not errors and not external, (errors, external)
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
print('Offertennachverfolgung · Menü, Fälligkeit, Termin, simulierte Übergabe, Rückruf, Entscheide, Auftrag, Monatsübersicht, Fristen und Rollen bei 1440 und 390 px')
