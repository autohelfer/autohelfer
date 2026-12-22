"""AUTEON-Einrichtung im Testbetrieb. Lokale Testgarage, simulierte Edge Function, keine externen Aufrufe."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
errors = []
credentials = dict(client_id='synthetic-setup-id', client_secret='synthetic-setup-secret')
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && !AH_SYNC.outbox.length &&
    !AH_SYNC.pump && !AH_SYNC.conflict && !AH_SYNC.error && ahShared.ready"""
mock = """()=>{
  window.api={calls:[],configured:{test:false,live:false},leak:false};
  const set=Storage.prototype.setItem;
  Storage.prototype.setItem=function(k,v){
    if((k+' '+v).includes('synthetic-setup-'))api.leak=true;
    return set.call(this,k,v);
  };
  Object.defineProperty(_sb,'functions',{value:{invoke:async(name,{body})=>{
    const {action,mode}=body;
    api.calls.push({name,body:structuredClone(body)});
    if(api.hold)await new Promise(resolve=>{api.finish=resolve;});
    if(api.error)return {data:null,error:{message:'UNSAFE_INTERNAL_MESSAGE',context:{json:async()=>({error:api.error})}}};
    if(action==='connect')api.configured[mode]=true;
    const configured=api.configured[mode];
    return {data:{mode,configured,enabled:mode==='test'&&configured,
      ...(mode==='live'&&api.ownerPortal?{ownerPortal:true}:{})},error:null};
  }}});
}"""


def isolate(route):
    req = route.request
    if 'synthetic-setup-' in req.url + (req.post_data or '') + str(req.headers):
        errors.append('Zugangsdaten im Netzwerk')
        return route.abort()
    if req.url.startswith(base + '/'):
        return route.continue_()
    if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    if req.method != 'GET' or req.is_navigation_request() or req.resource_type in ('xhr', 'fetch'):
        errors.append('Externer Aufruf')
    return route.abort()


def session(width, height, user='admin'):
    context = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH',
                                  timezone_id='Europe/Zurich', service_workers='block',
                                  is_mobile=width < 1000, has_touch=width < 1000, reduced_motion='reduce')
    context.route('**/*', isolate)
    context.add_init_script("if(location.origin===" + json.dumps(base) +
                            ")sessionStorage.setItem('test-user'," + json.dumps(users[user]) + ");")
    page = context.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda msg: errors.append('Zugangsdaten im Log') if 'synthetic-setup-' in msg.text else None)
    page.goto(base)
    page.wait_for_function(ready)
    expect(page.locator('#m51-badge')).to_contain_text('Testbetrieb')
    page.evaluate(mock)
    page.evaluate("showPage('einstellungen')")
    if user == 'admin':
        page.locator('[data-setting=auteon]').click()
        expect(page.locator('#settings-auteon')).to_be_in_viewport()
    return page


def check(page, *actions):
    # Ausschliesslich die explizite Verbindung darf die beiden Werte enthalten, nie Auftragsdaten.
    garage = page.evaluate('AH_SYNC.garage')
    assert page.evaluate('api.calls') == [
        dict(name='auteon', body=dict(action=action, garage=garage, mode=mode,
                                       **(credentials if action == 'connect' else {})))
        for action, mode in actions]
    expect(page.locator('#m51-badge')).to_contain_text('Testbetrieb')
    assert page.evaluate("""()=>!api.leak && !m51.live() &&
      !JSON.stringify([localStorage,sessionStorage,FIRMA,GARAGE,db,ahSettings.archive(),
        AH_SYNC.outbox,document.body.innerText,location.href]).includes('synthetic-setup-')""")
    expect(page.locator('body')).not_to_contain_text('UNSAFE_INTERNAL_MESSAGE')


def enter(page, mode):
    page.locator('#ahac-' + mode).click()
    dialog = page.locator('#ahac-dialog')
    expect(dialog).to_be_visible()
    expect(dialog.locator('#ahac-message')).to_contain_text('Noch kein Zugang')
    portal = 'https://portal.auteon.com' if mode == 'live' else 'https://portal.test.auteon.io'
    expect(dialog.locator('a')).to_have_attribute('href', portal + '/profile/integration')
    expect(dialog.locator('a')).to_have_attribute('referrerpolicy', 'no-referrer')
    assert dialog.evaluate('d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().right<=innerWidth+1')
    for key, value in credentials.items():
        field = dialog.locator('#ahac-' + key.removeprefix('client_'))
        expect(field).to_have_attribute('type', 'password')
        expect(field).to_have_attribute('autocomplete', 'off')
        expect(field).to_have_value('')
        field.fill(value)
    return dialog


