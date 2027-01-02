"""Kundenformular und Rechnungsentwürfe nur mit lokaler Testgarage und abgefangener Übergabe."""
import json, os, subprocess, sys, urllib.request
from pathlib import Path
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect
from support.customer_rpc import observe_customer_rpc, wait_customer_rpc


def customer_form(p, width):
    def enter(field, value):
        p.locator('#k-'+field).fill(value)

    save = p.locator('#btn-save-kunde')
    hint = p.locator('#k-dublette')
    p.evaluate("openModal('kunde')")
    enter('vorname', 'Lia')
    enter('nachname', 'Testfall'+str(width))
    enter('email', 'falsch')
    p.evaluate("el('k-extra-details').open=true")
    enter('email-rechnung', 'buchhaltung@')
    p.locator('#k-email-rechnung').blur()
    p.evaluate("el('k-extra-details').open=false")
    save.click()
    expect(p.locator('#k-email.error')).to_be_focused()
    expect(p.locator('#k-email-rechnung.error')).to_be_visible()
    enter('email', 'KONTAKT@example.test')
    enter('email-rechnung', '')
    expect(hint).to_contain_text('E-Mail')
    save.click()
    expect(p.locator('#confirm-msg')).to_contain_text('E-Mail')
    p.locator('#confirm-cancel').click()
    expect(p.locator('#k-email')).to_have_value('KONTAKT@example.test')
    enter('email', '')
    enter('telefon', '079 000 00 00')
    expect(hint).to_contain_text('Telefon')
    enter('tel-prefix', '+49')
    expect(hint).to_be_hidden()
    enter('telefon', '')
    p.locator('#k-art-firma').click()
    enter('firma', 'Betrieb '+str(width))
    # Eine zweite Vorwahl darf weder umgedeutet noch still abgeschnitten werden.
    for field in ('telefon','mobile','asp-tel'):
        enter(field, '+41 0044 7700 900000')
        save.click()
        expect(p.locator('#k-'+field+'.error')).to_be_focused()
        expect(p.locator('#k-'+field+' + .field-error')).to_contain_text('Landesvorwahl')
        assert p.evaluate('db.kunden.length===2')
        enter(field, '')
    enter('mobile', '+44 7 7 0 0 9 0 0 0 0 0')
    enter('telefon', '0039 02 12345678')
    enter('asp-tel', '+49 151 00000000')
    assert p.evaluate("""()=>{const k=customerFields();return k.mobPrefix==='+44'&&customerPhone(k.mobile)==='+447700900000'
        &&k.telPrefix==='+39'&&customerPhone(k.telefon)==='+390212345678'
        &&k.aspPrefix==='+49'&&customerPhone(k.aspTel)==='+4915100000000'}""")
    enter('mobile', '')
    enter('telefon', '')
    enter('asp-tel', '')
    enter('asp-email', 'falsch')
    save.click()
    expect(p.locator('#k-asp-email.error')).to_be_visible()
    assert not p.evaluate("db.kunden.some(k=>k.aspEmail==='falsch'||k.email==='falsch'||k.emailRechnung==='buchhaltung@')")
    enter('asp-email', 'FIBU@example.test')
    expect(hint).to_contain_text('E-Mail')
    p.locator('#k-art-privat').click()
    expect(hint).to_be_hidden()
    p.evaluate("closeModal('kunde');showKundeDetail(2)")
    expect(p.locator('#kunde-detail-header')).to_contain_text('Rechnungsadresse')
    expect(p.locator('#kunde-detail-header a[href^="mailto:"]')).to_have_count(0)
    p.evaluate("openModal('kunde',2)")
    expect(p.locator('#k-quality')).to_contain_text('Rechnungsadresse')
    enter('ort', 'Ort '+str(width))
    save.click()
    expect(p.locator('#modal-kunde')).to_be_hidden()
    p.wait_for_function("!AH_SYNC.outbox.length&&!AH_SYNC.conflict")
    wait_customer_rpc(p)
    p.reload()
    p.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready && !!AH_SYNC.channel")
    record = p.evaluate("db.kunden.find(k=>k.id===2)")
    assert record['ort']=='Ort '+str(width) and record['emailRechnung']=='alt@'
    assert record['mobile']=='+41 0044 7700 900000'
    p.evaluate("openModal('kunde',2)")
    enter('email', 'kontakt@example.test')
    save.click()
    expect(p.locator('#confirm-msg')).to_contain_text('E-Mail')
    p.locator('#confirm-cancel').click()
    p.evaluate("closeModal('kunde')")
    if width == 390:
        p.evaluate("openModal('kunde')")
        enter('vorname', 'Lia')
        enter('nachname', 'Buchhaltung')
        enter('mobile', '+44 7 7 0 0 9 0 0 0 0 0')
        enter('email', 'FIBU@example.test')
        save.click()
        expect(p.locator('#confirm-ok')).to_have_text('Getrennt speichern')
        # Ein während der Rückfrage neu eintreffender Treffer braucht eine neue Entscheidung.
        p.evaluate("db.kunden[1].email='fibu@example.test'")
        p.locator('#confirm-ok').click()
        expect(p.locator('#app-toast')).to_contain_text('Treffer haben sich geändert')
        expect(hint).to_contain_text('Altwert')
        assert p.evaluate("db.kunden.length===2")
        p.evaluate("delete db.kunden[1].email")
        save.click()
        p.locator('#confirm-ok').click()
        expect(p.locator('#modal-kunde')).to_be_hidden()
        p.wait_for_function("!AH_SYNC.outbox.length&&!AH_SYNC.conflict")
        wait_customer_rpc(p)
        p.reload()
        p.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready && !!AH_SYNC.channel")
        assert p.evaluate("""db.kunden.length===3 && db.kunden[0].emailRechnung==='fibu@example.test' &&
            db.kunden.some(k=>k.nachname==='Buchhaltung' && k.email==='FIBU@example.test')""")
        assert p.evaluate("db.kunden.find(k=>k.nachname==='Buchhaltung').mobPrefix==='+44'")
        p.evaluate("showKundeDetail(db.kunden.find(k=>k.nachname==='Buchhaltung').id)")
        expect(p.locator('#kunde-detail-header .kd-contacts button[title=WhatsApp]')).to_have_attribute(
            'aria-label', 'WhatsApp · +447700900000')
        p.evaluate("showKundeDetail(1)")
        expect(p.locator('#kunde-detail-header .kd-contacts button[title=WhatsApp]')).to_have_attribute(
            'aria-label', 'WhatsApp · +41790000000')
    print('Formular, Dubletten und unveränderte Altwerte geprüft bei', width, flush=True)


