"""Lokales PostgreSQL, alle externen Verbindungen gesperrt.

AH_TEST_EMPTY_SETUP=1 prüft alternativ den Start ohne Übernahmen und den Benutzerwechsel im selben Tab.
"""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE,
                          text=True, env={**os.environ, 'AH_TEST_MODES': '1'})
shots = os.environ.get('TEST_ARTIFACT_DIR')
errors, external = [], []
ready = """typeof AH_SYNC!=='undefined' && AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length &&
    !AH_SYNC.pump && !AH_SYNC.storageError && !AH_SYNC.error && !AH_SYNC.conflict &&
    (CURRENT_PROFILE.rolle!=='admin' || ahBills.revision>=0 && !ahBills.busy && !ahBills.pending())"""
test_garage = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
categories = ('company', 'rates', 'hours', 'templates', 'display')


def session(user, width, height, context=None):
    if context is None:
        context = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH',
                                      timezone_id='Europe/Zurich', is_mobile=width<1000, has_touch=width<1000,
                                      reduced_motion='reduce', service_workers='block')
        context.add_init_script("""
            if(!sessionStorage.getItem('test-user'))sessionStorage.setItem('test-user',""" + json.dumps(users[user]) + """);
            if(!localStorage.getItem('ah_fzdetail')){
                localStorage.setItem('ah_ocr_key','Nur-Test-Schlüssel');
                localStorage.setItem('ah_fzdetail',JSON.stringify({1:{memo:'Nur-Test-Notiz'}}));
                localStorage.setItem('autohelfer_v4',JSON.stringify({kunden:[{id:55,nachname:'Altbestand'}],
                    auftraege:[],fahrzeuge:[],rechnungen:[],_c:{k:55,f:0,a:0}}));
            }
            window.open=()=>{throw Error('Unerwarteter externer Aufruf')};
        """)

        def local_only(route):
            url = route.request.url
            if url.startswith(base+'/'):
                return route.continue_()
            if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                return route.fulfill(content_type='text/javascript', body=sdk)
            if route.request.method!='GET' or route.request.resource_type in ('xhr', 'fetch', 'document'):
                external.append(url)
            return route.abort()

        context.route('**/*', local_only)
    page = context.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(12000)
    page.goto(base)
    if user=='other':
        page.get_by_role('button', name='Mit leerem gemeinsamen Bestand starten', exact=True).click()
    page.wait_for_function(ready)
    return page


def press(node):
    if node.page.viewport_size['width']<1000:
        node.tap()
    else:
        node.click()


def assert_mode(page, label):
    badge = page.locator('#m51-badge')
    expect(badge).to_contain_text(label,timeout=12000)
    expect(badge).to_be_visible()
    page.wait_for_function(ready)
    return page.evaluate("""()=>{
        if(AH_SYNC.garage!==CURRENT_PROFILE.garage_id||ahStorage.garage!==AH_SYNC.garage||
           CURRENT_USER.id!==AH_SYNC.actor||CURRENT_PROFILE.id!==CURRENT_USER.id)throw Error('Inkonsistenter Arbeitsbereich');
        return {garage:AH_SYNC.garage,role:CURRENT_PROFILE.rolle,actor:AH_SYNC.actor,legacy:ahStorage.legacy,
                cache:ahSyncCacheKey(),outbox:ahSyncOutboxKey(),prefix:ahStorage.prefix};
    }""")


def check_layout(page, view, dialog=False):
    target = page.locator('#m51-dialog' if dialog else '#m51-badge')
    expect(target).to_be_visible()
    problems = target.evaluate("""(node,dialog)=>{
        const issues=[];
        for(const el of [node,...node.querySelectorAll('button, input, select, label')]){
            const r=el.getBoundingClientRect();
            if(!r.width||!r.height)continue;
            if(r.left< -1||r.right>innerWidth+1||(el===node&&(r.top< -1||r.bottom>innerHeight+1))||
                (el.clientWidth&&el.scrollWidth>el.clientWidth+2))
                issues.push([el.id||el.name||el.tagName,el.scrollWidth,el.clientWidth,r.toJSON()]);
            if(!dialog&&el===node&&!node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))
                issues.push('Modusschalter verdeckt');
        }
        return issues;
    }""",dialog)
    if shots:
        path=Path(shots)/f'operation-{view}-{page.viewport_size["width"]}.png'
        path.parent.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=str(path),animations='disabled')
    assert not problems, (view,page.viewport_size,problems)


