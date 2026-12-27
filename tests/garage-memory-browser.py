"""Frühwarnsystem: echte lokale SQL-Funktionen, synthetische Aufträge, keine Nachrichtenübergabe."""
import json, os, shutil, subprocess, urllib.request, re
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,text=True)
errors,external=[],[]
try:
    base='http://127.0.0.1:'+str(json.loads(server.stdout.readline())['port'])+'/'
    seed=json.load(urllib.request.urlopen(base+'__test/seed'))
    sdk=urllib.request.urlopen(base+'__test/sdk.js').read()
    data=seed['data']
    data['kunden'][0]['bemerkungen']='Vor Zusatzarbeiten telefonisch Rücksprache.'
    data['auftraege']=[dict(id=1,kundeId=1,fahrzeugId=1,datum='2026-12-01',status='erledigt',beschreibung='Kühlmittelverlust prüfen',notizen='Wasserpumpe ersetzt',positionen=[],material=[],mechMaterial=[],zeiterfassung=[]),
        dict(id=2,kundeId=1,fahrzeugId=1,datum='2026-12-21',status='geplant',beschreibung='Service',positionen=[],material=[],mechMaterial=[],zeiterfassung=[])]
    data['_c']['a']=2
    req=urllib.request.Request(base+'__test/rpc',headers={'content-type':'application/json','x-test-user':seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import',args=dict(p_data=data,p_request_id=str(uuid4())))).encode())
    assert not json.load(urllib.request.urlopen(req)).get('error')
    def isolate(route):
        if route.request.url.startswith(base):return route.continue_()
        if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):return route.fulfill(content_type='text/javascript',body=sdk)
        if route.request.resource_type in ('xhr','fetch','document'):external.append(route.request.url)
        route.abort()
    with sync_playwright() as pw:
        webkit=os.getenv('WEBKIT_PATH')
        browser=pw.webkit.launch(executable_path=webkit) if os.getenv('MEMORY_WEBKIT') else pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
        def session(user,width):
            ctx=browser.new_context(viewport={'width':width,'height':844},locale='de-CH',timezone_id='Europe/Zurich',is_mobile=width<500,has_touch=width<500,service_workers='block')
            ctx.add_init_script('sessionStorage.setItem("test-user",'+json.dumps(seed['users'][user])+');')
            ctx.route('**/*',isolate)
            p=ctx.new_page()
            p.on('pageerror',lambda e:errors.append(str(e)))
            p.clock.set_fixed_time(datetime(2026,12,21,12,tzinfo=ZoneInfo('Europe/Zurich')))
            p.goto(base)
            p.wait_for_function("AH_SYNC.phase==='ready' && ahShared.ready && !AH_SYNC.outbox.length")
            return ctx,p

        for width in [1440,390,320]:
            ctx,p=session('admin',width)
            p.evaluate("showFahrzeugDetail(1);aaToggle()")
            p.locator('[data-ix=gm-open]').click()
            expect(p.locator('.gm-results')).to_contain_text('Wasserpumpe')
            expect(p.locator('.gm-results')).to_contain_text('Rücksprache')
            p.locator('[name=gm-search]').fill('Wasserpumpe')
            expect(p.locator('.gm-results')).to_contain_text('Wasserpumpe')
            expect(p.locator('.gm-results')).not_to_contain_text('Rücksprache')
            assert p.locator('#ix-panel').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            p.locator('[data-ix=gm-note]').click()
            p.locator('#aa-input').fill(f'Merk dir: Klimaanlage prüfen {width}')
            p.locator('#aa-send').click()
            expect(p.locator('#aa-messages .aa-bot[data-dna-chat=answer]').last).to_contain_text('Noch nichts gespeichert')
            p.locator('#aa-messages .aa-bot[data-dna-chat=answer]').last.get_by_role('button',name='Notiz prüfen').click()
            expect(p.locator('#avh-note')).to_have_value(f'Klimaanlage prüfen {width}')
            p.locator('#avh-save').click()
            expect(p.locator('#avh-status')).to_contain_text('Gespeichert')
            p.locator('#avh-close').click()
            p.evaluate('aaToggle()')
            p.locator('[data-ix=gm-open]').click()
            expect(p.locator('.gm-private-results')).to_contain_text('Klimaanlage prüfen')
            p.evaluate('aaToggle();openModal("auftrag",2)')
            expect(p.locator('#gm-order')).to_be_visible()
            expect(p.locator('#gm-order')).to_contain_text('Wasserpumpe')
            ctx.close();print(f'Garagengedächtnis {width}px geprüft',flush=True)
        ctx,p=session('pascal',390)
        assert p.evaluate("!ahSales.allowed()")
        assert p.evaluate("el('gm-order').hidden")
        ctx.close();browser.close()
    assert not errors,errors
    assert not external,external
finally:
    server.terminate()
    server.wait(timeout=6)
