"""Direkter Abgleich im Testbetrieb. Lokales PostgreSQL, simuliertes Portal und Edge-Antworten."""
import json
import os
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
errors = []
portal_visits = []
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
    const access=api.ownerPortal?{ownerPortal:true}:{};
    if(body.action==='connection')return {data:{mode:'test',configured:false,enabled:false,...access},error:null};
    if(api.fail)return {data:null,error:{message:'UNSAFE_INTERNAL_MESSAGE'}};
    const material=db.auftraege[0].material;
    const queries=material.filter(p=>p.bestellStatus==='offen')
      .map(p=>({query:p.artNr,requested_quantity:p.menge}));
    const reply={mode:'test',job:body.job,ready:api.ready,queries,omitted:material.length-queries.length,
      preview:'a'.repeat(64),...access};
    if(body.portal==='live'){reply.portal='live';reply.preview='b'.repeat(64);}
    if(api.vehicle)reply.vehicle=structuredClone(api.vehicle);
    if(api.waitStatus&&body.action==='status')await new Promise(resolve=>{api.resume=resolve;});
    if(body.action!=='status')reply.remoteId=api.uuid;
    if(body.action!=='status'&&typeof api.referenceMatch==='boolean')reply.referenceMatch=api.referenceMatch;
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
    if req.url == portal and req.is_navigation_request():
        portal_visits.append((req.method, req.post_data, req.headers.get('referer')))
        return route.fulfill(content_type='text/html; charset=utf-8',
                             body='<title>Lokaler AUTEON-Test</title><button>Testbestellung bestätigen</button>')
    if req.method != 'GET' or req.is_navigation_request() or req.resource_type in ('xhr', 'fetch'):
        errors.append('Externer Aufruf ' + req.url.split('?')[0])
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
    page.goto(base)
    page.wait_for_function(ready)
    expect(page.locator('#m51-badge')).to_contain_text('Testbetrieb')
    page.evaluate(mock, dict(uuid=uuid, items=[part, pending, new]))
    return page


def show(page, shortcut=None):
    page.evaluate('ahSheet.open(1)')
    if shortcut:
        page.locator(f'#ah-sheet [data-sheet={shortcut}]').click()
    elif page.viewport_size['width'] < 600:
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


def check_shortcuts(page):
    page.evaluate('ahSheet.open(1)')
    expect(page.locator('#ah-sheet [data-sheet=auteon]')).to_have_count(0)
    expect(page.locator('#ah-sheet button[data-sheet=auteon-search]')).to_contain_text('AUTEON')
    for key, label in [('auteon-search', 'Teile suchen'), ('auteon-cart', 'Warenkorb übernehmen')]:
        button = page.locator(f'#ah-sheet [data-sheet={key}]')
        expect(button).to_be_visible()
        expect(button).to_contain_text(label)
        assert button.evaluate("""b=>{
          const r=b.getBoundingClientRect();
          return r.left>=0 && r.right<=innerWidth+1 && r.height>=44 &&
            b.scrollWidth<=b.clientWidth+1 && b.scrollHeight<=b.clientHeight+1;
        }"""), (key, page.viewport_size)


