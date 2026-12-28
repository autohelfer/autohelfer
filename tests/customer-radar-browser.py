"""Kundenradar: echte lokale SQL-Funktionen, synthetische Aufträge, keine Nachrichtenübergabe."""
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
    data['kunden'][0]['mobile']='0791234567'
    data['auftraege']=[dict(id=i,kundeId=1,fahrzeugId=1,datum=d,status='erledigt',beschreibung='Service',positionen=[],material=[],mechMaterial=[],zeiterfassung=[]) for i,d in enumerate(['2025-01-01','2025-07-01','2026-01-01','2026-07-01'],1)]
    data['_c']['a']=4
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
        browser=pw.webkit.launch(executable_path=webkit) if os.getenv('RADAR_WEBKIT') else pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
        def session(user,width):
            ctx=browser.new_context(viewport={'width':width,'height':844},locale='de-CH',timezone_id='Europe/Zurich',is_mobile=width<500,has_touch=width<500,service_workers='block')
            ctx.add_init_script('sessionStorage.setItem("test-user",'+json.dumps(seed['users'][user])+');')
            ctx.route('**/*',isolate)
            p=ctx.new_page()
            p.on('pageerror',lambda e:errors.append(str(e)))
            p.clock.set_fixed_time(datetime(2026,12,21,12,tzinfo=ZoneInfo('Europe/Zurich')))
            p.goto(base)
            p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length")
            return ctx,p

        for width in [1440,768,390,320]:
            ctx,p=session('admin',width)
            p.wait_for_function("!AH_SYNC.fetching && !AH_SYNC.outbox.length")
            p.evaluate("showPage('dashboard');ahCustomerRadar.sync(true)")
            expect(p.locator('#cr-tile')).to_be_visible(timeout=20000)
            expect(p.locator('#cr-tile')).to_contain_text('1 frühzeitig')
            p.locator('#cr-tile button').click()
            radar=p.locator('#cr-dialog')
            expect(radar).to_be_visible()
            expect(radar.locator('[data-cr-row]')).to_have_count(1,timeout=20000)
            expect(radar).to_contain_text('Früherkennung')
            expect(radar).to_contain_text('Erwarteter Besuch in')
            assert radar.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            if width==1440:
                p.locator('[data-cr=close]').click()
                p.evaluate('aaToggle();ixHub.voice()')
                p.locator('#aa-input').fill('Welche Stammkunden kommen nicht mehr zu uns?')
                p.locator('#aa-send').click()
                expect(p.locator('#aa-messages .aa-bot[data-dna-chat=answer]').last).to_contain_text('frühzeitige')
                p.locator('#aa-messages .aa-bot[data-dna-chat=answer]').last.get_by_role('button',name='Kundenradar öffnen').click()
                expect(radar.locator('[data-cr-row]')).to_have_count(1,timeout=20000)
            if width==768:
                # Another workstation edits the shared profile while the form is open.
                radar.locator('[data-cr=result]').click()
                radar.locator('[name=cr-outcome]').select_option('later')
                radar.locator('[name=cr-confirm]').check()
                p.once('dialog',lambda d:d.dismiss())
                p.keyboard.press('Escape')
                expect(radar.locator('[name=cr-outcome]')).to_have_value('later')
                change_profile="""async () => {
                    const old=(await ahSyncRpc('ah_sales_read'))['a:1']||{rev:0,data:{}};
                    return ahSyncRpc('ah_sales_save',{p_key:'a:1',p_rev:old.rev,p_data:{...old.data,model:'Teständerung'}});
                }"""
                changed=p.evaluate(change_profile)
                radar.locator('[data-cr=save]').click()
                expect(radar.locator('#cr-status')).to_contain_text('geändert',timeout=20000)
                expect(radar.locator('[name=cr-outcome]')).to_have_value('later')
                current=p.evaluate("ahSyncRpc('ah_sales_read')")['a:1']
                assert current['rev']==changed['rev'] and current['data']['model']=='Teständerung'
                assert 'customerRadar' not in current['data']
                radar.locator('[data-cr=cancel]').click()
            if width==320:
                radar.locator('[data-cr=result]').click()
                radar.locator('[name=cr-outcome]').select_option('later')
                radar.locator('[name=cr-days]').select_option('30')
                radar.locator('[name=cr-confirm]').check()
                radar.locator('[data-cr=save]').click()
                expect(radar.locator('#cr-status')).to_contain_text('gespeichert',timeout=20000)
                expect(radar.locator('[data-cr-row]')).to_have_count(0)
                stored=p.evaluate("ahSyncRpc('ah_sales_read')")
                assert stored['a:1']['data']['customerRadar']['status']=='later'
                assert stored['a:1']['rev']>=1
            radar.locator('[data-cr=close]').click()
            ctx.close()
            print(f'Kundenradar {width}px geprüft',flush=True)
        ctx,p=session('admin',390)
        p.evaluate("showPage('dashboard');ahCustomerRadar.open()")
        expect(p.locator('#cr-dialog #cr-content')).to_contain_text('Keine passenden Kunden',timeout=20000)
        ctx.close()
        ctx,p=session('pascal',390)
        assert not p.evaluate("ahSales.allowed()")
        assert not p.evaluate("ahCustomerRadar.open()")
        expect(p.locator('#cr-tile')).to_be_hidden()
        ctx.close();browser.close()
    assert not errors,errors
    assert not external,external
finally:
    server.terminate()
    server.wait(timeout=6)
