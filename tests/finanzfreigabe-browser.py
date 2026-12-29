"""Echtbetrieb mit zwei begrenzten Finanzkonten. Nur lokale Testdaten."""
import json, os, shutil, subprocess, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,
                        text=True,env={**os.environ,'AH_TEST_FINANCE':'1','AH_TEST_MODES':'1','AH_TEST_FINANCE_LIVE':'1'})
errors=[]
try:
    base='http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])
    users=json.load(urllib.request.urlopen(base+'/__test/seed'))['users']
    def route(req):
        url=req.request.url
        if url.startswith(base+'/'):req.continue_()
        elif url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            req.fulfill(status=200,content_type='text/javascript',body=urllib.request.urlopen(base+'/__test/sdk.js').read().decode())
        else:req.fulfill(status=200,body='',content_type='text/css')
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
        def open_finance(user,width):
            ctx=browser.new_context(viewport={'width':width,'height':850},locale='de-CH',timezone_id='Europe/Zurich',
                                    service_workers='block',is_mobile=True,has_touch=True)
            ctx.add_init_script("sessionStorage.setItem('test-user',"+json.dumps(users[user])+");")
            ctx.route('**/*',route)
            p=ctx.new_page()
            p.set_default_timeout(15000)
            p.on('pageerror',lambda e:errors.append(str(e)))
            p.goto(base)
            p.wait_for_function("AH_SYNC.phase==='ready'&&!!AH_SYNC.channel&&ahBills.revision>=0&&!ahBills.busy")
            p.evaluate("showPage('rechnungen')")
            p.locator('#fin-reviews summary').click()
            p.locator('#fin-switch').click()
            expect(p.locator('#fin-list strong').first).to_contain_text('Echtbetrieb')
            expect(p.locator('#fin-list .fin-live-note')).to_contain_text('echte Rechnungen')
            assert p.evaluate('db.rechnungen.length')==0
            return p
        clerk=open_finance('finClerk',320)
        lead=open_finance('finLead',820)
        expect(lead.locator('#fin-number')).to_have_count(0)
        def submit(reference):
            clerk.locator('#fin-number').fill('R-250001')
            clerk.locator('#fin-search button').click()
            form=clerk.locator('#fin-correction')
            expect(form.locator('h2')).to_contain_text('Echtbetrieb')
            expect(form).to_contain_text('68.10')
            form.locator('#fin-kind').select_option('refund')
            form.locator('#fin-amount').fill('10')
            form.locator('#fin-proof').fill(reference)
            form.locator('#fin-reason').fill('Beispiel <Test>')
            form.locator('#fin-confirm').check()
            assert form.locator('section').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            expect(form.locator('#fin-save')).to_contain_text('Im Echtbetrieb einreichen')
            form.locator('#fin-save').click()
            expect(form).to_have_count(0,timeout=15000)
            expect(clerk.locator('[data-decision="withdraw"]')).to_have_count(1,timeout=12000)
            expect(clerk.locator('[data-decision="approve"]')).to_have_count(0)
            lead.locator('#fin-refresh').click()
            expect(lead.locator('[data-decision="approve"]')).to_have_count(1,timeout=12000)
            expect(lead.locator('#fin-list')).to_contain_text(reference)
            assert lead.locator('#fin-list test').count()==0
        submit('A-100')
        lead.once('dialog',lambda dialog:dialog.accept('Nachweis prüfen'))
        lead.locator('[data-decision="reject"]').click()
        lead.locator('#confirm-ok').click()
        expect(lead.locator('#fin-list')).to_contain_text('Abgelehnt',timeout=15000)
        clerk.locator('#fin-refresh').click()
        expect(clerk.locator('#fin-list')).to_contain_text('Nachweis prüfen')
        submit('A-101')
        lead.locator('[data-decision="approve"]').click()
        expect(lead.locator('#confirm-ok')).to_contain_text('Im Echtbetrieb buchen')
        expect(lead.locator('#confirm-msg')).to_contain_text('Echtbetrieb')
        lead.locator('#confirm-cancel').click()
        lead.locator('[data-decision="approve"]').click()
        lead.locator('#confirm-ok').click()
        expect(lead.locator('#fin-list')).to_contain_text('Freigegeben und gebucht',timeout=15000)
        clerk.locator('#fin-refresh').click()
        expect(clerk.locator('#fin-list')).to_contain_text('Freigegeben und gebucht')
        for p in (clerk,lead):
            assert p.evaluate('db.rechnungen.length')==0
            assert p.locator('#fin-list').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        clerk.locator('#fin-number').fill('R-250001')
        clerk.locator('#fin-search button').click()
        expect(clerk.locator('#fin-correction')).to_contain_text('78.10')
        assert not errors,errors
        browser.close()
        print('FIN-01 · Zwei getrennte Finanzkonten, Ablehnung, Freigabe, 320/820 px und Testbestand geprüft.')
finally:
    server.terminate()
    server.wait(timeout=8)
