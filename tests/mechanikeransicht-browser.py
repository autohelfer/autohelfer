"""Vom Arbeitsbeginn bis zur Abnahme. Nur lokale Daten und simulierte Anmeldung."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path
from uuid import uuid4
from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, text=True)
errors = []
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port']) + '/'
    seed = json.load(urllib.request.urlopen(base + '__test/seed'))
    sdk = urllib.request.urlopen(base + '__test/sdk.js').read()
    jobs = seed['data']['auftraege']
    jobs[0].update(eingetroffenAm=jobs[0]['datum']+'T06:00:00Z',
                   checkliste=[dict(text='Reifendruck prüfen', erledigt=False)])
    request = urllib.request.Request(base + '__test/rpc',
        data=json.dumps(dict(name='ah_workshop_import', args=dict(
            p_data=seed['data'], p_request_id=str(uuid4())))).encode(),
        headers={'content-type':'application/json', 'x-test-user':seed['users']['admin']})
    assert not json.load(urllib.request.urlopen(request)).get('error')

    def isolate(route):
        if route.request.url.startswith(base):
            return route.continue_()
        if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width':390,'height':844}, locale='de-CH', has_touch=True,
                                  timezone_id='Europe/Zurich', reduced_motion='reduce', service_workers='block')
        ctx.route('**/*', isolate)
        ctx.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(seed['users']['pascal']) + ");")
        page = ctx.new_page()
        page.set_default_timeout(15000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(base)
        ready = "AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length"
        page.wait_for_function(ready)
        job = page.locator('#mfs-body .mf-job')
        start = job.locator('.mfs-btn-start')
        finish = job.locator('.mfs-complete-btn')
        pause = job.locator('.mfs-btn-stop')
        material = job.get_by_role('button', name='Material erfassen', exact=True)
        page.evaluate('mfsOpen(2)')
        expect(job).to_contain_text('Fahrzeug noch nicht da')
        expect(job.locator('.mf-actions')).to_have_count(0)
        page.evaluate('mfsOpen(1)')
        expect(start).to_have_text('Start')
        expect(finish).to_have_count(0)
        start.click()
        expect(pause).to_be_visible()
        expect(job.locator('.mf-remaining button')).to_have_count(4)
        expect(job.locator('.mf-time')).to_contain_text('Zeit läuft')
        expect(finish).to_have_text('Zur Abnahme melden')
        expect(finish).to_be_disabled()
        assert pause.evaluate("e=>getComputedStyle(e).backgroundColor") != finish.evaluate("e=>getComputedStyle(e).backgroundColor")
        job.get_by_role('button', name='Rückfrage', exact=True).click()
        expect(page.locator('#ahq-dialog[open] textarea')).to_be_visible()
        page.keyboard.press('Escape')
        expect(page.locator('#ahq-dialog')).not_to_be_visible()
        pause.click()
        expect(start).to_have_text('Fortsetzen')
        expect(job.locator('.mf-remaining')).to_have_count(0)
        expect(page.locator('#mfs-pause-grund')).to_be_visible()
        page.locator('#mfs-pause-grund').select_option('Warten auf Ersatzteil')
        page.wait_for_function("db.auftraege[0].zeitPause.grund==='Warten auf Ersatzteil'")
        expect(page.locator('#mfs-pause-text')).not_to_contain_text('Warten auf Ersatzteil')
        start.click()
        expect(pause).to_be_visible()
        expect(job.locator('.mf-remaining button')).to_have_count(4)
        page.wait_for_function(ready)
        before = page.evaluate('db.auftraege[0].zeiterfassung')
        panel = page.locator('#mfs-add-panel')
        desc = panel.locator('#mfp-desc')
        save = panel.locator('#mfp-save')
        for width,height in [(320,640),(375,667),(820,1180),(1366,768)]:
            page.set_viewport_size(dict(width=width,height=height))
            assert job.evaluate("""e=>e.scrollWidth<=e.clientWidth+1 &&
                [...e.querySelectorAll('.mf-actions button')].every(b=>b.offsetHeight>=44 &&
                b.getBoundingClientRect().right<=innerWidth && b.scrollWidth<=b.clientWidth+1)""")
            expect(material).to_be_in_viewport()
            material.click()
            expect(desc).to_be_focused()
            expect(panel.locator('.apos-ac-item')).to_have_count(0)
            expect(panel.locator('#mfp-menge')).to_have_value('1')
            desc.fill('Filter')
            assert panel.locator('.apos-ac-item').count() > 1
            assert panel.evaluate("""e=>e.scrollWidth<=e.clientWidth+1 &&
                e.querySelector('.apos-autocomplete').getBoundingClientRect().bottom <=
                e.querySelector('#mfp-menge').getBoundingClientRect().top""")
            expect(save).to_be_in_viewport()
            page.keyboard.press('Escape')
            expect(desc).to_have_value('Filter')
            desc.fill('')
            page.keyboard.press('Escape')
            expect(panel).not_to_be_visible()

        page.set_viewport_size(dict(width=375,height=667))
        material.tap()
        desc.fill('Filter')
        panel.locator('#mfp-menge').tap()
        expect(panel.locator('#mfp-menge')).to_be_focused()
        expect(panel.locator('.apos-ac-item')).to_have_count(0)
        page.evaluate("window.oldButton=el('mfp-save');mfsOpen(2);oldButton.click()")
        assert page.evaluate("db.auftraege.slice(0,2).every(a=>!a.material?.length)")
        if panel.is_visible():
            expect(desc).to_have_value('Filter')
            page.once('dialog', lambda dialog: dialog.accept())
            page.keyboard.press('Escape')
        page.evaluate('mfsOpen(1)')
        material.tap()
        desc.fill('Filter')
        panel.locator('.apos-ac-item').filter(has_text='Ölfilter').first.tap()
        expect(desc).to_have_value('Ölfilter')
        expect(panel.locator('#mfp-preis')).to_have_value('18')
        prompts = []
        def keep(dialog):
            prompts.append(dialog.message)
            dialog.dismiss()
        for action in (lambda: page.touchscreen.tap(4,4), lambda: page.keyboard.press('Escape'),
                       lambda: panel.get_by_role('button', name='Schliessen').tap()):
            page.once('dialog', keep)
            action()
            expect(desc).to_have_value('Ölfilter')
        assert len(prompts) == 3, prompts
        panel.locator('#mfp-menge').fill('0')
        save.tap()
        expect(panel.get_by_role('alert')).to_contain_text('Menge')
        panel.locator('#mfp-menge').fill('2')
        has_total = page.evaluate("Object.hasOwn(db.auftraege[0],'kosten')")
        page.evaluate('window.realSave=saveDb;saveDb=()=>false')
        save.tap()
        expect(panel.get_by_role('alert')).to_contain_text('gespeichert')
        assert page.evaluate('!db.auftraege[0].material.length')
        assert page.evaluate("Object.hasOwn(db.auftraege[0],'kosten')") == has_total
        page.evaluate('saveDb=realSave')
        save.tap()
        expect(panel).not_to_be_visible()
        assert page.evaluate("db.auftraege[0].kosten ?? null") == (36 if has_total else None)
        row = job.locator('.mf-fit-row').filter(has_text='2 × Ölfilter')
        expect(row).to_be_in_viewport()
        expect(row.locator('[aria-pressed=true]')).to_have_count(0)
        job.locator('.mf-check input').check()
        expect(finish).to_be_disabled()
        row.locator('[data-fit=verbaut]').click()
        expect(finish).to_be_enabled()
        page.evaluate('ahSyncFlush()')
        page.reload()
        page.wait_for_function(ready)
        assert page.evaluate('db.auftraege[0].zeiterfassung') == before
        assert page.evaluate('db.auftraege[0].material.map(p=>p.zwischensumme)') == [36]
        page.evaluate('mfsOpen(1)')
        expect(finish).to_be_enabled()
        finish.click()
        question=page.locator('#mf-split-dialog')
        expect(question).to_be_visible()
        expect(question.locator('[data-save]')).to_have_text('Alles für Service')
        assert page.evaluate("db.auftraege[0].status==='in_arbeit'&&!mechHatLaufendeSession(db.auftraege[0])")
        stopped=page.evaluate("db.auftraege[0].zeiterfassung")
        question.locator('[data-save]').click()
        expect(question).to_have_count(0)
        page.evaluate('ahSyncFlush()')
        assert page.evaluate("db.auftraege[0].zeiterfassung") == stopped
        expect(job).to_contain_text('Zur Abnahme beim Kundendienst')
        assert page.evaluate("db.auftraege[0].status==='fertig'&&!mechHatLaufendeSession(db.auftraege[0])")

        # Nur die Anzeige prüfen, ohne die Varianten zu speichern.
        page.evaluate("""()=>{const a=db.auftraege[1];a.status='in_arbeit';
            a.beschreibung='Winterräder montieren';mfsOpen(2)}""")
        expect(finish).to_have_text('Reifenwechsel prüfen')
        page.evaluate("db.auftraege[1].auftragstyp='intern';mfsRender(2)")
        expect(finish).to_have_text('Intern abschliessen')
        assert not errors, errors
        browser.close()
        print('OK – Arbeitszeit, Rückfrage, Material, Abnahme und Auftragsarten von 320 bis 1366 Pixeln')
finally:
    server.terminate()
    server.wait(timeout=10)