def modal(page):
    press(page.locator('#m51-badge'))
    box=page.locator('#m51-dialog')
    expect(box).to_be_visible()
    return box


def select(page, mode):
    with page.expect_navigation(wait_until='domcontentloaded'):
        press(page.locator('#m51-switch'))
    return assert_mode(page,mode)


def seed_settings(page):
    page.evaluate("""async()=>{
        GARAGE={...GARAGE,name:'Werkstatt Aare',stundenansatz:183,iban:'Nur-Test-IBAN',
          wallee_space_id:'Nur-Test-Wallee',auswahl:'Nur-Test-Zusatzfeld',
          logo:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='};
        FIRMA={...FIRMA,name:'Werkstatt Aare',iban:'Nur-Test-IBAN',bank:'Nur-Test-Bank'};
        saveGarage(GARAGE);
        saveFirma(FIRMA);
        db.verbrauchsmaterial=[{id:42,bezeichnung:'Kühlerfrostschutz',preis:22,vermerk:'Nur-Test-Produkt'}];
        db.vorlagen=[{id:91,name:'Sichtkontrolle',beschreibung:'Kontrolle',
            punkte:[{text:'Ölstand prüfen',erledigt:true,kunde:'Nur-Test-Kunde'}]}];
        await ahSyncCacheApp();
        const config={'Pascal Runser':{tage:{1:8,2:7,3:6,4:8,5:5,6:0},produktivitaet:88}};
        if(!await saveMechKap(config,ahShared.rev('capacity')))throw Error('Kapazität');
        ahStorage.setItem('ah_ocr_key','Nur-Test-Schlüssel');
        ahStorage.setItem('ah_fzdetail',JSON.stringify({1:{memo:'Nur-Test-Notiz'}}));
        localStorage.setItem('autohelfer:dashboard:v1:'+AH_SYNC.garage+':'+AH_SYNC.actor,
          JSON.stringify({order:['week','work','orders','cash','waiting','calls','list','bday','approvals'],
                          off:['cash'],sizes:{week:'full'},extra:'Nur-Test-Zusatzfeld'}));
        showPage('dashboard');
    }""")
    page.wait_for_function(ready)


def put_knowledge(page, mark):
    page.evaluate("""async mark=>{
        const garageId=AH_SYNC.garage;
        const date=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Zurich'});
        const memory={version:1,garageId,entries:[{id:ahSyncUuid(),type:'goal',area:'all',text:mark,due:'',done:false,confirmedOn:date}]};
        const history={version:1,garageId,rows:[{kind:'work',target:'auftrag:1',group:'arbeit',value:60,n:8,
            due:date,label:mark,base:60,adjustedBy:0,at:date}]};
        const feedback={version:1,garageId,entries:[{id:'work:1',area:'work',state:'corrected',correction:mark,numeric:70,on:date}]};
        for(const [key,data] of [['chief.memory',memory],['learn.history',history],['learn.feedback',feedback]]){
            const saved=await ahSyncRpc('ah_sales_save',{p_key:'a:'+key,p_rev:0,p_data:data});
            if(saved.rev!==1)throw Error('Falsche Revision');
        }
    }""", mark)


def records(page):
    return page.evaluate("""async()=>{
        await ahSyncRefresh();
        const server=await ahSyncRpc('ah_workshop_snapshot');
        return {customers:db.kunden.map(k=>k.nachname),orders:db.auftraege.length,vehicles:db.fahrzeuge.length,
          people:loadMitarbeiter().length,invoices:db.rechnungen.length,serverCustomers:server.data.kunden.map(k=>k.nachname),
          sales:await ahSyncRpc('ah_sales_read'),materials:db.verbrauchsmaterial,templates:db.vorlagen,
          tires:loadReifenlager(),team:ahShared.get('team'),capacity:loadMechKap(),
          key:ahStorage.getItem('ah_ocr_key'),details:ahStorage.getItem('ah_fzdetail')};
    }""")