def check_empty_order():
    # Ein Service ohne Artikel. Nur in dieser lokalen Sitzung ändern, nie speichern.
    page = session(390, 844)
    vin = 'WVWZZZ1KZ6W000001'
    manual = 'https://portal.auteon.com/'
    visits = []

    def manual_portal(route):
        req = route.request
        visits.append((req.url, req.method, req.post_data, req.headers.get('referer')))
        route.fulfill(content_type='text/html', body='<title>Lokaler Portaltest</title>')

    page.context.route(manual, manual_portal)
    page.evaluate("""vin=>{
      db.fahrzeuge[0].vin=vin;
      db.auftraege[0].material=[];
      api.ready=false;
      api.writes=[];
      Object.defineProperty(navigator,'clipboard',{value:{
        writeText:async value=>{api.writes.push(value)}
      }});
    }""", vin)
    before = page.evaluate('db.auftraege')
    initial = len(portal_visits)
    check_shortcuts(page)
    if artifacts := os.environ.get('TEST_ARTIFACT_DIR'):
        page.locator('#ah-sheet').screenshot(path=str(Path(artifacts) / 'auteon-service-sheet.png'))
    panel = show(page, 'auteon-search')
    status = panel.locator('#ahad-status')
    expect(status).to_contain_text(re.compile('kein Testzugang', re.I))
    expect(status).to_contain_text(re.compile('kein Auftrag', re.I))
    expect(panel.locator('#ahad-box #ahad-manual')).to_be_visible()
    expect(panel.locator('#ahad-manual')).to_have_attribute('href', manual)
    expect(panel.locator('#ahad-alternative')).to_contain_text('Echtes Portal · keine Testdaten einfügen.')
    for w in [320,390,820,1440,390]:
        page.set_viewport_size({'width':w,'height':844})
        assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<=innerWidth+1')
        for key in ['#ahad-setup','#ahad-manual']:
            assert panel.locator(key).evaluate('e=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().height>=44')

    assert not visits and not page.evaluate('api.writes')
    check_calls(page, ['status'])
    with page.context.expect_page(timeout=5000) as opened:
        panel.locator('#ahad-manual').click()
    popup = opened.value
    popup.wait_for_url(manual, timeout=5000)
    assert popup.evaluate("window.opener===null && !document.referrer")
    popup.close()
    assert visits == [(manual, 'GET', None, None)] and len(portal_visits) == initial
    assert page.evaluate('api.writes') == [vin]
    check_calls(page, ['status'])
    if artifacts := os.environ.get('TEST_ARTIFACT_DIR'):
        panel.screenshot(path=str(Path(artifacts) / 'auteon-service-offline.png'))
    expect(panel.locator('#ahad-setup')).to_be_visible()
    panel.locator('#ahad-setup').click()
    account = page.locator('#ahac-dialog')
    expect(account).to_be_visible()
    expect(account.locator('#ahac-message')).to_contain_text('Noch kein Zugang')
    expect(account.locator('a')).to_have_attribute('href', 'https://portal.test.auteon.io/profile/integration')
    account.locator('#ahac-close').click()
    expect(status).to_contain_text(re.compile('kein Testzugang', re.I))
    assert page.evaluate('api.calls.map(c=>c.body.action)')==['status','connection','status']
    # Eine während des Einrichtens geänderte VIN darf niemanden zum falschen Fahrzeug führen.
    page.evaluate("db.fahrzeuge[0].vin='WVWZZZ1KZ6W000002'")
    panel.locator('#ahad-manual').click()
    expect(status).to_contain_text('Auftrag geändert')
    assert page.evaluate('api.writes')==[vin] and len(visits)==1
    page.evaluate('v=>db.fahrzeuge[0].vin=v', vin)
    panel.locator('#ahp-close').click()

    # Mit Verbindung wird erst nach Bestätigung ein leerer Auftrag im Testportal geöffnet.
    page.evaluate('api.ready=true;api.calls=[];api.writes=[]')
    panel = show(page, 'auteon-search')
    send = panel.locator('#ahad-send')
    expect(send).to_be_enabled()
    expect(send).to_contain_text('Auftrag')
    check_calls(page, ['status'])
    assert not page.evaluate('api.writes') and len(portal_visits) == initial
    with page.context.expect_page(timeout=5000) as opened:
        send.click()
    popup = opened.value
    popup.wait_for_url(portal, timeout=5000)
    assert popup.evaluate("window.opener===null && !document.referrer")
    popup.close()
    assert portal_visits[initial:] == [('GET', None, None)] and len(visits) == 1
    check_calls(page, ['status', 'push'])
    assert page.evaluate('api.writes') == [vin]
    assert page.evaluate('db.auftraege') == before
    panel.locator('#ahp-close').click()
    check_vehicle_handoff(page, vin)
    assert page.evaluate('db.auftraege') == before and len(visits) == 1
    page.context.close()


def check_vehicle_handoff(page, vin):
    # Neue Schnittstelle. Die Vorschau kommt vom Server, der Browser schickt nur die Freigabe.
    reference = page.evaluate('auftragNr(db.auftraege[0])')
    vehicle = dict(vin=vin, problem=False, reference=reference)
    different = vin[:-1] + '3'
    initial = len(portal_visits)
    page.evaluate('api.writes=[]')
    for rejected in [dict(vehicle, vin='', problem=True), dict(vehicle, vin=different)]:
        page.evaluate('v=>{api.vehicle=v;api.calls=[]}', rejected)
        panel = show(page, 'auteon-search')
        expect(panel.locator('#ahad-status')).to_contain_text('Zuordnung prüfen')
        assert panel.locator('#ahad-send').is_hidden() or panel.locator('#ahad-send').is_disabled()
        expect(panel.locator('#ahad-link')).to_be_hidden()
        check_calls(page, ['status'])
        panel.locator('#ahp-close').click()

    page.evaluate('v=>{api.vehicle=v;api.calls=[]}', vehicle)
    panel = show(page, 'auteon-search')
    send = panel.locator('#ahad-send')
    expect(send).to_be_enabled()
    expect(panel.locator('#ahad-info')).to_contain_text(reference)
    expect(panel.locator('#ahad-info')).to_contain_text(vin)
    # Lokale Änderung nach der Vorschau darf keine Übergabe auslösen.
    page.evaluate('v=>db.fahrzeuge[0].vin=v', different)
    send.click()
    expect(panel.locator('#ahad-status')).to_contain_text(re.compile('Auftrag geändert|Zuordnung prüfen'))
    check_calls(page, ['status'])
    panel.locator('#ahp-close').click()

    page.evaluate('v=>{db.fahrzeuge[0].vin=v;api.calls=[]}', vin)
    panel = show(page, 'auteon-search')
    expect(panel.locator('#ahad-info')).to_contain_text(vin)
    expect(panel.locator('#ahad-info')).to_contain_text(reference)
    check_calls(page, ['status'])
    assert len(portal_visits) == initial and not page.evaluate('api.writes')
    with page.context.expect_page(timeout=5000) as opened:
        panel.locator('#ahad-send').click()
    popup = opened.value
    popup.wait_for_url(portal, timeout=5000)
    assert popup.evaluate("window.opener===null && !document.referrer")
    popup.close()
    assert portal_visits[initial:] == [('GET', None, None)]
    panel.locator('#ahp-close').click()
    panel = show(page, 'auteon-cart')
    expect(panel.locator('.ahad-pick')).to_have_count(3)
    check_calls(page, ['status', 'push', 'status', 'pull'], with_vehicle=True)
    assert vin not in json.dumps(page.evaluate('api.calls'))
    assert not page.evaluate('api.writes')


