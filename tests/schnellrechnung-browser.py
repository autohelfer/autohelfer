"""Vom Schnelltermin über den Mechaniker bis zur Rechnung mit isolierten Testdaten."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
           !AH_SYNC.outbox.length && !AH_SYNC.error && !AH_SYNC.conflict && !ahBills.busy"""
errors = []


def local_only(route):
    url = route.request.url
    if url.startswith(base + '/'):
        return route.continue_()
    if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    return route.abort()


def session(user, width, height, seed=False):
    context = browser.new_context(viewport=dict(width=width, height=height), locale='de-CH',
                                  timezone_id='Europe/Zurich', has_touch=width < 1000, is_mobile=width < 1000,
                                  reduced_motion='reduce', service_workers='block')
    init = "sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");"
    if seed:
        init += "if(!localStorage.getItem('autohelfer_v4'))localStorage.setItem('autohelfer_v4'," + json.dumps(json.dumps(data)) + ");"
        init += "if(!localStorage.getItem('ah_mitarbeiter'))localStorage.setItem('ah_mitarbeiter'," + json.dumps(json.dumps(data['mitarbeiter'])) + ");"
    context.add_init_script(init)
    context.route('**/*', local_only)
    page = context.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.on('dialog', lambda d: (errors.append(d.message), d.dismiss()))
    page.goto(base)
    if seed:
        page.get_by_role('button', name='Daten dieses Geräts übernehmen', exact=True).click()
    page.wait_for_function(ready)
    return page


def layout(page, selector, title):
    block = page.locator(selector)
    expect(block).to_be_visible()
    width = page.viewport_size['width']
    for theme in ['light', 'dark']:
        page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
        issues = block.evaluate("""el=>[el,...el.querySelectorAll('input, textarea, button, select, [role=status]')]
            .filter(e=>{
                const r=e.getBoundingClientRect();
                return r.width && r.height &&
                    (r.left < -1 || r.right > innerWidth+1 || (e.matches('button, [role=status]') &&
                    e.scrollWidth>e.clientWidth+1));
            }).map(e=>[e.id,e.className,e.clientWidth,e.scrollWidth])""")
        assert not issues, (width, theme, title, issues)
        if os.environ.get('TEST_ARTIFACT_DIR'):
            path = Path(os.environ['TEST_ARTIFACT_DIR'])
            path.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(path / f'schnellrechnung-{title}-{width}-{theme}.png'), animations='disabled')


def garage_price():
    editor = session('admin', 1440, 900)
    editor.locator('.nav-item[data-page=einstellungen]:visible').click()
    editor.locator('[data-setting=preise]').click()
    field = editor.locator('#qp-t18')
    expect(field).to_have_value('')
    field.fill('-10')
    editor.locator('#qp-save').click()
    expect(field).to_have_attribute('aria-invalid', 'true')
    editor.locator('#qp-reset').click()
    expect(field).to_have_value('')
    field.fill('157,50')
    layout(editor, '#qp-settings', 'garagenpreis')
    editor.locator('#qp-save').click()
    editor.wait_for_function('ahSettings.prices().t18===157.5 && !ahSettings.busy')
    editor.context.close()


def book(page, vehicle):
    plate = data['fahrzeuge'][vehicle - 1]['kennzeichen']
    page.locator('[data-at-new]:visible').click()
    page.locator('#st-suche').fill(plate)
    page.locator('.at-direct').click()
    expect(page.locator('#st-fz')).to_have_value(str(vehicle))
    layout(page, '#st-picks', 'auswahl')
    page.locator('#st-picks').get_by_role('button', name='Reifenwechsel', exact=True).click()
    expect(page.locator('#st-duration')).to_have_value('1.00')
    expect(page.locator('#st-tire-balance')).to_be_checked()
    page.locator('#st-tire-source').select_option('brought')
    if not page.locator('#st-time-more').evaluate('d=>d.open'):
        page.locator('#st-time-more > summary').click()
    page.locator('#st-diameter [data-inch="18"]').click()
    page.locator('#st-team [data-person="Pascal Runser"]').click()
    # Der andere Mechaniker belegt die Maschine erst in der zweiten halben Stunde.
    page.locator('#st-ankunft').fill('08:15' if page.viewport_size['width'] < 1000 else '815')
    warning = page.locator('#st-machine-warning')
    expect(warning).to_contain_text('09:00–10:00 Uhr')
    page.locator('#st-ankunft').fill('10:00' if page.viewport_size['width'] < 1000 else '1000')
    expect(warning).to_be_hidden()
    page.locator('#st-toggle-warte').click()
    expect(page.locator('#st-duration')).to_have_value('1.00')
    expect(page.locator('#st-tire-source')).to_have_value('brought')
    expect(page.locator('#st-diameter [data-inch="18"]')).to_have_attribute('aria-pressed', 'true')
    layout(page, '#st-content', 'termin')
    page.locator('#st-save').click()
    page.wait_for_function(ready + ' && db.auftraege.some(x=>x.fahrzeugId===' + str(vehicle) + ')')
    job = page.evaluate('v=>db.auftraege.find(x=>x.fahrzeugId===v)', vehicle)
    assert job['status'] == 'geplant' and job['ankunft'] == '10:00' and job['wartekunde']
    assert job['geplantH'] == 1 and job['mechanikerName'] == 'Pascal Runser'
    assert 'Mitgebracht' in job['notizen'] and 'Auswuchten' in job['notizen']
    assert '18 Zoll' in job['notizen']
    assert job['quickService'] and not job['positionen']
    assert job['quickService']['inch'] == 18 and job['quickService']['balance']
    technical = json.dumps(job['quickService']).lower()
    assert all(key not in technical for key in ('preis', 'price', 'chf', 'subtotal', 'kosten', 'rabatt'))
    return job['id']


