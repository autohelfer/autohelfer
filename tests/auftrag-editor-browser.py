"""Auftragseditor mit isoliertem Testbestand, ohne externe Aufrufe."""
import json,os,shutil,subprocess,urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
errors=[]
try:
    base='http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])
    sdk=urllib.request.urlopen(base+'/__test/sdk.js').read()
    fixture=json.load(urllib.request.urlopen(base+'/__test/seed'))
    seed=fixture['data']
    seed['auftraege'][0].update(status='geplant',wartekunde=True,geplantH=2,ankunft='08:15',abholung='',
        material=[dict(typ='material',beschreibung='Ölfilter',menge=1,preis=43,artNr='M100',bestellStatus='offen')],
        positionen=[dict(typ='arbeit',beschreibung='Service',menge=1,preis=140)])
    seed['mitarbeiter'].append(dict(id=4,vorname='Jan',nachname='Muster'))
    seed['_c']['m']=4
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH") or shutil.which("chromium"),args=['--no-sandbox'])
        def page_for(user,width):
            ctx=browser.new_context(viewport={'width':width,'height':844},is_mobile=True,has_touch=True,reduced_motion="reduce",timezone_id='Europe/Zurich')
            init="sessionStorage.setItem('test-user',"+json.dumps(fixture['users'][user])+");"
            ctx.add_init_script(init)
            def local(route):
                if route.request.url.startswith(base+'/'):return route.continue_()
                if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):return route.fulfill(content_type='text/javascript',body=sdk)
                return route.abort()
            ctx.route('**/*',local)
            page=ctx.new_page()
            page.on('pageerror',lambda err: errors.append(str(err)))
            page.set_default_timeout(7000)
            page.goto(base)
            page.wait_for_function("AH_SYNC.phase==='ready'&&ahShared.ready")
            return page
        res=urllib.request.urlopen(urllib.request.Request(base+'/__test/rpc',data=json.dumps(dict(name='ah_workshop_import',args=dict(p_data=seed,p_request_id='3549a660-e5d2-4599-a3e2-8ef9b984342d'))).encode(),headers={'x-test-user':fixture['users']['admin']}))
        assert json.load(res)['error'] is None
        page=page_for('admin',1366)
        page.wait_for_function("!!AH_SYNC.channel && db.auftraege.length===4")
        page.evaluate("showPage('kalender');openModal('auftrag',1)")
        editor=page.locator('#modal-auftrag .modal')
        def view(key):
            return editor.locator('[data-ae-view="'+key+'"]')
        def check_layout(key,width,height):
            expect(view(key)).to_have_attribute('aria-pressed','true')
            if os.environ.get('TEST_ARTIFACT_DIR'):
                editor.screenshot(path=str(Path(os.environ['TEST_ARTIFACT_DIR'])/f"ae-{width}-{key}.png"))
            result=editor.evaluate("""m=>[m,...m.querySelectorAll('.modal-header,.job-jump,.modal-body,.modal-actions')].map(e=>
              [e.className,e.clientWidth,e.scrollWidth,e.clientHeight,e.scrollHeight,e.getBoundingClientRect().bottom])""")
            assert all(r[2]<=r[1]+1 for r in result),(width,key,result)
            assert all(r[5] <= height+1 for r in result),(width,key,result)
            if key=='plan' and width>=768:
                assert result[3][3]>=result[3][4]-1,(width,result)
            assert editor.locator('[data-ae-view][aria-pressed=true]').count()==1
            expect(editor.locator('#btn-save-auftrag')).to_be_in_viewport()
            expect(editor.locator('#btn-close-auftrag')).to_be_in_viewport()
            expect(editor.locator('#a-status')).to_be_in_viewport()
            expect(page.locator('#aa-bubble')).to_be_hidden()
            if key!='plan':
                expect(editor.locator('#ae-basics')).to_be_hidden()
                expect(editor.locator('#ae-context')).to_contain_text('VW Golf')
            if key=='parts':
                expect(editor.locator('#a-grand-total-val')).to_have_text('CHF 218.00')
                assert editor.locator('.amat-bst-badge').first.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        for width,height in [(1366,890),(390,844),(320,640),(1024,768),(768,1024)]:
            page.set_viewport_size(dict(width=width,height=height))
            page.evaluate("theme=>document.documentElement.dataset.theme=theme","dark" if width in (1366,320) else 'light')
            for key in ('plan','work','parts','list','more'):
                view(key).click()
                check_layout(key,width,height)
        view('plan').click()
        def field(name): return editor.locator('#'+name)
        expect(field('ae-intake')).to_be_visible()
        expect(field('a-abholdatum')).to_be_hidden()
        expect(field('a-abholung')).to_be_hidden()
        expect(field('a-notizen')).to_be_hidden()
        field('ae-add-note').click()
        field('a-notizen').fill('Vor der Abholung anrufen')
        field('a-wartekunde').uncheck()
        expect(field('a-abholdatum')).to_be_visible()
        field('a-abholung').select_option('07:45')
        view('list').click()
        field('btn-save-auftrag').click()
        expect(view('plan')).to_have_attribute('aria-pressed','true')
        expect(field('a-abholung')).to_be_focused()
        field('a-abholung').select_option('15:00')
        view('work').click()
        field('apmenge-1').fill('0')
        view('parts').click()
        field('btn-save-auftrag').click()
        expect(view('work')).to_have_attribute('aria-pressed','true')
        expect(field('apmenge-1')).to_be_focused()
        field('apmenge-1').fill('1')
        view('parts').click()
        field('ammenge-1').fill('2')
        expect(field('a-grand-total-val')).to_have_text('CHF 261.00')
        view('more').click()
        field('ae-sign-toggle').click()
        expect(field('a-sig-canvas')).to_be_visible()
        assert field('a-sig-canvas').evaluate('c=>c.width>0&&c.height>0')
        field('ae-text-toggle').click()
        expect(field('a-sig-wrap')).to_be_hidden()
        expect(field('auftrag-ki-box')).to_be_visible()
        view('plan').click()
        expect(field('auftrag-ki-box')).to_be_hidden()
        expect(field('a-notizen')).to_have_value('Vor der Abholung anrufen')
        expect(field('a-abholung')).to_have_value('15:00')
        view('parts').click()
        expect(field('ammenge-1')).to_have_value('2')
        field('btn-save-auftrag').click()
        expect(editor).to_be_hidden()
        page.evaluate('ahSyncFlush()')
        page.reload()
        page.wait_for_function("AH_SYNC.phase==='ready'&&ahShared.ready")
        page.evaluate("openModal('auftrag',1)")
        expect(view('plan')).to_have_attribute('aria-pressed','true')
        expect(field('a-notizen')).to_be_visible()
        expect(field('a-notizen')).to_have_value('Vor der Abholung anrufen')
        expect(field('a-abholung')).to_have_value('15:00')
        field('a-notizen').fill('')
        expect(field('a-notizen')).to_be_visible()
        view('parts').click()
        expect(field('ammenge-1')).to_have_value('2')
        field('btn-close-auftrag').click()
        page.evaluate("openModal('auftrag')")
        expect(field('a-kunde-search')).to_be_visible()
        field('btn-typ-intern').click()
        expect(field('a-intern-objekt')).to_be_visible()
        expect(field('ae-contact')).to_be_hidden()
        field('btn-typ-kunde').click()
        view('more').click()
        field('btn-save-auftrag').click()
        expect(view('plan')).to_have_attribute('aria-pressed','true')
        expect(field('a-kunde-search')).to_be_focused()
        field('btn-close-auftrag').click()
        page.evaluate("openModal('auftrag',1,true)")
        expect(view('plan')).to_be_hidden()
        for section in ['apos-list','amat-list','a-vorlage-select']:
            expect(field(section)).to_be_visible()
        assert not errors,errors
        print('OK – Auftrag, Navigation, Wartekunde, Entwurf, Fehler, Speicherung und Werkstatt auf fünf Bildschirmgrössen')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=15)
