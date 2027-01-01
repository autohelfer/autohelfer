"""Öffentliche Anfrage mit abgefangenen Antworten. Kein Aufruf einer echten Garage."""
import json
import os
import re
import shutil
from pathlib import Path
from uuid import UUID

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('TEST_ARTIFACT_DIR', root / 'test-results'))
shots.mkdir(parents=True, exist_ok=True)
origin = 'https://formular.example.invalid'
url = origin + '/anfrage.html'
key = 'ab' * 32
endpoint = re.search(r"fetch\('(https://[a-z0-9]+\.supabase\.co)/", (root / 'termin.html').read_text())[1]
endpoint += '/rest/v1/rpc/ah_anfrage_public'
assets = {'anfrage.html': 'text/html', 'lib/anfrage.js': 'text/javascript', 'lib/anfrage.css': 'text/css'}
info = dict(name='Garage Test & Co.', contact='empfang@example.invalid', version=1,
            privacy='Wir verwenden die Daten zur Terminabklärung.',
            consent='Ich stimme der Bearbeitung meiner Angaben durch die Garage zur Klärung dieser Terminanfrage zu.')
headers = {'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST',
           'Access-Control-Allow-Headers': 'apikey,content-type'}
errors = []


class Form:
    def __init__(self, width=390, token=key, lang='de', replies=None, dark=False):
        self.reads = []
        self.writes = []
        self.replies = list(replies or [])
        self.context = browser.new_context(viewport={'width': width, 'height': 900},
                                           locale=lang + '-CH', has_touch=width < 1000,
                                           color_scheme='dark' if dark else 'light', service_workers='block')
        self.context.route('**/*', self.respond)
        self.page = self.context.new_page()
        self.page.on('pageerror', lambda error: errors.append(str(error)))
        self.page.goto(url + '#' + token)
        self.form = self.page.locator('#aq-form')
        self.status = self.page.locator('#aq-state')
        self.error = self.page.locator('#aq-error')
        self.send = self.page.locator('#aq-send')

    def respond(self, route):
        request = route.request
        path = request.url.removeprefix(origin + '/')
        if request.url.startswith(origin + '/') and path in assets:
            return route.fulfill(body=(root / path).read_bytes(), content_type=assets[path] + '; charset=utf-8')
        if request.url != endpoint:
            errors.append('Unzulässiger Aufruf ausserhalb der Testseite')
            return route.abort()
        if request.method == 'OPTIONS':
            return route.fulfill(status=204, headers=headers)
        args = request.post_data_json
        assert request.method == 'POST' and request.headers['apikey'].startswith('sb_publishable_')
        assert not {'referer', 'authorization', 'cookie'}.intersection(request.headers)
        assert args['p_key'] == key
        if 'p_data' in args:
            assert set(args) == {'p_request', 'p_data', 'p_key'}
            assert UUID(args['p_request']).version == 4
            self.writes.append(args)
            default = {'ok': True}
        else:
            assert set(args) == {'p_key'}
            self.reads.append(args)
            default = info
        reply = self.replies.pop(0) if self.replies else default
        if reply == 'timeout':
            return route.abort('timedout')
        if isinstance(reply, str):
            return route.fulfill(status=400, json={'message': 'AH_INQUIRY_' + reply}, headers=headers)
        return route.fulfill(status=200, body=json.dumps(reply), content_type='application/json', headers=headers)

    def field(self, name):
        return self.form.locator('[name="' + name + '"]')

    def fill(self, phone=True):
        self.field('vehicle').fill('VW Golf')
        self.page.locator('[data-text=wheels]').click()
        self.field('window').fill('Dienstag am Morgen')
        self.field('name').fill('Kim Muster')
        if phone:
            self.field('phone').fill('079 000 00 01')
        self.field('consent').check()

    def layout(self, label):
        expect(self.form).to_be_visible()
        assert self.page.evaluate("""()=>{
          const all=document.querySelectorAll('body, main, section, fieldset, label, input, button, select, textarea, details');
          return [...all].every(el=>{
            const r=el.getBoundingClientRect();
            return !r.width || r.left>=-1 && r.right<=innerWidth+1 &&
              (el.matches('input,textarea') || el.scrollWidth<=el.clientWidth+1);
          });
        }"""), label
        self.page.screenshot(path=str(shots / ('anfrage-' + label + '.png')), full_page=True)

    def close(self):
        assert not self.replies
        assert self.page.evaluate('localStorage.length===0 && sessionStorage.length===0')
        self.context.close()