def service(admin, mechanic, job_id):
    admin.locator(f'.wp-row[data-job="{job_id}"] [data-wp="actions"]').click()
    admin.locator('#ah-sheet [data-sheet=arrival]').click()
    mechanic.locator(f'[data-work-id="{job_id}"][data-work-action=work]').click()
    done = mechanic.locator('.mfs-complete-btn:visible')
    expect(done).to_be_visible()
    assert 'CHF' not in mechanic.locator('#mech-fullscreen').inner_text()
    done.click()
    mechanic.locator('#mf-split-dialog [data-save]').click()
    mechanic.locator('#rw-mounted').select_option('winter')
    mechanic.locator('#rw-store').select_option('none')
    mechanic.locator('#rw-review').click()
    mechanic.locator('#rw-confirm').click()
    admin.wait_for_function("id=>db.auftraege.find(a=>a.id===id)?.status==='fertig'", arg=job_id)
    result = admin.evaluate('id=>db.auftraege.find(a=>a.id===id).reifenwechsel', job_id)
    assert result['mounted'] == 'winter' and result['store'] == 'none'
    expect(admin.locator('#ah-sheet [data-sheet=bill]')).to_be_hidden()
    admin.locator('#ah-sheet [data-sheet=approve]').click()
    admin.locator('#ah-sheet [data-sheet=bill]').click()
    expect(admin.locator('#r-auftrag')).to_have_value(str(job_id))


def invoice(admin, mechanic, job_id, vehicle):
    try:
        expect(admin.locator('#qi-proposal')).to_be_visible()
    except AssertionError:
        print('Synthetische Schnellrechnung-Diagnose:', admin.evaluate('''id=>{const a=db.auftraege.find(a=>a.id===id);return {id,status:a.status,text:a.beschreibung,quickService:a.quickService,reifenPlan:a.reifenPlan,reifenwechsel:a.reifenwechsel,derived:qiService(a),settingsRev:ahSettings.rev,canInvoice:ahCanInvoice(a),lines:ahJobLines(a)}}''', job_id))
        raise
    expect(admin.locator('#qi-proposal')).to_contain_text('Garagenpreis' if vehicle == 3 else 'Katalogvorschlag')
    rows = admin.locator('#pos-tbody tr[data-pid]')
    expect(rows).to_have_count(1)
    price = rows.locator('[id^=ppreis-]')
    # Beim dritten Termin hat die Garage ihren eigenen Tarif auf einem anderen Gerät hinterlegt.
    net, gross = (157.50, 170.25) if vehicle == 3 else (150, 162.15)
    expect(admin.locator('#t-total')).to_have_text(f'CHF {gross:.2f}')
    description = rows.locator('[id^=pdesc-]').input_value()
    assert 'reifen' in description.lower() and '18' in description, description
    assert float(price.input_value()) == net
    expect(rows.locator('[id^=pmenge-]')).to_have_value('1')
    assert not admin.evaluate('id=>db.rechnungen.some(r=>r.auftragId===id)', job_id)
    admin.locator('#qi-proposal').scroll_into_view_if_needed()
    layout(admin, '#modal-rechnung', 'vorschlag')
    # Freigabe bleibt erforderlich. Eine manuelle Korrektur muss erhalten bleiben.
    check = admin.locator('#ah-checked')
    expect(check).to_be_visible()
    expect(check).not_to_be_checked()
    if vehicle == 2:
        check.check()
        price.fill('145')
        expect(check).not_to_be_checked()
        expect(admin.locator('#t-total')).to_have_text('CHF 156.75')
        net, gross = 145, 156.75
    check.check()
    admin.locator('#btn-save-rechnung').click()
    booked = f"db.rechnungen.some(r=>r.auftragId==={job_id}) && db.auftraege.find(a=>a.id==={job_id})?.status==='fakturiert'"
    admin.wait_for_function(ready + ' && ' + booked)
    admin.reload()
    admin.wait_for_function(ready + ' && ' + booked)
    bills = admin.evaluate('id=>db.rechnungen.filter(r=>r.auftragId===id)', job_id)
    assert len(bills) == 1 and len(bills[0]['positionen']) == 1
    bill = bills[0]
    assert bill['kundeId'] == 1 and bill['status'] == 'ausstehend'
    assert bill['subtotal'] == net and bill['total'] == gross
    assert bill['positionen'][0]['beschreibung'] == description
    assert bill['positionen'][0]['preis'] == net
    mechanic.reload()
    mechanic.wait_for_function(ready)
    assert mechanic.evaluate('db.rechnungen.length') == 0
    assert mechanic.evaluate('Object.keys(ahSettings.prices()).length') == 0
    expect(mechanic.locator('#modal-rechnung')).to_be_hidden()
    assert not errors, errors


server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE, text=True)
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    data = dict(fixture['data'], rechnungen=[], verbrauchsmaterial=[])
    data['kunden'][0].update(strasse='Testweg 1', plz='4132', ort='Muttenz')
    data['auftraege'] = [dict(data['auftraege'][3], beschreibung='Reifenwechsel', geplantH=1, ankunft='09:00')]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     args=['--no-sandbox'])
        for number, (width, height) in enumerate([(390, 844), (820, 1180), (1440, 900)], start=1):
            if number == 3:
                garage_price()
            admin = session('admin', width, height, seed=number == 1)
            mechanic = session('pascal', width, height)
            admin.evaluate("""Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',nr:'7',
                              plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'})""")
            order = book(admin, number)
            service(admin, mechanic, order)
            invoice(admin, mechanic, order, number)
            admin.context.close()
            mechanic.context.close()
            print(f'OK · {width} px · Schnelltermin, Maschine, Mechaniker, Freigabe, Rechnung und Neuladen')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
