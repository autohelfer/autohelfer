"""Test der Abrechnung mit synthetischen Daten und isolierten Browsern."""
import json,subprocess,urllib.request,os,shutil
from pathlib import Path
from email import policy
from email.parser import BytesParser
import fitz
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
                if url==base+'/': request.fulfill(status=200,content_type='text/html',body=urllib.request.urlopen(base+'/').read().decode().replace("window.location.href='mailto:'","window.testMail='mailto:'"))
                elif url.startswith(base): request.continue_()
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
        admin.evaluate("""async()=>{
          window.open=()=>({location:{replace:s=>window.testUrl=s},close(){}});
          Object.assign(db.kunden[0],{email:'m@example.org',mobile:'079 000 00 00',strasse:'Testweg',plz:'4000',ort:'Basel'});
          saveDb();await ahSyncFlush();ahSheet.open(1);
        }""")
        panel=admin.locator('#ah-message')
        admin.locator('[data-sheet=message]').click()
        admin.locator('#ahx-ok').wait_for()
        assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        assert admin.locator('#ahx-go').is_disabled()
        assert 'Werkstatttermin' in admin.locator('#ahx-text').input_value()
        language=panel.locator('#ahx-lang')
        content=panel.locator('#ahx-text')
        original=content.input_value()
        admin.locator('#ahx-ok').check()
        language.select_option('fr')
        assert 'rendez-vous à l’atelier' in content.input_value()
        assert 'Confirmation du rendez-vous' in panel.locator('#ahx-subject').input_value()
        assert not admin.locator('#ahx-ok').is_checked() and admin.locator('#ahx-go').is_disabled()
        content.fill('Texte personnel à conserver')
        language.select_option('it')
        assert 'appuntamento in officina' in content.input_value()
        panel.locator('#ahx-mode').select_option('question')
        assert 'domanda sui lavori' in content.input_value()
        panel.locator('#ahx-mode').select_option('appointment')
        language.select_option('fr')
        assert content.input_value()=='Texte personnel à conserver'
        language.select_option('de')
        assert original==content.input_value()
        admin.locator('#ahx-ok').check()
        # Eine Reparaturfreigabe oder ein geöffneter Auftragsdialog ist keine Kontaktberechtigung.
        admin.locator('#ahx-go').click()
        admin.wait_for_function("el('ahx-status').innerText.includes('Kontaktberechtigung')")
        assert not admin.evaluate("window.testUrl")
        assert admin.locator('#ahx-done').is_hidden()
        admin.evaluate("""async()=>{
          await ahSyncRpc('ah_contact_manage',{p_action:'consent',p_rev:0,p_request:crypto.randomUUID(),
            p_data:{customer:1,purpose:'job_message',channel:'wa',state:'ok',dest:'41790000000',
              source:'Synthetisch vereinbarte Auftragsnachricht',attested:true}});
        }""")
        admin.locator('#ahx-go').click()
        admin.locator('#ahx-done').wait_for()
        assert admin.evaluate("testUrl.startsWith('https://wa.me/41790000000?text=')")
        assert admin.evaluate("async()=>!(await ahSyncRpc('ah_sales_read'))['a:1']")
        admin.locator('#ahx-done').click()
        panel.wait_for(state='hidden')
        assert admin.evaluate("async()=> (await ahSyncRpc('ah_sales_read'))['a:1'].data.log[0].job") == 1
        admin.locator('[data-sheet=approval]').click()
        admin.locator('#aha-reviewed').check()
        admin.locator('[data-approval=create]').click()
        admin.locator('[data-approval=message]').click()
        assert 'freigabe.html?lang=de#' in admin.locator('#ahx-text').input_value()
        secret=content.input_value().split('#')[-1].splitlines()[0]
        language.select_option('it')
        assert 'freigabe.html?lang=it#'+secret in content.input_value()
        assert 'preventivo' in content.input_value()
        admin.locator('#ahx-close').click()
        admin.locator('[data-approval=close]').click()
        admin.evaluate("""async()=>{
          ahSheet.close();
          db.kunden[0].emailRechnung='rechnung+test@example.org';
          Object.assign(db.auftraege[0],{status:'freigegeben'});saveDb();await ahSyncFlush();
          Object.assign(FIRMA,{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel',qr_iban:'CH4431999123000889012'});
          openRechnungFromAuftrag(1);
        }""")
        admin.locator('#ah-checked').check()
        admin.locator('#btn-save-rechnung').click()
        admin.wait_for_function("db.rechnungen.length===1&&!ahBills.busy")
        admin.evaluate("rechnungEmailLink(db.rechnungen[0])")
        language.select_option('fr')
        assert 'facture ' in content.input_value() and 'CHF' in content.input_value()
        assert 'jointe' in content.input_value()
        language.select_option('it')
        assert 'fattura ' in content.input_value() and 'allegato' in content.input_value()
        language.select_option('de')
        assert 'EML-Datei' in panel.inner_text()
        assert 'Rechnung ausgestellt auf' in panel.inner_text()
        assert 'rechnung+test@example.org' in panel.inner_text()
        # Die freigegebene Rechnungsadresse hat Vorrang vor der allgemeinen E-Mail.
        assert 'Im Anhang' in content.input_value()
        content.fill('Im Anhang die Rechnung. Danke für den Besuch.')
        admin.locator('#ahx-ok').check()
        admin.locator('#ahx-manual').check()
        assert 'Im Anhang' not in content.input_value()
        content.fill('Bitte den Betrag prüfen.')
        admin.locator('#ahx-manual').uncheck()
        assert content.input_value()=='Im Anhang die Rechnung. Danke für den Besuch.'
        admin.locator('#ahx-manual').check()
        assert admin.locator('#ahx-go').is_disabled()
        admin.locator('#ahx-ok').check()
        admin.locator('#ahx-go').click()
        admin.locator('#ahx-done').wait_for()
        assert admin.evaluate("testMail.startsWith('mailto:rechnung+test@example.org?')")
        assert 'Bitte den Betrag prüfen.' in admin.evaluate('decodeURIComponent(testMail)')
        assert 'Im Anhang' not in admin.evaluate('decodeURIComponent(testMail)')
        assert not admin.evaluate("db.rechnungen[0].sent_log.length")
        admin.locator('#ahx-close').click()
        admin.evaluate("window.testMail='';rechnungEmailLink(db.rechnungen[0])")
        admin.locator('#ahx-pdf').wait_for()
        assert admin.locator('#ahx-done').is_hidden()
        with admin.expect_download() as preview:
            admin.locator('#ahx-pdf').click()
        pdf=preview.value.path().read_bytes()
        assert pdf.startswith(b'%PDF-') and admin.locator('#ahx-done').is_hidden()
        with fitz.open(stream=pdf,filetype='pdf') as doc:
            visible=' '.join(page.get_text() for page in doc)
            assert 'Testgarage' in visible and 'Diagnose' in visible and 'Empfangsschein' in visible
        for width,height in ((1440,1000),(768,1024),(390,844)):
            admin.set_viewport_size({'width':width,'height':height})
            assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        subject=admin.locator('#ahx-subject')
        subject.fill('Überprüfung · facture été · '+'Rechnung '*8)
        content.fill('Grüezi\n\nVielen Dank für Ihren Auftrag.\n\nFreundliche Grüsse')
        admin.locator('#ahx-ok').check()
        panel.screenshot(path=str(artifacts/'message.png'))
        with admin.expect_download() as download:
            admin.locator('#ahx-go').click()
        admin.locator('#ahx-done').wait_for()
        assert admin.locator('#ahx-go').is_disabled()
        assert download.value.suggested_filename.endswith('.eml')
        mail=BytesParser(policy=policy.default).parsebytes(download.value.path().read_bytes())
        assert mail['X-Unsent']=='1' and mail['To']=='rechnung+test@example.org'
        assert str(mail['Subject'])==subject.input_value().strip()
        assert mail.get_body().get_content().replace('\r\n','\n')==content.input_value()
        attachment,=mail.iter_attachments()
        assert attachment.get_content_type()=='application/pdf' and attachment.get_payload(decode=True)==pdf
        assert not admin.evaluate("testMail")
        assert not admin.evaluate("db.rechnungen[0].sent_log.length")
        admin.locator('#ahx-done').click()
        panel.wait_for(state='hidden')
        assert admin.evaluate("db.rechnungen[0].sent_log[0].via")=='email'
        stamp=admin.evaluate("db.rechnungen[0].sent_log[0].at")
        assert stamp.endswith('Z')
        admin.evaluate("window.testUrl='';rechnungWaLink(db.rechnungen[0])")
        admin.locator('#ahx-body details summary').click()
        sent_day=admin.evaluate("at=>formatDateDE(new Date(at).toLocaleDateString('sv-SE',{timeZone:'Europe/Zurich'}))",stamp)
        assert sent_day in admin.locator('#ahx-body details').inner_text()
        assert 'Rechnung ausgestellt auf' in panel.inner_text()
        admin.locator('#ahx-ok').check()
        admin.evaluate("""async()=>{
          const profile=(await ahSyncRpc('ah_sales_read'))['a:1'];
          await ahSyncRpc('ah_sales_save',{p_key:'a:1',p_rev:profile.rev,p_data:{...profile.data,wa:{state:'stop',dest:'41790000000'}}});
        }""")
        admin.locator('#ahx-go').click()
        admin.wait_for_function("el('ahx-status').innerText.includes('Freigabe verändert')")
        assert not admin.evaluate("window.testUrl")
        # Neuer Zahlungsstand seit der Vorschau. Der alte Entwurf darf nicht mehr hinaus.
        admin.locator('#ahx-close').click()
        admin.evaluate("rechnungEmailLink(db.rechnungen[0])")
        admin.locator('#ahx-ok').check()
        downloads=[]
        admin.on('download',lambda d:downloads.append(d.suggested_filename))
        assert admin.evaluate('''async()=>{
            const r=db.rechnungen[0];
            return await ahBills.change([{...r,bezahlt:40,bezahltAm:isoDate(),zahlungsart:'Bar',updatedAt:new Date().toISOString()}]);
        }''')
        admin.locator('#ahx-go').click()
        admin.wait_for_function("el('ahx-status').innerText.includes('Freigabe verändert')")
        assert not downloads and admin.locator('#ahx-done').is_hidden()
        admin.locator('#ahx-close').click()
        admin.evaluate("rechnungEmailLink(db.rechnungen[0])")
        admin.locator('#ahx-ok').wait_for()
        due=admin.evaluate("chf(rSaldo(db.rechnungen[0]))")
        assert 'CHF '+due in content.input_value() and 'offen' in content.input_value()
        assert 'Bereits bezahlt CHF 40.00' in content.input_value() and 'Im Anhang' not in content.input_value()
        assert admin.locator('#ahx-pdf').is_hidden()
        assert 'Nur Text' in panel.inner_text()
        admin.locator('#ahx-ok').check()
        admin.locator('#ahx-go').click()
        admin.wait_for_function("el('ahx-status').innerText.includes('bleibt unverändert')")
        assert admin.locator('#ahx-done').is_hidden()
        assert not downloads and admin.evaluate("db.rechnungen[0].sent_log.length") == 1
        assert 'CHF '+due in admin.evaluate("decodeURIComponent(testMail)")
        admin.evaluate('ahSyncDisconnect(true)')
        assert not panel.text_content()
        assert not errors,errors
        print('Auftragsnachricht, Kundenfreigabe und Rechnungsentwurf, Bestätigung und STOP ohne realen Versand bestanden')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
