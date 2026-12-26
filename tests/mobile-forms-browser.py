"""Alltagsformulare über einer bereits offenen simulierten Bildschirmtastatur.

Eine lokale Testgarage, gesperrte Fremdanfragen, keine Speicherung/Belegausgabe.
AH_MOBILE_BASELINE=1 hält den Ausgangszustand fest; echte Geräte bleiben offen.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import urllib.request

from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('AH_TEST_REPO_ROOT') or Path(__file__).resolve().parents[1]).resolve()
baseline = os.environ.get('AH_MOBILE_BASELINE') == '1'
artifacts = Path(os.environ.get('TEST_ARTIFACT_DIR') or root / 'test-results/mobile-forms')
artifacts.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
    env={**os.environ, 'AH_TEST_MODES': '1'}, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
errors, results = [], []
ready = """AH_SYNC.phase==='ready' && ahShared.ready && !!AH_SYNC.channel &&
 !AH_SYNC.pump && !AH_SYNC.outbox.length && !AH_SYNC.error && !AH_SYNC.conflict"""
geometry = """selector=>{
 const f=document.querySelector(selector),v=visualViewport,r=f.getBoundingClientRect();
 const root=f.closest('[data-mobile-form],.modal-overlay,dialog');
 const pane=f.closest('.modal-body,.fa-body,.ahs-body')||root;
 const p=pane.getBoundingClientRect();
 const footer=root.querySelector('.modal-actions,footer'),b=footer?.getBoundingClientRect();
 return {active:f===document.activeElement,top:r.top,bottom:r.bottom,paneTop:p.top,paneBottom:p.bottom,
   visible:r.top>=Math.max(v.offsetTop,p.top)-1&&r.bottom<=Math.min(v.offsetTop+v.height,p.bottom)-1,
   footerVisible:!b||b.top>=v.offsetTop-1&&b.bottom<=v.offsetTop+v.height+1,
   pageScroll:scrollY,overflow:root.scrollWidth>root.clientWidth+1};
}"""
try:
    first = server.stdout.readline()
    if not first:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(first)['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),
            args=['--no-sandbox', '--disable-background-networking'])
        context = browser.new_context(viewport={'width': 390, 'height': 844}, locale='de-CH',
            timezone_id='Europe/Zurich', has_touch=True, is_mobile=True, reduced_motion='reduce',
            service_workers='block')
        context.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(fixture['users']['admin']) + ");")

        def local(route):
            if route.request.url.startswith(base + '/'):
                return route.continue_()
            if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                return route.fulfill(content_type='text/javascript', body=sdk)
            return route.abort()

        context.route('**/*', local)
        p = context.new_page()
        p.set_default_timeout(10000)
        p.on('pageerror', lambda error: errors.append(str(error)))
        p.goto(base, wait_until='load')
        p.wait_for_function(ready)
        p.evaluate("""async()=>{
          Object.assign(db.kunden[0],{vorname:'Mara',nachname:'Muster',mobile:'079 000 00 00',email:'mara@example.test'});
          Object.assign(db.fahrzeuge[0],{marke:'Testmarke',modell:'Testwagen',kennzeichen:'BL990001'});
          Object.assign(db.auftraege[0],{beschreibung:'Synthetische Kontrolle',status:'geplant',
            material:[],positionen:[],diverses:[],checkliste:[],notizen:''});
          if(saveDb()===false)throw Error('Lokale Beispielfixture nicht gespeichert');await ahSyncFlush();
        }""")
        p.wait_for_function(ready)
        original = p.evaluate("async()=>JSON.stringify((await ahSyncRpc('ah_workshop_snapshot',{})).data)")

        def keyboard(height=358, top=94):
            p.evaluate("""v=>{
              Object.defineProperties(visualViewport,{height:{value:v.height,configurable:true},
                offsetTop:{value:v.top,configurable:true}});
              visualViewport.dispatchEvent(new Event('resize'));
              visualViewport.dispatchEvent(new Event('scroll'));
            }""", {'height': height, 'top': top})

        def reset_keyboard():
            p.evaluate("""()=>{
              delete visualViewport.height;delete visualViewport.offsetTop;
              visualViewport.dispatchEvent(new Event('resize'));
            }""")

        def field_check(name, selector, first=False):
            field = p.locator(selector)
            field.evaluate('e=>e.focus({preventScroll:true})')
            if not baseline:
                try:
                    p.wait_for_function("""selector=>{
                      const f=document.querySelector(selector),r=f.getBoundingClientRect(),v=visualViewport;
                      const pane=f.closest('.modal-body,.fa-body,.ahs-body')||f.closest('dialog');
                      const b=pane.getBoundingClientRect();
                      const root=f.closest('[data-mobile-form],.modal-overlay,dialog');
                      const footer=root.querySelector('.modal-actions,footer')?.getBoundingClientRect();
                      return document.activeElement===f&&r.top>=Math.max(v.offsetTop,b.top)-1&&
                        r.bottom<=Math.min(v.offsetTop+v.height,b.bottom)+1&&
                        (!footer||footer.top>=v.offsetTop-1&&footer.bottom<=v.offsetTop+v.height+1);
                    }""", arg=selector)
                except Exception:
                    results.append({'name': name, 'width': p.viewport_size['width'], **p.evaluate(geometry, selector)})
                    p.screenshot(path=str(artifacts / (name + '-failure.png')), animations='disabled')
                    raise
            else:
                p.evaluate('()=>new Promise(requestAnimationFrame)')
            data = p.evaluate(geometry, selector)
            results.append({'name': name, 'width': p.viewport_size['width'], **data})
            if not baseline:
                assert data['active'] and data['visible'] and data['footerVisible'] and not data['overflow'], data
            if first:
                p.screenshot(path=str(artifacts / (name + '.png')), animations='disabled')

        cases = [
            ('kunde', "openModal('kunde',1)", '#k-bemerkungen', '#k-email'),
            ('fahrzeug', "openModal('fahrzeug',1)", '#f-bemerkungen', '#f-kennzeichen'),
            ('auftrag', "openModal('auftrag',1)", '#a-beschreibung', '#a-ankunft'),
            ('offerte', "openModal('auftrag',1);el('a-status').value='offerte';ahFormDetails.sync('auftrag')", '#a-beschreibung', '#a-beschreibung'),
            ('reifen', 'openRlModal()', '#rl-bem', '#rl-kunde-search'),
            ('rechnung', "openModal('rechnung')", '#modal-rechnung [id^=pdesc-]', '#r-auftrag-search'),
        ]
        for width in (320, 390):
            p.set_viewport_size({'width': width, 'height': 844})
            for name, opening, first_field, next_field in cases:
                reset_keyboard()
                p.evaluate(opening)
                # Bereits offene Tastatur: der nächste Fokus löst kein
                # resize aus. Die Eingabe liegt absichtlich weit unten.
                keyboard()
                field_check(name + '-open', first_field, width == 390)
                field = p.locator(first_field)
                value = 'Entwurf ' + name
                field.fill(value)
                if name == 'kunde' and width == 390:
                    assert p.evaluate("""async()=>{
                      await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);
                      const pane=el('modal-kunde').querySelector('.modal-body');pane.scrollTop=0;
                      const before=pane.scrollTop,unrelated=document.createElement('div');
                      document.body.append(unrelated);unrelated.textContent='Lokaler Hintergrundabgleich';
                      await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);
                      const same=pane.scrollTop===before;unrelated.remove();return same;
                    }"""), 'Ein Hintergrundabgleich darf bewusstes Scrollen nicht zurücksetzen'
                field_check(name + '-switch', next_field)
                keyboard(412, 32)
                field_check(name + '-return', first_field)
                expect(field).to_have_value(value)
                reset_keyboard()
                if name == 'reifen':
                    p.evaluate("el('modal-reifenlager').classList.remove('open')")
                else:
                    p.evaluate("type=>closeModal(type)", 'auftrag' if name == 'offerte' else name)
        reset_keyboard()
        p.set_viewport_size({'width': 390, 'height': 844})
        p.evaluate('ahSheet.open(1)')
        sheet = p.locator('#ah-sheet')
        expect(sheet).to_be_visible()
        sheet.locator('.ahs-body').evaluate('e=>e.scrollTop=80')
        keyboard()
        if not baseline:
            p.wait_for_function("document.querySelector('#ah-sheet').getBoundingClientRect().bottom<=visualViewport.offsetTop+visualViewport.height+1")
        p.evaluate('ahIntake.open(1)')
        expect(p.locator('#fa-dialog')).to_be_visible()
        field_check('annahme-child', '#fa-dialog [name=wishes]', True)
        p.locator('#fa-dialog [name=wishes]').fill('Ungespeicherter Wunsch')
        keyboard(412, 32)
        field_check('annahme-child-return', '#fa-dialog [name=wishes]')
        expect(p.locator('#fa-dialog [name=wishes]')).to_have_value('Ungespeicherter Wunsch')
        p.evaluate('ahIntake.close(true)')
        if p.locator('#fa-dialog').is_visible():
            p.evaluate("document.querySelector('#fa-dialog').close()")
        assert sheet.is_visible()
        p.evaluate('ahSheet.close()')
        reset_keyboard()

        # Die gleiche Formularstruktur auf dem PC darf keine mobile
        # Höhenbegrenzung oder verschobene Fensterposition behalten.
        p.set_viewport_size({'width': 1440, 'height': 1000})
        p.evaluate("openModal('kunde',1)")
        expect(p.locator('#modal-kunde')).to_be_visible()
        if not baseline:
            assert p.locator('#modal-kunde').get_attribute('data-mobile-form') is None
        assert p.locator('#modal-kunde .modal').evaluate('e=>e.getBoundingClientRect().width') > 450
        assert p.evaluate("async()=>JSON.stringify((await ahSyncRpc('ah_workshop_snapshot',{})).data)") == original
        assert not errors, errors
        browser.close()
        print('OK · lokale Alltagsformulare, Tastaturwechsel, Entwürfe, Kinddialog und Desktop')
finally:
    (artifacts / 'manifest.json').write_text(json.dumps({'baseline': baseline, 'results': results,
        'realDevice': False, 'limitations': ['VisualViewport und Tastaturfläche simuliert; kein echter iPhone-Test.'],
        'errors': errors}, ensure_ascii=False, indent=2) + '\n')
    server.terminate()
    server.wait(timeout=15)
