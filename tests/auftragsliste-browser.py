"""Auftragsübersicht mit lokaler Datenbank, synthetischen Terminen und gesperrtem Internetzugriff."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True,env={**os.environ,'AH_TEST_MODES':'1'})
errors = []
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    data = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),
                                     headless=True, args=['--no-sandbox'])
        context = browser.new_context(viewport={'width':1440,'height':920}, locale='de-CH',
                                      timezone_id='Europe/Zurich', service_workers='block')
        def isolate(route):
            url = route.request.url
            if url.startswith(base+'/'):
                return route.continue_()
            if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                return route.fulfill(status=200,content_type='text/javascript',body=sdk)
            return route.abort()
        context.route('**/*', isolate)
        context.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(data['users']['admin']) + ");")
        page = context.new_page()
        page.set_default_timeout(6000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base)
        page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.pump")
        page.evaluate("""async()=>{
          const j=db.auftraege[0],day=isoDate(0);
          const make=(id,time,status,extra={})=>({...j,id,kundeId:1,fahrzeugId:1,ankunft:time,datum:day,
            status,beschreibung:'Service',material:[],positionen:[],...extra});
          db.auftraege=[
            make(1,'11:30','geplant',{materialPlan:{mode:'plan',diagnosis:false,items:[{name:'Ölfilter',qty:1,days:3}]}}),
            make(2,'07:30','offen',{materialPlan:{mode:'none',diagnosis:false,items:[]}}),
            make(3,'08:15','geplant',{material:[{typ:'material',artNr:'F 026 407 233',beschreibung:'Filter',menge:1,preis:25,lieferant:'Lorch',bestellStatus:'bestellt'}]}),
            make(4,'','freigegeben',{datum:''}),
            make(5,'09:00','fertig',{datum:isoDate(2)}),
            make(6,'10:15','offerte',{beschreibung:'LangeBezeichnung'.repeat(12)}),
            make(7,'07:30','fakturiert'),make(8,'08:00','storniert'),
            make(9,'08:30','geplant',{geloescht:true}),
            make(10,'12:10','geplant',{materialPlan:{mode:'plan',items:[{name:'Zahnriemen',qty:1,days:3,stock:true}]}})];
          for(const job of db.auftraege.slice(4))if(nextId('a')!==job.id)throw Error('Testnummer');
          if(!saveDb())throw Error('Testdaten');
          await ahSyncFlush();
          showPage('auftraege');
        }""")
        rows = page.locator('#auftraege-tbody [data-job]')
        ids = lambda: rows.evaluate_all("rows=>rows.map(e=>+e.dataset.job)")
        def filter_view(key):
            b = page.locator('[data-ao-view="'+key+'"]')
            if key in ('all','attention'):
                b.click()
                expect(b).to_have_attribute('aria-pressed','true')
            else:
                page.locator('#ao-more').select_option(key)
                expect(page.locator('#ao-more')).to_have_value(key)
        expect(page.locator('#page-auftraege [data-ao-view]')).to_have_count(2)
        assert ids() == [2,7,8,3,6,1,10,5,4], ids()
        search = page.locator('#search-auftraege')
        expect(page.locator('[data-ao-view="all"] span')).to_have_text('9')
        search.fill('F026407233')
        assert ids() == [3], ids()
        expect(page.locator('[data-ao-view="all"] span')).to_have_text('1')
        search.fill('Lorch Filter')
        assert ids() == [3]
        search.fill('Ölfilter')
        assert ids() == [1], ids()
        filter_view('attention')
        # Derselbe Auftrag hat Bestellbedarf und eine überfällige Frist.
        # Er bleibt genau ein Handlungsfall, auch bei mehreren Warnungen.
        assert ids() == [1], ids()
        expect(page.locator('[data-ao-view="attention"] span')).to_have_text('1')
        page.locator('#ao-reset').click()
        expect(search).to_have_value('')
        expect(page.locator('[data-ao-view="all"]')).to_have_attribute('aria-pressed','true')
        expect(page.locator('#ao-reset')).to_be_hidden()
        assert len(ids()) == 9
        for width in (320,390,820,1440):
            page.set_viewport_size({'width':width,'height':900})
            for theme in ('light','dark'):
                page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                issues = page.locator('#page-auftraege').evaluate("""p=>[p,...p.querySelectorAll('.ao-panel,.ao-grid,.ao-main,.ao-part,.ao-filters button')]
                  .filter(el=>el.offsetWidth && (el.scrollWidth>el.clientWidth+1||el.getBoundingClientRect().right>innerWidth+1))
                  .map(el=>[el.className,el.clientWidth,el.scrollWidth])""")
                assert not issues, (width,theme,issues)
                if dest:=os.environ.get('TEST_ARTIFACT_DIR'):
                    Path(dest).mkdir(exist_ok=True,parents=True)
                    page.screenshot(path=str(Path(dest)/f'auftraege-{width}-{theme}.png'))
        filter_view('now')
        assert 1 in ids(), ids()
        filter_view('late')
        assert 1 in ids(), ids()
        filter_view('waiting')
        assert 3 in ids(), ids()
        filter_view('ready')
        assert ids()==[10], ids()
        filter_view('closed')
        assert ids()==[7,8]
        extra = page.locator('#ao-more')
        extra.select_option('review')
        assert 3 in ids()
        extra.select_option('geloescht')
        expect(page.locator('.btn-ra[data-id="9"]')).to_have_count(1)
        expect(page.locator('#auftraege-tbody .btn-da')).to_have_count(0)
        filter_view('all')
        assert len(ids())==9
        filter_view('aktiv')
        page.locator('.ao-toggle[data-id="6"]').click()
        expect(page.locator('.btn-offert-zu-auftrag[data-id="6"]')).to_be_visible()
        page.set_viewport_size({'width':1440,'height':420})
        page.locator('.btn-open-drawer[data-id="1"]').click()
        expect(page.locator('#ah-sheet')).to_be_visible()
        expect(page.locator('#ah-sheet')).to_have_attribute('data-ao-side','')
        expect(page.locator('[data-job="1"]')).to_have_attribute('data-ao-selected','')
        assert not page.evaluate("el('ah-sheet').matches(':modal')")
        # Beim Drehen bleibt eine begonnene Annahme vor dem Auftragsdetail.
        page.evaluate('ahIntake.open(1)')
        intake=page.locator('#fa-dialog')
        expect(intake).to_be_visible()
        intake.locator('[name=wishes]').fill('Reifen und Bremse prüfen')
        page.set_viewport_size({'width':390,'height':844})
        expect(intake.locator('[name=wishes]')).to_have_value('Reifen und Bremse prüfen')
        assert page.evaluate("el('fa-dialog').contains(document.activeElement)")
        assert page.evaluate("document.elementFromPoint(innerWidth/2,innerHeight/2).closest('dialog')?.id") == 'fa-dialog'
        assert not page.evaluate("el('ah-sheet').matches(':modal')")
        page.evaluate('ahIntake.close()')
        page.wait_for_function("el('ah-sheet').matches(':modal')")
        page.set_viewport_size({'width':1440,'height':420})
        page.wait_for_function("el('ah-sheet').hasAttribute('data-ao-side') && !el('ah-sheet').matches(':modal')")
        # Die Suche bleibt neben den Details bedienbar. Ein Neuzeichnen darf die
        # gewählte Zeile und die Listenposition nicht verlieren.
        search.fill('Service')
        page.evaluate("document.querySelector('.main > .content').scrollTop=120")
        scroll = page.evaluate("document.querySelector('.main > .content').scrollTop")
        assert scroll > 0, 'Die Scrollgegenprobe benötigt eine tatsächlich gescrollte Liste'
        selected = page.locator('[data-job="1"]').get_attribute('data-ao-selected')
        page.evaluate('renderAuftraege()')
        expect(search).to_have_value('Service')
        assert page.evaluate("document.querySelector('.main > .content').scrollTop") == scroll
        assert page.locator('[data-job="1"]').get_attribute('data-ao-selected') == selected
        page.keyboard.press('Escape')
        expect(page.locator('#ah-sheet')).to_be_hidden()
        expect(search).to_have_value('Service')
        assert page.evaluate("document.querySelector('.main > .content').scrollTop") == scroll
        expect(page.locator('[data-job="1"]')).to_have_attribute('data-ao-selected','')
        page.set_viewport_size({'width':390,'height':844})
        page.locator('.btn-open-drawer[data-id="1"]').click()
        expect(page.locator('#ah-sheet')).to_be_visible()
        assert page.evaluate("el('ah-sheet').matches(':modal')")
        page.keyboard.press('Escape')
        expect(page.locator('#ah-sheet')).to_be_hidden()
        page.locator('.ao-part[data-id="1"]').press('Enter')
        expect(page.locator('#ah-mp[open]')).to_have_count(1)
        assert not errors,errors
        print('OK · Auftragsliste, Alle/Handlungsbedarf, Filter zurücksetzen, Suche, Details und Auswahl/Scrollposition, 4 Breiten und 2 Farbschemata')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
