"""Zeit aufteilen im isolierten Werkstattbestand. Sprache wird nur simuliert."""
from datetime import datetime,timezone,timedelta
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
    end=datetime.now(timezone.utc)-timedelta(minutes=5)
    first,brakes=fixture['data']['auftraege'][:2]
    first.update(status='in_arbeit',zeiterfassung=[dict(start=(end-timedelta(minutes=2)).isoformat())])
    brakes.update(status='in_arbeit',zeiterfassung=[dict(start=(end-timedelta(minutes=90)).isoformat(),stop=end.isoformat())])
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
            page=context.new_page();page.set_default_timeout(16000);page.on('pageerror',lambda e:errors.append(str(e)))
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
        p=mechanic
        dialog=p.locator('#mf-split-dialog')
        preview=dialog.locator('[data-preview]')
        save=dialog.locator('[data-save]')
        mic=dialog.locator('[data-mic]')
        mins=dialog.locator('[name=minutes]')
        label=dialog.locator('[name=name]')
        def open_job(n):p.evaluate('id=>mfsOpen(id)',n)
        def data(page):return page.evaluate("""()=>{
            const a=db.auftraege.find(a=>a.id===2);
            return [a.zeiterfassung,a.status,a.geplantH,a.positionen,a.zeitAufteilung||[],db.rechnungen.length];
        }""")
        def stored(ms):
            p.wait_for_function('!AH_SYNC.outbox.length && !AH_SYNC.pump && !AH_SYNC.error')
            admin.evaluate('ahSyncRefresh()')
            result=data(admin)
            assert result[:4]==original[:4] and result[5]==original[5]
            assert (result[4][0]['teile'][0]['ms'] if result[4] else 0)==ms,result
        def edit():
            p.locator('[data-split=edit]').click()
            expect(dialog).to_be_visible()
        def commit():
            save.click()
            expect(dialog).to_have_count(0,timeout=12000)
        try:
            open_job(2)
            before=data(admin)
            finish=p.locator('.mfs-complete-btn')
            finish.click()
            expect(dialog).to_contain_text('Wie viel Zeit für welche Arbeit?')
            expect(save).to_contain_text('Alles für Bremsen vorne')
            for width in (320,390,768,1440,390):
                p.set_viewport_size(dict(width=width,height=844))
                assert dialog.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
            if os.environ.get('TEST_ARTIFACT_DIR'):
                p.screenshot(path=os.environ['TEST_ARTIFACT_DIR']+'/abschluss.png')
            expect(preview).to_contain_text('90 Min.')
            dialog.locator('[data-speak]').click()
            expect(save).to_be_disabled()
            p.evaluate("heard('60 Minuten Bremsen, 30 Minuten Licht')")
            expect(preview).to_contain_text('60 Min.')
            expect(mins).to_have_value('30')
            assert data(p)==before
            dialog.locator('[data-close]').click()
            assert data(p)==before
            finish.click()
            dialog.locator('[data-edit]').click()
            mic.click();p.evaluate("heard('Licht 30')")
            mins.fill('95')
            expect(save).to_be_disabled()
            mins.fill('30')
            commit()
            admin.evaluate('ahSyncRefresh()')
            original=data(admin)
            assert original[1]=='fertig' and original[0]==before[0] and original[2:4]==before[2:4] and original[5]==before[5]
            stored(30*60000)
            edit();dialog.locator('[data-remove]').click();commit();stored(0)
            edit()
            dialog.locator('[data-choice="0"]').click()
            dialog.locator('[data-min="30"]').click()
            expect(preview).to_contain_text('60 Min.')
            expect(preview).to_contain_text('Licht')
            assert data(p)[4]==[]
            for width in (320,390,768,1440,390):
                p.set_viewport_size(dict(width=width,height=844))
                p.evaluate("dark=>document.documentElement.dataset.theme=dark?'dark':'light'",width in (320,768))
                assert dialog.evaluate('d=>[d,d.querySelector(".zs-content")].every(e=>e.scrollWidth<=e.clientWidth+1)')
                if os.environ.get('TEST_ARTIFACT_DIR') and width in (320,390):
                    p.screenshot(path=os.environ['TEST_ARTIFACT_DIR']+'/split-'+str(width)+'.png')
            mins.fill('91');expect(save).to_be_disabled()
            mins.fill('30');commit();stored(30*60000)
            p.reload();p.wait_for_function("AH_SYNC.phase==='ready'&&!!AH_SYNC.channel&&ahShared.ready&&!AH_SYNC.pump")
            open_job(2)
            expect(p.locator('.mf-split output')).to_contain_text('60 Min.')
            p.close()
            p=open_page('pascal')
            finish=p.locator('.mfs-complete-btn')
            dialog=p.locator('#mf-split-dialog')
            preview=dialog.locator('[data-preview]')
            save=dialog.locator('[data-save]')
            mic=dialog.locator('[data-mic]')
            mins=dialog.locator('[name=minutes]')
            label=dialog.locator('[name=name]')
            open_job(2);edit()
            mic.click();p.evaluate("heard('Licht 15',false)");expect(mins).to_have_value('30')
            p.evaluate("heard('Licht 15')");expect(mins).to_have_value('15')
            expect(preview).to_contain_text('75 Min.')
            stored(30*60000)
            mins.fill('20');p.evaluate("heard('Licht 45')");expect(mins).to_have_value('20')
            commit();stored(20*60000)
            edit()
            dialog.locator('select').select_option('it-CH')
            mic.click();assert p.evaluate("records.at(-1).lang==='it-CH'")
            p.evaluate("heard('Luci trenta minuti')");expect(mins).to_have_value('30')
            commit();stored(30*60000)
            edit();dialog.locator('select').select_option('de-CH')
            mic.click();p.evaluate("heard('Licht 30 oder 50')")
            expect(save).to_be_disabled()
            dialog.locator('[data-close]').click()
            edit();mic.click();open_job(3);p.evaluate("heard('Licht 45')")
            expect(dialog).to_have_count(0);expect(p.locator('.mf-split button')).to_have_count(0)
            stored(30*60000)
            open_job(2);edit()
            dialog.locator('[data-remove]').click()
            commit();stored(0)
            # Fehlendes Mikrofon blockiert keine manuelle Eingabe.
            p.evaluate('window.SpeechRecognition=window.webkitSpeechRecognition=undefined')
            edit();mic.click()
            expect(dialog.locator('[role=status]')).to_contain_text('Minuten')
            mins.fill('25')
            p.evaluate("AH_SYNC.conflict=true");save.click()
            expect(dialog).to_be_visible()
            assert not data(p)[4]
            p.evaluate("AH_SYNC.conflict=false");dialog.locator('[data-close]').click()
            # Ein aktiver Zusatz bleibt über einen Neuaufbau erhalten. Pause stoppt beide Anteile.
            open_job(1)
            p.locator('[data-split=start]').click()
            dialog.locator('[data-choice="0"]').click();commit()
            back=p.locator('[data-split=back]')
            expect(back).to_be_visible()
            p.evaluate('mfsRender(1)')
            expect(p.locator('.mf-split output')).to_contain_text('Licht')
            back.click();expect(p.locator('[data-split=start]')).to_be_visible()
            p.locator('[data-split=start]').click();commit()
            p.locator('.mfs-btn-stop').click()
            expect(p.locator('[data-split=back]')).to_have_count(0)
            expect(p.locator('[data-split=edit]')).to_be_visible()
            assert p.evaluate("""()=>{const a=db.auftraege.find(x=>x.id===1);
              const s=workSplit.read(a,workSplit.person(a.zeiterfassung[0]),Math.floor(ahSyncNow()));
              return a.zeiterfassung.length===1 && !s.active && s.parts.length===2 && s.main+workSplit.sum(s.parts)===s.total}""")
            # Abschluss mit laufender Zusatzarbeit, Pause bleibt nach Abbrechen erhalten.
            p.locator('.mfs-btn-start').click()
            p.locator('[data-split=start]').click()
            dialog.locator('[data-choice="2"]').click();commit()
            finish.click()
            expect(dialog).to_be_visible()
            expect(preview).to_contain_text('Licht')
            expect(preview).to_contain_text('Batterie')
            assert p.evaluate("!mechHatLaufendeSession(db.auftraege[0])&&db.auftraege[0].status==='in_arbeit'")
            dialog.locator('[data-close]').click()
            finish.click()
            expect(save).to_have_text('So abschliessen')
            commit()
            p.reload()
            p.wait_for_function("AH_SYNC.phase==='ready'&&ahShared.ready")
            assert p.evaluate('''()=>{const a=db.auftraege.find(x=>x.id===1);
              const s=workSplit.read(a,workSplit.person(a.zeiterfassung[0]),Math.floor(ahSyncNow()));
              return a.status==='fertig'&&!s.active&&s.parts.length===3&&s.main+workSplit.sum(s.parts)===s.total}''')
            assert not errors,errors
            print('Zeitaufteilung · manuell, Stimme, Korrektur, zwei Anmeldungen, Pause und 4 Breiten geprüft')
        except Exception:
            print(errors,p.evaluate("({work:el('mfs-body')?.innerText?.slice(0,400),dialog:el('mf-split-dialog')?.innerText,error:AH_SYNC.error})"))
            raise
        finally:browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
