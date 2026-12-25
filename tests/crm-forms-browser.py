"""Kunden-, Fahrzeug-, Offert- und Rechnungsdetails mit unveränderten Feldwerten und Bedieninventar mit ausschliesslich lokalen Beispieldaten.

TEST_ARTIFACT_DIR wählt den Ausgabeordner. Eine vorhandene lokale Baseline wird
mit derselben Fixture verglichen. Die Messungen sind Browserbeobachtungen,
keine Mitarbeiterzeiten und kein Nachweis eines echten iPhone-/iPad-Tests.
"""
import hashlib
import json
import os
import shutil
import subprocess
import urllib.request
from datetime import datetime
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
artifacts = Path(os.environ.get('TEST_ARTIFACT_DIR', str(root / 'test-results/crm-alltag/forms-step7/after')))
artifacts.mkdir(parents=True, exist_ok=True)
index = (root / 'index.html').resolve()
day = os.environ.get('AH_TEST_DAY', '2026-12-28')
datetime.strptime(day, '%Y-%m-%d')
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                          env={**os.environ, 'AH_TEST_MODES': '1', 'AH_TEST_INDEX_PATH': str(index)})
measurements = []
errors = []
blocked = set()
sizes = [(320, 800), (390, 844), (768, 1024), (1024, 768), (1440, 1000)]

inventory = """({surface,first})=>{
  const area=document.querySelector(surface);
  if(!area)throw Error('Fehlende Ansicht: '+surface);
  const rendered=e=>!!e.getClientRects().length&&e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  const onScreen=e=>{
    if(!rendered(e))return false;
    const r=e.getBoundingClientRect();
    if(r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth)return false;
    for(let p=e.parentElement;p;p=p.parentElement){
      const style=getComputedStyle(p),b=p.getBoundingClientRect();
      if(/auto|scroll|hidden|clip/.test(style.overflowY)&&
        (r.bottom<=b.top||r.top>=b.bottom))return false;
    }
    return true;
  };
  const label=e=>(e.getAttribute('aria-label')||e.labels?.[0]?.textContent||
    e.closest('label')?.textContent||e.textContent||e.getAttribute('title')||e.id)
    .replace(/\\s+/g,' ').trim();
  const buttons=[...area.querySelectorAll('button,[role=button],summary')].filter(rendered);
  const fields=[...area.querySelectorAll('input:not([type=hidden]),textarea,select')].filter(rendered);
  const firstRow=[...area.querySelectorAll(first)].find(rendered);
  const firstRect=firstRow?.getBoundingClientRect(),areaRect=area.getBoundingClientRect();
  return {
    renderedButtons:buttons.map(e=>({label:label(e),id:e.id||null,disabled:!!e.disabled,inViewport:onScreen(e)})),
    buttonsInViewport:buttons.filter(onScreen).length,
    renderedFields:fields.map(e=>({id:e.id||null,label:label(e),type:e.type||e.tagName.toLowerCase(),
      required:e.required===true,invalid:e.getAttribute('aria-invalid')==='true',inViewport:onScreen(e)})),
    browserRequiredFields:fields.filter(e=>e.required===true).map(label),
    firstRowTopPx:firstRect?Math.round(firstRect.top):null,
    spaceToFirstRowPx:firstRect?Math.round(firstRect.top-areaRect.top):null,
    firstRowInViewport:firstRow?onScreen(firstRow):false,
    horizontalOverflow:area.scrollWidth>area.clientWidth+1,
    viewport:{width:innerWidth,height:innerHeight,visualHeight:visualViewport?.height||innerHeight},
    focusedField:area.contains(document.activeElement)?document.activeElement.id||label(document.activeElement):null
  };
}"""

