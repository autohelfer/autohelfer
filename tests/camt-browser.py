"""Bankabgleich mit synthetischen Daten und isolierten Browsern."""
import json,subprocess,urllib.request,os,shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
artifacts=Path(os.environ.get('TEST_ARTIFACT_DIR',str(root/'test-results')))
artifacts.mkdir(parents=True,exist_ok=True)
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,env={**os.environ,'AH_TEST_FINANCE':'1'},stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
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

        admin.set_viewport_size({'width':390,'height':844})
        other,_=open_page('admin',width=390)
        other.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        refs=admin.evaluate("""async()=>{
          FIRMA.iban='CH9300762011623852957';
          FIRMA.zahlungsfrist_tage=10;FIRMA.mahnung1_frist_tage=2;
          const rows=[1,2,3].map(id=>({id,auftragId:id,kundeId:1,datum:isoDate(-60),qrr:buildQRR('25'+String(id).padStart(4,'0')),snapshot:id===3?{firma:{mahnung1_gebuehr:0}}:undefined,status:'ausstehend',total:145.5,bezahlt:id===3?50:0,positionen:[]}));
          await ahSyncRpc('ah_invoice_commit',{p_request_id:ahSyncUuid(),p_payload:{action:'import',rows}});
          await ahBills.refresh();showPage('debitoren');return rows.map(r=>r.qrr)
        }""")
        today=admin.evaluate("isoDate()")
        def tx(i=0,amt='145.50',code='AA5'):
            qrr=refs[i]
            return f'<TxDtls><Refs><AcctSvcrRef>{code}</AcctSvcrRef></Refs><Amt Ccy="CHF">{amt}</Amt><RmtInf><Strd><CdtrRefInf><Tp><CdOrPrtry><Prtry>QRR</Prtry></CdOrPrtry></Tp><Ref>{qrr}</Ref></CdtrRefInf></Strd></RmtInf></TxDtls>'
        def entry(data=None,amt='145.50',code='ENTRY007'):
            data=data or tx()
            return f'<Ntry><Amt Ccy="CHF">{amt}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>{today}</Dt></BookgDt><AcctSvcrRef>{code}</AcctSvcrRef><NtryDtls>{data}</NtryDtls></Ntry>'
        def xml(rows):
            return f'<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>CH9300762011623852957</IBAN></Id></Acct>{rows}</Stmt></BkToCstmrStmt></Document>'
        d=admin.locator('#ah-bank')
        def load(doc):
            admin.locator('#page-debitoren input[type=file]').set_input_files({'name':'test.xml','mimeType':'application/xml','buffer':doc.encode()})
            d.wait_for()
            admin.wait_for_function("!document.querySelector('#ah-bank [role=status]').textContent.includes('wird geprüft')")
        def close():
            d.locator('header button').click()
            d.wait_for(state='hidden')
        def choose():
            d.locator('#ahb-all').click()
            assert d.locator('#ahb-go').is_disabled()
            d.locator('#ahb-confirm').check()
            assert d.locator('#ahb-go').is_enabled()
        due=admin.locator('#ah-due')
        assert '3 fällig' in due.inner_text(),due.inner_text()
        due.locator('summary').first.click()
        due.locator('details details summary').first.click()
        assert 'Zahlungserinnerung' in due.inner_text() and 'Guten Tag' in due.inner_text()
        assert not admin.evaluate('db.rechnungen.some(r=>r.mahnstufe)')
        load('<falsch/>')
        assert 'gültigen Kontoauszug' in d.inner_text()
        close()
        base_entry=entry()
        for val in [xml(base_entry.replace('CRDT','DBIT')),xml(base_entry.replace('BOOK','PDNG')),
                    xml(base_entry.replace('<Sts>','<RvslInd>true</RvslInd><Sts>')),xml(base_entry.replace('CHF','EUR')),
                    xml(base_entry.replace(refs[0],refs[0]+'6')),xml(entry(tx(0,'135.50'),'135.50')),
                    xml(base_entry.replace('<AcctSvcrRef>ENTRY007</AcctSvcrRef>','').replace('AA5','NOTPROVIDED')),
                    xml(base_entry).replace('CH9300762011623852957','CH4431999123000889012'),
                    xml(entry(tx(2,'95.45'),'95.45')),xml(base_entry+base_entry),
                    xml(entry(tx()+tx(1,code='BB6'))),xml(base_entry+entry(tx(1)))]:
            load(val)
            assert '0 eindeutige Treffer' in d.inner_text() and d.locator('#ahb-go').count()==0,d.inner_text()
            close()
        load(xml(entry(tx(2,'95.50',code='CC7'),'95.50')))
        assert 'Restzahlung einzeln prüfen' in d.inner_text()
        assert d.locator('#ahb-all').is_hidden()
        assert not d.locator('[data-bank]').is_checked()
        close()
        load(xml(base_entry))
        assert d.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        choose()
        close()
        assert not admin.evaluate('db.rechnungen[0].bezahlt')
        load(xml(base_entry))
        choose()
        other.evaluate("""async()=>{await ahBills.refresh();await ahBills.change([{...db.rechnungen[0],updatedAt:new Date().toISOString()}]);}""")
        d.locator('#ahb-go').click()
        d.get_by_text('Übernahme nicht bestätigt.',exact=False).wait_for()
        assert not admin.evaluate('db.rechnungen[0].bezahlt')
        close()
        batch=xml(entry(tx()+tx(1,code='BB6'),'291.00'))
        load(batch)
        assert '2 eindeutige Treffer' in d.inner_text(),d.inner_text()
        choose()
        assert '291.00' in d.locator('#ahb-go').inner_text()
        d.locator('#ahb-go').click()
        d.get_by_text('2 Rechnungen als bezahlt markiert.',exact=False).wait_for()
        close()
        assert '1 fällig' in due.inner_text()
        other.evaluate('ahBills.refresh()')
        assert other.evaluate('db.rechnungen.filter(r=>r.status==="bezahlt").length===2')
        load(batch)
        assert '0 eindeutige Treffer' in d.inner_text()
        close()
        assert admin.evaluate("(async()=>(await ahSyncRpc('ah_garage_archive')).bankMatches.length===2)()")
        if not due.locator('details').first.evaluate('e=>e.open'): due.locator('summary').first.click()
        due.locator('details details summary').first.click()
        assert 'CHF 95.50' in due.inner_text(),due.inner_text()
        admin.evaluate("FIRMA.qr_iban='CH4431999123000889012'")
        due.locator('[data-due]').first.click()
        admin.wait_for_function("db.rechnungen[2].mahnstufe===1 && !!document.querySelector('#print-overlay iframe')")
        doc=admin.locator('#print-overlay iframe').get_attribute('srcdoc')
        assert 'Zahlungserinnerung' in doc and '95.50' in doc and 'Bereits bezahlt' in doc
        assert admin.evaluate("!db.rechnungen[2].sent_log?.length")
        admin.evaluate('closePrintOverlay()')
        partial=xml(entry(tx(2,'95.50',code='CC7'),'95.50'))
        load(partial)
        d.locator('[data-bank]').check()
        d.locator('#ahb-confirm').check()
        d.locator('#ahb-go').click()
        d.get_by_text('1 Rechnung als bezahlt markiert.',exact=False).wait_for()
        close()
        assert admin.evaluate("db.rechnungen[2].bezahlt===145.5&&db.rechnungen[2].zahlungen.length===2")
        load(partial)
        assert '0 eindeutige Treffer' in d.inner_text()
        close()
        review_id=admin.evaluate("""async()=>{
            const r=db.rechnungen[0], id=ahSyncUuid();
            await ahSyncRpc('ah_finance_review',{p_actor:AH_SYNC.actor,p_garage:AH_SYNC.garage,p_action:'submit',
              p_input:{id,entry:{id:r.id,rev:r._rev,kind:'refund',day:finToday(),cents:14550,
                reason:'Test Rückzahlung',proof:'R-001'}}});
            return id;
        }""")
        assert admin.evaluate("db.rechnungen[0].bezahlt===145.50")
        lead,_=open_page('finLead',width=390)
        lead.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        lead.evaluate("id=>ahSyncRpc('ah_finance_review',{p_actor:AH_SYNC.actor,p_garage:AH_SYNC.garage,p_action:'approve',p_input:{id}})",review_id)
        admin.evaluate('ahBills.refresh()')
        admin.wait_for_function('db.rechnungen[0].bezahlt===0')
        load(xml(entry(tx(0,code='NEU1'),code='EINZEL-NEU1')))
        assert 'Nach Korrektur einzeln prüfen' in d.inner_text()
        assert d.locator('#ahb-all').is_hidden()
        d.locator('[data-bank]').check()
        d.locator('#ahb-confirm').check()
        d.locator('#ahb-go').click()
        d.get_by_text('1 Rechnung als bezahlt markiert.',exact=False).wait_for()
        close()
        assert admin.evaluate("db.rechnungen[0].zahlungen.map(p=>p.betrag).join(',')==='145.5,-145.5,145.5'")
        assert not errors,errors
        print('camt.053, Storno, QR, Sammelbuchung, Doppelschutz, Aktualisierung, Vorschau, Mahnung und Abbruch bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