def search_and_return(page):
    # Softwaresimulation. Erst die Bestätigung im lokalen Portal ändert den Warenkorb.
    before = page.evaluate('db.auftraege')
    page.evaluate("api.calls=[];api.items[0].state='open';api.items[0].orderNumber=''")
    search = show(page, 'auteon-search')
    expect(search.locator('#ahad-send')).to_be_enabled()
    expect(search.locator('#ahad-info')).to_contain_text('001258')
    check_calls(page, ['status'])
    assert not portal_visits
    with page.context.expect_page(timeout=5000) as opened:
        search.locator('#ahad-send').click()
    popup = opened.value
    popup.wait_for_url(portal, timeout=5000)
    assert portal_visits == [('GET', None, None)], portal_visits
    assert popup.evaluate("window.opener===null && !document.referrer && !sessionStorage.getItem('test-user')")
    check_calls(page, ['status', 'push'])
    popup.get_by_role('button', name='Testbestellung bestätigen').click(timeout=5000)
    popup.close()
    page.evaluate("item=>api.items[0]=item", part)
    assert page.evaluate('db.auftraege') == before
    search.locator('#ahp-close').click()
    # Der Rückweg muss ohne erneute Auftragssuche direkt in die Vorschau führen.
    page.locator('#ah-sheet [data-sheet=auteon-cart]').click()
    panel = page.locator('#ah-parts')
    picks = panel.locator('.ahad-pick')
    expect(picks).to_have_count(3)
    expect(panel.locator('#ahad-preview')).to_contain_text('Order-248')
    check_calls(page, ['status', 'push', 'status', 'pull'])
    expect(panel.locator('.ahad-pick:checked')).to_have_count(0)
    panel.locator('#ahad-all').click()
    expect(picks.first).to_be_checked()
    expect(picks.nth(1)).to_be_disabled()
    expect(picks.nth(1)).not_to_be_checked()
    expect(picks.last).to_be_checked()
    # Der zweite übernehmbare Artikel hat nur EK und UVP, keinen Netto-VK.
    expect(panel.locator('.ahad-price').last).to_have_value('')
    panel.locator('#ahad-ok').check()
    panel.locator('#ahad-add').click()
    expect(panel).to_be_visible()
    assert page.evaluate('db.auftraege') == before
    picks.last.uncheck()
    expect(panel.locator('#ahad-ok')).not_to_be_checked()
    check_calls(page, ['status', 'push', 'status', 'pull'])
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


def check_calls(page, actions, with_vehicle=False, reference_style=None, live_calls=()):
    calls = page.evaluate('api.calls')
    assert [call['body']['action'] for call in calls] == actions, calls
    for index, call in enumerate(calls):
        assert call['name'] == 'auteon'
        body = call['body']
        fields = {'action', 'garage', 'job', 'kid', 'fid', 'version'}
        live = index in live_calls
        if live:
            fields.add('portal')
            assert body['portal'] == 'live'
        if body['action'] == 'pull':
            fields.add('originalCurrency')
            assert body['originalCurrency'] is True
        if body['action'] == 'push' or (live and body['action'] == 'pull'):
            fields.add('preview')
            assert body['preview'] == ('b' if live else 'a') * 64
        if body['action'] == 'push':
            if with_vehicle:
                fields.add('vehicle')
                assert body['vehicle'] is True
            if reference_style is not None:
                fields.add('referenceStyle')
                assert body['referenceStyle'] == reference_style
        assert set(body) == fields, body
        assert body['job'] == body['kid'] == body['fid'] == 1
        assert body['garage'] == 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'


