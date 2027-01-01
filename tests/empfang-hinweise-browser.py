"""Interne Hinweise am Empfang, ausschliesslich lokale Testdaten."""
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

    def rpc(name, **args):
        request = urllib.request.Request(base + '/__test/rpc', headers={
            'content-type': 'application/json', 'x-test-user': seed['users']['admin']},
            data=json.dumps(dict(name=name, args=args)).encode())
        response = json.load(urllib.request.urlopen(request))
        assert not response.get('error'), response.get('error')
        return response['data']

    data = seed['data']
    data.update(auftraege=[], kunden=[dict(id=1, vorname='Mia', nachname='Beispiel', status='aktiv',
                email='mia@example.test', mobile='079 000 00 00')], fahrzeuge=[
                dict(id=1, kundeId=1, marke='Prüfwagen', modell='A', kennzeichen='BL 000001', status='aktiv')])
    data['_c'].update(k=1, f=1, a=0)
    rpc('ah_workshop_import', p_data=data, p_request_id=str(uuid4()))
    day = date.fromisoformat(rpc('ah_contact_manage', p_action='read', p_data={})['day'])
    for topic, offset in [('service', -1), ('mfk', 0)]:
        rpc('ah_contact_manage', p_action='due', p_rev=0, p_request=str(uuid4()),
            p_data=dict(customer=1, vehicle=1, topic=topic, state='date', source='manual',
                        due=(day+timedelta(days=offset)).isoformat(), attested=True))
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
        box = page.locator('#acr-today')
        expect(box).to_be_visible()
        expect(box.locator('.ahe-case')).to_have_count(2)
        expect(box.locator('.ahe-case').first).to_contain_text('Mia Beispiel')
        expect(box.locator('.ahe-case').first).to_contain_text('BL 000001')
        expect(box.locator('.ahe-case').first).to_contain_text('Service')
        box.locator('summary').click()
        for w in (1440, 820, 390):
            page.set_viewport_size({'width': w, 'height': 844})
            page.evaluate('ahContact.sync(true)')
            expect(box.locator('.ahe-case').last).to_be_visible()
            assert box.evaluate('n=>n.scrollWidth<=n.clientWidth+1 && n.getBoundingClientRect().right<=innerWidth')
        box.locator('.ahe-case').first.click()
        expect(page.locator('#acr-proposals article')).to_have_count(1)
        expect(page.locator('#acr-proposals [data-acr-select]')).to_be_disabled()
        page.locator('#acr-close').click()
        page.evaluate("""()=>{window.ahAnfragen={...window.ahAnfragen,pendingMatches:()=>[{customer:1,vehicle:1,topic:'service'}],
             open:()=>window.inbox=true};document.dispatchEvent(new Event('ah-anfragen-changed'));}""")
        expect(box.locator('.ahe-case').first).to_contain_text('Anfrage prüfen')
        box.locator('.ahe-case').first.click()
        assert page.evaluate('window.inbox===true')
        page.evaluate("""()=>{window.ahAnfragen.pendingMatches=()=>[];document.dispatchEvent(new Event('ah-anfragen-changed'));}""")
        box.locator('.ahe-case').last.click()
        expect(page.locator('#acr-title')).to_have_text('MFK prüfen')
        case = page.locator('#acr-proposals article')
        case.locator('[data-acr-more] summary').click()
        case.locator('[data-acr-reason-input]').fill('Persönliche Rücksprache folgt')
        case.locator('[data-acr-until]').fill((day+timedelta(days=3)).isoformat())
        case.locator('[data-acr-action=defer]').click()
        expect(box.locator('.ahe-case')).to_have_count(1)
        page.locator('#acr-close').click()
        page.reload()
        expect(box.locator('.ahe-case')).to_have_count(1)
        expect(box).to_contain_text('Service')
        assert page.evaluate('handoffs.length===0')
        page.evaluate('ahContact.reset()')
        assert page.evaluate("!document.querySelector('#acr-today').textContent")
        mechanic = session('pascal', 390)
        expect(mechanic.locator('#acr-today')).not_to_be_visible()
        assert not errors and not external, (errors, external)
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
print('Heute · Fälligkeiten, Anfrage, Zurückstellen, Rollen und Bildschirmbreiten 390, 820 und 1440 px')
