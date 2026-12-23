"""Isolierte CRM-Fälle. Aufruf mit Fallnummern oder ohne Argumente für alle."""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
READY = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready"


def reload_page(page):
    page.evaluate('ahSyncFlush()')
    page.reload()
    page.wait_for_function(READY)


def sign_order(page):
    page.evaluate("showPage('auftraege');openModal('auftrag',1)")
    page.locator('[data-ae-view=more]').click()
    page.locator('#ae-sign-toggle').click()
    canvas = page.locator('#a-sig-canvas')
    expect(canvas).to_be_visible()
    canvas.scroll_into_view_if_needed()
    box = canvas.bounding_box()
    page.mouse.move(box['x']+30, box['y']+40)
    page.mouse.down()
    page.mouse.move(box['x']+100, box['y']+70, steps=8)
    page.mouse.up()
    page.locator('[onclick="aSigSave()"]').click()
    expect(page.locator('#a-sig-done')).to_be_visible()
    page.locator('#btn-save-auftrag').click()
    expect(page.locator('#modal-auftrag')).to_be_hidden()
    reload_page(page)
    assert page.evaluate("()=>{const a=db.auftraege.find(a=>a.id===1);return !!(a.kundeUnterschrift && a.kundeUnterschriftDatum)}")


def case_1(page, session):
    sign_order(page)
    page.evaluate("openModal('auftrag',1)")
    page.locator('#ae-contact summary').click()
    page.locator('#a-fahrzeug').select_option('2')
    page.locator('#btn-save-auftrag').click()
    expect(page.locator('#modal-auftrag')).to_be_hidden()
    reload_page(page)
    state = page.evaluate("""()=>{const a=db.auftraege.find(a=>a.id===1);
        return [a.fahrzeugId,!!a.kundeUnterschrift,!!a.kundeUnterschriftDatum]}""")
    assert state == [2, False, False], state
    page.evaluate("openModal('auftrag',1)")
    expect(page.locator('#ae-sign-toggle')).to_have_text('Unterschrift')


def case_6(page, session):
    page.evaluate("""async()=>{if(!await saveErsatzwagen({fahrzeuge:[{id:1,kennzeichen:'BL11',bezeichnung:'Golf',defaultSelbstbehalt:0}],ausgaben:[],_c:0}))throw Error('Flotte');
    showPage('ersatzwagen');openEwAusgabeModal(null,1)}""")
    page.locator('#ew-kunde').select_option('1')
    expect(page.locator('#ew-selbstbehalt')).to_have_value('0')
    page.locator('#btn-ew-save').click()
    expect(page.locator('#modal-ew-ausgabe')).to_be_hidden()
    reload_page(page)
    page.evaluate('openEwAusgabeModal(1)')
    page.locator('#btn-ew-save').click()
    expect(page.locator('#modal-ew-ausgabe')).to_be_hidden()
    assert page.evaluate('loadErsatzwagen().ausgaben[0].selbstbehalt')==0
    page.evaluate("""()=>{window.open=()=>({document:{write:s=>window.printed=s,close(){}},focus(){},print(){}})}""")
    page.evaluate('generateMietvertragPDF(1)')
    assert 'Selbstbehalt bei Schaden</td><td class="val red">CHF 0' in page.evaluate('printed')


def case_7(page, session):
    def save_customer(p):
        p.locator('#btn-save-kunde').click()
        if p.locator('#confirm-ok').is_visible():
            p.locator('#confirm-ok').click()
        expect(p.locator('#modal-kunde')).to_be_hidden()
        p.evaluate('ahSyncFlush()')
    other=session()
    for p in (page,other):
        p.evaluate("showPage('kunden');openModal('kunde',1)")
    page.locator('#k-email').fill('neu@example.test')
    save_customer(page)
    other.evaluate('ahSyncRefresh()')
    other.wait_for_function("db.kunden[0].email==='neu@example.test'")
    other.locator('#k-ort').fill('Muttenz')
    save_customer(other)
    reload_page(page)
    assert page.evaluate('[db.kunden[0].email,db.kunden[0].ort]')==['neu@example.test','Muttenz']


