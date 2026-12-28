"""Garagengedächtnis: echte lokale SQL-Funktionen, synthetische Aufträge, keine Nachrichtenübergabe."""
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
    data['auftraege'][0].update(mechanikerName='Pascal Runser',maengel=[dict(text='Bremsbeläge vorne ersetzen',prio='dringend')],
        checkliste=[dict(text='Batterie prüfen',erledigt=True)])
    data['auftraege'][1].update(mechanikerName='Pascal Runser')
    data['fahrzeuge'][0]['offenePunkte']=[dict(id=10,text='Bremsbeläge vorne ersetzen',prio='dringend',
        auftragId=1,datum='2026-12-01',erledigt=False)]
    data['auftraege'].append(dict(id=3,kundeId=1,fahrzeugId=2,datum='2026-12-21',status='geplant',
        ankunft='09:00',geplantH=2,mechanikerName='Ruben Costa',beschreibung='Vertrauliche Fremdarbeit',
        positionen=[],material=[],mechMaterial=[],zeiterfassung=[]))
    data['_c']['a']=3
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
            p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.outbox.length")
            return ctx,p

        for width in [1440,390,320]:
            ctx,p=session('admin',width)
            # Erst nach dem Werkstattabgleich ist das importierte Fahrzeug verfügbar.
            assert p.evaluate("db.fahrzeuge.some(v=>v.id===1&&v.kundeId===1)")
            p.evaluate("showFahrzeugDetail(1);aaToggle()")
            expect(p.locator('#page-fahrzeug-detail')).to_have_class(re.compile(r'\bactive\b'))
            assert p.evaluate("ixHub.voiceContext()?.fid===1 && ixHub.voiceContext()?.kid===1")
            p.locator('[data-ix=gm-open]').click()
            expect(p.locator('.gm-results')).to_contain_text('Wasserpumpe')
            expect(p.locator('.gm-results')).to_contain_text('Rücksprache')
            expect(p.locator('.gm-results')).to_contain_text('Offene Empfehlung')
            assert p.locator('#ix-panel').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            p.locator('[data-ix=gm-points]').click()
            expect(p.locator('.gm-results')).to_contain_text('Bremsbeläge vorne ersetzen')
            expect(p.locator('.gm-results')).not_to_contain_text('Rücksprache')
            p.locator('[data-ix=gm-open]').click()
            p.locator('[name=gm-search]').fill('Wasserpumpe')
            expect(p.locator('.gm-results')).to_contain_text('Wasserpumpe')
            expect(p.locator('.gm-results')).not_to_contain_text('Rücksprache')
            assert p.locator('#ix-panel').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            expect(p.get_by_role('button',name='Notiz merken',exact=True)).to_be_visible()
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
            expect(p.locator('#gm-order')).to_contain_text('Offene Empfehlung')
            p.evaluate("db.fahrzeuge[0].offenePunkte[0].erledigt=true")
            expect(p.locator('#gm-order')).not_to_contain_text('Offene Empfehlung')
            ctx.close();print(f'Garagengedächtnis {width}px geprüft',flush=True)
        # Keine Zuordnung aus einer früheren Akte für eine allgemeine Garagensuche übernehmen.
        ctx,p=session('admin',390)
        p.evaluate("showFahrzeugDetail(1);aaToggle();aaToggle();showPage('dashboard');aaToggle()")
        p.locator('[data-ix=gm-open]').click()
        p.locator('[name=gm-search]').fill('Wasserpumpe')
        expect(p.locator('.gm-results')).to_contain_text('Wasserpumpe')
        expect(p.locator('[data-ix=gm-note]')).to_have_count(0)
        assert p.evaluate("ixHub.voiceContext()===null")
        ctx.close()
        ctx,p=session('admin',390)
        assert p.evaluate("saveLieferanten([{id:1,name:'Musterteile',bemerkung:'Anmeldung vor Rückgabe',docs:[]}])")
        p.wait_for_function("!ahShared.busy && ahShared.rev('vendors')===1")
        p.evaluate("showFahrzeugDetail(1);aaToggle()")
        p.locator('[data-ix=gm-open]').click()
        p.locator('[data-ix=gm-vendors]').click()
        expect(p.locator('.gm-results')).to_contain_text('Anmeldung vor Rückgabe')
        expect(p.locator('.gm-results')).not_to_contain_text('Wasserpumpe')
        expect(p.locator('#gm-private-results')).to_be_empty()
        assert p.evaluate("ixHub.memoryQuery('Welche Empfehlungen sind noch offen?').text.includes('Bremsbeläge vorne ersetzen')")
        assert p.evaluate("ixHub.memoryQuery('Was haben wir beim letzten Mal gemacht?').text.includes('Wasserpumpe')")
        assert p.evaluate("ixHub.memoryQuery('Was wissen wir über Lieferant Musterteile?').text.includes('Anmeldung vor Rückgabe')")
        p.locator('[data-ix=gm-source]').click()
        expect(p.locator('#modal-lief-detail')).to_contain_text('Anmeldung vor Rückgabe')
        ctx.close()
        ctx,p=session('pascal',390)
        assert p.evaluate("!ahSales.allowed()")
        assert p.evaluate("el('gm-order').hidden")
        assert p.evaluate("!loadLieferanten().length")
        p.evaluate("MECHANIC_SESSION.mechFilter='team';renderMechanik()")
        slot=p.locator('#mech-card-list [data-team-slot]')
        expect(slot).to_have_count(1)
        expect(slot).to_contain_text('Ruben Costa')
        expect(slot).to_contain_text('09:00')
        expect(slot.locator('button,a,input,[tabindex]')).to_have_count(0)
        assert p.evaluate("!JSON.stringify(db.auftraege).includes('Vertrauliche Fremdarbeit')")
        slot.click()
        p.evaluate("mfsOpen(3)")
        expect(p.locator('#mech-fullscreen')).not_to_have_class(re.compile(r'\bopen\b'))
        assert p.evaluate("!mechIstArbeitsauftrag(db.auftraege.find(a=>a.id===3))")
        assert p.evaluate("!JSON.stringify(AH_SYNC.server).includes('Wasserpumpe ersetzt') && !JSON.stringify(AH_SYNC.server).includes('Rücksprache')")
        p.evaluate("mfsOpen(2)")
        history=p.locator('#gm-workshop')
        expect(history).to_be_visible()
        history.locator('summary').click()
        expect(history).to_contain_text('Bremsen')
        expect(history).to_contain_text('Batterie')
        expect(history).not_to_contain_text('Wasserpumpe')
        expect(history).not_to_contain_text('Rücksprache')
        # Auch bei gleicher Revision muss eine reduzierte Serverantwort sofort übernommen werden.
        assert p.evaluate("""()=>{const next=structuredClone(AH_SYNC.server);
          const current=next.auftraege.find(a=>a.id===2);
          current.mechanikerName='Andere Person';
          ahSyncApply({revision:AH_SYNC.revision,data:next});
          return db.auftraege.find(a=>a.id===2).mechanikerName==='Andere Person'}""")
        expect(history).to_be_hidden()
        expect(history).to_be_empty()
        # Eine Weitergabe auf einem zweiten Gerät muss auch ein geöffnetes Detail schliessen.
        transfer=urllib.request.Request(base+'__test/rpc',headers={'content-type':'application/json','x-test-user':seed['users']['admin']},
            data=json.dumps(dict(name='ah_workshop_time',args=dict(p_action='transfer',p_order_id=2,
                p_request_id=str(uuid4()),p_mechanic_name='Pascal Runser',p_reason='Ruben Costa'))).encode())
        assert not json.load(urllib.request.urlopen(transfer)).get('error')
        p.wait_for_function("db.auftraege.find(a=>a.id===2)?.nurPlanung===true")
        expect(p.locator('#mech-fullscreen')).not_to_have_class(re.compile(r'\bopen\b'))
        expect(p.locator('#mfs-body')).to_be_empty()
        assert p.evaluate("!JSON.stringify(AH_SYNC.server.auftraege).includes('Batterie')")
        ctx.close();browser.close()
    assert not errors,errors
    assert not external,external
finally:
    server.terminate()
    server.wait(timeout=6)
