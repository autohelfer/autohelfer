"""Rechnungen und Salden mit synthetischen Daten und isolierten Browsern."""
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
        # Alle Daten bleiben im lokalen Testserver. Kein Zahlungsdienst wird aufgerufen.
        admin.set_default_timeout(12000)
        sid=admin.evaluate("""async()=>{
          Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel',
            qr_iban:'CH4431999123000889012',mahnung1_gebuehr:0,mahnung2_gebuehr:20,mahnung3_gebuehr:40});
          db.kunden[0].email='test@example.test';
          const rows=[1,2,3,4].map(id=>({id,auftragId:id,kundeId:1,datum:'2025-12-30',
            qrr:buildQRR('25'+String(id).padStart(4,'0')),status:'ausstehend',total:108.1,
            snapshot:ahBillSnapshot(db.auftraege[id-1]),subtotal:id===2?99.99:100,mwst:8.1,mwstBetrag:8.1,
            positionen:[{menge:1,preis:id===2?99.99:100,zwischensumme:id===2?99.99:100,typ:'arbeit',beschreibung:'Kontrolle'}]}));
          await ahSyncRpc('ah_invoice_commit',{p_request_id:ahSyncUuid(),p_payload:{action:'import',rows}});
          await ahBills.refresh();showPage('rechnungen');return rows[0].qrr;
        }""")
        other,_=open_page('admin',width=820)
        other.wait_for_function("AH_SYNC.phase==='ready'&&db.rechnungen.length===4")
        assert len(sid)==27
        def act(i,action):
            admin.locator(f'#page-rechnungen tr[data-rid="{i}"] [data-ri-action="more"]').click()
            admin.locator(f'#ri-actions [data-ri-action="{action}"]').click()
        def document(i=1,reminder=False):
            if reminder: admin.evaluate("ahFin.print(1,true)")
            else: act(i,'pdf')
            frame=admin.locator('#print-overlay iframe')
            frame.wait_for()
            src=frame.get_attribute('srcdoc')
            admin.evaluate("closePrintOverlay()")
            return src
        def payment(i,value,method,day='2025-12-31'):
            admin.evaluate("i=>openTeilzahlungModal(i)",i)
            admin.locator('#tz-betrag').fill(value)
            admin.locator('#tz-art').select_option(method)
            admin.locator('#tz-datum').fill(day)
            admin.locator('#tz-save').click()
            admin.locator('#teilzahl-overlay').wait_for(state='detached')
            admin.wait_for_function('!ahBills.busy')
        out=admin_context.new_page()
        def scan(doc,amount):
            out.set_content(doc)
            assert out.locator('.qrb-qr-img').count()==1
            assert amount in out.locator('.qrb-amt').first.inner_text()
            if os.environ.get('FIN_QR_SCAN')!='1':return
            # Unabhängiger Lesetest direkt am Bild und im gerenderten PDF.
            from PIL import Image,ImageOps
            from io import BytesIO
            import base64,fitz,zxingcpp
            def read(im):
                qr=zxingcpp.read_barcode(ImageOps.expand(im.convert('L'),border=40,fill=255),formats=zxingcpp.BarcodeFormat.QRCode)
                return qr.text.splitlines() if qr else []
            raw=out.locator('.qrb-qr-img').first.get_attribute('src')
            lines=read(Image.open(BytesIO(base64.b64decode(raw.split(',')[1]))))
            assert lines[18:20]==[amount,'CHF'] and lines[27:29]==['QRR',sid],lines
            with fitz.open(stream=out.pdf(prefer_css_page_size=True,print_background=True),filetype='pdf') as pdf:
                page=pdf[-1]
                box,=[fitz.Rect(item['bbox']) for item in page.get_image_info() if item['width']==460]
                for dpi in [300,210,150,450,600]:
                    pix=page.get_pixmap(dpi=dpi,colorspace=fitz.csGRAY,clip=box+(-5,-5,5,5))
                    decoded=read(Image.frombytes('L',(pix.width,pix.height),pix.samples))
                    if decoded:break
                assert decoded==lines
                print('QR und PDF',amount,'CHF · QRR identisch ·',len(pdf),'Seiten',flush=True)
        original=document()
        scan(original,'108.10')
        rounded=document(2)
        assert 'Rundung' in rounded and '+0.01' in rounded
        admin.set_viewport_size({'width':390,'height':844})
        payment(1,'40','Bar')
        doc=document()
        assert 'Bereits bezahlt' in doc and '40.00' in doc and 'Noch offen' in doc and '68.10' in doc
        scan(doc,'68.10')
        assert '68.10' not in original
        admin.evaluate("db.kunden[0].email='test@example.test';rechnungEmailLink(db.rechnungen[0])")
        admin.locator('#ahx-text').wait_for()
        for lang in ['de','it','fr']:
            admin.locator('#ahx-lang').select_option(lang)
            message=admin.locator('#ahx-text').input_value()
            assert '68.10' in message and '108.10' not in message and '40.00' in message,message
        admin.locator('#ahx-close').click()
        admin.evaluate("GARAGE.wallee_payment_link='https://example.test/pay?amount=108.10&lang=de'")
        act(1,'link')
        url=admin.locator('#wallee-overlay .ri-url').inner_text()
        assert 'amount=68.10' in url and url.count('amount=')==1 and 'currency=CHF' in url,url
        admin.evaluate('closeWalleeOverlay()')
        def stage(n,amount):
            assert admin.evaluate("""n=>ahBills.change([{...db.rechnungen[0],mahnstufe:n,status:'mahnung'}])""",n)
            scan(document(reminder=True),amount)
        stage(1,'68.10')
        stage(2,'88.10')
        stage(3,'108.10')
        admin.evaluate('mahnungZuruecksetzen(1)')
        admin.locator('#confirm-ok').click()
        admin.wait_for_function('db.rechnungen[0].mahnstufe===2&&!ahBills.busy')
        scan(document(),'88.10')
        assert admin.evaluate("db.rechnungen[0].zahlungen.length===1")
        payment(1,'68.10','Karte')
        scan(document(),'20.00')
        act(1,'cancel')
        admin.locator('#fin-kind').wait_for()
        assert 'Offene Gebühr CHF 20.00' in admin.locator('#fin-correction').inner_text()
        admin.locator('#fin-correction [data-dismiss]').click()
        assert admin.evaluate("db.rechnungen[0].status==='mahnung'")
        lead,_=open_page('finLead',width=390)
        lead.set_default_timeout(15000)
        lead.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && db.rechnungen.length===4")
        lead.evaluate("showPage('rechnungen')")
        lead.locator('#fin-reviews summary').click()
        lead.locator('#fin-refresh').wait_for()
        def correct(i,kind,amount=None,target=None):
            print('Prüfe',kind,flush=True)
            act(i,'correction')
            form=admin.locator('#fin-correction')
            form.locator('#fin-kind').select_option(kind)
            if kind in ('credit','loss'):
                assert 'Externe Belegnummer' in form.locator('#fin-proof-label').inner_text()
                assert 'Treuhand' in form.locator('#fin-help').inner_text()
            if amount: form.locator('#fin-amount').fill(amount)
            if target: form.locator('#fin-target').select_option(str(target))
            if kind=='extra':form.locator('#fin-method').select_option('Überweisung')
            form.locator('#fin-reason').fill('Begründung <Test>')
            form.locator('#fin-proof').fill('Dokument '+kind)
            assert form.locator('section').evaluate("e=>e.scrollWidth<=e.clientWidth+1")
            form.locator('#fin-confirm').check()
            old=admin.evaluate('i=>db.rechnungen.find(b=>b.id===i)._rev',i)
            form.locator('#fin-save').click()
            form.wait_for(state='detached')
            admin.evaluate('ahBills.refresh()')
            assert old==admin.evaluate('i=>db.rechnungen.find(b=>b.id===i)._rev',i)
            lead.locator('#fin-refresh').click()
            approve=lead.locator('#fin-list [data-decision="approve"]')
            approve.wait_for()
            assert 'Dokument '+kind in lead.locator('#fin-list').inner_text()
            assert lead.locator('#fin-list').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            approve.click()
            lead.locator('#confirm-ok').click()
            approve.wait_for(state='detached')
            lead.locator('#fin-refresh').wait_for()
            assert 'Freigegeben und gebucht' in lead.locator('#fin-list').inner_text()
            admin.evaluate('ahBills.refresh()')
            admin.wait_for_function('v=>db.rechnungen.find(b=>b.id===v[0])._rev>v[1]',arg=[i,old])
        correct(1,'waive')
        assert 'Empfangsschein' not in document()
        payment(2,'40','Twint')
        other.evaluate("ahBills.refresh()")
        other.evaluate("showPage('rechnungen');showRechnungDetail(2)")
        detail=other.locator('#fin-detail')
        assert '68.10' in detail.inner_text()
        other.locator('#rd-ki-box summary').click()
        other.locator('#btn-draft-invoice').click()
        draft=other.locator('#rd-ki-text')
        assert draft.input_value().strip() and '108.10' not in draft.input_value() and '68.10' not in draft.input_value()
        draft.fill('Persönliche Ergänzung im Entwurf')
        other.evaluate("ahFin.print(2)")
        other.locator('#print-overlay iframe').wait_for()
        assert '68.10' in other.locator('#print-overlay iframe').get_attribute('srcdoc')
        payment(2,'20','Karte')
        other.evaluate("ahBills.refresh()")
        assert not other.locator('#print-overlay').count()
        assert draft.input_value()=='Persönliche Ergänzung im Entwurf'
        assert '48.10' in detail.inner_text() and '68.10' not in detail.inner_text()
        other.evaluate('''Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>window.testCopied=t}})''')
        detail.locator('button').click()
        other.wait_for_function("window.testCopied?.includes('Noch offen CHF 48.10')")
        assert '108.10' not in other.evaluate('testCopied')
        assert other.evaluate("sessionStorage.getItem('ah_print_doc')") is None
        other.evaluate("ahFin.print(2)")
        assert '48.10' in other.locator('#print-overlay iframe').get_attribute('srcdoc')
        correct(2,'transfer','60',3)
        assert admin.evaluate("db.rechnungen[1].bezahlt===0&&db.rechnungen[2].bezahlt===60")
        admin.set_viewport_size({'width':820,'height':1000})
        admin.locator('#fin-day summary').click()
        admin.locator('#fin-date').fill('2025-12-31')
        info=admin.locator('#fin-movements').inner_text()
        assert '168.10' in info and 'Twint CHF 40.00' in info and '30.12.2025' in info and '31.12.2025' in info,info
        correct(3,'credit','10')
        assert '38.10' in document(3)
        correct(3,'loss','38.10')
        assert 'Empfangsschein' not in document(3)
        correct(4,'extra','120')
        assert 'Guthaben CHF 11.90' in admin.locator('tr[data-rid="4"] .ri-status').inner_text()
        correct(4,'hold')
        assert 'Guthaben CHF 120.00' in admin.locator('tr[data-rid="4"] .ri-status').inner_text()
        assert 'Empfangsschein' not in document(4)
        correct(4,'refund','120')
        assert admin.evaluate("db.rechnungen[3].status==='storniert'&&db.rechnungen[3].bezahlt===0")
        act(2,'cancel')
        admin.locator('#confirm-ok').click()
        admin.wait_for_function("db.rechnungen[1].status==='storniert'&&!ahBills.busy")
        assert 'Empfangsschein' not in document(2)
        assert not errors,errors
        print('FIN-01 · Zahlungswege, Belegstand, zwei Sitzungen, Korrekturen und Tagesabschluss bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