def check_reference_labels():
    page = session(390, 844)
    vin = 'WVWZZZ1KZ6W000001'
    reference = page.evaluate("""vin=>{
      const a=db.auftraege[0];
      Object.assign(db.kunden.find(k=>k.id===a.kundeId),{kundenArt:'privat',firma:'',nachname:'Meier'});
      Object.assign(db.fahrzeuge.find(f=>f.id===a.fahrzeugId),{vin,marke:'VW',modell:'Golf'});
      Object.defineProperty(navigator,'clipboard',{value:{
        writeText:async value=>{api.writes.push(value)}
      }});
      return auftragNr(a);
    }""", vin)
    labels = dict(customer=reference + ' · Meier · VW Golf', vehicle=reference + ' · VW Golf')
    vehicle = dict(reference=reference, vin=vin, problem=False, labels=labels)
    before = page.evaluate('db.auftraege')

    def open_preview(data=vehicle, cart=False, match=False):
        page.evaluate("""([vehicle,match])=>{
          api.calls=[];api.writes=[];api.vehicle=vehicle;api.referenceMatch=match;
        }""", [data, match])
        panel = show(page, 'auteon-cart' if cart else None)
        expect(panel.locator('#ahad-reference')).to_have_text(data['labels']['customer'])
        return panel

    def check_difference(panel, expected):
        expect(panel.locator('#ahad-link')).to_have_attribute('href', portal)
        expect(panel.locator('#ahad-different')).to_be_visible()
        copy = panel.locator('#ahad-copy-ref')
        expect(copy).to_be_visible()
        assert not page.evaluate('api.writes')
        copy.click()
        assert page.evaluate('api.writes') == [expected]
        calls = json.dumps(page.evaluate('api.calls'))
        assert all(value not in calls for value in ('Meier', 'VW Golf', vin, reference))

    # Der Browser sendet nur die Auswahl. Der vollständige Vorschlag bleibt in der Vorschau.
    for style in ('customer', 'vehicle'):
        panel = open_preview()
        include = panel.locator('#ahad-include')
        expect(include).to_be_visible()
        expect(include).to_be_checked()
        expect(panel.locator('#ahad-different')).to_be_hidden()
        if style == 'vehicle':
            include.uncheck()
        expect(panel.locator('#ahad-reference')).to_have_text(labels[style])
        panel.locator('#ahad-send').click()
        check_difference(panel, labels[style])
        check_calls(page, ['status', 'push'], with_vehicle=True, reference_style=style)
        if style == 'customer':
            for width in (320, 390, 820, 1440, 390):
                page.set_viewport_size(dict(width=width, height=844))
                assert panel.evaluate("""p=>[p,...p.querySelectorAll(
                  '#ahad-reference,#ahad-include,#ahad-different,#ahad-copy-ref')].every(e=>{
                    const r=e.getBoundingClientRect();
                    return r.left>=-1 && r.right<=innerWidth+1 && e.scrollWidth<=e.clientWidth+1;
                  })"""), width
        panel.locator('#ahp-close').click()

    panel = open_preview(cart=True)
    expect(panel.locator('.ahad-pick')).to_have_count(3)
    check_difference(panel, labels['customer'])
    check_calls(page, ['status', 'pull'])
    panel.locator('#ahp-close').click()

    # Ohne Namen gibt es nur eine sinnvolle Bezeichnung und bei Übereinstimmung keinen Kopierhinweis.
    page.evaluate("db.kunden.find(k=>k.id===db.auftraege[0].kundeId).nachname=''")
    anonymous = dict(vehicle, labels=dict(labels, customer=labels['vehicle']))
    panel = open_preview(anonymous, cart=True, match=True)
    expect(panel.locator('.ahad-pick')).to_have_count(3)
    expect(panel.locator('#ahad-include')).to_be_hidden()
    expect(panel.locator('#ahad-different')).to_be_hidden()
    check_calls(page, ['status', 'pull'])
    assert not page.evaluate('api.writes') and page.evaluate('db.auftraege') == before
    page.context.close()


def check_owner_portal():
    # Beide Portale sind simuliert. Der CRM-Datenbestand bleibt im Testbetrieb.
    page = session(390, 844)
    initial = len(portal_visits)
    live_link = 'https://portal.auteon.com/search/job/' + uuid
    page.evaluate("""item=>{
      const a=db.auftraege[0],reference=auftragNr(a);
      api.vehicle={vin:ahPartLinks.vin(a),reference,problem:false,labels:{
        customer:reference+' · Meier · VW Golf',vehicle:reference+' · VW Golf'
      }};
      api.referenceMatch=true;
      api.items=[item];
    }""", dict(new, article='D-4705', description='Testdichtung'))
    before = page.evaluate('db.auftraege')
    panel = show(page)
    expect(panel.locator('#ahad-send')).to_be_enabled()
    expect(panel.locator('#ahad-portal')).to_be_hidden()
    expect(panel.locator('#ahad-warning')).to_be_hidden()
    check_calls(page, ['status'])
    panel.locator('#ahp-close').click()

    # Erst die Antwort des Servers darf die gesonderte Vorschau des Garagenkontos auslösen.
    page.evaluate('api.calls=[];api.ownerPortal=true')
    panel = show(page)
    choice, warning = panel.locator('#ahad-portal'), panel.locator('#ahad-warning')
    send, link = panel.locator('#ahad-send'), panel.locator('#ahad-link')
    expect(choice).to_be_visible()
    expect(choice).to_have_value('live')
    expect(warning).to_be_visible()
    expect(warning).to_contain_text(re.compile(r'echte\s+Bestellungen', re.I))
    expect(send).to_be_enabled()
    expect(send).to_contain_text('AUTEON')
    expect(panel.locator('#ahad-include')).to_be_checked()
    check_calls(page, ['status', 'status'], live_calls=(1,))
    send.click()
    expect(link).to_have_attribute('href', live_link)
    expect(link).to_be_visible()
    panel.locator('#ahad-load').click()
    expect(panel.locator('.ahad-pick')).to_have_count(1)
    expect(link).to_have_attribute('href', live_link)
    check_calls(page, ['status', 'status', 'push', 'pull'], with_vehicle=True,
                reference_style='customer', live_calls=(1, 2, 3))
    panel.locator('.ahad-pick').check()
    panel.locator('.ahad-price').fill('22.90')
    panel.locator('#ahad-ok').check()

    # Die Demo darf weder Link noch Auswahl, Preis oder Freigabe des Garagenkontos übernehmen.
    page.evaluate('api.calls=[]')
    choice.select_option('test')
    expect(choice).to_have_value('test')
    expect(warning).to_be_hidden()
    expect(send).to_be_enabled()
    expect(link).to_be_hidden()
    expect(panel.locator('#ahad-link[href^="https://portal.auteon.com/"]')).to_have_count(0)
    expect(panel.locator('.ahad-pick,.ahad-price,#ahad-ok:checked')).to_have_count(0)
    check_calls(page, ['status'])
    send.click()
    expect(link).to_have_attribute('href', portal)
    panel.locator('#ahad-load').click()
    expect(panel.locator('.ahad-pick')).not_to_be_checked()
    expect(panel.locator('.ahad-price')).to_have_value('')
    expect(panel.locator('#ahad-ok')).not_to_be_checked()
    expect(link).to_have_attribute('href', portal)
    check_calls(page, ['status', 'push', 'pull'], with_vehicle=True, reference_style='customer')
    expect(page.locator('#m51-badge')).to_contain_text('Testbetrieb')
    assert page.evaluate('db.auftraege') == before
    assert len(portal_visits) == initial and len(page.context.pages) == 1
    page.context.close()


