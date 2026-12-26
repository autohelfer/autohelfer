"""Retouren auf PC und Mobilgerät mit lokalem SQL-Register und simuliertem Login."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import urllib.request
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
errors = []
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def offline(route):
    if route.request.url.startswith(base + '/'):
        return route.continue_()
    if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    return route.abort()


def session(role, width):
    context = browser.new_context(viewport={'width': width, 'height': 900}, locale='de-CH',
                                  timezone_id='Europe/Zurich', service_workers='block',
                                  is_mobile=width < 600, has_touch=width < 600)
    context.route('**/*', offline)
    context.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][role]) + ");")
    page = context.new_page()
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_default_timeout(10000)
    page.goto(base)
    page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
    return page


def register(page):
    page.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready && ahReturns.allowed()")
    page.evaluate("showPage('lieferanten')")
    page.locator('#sr-tabs [data-tab="1"]').click()
    expect(page.locator('#sr-register [data-sr="new"]')).to_be_visible()
    return page.locator('#sr-rows button[data-id]')


try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(line)['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read().decode()
    payload = dict(name='ah_workshop_import', args=dict(p_data=fixture['data'], p_request_id=str(uuid4())))
    seed = urllib.request.Request(base + '/__test/rpc', data=json.dumps(payload).encode(),
                                  headers={'x-test-user': fixture['users']['admin']})
    assert json.load(urllib.request.urlopen(seed))['error'] is None

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                    headless=True, args=['--no-sandbox'])
        pc = session('admin', 1440)
        row = register(pc)
        pc.locator('#sr-register [data-sr="new"]').click()
        form = pc.locator('#sr-dialog')
        for field, value in [('supplier', 'Testlieferant'), ('article', 'Testventil'), ('amount_cents', '124,55')]:
            form.locator('[name="' + field + '"]').fill(value)
        form.locator('[type="submit"]').click()
        expect(row).to_contain_text('Testventil')
        expect(row).to_contain_text('124.55')

        row.click()
        form.locator('[name="amount_cents"]').fill('24.50')
        form.locator('[name="number"]').fill('GS-1')
        form.get_by_role('button', name='Teilbetrag erfassen').click()
        expect(row).to_contain_text('Teilweise')
        expect(row).to_contain_text('100.05')

        phone = session('admin', 390)
        register(phone).click()
        mobile = phone.locator('#sr-dialog')
        expect(mobile).to_contain_text('GS-1')
        expect(mobile.locator('[name="amount_cents"]')).to_have_value('100.05')
        mobile.locator('[name="number"]').fill('GS-2')
        mobile.get_by_role('button', name='Als gutgeschrieben markieren').click()
        expect(mobile).to_be_hidden()
        expect(phone.locator('#sr-rows')).to_contain_text('Keine offenen Gutschriften')

        pc.reload()
        row = register(pc)
        expect(row).to_have_count(0)
        pc.locator('#sr-register [data-sr="paid"]').click()
        expect(row).to_contain_text('Gutgeschrieben')
        row.click()
        expect(form.locator('li')).to_have_count(2)
        expect(form).to_contain_text('GS-2')

        mechanic = session('pascal', 390)
        assert mechanic.evaluate('ahReturns.allowed() === false && ahReturns.mount() === false')
        expect(mechanic.locator('#sr-tabs')).to_be_hidden()
        expect(mechanic.locator('#sr-register')).to_be_empty()
        assert not errors, errors
        browser.close()
        print('Retoure, Teilbetrag, Restbetrag, Neuladen und Rollentrennung bestanden')
finally:
    server.terminate()
    server.wait(timeout=6)