def case_8(page, session):
    def save_customer(p):
        p.locator('#btn-save-kunde').click()
        if p.locator('#confirm-ok').is_visible():
            p.locator('#confirm-ok').click()
        expect(p.locator('#modal-kunde')).to_be_hidden()
        p.evaluate('ahSyncFlush()')
    page.evaluate("openModal('kunde',1)")
    page.locator('#k-mobile').fill('079 000 00 01')
    page.locator('#k-telefon').fill('061 111 11 11')
    save_customer(page)
    for i in range(2):
        page.evaluate("openModal('kunde',1)")
        expect(page.locator('#k-mobile')).to_have_value('79 000 00 01')
        page.locator('#k-ort').fill('Ort '+str(i))
        save_customer(page)
        reload_page(page)
        assert page.evaluate('[db.kunden[0].mobile,db.kunden[0].telefon]')==['+41 79 000 00 01','+41 61 111 11 11']


def case_11(page, session):
    page.evaluate("""async()=>{if(!loadMitarbeiter().length){
        saveMitarbeiter([{id:1,vorname:'Pascal',nachname:'Runser'}]);await ahSyncFlush()}
        showPage('mitarbeiter');openAbwesenheitModal(1)}""")
    for typ,von,bis in [('ferien','04','06'),('krank','12','13')]:
        page.locator('#abw-typ').select_option(typ)
        page.locator('#abw-von').fill('2027-01-'+von)
        page.locator('#abw-bis').fill('2027-01-'+bis)
        page.locator('#btn-abw-add').click()
        page.evaluate("ahSyncFlush()")
    page.locator('.btn-abw-del').first.click()
    reload_page(page)
    assert page.evaluate("loadMitarbeiter().find(m=>m.id===1).abwesenheiten.map(a=>a.typ)") == ['ferien']


def case_12(page, session):
    page.evaluate("openModal('fahrzeug')")
    search = page.locator('#f-kunde-search')
    search.fill('Meier')
    search.press('ArrowDown')
    search.press('Enter')
    assert page.locator('#f-kunde').input_value() == '1'
    search.fill('Meier')
    page.locator('#f-kunde-dropdown .kunde-search-item').first.click()
    assert page.locator('#f-kunde').input_value() == '1'


def case_13(page, session):
    page.evaluate("openModal('kunde',1)")
    page.locator('#k-ort').fill('Pratteln')
    page.locator('#btn-save-kunde').click()
    expect(page.locator('#modal-kunde')).to_be_hidden()
    reload_page(page)
    assert page.evaluate("db.kunden[0].ort")=='Pratteln'
    page.evaluate("openModal('kunde')")
    page.locator('#k-vorname').fill('Sandra')
    page.locator('#k-nachname').fill('Meier')
    page.locator('#btn-save-kunde').click()
    expect(page.locator('#confirm-ok')).to_be_visible()


def case_15(page, session):
    page.evaluate("openModal('fahrzeug',1);setVal('f-policen-nr','POL-1')")
    page.locator('#btn-save-fahrzeug').click()
    expect(page.locator('#modal-fahrzeug')).to_be_hidden()
    reload_page(page)
    page.evaluate("openModal('fahrzeug',1)")
    assert page.locator('#f-policen-nr').input_value() == 'POL-1'
    page.locator('#f-bemerkungen').fill('Test')
    page.locator('#btn-save-fahrzeug').click()
    expect(page.locator('#modal-fahrzeug')).to_be_hidden()
    reload_page(page)
    assert page.evaluate("db.fahrzeuge[0].policenNr")=='POL-1'
    page.evaluate("openModal('fahrzeug',2)")
    assert not page.locator('#f-policen-nr').input_value()


def case_16(page, session):
    page.evaluate("Object.assign(db.fahrzeuge[0],{km:70000,kmDatum:'2025-08-02'});saveDb();ahSyncFlush()")
    page.evaluate("openModal('fahrzeug',1)")
    page.locator('#f-bemerkungen').fill('Andere Notiz')
    page.locator('#btn-save-fahrzeug').click()
    expect(page.locator('#modal-fahrzeug')).to_be_hidden()
    reload_page(page)
    assert page.evaluate("db.fahrzeuge[0].kmDatum")=='2025-08-02'
    page.evaluate("openModal('fahrzeug',1)")
    page.locator('#f-km').fill('73000')
    page.locator('#btn-save-fahrzeug').click()
    expect(page.locator('#modal-fahrzeug')).to_be_hidden()
    reload_page(page)
    assert page.evaluate("db.fahrzeuge[0].kmDatum===isoDate(0)")