def setup(page, mode):
    status, save = ('connection', mode), ('connect', mode)
    dialog = enter(page, mode)
    submit = dialog.locator('#ahac-save')
    dialog.locator('#ahac-secret').fill('invalid value')
    submit.click()
    expect(dialog.locator('#ahac-message')).to_contain_text('ohne Leerzeichen')
    dialog.locator('#ahac-secret').fill(credentials['client_secret'])
    check(page, status)
    page.evaluate('api.hold=true')
    submit.click()
    page.wait_for_function('!!api.finish')
    expect(submit).to_be_disabled()
    submit.evaluate('b=>b.click()')
    check(page, status, save)
    page.evaluate('api.hold=false;api.finish()')
    message = 'Verbindung eingerichtet' if mode == 'test' else 'bis zur Freigabe gesperrt'
    expect(dialog.locator('#ahac-message')).to_contain_text(message)
    for field in ['#ahac-id', '#ahac-secret']:
        expect(dialog.locator(field)).to_have_value('')
    expect(submit).to_be_hidden()
    dialog.locator('#ahac-close').click()
    expect(dialog.locator('input')).to_have_count(0)
    page.locator('#ahac-' + mode).click()
    expect(dialog.locator('#ahac-message')).to_contain_text(message)
    expect(submit).to_be_hidden()
    submit.evaluate('b=>b.click()')
    check(page, status, save, status)
    dialog.locator('#ahac-close').click()
    page.evaluate('api.calls=[]')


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
        jobs = phone.evaluate('db.auftraege')
        setup(phone, 'live')
        setup(phone, 'test')
        # Das Garagenkonto kann im Testbereich verfügbar sein, während der Echtbetrieb gesperrt bleibt.
        phone.evaluate('api.ownerPortal=true')
        phone.locator('#ahac-live').click()
        expect(phone.locator('#ahac-message')).to_contain_text('Garagenkonto verbunden')
        expect(phone.locator('#ahac-entry')).to_be_hidden()
        expect(phone.locator('#ahac-save')).to_be_hidden()
        check(phone, ('connection', 'live'))
        phone.locator('#ahac-close').click()
        assert phone.evaluate('db.auftraege') == jobs
        phone.context.close()

        tablet = session(820, 1180)
        tablet.evaluate("api.error='forbidden'")
        tablet.locator('#ahac-live').click()
        expect(tablet.locator('#ahac-message')).to_contain_text('Nur der Inhaber')
        expect(tablet.locator('#ahac-entry')).to_be_hidden()
        expect(tablet.locator('#ahac-save')).to_be_hidden()
        check(tablet, ('connection', 'live'))
        tablet.context.close()

        desktop = session(1440, 900)
        enter(desktop, 'live')
        desktop.keyboard.press('Escape')
        expect(desktop.locator('#ahac-dialog input')).to_have_count(0)
        enter(desktop, 'live')
        desktop.evaluate("api.error='configured'")
        desktop.locator('#ahac-save').click()
        expect(desktop.locator('#ahac-message')).to_contain_text('nicht ersetzt')
        expect(desktop.locator('#ahac-save')).to_be_hidden()
        expect(desktop.locator('#ahac-secret')).to_have_value('')
        check(desktop, ('connection', 'live'), ('connection', 'live'), ('connect', 'live'))
        desktop.context.close()

        mechanic = session(390, 844, 'pascal')
        expect(mechanic.locator('[data-setting=auteon],#settings-auteon')).to_have_count(0)
        assert not mechanic.evaluate('ahAuteonSetup.allowed()')
        check(mechanic)
        browser.close()
        assert not errors, errors
        print('AUTEON-Einrichtung OK – getrennte Zugänge, Inhaberprüfung, keine Überschreibung oder Datenweitergabe')
finally:
    server.terminate()
    server.wait(timeout=10)