with sync_playwright() as pw:
    webkit = os.environ.get('WEBKIT_PATH')
    browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
        executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
    for token in ['', 'ab', key.upper(), key + '/other']:
        test = Form(token=token)
        expect(test.status).to_contain_text('nicht verfügbar')
        expect(test.form).to_be_hidden()
        assert not test.reads and not test.writes
        test.close()
    for reply in ['DISABLED', None, dict(info, privacy='')]:
        test = Form(replies=[reply])
        expect(test.status).to_contain_text('nicht verfügbar')
        expect(test.form).to_be_hidden()
        assert not test.writes
        test.close()

    mobile = Form(replies=[info, 'timeout', {'ok': False}, {'ok': True}])
    mobile.layout('390')
    mobile.form.locator('summary').click()
    expect(mobile.form.locator('[data-text=retention]')).to_contain_text(
        '30 Tagen nach Buchung oder Abschluss, spätestens aber 90 Tage nach Eingang')
    mobile.send.click()
    expect(mobile.field('vehicle')).to_be_focused()
    mobile.fill(phone=False)
    mobile.send.click()
    expect(mobile.error).to_contain_text('Telefonnummer')
    mobile.field('phone').fill('+41 ABC 123')
    mobile.send.click()
    expect(mobile.error).to_contain_text('7 bis 15')
    mobile.field('phone').fill('')
    mobile.field('email').fill('falsch')
    mobile.send.click()
    expect(mobile.error).to_contain_text('E-Mail')
    mobile.field('email').fill('kunde..fehler@example.invalid')
    mobile.send.click()
    expect(mobile.error).to_contain_text('E-Mail')
    mobile.field('email').fill('kunde@example.invalid')
    mobile.field('consent').uncheck()
    mobile.send.click()
    expect(mobile.error).to_contain_text('Einwilligung')
    mobile.field('consent').check()
    mobile.field('plate').fill('XX 12345')
    mobile.field('alternative').fill('Freitag am Nachmittag')
    mobile.field('loaner').check()
    mobile.field('note').fill('Winterräder\nim Lager')
    assert not mobile.writes
    mobile.form.evaluate("f=>{f.requestSubmit();f.requestSubmit()}")
    expect(mobile.error).to_contain_text('unklar')
    assert len(mobile.writes) == 1
    expect(mobile.field('note')).to_have_value('Winterräder\nim Lager')
    expect(mobile.field('loaner')).to_be_checked()
    with mobile.page.expect_response(lambda response: response.url == endpoint and response.request.method == 'POST'):
        mobile.send.click()
    expect(mobile.error).to_contain_text('unklar')
    expect(mobile.send).to_be_enabled()
    assert len(mobile.writes) == 2
    mobile.send.click()
    expect(mobile.status).to_contain_text('Anfrage eingegangen')
    expect(mobile.status).to_contain_text('noch nicht reserviert')
    expect(mobile.form).to_be_hidden()
    assert mobile.writes[0] == mobile.writes[1] == mobile.writes[2]
    assert mobile.writes[0]['p_data'] == dict(
        name='Kim Muster', phone='', email='kunde@example.invalid', vehicle='VW Golf', plate='XX 12345',
        work='Radwechsel', window='Dienstag am Morgen', alternative='Freitag am Nachmittag',
        loaner=True, note='Winterräder\nim Lager', consent=True, version=1)
    assert 'kunde@example.invalid' not in mobile.page.locator('body').inner_text()
    assert mobile.page.url == url + '#' + key
    mobile.close()

    changed = dict(info, version=2, privacy='Neue Hinweise <img src=x onerror=alert(1)>')
    tablet = Form(820, lang='fr', dark=True, replies=[info, 'VERSION', changed, 'RATE', 'INVALID', {'ok': True}])
    tablet.layout('820-fr-dark')
    expect(tablet.page.locator('html')).to_have_attribute('lang', 'fr-CH')
    tablet.fill()
    tablet.send.click()
    expect(tablet.error).to_contain_text('changé')
    expect(tablet.field('consent')).not_to_be_checked()
    expect(tablet.field('name')).to_have_value('Kim Muster')
    expect(tablet.page.locator('#aq-privacy')).to_be_visible()
    expect(tablet.page.locator('#aq-privacy')).to_have_text(changed['privacy'])
    expect(tablet.form.locator('[data-text=retention]')).to_contain_text(
        '30 jours suivant la réservation ou la clôture du dossier et au plus tard 90 jours après réception')
    assert tablet.page.locator('img').count() == 0
    tablet.send.click()
    assert len(tablet.writes) == 1
    tablet.field('consent').check()
    tablet.send.click()
    expect(tablet.error).to_contain_text('Trop de demandes')
    tablet.page.locator('#aq-lang').select_option('it')
    expect(tablet.form.locator('[data-text=retention]')).to_contain_text(
        '30 giorni dalla prenotazione o dalla chiusura della pratica e comunque entro 90 giorni dalla ricezione')
    expect(tablet.field('work')).to_have_value('Changement de roues')
    tablet.send.click()
    expect(tablet.error).to_contain_text('Controlla i dati')
    tablet.send.click()
    expect(tablet.status).to_contain_text('Richiesta ricevuta')
    assert tablet.writes[-1]['p_data']['version'] == 2
    assert tablet.writes[-1]['p_data']['email'] == ''
    tablet.close()

    desktop = Form(1440, replies=['timeout', info, 'DISABLED'])
    desktop.page.locator('#aq-retry').click()
    desktop.layout('1440')
    desktop.fill()
    desktop.send.click()
    expect(desktop.status).to_contain_text('nicht verfügbar')
    expect(desktop.form).to_be_hidden()
    desktop.close()

    conflict = Form(replies=[info, 'timeout', 'RETRY'])
    conflict.fill()
    conflict.field('website').evaluate("input=>{input.value='bot'}")
    conflict.send.click()
    expect(conflict.error).to_contain_text('prüfe')
    assert not conflict.writes
    conflict.field('website').evaluate("input=>{input.value=''}")
    conflict.field('work').fill('Ölwechsel, 4,5 Liter')
    conflict.page.locator('[data-text=service]').click()
    expect(conflict.field('work')).to_have_value('Ölwechsel, 4,5 Liter, Service')
    conflict.send.click()
    expect(conflict.error).to_contain_text('unklar')
    conflict.field('plate').fill('XX 678')
    conflict.send.click()
    expect(conflict.status).to_contain_text('kläre mit der Garage')
    assert conflict.writes[0]['p_request'] == conflict.writes[1]['p_request']
    conflict.close()
    browser.close()

assert not errors, errors
print('Öffentliche Terminanfrage in DE, FR und IT mit simulierten Antworten, Eingabeprüfung, Wiederholung und Versionswechsel bestanden.')