def case_17(page, session):
    page.evaluate("""()=>{db.kunden.push({...db.kunden[0],id:nextId('k'),nachname:'Muster',firma:'Test AG',kundenArt:'firma'});
        saveDb();return ahSyncFlush()}""")
    page.evaluate("openModal('fahrzeug',1)")
    def choose(name):
        page.locator('#f-kunde-search').fill(name)
        page.locator('#f-kunde-dropdown .kunde-search-item').first.click()
    choose('Muster')
    page.locator('#f-fahrer-name').fill('Testfahrer')
    page.locator('#f-fahrer-mobile').fill('0790000000')
    page.locator('#btn-save-fahrzeug').click()
    expect(page.locator('#modal-fahrzeug')).to_be_hidden()
    reload_page(page)
    assert page.evaluate("db.fahrzeuge[0].fahrerName")=='Testfahrer'
    page.evaluate("openModal('fahrzeug',1)")
    choose('Meier')
    expect(page.locator('#f-fahrer-section')).to_be_hidden()
    page.locator('#btn-save-fahrzeug').click()
    expect(page.locator('#modal-fahrzeug')).to_be_hidden()
    reload_page(page)
    assert not page.evaluate('db.fahrzeuge[0].fahrerName || db.fahrzeuge[0].fahrerMobile')


def case_18(page, session):
    sign_order(page)
    assert page.evaluate("!!db.auftraege[0].kundeUnterschrift")
    page.evaluate("openModal('auftrag',1)")
    page.locator('[data-ae-view=more]').click()
    page.locator('#ae-sign-toggle').click()
    page.locator('[onclick="aSigLoeschen()"]').click()
    page.locator('#btn-save-auftrag').click()
    expect(page.locator('#modal-auftrag')).to_be_hidden()
    reload_page(page)
    assert page.evaluate("[db.auftraege[0].kundeUnterschrift,db.auftraege[0].kundeUnterschriftDatum]")==[None,None]


def case_22(page, session):
    page.evaluate("showPage('auftraege');openModal('auftrag',1)")
    page.locator('[data-ae-view=list]').click()
    page.locator('#a-mangel-input').fill("Wischer")
    page.locator('#btn-add-mangel').click()
    page.locator('#btn-save-auftrag').click()
    page.evaluate("ahSyncFlush()")
    page.evaluate("showFahrzeugDetail(1,'punkte')")
    page.locator('#fz-punkte-list [data-toggle-id]').first.click()
    assert page.evaluate("loadFzPunkte(1)[0].erledigt")
    page.locator('#fz-punkte-list [data-del-id]').first.click()
    page.locator('#confirm-ok').click()
    assert page.evaluate('loadFzPunkte(1)')==[]


def case_24(page, session):
    page.evaluate("showFahrzeugDetail(1,'punkte');openFzPunktModal(1)")
    page.locator('#fzp-text').fill('Wischer')
    page.locator('#fzp-prio').select_option('dringend')
    page.locator('#btn-save-fzp').click()
    page.evaluate('ahSyncFlush()')
    other=session()
    assert other.evaluate('loadFzPunkte(1)[0].text')=='Wischer'
    other.evaluate("showFahrzeugDetail(1,'punkte')")
    other.locator('#fz-punkte-list [data-toggle-id]').click()
    other.evaluate('ahSyncFlush()')
    reload_page(page)
    assert page.evaluate('loadFzPunkte(1)[0].erledigt')


def case_25(page, session):
    page.evaluate("showPage('auftraege');openModal('auftrag',1)")
    page.locator('#a-beschreibung').fill('Nicht verlieren')
    page.locator('#ae-contact summary').click()
    page.locator('#btn-fz-edit-inline').click()
    page.locator('#confirm-cancel').click()
    expect(page.locator('#a-beschreibung')).to_have_value('Nicht verlieren')
    page.locator('#btn-fz-edit-inline').click()
    page.locator('#confirm-ok').click()
    expect(page.locator('#modal-fahrzeug')).to_be_visible()