def check_original_currency():
    # Lokale Testwerkstatt mit zwei voneinander unabhängigen Angeboten.
    oil = dict(new, id='cart-D', article='HU 719/7 x', supplierArticle='MF-7197',
               description='MANN-FILTER Ölfilter', supplier='Testhandel Mitte',
               currency='EUR', purchase=11.38, rrp=24.90, qty=2)
    seal = dict(new, id='cart-E', article='DR-14', supplierArticle='S-14', description='Dichtring')
    page = session(390, 844)
    before = page.evaluate('db.auftraege[0]')
    page.evaluate('items=>api.items=items', [oil, seal])
    panel = show(page, 'auteon-cart')
    cards = panel.locator('#ahad-preview .ahp-part')
    expect(cards).to_have_count(2)
    eur, chf = cards.first, cards.last
    expect(eur).to_contain_text(oil['supplier'])
    expect(eur).to_contain_text('EK EUR 11.38')
    expect(eur).to_contain_text('UVP EUR 24.90')
    expect(eur).not_to_contain_text(re.compile(r'CHF\s*(11\.38|24\.90)'))
    expect(eur).to_contain_text(re.compile(r'Netto-VK.*CHF'))
    expect(chf).to_contain_text('EK CHF 13.77')
    expect(chf).to_contain_text('UVP CHF 85.99')
    expect(chf).not_to_contain_text('EUR')
    price = eur.locator('.ahad-price')
    ok, add = panel.locator('#ahad-ok'), panel.locator('#ahad-add')
    expect(price).to_have_value('')
    expect(chf.locator('.ahad-price')).to_have_value('')
    eur.locator('.ahad-pick').check()
    for invalid in ('', '0', '11.38 EUR'):
        price.fill(invalid)
        ok.check()
        if add.is_enabled():
            add.click()
        expect(panel).to_be_visible()
        check_calls(page, ['status', 'pull'])
        assert page.evaluate('db.auftraege[0]') == before
    price.fill('26,50')
    expect(ok).not_to_be_checked()
    if add.is_enabled():
        add.click()
    check_calls(page, ['status', 'pull'])

    # Auch bei identischen Beträgen müssen Währung und Lieferant beim zweiten Abruf noch stimmen.
    for change in [dict(currency='CHF'), dict(supplier='Anderer Testhandel')]:
        ok.check()
        page.evaluate('change=>Object.assign(api.items[0],change)', change)
        add.click()
        expect(panel.locator('#ahad-status')).to_contain_text('Auswahl geändert')
        expect(ok).not_to_be_checked()
        assert page.evaluate('db.auftraege[0]') == before
        page.evaluate('item=>api.items[0]=item', oil)
        panel.locator('#ahad-load').click()
        expect(price).to_have_value('')
        eur.locator('.ahad-pick').check()
        price.fill('26,50')

    chf.locator('.ahad-pick').check()
    chf.locator('.ahad-price').fill('18.30')
    panel.locator('#mc-cart').click()
    expect(page.locator('#mc-dialog article')).to_have_count(1)
    expect(page.locator('#mc-unit-0')).to_have_value('13.77')
    expect(page.locator('#mc-result-0')).to_contain_text('CHF 4.53')
    expect(page.locator('#mc-dialog')).not_to_contain_text('11.38')
    page.locator('#mc-close').click()
    expect(page.locator('#mc-dialog')).to_have_count(0)
    expect(chf.locator('.ahad-price')).to_have_value('18.30')
    assert page.evaluate('db.auftraege[0]') == before
    expect(panel.locator('#ahad-note')).to_contain_text('CHF 71.30')
    ok.check()
    add.click()
    expect(panel).to_be_hidden()
    check_calls(page, ['status'] + ['pull'] * 6)
    page.context.close()

    # In einem frischen Kontext den effektiv gespeicherten Auftrag prüfen.
    page = session(390, 844)
    lines = page.evaluate('db.auftraege[0].material')
    assert lines[:-2] == before['material']
    for row, item, vk in [(lines[-2], oil, 26.50), (lines[-1], seal, 18.30)]:
        assert row['artNr'] == item['article'] and row['lieferant'] == item['supplier']
        assert row['menge'] == item['qty'] and row['bestellStatus'] == 'offen'
        assert row['preis'] == vk and row['zwischensumme'] == vk * item['qty']
    assert not any(x in json.dumps(lines[-2:]) for x in
                   ('11.38', '24.9', '13.77', '85.99', 'purchase', 'rrp', 'currency', 'EUR'))
    # Ein bereits anderweitig bestellter Filter darf weder ersetzt noch doppelt angelegt werden.
    page.evaluate("""item=>{
      const a=db.auftraege[0];
      bmSet(a,'material',a.material.length-2,'bestellt','Anderer Testhandel');
      api.items=[item];
    }""", oil)
    existing = page.evaluate('db.auftraege[0]')
    panel = show(page, 'auteon-cart')
    expect(panel.locator('.ahad-pick')).to_be_disabled()
    expect(panel.locator('#ahad-preview')).to_contain_text('Zuordnung prüfen')
    check_calls(page, ['status', 'pull'])
    assert page.evaluate('db.auftraege[0]') == existing
    page.context.close()