def drafts(p):
    p.evaluate("""async()=>{
      window.drafts=[];
      window.open=()=>({location:{replace:url=>drafts.push(url)},close(){}});
      Object.assign(db.auftraege[0],{status:'freigegeben',kmAusgang:'85000',
        positionen:[{typ:'arbeit',beschreibung:'Diagnose',preis:100,menge:1,rabatt:0}]});
      saveDb();await ahSyncFlush();
      Object.assign(FIRMA,{name:'Testgarage',strasse:'Testweg',plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'});
      openRechnungFromAuftrag(1);
    }""")
    if p.locator('#ah-checked').is_visible():
        p.locator('#ah-checked').check()
    p.locator('#btn-save-rechnung').click()
    p.wait_for_function("db.rechnungen.length===1&&!ahBills.busy")
    p.evaluate("showKundeDetail(1)")
    header = p.locator('#kunde-detail-header')
    direct = 'a[href^="mailto:"], a[href^="https://wa.me/"]'
    expect(header.locator(direct)).to_have_count(0)
    for i, channel in enumerate(('wa','mail'),1):
        header.locator('.kd-contacts [data-draft-channel='+channel+']').click()
        p.wait_for_function('n=>drafts.length===n',arg=i)
    assert p.evaluate('drafts')==['https://wa.me/41790000000','mailto:kontakt@example.test']
    assert p.evaluate("""saveReifenlager([{id:1,kundeId:1,fahrzeugId:1,einlagerungsNr:'1001',
        regal:'A-01',status:'eingelagert'}])""")
    p.evaluate("printEinlagerungsschein(1)")
    receipt = p.locator('#modal-einlschein [data-source-field=email]')
    expect(p.locator('#modal-einlschein a[href^="mailto:"]')).to_have_count(0)
    receipt.click()
    p.wait_for_function('drafts.length===3')
    assert p.evaluate("""drafts[2].startsWith('mailto:kontakt@example.test?subject=') &&
        decodeURIComponent(drafts[2]).includes('Einlagerungsschein Nr. 1001')""")
    assert p.evaluate("""saveReifenlager(loadReifenlager().map(row=>({...row,regal:'B-02'})))""")
    receipt.click()
    expect(receipt).to_be_enabled()
    expect(p.locator('#app-toast')).to_contain_text('neu öffnen')
    assert p.evaluate("drafts.length===3")
    p.locator('#btn-els-close').click()
    p.evaluate("drafts=[];showPage('debitoren');debOpenDetail(1)")
    wa = p.locator('#deb-detail [data-draft-channel="wa"]')
    mail = p.locator('#deb-detail [data-draft-channel="mail"]')
    expect(wa).to_have_count(2)
    expect(p.locator('#deb-detail a[href^="https://wa.me/"],#deb-detail a[href^="mailto:"]')).to_have_count(0)
    # Der alte Entwurf darf nach einer zwischenzeitlichen Adressänderung nicht mehr weiterleiten.
    p.evaluate("db.kunden[0].emailRechnung='andere@example.test'")
    mail.click()
    expect(mail).to_be_enabled()
    expect(p.locator('#app-toast')).to_contain_text('neu öffnen')
    assert p.evaluate('!drafts.length')
    p.evaluate("db.kunden[0].emailRechnung='fibu@example.test'")
    wa.last.click()
    p.wait_for_function("drafts.length===1")
    assert p.evaluate("drafts[0].startsWith('https://wa.me/41790000000?text=') && decodeURIComponent(drafts[0]).includes('CHF 108.10')")
    p.evaluate("""async()=>{
      await ahSyncRpc('ah_contact_manage',{p_action:'consent',p_rev:0,p_request:crypto.randomUUID(),
        p_data:{customer:1,purpose:'marketing',channel:'wa',state:'stop',dest:'41790000000',
        source:'Synthetischer Test',attested:true}});
    }""")
    for button in (wa.first, wa.last):
        button.click()
        expect(button).to_be_enabled()
        expect(p.locator('#app-toast')).to_contain_text('gesperrt')
    mail.click()
    p.wait_for_function("drafts.length===2")
    assert p.evaluate("drafts[1].startsWith('mailto:fibu@example.test?subject=')")
    # Eine alte lokale Antwort zurückhalten, bis der neue STOP und der Abgleich bestätigt sind.
    p.evaluate("""()=>{
      const rpc=ahSyncRpc;
      ahSyncRpc=async(name,args)=>{
        if(name!=='ah_sales_read')return rpc(name,args);
        ahSyncRpc=rpc;
        const previous=await rpc(name,args);
        await new Promise(resolve=>window.resumeProfileRead=resolve);
        return previous;
      };
    }""")
    mail.click()
    p.wait_for_function("typeof window.resumeProfileRead==='function'")
    expect(mail).to_be_disabled()
    p.evaluate("""async()=>{
      await ahSyncRpc('ah_sales_save',{p_key:'a:1',p_rev:0,p_data:{tone:'sie',mail:{
        state:'stop',dest:'kontakt@example.test',at:new Date().toISOString(),source:'Test'}}});
      await ahSyncRefresh();
    }""")
    wait_customer_rpc(p)
    p.evaluate("window.resumeProfileRead();delete window.resumeProfileRead")
    expect(mail).to_be_enabled()
    assert p.evaluate("drafts.length===2 && !db.rechnungen[0].sent_log.length")
    print('Verzögerte Antwort nach STOP und neuem Abgleich gesperrt', flush=True)
    # Beide Vorabfragen liefern noch den alten Stand. Der abschliessende Datenbankabruf bleibt echt.
    p.evaluate("""()=>{
      const rpc=ahSyncRpc;
      window.restoreDraftRpc=()=>{ahSyncRpc=rpc;delete window.restoreDraftRpc};
      window.finalChecks=0;
      ahSyncRpc=async(name,args)=>{
        if(name==='ah_sales_read')return {};
        if(name==='ah_contact_manage'&&args?.p_data?.draftCheck)window.finalChecks++;
        return rpc(name,args);
      };
    }""")
    try:
        mail.click()
        expect(mail).to_be_enabled()
        expect(p.locator('#app-toast')).to_contain_text('gesperrt')
        assert p.evaluate('finalChecks>0 && drafts.length===2 && !db.rechnungen[0].sent_log.length')
    finally:
        p.evaluate('restoreDraftRpc()')
    mail.click()
    expect(mail).to_be_enabled()
    expect(p.locator('#app-toast')).to_contain_text('gesperrt')
    p.evaluate("showPage('rechnungen')")
    p.locator('#page-rechnungen [data-ri-action=more]').first.click()
    p.locator('#ri-actions .ri-reminder summary').click()
    p.locator('#ri-actions [data-draft-channel="wa"]').click()
    expect(p.locator('#ri-actions [data-draft-channel="wa"]')).to_be_enabled()
    p.locator('#ri-actions .ri-close').click()
    p.evaluate("GARAGE.wallee_payment_link='https://example.invalid/pay';walleeZahlungslink(db.rechnungen[0].id)")
    pay = p.locator('#wallee-overlay [data-draft-channel="mail"]')
    pay.click()
    expect(pay).to_be_enabled()
    assert p.evaluate("drafts.length===2 && !db.rechnungen[0].sent_log.length")
    p.evaluate("closeWalleeOverlay();printEinlagerungsschein(1)")
    receipt.click()
    expect(receipt).to_be_enabled()
    expect(p.locator('#app-toast')).to_contain_text('gesperrt')
    assert p.evaluate("drafts.length===2")
    p.locator('#btn-els-close').click()
    p.evaluate("showKundeDetail(1)")
    for area in ('#kunde-detail-header .kd-contacts','#kd-info','#kunden-tbody'):
        if area=='#kd-info':
            p.locator('#kd-show-info').click()
        if area=='#kunden-tbody':
            p.evaluate("showPage('kunden')")
            p.locator('#search-kunden').fill(p.evaluate("db.kunden.find(k=>k.id===1).nachname"))
        target = p.locator(area)
        expect(target.locator(direct)).to_have_count(0)
        buttons = target.locator('[data-customer="1"][data-source-field]')
        expect(buttons).to_have_count(3 if area=='#kd-info' else 2)
        for button in buttons.all():
            button.click()
            expect(button).to_be_enabled()
            expect(p.locator('#app-toast')).to_contain_text('gesperrt')
            assert p.evaluate("drafts.length===2 && !db.rechnungen[0].sent_log.length")
    print('Karte, Liste, Einlagerungsschein, Debitoren, Mahnung und Zahlungslink bei STOP ohne Versand oder Versandvermerk geprüft', flush=True)