def check_settings(page):
    cfg=page.evaluate("""()=>({g:GARAGE,f:FIRMA,body:m51.setupData(),
        layout:JSON.parse(localStorage.getItem('autohelfer:dashboard:v1:'+AH_SYNC.garage+':'+AH_SYNC.actor)),
        hours:mechKapDefault(),materials:db.verbrauchsmaterial,templates:db.vorlagen})""")
    text=json.dumps(cfg,ensure_ascii=False)
    for secret in ['Nur-Test-', 'Pascal Runser', 'Sandra', 'Altbestand']:
        assert secret not in text, secret
    assert cfg['g']['name']=='Werkstatt Aare' and cfg['f']['name']=='Werkstatt Aare'
    assert cfg['g']['stundenansatz']==183 and cfg['g']['logo'].startswith('data:image/png;base64,')
    assert cfg['hours']['tage']['3']==6 and cfg['hours']['produktivitaet']==80
    assert cfg['layout']['order'][0]=='week' and cfg['layout']['off']==['cash']
    assert cfg['layout']['sizes']['week']=='full'
    assert cfg['materials'][0]['bezeichnung']=='Kühlerfrostschutz' and cfg['materials'][0]['id']!=42
    assert cfg['templates'][0]['name']=='Sichtkontrolle' and cfg['templates'][0]['id']!=91
    assert cfg['templates'][0]['punkte'][0]=={'text':'Ölstand prüfen'}


def wizard_cancel(page):
    current=assert_mode(page,'Testbetrieb')
    assert current['garage']==test_garage and current['role']=='admin' and current['legacy']
    assert current['actor']==users['admin']
    check_layout(page,'test')
    box=modal(page)
    for field in (*categories,'confirm'):
        expect(box.locator('[name='+field+']')).not_to_be_checked()
    expect(box.locator('#m51-switch')).to_be_disabled()
    check_layout(page,'auswahl',True)
    page.set_viewport_size(dict(width=320,height=568))
    check_layout(page,'auswahl',True)
    page.set_viewport_size(dict(width=390,height=844))
    box.locator('[name=confirm]').check()
    expect(box.locator('#m51-switch')).to_be_enabled()
    box.locator('[name=company]').check()
    expect(box.locator('[name=confirm]')).not_to_be_checked()
    expect(box.locator('#m51-switch')).to_be_disabled()
    press(page.locator('#m51-cancel'))
    expect(box).not_to_be_visible()
    assert assert_mode(page,'Testbetrieb')==current
    return current


def start_live(page):
    form=modal(page)
    for field in categories:
        option=form.locator(f'[name={field}]')
        expect(option).not_to_be_checked()
        option.check()
    expect(form.locator('[name=confirm]')).not_to_be_checked()
    form.locator('[name=confirm]').check()
    # Einen noch laufenden Datenabgleich abwarten. Das Fenster darf nicht die Garage wechseln.
    page.evaluate("AH_SYNC.timeBusy=true")
    press(page.locator('#m51-switch'))
    expect(form.locator('#m51-warning')).to_contain_text('Datenabgleich')
    page.evaluate("AH_SYNC.timeBusy=false")
    cfg=select(page,'Echtbetrieb')
    assert cfg['role']=='admin' and cfg['actor']==users['admin'] and not cfg['legacy']
    assert cfg['garage'].startswith('live-')
    check_layout(page,'live')
    return cfg


def go(page, mode):
    form=modal(page)
    for field in categories:
        expect(form.locator(f'[name={field}]')).not_to_be_visible()
    return select(page,mode)


def summary(page):
    return page.evaluate("""()=>({customers:db.kunden.map(k=>k.nachname),staff:loadMitarbeiter().length,
                                 cars:db.fahrzeuge.length,work:db.auftraege.length})""")


def empty_setup(page):
    def check_empty():
        data=records(page)
        # Diese eingebaute Checkliste gibt es auch bei einer komplett neuen Garage.
        assert all(v['name']=='Fahrzeugannahme Standard' for v in data.pop('templates',[]))
        assert not any(data.values()),data
        assert page.evaluate("m51.setupData()")=={}
        assert page.evaluate("GARAGE.name==='' && FIRMA.name==='' && GARAGE.stundenansatz!==183")

    seed_settings(page)
    put_knowledge(page,'Nur-Test-Lernstand')
    before=records(page)
    assert before['key']=='Nur-Test-Schlüssel'
    before['key']=None  # Beim erneuten Verbinden wird nur dieser alte Zugang entfernt.
    test=wizard_cancel(page)
    form=modal(page)
    form.locator('[name=confirm]').check()
    live=select(page,'Echtbetrieb')
    check_empty()
    expect(page.locator('#m51-intelligence')).to_have_text('Echt')
    for name in ('kunden','fahrzeuge','auftraege','reifenlager','rechnungen'):
        page.evaluate('name=>showPage(name)',name)
        assert 'Meier' not in page.locator('body').inner_text()
        expect(page.locator('#m51-badge')).to_be_visible()
        check_empty()
    page.evaluate("id=>sessionStorage.setItem('test-user',id)",users['pascal'])
    page.reload()
    assert assert_mode(page,'Testbetrieb')['role']=='mechaniker'
    expect(page.locator('#m51-badge')).to_be_disabled()
    expect(page.locator('#m51-intelligence')).to_have_text('Test')
    page.evaluate("id=>sessionStorage.setItem('test-user',id)",users['admin'])
    page.reload()
    assert assert_mode(page,'Echtbetrieb')==live
    check_empty()
    assert go(page,'Testbetrieb')==test
    assert records(page)==before
    print('Start ohne Übernahme und Benutzerwechsel im selben Tab geprüft.',flush=True)


