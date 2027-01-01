"""Öffentliches Formular und interner Empfang gegen dieselbe isolierte Testgarage."""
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
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
errors = []


def public(args):
    request = urllib.request.Request(base + '/__test/rpc', json.dumps(dict(
        name='ah_anfrage_public', args=args)).encode(), headers={'content-type': 'application/json'})
    return json.load(urllib.request.urlopen(request))


def route(r):
    req = r.request
    if req.url.startswith(base + '/'):
        return r.continue_()
    if req.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return r.fulfill(body=sdk, content_type='text/javascript')
    if req.url.endswith('/rest/v1/rpc/ah_anfrage_public'):
        headers = {'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Methods': 'POST',
                   'Access-Control-Allow-Headers': 'apikey,content-type'}
        if req.method == 'OPTIONS':
            return r.fulfill(status=204, headers=headers)
        result = public(req.post_data_json)
        assert not result['error']
        return r.fulfill(status=200, json=result['data'], headers=headers)
    if req.resource_type in ('xhr', 'fetch'):
        errors.append('Unerwarteter externer Datenzugriff')
    r.abort()


def page(width, role=None, first=False):
    ctx = browser.new_context(viewport={'width': width, 'height': 850}, timezone_id='Europe/Zurich',
                              locale='de-CH', has_touch=width < 1100, service_workers='block')
    ctx.route('**/*', route)
    if role:
        init = 'sessionStorage.setItem("test-user",' + json.dumps(fixture['users'][role]) + ');'
        if first:
            source = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
            init += "localStorage.setItem('autohelfer_v4',JSON.stringify(" + json.dumps(source) + '));'
            init += "localStorage.setItem('ah_mitarbeiter',JSON.stringify(" + json.dumps(source['mitarbeiter']) + '));'
        ctx.add_init_script(init)
    p = ctx.new_page()
    p.set_default_timeout(10000)
    p.on('pageerror', lambda error: errors.append(str(error)))
    if role:
        p.goto(base)
        if first:
            p.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
        p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
    return p


def btn(p, key):
    return p.locator('#ane-dialog [data-ane="' + key + '"]')


def layout(p):
    assert p.locator('#ane-dialog').evaluate("""b => b.clientWidth>=260 && b.scrollWidth<=b.clientWidth+1 &&
        [...b.querySelectorAll('select,input,button,textarea,dd')].every(x=>{
          const r=x.getBoundingClientRect();return r.width===0 || (r.x>=0 && r.right<=innerWidth+1);
        })""")


def activate(p):
    p.evaluate("showPage('einstellungen')")
    p.locator('#ane-settings').click()
    expect(p.locator('#ane-form')).to_be_visible()
    p.locator('#ane-name').fill('Garage Beispiel')
    p.locator('#ane-contact').fill('info@example.invalid')
    p.locator('#ane-privacy').fill('Anfragen zur Prüfung von Werkstattterminen.')
    btn(p, 'configure').click()
    expect(p.locator('#ane-status')).to_contain_text('Haken')
    p.locator('#ane-checked').check()
    btn(p, 'configure').click()
    entry = p.locator('#ane-link').input_value()
    assert re.fullmatch(re.escape(base) + r'/anfrage\.html#[a-f0-9]{64}', entry)
    layout(p)
    btn(p, 'dismiss').click()
    p.evaluate("showPage('dashboard')")
    return entry


def inbox(p):
    p.evaluate('ahAnfragen.sync(true)')
    p.locator('#ane-today button').click()
    expect(p.locator('#ane-dialog .ane-item')).to_have_count(2)


def choose(p):
    p.locator('#ane-dialog .ane-item').filter(has_text='Service').click()
    expect(p.locator('#ane-dialog')).to_contain_text('Ähnliche Anfragen')
    assert not p.locator('#ane-customer').input_value()
    p.locator('#ane-customer').select_option('1')
    assert not p.locator('#ane-vehicle').input_value()
    p.locator('#ane-vehicle').select_option('1')
    assert not p.locator('#ane-job').input_value()


def save(p, status):
    p.locator('#ane-state').select_option(status)
    p.locator('#ane-checked').check()
    btn(p, 'save').click()
    expect(p.locator('#ane-status')).to_contain_text('Stand gespeichert')