root = Path(__file__).resolve().parents[1]
webkit = os.getenv('CUSTOMER_QUALITY_WEBKIT') == '1'
print('Kundenformular und Rechnungsentwürfe ·', 'WebKit' if webkit else 'Chromium', flush=True)
server = subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
errors, external = [], []
try:
    base = 'http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])+'/'
    seed = json.load(urllib.request.urlopen(base+'__test/seed'))
    sdk = observe_customer_rpc(urllib.request.urlopen(base+'__test/sdk.js').read())
    html = urllib.request.urlopen(base).read().decode().replace('else window.location.href=url;', 'else window.drafts.push(url);')
    data = seed['data']
    data['kunden'][0].update(mobile='079 000 00 00',email='kontakt@example.test',emailRechnung='fibu@example.test',
        strasse='Testweg',plz='4000',ort='Basel')
    data['kunden'].append(dict(id=2,kundenArt='privat',vorname='Lea',nachname='Altwert',
                               emailRechnung='alt@',mobile='+41 0044 7700 900000'))
    data['_c']['k'] = 2
    req = urllib.request.Request(base+'__test/rpc',headers={'content-type':'application/json','x-test-user':seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import',args=dict(p_data=data,p_request_id=str(uuid4())))).encode())
    assert not json.load(urllib.request.urlopen(req)).get('error')

    def isolate(route):
        url = route.request.url
        if url==base:
            return route.fulfill(status=200,content_type='text/html',body=html)
        if url.startswith(base):
            return route.continue_()
        if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript',body=sdk)
        if route.request.resource_type in ('xhr','fetch','document'):
            external.append(url)
        route.abort()

    with sync_playwright() as pw:
        browser = (pw.webkit.launch(executable_path=os.getenv('WEBKIT_PATH')) if webkit else
                   pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox']))
        for width in (1440,768,390):
            ctx = browser.new_context(viewport={'width':width,'height':844},locale='de-CH',timezone_id='Europe/Zurich',
                is_mobile=width<500,has_touch=width<500,service_workers='block')
            ctx.add_init_script('sessionStorage.setItem("test-user",'+json.dumps(seed['users']['admin'])+');')
            ctx.route('**/*',isolate)
            page = ctx.new_page()
            page.on('pageerror',lambda error:errors.append(str(error)))
            page.set_default_timeout(10000)
            page.goto(base)
            page.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready && !!AH_SYNC.channel")
            customer_form(page,width)
            if width==390:
                drafts(page)
            wait_customer_rpc(page)
            ctx.close()
        browser.close()
    assert not errors,errors
    assert not external,external
finally:
    server.terminate()
    server.wait(timeout=10)

# Die Auftragsprüfung installiert beide Engines. Je Durchgang mit frischen Testdaten starten.
if os.getenv('GITHUB_ACTIONS') == 'true' and not webkit:
    subprocess.run([sys.executable, __file__], cwd=root, check=True,
                   env={**os.environ, 'CUSTOMER_QUALITY_WEBKIT':'1'})
