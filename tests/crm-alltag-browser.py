"""Reproduzierbare CRM-Ansichten und Bedieninventar mit ausschliesslich lokalen Beispieldaten.

TEST_ARTIFACT_DIR wählt den Ausgabeordner. AH_TEST_INDEX_PATH kann eine lokale
Ausgangsfassung von index.html wählen. Die Messungen sind Browserbeobachtungen,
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

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
artifacts = Path(os.environ.get('TEST_ARTIFACT_DIR', str(root / 'test-results/crm-alltag/current')))
artifacts.mkdir(parents=True, exist_ok=True)
index = Path(os.environ.get('AH_TEST_INDEX_PATH', str(root / 'index.html'))).resolve()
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
          Object.assign(jobs[3],{beschreibung:'Diagnose abgeschlossen',ankunft:'14:00',status:'fertig'});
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

                capture('heute', '#page-dashboard', '[data-at-job],.cd-card')
                page.evaluate("showPage('auftraege')")
                capture('auftraege', '#page-auftraege', '#auftraege-tbody [data-job]')
                page.locator('#auftraege-tbody [data-job="1"] .ao-main').click()
                capture('auftragsdetails', '#ah-sheet', '.ahs-status,.ahs-body,.ahs-section')
                page.locator('#ah-sheet [data-sheet="close"]').click()
                page.evaluate("stOpenFor(1,1,isoDate(2))")
                page.locator('#st-work').fill('Radwechsel')
                page.evaluate("el('st-content').scrollTop=0;document.activeElement?.blur()")
                capture('schnelltermin', '#schnelltermin-overlay', '#st-work')
                if width <= 390:
                    # Ein verkleinerter sichtbarer Bereich simuliert nur die Tastaturfläche.
                    # Playwright erzeugt damit keine echte iOS-Bildschirmtastatur.
                    page.set_viewport_size({'width': width, 'height': 420})
                    page.locator('#st-work').focus()
                    page.evaluate("stFitScreen();el('st-work').scrollIntoView({block:'nearest'})")
                    capture('schnelltermin-tastaturflaeche', '#schnelltermin-overlay', '#st-work',
                            keyboardSimulation=True, realKeyboard=False)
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
        'measurements': measurements
    }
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
