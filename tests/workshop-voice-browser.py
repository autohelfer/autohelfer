"""Werkstattdiktat: simulierte Erkennung, lokale SQL-Daten und gesperrte externe Requests."""
import json,os,shutil,subprocess,urllib.request
from pathlib import Path
from playwright.sync_api import expect,sync_playwright

root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','tests/support/workshop-server.mjs'],cwd=root,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
errors=[]
try:
    first=server.stdout.readline()
    if not first:raise RuntimeError(server.stderr.read())
    base='http://127.0.0.1:'+str(json.loads(first)['port'])
    fixture=json.load(urllib.request.urlopen(base+'/__test/seed'))
    fixture['data']['auftraege'][0]['mechNotizen']='Kontrolle gestartet.'
    sdk=urllib.request.urlopen(base+'/__test/sdk.js').read()
    request=urllib.request.Request(base+'/__test/rpc',data=json.dumps(dict(name='ah_workshop_import',args=dict(
        p_data=fixture['data'],p_request_id='4549a660-e5d2-4599-a3e2-8ef9b984342d'))).encode(),headers={'x-test-user':fixture['users']['admin']})
    assert json.load(urllib.request.urlopen(request))['error'] is None
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),headless=True,args=['--no-sandbox'])
        def open_page(user):
            context=browser.new_context(viewport={'width':390,'height':844},locale='de-CH',timezone_id='Europe/Zurich',service_workers='block')
            context.add_init_script('sessionStorage.setItem("test-user",'+json.dumps(fixture['users'][user])+');')
            def isolate(route):
                if route.request.url.startswith(base+'/'):return route.continue_()
                if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):return route.fulfill(status=200,content_type='text/javascript',body=sdk)
                return route.abort()
            context.route('**/*',isolate)
            page=context.new_page();page.set_default_timeout(7000);page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(base);page.wait_for_function("AH_SYNC.phase==='ready'&&!!AH_SYNC.channel&&ahShared.ready&&!AH_SYNC.pump")
            page.evaluate("""()=>{
              window.records=[];
              window.SpeechRecognition=class {
                start(){this.late=this.onresult;this.lateEnd=this.onend;records.push(this);this.onstart?.();}
                abort(){this.aborted=true;this.onend?.();}
              };
              window.heard=(text,final=true,record=records.at(-1))=>{
                const r=[{transcript:text}];r.isFinal=final;record.late({resultIndex:0,results:[r]});
              };
            }""")
            return page
        admin=open_page('admin');mechanic=open_page('pascal')
        def job_note(pg,id=1):return pg.evaluate('id=>db.auftraege.find(a=>a.id===id).mechNotizen||""',id)
        def open_job(id):
            mechanic.evaluate('id=>mfsOpen(id)',id)
            notes=mechanic.locator('#mfs-body [data-mf-section=notes]')
            if not notes.evaluate('n=>n.open'):notes.locator('summary').click()
        open_job(1)
        assert mechanic.evaluate('records.length')==0
        note=mechanic.locator('#mfs-notiz');mic=mechanic.locator('#mfs-mic-btn')
        mic.click();expect(mic).to_have_attribute('aria-pressed','true')
        assert mechanic.evaluate("records[0].lang==='de-CH'")
        mechanic.evaluate("heard('Bremsen vorne',false)")
        expect(note).to_have_value('Kontrolle gestartet. Bremsen vorne')
        mechanic.evaluate("heard('Bremsen vorne ersetzen, zwei Bremsscheiben.');heard('Bremsen vorne ersetzen, zwei Bremsscheiben.')")
        expect(note).to_have_value('Kontrolle gestartet. Bremsen vorne ersetzen, zwei Bremsscheiben.')
        assert job_note(mechanic)=='Kontrolle gestartet.'
        admin.evaluate('ahSyncRefresh()');assert job_note(admin)=='Kontrolle gestartet.'
        corrected='Kontrolle gestartet. Bremsen hinten ersetzen, zwei Bremsscheiben.'
        note.fill(corrected)
        assert mechanic.evaluate('records[0].aborted')
        assert job_note(mechanic)=='Kontrolle gestartet.'
        # Wechsel und Neuzeichnen erhalten nur den Entwurf des ursprünglichen Auftrags.
        open_job(2);mechanic.evaluate("heard('Verspäteter Befund',true,records[0])")
        expect(note).to_have_value('');assert job_note(mechanic,2)==''
        open_job(1);expect(note).to_have_value(corrected)
        mechanic.evaluate('mfsRender(1)');expect(note).to_have_value(corrected)
        mechanic.locator('#mfs-body [data-mf-section=notes] button[onclick="mfsSaveNotiz()"]').click()
        mechanic.evaluate('ahSyncFlush()');admin.evaluate('ahSyncRefresh()')
        assert job_note(admin)==corrected
        # Eine neue Aufnahme kann beendet werden, ohne den bestätigten Bestand zu ändern.
        mic.click();mechanic.evaluate("heard('Entwurf bleibt lokal')")
        draft=note.input_value();mic.click()
        assert mechanic.evaluate('records.at(-1).aborted')
        mechanic.evaluate('mfsClose();mfsOpen(1)');expect(note).to_have_value(draft)
        mic.click();mechanic.evaluate("showPage('mechaniker');heard('Nach Navigation',true,records.at(-1))")
        assert mechanic.evaluate('records.at(-1).aborted')
        open_job(2);expect(note).to_have_value('')
        # Ein zweites Gerät ändert die gespeicherte Notiz vor der Entwurfsübernahme.
        open_job(1);expect(note).to_have_value(draft)
        note.focus()
        admin.evaluate("async()=>{db.auftraege[0].mechNotizen='Befund vom zweiten Gerät';saveDb();await ahSyncFlush()}")
        mechanic.evaluate('ahSyncRefresh()')
        mechanic.wait_for_function("db.auftraege[0].mechNotizen==='Befund vom zweiten Gerät'")
        mechanic.evaluate('mfsSaveNotiz()')
        expect(note).to_have_value(draft)
        assert job_note(mechanic)=='Befund vom zweiten Gerät'
        assert mechanic.evaluate('AH_SYNC.outbox.length')==0
        # Falsche Zuteilung, verweigertes Mikrofon und fehlende Erkennung.
        count=mechanic.evaluate('records.length')
        mechanic.evaluate('window.oldMic=el("mfs-mic-btn");mfsOpen(3)')
        expect(mic).to_have_count(0)
        assert mechanic.evaluate("db.auftraege[2].nurPlanung && !mfsSpeechScope(db.auftraege[2]) && _mfsAuftragId===null")
        mechanic.evaluate("oldMic.click();mfsMicToggle()")
        assert mechanic.evaluate('records.length')==count
        open_job(2);mic.click()
        mechanic.evaluate("records.at(-1).onerror({error:'not-allowed'})")
        expect(mechanic.locator('#mfs-voice-status')).to_contain_text('Mikrofon gesperrt')
        mechanic.evaluate('window.SpeechRecognition=window.webkitSpeechRecognition=undefined')
        mic.click();expect(mechanic.locator('#mfs-voice-status')).to_contain_text('Notiz direkt eingeben')
        assert mechanic.evaluate("document.activeElement.id==='mfs-notiz'")
        assert job_note(admin)== 'Befund vom zweiten Gerät'
        if dest:=os.environ.get('TEST_ARTIFACT_DIR'):
            Path(dest).mkdir(parents=True,exist_ok=True)
            mechanic.screenshot(path=str(Path(dest)/'werkstatt-diktat-textmodus.png'))
        mechanic.evaluate("mfsAddPos('material')")
        expect(mechanic.locator('#mfs-add-panel')).to_have_count(1)
        mechanic.evaluate("showPage('mechaniker')")
        expect(mechanic.locator('#mfs-add-panel')).to_have_count(0)
        mechanic.evaluate("mfsOpen(1);ahSyncDisconnect(true)")
        expect(mechanic.locator('#mfs-body')).to_be_empty()
        expect(mechanic.locator('#mfs-title-main')).to_be_empty()
        assert not errors,errors
        browser.close()
        print('OK · Werkstattdiktat als Entwurf, Korrektur, Abbruch, Auftragswechsel, verspätete Antwort, zwei Geräte und Textmodus; Erkennung simuliert')
finally:
    server.terminate();server.wait(timeout=10)