def separate(page):
    seed_settings(page)
    put_knowledge(page,'Nur-Test-Lernstand')
    before=records(page)
    assert before['key']=='Nur-Test-Schlüssel'
    before['key']=None  # Beim erneuten Verbinden wird nur dieser alte Zugang entfernt.
    assert before['customers']==before['serverCustomers']==['Meier'] and before['orders']==4
    assert len(before['sales'])==3 and before['people']==3
    test=wizard_cancel(page)
    # Zweiter Tab mit demselben Login bleibt im Testbetrieb, auch bei gleichzeitigem Wechsel.
    parallel=session('admin',390,844,page.context)
    assert assert_mode(parallel,'Testbetrieb')==test
    second=modal(parallel)
    second.locator('[name=confirm]').check()
    page.bring_to_front()
    live=start_live(page)
    for key in ['garage','cache','prefix','outbox']:
        assert live[key]!=test[key],key
    check_settings(page)
    blank=records(page)
    assert not any(blank[k] for k in ['people','customers','orders','vehicles','invoices','serverCustomers',
                                        'sales','tires','team','capacity','key','details']),blank
    assert not page.evaluate("ahStorage.getItem('autohelfer_v4')||ahStorage.getItem('ah_mitarbeiter')")
    # Der inzwischen veraltete Einrichtungsdialog darf die erste Auswahl nicht überschreiben.
    parallel.bring_to_front()
    press(parallel.locator('#m51-switch'))
    expect(second.locator('#m51-warning')).to_contain_text('bereits eingerichtet')
    expect(second.locator('[name=confirm]')).not_to_be_visible()
    press(parallel.locator('#m51-cancel'))
    assert assert_mode(parallel,'Testbetrieb')==test
    assert records(parallel)['sales']==before['sales']
    page.bring_to_front()
    print('Übernahme, leere Garage und zwei getrennte Tabs geprüft.',flush=True)

    # Gleiche Schlüssel in beiden Garagen, getrennte Speicher für Filialdaten und Prognosen.
    put_knowledge(page,'Nur-Echt-Lernstand')
    page.evaluate("""async()=>{
        db.kunden.push({id:nextId('k'),vorname:'Prüfung',nachname:'Nur-Echt',firma:'',kundenArt:'privat',
                         email:'',telefon:'',mobile:''});
        if(!saveDb())throw Error('Kunde nicht gespeichert');
        await ahSyncFlush();
        GARAGE.stundenansatz=188;saveGarage(GARAGE);
        ahStorage.setItem('ah_ocr_key','Nur-Echt-Schlüssel');
    }""")
    page.wait_for_function(ready)
    saved=records(page)
    assert saved['customers']==saved['serverCustomers']==['Nur-Echt'] and len(saved['sales'])==3
    assert 'Nur-Test' not in json.dumps(saved)
    assert records(parallel)['customers']==before['customers']
    assert 'Nur-Echt' not in json.dumps(records(parallel))
    page.reload()
    assert assert_mode(page,'Echtbetrieb')==live
    assert saved['key']=='Nur-Echt-Schlüssel'
    saved['key']=None
    assert records(page)==saved
    assert page.evaluate('GARAGE.stundenansatz')==188
    assert go(page,'Testbetrieb')==test
    assert records(page)==before
    assert page.evaluate('GARAGE.stundenansatz')==183
    assert go(page,'Echtbetrieb')==live
    assert records(page)==saved
    assert page.evaluate('GARAGE.stundenansatz')==188
    parallel.close()
    print('Beide Wechsel, Reload, getrennte Änderungen und Lernstände geprüft.',flush=True)
    return live


