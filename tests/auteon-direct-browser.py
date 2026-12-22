"""Direkter Abgleich im Testbetrieb. Lokales PostgreSQL und simulierte Edge-Antworten."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
errors = []
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && !AH_SYNC.outbox.length &&
    !AH_SYNC.pump && !AH_SYNC.conflict && !AH_SYNC.error && ahShared.ready"""
uuid = '12345678-1234-4123-8123-123456789abc'
portal = 'https://portal.test.auteon.io/search/job/' + uuid
part = dict(id='cart-A', article='001258', supplierArticle='S-11', description='Ölfilter',
            supplier='Händler Nord', qty=2, currency='CHF', purchase=13.77, rrp=85.99,
            availability='AVAILABLE', originalQuery='001258', state='ordered', orderNumber='Order-248')
pending = dict(part, id='cart-B', article='B456', supplierArticle='S-12', originalQuery='B456', state='pending', orderNumber='')
new = dict(part, id='cart-C', article='C37', supplierArticle='S-13', originalQuery='', description='Klemme',
           qty=1, state='open', orderNumber='', supplier='Süd & Partner')
mock = """config=>{
  window.api={...config,calls:[],ready:true};
  Object.defineProperty(_sb,'functions',{value:{invoke:async(name,{body})=>{
    api.calls.push({name,body});
    if(api.fail)return {data:null,error:{message:'UNSAFE_INTERNAL_MESSAGE'}};
    const material=db.auftraege[0].material;
    const queries=material.filter(p=>p.bestellStatus==='offen')
      .map(p=>({query:p.artNr,requested_quantity:p.menge}));
    const reply={mode:'test',job:body.job,ready:api.ready,queries,omitted:material.length-queries.length,
      preview:'a'.repeat(64)};
    if(api.waitStatus&&body.action==='status')await new Promise(resolve=>{api.resume=resolve;});
    if(body.action!=='status')reply.remoteId=api.uuid;
    if(body.action==='pull'){
      reply.items=structuredClone(api.items);
      if(api.wait)await new Promise(resolve=>{api.finish=resolve;});
    }
    return {data:reply,error:null};
  }}});
}"""


def isolate(route):
    req = route.request
    if req.url.startswith(base + '/'):
        return route.continue_()
    if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    if req.method != 'GET' or req.is_navigation_request() or req.resource_type in ('xhr', 'fetch'):
        errors.append('Externer Aufruf ' + req.url.split('?')[0])
    return route.abort()


def session(width, height, user='admin'):
    context = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH',
                                  timezone_id='Europe/Zurich', service_workers='block',
                                  is_mobile=width < 1000, has_touch=width < 1000, reduced_motion='reduce')
    context.route('**/*', isolate)
    context.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(users[user]) + ");")
    page = context.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.wait_for_function(ready)
    expect(page.locator('#m51-badge')).to_contain_text('Testbetrieb')
    page.evaluate(mock, dict(uuid=uuid, items=[part, pending, new]))
    return page


def show(page):
    page.evaluate('ahSheet.open(1)')
    if page.viewport_size['width'] < 600:
        page.locator('#ah-sheet [data-sheet=import-quick]').click()
    else:
        toggle = page.locator('#ah-sheet .ahs-extra > summary')
        if not toggle.evaluate('e=>e.parentElement.open'):
            toggle.click()
        page.locator('#ah-sheet [data-sheet=auteon-import]').click()
    panel = page.locator('#ah-parts')
    expect(panel).to_be_visible()
    expect(panel.locator('#ahp-file')).to_be_attached()
    expect(panel.locator('#ahad-status')).to_be_visible()
    return panel


def inspect_layout(page, panel):
    width = page.viewport_size['width']
    for theme in ('light', 'dark'):
        page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
        issues = panel.evaluate("""p=>[p,...p.querySelectorAll('.ahp-part,input,button,a,#ahad-preview')]
            .filter(e=>{
                const r=e.getBoundingClientRect();
                return r.width && r.height && (r.left < -1 || r.right>innerWidth+1 ||
                    (!e.matches('input') && e.scrollWidth>e.clientWidth+1));
            }).map(e=>[e.id,e.className,e.clientWidth,e.scrollWidth])""")
        assert not issues, (width, theme, issues)
        if artifacts := os.environ.get('TEST_ARTIFACT_DIR'):
            Path(artifacts).mkdir(exist_ok=True, parents=True)
            panel.locator('.ahad-pick').first.scroll_into_view_if_needed()
            page.screenshot(path=str(Path(artifacts) / f'auteon-direct-{width}-{theme}.png'))