def check_manual_filter_price():
    # Der Lieferant des manuell erfassten Filters steht nur in der Teilelogistik.
    raw = dict(typ='material', artNr='2193141', beschreibung='Ölfilter', menge=1,
               lieferant='', bestellStatus='offen', preis=0, rabatt=0, zwischensumme=0)
    oil = dict(new, id='cart-F', article='2193141', originalQuery='2193141', supplierArticle='DE-2193141',
               description='Testmarke Ölfilter', supplier='auteon demo 01', currency='EUR', purchase=11.38, rrp=24.90)
    page = session(390, 844)
    page.evaluate("""async line=>{
      const a=db.auftraege[0];
      a.material=[line];
      a.teileLogistik={};
      bmSet(a,'material',0,'offen','auteon demo 01');
      a.updatedAt=new Date().toISOString();
      if(!saveDb())throw Error('Testfilter');
      await ahSyncFlush();
    }""", raw)
    page.wait_for_function(ready)
    logistics = page.evaluate('db.auftraege[0].teileLogistik')
    assert logistics['material:0']['lieferant'] == oil['supplier']

    def show_filter():
        page.evaluate('item=>api.items=[item]', oil)
        panel = show(page, 'auteon-cart')
        expect(panel.locator('.ahad-pick')).to_have_count(1)
        expect(panel.locator('.ahad-pick')).to_be_enabled()
        expect(panel.locator('#ahad-preview')).to_contain_text('Nur Netto-VK aktualisieren')
        expect(panel.locator('#ahad-preview')).to_contain_text('EK EUR 11.38')
        expect(panel.locator('.ahad-price')).to_have_value('')
        return panel

    panel = show_filter()
    panel.locator('.ahad-pick').check()
    panel.locator('.ahad-price').fill('25')
    panel.locator('#ahad-ok').check()
    panel.locator('#ahad-add').click()
    expect(panel).to_be_hidden()
    check_calls(page, ['status', 'pull', 'pull'])
    page.context.close()

    page = session(390, 844)
    saved = page.evaluate('db.auftraege[0]')
    assert saved['material'] == [dict(raw, preis=25, zwischensumme=25)]
    assert saved['teileLogistik'] == logistics
    panel = show_filter()
    expect(panel.locator('#ahad-preview')).to_contain_text('bisher CHF 25.00')
    panel.locator('#ahp-close').click()
    # Abweichender Lieferant und ungültiger Bezug müssen jeweils für sich sperren.
    for item, ref in [(dict(oil, supplier='auteon demo 02'), logistics['material:0']['ref']),
                      (oil, 'fremder Bezug')]:
        page.evaluate("""([item,ref])=>{
          api.items=[item];
          db.auftraege[0].teileLogistik['material:0'].ref=ref;
        }""", [item, ref])
        panel = show(page, 'auteon-cart')
        expect(panel.locator('.ahad-pick')).to_be_disabled()
        expect(panel.locator('#ahad-preview')).to_contain_text('Zuordnung prüfen')
        expect(panel.locator('.ahad-price')).to_have_count(0)
        panel.locator('#ahp-close').click()
    check_calls(page, ['status', 'pull'] * 3)
    assert page.evaluate('db.auftraege[0].material') == saved['material']
    page.context.close()