try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(line)['port'])
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     headless=True, args=['--no-sandbox'])
        a = page(1280, 'admin', True)
        initial = a.evaluate('JSON.stringify([db.kunden,db.fahrzeuge,db.auftraege])')
        expect(a.locator('#ane-today')).to_be_hidden()
        # Zweiter Anlass für dasselbe Auto. Der geplante Service erledigt den Radwechsel nicht.
        a.evaluate("""async()=>{
          const day=(await ahSyncRpc('ah_contact_manage',{p_action:'read',p_data:{}})).day;
          await ahSyncRpc('ah_contact_manage',{p_action:'due',p_rev:0,p_request:crypto.randomUUID(),
            p_data:{customer:1,vehicle:1,topic:'wheels',due:day,state:'date',source:'manual',attested:true}});
          await ahContact.sync(true);
        }""")
        notice=a.locator('#acr-today .ahe-case').filter(has_text='Radwechsel')
        expect(notice).to_have_count(1)
        expect(notice).to_contain_text('Berechtigung prüfen')
        link = activate(a)
        public_page = page(390)
        public_page.goto(link)
        for field, text in [('vehicle', 'VW Golf'), ('work', 'Service, Cambio ruote'), ('window', 'Ab Mitte Januar'),
                            ('name', 'Sandra Meier'), ('phone', '079 000 00 01')]:
            public_page.locator('#aq-form [name=' + field + ']').fill(text)
        public_page.locator('#aq-form [name=consent]').check()
        public_page.locator('#aq-send').click()
        expect(public_page.locator('#aq-form')).to_be_hidden()
        public_page.context.close()
        # Derselbe Inhalt mit derselben ID ist ein Eintrag. Ein ähnlicher Wunsch bleibt getrennt.
        key = link.split('#')[1]
        req = dict(p_key=key, p_request=str(uuid4()), p_data=dict(
            version=1, consent=True, name='Test Name', phone='+41 (0)79 000 00 01', vehicle='BMW 120',
            plate='BL 123450', work='Radwechsel', window='Montag', loaner=True, note='<b>nur Text</b>'))
        for _ in range(2):
            assert public(req)['data'] == {'ok': True}
        m = page(390, 'pascal')
        m.evaluate("ahAnfragen.open();showPage('einstellungen')")
        assert m.evaluate('!ahAnfragen.available() && !ahAnfragen.pendingMatches().length')
        expect(m.locator('#ane-today')).to_be_hidden()
        expect(m.locator('#ane-settings')).to_be_hidden()
        expect(m.locator('#ane-dialog')).to_be_hidden()
        m.context.close()
        b = page(390, 'admin')
        for p in [a, b]:
            inbox(p)
            layout(p)
            choose(p)
            layout(p)
            assert not p.evaluate('ahAnfragen.pendingMatches().length')
        # Nicht allein über den Kunden verknüpfen. Keine automatische Datenerstellung.
        a.locator('#ane-vehicle').select_option('')
        a.locator('#ane-checked').check()
        btn(a, 'save').click()
        expect(a.locator('#ane-status')).to_contain_text('gemeinsam')
        a.locator('#ane-vehicle').select_option('1')
        # Der Server speichert, aber die erste Antwort kommt nicht beim Empfang an.
        a.evaluate("""()=>{
          const rpc=_sb.rpc;
          window.aneRequests=[];
          _sb.rpc=async (name,data)=>{
            const reply=await rpc(name,data);
            if(name==='ah_anfragen_v1'&&data.p_action==='update'){
              window.aneRequests.push(data.p_request_id);
              if(window.aneRequests.length===1)throw Error('Unterbrechung');
            }
            return reply;
          };
        }""")
        a.locator('#ane-checked').check()
        btn(a, 'save').click()
        expect(a.locator('#ane-status')).to_contain_text('Antwort ausgeblieben')
        assert a.locator('#ane-vehicle').input_value() == '1'
        save(a, 'review')
        assert a.evaluate('aneRequests.length===2 && aneRequests[0]===aneRequests[1]')
        assert a.evaluate('ahAnfragen.pendingMatches()') == [
            dict(customer=1, vehicle=1, topic='service'), dict(customer=1, vehicle=1, topic='wheels')]
        expect(notice).to_contain_text('Anfrage prüfen')
        b.locator('#ane-checked').check()
        btn(b, 'save').click()
        expect(b.locator('#ane-status')).to_contain_text('Inzwischen geändert')
        assert b.locator('#ane-vehicle').input_value() == '1'
        b.once('dialog', lambda d: d.dismiss())
        b.keyboard.press('Escape')
        expect(b.locator('#ane-dialog')).to_be_visible()
        b.once('dialog', lambda d: d.accept())
        btn(b, 'dismiss').click()
        b.set_viewport_size({'width': 820, 'height': 1050})
        inbox(b)
        layout(b)
        b.locator('.ane-item').filter(has_text='Radwechsel').click()
        expect(b.locator('#ane-dialog')).to_contain_text('Ersatzwagen')
        expect(b.locator('#ane-dialog dd')).not_to_have_count(0)
        assert b.locator('#ane-dialog dd b').count() == 0
        b.locator('#ane-checked').check()
        b.locator('#ane-dialog summary').click()
        btn(b, 'customer').click()
        expect(b.locator('#modal-kunde')).to_be_visible()
        assert b.locator('#k-nachname').input_value() == 'Name'
        assert b.locator('#k-telefon').input_value() == '79 000 00 01'
        b.evaluate("closeModal('kunde')")
        inbox(b)
        b.locator('.ane-item').filter(has_text='Service').click()
        b.evaluate("""()=>{
          AH_SYNC.clockOffset=91*86400000;
          Object.defineProperty(navigator,'onLine',{value:false});
          return ahAnfragen.sync(true);
        }""")
        expect(b.locator('#ane-dialog')).not_to_contain_text('Sandra Meier')
        expect(b.locator('#ane-dialog')).not_to_contain_text('Test Name')
        assert not b.evaluate('ahAnfragen.pendingMatches().length')
        b.context.close()
        # Ein expliziter Schnellterminentwurf ändert weder Auftrag noch Kalender.
        a.locator('#ane-dialog summary').click()
        a.locator('#ane-day').fill(a.evaluate('isoDate(2)'))
        a.locator('#ane-checked').check()
        a.once('dialog', lambda d: d.accept())
        btn(a, 'draft').click()
        expect(a.locator('#st-work')).to_have_value('Service, Cambio ruote')
        assert a.evaluate('_st.kundeId===1 && _st.fahrzeugId===1 && !_st.ankunft')
        a.evaluate('stClose()')
        notice.click()
        expect(a.locator('#ane-dialog .ane-item')).to_have_count(2)
        a.locator('.ane-item').filter(has_text='Service').click()
        a.locator('#ane-job').select_option('1')
        save(a, 'offered')
        a.locator('#ane-checked').check()
        btn(a, 'job').click()
        expect(a.locator('#ah-sheet [data-sheet=book]')).to_be_visible()
        a.evaluate('ahSheet.close()')
        # Ein widerrufenes Angebot fällt ohne Änderung des Kalenders in die Klärung zurück.
        a.evaluate("""async()=>{
          const monday=new Date(Date.now()+86400000*(15-new Date().getUTCDay())).toISOString().slice(0,10);
          const token=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
          const link=await ahSyncRpc('ah_book_manage',{p_job:1,p_action:'create',p_data:{
            company:'Garage Beispiel',mechanic:'Pascal Runser',hours:2,revision:AH_SYNC.revision,token,
            slots:[{at:monday+' 09:00',capacity:6.8}]}});
          await ahSyncRpc('ah_book_manage',{p_job:1,p_action:'revoke',p_data:{id:link.id}});
        }""")
        inbox(a)
        a.locator('.ane-item').filter(has_text='Service').click()
        expect(a.locator('#ane-state')).to_have_value('review')
        expect(a.locator('#ane-body')).to_contain_text('widerrufen')
        expect(a.locator('#ane-plan')).to_contain_text('Pascal Runser')
        expect(a.locator('#ane-plan')).to_contain_text('08:00 Uhr')
        a.locator('#ane-checked').check()
        a.locator('#ane-state').select_option('booked')
        expect(a.locator('#ane-checked')).not_to_be_checked()
        save(a, 'booked')
        assert not a.evaluate('ahAnfragen.pendingMatches().length')
        expect(notice).not_to_contain_text('Anfrage prüfen')
        assert a.evaluate('JSON.stringify([db.kunden,db.fahrzeuge,db.auftraege])') == initial
        btn(a, 'list').click()
        btn(a, 'open').click()
        a.locator('.ane-item').filter(has_text='Radwechsel').click()
        a.once('dialog', lambda d: d.accept())
        save(a, 'closed')
        btn(a, 'list').click()
        a.locator('.ane-item').filter(has_text='Service').click()
        a.locator('#ane-dialog summary').click()
        a.locator('#ane-checked').check()
        a.once('dialog', lambda d: d.accept())
        btn(a, 'cancelled').click()
        expect(a.locator('#ane-status')).to_contain_text('Stand gespeichert')
        assert a.evaluate('JSON.stringify([db.kunden,db.fahrzeuge,db.auftraege])') == initial
        btn(a, 'settings').click()
        a.once('dialog', lambda d: d.accept())
        btn(a, 'rotate').click()
        expect(a.locator('#ane-status')).to_contain_text('bisherige Link')
        new_key = a.locator('#ane-link').input_value().split('#')[1]
        assert new_key != key and not public(dict(p_key=key))['data']
        a.once('dialog', lambda d: d.accept())
        btn(a, 'off').click()
        expect(a.locator('#ane-status')).to_contain_text('ausgeschaltet')
        assert not public(dict(p_key=new_key))['data']
        a.evaluate('ahSyncDisconnect(true)')
        expect(a.locator('#ane-dialog')).to_be_empty()
        assert not a.evaluate('ahAnfragen.pendingMatches().length')
        browser.close()
        assert not errors, errors
        print('Terminanfragen · 390 / 820 / 1280 px · Formular, Eingang, Entwürfe, Status, gleichzeitige Bearbeitung und Widerruf geprüft')
finally:
    server.terminate()
    server.wait(timeout=10)