def check_calls(page, actions):
    calls = page.evaluate('api.calls')
    assert [call['body']['action'] for call in calls] == actions, calls
    for call in calls:
        assert call['name'] == 'auteon'
        body = call['body']
        fields = {'action', 'garage', 'job', 'kid', 'fid', 'version'}
        if body['action'] == 'push':
            fields.add('preview')
            assert body['preview'] == 'a' * 64
        assert set(body) == fields, body
        assert body['job'] == body['kid'] == body['fid'] == 1
        assert body['garage'] == 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'


def preview(panel):
    panel.locator('#ahad-load').click()
    picks = panel.locator('.ahad-pick')
    expect(picks).to_have_count(3)
    expect(panel.locator('.ahad-pick:checked')).to_have_count(0)
    expect(picks.nth(1)).to_be_disabled()
    expect(panel.locator('#ahad-preview')).to_contain_text('Händler Nord')
    expect(panel.locator('#ahad-preview')).to_contain_text('13.77')


def select(panel):
    panel.locator('.ahad-pick').first.check()
    ok = panel.locator('#ahad-ok')
    ok.check()
    panel.locator('.ahad-price').first.fill('52,50')
    expect(ok).not_to_be_checked()
    ok.check()


def upload(panel):
    panel.locator('#ahp-file').set_input_files(dict(name='test.csv', mimeType='text/csv',
        buffer='Teilenummer;Bezeichnung;Menge;VK netto;Lieferant;Währung\n0008;Birne;1;4;Süd;CHF'.encode()))
    expect(panel.locator('#ahp-preview')).to_contain_text('Birne')


