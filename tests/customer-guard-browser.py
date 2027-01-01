import json, os, subprocess, sys, urllib.request
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect
from support.customer_rpc import observe_customer_rpc, wait_customer_rpc

def check(p,width):
    def press(key):
        p.locator('#'+key).click()

    def fill(key,value):
        p.locator('#k-'+key).fill(value)

    def confirm_save():
        press('btn-save-kunde')
        press('confirm-ok')
        expect(p.locator('#modal-kunde')).to_be_hidden()
        p.wait_for_function("AH_SYNC.phase==='ready' && !AH_SYNC.outbox.length && !AH_SYNC.conflict")

    def reload():
        wait_customer_rpc(p)
        p.reload()
        p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length")

    def select(query,key):
        p.locator('#a-kunde-search').fill(query)
        p.locator('#a-kunde-dropdown [data-kid="'+str(key)+'"]').first.click()
        expect(p.locator('#a-kunde')).to_have_value(str(key))

    def work():
        p.locator('#modal-auftrag [data-ae-view=work]').click()
        p.locator('#apos-tbody .apos-desc').first.fill('Prüfarbeit')
        p.locator('#apos-tbody .apos-menge').first.fill('1')
        p.locator('#apos-tbody .apos-menge').first.blur()

    # Auch früher gespeicherte Firmenkontakte auf einer Privatkarte ausblenden.
    p.evaluate('showKundeDetail(1)')
    expect(p.locator('#kunde-detail-header a[href*="alt@example.invalid"]')).to_have_count(0)
    expect(p.locator('#kunde-detail-header a[href^="tel:"]')).to_have_count(0)
    expect(p.locator('#kunde-detail-header a[href*="wa.me"]')).to_have_count(0)
    expect(p.locator('#kunde-detail-header [data-source-field^="asp"]')).to_have_count(0)
    p.evaluate("openModal('kunde')")
    press('k-art-firma')
    fill('firma','Kontaktprobe '+str(width))
    fill('asp-name','Ansprechperson')
    fill('asp-email','partner@example.invalid')
    fill('asp-tel','079 000 00 00')
    press('k-art-privat')
    name='Privatprobe'+str(width)
    fill('vorname','Lea')
    fill('nachname',name)
    press('btn-save-kunde')
    expect(p.locator('#confirm-title')).to_have_text('Kundenart prüfen')
    press('confirm-cancel')
    press('k-art-firma')
    expect(p.locator('#k-asp-email')).to_have_value('partner@example.invalid')
    press('k-art-privat')
    expect(p.locator('#k-nachname')).to_have_value(name)
    confirm_save()
    reload()
    record=p.evaluate('name=>db.kunden.find(k=>k.nachname===name)',name)
    assert record['kundenArt']=='privat' and all(not record.get(k) for k in ('aspName','aspEmail','aspTel','firma'))
    p.evaluate('id=>showKundeDetail(id)',record['id'])
    expect(p.locator('#kunde-detail-header a[href^="mailto:"]')).to_have_count(0)

    # Beim Bearbeiten bleiben die alten Daten bis zur Bestätigung erhalten.
    press('btn-edit-this-kunde')
    press('k-art-firma')
    company='Betrieb '+str(width)+' AG'
    fill('firma',company)
    fill('asp-email','firma@example.invalid')
    press('btn-save-kunde')
    press('confirm-cancel')
    assert p.evaluate('id=>db.kunden.find(k=>k.id===id).kundenArt',record['id'])=='privat'
    confirm_save()
    reload()
    customer=p.evaluate('id=>db.kunden.find(k=>k.id===id)',record['id'])
    assert customer['firma']==company and not customer.get('vorname') and not customer.get('nachname')
    p.evaluate('id=>showKundeDetail(id)',record['id'])
    expect(p.locator('#kd-name')).to_have_text(company)
    expect(p.locator('#kunde-detail-header a[href^="mailto:"]')).to_have_count(0)
    expect(p.locator('.kd-contacts [data-source-field="aspEmail"]')).to_have_attribute(
        'aria-label','E-Mail · firma@example.invalid')

    # Eine während der Rückfrage eingetroffene Änderung im lokalen Abbild nachstellen.
    press('btn-edit-this-kunde')
    press('k-art-privat')
    fill('vorname','Lea')
    fill('nachname',name)
    press('btn-save-kunde')
    expect(p.locator('#confirm-title')).to_have_text('Kundenart prüfen')
    p.evaluate("id=>{db.kunden.find(k=>k.id===id).aspEmail='parallel@example.invalid'}",record['id'])
    press('confirm-ok')
    expect(p.locator('#modal-kunde')).to_be_visible()
    expect(p.locator('#k-nachname')).to_have_value(name)
    updated=p.evaluate('id=>db.kunden.find(k=>k.id===id)',record['id'])
    assert updated['kundenArt']=='firma' and updated['aspEmail']=='parallel@example.invalid'
    reload()

    # Bearbeitung eines Bestandswerts oberhalb der Eingabegrenze.
    p.evaluate('showKundeDetail(3)')
    expect(p.locator('#kunde-detail-header .kd-discount')).to_have_text('Standardrabatt prüfen')
    p.evaluate("openModal('kunde',3)")
    for bad in ['150','-1','101']:
        fill('rabatt',bad)
        press('btn-save-kunde')
        expect(p.locator('#k-rabatt')).to_be_focused()
        expect(p.locator('#k-rabatt + .field-error')).to_be_visible()
        assert p.evaluate('Number(db.kunden.find(k=>k.id===3).rabatt)')==150
    p.evaluate("closeModal('kunde')")

    # Gleiches Ergebnis unabhängig von der Reihenfolge der Kundenauswahl.
    p.evaluate("openModal('auftrag')")
    select('Meier Golf',1)
    work()
    expect(p.locator('#a-subtotal-val')).to_have_text('CHF 148.75')
    assert p.evaluate('_apos.at(-1).rabatt')==15
    p.locator('#modal-auftrag [data-ae-view=plan]').click()
    press('a-kunde-clear')
    assert p.evaluate('aeDraft().positionen[0].rabatt')==0
    select('Meier Golf',1)
    select('Nullsatz',2)
    p.locator('#modal-auftrag [data-ae-view=work]').click()
    expect(p.locator('#a-subtotal-val')).to_have_text('CHF 175.00')
    assert p.evaluate('aeDraft().positionen[0].rabatt')==0
    p.locator('#modal-auftrag [data-ae-view=plan]').click()
    select('Meier Golf',1)
    expect(p.locator('#a-subtotal-val')).to_have_text('CHF 148.75')
    p.locator('#a-status').select_option('offerte')
    assert p.evaluate('aeDraft().positionen[0].rabatt')==0
    p.evaluate("closeModal('auftrag');openModal('auftrag')")
    select('Grenzwert',3)
    work()
    expect(p.locator('#a-subtotal-val')).to_have_text('CHF 175.00')
    press('btn-save-auftrag')
    expect(p.locator('#modal-auftrag')).to_be_visible()
    assert p.evaluate('db.auftraege.length')==0
    p.evaluate("closeModal('auftrag')")
    if width==390:
        # Nach dem Speichern gehört die Null zum Auftrag. Nur neue Zeilen folgen dem Wechsel.
        p.evaluate("openModal('auftrag')")
        select('Meier Golf',1)
        work()
        p.locator('#modal-auftrag [data-ae-view=plan]').click()
        select('Nullsatz',2)
        press('btn-save-auftrag')
        expect(p.locator('#modal-auftrag')).to_be_hidden()
        p.wait_for_function("AH_SYNC.phase==='ready' && !AH_SYNC.outbox.length && !AH_SYNC.conflict")
        reload()
        order=p.evaluate('db.auftraege[0]')
        assert order['kundeId']==2 and order['positionen'][0]['rabatt']==0
        assert order['positionen'][0]['zwischensumme']==175
        p.evaluate("id=>openModal('auftrag',id)",order['id'])
        p.locator('#ae-contact > summary').click()
        select('Meier Golf',1)
        expect(p.locator('#a-kunde-info')).to_contain_text('Bitte Preise prüfen')
        assert p.evaluate('_apos.map(p=>p.rabatt)')==[0,15]
        p.evaluate("closeModal('auftrag')")
    print('Kundenart, Kontakt und Standardrabatt geprüft bei',width,flush=True)

