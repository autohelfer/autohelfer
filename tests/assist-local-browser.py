"""Lokale Entwürfe mit simuliertem Bestand. Fremde Netzaufrufe sind gesperrt."""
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
errors, external = [], []
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    seed = json.load(urllib.request.urlopen(base + '/__test/seed'))
    admin = seed['users']['admin']
    data = seed['data']
    data['fahrzeuge'][0].update(treibstoff='diesel', km=111000, erstzulassung='2021-07-01')
    data['fahrzeuge'][1].update(treibstoff='diesel', km=30000, erstzulassung='2020-08-19')
    create = urllib.request.Request(base + '/__test/rpc', headers={
        'content-type': 'application/json', 'x-test-user': admin},
        data=json.dumps(dict(name='ah_workshop_import', args=dict(p_data=data, p_request_id=str(uuid4())))).encode())
    imported = json.load(urllib.request.urlopen(create))
    assert not imported.get('error'), imported.get('error')
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()

    def isolate(route):
        request = route.request
        if request.url.startswith(base + '/'):
            return route.continue_()
        if request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
            return route.fulfill(content_type='text/javascript', body=sdk)
        if request.resource_type in ('fetch', 'xhr') or request.is_navigation_request():
            external.append(request.resource_type)
        route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox', '--disable-background-networking'])
        for width in (390, 820, 1440):
            context = browser.new_context(viewport={'width': width, 'height': 900}, timezone_id='Europe/Zurich',
                                          has_touch=width < 1000, service_workers='block')
            context.route('**/*', isolate)
            context.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(admin) + ');')
            page = context.new_page()
            page.set_default_timeout(6000)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(base)
            page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
            page.evaluate("showPage('fahrzeuge')")
            field = page.locator('#fz-ki-input')
            field.fill('Zeige alle Diesel ab 2020 mit über 100’000 km')
            page.locator('#btn-fz-filter').click()
            expect(page.locator('#fahrzeuge-tbody .btn-fz-detail')).to_have_count(1)
            expect(page.locator('#fahrzeuge-tbody')).to_contain_text('Golf')
            field.fill('Diesel ab 2020')
            page.locator('#btn-fz-filter').click()
            expect(page.locator('#fz-ki-status')).to_contain_text('auswählen')
            expect(page.locator('#fahrzeuge-tbody .btn-fz-detail')).to_have_count(2)
            field.fill('ohne Diesel')
            page.locator('#btn-fz-filter').click()
            expect(page.locator('#fz-ki-status')).to_contain_text('Bitte')
            page.locator('#btn-fz-ki-reset').click()
            expect(page.locator('#fahrzeuge-tbody .btn-fz-detail')).to_have_count(4)
            field.fill('Golf')
            expect(page.locator('#fahrzeuge-tbody .btn-fz-detail')).to_have_count(1)
            before = page.evaluate('db.auftraege')
            page.evaluate("openModal('auftrag',1)")
            page.locator('#modal-auftrag [data-ae-view="more"]').first.click()
            page.locator('#ae-text-toggle').click()
            page.locator('#btn-draft-job').click()
            job = page.locator('#auftrag-ki-text')
            assert 'Service' in job.input_value() and 'Golf' in job.input_value()
            expect(page.locator('#ki-auftrag-stil option[value="offerte"]')).to_have_count(0)
            page.locator('#ki-auftrag-stil').select_option('whatsapp')
            page.locator('#btn-draft-job').click()
            assert 'Guten Tag' in job.input_value() and 'Golf' in job.input_value()
            assert page.evaluate('db.auftraege') == before
            job.fill('Handschriftlich ergänzt')
            page.once('dialog', lambda d: d.dismiss())
            page.locator('#btn-draft-job').click()
            expect(job).to_have_value('Handschriftlich ergänzt')
            page.evaluate("el('a-notizen').value='Bestehende Notiz'")
            page.locator('#auftrag-ki-result button').last.click()
            expect(page.locator('#a-notizen')).to_have_value('Bestehende Notiz\n\nHandschriftlich ergänzt')
            page.evaluate("closeModal('auftrag');openModal('auftrag',2)")
            expect(job).to_have_value('')
            page.evaluate("closeModal('auftrag');openDiagnoseModal()")
            page.locator('#diag-symptome').fill('Motor ruckelt')
            page.locator('#btn-checklist').click()
            expect(page.locator('#diag-result-text')).to_contain_text('Aussetzerzähler')
            page.locator('#diag-codes').fill('P0420')
            expect(page.locator('#diag-result')).to_be_hidden()
            page.locator('#btn-checklist').click()
            expect(page.locator('#diag-result-text')).to_contain_text('Abgasanlage')
            page.evaluate("""()=>{
              closeDiagnoseModal();
              db.rechnungen=[{id:1,auftragId:1,kundeId:1,datum:isoDate(0),total:100,status:'ausstehend',
                snapshot:{kunde:{vorname:'Beleg',nachname:'Muster'},garage:{name:'Belegbetrieb'}},
                positionen:[{typ:'arbeit',beschreibung:'Testarbeit',preis:100,menge:1}]}];
              showRechnungDetail(1);
            }""")
            page.locator('#rd-ki-box summary').click()
            page.locator('#ki-style-sel').select_option('detailliert')
            page.locator('#btn-draft-invoice').click()
            invoice = page.locator('#rd-ki-text').input_value()
            assert 'Beleg Muster' in invoice and 'Testarbeit' in invoice and 'Belegbetrieb' in invoice
            dialogs = []
            def cancel(d):
                dialogs.append(d.message)
                d.dismiss()
            page.on('dialog', cancel)
            page.locator('#rd-ki-result button').nth(1).click()
            assert len(dialogs) == 1 and 'speichern' in dialogs[0]
            page.evaluate("db.rechnungen[0].kundeId=9999")
            page.locator('#rd-ki-result button').nth(1).click()
            assert len(dialogs) == 1
            assert page.evaluate('db.auftraege') == before
            assert not external and not errors, (external, errors)
            context.close()
            print('Lokale Suche, Auftragsentwurf, Prüfliste und Rechnungstext bei', width, 'px', flush=True)
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=8)