server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, text=True, env={**os.environ, 'AH_TEST_MODES': '1'})
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    users = json.load(urllib.request.urlopen(base + '/__test/seed'))['users']
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox', '--disable-background-networking'])
        phone = session(390, 844)
        phone.evaluate("""async()=>{
          const job=db.auftraege[0];
          db.fahrzeuge[0].vin='WVWZZZ1KZ6W000001';
          job.material=[{typ:'material',artNr:'001258',beschreibung:'Testfilter',menge:2,preis:45,
            rabatt:10,zwischensumme:81,bestellStatus:'offen'}];
          job.updatedAt=new Date().toISOString();
          if(!saveDb())throw Error('Testdaten');
          await ahSyncFlush();
        }""")
        phone.wait_for_function(ready)
        before = phone.evaluate('db.auftraege[0]')
        mechanic = session(390, 844, 'pascal')
        mechanic.evaluate('ahSheet.open(1);ahParts.open(1,true)')
        expect(mechanic.locator('#ah-parts')).to_be_hidden()
        check_calls(mechanic, [])

        panel = show(phone)
        expect(panel.locator('#ahad-send')).to_be_enabled()
        check_calls(phone, ['status'])
        panel.locator('#ahad-send').click()
        link = panel.locator('#ahad-link')
        expect(link).to_be_visible()
        expect(link).to_have_attribute('href', portal)
        expect(link).to_have_attribute('target', '_blank')
        assert {'noopener', 'noreferrer'} <= set(link.get_attribute('rel').split())
        check_calls(phone, ['status', 'push'])
        preview(panel)
        inspect_layout(phone, panel)
        select(panel)
        # Eine inzwischen geänderte Auswahl darf keinen Materialeintrag erzeugen.
        phone.evaluate('api.items[0].purchase=19.99')
        panel.locator('#ahad-add').click()
        check_calls(phone, ['status', 'push', 'pull', 'pull'])
        expect(panel.locator('#ahad-status')).to_contain_text('Auswahl geändert')
        expect(panel).to_be_visible()
        assert phone.evaluate('db.auftraege[0]') == before
        # Im Portal zwei Alternativen für dieselbe ursprüngliche Suche gewählt.
        phone.evaluate("""api.items[2].originalQuery='00 1258';api.items[2].qty=2""")
        panel.locator('#ahad-load').click()
        expect(panel.locator('.ahad-pick:disabled')).to_have_count(3)
        expect(panel.locator('#ahad-preview')).to_contain_text('Zuordnung prüfen')
        # Nur eine Alternative zum ursprünglichen Filter. Neuer Netto-VK ist Pflicht.
        phone.evaluate('api.items=api.items.slice(2)')
        panel.locator('#ahad-load').click()
        expect(panel.locator('#ahad-preview')).to_contain_text('Ersetzt 001258')
        expect(panel.locator('.ahad-price')).to_have_value('')
        select(panel)
        phone.evaluate('db.auftraege[0].fahrzeugId=2')
        panel.locator('#ahad-add').click()
        expect(panel.locator('#ahad-status')).to_contain_text('Auftrag geändert')
        check_calls(phone, ['status', 'push', 'pull', 'pull', 'pull', 'pull'])
        assert phone.evaluate('db.auftraege[0].material') == before['material']
        phone.context.close()

        tablet = session(820, 1180)
        panel = show(tablet)
        # Eine verspätete Antwort aus einem geschlossenen Dialog wird verworfen.
        tablet.evaluate('api.wait=true')
        panel.locator('#ahad-load').click()
        tablet.wait_for_function('typeof api.finish==="function"')
        panel.locator('#ahp-close').click()
        panel = show(tablet)
        tablet.evaluate('api.wait=false;api.finish()')
        expect(panel.locator('.ahad-pick')).to_have_count(0)
        preview(panel)
        inspect_layout(tablet, panel)
        select(panel)
        panel.locator('#ahad-add').click()
        expect(panel).to_be_hidden()
        check_calls(tablet, ['status', 'pull', 'status', 'pull', 'pull'])
        mechanic.wait_for_function(ready + " && db.auftraege[0].material[0].bestellStatus==='bestellt'")
        lines = mechanic.evaluate('db.auftraege[0].material')
        assert len(lines) == 1 and lines[0]['artNr'] == '001258'
        assert lines[0]['lieferant'] == 'Händler Nord' and lines[0]['preis'] == 52.5
        assert lines[0]['rabatt'] == 10 and lines[0]['zwischensumme'] == 94.5
        assert not any(x in json.dumps(lines) for x in ('13.77', '85.99', 'purchase', 'rrp'))
        tablet.context.close()

        desktop = session(1440, 900)
        panel = show(desktop)
        preview(panel)
        inspect_layout(desktop, panel)
        expect(panel.locator('.ahad-pick').first).to_be_disabled()
        panel.locator('.ahad-pick').last.check()
        price = panel.locator('.ahad-price').last
        expect(price).to_have_value('')
        price.fill('75.00')
        panel.locator('#ahad-ok').check()
        panel.locator('#ahad-add').click()
        expect(panel).to_be_hidden()
        mechanic.wait_for_function(ready + ' && db.auftraege[0].material.length===2')
        result = mechanic.evaluate('db.auftraege[0].material')
        assert result[0] == lines[0]
        assert result[1]['bestellStatus'] == 'offen' and result[1]['lieferant'] == 'Süd & Partner'
        assert result[1]['preis'] == 75 and result[1]['artNr'] == 'C37'
        assert not any(x in json.dumps(result) for x in ('13.77', '85.99', 'purchase', 'rrp'))
        assert mechanic.evaluate('!db.rechnungen.length')

        # Die Dateivorschau bleibt auch bei langsamem Statusaufruf unabhängig.
        desktop.evaluate('api.waitStatus=true')
        panel = show(desktop)
        desktop.wait_for_function('typeof api.resume==="function"')
        upload(panel)
        desktop.evaluate('api.waitStatus=false;api.resume()')
        expect(panel.locator('#ahad-load')).to_be_enabled()
        expect(panel.locator('#ahp-preview')).to_contain_text('Birne')
        desktop.evaluate("api.uuid='https://example.invalid/'")
        panel.locator('#ahad-load').click()
        expect(panel.locator('#ahad-status')).to_contain_text('Zuordnung prüfen')
        expect(panel.locator('#ahad-link')).to_be_hidden()
        expect(panel.locator('.ahad-pick')).to_have_count(0)
        expect(panel.locator('#ahp-preview')).to_be_empty()
        panel.locator('#ahp-close').click()

        # Bei fehlendem Zugang oder Verbindungsfehler bleibt die Dateivorschau benutzbar.
        for failure in ('api.ready=false', 'api.fail=true'):
            desktop.evaluate('api.calls=[];' + failure)
            panel = show(desktop)
            desktop.wait_for_function('api.calls.length===1')
            for element in ('#ahad-send', '#ahad-load'):
                btn = panel.locator(element)
                assert btn.is_hidden() or btn.is_disabled()
            expect(panel).not_to_contain_text('UNSAFE_INTERNAL_MESSAGE')
            upload(panel)
            check_calls(desktop, ['status'])
            panel.locator('#ahp-close').click()
        assert desktop.evaluate('db.auftraege[0].material') == result
        assert not errors, errors
        print('OK · AUTEON-Direktabgleich simuliert · 3 Breiten, Rollen, Auftragslink, Status, EK, Wechsel und CSV')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