try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(line)['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     headless=True, args=['--no-sandbox'])

        def isolated_context(width, height):
            context = browser.new_context(viewport={'width': width, 'height': height}, locale='de-CH',
                                          timezone_id='Europe/Zurich', service_workers='block',
                                          has_touch=width <= 1024)
            context.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(fixture['users']['admin']) + ");")

            def local_only(route):
                url = route.request.url
                if url.startswith(base + '/'):
                    return route.continue_()
                if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    return route.fulfill(status=200, content_type='text/javascript', body=sdk)
                blocked.add(url.split('?', 1)[0])
                return route.abort()

            context.route('**/*', local_only)
            page = context.new_page()
            page.set_default_timeout(10000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.clock.install(time=datetime.fromisoformat(day + 'T09:00:00+01:00'))
            page.goto(base, wait_until='load')
            page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.pump")
            return context, page

        setup, page = isolated_context(1440, 1000)
        source = page.evaluate("""async()=>{
          Object.assign(db.kunden[0],{vorname:'Mara',nachname:'Muster',mobile:'079 000 00 00',
            email:'mara@example.test',strasse:'Beispielweg 4',plz:'4000',ort:'Beispielstadt'});
          const jobs=db.auftraege;
          for(const a of jobs){
            a.datum=isoDate(0);a.material=[];a.positionen=[];a.diverses=[];a.zeiterfassung=[];
            a.checkliste=[];a.mechNotizen='';a.notizen='';a.materialPlan={mode:'none',diagnosis:false,items:[]};
          }
          Object.assign(jobs[0],{beschreibung:'Service und Radwechsel',ankunft:'09:30',status:'geplant',
            materialPlan:{mode:'plan',diagnosis:false,items:[{name:'Ölfilter',qty:1,days:3}]}});
          Object.assign(jobs[1],{beschreibung:'Bremsen vorne ersetzen',ankunft:'10:30',status:'offen'});
          Object.assign(jobs[2],{beschreibung:'Service · Material und Ersatzwagen prüfen',datum:isoDate(1),
            ankunft:'08:00',status:'geplant',ersatzwagen:true,
            materialPlan:{mode:'plan',diagnosis:false,items:[{name:'Luftfilter',qty:1,days:2}]}});
          Object.assign(jobs[3],{beschreibung:'Offerte Bremsen vorne',datum:'',abholDatum:'',ankunft:'',abholung:'',status:'offerte',mechanikerName:'',geplantH:0});
          const tire={kundeId:1,fahrzeugId:1,status:'eingelagert',saison:'winter',umfang:'komplett',
            datumEin:isoDate(-20),pruefDatum:isoDate(-20),zustand:'ok',ptVL:5,ptVR:5,ptHL:5,ptHR:5};
          const tires=[{...tire,id:1,einlagerungsNr:'1001',regal:'A1'},
            {...tire,id:2,einlagerungsNr:'1002',regal:'A2',saison:'sommer'}];
          const input=structuredClone({kunden:db.kunden,fahrzeuge:db.fahrzeuge,auftraege:db.auftraege,reifen:tires});
          if(!saveDb())throw Error('Beispieldaten nicht gespeichert');
          await ahSyncFlush();
          if(!await saveReifenlager(tires))throw Error('Beispiellager nicht gespeichert');
          await ahShared.refresh();
          return input;
        }""")
        setup.close()

        for width, height in sizes:
            for theme in ('light', 'dark'):
                context, page = isolated_context(width, height)
                page.evaluate("theme=>{document.documentElement.dataset.theme=theme;showPage('dashboard');}", theme)

                def capture(view, surface, first, **extra):
                    page.locator(surface).wait_for(state='visible')
                    page.wait_for_timeout(120)
                    name = f'{view}-{width}-{theme}.png'
                    page.screenshot(path=str(artifacts / name), animations='disabled')
                    item = page.evaluate(inventory, {'surface': surface, 'first': first})
                    item.update(view=view, theme=theme, requestedWidth=width, requestedHeight=height,
                                screenshot=name, **extra)
                    measurements.append(item)

                for kind, identity, view, first in [('kunde',1,'kunde','#k-vorname'),('fahrzeug',1,'fahrzeug','#f-kennzeichen'),('auftrag',4,'offerte','#a-beschreibung'),('rechnung',None,'rechnung','#r-auftrag-search')]:
                    page.evaluate('args=>openModal(...args)', [kind, identity])
                    page.evaluate("kind=>document.querySelector('#modal-'+kind+' .modal-body').scrollTop=0",kind)
                    capture(view,'#modal-'+kind,first)
                    if width <= 390 and kind in ('kunde','fahrzeug'):
                        page.set_viewport_size({'width':width,'height':420})
                        page.locator(first).focus()
                        page.locator(first).scroll_into_view_if_needed()
                        capture(view+'-tastaturflaeche','#modal-'+kind,first,keyboardSimulation=True,realKeyboard=False)
                        page.set_viewport_size({'width':width,'height':height})
                    page.evaluate('kind=>closeModal(kind)',kind)
                context.close()
        context, page = isolated_context(390, 844)
        ready = "AH_SYNC.phase==='ready' && !AH_SYNC.outbox.length && !AH_SYNC.pump && !AH_SYNC.fetching && !AH_SYNC.error && !AH_SYNC.conflict"

        def settle():
            page.evaluate('ahSyncFlush()')
            page.wait_for_function(ready)

        def reveal(field):
            ids = field.evaluate("e=>{const r=[];for(let p=e.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS'&&!p.open)r.unshift(p.id);return r}")
            for identity in ids:
                assert identity, 'Bedienbare Details brauchen einen stabilen Bezug'
                page.locator('#'+identity+' > summary').click()

        def error_reveals(identity, details):
            if page.locator('#'+details).evaluate('e=>e.open'):
                page.locator('#'+details+' > summary').click()
            page.evaluate("id=>validateFields([{id,check:()=>false,msg:'Lokaler Prüffall: Angabe korrigieren'}])", identity)
            expect(page.locator('#'+identity)).to_be_visible()
            expect(page.locator('#'+details)).to_have_attribute('open', '')
            page.evaluate("id=>{const e=el(id);e.classList.remove('error');if(e.nextElementSibling?.classList.contains('field-error'))e.nextElementSibling.remove()}", identity)

        # Tatsächlicher Schreibweg: seltene Felder bleiben nach dem Einklappen
        # vollständig im gleichen Formular und werden nicht still zurückgesetzt.
        page.evaluate("openModal('kunde')")
        expect(page.locator('#k-extra-details')).not_to_have_attribute('open', '')
        page.locator('#k-vorname').fill('Lina')
        page.locator('#k-nachname').fill('Formularprobe')
        reveal(page.locator('#k-geburtsdatum'))
        page.locator('#k-geburtsdatum').fill('1991-02-14')
        page.locator('#k-email-rechnung').fill('rechnung@example.test')
        page.locator('#k-rabatt').fill('7')
        page.locator('#k-extra-details > summary').click()
        expect(page.locator('#k-extra-details > summary')).to_contain_text('7')
        page.locator('#btn-save-kunde').click()
        expect(page.locator('#modal-kunde')).to_be_hidden()
        settle()
        customer = page.evaluate("db.kunden.find(k=>k.nachname==='Formularprobe')")
        assert customer['geburtsdatum'] == '1991-02-14' and customer['emailRechnung'] == 'rechnung@example.test'
        assert float(customer['rabatt']) == 7
        page.evaluate("id=>openModal('kunde',id)", customer['id'])
        reveal(page.locator('#k-email-rechnung'))
        expect(page.locator('#k-email-rechnung')).to_have_value('rechnung@example.test')
        error_reveals('k-rabatt', 'k-extra-details')
        page.locator('#btn-close-kunde').click()

        page.evaluate("id=>openModal('fahrzeug',null,id)", customer['id'])
        expect(page.locator('#f-extra-details')).not_to_have_attribute('open', '')
        page.locator('#f-kennzeichen').fill('BL909991')
        page.locator('#f-marke').fill('Testmarke')
        page.locator('#f-modell').fill('Formularprobe')
        reveal(page.locator('#f-stammnummer'))
        page.locator('#f-stammnummer').fill('888.777.666')
        page.locator('#f-typengenehmigung').fill('1AA123')
        page.locator('#f-versicherung').fill('Synthetische Versicherung')
        page.locator('#f-extra-details > summary').click()
        page.locator('#btn-save-fahrzeug').click()
        expect(page.locator('#modal-fahrzeug')).to_be_hidden()
        settle()
        vehicle = page.evaluate("db.fahrzeuge.find(f=>f.kennzeichen==='BL909991')")
        assert vehicle['kundeId'] == customer['id'] and vehicle['stammnummer'] == '888.777.666'
        assert vehicle['typengenehmigung'] == '1AA123' and vehicle['versicherung'] == 'Synthetische Versicherung'
        page.evaluate("id=>openModal('fahrzeug',id)", vehicle['id'])
        error_reveals('f-typengenehmigung', 'f-extra-details')
        page.locator('#btn-close-fahrzeug').click()

        page.evaluate("id=>{window._ocrFahrzeugData={kennzeichen:'BL909992',marke:'Testmarke',modell:'Ausweisprobe',stammnummer:'111.222.333',typengenehmigung:'1BB456',versicherung:'Lokale OCR-Probe'};openModal('fahrzeug',null,id)}", customer['id'])
        expect(page.locator('#f-extra-details')).to_have_attribute('open', '')
        expect(page.locator('#f-stammnummer')).to_have_value('111.222.333')
        expect(page.locator('#f-typengenehmigung')).to_have_value('1BB456')
        page.locator('#btn-close-fahrzeug').click()

        page.evaluate("openModal('auftrag',4)")
        expect(page.locator('#ae-quote-planning')).not_to_have_attribute('open', '')
        expect(page.locator('#a-beschreibung')).to_be_visible()
        reveal(page.locator('#a-geplant'))
        page.locator('#a-geplant').select_option('0.75')
        page.locator('#ae-quote-planning > summary').click()
        page.locator('#btn-save-auftrag').click()
        expect(page.locator('#modal-auftrag')).to_be_hidden()
        settle()
        assert page.evaluate('db.auftraege.find(a=>a.id===4).geplantH') == 0.75
        page.evaluate("openModal('auftrag',4)")
        error_reveals('a-geplant', 'ae-quote-planning')
        page.locator('#a-status').select_option('geplant')
        expect(page.locator('#a-datum-btn')).to_be_visible()
        # Keine Terminbuchung ohne Datum: diese ungespeicherte Statusprobe verwerfen.
        page.evaluate("el('a-status').value='offerte';el('a-status').dispatchEvent(new Event('change',{bubbles:true}))")
        page.locator('#btn-close-auftrag').click()
        if page.locator('#modal-confirm.open').count():
            page.locator('#confirm-ok').click()
        expect(page.locator('#modal-auftrag')).to_be_hidden()

        bill_count = page.evaluate('db.rechnungen.length')
        page.evaluate("openModal('rechnung')")
        expect(page.locator('#r-extra-details')).not_to_have_attribute('open', '')
        expect(page.locator('#r-extra-details > summary')).to_contain_text('Ausstehend')
        reveal(page.locator('#r-mwst'))
        page.locator('#r-mwst').select_option('2.6')
        page.locator('#r-status').select_option('bezahlt')
        page.locator('#r-extra-details > summary').click()
        expect(page.locator('#r-extra-details > summary')).to_contain_text('2.6')
        expect(page.locator('#r-extra-details > summary')).to_contain_text('bezahlt')
        expect(page.locator('#r-datum')).to_be_visible()
        expect(page.locator('#t-total')).to_be_attached()
        error_reveals('r-mwst', 'r-extra-details')
        expect(page.locator('#r-status')).to_have_value('bezahlt')
        assert page.evaluate('db.rechnungen.length') == bill_count
        page.locator('#btn-close-rechnung').click()
        context.close()
        browser.close()
    report = {
        'testDateEuropeZurich': day,
        'indexSha256': hashlib.sha256(index.read_bytes()).hexdigest(),
        'fixtureSha256': hashlib.sha256(json.dumps(source, sort_keys=True).encode()).hexdigest(),
        'fixture': source,
        'method': 'Automatisierte Chromium-Browsergrössen mit Touchsimulation; externe Ressourcen blockiert.',
        'limits': [
            'Keine echten iPhone-/iPad-Geräte und keine echte Bildschirmtastatur.',
            'Navigation wird für identische Ausgangsansichten skriptgesteuert vorbereitet.',
            'Pflichtfelder erfassen die sichtbare HTML-required-Angabe; fachliche Speicherregeln können weitere Angaben verlangen.',
            'Mitarbeiterzeiten, Fehlbedienungen und benötigte Hilfe wurden nicht gemessen.'
        ],
        'blockedExternalResources': sorted(blocked),
        'pageErrors': errors,
        'measurements': measurements,
        'functionalChecks': ['Kunden-Zusatzangaben gespeichert und erneut geöffnet',
            'Fahrzeug-Zusatzangaben gespeichert; OCR und Fehler öffnen Details',
            'Undatierte Offerte behält bewusst gewählte Dauer; geplanter Auftrag zeigt Datum',
            'MwSt und Zahlungsstatus bleiben beim Einklappen erhalten; keine Rechnung ausgestellt']
    }
    baseline = root / 'test-results/crm-alltag/forms-step7/before/vergleich.json'
    report['baselineAvailable'] = baseline.is_file()
    if baseline.is_file():
        before = json.loads(baseline.read_text())
        assert before['fixtureSha256'] == report['fixtureSha256'], 'Vorher/Nachher braucht dieselben synthetischen Eingaben'
        report['baselineIndexSha256'] = before['indexSha256']
    assert not any(m['horizontalOverflow'] for m in measurements), 'Formularüberlauf in der Gerätesimulation'
    (artifacts / 'vergleich.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    assert not errors, errors
    print(f'OK · {len(measurements)} Ansichten, 5 Breiten, hell/dunkel; Bedieninventar in {artifacts / "vergleich.json"}')
finally:
    server.terminate()
    try:
        server.wait(timeout=10)
    except subprocess.TimeoutExpired:
        server.kill()
        server.wait(timeout=5)