def denied(page):
    attempted=[]
    reloaded=False

    # Das vorherige Dokument kann bis zur Navigation noch eine Verkaufsaktualisierung
    # auslösen. Ab dem neuen Hauptdokument zählen auch Anfragen vor der Profilantwort.
    def navigation(frame):
        nonlocal reloaded
        if frame==page.main_frame:
            reloaded=True

    def revoke(route):
        if not reloaded:
            return route.fallback()
        req=route.request.post_data_json
        if req['name']=='ah_operation_state':
            attempted.append('block')
            return route.fulfill(status=200,json={'data':None,'error':{'code':'42501','message':'AH_PROFILE_REQUIRED'}})
        attempted.append(req['name'])
        return route.fallback()

    page.on('framenavigated',navigation)
    page.route('**/__test/rpc',revoke)
    page.reload()
    page.remove_listener('framenavigated',navigation)
    assert reloaded
    expect(page.locator('#m51-recover')).to_be_visible()
    assert 'block' in attempted
    assert not any(name in attempted for name in ['ah_operation_rpc','ah_workshop_snapshot','ah_invoice_state'])
    assert not page.evaluate("!!AH_SYNC.garage || db.kunden.length>0")
    page.unroute('**/__test/rpc',revoke)
    press(page.locator('#m51-recover'))
    assert_mode(page,'Testbetrieb')
    assert summary(page)['customers']==['Meier']
    print('Bei fehlender Berechtigung keine automatische Umleitung von Zugriffen.',flush=True)


def intelligence_mode(page,label):
    press(page.locator('#aa-bubble:visible,#btn-assistent-bar:visible').first)
    badge=page.locator('#m51-intelligence')
    expect(badge).to_be_visible()
    expect(badge).to_have_text(label)
    expect(page.locator('#ix-home')).to_have_accessible_name('Intelligence · '+label+'betrieb')
    expect(page.locator('#ix-panel [data-ix=chief]')).to_be_visible()
    assert badge.evaluate("""node=>{
        const r=node.getBoundingClientRect(),s=document.getElementById('ah-speak').getBoundingClientRect();
        return r.left>=0 && r.right<=s.left && r.width>=node.scrollWidth-1 && r.bottom<=innerHeight;
    }"""),(label,page.viewport_size)
    press(page.locator('#aa-close'))
    expect(badge).not_to_be_visible()


def other_screens(live):
    for width,height,theme in [(320,568,'dark'),(390,844,'light'),(768,1024,'light'),(1440,900,'dark')]:
        pg=session('admin',width,height)
        pg.evaluate('value=>document.documentElement.dataset.theme=value',theme)
        assert_mode(pg,'Testbetrieb')
        check_layout(pg,'test')
        intelligence_mode(pg,'Test')
        modal(pg)
        check_layout(pg,'erneut',True)
        assert select(pg,'Echtbetrieb')==live
        check_layout(pg,'live')
        intelligence_mode(pg,'Echt')
        check_settings(pg)
        assert summary(pg)['customers']==['Nur-Echt']
        assert 'Nur-Test' not in json.dumps(records(pg))
        assert 'Nur-Echt' in json.dumps(records(pg)['sales'])
        pg.context.close()
        print(f'Getrennte Anmeldung und Anzeige {width} × {height} geprüft.',flush=True)


def roles():
    page=session('pascal',390,844)
    cfg=assert_mode(page,'Testbetrieb')
    assert cfg['role']=='mechaniker' and cfg['garage']==test_garage
    expect(page.locator('#m51-badge')).to_be_disabled()
    assert summary(page)['customers']==['Meier']
    page.context.close()
    page=session('other',1440,900)
    expect(page.locator('#m51-badge')).to_be_hidden()
    assert not summary(page)['customers'] and not records(page)['sales']
    assert page.evaluate("CURRENT_PROFILE.rolle==='admin'&&CURRENT_USER.id===AH_SYNC.actor")
    page.context.close()
    print('Mechaniker und dritte Garage bleiben in ihrem bisherigen Bereich.',flush=True)


try:
    base='http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])
    users=json.load(urllib.request.urlopen(base+'/__test/seed'))['users']
    sdk=urllib.request.urlopen(base+'/__test/sdk.js').read()
    with sync_playwright() as pw:
        webkit=os.environ.get('WEBKIT_PATH')
        browser=pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
        owner=session('admin',390,844)
        empty=os.environ.get('AH_TEST_EMPTY_SETUP')=='1'
        if empty:
            empty_setup(owner)
        else:
            live_id=separate(owner)
            denied(owner)
        owner.context.close()
        if not empty:
            other_screens(live_id)
            roles()
        assert not errors,errors
        assert not external,external
        browser.close()
        print('Test- und Echtbetrieb getrennt. Keine Browserfehler oder externen Aktionen.')
finally:
    server.terminate()
    server.wait(timeout=6)
