"""Materialplanung mit zwei unabhängigen Geräten. Nur lokales PostgreSQL und Testdaten."""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
           !AH_SYNC.outbox.length && !AH_SYNC.error && !AH_SYNC.conflict && !AH_SYNC.pump"""
errors = []
server = subprocess.Popen(['node','tests/support/workshop-server.mjs'], cwd=root,
                          env={**os.environ,'AH_TEST_MODES':'1'}, stdout=subprocess.PIPE, text=True)


def isolate(route):
    if route.request.url.startswith(base + '/'):
        return route.continue_()
    if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    return route.abort()


def visit(user='admin'):
    ctx = browser.new_context(viewport={'width':390, 'height':844}, locale='de-CH',
                              timezone_id='Europe/Zurich', service_workers='block')
    ctx.route('**/*', isolate)
    ctx.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(data['users'][user]) + ");")
    page = ctx.new_page()
    page.set_default_timeout(8000)
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.goto(base)
    page.wait_for_function(ready)
    return page


def layout(page, section):
    for width in [320, 820, 1440, 390]:
        page.set_viewport_size(dict(width=width, height=844))
        for theme in ['dark','light']:
            page.evaluate('t=>document.documentElement.dataset.theme=t',theme)
            bad = page.locator('#ah-mp').evaluate("""d=>[d,...d.querySelectorAll('button,div,label,input,select,footer,header')]
              .filter(e=>e.offsetWidth && (e.getBoundingClientRect().left< -1 ||
                e.getBoundingClientRect().right>innerWidth+1 ||
                (!e.matches('input,select')&&e.scrollWidth>e.clientWidth+1)))
              .map(e=>[e.className,e.clientWidth,e.scrollWidth])""")
            assert not bad,(width,section,theme,bad)
            if dest:=os.environ.get('TEST_ARTIFACT_DIR'):
                Path(dest).mkdir(exist_ok=True,parents=True)
                page.screenshot(path=str(Path(dest)/f'bedarf-{section}-{width}-{theme}.png'))


try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    data = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),
                                     headless=True, args=['--no-sandbox'])
        p = visit()
        eta = p.evaluate("""async()=>{
          const a=db.auftraege.find(a=>a.id===1);
          Object.assign(a,{beschreibung:'Kleiner Service',kundeId:1,fahrzeugId:1,status:'geplant',
             datum:isoDate(6),material:[],positionen:[],mechMaterial:[]});
          if(!saveDb())throw Error('Testtermin');
          await ahSyncFlush();
          showPage('auftraege');
          return isoDate(2);
        }""")
        button = '.ao-part[data-id="1"]'
        p.locator(button).click()
        d = p.locator('#ah-mp')
        msg = d.locator('footer [role=status]')
        def click(key):
            d.locator(f'[data-mp={key}]').click()
        def saved(key):
            click(key)
            expect(msg).to_have_text('Materialplanung gespeichert.')
        click('edit')
        d.locator('[data-mpe-mode=plan]').click()
        expect(d.locator('[data-mpe-name]')).to_have_count(3)
        d.locator('[data-mpe-days]').first.fill('9')
        layout(p,'edit')
        saved('save')
        expect(d.locator('.mp-state')).to_have_attribute('data-tone','late')
        layout(p,'plan')
        click('assign')
        sel = d.locator('[data-link]')
        sel.first.select_option('order')
        click('link')
        expect(msg).to_contain_text('Lieferant')
        d.locator('[data-vendor]').first.fill('Test & Co. <Nord>')
        d.locator('[data-eta]').first.fill(eta)
        sel.nth(1).select_option('stock')
        click_copy = d.locator('[data-mp=copy-order]').first
        click_copy.click()
        expect(sel.nth(1)).to_have_value('stock')
        expect(sel.last).to_have_value('order')
        expect(d.locator('[data-eta]').last).to_have_value(eta)
        expect(d.locator('[data-vendor]').last).to_have_value('Test & Co. <Nord>')
        sel.last.select_option('open')
        layout(p,'assign')
        saved('link')
        expect(d).to_contain_text('Test & Co. <Nord>')
        expect(d.locator('.mp-state')).to_contain_text('1/2 bestellt')
        click('close')
        p.locator('#ao-more').select_option('waiting')
        expect(p.locator(button)).to_be_visible()
        p.locator(button).click()
        click('edit')
        d.locator('[data-mpe-mode=none]').click()
        click('save')
        expect(msg).to_contain_text('Externe Bestellung')
        click('cancel')
        click('assign')
        other = visit()
        other.evaluate("showPage('auftraege')")
        other.locator(button).click()
        other.locator('#ah-mp [data-mp=assign]').click()
        expect(other.locator('#ah-mp [data-link]').first).to_have_value('order')
        other.locator('#ah-mp [data-link]').first.select_option('stock')
        other.locator('#ah-mp [data-link]').last.select_option('stock')
        other.locator('#ah-mp [data-mp=link]').click()
        expect(other.locator('#ah-mp .mp-state')).to_have_attribute('data-tone','ready')
        click('link')
        expect(msg).to_contain_text('geändert')
        click('close')
        p.reload()
        p.wait_for_function(ready)
        p.evaluate("showPage('auftraege')")
        p.locator('#ao-more').select_option('ready')
        expect(p.locator(button)).to_contain_text('Bereit')
        p.locator('#search-auftraege').fill('Nord')
        expect(p.locator(button)).to_be_visible()
        assert p.evaluate("""()=>{const a=db.auftraege.find(j=>j.id===1);
          return a.materialPlan.items.every(p=>p.stock)&&a.materialPlan.items[0].receipt.supplier.includes('Nord')&&!a.material.length&&!a.positionen.length&&!db.rechnungen.length;
        }""")
        p.locator('.btn-open-drawer[data-id="1"]').click()
        p.locator('#ah-sheet [data-sheet=materialplan]').click()
        expect(d.locator('.mp-state')).to_contain_text('3/3 vorhanden')
        click('close')
        expect(p.locator('#ah-sheet')).to_be_visible()
        mech = visit('pascal')
        mech.evaluate('ahMP.open(1)')
        expect(mech.locator('#ah-mp')).to_be_hidden()
        assert not errors,errors
        print('OK · Planung, Eingang, Teilbestellung, konkurrierende Änderungen, 4 Breiten, Hell/Dunkel, 2 Rollen')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