def case_31(page, session):
    page.evaluate("""async()=>{if(!await saveErsatzwagen({fahrzeuge:[{id:1,kennzeichen:'BL11',bezeichnung:'Golf',defaultSelbstbehalt:0}],ausgaben:[],_c:0}))throw Error('Flotte');
    showPage('ersatzwagen');openEwAusgabeModal(null,1)}""")
    page.locator('#ew-kunde').select_option('1')
    page.locator('#ew-auftrag').select_option('1')
    page.locator('#btn-ew-save').click()
    expect(page.locator('#modal-ew-ausgabe')).to_be_hidden()
    page.evaluate("for(let i=5;i<60;i++)db.auftraege.push({...db.auftraege[0],id:i});openEwAusgabeModal(1)")
    expect(page.locator('#ew-auftrag')).to_have_value('1')
    page.locator('#btn-ew-save').click()
    expect(page.locator('#modal-ew-ausgabe')).to_be_hidden()
    assert page.evaluate("loadErsatzwagen().ausgaben[0].auftragId")==1


def case_32(page, session):
    page.evaluate("""async()=>{if(!await saveErsatzwagen({fahrzeuge:[{id:1,kennzeichen:'BL11',bezeichnung:'Golf',defaultSelbstbehalt:0}],ausgaben:[],_c:0}))throw Error('Flotte');
    showPage('ersatzwagen');openEwAusgabeModal(null,1)}""")
    page.locator('#ew-kunde').select_option('1')
    import base64
    photo=dict(name='test.png',mimeType='image/png',buffer=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='))
    page.locator('#ew-foto-input-aus').set_input_files([photo,photo])
    expect(page.locator('.btn-ew-del-foto-aus')).to_have_count(2)
    page.locator('#ew-vorschaden-foto-input').set_input_files(photo)
    page.locator('#ew-km-aus').fill('710')
    page.locator('.btn-ew-del-foto-aus').first.click()
    page.locator('.btn-ew-del-vfoto').click()
    expect(page.locator('#ew-km-aus')).to_have_value('710')
    page.locator('#btn-ew-save').click()
    expect(page.locator('#modal-ew-ausgabe')).to_be_hidden()
    page.evaluate('openEwAusgabeModal(1)')
    page.locator('.btn-ew-del-foto-aus').click()
    page.locator('#btn-ew-save').click()
    expect(page.locator('#modal-ew-ausgabe')).to_be_hidden()
    assert page.evaluate("loadErsatzwagen().ausgaben[0].fotosAusgabe")==[]


def case_33(page, session):
    page.evaluate("""async()=>{if(!await saveErsatzwagen({fahrzeuge:[{id:1,kennzeichen:'BL11',bezeichnung:'Golf',defaultSelbstbehalt:0}],ausgaben:[],_c:0}))throw Error('Flotte');
    showPage('ersatzwagen');openEwAusgabeModal(null,1)}""")
    page.locator('#ew-kunde').select_option('1')
    page.locator('#btn-ew-save').click()
    expect(page.locator('#modal-ew-ausgabe')).to_be_hidden()
    page.evaluate('openEwAusgabeModal(1)')
    page.evaluate("""()=>{window.open=()=>({document:{write:s=>window.printed=s,close(){}},focus(){},print(){}})}""")
    page.locator('#ew-km-aus').fill('876')
    page.locator('#btn-ew-pdf').click()
    page.wait_for_function('window.printed?.includes("876")')
    reload_page(page)
    assert page.evaluate('loadErsatzwagen().ausgaben[0].kmAusgabe')==876


def case_34(page, session):
    page.evaluate("showPage('vorlagen')")
    page.locator('[data-template=jobs]').click()
    page.locator('#btn-wk-add').click()
    page.locator('#wk-bezeichnung').fill('Kompressor')
    page.locator('#wk-datum').fill(page.evaluate('today()'))
    page.locator('#btn-wk-save').click()
    page.evaluate('async()=>{await ahSyncFlush();await AH_SYNC.persist}')
    for i in range(2):
        reload_page(page)
        assert page.evaluate("db.auftraege.filter(x=>x.internObjekt==='Kompressor'&&x.id>4).length")==1
        assert page.evaluate("db.wiederkehrend[0].naechsteFaelligkeit>today()")
    assert page.evaluate("naechsteDatum('2027-01-31','monatlich')")=='2027-02-28'


def case_37(page, session):
    page.evaluate("""async()=>{Object.assign(db.auftraege[0],{status:'freigegeben',positionen:[{typ:'arbeit',beschreibung:'Diagnose',preis:100,menge:1,rabatt:0}]});saveDb();await ahSyncFlush();
    Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'});
    openRechnungFromAuftrag(1)}""")
    page.locator('#r-status').select_option('bezahlt')
    if page.locator('#ah-checked').is_visible(): page.locator('#ah-checked').check()
    page.locator('#btn-save-rechnung').click()
    page.wait_for_function("db.rechnungen.length===1&&!ahBills.busy")
    reload_page(page)
    assert page.evaluate("db.rechnungen[0].bezahlt===db.rechnungen[0].total&&rSaldo(db.rechnungen[0])===0")
    assert page.evaluate("debGetBewegungen(1).filter(x=>x.type==='payment').length")==1


def case_39(page, session):
    page.evaluate("""async()=>{Object.assign(db.auftraege[0],{status:'freigegeben',positionen:[{typ:'arbeit',beschreibung:'Diagnose',preis:100,menge:1,rabatt:0}]});saveDb();await ahSyncFlush();
    Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'});
    openRechnungFromAuftrag(1)}""")
    if page.locator('#ah-checked').is_visible(): page.locator('#ah-checked').check()
    page.locator('#btn-save-rechnung').click()
    page.wait_for_function("db.rechnungen.length===1&&!ahBills.busy")
    assert page.evaluate("ahBills.change([{...db.rechnungen[0],status:'storniert'}])")
    reload_page(page)
    page.evaluate("showPage('debitoren');debOpenDetail(1)")
    expect(page.locator('#deb-detail')).to_contain_text('Storniert')
    assert page.evaluate('rSaldo(db.rechnungen[0])')==0
    page.evaluate('generatePdfRechnung(1)')
    doc=page.evaluate("sessionStorage.getItem('ah_print_doc')")
    assert 'RECHNUNG STORNIERT' in doc and 'Zahlbar bis' not in doc and 'Empfangsschein' not in doc


def run(browser, case):
    server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=ROOT,
                              stdout=subprocess.PIPE, text=True)
    errors = []
    contexts = []
    try:
        base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
        sdk = urlopen(base + '/__test/sdk.js').read()
        fixture = json.load(urlopen(base + '/__test/seed'))

        def local(route):
            if route.request.url.startswith(base + '/'):
                route.continue_()
            elif route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                route.fulfill(content_type='text/javascript', body=sdk)
            else:
                route.abort()

        def session(user='admin', width=820, legacy=False):
            ctx = browser.new_context(viewport={'width': width, 'height': 1000},
                                      timezone_id='Europe/Zurich', has_touch=width<=820)
            contexts.append(ctx)
            init = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
            if legacy:
                source = {**fixture['data'], 'rechnungen': [], 'verbrauchsmaterial': []}
                init += "if(!localStorage.getItem('autohelfer_v4'))localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(source)) + ");"
            ctx.add_init_script(init)
            ctx.route('**/*', local)
            page = ctx.new_page()
            page.set_default_timeout(10000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(base)
            if legacy:
                page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
            page.wait_for_function(READY)
            return page

        case(session(legacy=True), session)
        assert not errors, errors
        print('OK', case.__name__)
    finally:
        for ctx in contexts:
            ctx.close()
        server.terminate()
        server.wait(timeout=10)


if __name__ == '__main__':
    cases = {k[5:]: v for k, v in globals().items() if k.startswith('case_')}
    with sync_playwright() as p:
        chromium = os.environ.get('CHROMIUM_PATH') or shutil.which('chromium')
        browser = p.chromium.launch(executable_path=chromium, args=['--no-sandbox'])
        for key in sys.argv[1:] or cases:
            run(browser, cases[key])
        browser.close()
