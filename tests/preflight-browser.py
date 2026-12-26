"""Test der Abrechnung mit synthetischen Daten und isolierten Browsern."""
import json,subprocess,urllib.request,os,shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
artifacts=Path(os.environ.get('TEST_ARTIFACT_DIR',str(root/'test-results')))
artifacts.mkdir(parents=True,exist_ok=True)
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
contexts=[];errors=[];results=[]
try:
    line=server.stdout.readline()
    if not line: raise RuntimeError(server.stderr.read())
    base='http://127.0.0.1:'+str(json.loads(line)['port'])
    fixture=json.load(urllib.request.urlopen(base+'/__test/seed'))
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),headless=True,args=['--no-sandbox'])
        def open_page(user,legacy=False,width=1440):
            context=browser.new_context(viewport={'width':width,'height':1000},timezone_id='Europe/Zurich')
            contexts.append(context)
            init="if(!sessionStorage.getItem('test-user'))sessionStorage.setItem('test-user',"+json.dumps(fixture['users'][user])+");"
            if legacy:
                fixture['data']['auftraege'][0].update(kmAusgang='85000',positionen=[dict(beschreibung='Diagnose',typ='arbeit',preis=175,menge=1,rabatt=10)])
                source={**fixture['data'],'rechnungen':[],'verbrauchsmaterial':[]}
                init+="if(!localStorage.getItem('autohelfer_v4')){localStorage.setItem('autohelfer_v4',JSON.stringify("+json.dumps(source)+"));localStorage.setItem('ah_mitarbeiter',JSON.stringify("+json.dumps(fixture['data']['mitarbeiter'])+"));}"
            context.add_init_script(init)
            def route(request):
                url=request.request.url
                if url.startswith(base): request.continue_()
                elif url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    request.fulfill(status=200,content_type='text/javascript',body=urllib.request.urlopen(base+'/__test/sdk.js').read().decode())
                else: request.fulfill(status=200,body='',content_type='text/css')
            context.route('**/*',route)
            page=context.new_page();page.set_default_timeout(7000)
            page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(base,wait_until='load')
            return page,context
        admin,admin_context=open_page('admin',legacy=True)
        admin.get_by_role('button',name='Daten dieses Geräts übernehmen',exact=True).click()
        admin.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert admin.locator('.wl-mechanic').count()==3
        legacy_backup=admin.evaluate("localStorage.getItem('autohelfer_v4')")
        mechanic,mechanic_context=open_page('pascal',width=390)
        mechanic.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert mechanic.locator('.mech-card').count()==2
        assert admin.evaluate('db.auftraege.length')==mechanic.evaluate('db.auftraege.length')==4
        results.append('Erstimport und neuer Browser laden denselben Bestand; alter lokaler Bestand bleibt erhalten')

        admin.evaluate("""async()=>{
          Object.assign(db.auftraege[0],{status:'freigegeben',material:[{beschreibung:'Öl',preis:20,menge:2}],diverses:[{beschreibung:'Reifenmontage',preis:150,menge:1}],
            mechNotizen:'Verschleisssensor erneuert',ersatzwagen:true,reifenhotel:true});
          const a=db.auftraege[0];
          a.teileEinbau={'material:0':{status:'verbaut',ref:ahFitRef(a,'material',0),am:new Date().toISOString(),
            von:[CURRENT_PROFILE.vorname,CURRENT_PROFILE.nachname].join(' ').trim(),actor:CURRENT_PROFILE.id}};
          Object.assign(db.kunden[0],{strasse:'Musterweg 2',plz:'4132',ort:'Muttenz'});
          saveDb();await ahSyncFlush();
          Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'});
          openRechnungFromAuftrag(1);
        }""")
        check=admin.locator('#ah-preflight')
        check.wait_for()
        assert admin.evaluate("_positionen.map(p=>p.typ)") == ['arbeit','material','diverses']
        panel=admin.locator('#ia-panel')
        assert panel.is_hidden()
        # Vertrauliche Kalkulation ist freiwillig und wird nie Teil der Rechnungskontrolle.
        before=admin.evaluate('JSON.stringify(_positionen)')
        assert not mechanic.evaluate('ahMargin.allowed()')
        assert not admin.locator('#mc-dialog').count()
        admin.evaluate("""async()=>{
          await ahSyncRpc('ah_cost_sheet',{p_job:1,p_revision:0,p_values:{hours:1,rate:60,material:28,external:5}});
          await ahCost.refresh();
        }""")
        admin.wait_for_function("ahCost.costsReady")
        mc=admin.locator('#mc-dialog')
        mc_open=admin.locator('#mc-invoice')
        mc_open.click()
        mc.wait_for()
        admin.wait_for_function("!document.querySelector('#mc-goals fieldset').disabled")
        assert 'CHF 254.50' in mc.locator('#mc-total').inner_text(),mc.inner_text()
        assert 'CHF 12.00' in mc.locator('#mc-material').inner_text()
        assert mc.locator('#mc-class-0').input_value()=='oil'
        mc.locator('#mc-goals summary').click()
        mc.locator('#mc-goal-oil').fill('100')
        assert mc.locator('#mc-save').is_disabled()
        mc.locator('#mc-goal-oil').fill('35,00')
        assert '21.55' in mc.locator('#mc-result-0').inner_text()
        mc.locator('#mc-save').click()
        admin.wait_for_function("document.querySelector('#mc-status').textContent.includes('Garage gespeichert')")
        for width in [1440,820,390,320]:
            admin.set_viewport_size({'width':width,'height':844})
            assert mc.evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
        mc.locator('#mc-close').click()
        assert not mc.count() and panel.is_hidden()
        assert admin.evaluate('JSON.stringify(_positionen)')==before
        admin.locator('#prab-2').fill('25')
        mc_open.click()
        admin.wait_for_function("document.querySelector('#mc-goal-oil')?.value==='35'")
        assert 'CHF 2.00' in mc.locator('#mc-material').inner_text()
        assert 'CHF 28.75' in mc.locator('#mc-result-0').inner_text()
        assert '10.00 weniger' in mc.locator('#mc-drift').inner_text()
        admin.keyboard.press('Escape')
        mc.wait_for(state='detached')
        admin.locator('#prab-2').fill('100')
        mc_open.click()
        assert '-28.00' in mc.locator('#mc-material').inner_text()
        assert 'kein Erlös' in mc.locator('#mc-result-0').inner_text()
        mc.locator('#mc-close').click()
        admin.locator('#prab-2').fill('0')
        admin.locator('#pmenge-2').fill('3')
        mc_open.click()
        assert mc.locator('#mc-mat').input_value()==''
        assert 'Kosten offen' in mc.locator('#mc-total').inner_text()
        mc.locator('#mc-unit-0').fill('12')
        assert '24.00' in mc.locator('#mc-material').inner_text()
        admin.evaluate("document.querySelector('#pmenge-2').value=2")
        mc.wait_for(state='detached')
        admin.locator('#pmenge-2').fill('2')
        admin.locator('#ppreis-2').fill('')
        mc_open.click()
        assert not mc.count()
        admin.locator('#ppreis-2').fill('20')
        assert admin.evaluate('JSON.stringify(_positionen)')==before
        admin.set_viewport_size({'width':1440,'height':1000})
        admin.locator('#ia-check').click()
        panel.wait_for()
        for text in ['Ersatzwagen','Altreifen','Reifenhotel','Verschleisssensor']:
            assert text not in check.inner_text() and text in panel.inner_text()
        for width in [1440,820,390,320]:
            admin.set_viewport_size({'width':width,'height':844})
            assert admin.locator('#modal-rechnung .modal-body').evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
            assert panel.evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
        disposal=panel.locator('[data-ia="disposal"]')
        assert disposal.locator('.ia-apply').is_disabled()
        disposal.locator('.ia-qty').fill('3')
        disposal.locator('.ia-price').fill('6,50')
        assert '19.50' in disposal.locator('output').inner_text()
        assert admin.evaluate('JSON.stringify(_positionen)')==before
        disposal.locator('.ia-apply').click()
        assert admin.evaluate("_positionen.length===4 && _positionen[3].menge===3 && _positionen[3].preis===6.5")
        panel.locator('[data-ia="loan"] .ia-skip').click()
        assert admin.evaluate('_positionen.length===4')
        panel.locator('.ia-undo').first.click()
        assert admin.evaluate('JSON.stringify(_positionen)')==before
        admin.locator('#ia-check').click()
        assert panel.is_hidden()
        assert admin.evaluate("""()=>{const a={...db.auftraege[0],zeiterfassung:[{start:'2026-01-05T07:00:00Z',stop:'2026-01-05T08:30:00Z'}]};
          return ahAuditInvoice(a,_positionen,ahBillSnapshot(a)).review.some(v=>v.includes('1.50 h'))}""")
        assert admin.evaluate("""()=>{
          const a={...db.auftraege[0],zeiterfassung:[{start:'2026-01-05T07:00:00Z',stop:'2026-01-05T09:00:00Z'}]};
          const rows=[{typ:'arbeit',beschreibung:'Service pauschal',menge:1,preis:300,rabatt:0}];
          const result=ahAuditInvoice(a,rows,ahBillSnapshot(a));
          return result.info.some(t=>t.includes('Zeitabgleich offen')&&t.includes('2.00 h erfasst')) &&
            !result.review.some(t=>t.includes('Arbeitspositionen 1.00 h'));
        }""")
        assert admin.evaluate("""()=>{
          const rows=_positionen.map(p=>({...p}));rows[0].menge=.5;rows[0].preis=350;
          const result=ahAuditInvoice(db.auftraege[0],rows,ahBillSnapshot(db.auftraege[0]));
          return result.review.some(t=>t.startsWith('Menge weicht'))&&result.review.some(t=>t.startsWith('Einzelpreis weicht'));
        }""")
        admin.set_viewport_size({'width':390,'height':844})
        admin.locator('#ppreis-2').fill('')
        assert 'Preisfeld' in check.inner_text()
        assert not admin.locator('#ah-checked').count()
        admin.locator('#ppreis-2').fill('0')
        assert 'gratis' in check.inner_text()
        admin.locator('#ah-checked').check()
        admin.locator('#ppreis-2').fill('20')
        assert not admin.locator('#ah-checked:checked').count()
        admin.locator('#pos-tbody tr').nth(1).locator('.pos-del').click()
        assert 'Fehlt' in check.inner_text() and '40.00' in check.inner_text()
        admin.evaluate('addPosition({typ:"arbeit",beschreibung:"Diagnose",menge:1,preis:175,rabatt:10})')
        assert 'doppelt' in check.inner_text()
        admin.evaluate('removePosition(_positionen.at(-1)._id)')
        unit_id=admin.evaluate('addPosition({typ:"arbeit",beschreibung:"Diagnose mit Zeiteinheit",menge:90,preis:2.5,einheit:"Min."});_positionen.at(-1)._id')
        assert admin.locator('#pmenge-'+str(unit_id)).get_attribute('aria-label')=='Menge in Min.'
        assert 'Min.' in admin.locator('tr[data-pid="'+str(unit_id)+'"]').inner_text()
        for width in [320,390,1440]:
            admin.set_viewport_size({'width':width,'height':844})
            assert admin.locator('#modal-rechnung .modal-body').evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
        admin.set_viewport_size({'width':390,'height':844})
        admin.evaluate('removePosition('+str(unit_id)+')')
        admin.locator('#btn-save-rechnung').click()
        assert admin.evaluate('db.rechnungen.length===0')
        for width in [390,320,1440]:
            admin.set_viewport_size({'width':width,'height':844})
            modal=admin.locator('#modal-rechnung .modal-body')
            assert modal.evaluate("(e)=>e.scrollWidth<=e.clientWidth+1"),modal.evaluate("(e)=>[e.scrollWidth,e.clientWidth]")
            check.screenshot(path=str(artifacts/('control-'+str(width)+'.png')))
        admin.set_viewport_size({'width':390,'height':844})
        admin.locator('#pos-tbody tr').first.screenshot(path=str(artifacts/'control-line.png'))
        admin.locator('#ah-checked').check()
        admin.locator('#btn-save-rechnung').click()
        admin.wait_for_function("db.rechnungen.length===1 && !ahBills.busy")
        saved=admin.evaluate('db.rechnungen[0].pruefung.hinweise')
        assert any('Fehlt' in hint for hint in saved) and any('40.00' in hint for hint in saved)
        assert not any('Altreifen' in hint for hint in saved)
        assert not any(x in json.dumps(saved) for x in ['Materialmarge','Deckungsbeitrag','Mindestmarge','28.75'])
        assert admin.evaluate('db.rechnungen[0].subtotal===307.50')
        assert not errors,errors
        print('Prüfung, Sperre, Abweichungen, Bestätigung, Mobilansicht und unveränderte Positionen bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