def check_demo_replacement():
    # Lokale Testgarage mit offenem Demofilter und einer unabhängigen Bestellung der Werkstatt.
    raw = dict(typ='material', artNr='2193141', beschreibung='Ölfilter', menge=1,
               lieferant='', bestellStatus='offen', preis=25, rabatt=0, zwischensumme=25)
    oil = dict(new, id='cart-G', article='F 026 407 233', originalQuery='2193141', supplierArticle='L-233',
               description='BOSCH Ölfilter', supplier='Lorch', qty=1, currency='CHF', state='open', orderNumber='')
    page = session(390, 844)
    page.evaluate("""async line=>{
      const a=db.auftraege[0];
      a.material=[line];
      a.mechMaterial=[{typ:'material',artNr:'DR-17',beschreibung:'Dichtring',menge:1}];
      a.teileLogistik={};
      bmSet(a,'material',0,'offen','auteon demo 01');
      bmSet(a,'mechMaterial',0,'bestellt','Testhandel');
      a.updatedAt=new Date().toISOString();
      if(!saveDb())throw Error('Demofilter');
      await ahSyncFlush();
    }""", raw)
    page.wait_for_function(ready)
    original = page.evaluate('db.auftraege[0]')
    keep = {'mechMaterial:0': original['teileLogistik']['mechMaterial:0']}

    def fetch_filter(page):
        page.evaluate("""item=>{
          const a=db.auftraege[0],reference=auftragNr(a);
          api.ownerPortal=true;
          api.vehicle={vin:ahPartLinks.vin(a),reference,problem:false,labels:{
            customer:reference+' · Meier · VW Golf',vehicle:reference+' · VW Golf'
          }};
          api.referenceMatch=true;
          api.items=[item];
        }""", oil)
        panel = show(page, 'auteon-cart')
        expect(panel.locator('#ahad-portal')).to_have_value('live')
        expect(panel.locator('.ahad-pick')).to_have_count(1)
        expect(panel.locator('#ahad-preview')).to_contain_text(oil['article'])
        check_calls(page, ['status', 'status', 'pull'], live_calls=(1, 2))
        return panel

    def select_replacement(page):
        panel = fetch_filter(page)
        expect(panel.locator('#ahad-all')).to_be_disabled()
        expect(panel.locator('#ahad-preview')).to_contain_text('Offene Demo-Position ersetzen')
        pick, price = panel.locator('.ahad-pick'), panel.locator('.ahad-price')
        expect(pick).to_be_enabled()
        expect(pick).not_to_be_checked()
        expect(price).to_have_value('')
        pick.check()
        panel.locator('#ahad-ok').check()
        add = panel.locator('#ahad-add')
        if add.is_enabled():
            add.click()
        check_calls(page, ['status', 'status', 'pull'], live_calls=(1, 2))
        price.fill('29.50')
        expect(panel.locator('#ahad-ok')).not_to_be_checked()
        panel.locator('#ahad-ok').check()
        return panel

    # Sammelauswahl umfasst nur gewöhnliche Positionen. Der Demo-Ersatz bleibt abgewählt.
    panel = fetch_filter(page)
    page.evaluate("item=>api.items.push(item)", new)
    panel.locator('#ahad-load').click()
    expect(panel.locator('.ahad-pick')).to_have_count(2)
    panel.locator('#ahad-all').click()
    expect(panel.locator('.ahad-pick').first).not_to_be_checked()
    expect(panel.locator('.ahad-pick').last).to_be_checked()
    for w, h in [(320, 667), (390, 844), (820, 1180), (1440, 900)]:
        page.set_viewport_size(dict(width=w, height=h))
        inspect_layout(page, panel)
    panel.locator('#ahp-close').click()
    page.context.close()
    page = session(390, 844)

    # Während der erneuten Prüfung wird die Bestellung lokal markiert. Der alte Bezug muss erhalten bleiben.
    panel = select_replacement(page)
    page.evaluate('api.wait=true')
    panel.locator('#ahad-add').click()
    page.wait_for_function('typeof api.finish==="function"')
    page.evaluate("bmSet(db.auftraege[0],'material',0,'bestellt');api.finish()")
    expect(panel.locator('#ahad-status')).to_contain_text('Auftrag geändert')
    interrupted = page.evaluate('db.auftraege[0]')
    assert interrupted['material'] == [raw]
    assert interrupted['teileLogistik']['material:0']['bestellStatus'] == 'bestellt'
    page.context.close()

    # Neu laden verwirft die rein lokale Statusänderung. Die bestätigte Auswahl ersetzt nur den Demoartikel.
    page = session(390, 844)
    panel = select_replacement(page)
    panel.locator('#ahad-add').click()
    expect(panel).to_be_hidden()
    check_calls(page, ['status', 'status', 'pull', 'pull'], live_calls=(1, 2, 3))
    page.context.close()

    page = session(390, 844)
    saved = page.evaluate('db.auftraege[0]')
    assert saved['material'] == [dict(raw, artNr=oil['article'], beschreibung=oil['description'],
                                     lieferant='Lorch', preis=29.50, zwischensumme=29.50, auteonSuchNr='2193141')]
    assert saved['teileLogistik'] == keep and saved['mechMaterial'] == original['mechMaterial']
    panel = fetch_filter(page)
    expect(panel.locator('#ahad-preview')).not_to_contain_text('Neue Position')
    expect(panel.locator('#ahad-preview')).not_to_contain_text('Offene Demo-Position ersetzen')
    # Auch die ursprüngliche Suchnummer darf später keine zweite Position erzeugen.
    page.evaluate("api.items[0].article='2193141'")
    panel.locator('#ahad-load').click()
    expect(panel.locator('.ahad-pick')).to_be_disabled()
    expect(panel.locator('#ahad-add')).to_be_disabled()
    expect(panel.locator('#ahad-ok')).to_be_disabled()
    expect(panel.locator('#ahad-preview')).to_contain_text('Zuordnung prüfen')
    check_calls(page, ['status', 'status', 'pull', 'pull'], live_calls=(1, 2, 3))
    assert page.evaluate('db.auftraege[0]') == saved
    panel.locator('#ahp-close').click()
    page.locator('#ah-sheet [data-sheet=edit]').click()
    page.wait_for_function("_amat.some(p=>p.artNr==='F 026 407 233') && val('a-fahrzeug')==='1'")
    # Bei geänderter Artikel- oder Lieferantenzuordnung darf die alte Suchnummer nicht mitwandern.
    page.evaluate("""()=>{
      const row=_amat.find(p=>p.artNr==='F 026 407 233'), field=el('amart-'+row._id);
      field.value='FREMDE-NR';
      if(aeDraft().material[0].auteonSuchNr)throw Error('Fremder Artikel');
      field.value='F 026 407 233';
      row.lieferant='Anderer Lieferant';
      if(aeDraft().material[0].auteonSuchNr)throw Error('Fremder Lieferant');
      row.lieferant='Lorch';
      el('ampreis-'+row._id).value='31.50';
      saveAuftrag();
    }""")
    page.wait_for_function(ready)
    assert page.evaluate('db.auftraege[0].material') == [dict(saved['material'][0], preis=31.50, zwischensumme=31.50)]
    page.context.close()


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


