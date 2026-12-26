"""Fünf Sprachabläufe mit lokaler Testgarage und bewusst simuliertem Mikrofon.

Morgen-/CRM-Schnittstellen werden hier lokal simuliert. Keine echten Geräte,
Aufnahmen, Nachrichten, Buchungen oder Lieferantenaktionen.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import urllib.request

from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('AH_TEST_REPO_ROOT') or Path(__file__).resolve().parents[1]).resolve()
out = Path(os.environ.get('TEST_ARTIFACT_DIR') or root / 'test-results/voice-actions')
out.mkdir(parents=True, exist_ok=True)
errors, checks, pages = [], [], []
ready = """AH_SYNC.phase==='ready'&&ahShared.ready&&!!AH_SYNC.channel&&
 !AH_SYNC.outbox.length&&!AH_SYNC.pump&&!AH_SYNC.error&&!AH_SYNC.conflict"""
sentences = {
    'move': 'Verschiebe den Golf auf morgen Nachmittag.',
    'worker': 'Welche Arbeiten hat Pascal heute noch offen?',
    'tomorrow': 'Was fehlt uns für morgen?',
    'inactive': 'Zeig mir die Kunden, die seit einem Jahr nicht mehr hier waren.',
    'tire': 'Erstelle eine Offerte für diesen Reifenbefund.',
}
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
    env={**os.environ, 'AH_TEST_MODES': '1'}, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    first = server.stdout.readline()
    if not first:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(first)['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    pw = sync_playwright().start()
    try:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),
            args=['--no-sandbox', '--disable-background-networking'])

        def session(user='admin'):
            ctx = browser.new_context(viewport={'width': 390, 'height': 844}, locale='de-CH',
                timezone_id='Europe/Zurich', service_workers='block', has_touch=True, is_mobile=True,
                reduced_motion='reduce')
            ctx.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");")
            ctx.add_init_script("""()=>{
              window.voiceRecords=[];window.testExternal=[];
              window.open=url=>{testExternal.push(String(url));return null;};
              window.SpeechRecognition=window.webkitSpeechRecognition=class{
                start(){voiceRecords.push(this);this.onstart?.();}
                stop(){this.onend?.();}abort(){this.onend?.();}
              };
            }""".replace('()=>{', '(()=>{', 1) + ')();')

            def local(route):
                if route.request.url.startswith(base + '/'):
                    return route.continue_()
                if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    return route.fulfill(content_type='text/javascript', body=sdk)
                return route.abort()

            ctx.route('**/*', local)
            page = ctx.new_page()
            pages.append(page)
            page.set_default_timeout(10000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(base, wait_until='load')
            page.wait_for_function(ready)
            page.evaluate("""()=>{
              window.testTomorrowOpened=0;window.testInactiveOpened=0;
              window.testTomorrow={day:isoDate(1),ready:true,rows:[{id:1,label:'Golf · morgen',
                issues:['Material fehlt','Ersatzwagen klären']}]};
              ahToday.tomorrow=()=>structuredClone(testTomorrow);
              ahToday.openTomorrow=()=>{testTomorrowOpened++;};
              ahSales.inactiveYear=()=>{testInactiveOpened++;};
            }""")
            return page

        def open_review(page, text):
            page.evaluate('text=>ahVoiceDraft.open(text)', text)
            expect(page.locator('#avd-dialog')).to_be_visible()
            page.locator('#avd-review').click()

        def snapshot(page):
            return page.evaluate("async()=>JSON.stringify((await ahSyncRpc('ah_workshop_snapshot',{})).data)")

        a, b = session(), session()
        a.evaluate("""async()=>{
          Object.assign(db.kunden[0],{vorname:'Mara',nachname:'Muster',mobile:'079 000 00 00',email:'mara@example.test'});
          for(const f of db.fahrzeuge.slice(0,2))Object.assign(f,{marke:'VW',modell:'Golf',farbe:'blau'});
          for(const job of db.auftraege){
            Object.assign(job,{datum:isoDate(0),abholDatum:isoDate(2),ankunft:'08:00',abholung:'16:00',
              status:'geplant',material:[],positionen:[],diverses:[],checkliste:[],zeiterfassung:[],
              geplantH:2,ersatzwagen:job.id===1,mechanikerName:job.id<3?'Pascal Runser':'Ruben Costa',
              beschreibung:job.id<3?'Synthetische offene Arbeit '+job.id:'Fremde Arbeit'});
            delete job.eingetroffenAm;delete job.abgeholtAm;delete job.zeitPause;
          }
          if(saveDb()===false)throw Error('Lokale Beispieldaten nicht gespeichert');await ahSyncFlush();
        }""")
        a.wait_for_function(ready)
        before = snapshot(a)
        rentals = a.evaluate('JSON.stringify(loadErsatzwagen())')
        a.evaluate("window.actualClock=garageClock;garageClock=()=>({day:'2026-12-31',time:'23:59'})")
        open_review(a, sentences['move'])
        expect(a.locator('#avd-move-date')).to_have_value('2027-01-01')
        a.evaluate('()=>{ahVoiceDraft.close(false);garageClock=actualClock;}')
        a.evaluate('ahVoiceDraft.open()')
        expect(a.locator('#avd-dialog')).to_be_visible()
        assert a.evaluate('voiceRecords.length') == 0
        a.locator('#avd-mic').click()
        assert a.evaluate("voiceRecords.length===1&&voiceRecords[0].lang==='de-CH'")
        a.evaluate("""text=>{
          const row=[{transcript:text,confidence:1}];row.isFinal=true;
          voiceRecords.at(-1).onresult({resultIndex:0,results:[row]});
        }""", sentences['move'])
        expect(a.locator('#avd-text')).to_have_value(sentences['move'])
        a.locator('#avd-review').click()
        expect(a.locator('#avd-job option')).to_have_count(3)
        expect(a.locator('#avd-job')).to_have_value('')
        a.locator('#avd-job').select_option('1')
        expect(a.locator('#avd-move-time')).to_have_value('')
        expect(a.locator('#avd-apply')).to_be_disabled()
        a.locator('#avd-move-time').fill('14:07')
        a.locator('#avd-apply').click()
        expect(a.locator('#modal-auftrag')).to_be_visible()
        expect(a.locator('#avd-dialog')).to_be_hidden()
        assert a.evaluate("val('a-datum')===isoDate(1)&&val('a-abholdatum')===isoDate(2)")
        expect(a.locator('#a-ankunft')).to_have_value('14:07')
        expect(a.locator('#a-abholung')).to_have_value('16:00')
        expect(a.locator('#a-mechaniker')).to_have_value('Pascal Runser')
        assert float(a.locator('#a-geplant').input_value()) == 2
        expect(a.locator('#a-ersatzwagen')).to_be_checked()
        expect(a.locator('#avd-move-note')).to_contain_text('Noch nicht gespeichert')
        assert snapshot(a) == before and a.evaluate('JSON.stringify(loadErsatzwagen())') == rentals
        a.evaluate("closeModal('auftrag')")
        checks.append('Verschieben verlangt konkreten Auftrag und leere genaue Uhrzeitwahl; nur Datum/Ankunft im Entwurf, Abholung/Dauer/Mechaniker/Ersatzwagen und Serverstand bleiben erhalten.')

        open_review(a, sentences['move'])
        expect(a.locator('#avd-job')).to_be_visible()
        a.locator('#avd-job').select_option('1')
        a.locator('#avd-move-time').fill('15:00')
        b.evaluate("""async()=>{await ahSyncRefresh();db.auftraege.find(a=>a.id===1).abholung='17:00';
          if(saveDb()===false)throw Error('Gerät B');await ahSyncFlush();}""")
        b.wait_for_function(ready)
        changed = snapshot(b)
        a.locator('#avd-apply').click()
        expect(a.locator('#avd-status')).to_contain_text('geändert')
        expect(a.locator('#modal-auftrag')).to_be_hidden()
        assert snapshot(a) == changed
        a.evaluate('ahVoiceDraft.close()')
        checks.append('Gerät B ändert die Planung nach der Auswahl: der alte Sprachvorschlag öffnet keinen ersetzenden Entwurf und schreibt nichts.')

        open_review(a, sentences['move'])
        a.locator('#avd-job').select_option('1')
        a.locator('#avd-move-time').fill('15:00')
        a.evaluate("()=>{window.actualRefresh=ahSyncRefresh;window.releaseApply=null;ahSyncRefresh=()=>new Promise(resolve=>releaseApply=resolve);}")
        a.locator('#avd-apply').click()
        a.wait_for_function("typeof releaseApply==='function'")
        expect(a.locator('#avd-job')).to_be_disabled()
        expect(a.locator('#avd-move-time')).to_be_disabled()
        a.evaluate("el('avd-move-time').value='16:00';ahSyncRefresh=actualRefresh;releaseApply()")
        expect(a.locator('#avd-status')).to_contain_text('Auswahl inzwischen geändert')
        expect(a.locator('#modal-auftrag')).to_be_hidden()
        a.evaluate('ahVoiceDraft.close()')

        a.evaluate("stOpenFor(1,1);el('st-work').value='Offener Schnelltermin-Entwurf';stSyncFelder()")
        open_review(a, sentences['move'])
        a.locator('#avd-job').select_option('1')
        a.locator('#avd-move-time').fill('15:00')
        a.locator('#avd-apply').click()
        expect(a.locator('#avd-status')).to_contain_text('Formularentwurf')
        expect(a.locator('#st-work')).to_have_value('Offener Schnelltermin-Entwurf')
        expect(a.locator('#modal-auftrag')).to_be_hidden()
        a.evaluate('ahVoiceDraft.close();stClose()')

        a.evaluate("""()=>{
          ahStorage.removeItem('ah_mechaniker');window.testNameChecks=0;
          const original=mechCheckName;mechCheckName=function(){testNameChecks++;return original.apply(this,arguments);};
        }""")
        open_review(a, sentences['worker'])
        expect(a.locator('#avd-person')).to_be_visible()
        expect(a.locator('#avd-worker-rows')).to_contain_text('Synthetische offene Arbeit 1')
        expect(a.locator('#avd-worker-rows')).not_to_contain_text('Fremde Arbeit')
        a.locator('#avd-apply').click()
        expect(a.locator('#avd-dialog')).to_be_hidden()
        a.wait_for_function('testNameChecks>0')
        assert a.evaluate("MECHANIC_SESSION.mechFilter==='Pascal Runser'&&MECHANIC_SESSION.activeTab==='heute'&&MECHANIC_SESSION.dayOffset===0")
        a.evaluate("showPage('dashboard')")
        a.evaluate("window.originalStaff=loadMitarbeiter;loadMitarbeiter=()=>[...originalStaff(),{id:99,vorname:'Pascal',nachname:'Prüfperson'}]")
        open_review(a, sentences['worker'])
        expect(a.locator('#avd-person')).to_have_value('')
        expect(a.locator('#avd-apply')).to_be_disabled()
        a.evaluate('ahVoiceDraft.close();loadMitarbeiter=originalStaff')
        mechanic = session('pascal')
        mechanic.evaluate("MECHANIC_SESSION.mechaniker.name='Ruben Costa'")
        open_review(mechanic, sentences['worker'])
        expect(mechanic.locator('#avd-worker-rows')).to_contain_text('Synthetische offene Arbeit 1')
        mechanic.locator('#avd-apply').click()
        expect(mechanic.locator('#avd-dialog')).to_be_hidden()
        expect(mechanic.locator('#mech-card-list')).to_contain_text('Synthetische offene Arbeit 1')
        expect(mechanic.locator('#mech-card-list')).not_to_contain_text('Fremde Arbeit')
        mechanic.evaluate("window.actualName=[CURRENT_PROFILE.vorname,CURRENT_PROFILE.nachname];CURRENT_PROFILE.vorname='';CURRENT_PROFILE.nachname='';MECHANIC_SESSION.mechaniker.name='Pascal Runser'")
        open_review(mechanic, sentences['worker'])
        expect(mechanic.locator('#avd-status')).to_contain_text('berechtigte Person')
        expect(mechanic.locator('#avd-worker-rows')).to_have_count(0)
        mechanic.evaluate('ahVoiceDraft.close();[CURRENT_PROFILE.vorname,CURRENT_PROFILE.nachname]=actualName')
        ruben = session('ruben')
        open_review(ruben, sentences['worker'])
        expect(ruben.locator('#avd-status')).to_contain_text('berechtigte Person')
        expect(ruben.locator('#avd-worker-rows')).to_have_count(0)
        checks.append('Pascal ist eindeutig oder bewusst auszuwählen; Admin und Pascal sehen seine offenen Arbeiten, Ruben erhält keine fremde Arbeitsliste.')

        open_review(a, sentences['tomorrow'])
        expect(a.locator('#avd-preview')).to_contain_text('Material fehlt')
        expect(a.locator('#avd-preview')).to_contain_text('Ersatzwagen klären')
        a.locator('#avd-apply').click()
        a.wait_for_function('testTomorrowOpened===1')
        open_review(a, sentences['tomorrow'])
        expect(a.locator('#avd-apply')).to_be_visible()
        a.evaluate("testTomorrow.rows[0].issues.push('Geänderter Stand')")
        a.locator('#avd-apply').click()
        expect(a.locator('#avd-status')).to_contain_text('geändert')
        assert a.evaluate('testTomorrowOpened') == 1
        a.evaluate('ahVoiceDraft.close();testTomorrow.ready=false')
        open_review(a, sentences['tomorrow'])
        expect(a.locator('#avd-status')).to_contain_text('nicht aktuell')
        expect(a.locator('#avd-apply')).to_have_count(0)
        a.evaluate('ahVoiceDraft.close();testTomorrow.ready=true')
        open_review(a, sentences['inactive'])
        expect(a.locator('#avd-preview')).to_contain_text('Keine Nachricht')
        assert a.evaluate('testInactiveOpened') == 0
        a.locator('#avd-apply').click()
        a.wait_for_function('testInactiveOpened===1')
        open_review(mechanic, sentences['inactive'])
        expect(mechanic.locator('#avd-status')).to_contain_text('Berechtigung')
        assert mechanic.evaluate('testInactiveOpened') == 0
        mechanic.evaluate('ahVoiceDraft.close()')
        checks.append('Kalendermorgen und CRM-Zielgruppe nutzen nur vorhandene Rechtepfade; geänderte/nicht verfügbare Morgenplanung sperrt, keine automatische Kontaktaktion.')

        # Echte verzögerte UI-Antwort aus einem lokalen Dienst-Stub:
        # weder Rollenverlust noch Fahrzeugwechsel darf sie übernehmen.
        for change in ("CURRENT_PROFILE.rolle='mechaniker'", "CURRENT_USER.id='anderer-testbenutzer'"):
            a.evaluate("window.savedUser=CURRENT_USER.id;window.savedRole=CURRENT_PROFILE.rolle;ahToday.tomorrow=()=>new Promise(r=>window.releaseTomorrow=r);releaseTomorrow=null")
            open_review(a, sentences['tomorrow'])
            a.wait_for_function("typeof releaseTomorrow==='function'")
            a.evaluate(change)
            expect(a.locator('#avd-dialog')).to_be_hidden()
            a.evaluate('releaseTomorrow(testTomorrow)')
            assert a.locator('#avd-dialog').inner_text() == ''
            a.evaluate("CURRENT_USER.id=savedUser;CURRENT_PROFILE.rolle=savedRole;ahToday.tomorrow=()=>structuredClone(testTomorrow)")
        a.evaluate("showFahrzeugDetail(1);ahToday.tomorrow=()=>new Promise(r=>window.releaseTomorrow=r);releaseTomorrow=null")
        open_review(a, sentences['tomorrow'])
        a.wait_for_function("typeof releaseTomorrow==='function'")
        a.evaluate('showFahrzeugDetail(2);releaseTomorrow(testTomorrow)')
        expect(a.locator('#avd-preview')).not_to_contain_text('Material fehlt')
        a.evaluate("ahVoiceDraft.close();ahToday.tomorrow=()=>structuredClone(testTomorrow);showPage('dashboard')")
        checks.append('Verspätete Morgenantwort bleibt nach Rollen-, Benutzer- und Fahrzeugwechsel verworfen; kein falscher Auftrag oder fremder DOM wird geöffnet.')

        assert a.evaluate("""()=>{
          const r={kundeId:1,fahrzeugId:1,status:'eingelagert',saison:'winter',umfang:'komplett',
            datumEin:isoDate(-5),pruefDatum:isoDate(0),zustand:'nok',ersatzbedarf:true,ersatzAchse:'all',
            groesseSyncHinten:true,ptVL:1.5,ptVR:1.5,ptHL:1.5,ptHR:1.5,
            breite:'205',quer:'55',rad:'R16',handlungsbedarf:'Ersatz für beide Achsen dokumentiert'};
          return saveReifenlager([{...r,id:1,einlagerungsNr:'1001'},{...r,id:2,einlagerungsNr:'1002',saison:'sommer'}]);
        }""")
        a.wait_for_function('ahShared.ready&&!ahShared.busy')
        quote_count = a.evaluate('db.auftraege.length')
        open_review(a, sentences['tire'])
        expect(a.locator('#avd-tire')).to_have_value('')
        expect(a.locator('#avd-apply')).to_be_disabled()
        key = a.locator('#avd-tire option').nth(1).get_attribute('value')
        a.locator('#avd-tire').select_option(key)
        a.locator('#avd-apply').click()
        expect(a.locator('#modal-auftrag')).to_be_visible()
        assert a.evaluate('db.auftraege.length') == quote_count
        expect(a.locator('#a-status')).to_have_value('offerte')
        # Der vorhandene rvOffer-Entwurf enthält offene Preise.
        prices = a.locator('#amat-tbody [id^=ampreis-]')
        assert all(prices.nth(i).input_value() == '' for i in range(prices.count()))
        filled = a.locator('#amat-tbody [data-amat-id]')
        material_count = 0
        for i in range(filled.count()):
            row = filled.nth(i)
            if row.locator('[id^=amdesc-]').input_value().strip():
                material_count += 1
                row.locator('[id^=ampreis-]').fill('110')
        assert material_count >= 1
        a.locator('#btn-save-auftrag').click()
        expect(a.locator('#modal-auftrag')).to_be_hidden()
        a.wait_for_function(ready)
        offers = a.evaluate("db.auftraege.filter(a=>a.status==='offerte'&&a.reifenOfferte)")
        assert len(offers) == 1
        open_review(a, sentences['tire'])
        expect(a.locator('#avd-tire')).to_have_value('')
        a.locator('#avd-tire').select_option(key)
        a.locator('#avd-apply').click()
        expect(a.locator('#modal-auftrag')).to_be_visible()
        assert a.evaluate('_editId.auftrag') == offers[0]['id']
        assert a.evaluate('db.auftraege.length') == quote_count + 1
        for width in (390, 1440):
            a.set_viewport_size({'width': width, 'height': 844})
            assert a.locator('#modal-auftrag .modal').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            a.screenshot(path=str(out / ('reifenofferte-' + str(width) + '.png')), animations='disabled')
        checks.append('Ohne eindeutigen Kontext Radsatz bewusst wählen; rvOffer erzeugt nur einen offenen Entwurf ohne Autopreis und öffnet nach bewusster Testspeicherung dieselbe Offerte erneut.')
        assert all(page.evaluate('testExternal.length') == 0 for page in pages)
        assert not errors, errors
        (out / 'checks.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2) + '\n')
        print('OK · ' + '\nOK · '.join(checks))
        browser.close()
    except Exception:
        for i, page in enumerate(pages):
            if not page.is_closed():
                page.screenshot(path=str(out / ('failure-' + str(i) + '.png')), animations='disabled')
                (out / ('failure-' + str(i) + '.txt')).write_text(page.locator('body').inner_text())
        raise
    finally:
        pw.stop()
finally:
    server.terminate()
    server.wait(timeout=15)
