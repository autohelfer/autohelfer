"""Manuelle Übergabe und Terminentwürfe, ausschliesslich lokale Testdaten."""
import json
import os
import shutil
import subprocess
import urllib.request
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
    day = data['auftraege'][0]['datum']
    data['auftraege'] = []
    data['kunden'] = [dict(data['kunden'][0], id=i, vorname='Test', nachname='Person '+str(i),
                            mobile='079 000 00 0'+str(i)) for i in range(1, 8)]
    data['fahrzeuge'] = [dict(data['fahrzeuge'][0], id=i, kundeId=i, kennzeichen='TEST'+str(i),
                               naechsterService=day) for i in range(1, 8)]
    data['_c'].update(k=7, f=7)
    create = urllib.request.Request(base + '/__test/rpc', headers={
        'content-type': 'application/json', 'x-test-user': seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import', args=dict(p_data=data, p_request_id=str(uuid4())))).encode())
    imported = json.load(urllib.request.urlopen(create))
    assert not imported.get('error'), imported.get('error')

    def contact(action, values):
        body = dict(name='ah_contact_manage', args=dict(p_action=action, p_data=values, p_rev=0, p_request=str(uuid4())))
        req = urllib.request.Request(base + '/__test/rpc', headers={
            'content-type': 'application/json', 'x-test-user': seed['users']['admin']}, data=json.dumps(body).encode())
        response = json.load(urllib.request.urlopen(req))
        assert not response.get('error'), response.get('error')
        return response['data']

    contact('consent', dict(customer=1, purpose='appointment_invite', channel='wa', state='ok',
                            dest='41790000001', source='Lokale Testfreigabe', attested=True))
    contact('due', dict(customer=1, vehicle=1, topic='service', state='date', due=day, source='manual', attested=True))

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
            context.route_web_socket('**/*', lambda ws: ws.close())
            page = context.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.set_default_timeout(20000)
            page.goto(base)
            page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
            return page

        page = session('admin', 1440)
        assert page.evaluate("""()=>saveMechKap({['Pascal Runser']:
            {tage:{1:8.5,2:8.5,3:8.5,4:8.5,5:8.5},produktivitaet:100}})""")
        page.wait_for_function("ahShared.rev('capacity')>0 && !ahShared.busy")
        before = page.evaluate('db.auftraege')
        dialog = page.locator('#gap-dialog')
        tile = page.locator('#gap-tile')
        rows = dialog.locator('[data-i]')

        def action(key):
            return dialog.locator('[data-gap="'+key+'"]').first

        def layout():
            for width in [320, 390, 820, 1440]:
                page.set_viewport_size({'width': width, 'height': 820})
                for theme in ('dark', 'light'):
                    page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
                    assert dialog.evaluate("""d=>d.scrollWidth<=d.clientWidth+1 &&
                        Array.from(d.querySelectorAll('button,select,textarea')).every(e=>{
                          const r=e.getBoundingClientRect();return !r.width || r.right<=innerWidth+1 && r.left>=-1
                        })"""), (width, theme)

        page.evaluate('ahGaps.sync(true)')
        expect(tile).to_be_visible()
        expect(tile).to_contain_text('5 Vorschläge')
        tile.locator('button').click()
        expect(rows).to_have_count(5)
        expect(rows.first).to_contain_text('Person 1')
        layout()
        # Telefonfreigabe abgebrochen. Kein tatsächlicher Anruf und kein Kontakteintrag.
        action('call').click()
        page.locator('#gap-material').check()
        page.once('dialog', lambda msg: msg.dismiss())
        action('go').click()
        action('back').click()
        assert not page.evaluate('handoffs')
        # Formulardaten werden übernommen, die Buchung bleibt beim Benutzer.
        action('book').click()
        expect(action('go')).to_be_disabled()
        page.locator('#gap-material').check()
        action('go').click()
        expect(page.locator('#schnelltermin-overlay')).to_be_visible()
        assert page.evaluate("_st.fahrzeugId===1&&_st.kundeId===1&&_st.mechanikerName==='Pascal Runser'")
        assert float(page.locator('#st-duration').input_value()) == 2
        page.evaluate('stClose()')
        assert page.evaluate('db.auftraege') == before
        # Dieselbe Liste lässt sich in der Autohelfer-Kugel öffnen.
        page.locator('#aa-bubble:visible,#btn-assistent-bar:visible').first.click()
        page.locator('#ix-panel [data-ix=chief]').click()
        page.locator('#ix-panel [data-ix=g4-gaps]').click()
        expect(dialog).to_be_visible()
        action('wa').click()
        expect(page.locator('#gap-text')).to_be_visible()
        assert 'Service' in page.locator('#gap-text').input_value()
        layout()
        page.locator('#gap-reviewed').check()
        page.locator('#gap-material').check()
        page.locator('#gap-text').fill('Testnachricht zum geplanten Service')
        expect(action('go')).to_be_disabled()
        page.once('dialog', lambda msg: msg.dismiss())
        page.keyboard.press('Escape')
        expect(dialog).to_be_visible()
        page.locator('#gap-reviewed').check()
        assert not page.evaluate('handoffs')
        action('go').click()
        expect(action('confirm')).to_be_visible(timeout=12000)
        assert page.evaluate("handoffs.length===1&&handoffs[0].startsWith('https://wa.me/41790000001?')")
        action('confirm').click()
        expect(dialog).to_contain_text('WhatsApp-Kontakt bestätigt.')
        expect(dialog).not_to_contain_text('Person 1')
        # Später wirkt nach dem Schliessen und Neuladen auch im zweiten Fenster.
        expect(rows.first).to_contain_text('Person 2')
        action('later').click()
        action('week').click()
        expect(dialog).to_contain_text('Zurückgestellt bis')
        expect(dialog).not_to_contain_text('Person 2')
        second = session('admin', 390)
        second.evaluate('ahGaps.open()')
        expect(second.locator('#gap-dialog [data-i]')).to_have_count(5)
        expect(second.locator('#gap-dialog')).not_to_contain_text('Person 2')
        # Manuell bestätigter Anruf ohne Zugriff auf eine echte Telefon-App.
        second.evaluate('''()=>{
          ahGapActions.call=(c,s,n)=>!!n&&n===ahGapActions.preview(c,s).phone&&ahGapSlots.fits(s,c);
        }''')
        second.locator('#gap-dialog [data-gap=call]').first.click()
        second.locator('#gap-material').check()
        second.locator('#gap-dialog [data-gap=go]').click()
        second.locator('#gap-dialog [data-gap=reached]').click()
        expect(second.locator('#gap-feedback')).to_contain_text('Telefongespräch bestätigt.')
        assert second.evaluate("async()=> (await ahSyncRpc('ah_sales_read'))['a:3'].data.log[0].ch") == 'phone'
        page.locator('#gap-dialog [data-gap=reload]').click()
        expect(rows).to_have_count(4)
        # Konkurrenz: Der Plan ändert sich zwischen Vorschau und Übernahme.
        action('book').click()
        page.locator('#gap-material').check()
        assert second.evaluate("""async ()=>{
          const p=loadMechKap();p['Pascal Runser'].tage={1:0,2:0,3:0,4:0,5:0};return saveMechKap(p);
        }""")
        second.wait_for_function("ahShared.rev('capacity')>1&&!ahShared.busy")
        action('go').click()
        expect(page.locator('#gap-feedback')).to_be_visible()
        expect(page.locator('#schnelltermin-overlay')).not_to_be_visible()
        assert page.evaluate('db.auftraege') == before
        page.evaluate("CURRENT_PROFILE.aktiv=false")
        expect(dialog).not_to_be_visible()
        mechanic = session('pascal', 390)
        mechanic.evaluate('ahGaps.open()')
        expect(mechanic.locator('#gap-access')).to_be_hidden()
        expect(mechanic.locator('#gap-dialog')).to_have_count(0)
        assert not errors and not external, (errors, external)
        print('Werkstatt füllen · fünf Vorschläge, vier Breiten, Telefonrechte, WhatsApp-Simulation, Termin, Sperrfrist, konkurrierende Änderungen, Rollen')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