root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
errors,external=[],[]
try:
    base='http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])+'/'
    seed=json.load(urllib.request.urlopen(base+'__test/seed'))
    sdk=observe_customer_rpc(urllib.request.urlopen(base+'__test/sdk.js').read())
    data=seed['data']
    data['kunden'][0]['rabatt']=15
    data['kunden']+=[dict(data['kunden'][0],id=2,vorname='Tom',nachname='Nullsatz',rabatt=0),dict(data['kunden'][0],id=3,vorname='Leo',nachname='Grenzwert',rabatt='150')]
    data['fahrzeuge'][1]['kundeId']=2
    data['fahrzeuge'][2]['kundeId']=3
    data['_c']['k']=3
    data['kunden'][0].update(aspTel='+41 79 000 00 00',aspEmail='alt@example.invalid')
    data['auftraege']=[]
    req=urllib.request.Request(base+'__test/rpc',headers={'content-type':'application/json','x-test-user':seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import',args=dict(p_data=data,p_request_id=str(uuid4())))).encode())
    assert not json.load(urllib.request.urlopen(req)).get('error')
    def isolate(route):
        if route.request.url.startswith(base):return route.continue_()
        if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):return route.fulfill(content_type='text/javascript',body=sdk)
        if route.request.resource_type in ('xhr','fetch','document'):external.append(route.request.url)
        route.abort()
    with sync_playwright() as pw:
        print('Kundenart und Arbeitsrabatt ·', 'WebKit' if os.getenv('CUSTOMER_GUARD_WEBKIT') else 'Chromium', flush=True)
        webkit=os.getenv('WEBKIT_PATH')
        browser=pw.webkit.launch(executable_path=webkit) if os.getenv('CUSTOMER_GUARD_WEBKIT') else pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
        def session(user,width):
            ctx=browser.new_context(viewport={'width':width,'height':844},locale='de-CH',timezone_id='Europe/Zurich',is_mobile=width<500,has_touch=width<500,service_workers='block')
            ctx.add_init_script('sessionStorage.setItem("test-user",'+json.dumps(seed['users'][user])+');')
            ctx.route('**/*',isolate)
            p=ctx.new_page()
            p.on('pageerror',lambda e:errors.append(str(e)))
            p.clock.set_fixed_time(datetime(2026,12,21,12,tzinfo=ZoneInfo('Europe/Zurich')))
            p.goto(base)
            p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length")
            return ctx,p

        for width in (1440,768,390):
            ctx,p=session('admin',width)
            check(p,width)
            wait_customer_rpc(p)
            ctx.close()
        ctx,p=session('admin',390)
        p.evaluate("openModal('kunde',3)")
        p.locator('#k-rabatt').fill('100')
        p.locator('#btn-save-kunde').click()
        expect(p.locator('#modal-kunde')).to_be_hidden()
        p.wait_for_function("AH_SYNC.phase==='ready' && !AH_SYNC.outbox.length && !AH_SYNC.conflict")
        wait_customer_rpc(p)
        p.reload()
        p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length")
        assert p.evaluate('Number(db.kunden.find(k=>k.id===3).rabatt)')==100
        wait_customer_rpc(p)
        ctx.close()
        browser.close()
    assert not errors,errors
    assert not external,external
finally:
    server.terminate()
    server.wait(timeout=10)

if os.getenv('GITHUB_ACTIONS') == 'true' and not os.getenv('CUSTOMER_GUARD_WEBKIT'):
    subprocess.run([sys.executable, __file__], cwd=root, check=True,
                   env={**os.environ, 'CUSTOMER_GUARD_WEBKIT':'1'})