def check_material_plan():
    page = session(390, 844)
    day = page.evaluate("""async item=>{
      const a=db.auftraege[0];
      Object.assign(a,{status:'geplant',datum:isoDate(5),material:[],teileLogistik:{},positionen:[],mechMaterial:[],
        materialPlan:{mode:'plan',items:[{name:'Ölfilter',qty:1,days:10}]},updatedAt:new Date().toISOString()});
      if(!saveDb())throw Error('Testauftrag');
      await ahSyncFlush();
      api.items=[item];showPage('auftraege');return isoDate(2);
    }""", dict(new, article='TEST-41', description='Test Ölfilter'))
    page.wait_for_function(ready)
    page.locator('.ao-part[data-id="1"]').click()
    plan = page.locator('#ah-mp')
    expect(plan.locator('.mp-state')).to_have_attribute('data-tone', 'late')
    plan.locator('[data-sheet=auteon-cart]').click()
    panel = page.locator('#ah-parts')
    panel.locator('.ahad-pick').check()
    panel.locator('.ahad-price').fill('25.00')
    panel.locator('#ahad-ok').check()
    panel.locator('#ahad-add').click()
    expect(panel).to_be_hidden()
    check_calls(page, ['status', 'pull', 'pull'])
    expect(plan.locator('.mp-state')).to_contain_text('Zuordnung prüfen')
    plan.locator('[data-mp=assign]').click()
    plan.locator('[data-link]').select_option('0')
    plan.locator('[data-mp=link]').click()
    expect(plan.locator('.mp-state')).to_contain_text('0/1 bestellt')
    expect(plan.locator('.mp-state')).to_have_attribute('data-tone', 'late')
    plan.locator('[data-mp=board]').click()
    board = page.locator('#bm-parts')
    board.locator('.bm-line summary').click()
    board.locator('[name=lieferDatum]').fill(day)
    board.locator('[data-bm=order]').click()
    expect(board.locator('[role=status]')).to_contain_text('Gespeichert')
    board.locator('[data-bm=close]').click()
    expect(plan.locator('.mp-state')).to_contain_text('1/1 bestellt')
    plan.locator('[data-mp=board]').click()
    board.locator('.bm-line summary').click()
    board.locator('[data-bm=receive]').click()
    expect(board.locator('[role=status]')).to_contain_text('Wareneingang bestätigt')
    board.locator('[data-bm=close]').click()
    expect(plan.locator('.mp-state')).to_have_attribute('data-tone', 'ready')
    assert page.evaluate("db.auftraege[0].material.length===1 && db.auftraege[0].material[0].preis===25")
    check_calls(page, ['status', 'pull', 'pull'])
    page.context.close()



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
        expect(mechanic.locator('[data-sheet=auteon-search],[data-sheet=auteon-cart]')).to_have_count(0)
        check_calls(mechanic, [])

        check_shortcuts(phone)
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

        # Blockiertes neues Fenster. Der geprüfte manuelle Link bleibt verfügbar.
        small = session(320, 568)
        check_shortcuts(small)
        small.evaluate('window.open=()=>null')
        panel = show(small, 'auteon-search')
        panel.locator('#ahad-send').click()
        expect(panel.locator('#ahad-link')).to_be_visible()
        expect(panel.locator('#ahad-link')).to_have_attribute('href', portal)
        check_calls(small, ['status', 'push'])
        assert not portal_visits
        small.context.close()

        tablet = session(820, 1180)
        check_shortcuts(tablet)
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
        check_calls(tablet, ['status', 'pull', 'status', 'pull'])
        panel.locator('#ahp-close').click()
        panel = search_and_return(tablet)
        inspect_layout(tablet, panel)
        select(panel)
        panel.locator('#ahad-add').click()
        expect(panel).to_be_hidden()
        check_calls(tablet, ['status', 'push', 'status', 'pull', 'pull'])
        mechanic.wait_for_function(ready + " && db.auftraege[0].material[0].bestellStatus==='bestellt'")
        lines = mechanic.evaluate('db.auftraege[0].material')
        assert len(lines) == 1 and lines[0]['artNr'] == '001258'
        assert lines[0]['lieferant'] == 'Händler Nord' and lines[0]['preis'] == 52.5
        assert lines[0]['rabatt'] == 10 and lines[0]['zwischensumme'] == 94.5
        assert not any(x in json.dumps(lines) for x in ('13.77', '85.99', 'purchase', 'rrp'))
        tablet.context.close()

        desktop = session(1440, 900)
        check_shortcuts(desktop)
        panel = show(desktop, 'auteon-cart')
        expect(panel.locator('.ahad-pick')).to_have_count(3)
        check_calls(desktop, ['status', 'pull'])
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
            panel = show(desktop, 'auteon-cart')
            desktop.wait_for_function('api.calls.length===1')
            for element in ('#ahad-send', '#ahad-load'):
                btn = panel.locator(element)
                assert btn.is_hidden() or btn.is_disabled()
            expect(panel).not_to_contain_text('UNSAFE_INTERNAL_MESSAGE')
            upload(panel)
            check_calls(desktop, ['status'])
            panel.locator('#ahp-close').click()
        assert desktop.evaluate('db.auftraege[0].material') == result
        assert len(portal_visits) == 1
        check_empty_order()
        check_original_currency()
        check_manual_filter_price()
        check_reference_labels()
        check_owner_portal()
        check_demo_replacement()
        check_material_plan()
        assert not errors, errors
        print('OK · AUTEON simuliert · 4 Breiten, leerer Auftrag, VIN, Portal, Warenkorb, Rollen, Status, EK, EUR/CHF, Wechsel und CSV')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
