"""Kontextbezogene Spracheingabe mit simuliertem Mikrofon und lokalen Beispieldaten.

Die Erkennung wird ausschliesslich über eine Web-Speech-Attrappe ausgelöst.
Alle externen Browseranfragen sind gesperrt. Kein echter Geräte-/Dialekttest.
"""
import json
import os
import re
import shutil
import subprocess
import urllib.request
from datetime import datetime
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('AH_TEST_REPO_ROOT') or Path(__file__).resolve().parents[1]).resolve()
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          env={**os.environ, 'AH_TEST_MODES': '1'}, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True)
ready = """AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready &&
           !AH_SYNC.outbox.length && !AH_SYNC.error && !AH_SYNC.conflict && !AH_SYNC.pump"""
lines_text = 'Bremsen vorne ersetzen, zwei Bremsscheiben, ein Satz Beläge, eineinhalb Stunden Arbeit.'
appointment_text = 'Nächsten Dienstag um 14 Uhr Radwechsel beim blauen Golf, mit Auswuchten.'
invoice_text = 'Zeig mir die offenen Rechnungen.'
promise_text = 'Für dieses Fahrzeug ist der nächste Service gratis.'
errors = []
results = []
contexts = []
mock = """()=>{
  window.voiceRecords=[];
  window.SpeechRecognition=window.webkitSpeechRecognition=class {
    start(){voiceRecords.push(this);this.started=true;this.onstart?.();}
    stop(){this.stopped=true;this.onend?.();}
    abort(){this.aborted=true;this.onend?.();}
  };
  window.voiceResult=(text,target=voiceRecords.at(-1),handler=target?.onresult)=>{
    const row=[{transcript:text,confidence:1}];row.isFinal=true;
    handler?.({resultIndex:0,results:[row]});
  };
}"""

try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(line)['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                     headless=True, args=['--no-sandbox'])

        def visit(user='admin', width=1440):
            context = browser.new_context(viewport={'width': width, 'height': 900}, locale='de-CH',
                                          timezone_id='Europe/Zurich', service_workers='block')
            contexts.append(context)
            context.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(fixture['users'][user]) + ");")

            def local_only(route):
                url = route.request.url
                if url.startswith(base + '/'):
                    return route.continue_()
                if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    return route.fulfill(status=200, content_type='text/javascript', body=sdk)
                return route.abort()

            context.route('**/*', local_only)
            page = context.new_page()
            page.set_default_timeout(9000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.clock.install(time=datetime.fromisoformat('2026-12-28T09:00:00+01:00'))
            page.goto(base, wait_until='load')
            page.wait_for_function(ready)
            page.evaluate(mock)
            return page

        admin = visit()
        admin.evaluate("""async()=>{
          Object.assign(db.kunden[0],{vorname:'Mara',nachname:'Muster',email:'mara@example.test',
            mobile:'079 000 00 00'});
          for(const f of db.fahrzeuge.slice(0,2))Object.assign(f,{marke:'VW',modell:'Golf',farbe:'blau'});
          for(const a of db.auftraege){
            Object.assign(a,{datum:isoDate(0),status:'geplant',material:[],positionen:[],diverses:[],
              zeiterfassung:[],checkliste:[],notizen:'',materialPlan:{mode:'none',diagnosis:false,items:[]}});
          }
          if(!saveDb())throw Error('Beispielbestand nicht gespeichert');
          await ahSyncFlush();
        }""")
        admin.wait_for_function(ready)
        original_jobs = admin.evaluate('db.auftraege')
        admin.evaluate("openModal('auftrag',1)")
        editor = admin.locator('#modal-auftrag')
        dialog = admin.locator('#avd-dialog')

        def open_voice(text='', recording=False, page=admin):
            page.evaluate('args=>ahVoiceDraft.open(args.text,args.recording)', {'text': text, 'recording': recording})
            page.locator('#avd-dialog').wait_for(state='visible')

        def review(text=None, page=admin):
            if text is not None:
                page.locator('#avd-text').fill(text)
            page.locator('#avd-review').click()

        def accept(page=admin):
            checked = page.locator('#avd-reviewed')
            if checked.is_visible():
                checked.check()
            page.locator('#avd-apply').click()

        def draft_lines(page=admin):
            return page.evaluate("[...(aeDraft().positionen||[]),...(aeDraft().material||[])]")

        def correct_disc(page=admin):
            rows = page.locator('#avd-dialog [data-avd-row]')
            for i in range(rows.count()):
                row = rows.nth(i)
                if 'bremsscheib' in row.locator('[data-avd-description]').input_value().lower():
                    row.locator('[data-avd-description]').fill('Bremsscheiben vorne · geprüft')
                    return
            raise AssertionError('Keine Bremsscheibenposition im Vorschlag')

        # Öffnen allein startet kein Mikrofon. Die bewusste Bedienung gibt den
        # Aufnahmestart frei; erkannter Text bleibt zunächst ein Textentwurf.
        admin.locator('#ae-voice-draft').click()
        expect(dialog).to_be_visible()
        assert admin.evaluate('voiceRecords.length') == 0
        original_mic = admin.locator('#avd-mic').inner_text()
        admin.locator('#avd-mic').click()
        assert admin.evaluate("voiceRecords.length===1&&voiceRecords[0].lang==='de-CH'")
        assert admin.locator('#avd-mic').inner_text() != original_mic or \
            admin.locator('#avd-mic').get_attribute('aria-pressed') == 'true'
        admin.evaluate('text=>voiceResult(text)', lines_text)
        admin.evaluate('voiceRecords.at(-1).onend?.()')
        expect(admin.locator('#avd-text')).to_have_value(lines_text)
        expect(admin.locator('#avd-mic')).to_have_text(original_mic)
        assert admin.evaluate('db.auftraege') == original_jobs
        assert draft_lines() == []
        review()
        rows = dialog.locator('[data-avd-row]')
        expect(rows).to_have_count(3)
        quantities = []
        for i in range(rows.count()):
            row = rows.nth(i)
            qty = float(row.locator('[data-avd-qty]').input_value().replace(',', '.'))
            unit = row.locator('[data-avd-unit]').input_value().strip().lower()
            description = row.locator('[data-avd-description]').input_value().lower()
            quantities.append(qty)
            if 'bremsscheib' in description:
                assert qty == 2 and unit in ('stk', 'stk.', 'stück', 'stueck')
                expect(row.locator('[data-avd-price]')).to_have_value('')
            if 'beläg' in description or 'belaeg' in description:
                assert qty == 1 and unit == 'satz'
                expect(row.locator('[data-avd-price]')).to_have_value('')
            if qty == 1.5:
                assert unit in ('h', 'std', 'std.', 'stunde', 'stunden')
        assert sorted(quantities) == [1, 1.5, 2]
        expect(admin.locator('#avd-apply')).to_be_disabled()
        correct_disc()
        # Jede Textkorrektur muss die bisherige Prüfung entwerten.
        admin.locator('#avd-reviewed').check()
        rows.first.locator('[data-avd-qty]').fill(rows.first.locator('[data-avd-qty]').input_value())
        expect(admin.locator('#avd-reviewed')).not_to_be_checked()
        if directory := os.environ.get('TEST_ARTIFACT_DIR'):
            Path(directory).mkdir(parents=True, exist_ok=True)
            for width in (320, 390, 768, 1440):
                admin.set_viewport_size({'width': width, 'height': 844})
                for theme in ('light', 'dark'):
                    admin.evaluate('t=>document.documentElement.dataset.theme=t', theme)
                    assert dialog.evaluate('d=>d.scrollWidth<=d.clientWidth+1'), (width, theme)
                    admin.screenshot(path=str(Path(directory) / f'voice-draft-{width}-{theme}.png'), animations='disabled')
            admin.set_viewport_size({'width': 1440, 'height': 900})
        accept()
        expect(dialog).to_be_hidden()
        expect(editor).to_be_visible()
        first_draft = draft_lines()
        assert len(first_draft) == 3
        assert any(p['beschreibung'] == 'Bremsscheiben vorne · geprüft' for p in first_draft)
        assert admin.evaluate('db.auftraege') == original_jobs
        # Dieselbe Erkennung erneut übernehmen: kein doppelter Entwurf.
        open_voice(lines_text)
        review()
        correct_disc()
        accept()
        assert draft_lines() == first_draft
        admin.locator('#btn-save-auftrag').click()
        expect(editor).to_be_hidden()
        admin.wait_for_function(ready)
        saved = admin.evaluate('db.auftraege.find(a=>a.id===1)')
        assert len(saved['positionen']) + len(saved['material']) == 3
        admin.evaluate("openModal('auftrag',1)")
        open_voice(lines_text)
        review()
        correct_disc()
        accept()
        assert len(draft_lines()) == 3, 'Erneutes Öffnen darf dieselben Positionen nicht verdoppeln'
        # Geänderte Wiederholungen werden nicht still als übernommen gemeldet.
        open_voice(lines_text)
        review()
        disc=dialog.locator('[data-avd-row]').nth(1)
        disc.locator('[data-avd-qty]').fill('3')
        accept()
        expect(dialog).to_be_visible()
        expect(admin.locator('#avd-status')).to_contain_text('noch nicht übernommen')
        assert len(draft_lines())==3
        admin.evaluate("ahVoiceDraft.close();closeModal('auftrag')")
        results.append('Sprachaufnahme bewusst, de-CH, korrigierbarer Text, Mengen/Einheiten, offene Materialpreise und wiederholbare Übernahme')

        # Eine gespeicherte Referenz auf einen verspäteten Erkennungs-Handler
        # darf nach Abbruch und Auftragswechsel nichts im neuen Auftrag ändern.
        admin.evaluate("openModal('auftrag',2)")
        open_voice()
        admin.locator('#avd-mic').click()
        admin.evaluate('window.lateVoice=voiceRecords.at(-1).onresult;window.lateRecord=voiceRecords.at(-1);ahVoiceDraft.close()')
        admin.evaluate("closeModal('auftrag');openModal('auftrag',3)")
        before = draft_lines()
        admin.evaluate('text=>voiceResult(text,lateRecord,lateVoice)', lines_text)
        assert draft_lines() == before
        assert admin.evaluate("db.auftraege.find(a=>a.id===3).material.length") == 0
        # Auch ein bereits geprüfter Vorschlag gilt nur für die ursprüngliche
        # Sitzung und den ursprünglichen offenen Entwurf.
        open_voice(lines_text)
        review()
        admin.locator('#avd-reviewed').check()
        epoch = admin.evaluate('AH_SYNC.epoch')
        admin.evaluate('AH_SYNC.epoch++;ahVoiceDraft.preview()')
        expect(dialog).to_be_hidden()
        assert dialog.inner_text()==''
        assert draft_lines() == before
        admin.evaluate('epoch=>{ahVoiceDraft.close();AH_SYNC.epoch=epoch}', epoch)
        open_voice(lines_text)
        review()
        admin.locator('#avd-reviewed').check()
        admin.evaluate("closeModal('auftrag');openModal('auftrag',4)")
        before = draft_lines()
        # Der Abgleich kann die Übernahme zwischen Zustandsprüfung und Klick sperren.
        # Auch ein vor dem Wechsel ausgelöstes Ereignis muss folgenlos bleiben.
        admin.locator('#avd-apply').dispatch_event('click')
        expect(admin.locator('#avd-apply')).to_be_disabled()
        expect(admin.locator('#avd-status')).to_contain_text('Auftrag oder Fahrzeug geändert')
        assert draft_lines() == before
        admin.evaluate("ahVoiceDraft.close();closeModal('auftrag')")
        results.append('Verspätete Erkennung, Abbruch, Auftragswechsel und Sitzungswechsel verändern keinen fremden Entwurf')

        # Zwei neue, leere Aufträge für dasselbe Fahrzeug sind getrennte Entwürfe.
        admin.evaluate("openModal('auftrag');aKundeComboboxSet(1);onAKundeSelected(1);el('a-fahrzeug').value='1'")
        open_voice(lines_text)
        review()
        admin.locator('#avd-reviewed').check()
        old_generation=admin.evaluate("el('modal-auftrag').dataset.avdGeneration")
        admin.evaluate("closeModal('auftrag');openModal('auftrag');aKundeComboboxSet(1);onAKundeSelected(1);el('a-fahrzeug').value='1'")
        assert admin.evaluate("el('modal-auftrag').dataset.avdGeneration")!=old_generation
        before=draft_lines()
        # Der Hintergrundabgleich kann den Knopf schon gesperrt haben.
        # Auch ein vor dem Wechsel erfasster Klick darf dann nichts übernehmen.
        admin.locator('#avd-apply').dispatch_event('click')
        expect(admin.locator('#avd-apply')).to_be_disabled()
        expect(admin.locator('#avd-status')).to_contain_text('Auftrag oder Fahrzeug geändert')
        assert draft_lines()==before
        admin.evaluate("ahVoiceDraft.close();closeModal('auftrag')")

        # Ohne Web Speech funktioniert derselbe Textweg direkt.
        admin.evaluate("window.SpeechRecognition=window.webkitSpeechRecognition=undefined;openModal('auftrag',2)")
        open_voice()
        expect(admin.locator('#avd-text')).to_be_editable()
        review(lines_text)
        expect(dialog.locator('[data-avd-row]')).to_have_count(3)
        assert admin.evaluate('voiceRecords.length') == 2
        admin.evaluate("ahVoiceDraft.close();closeModal('auftrag')")
        results.append('Textentwurf bei fehlender Erkennung ohne weiteren Aufnahmestart')

        # Ein Termin mit zwei passenden Fahrzeugen verlangt eine bewusste Wahl.
        count = admin.evaluate('db.auftraege.length')
        open_voice(appointment_text)
        review()
        car = admin.locator('#avd-car')
        expect(car).to_be_visible()
        expect(car).to_have_value('')
        assert car.locator('option[value="1"]').count() == 1
        assert car.locator('option[value="2"]').count() == 1
        expect(admin.locator('#avd-apply')).to_be_disabled()
        car.select_option('2')
        admin.evaluate("db.fahrzeuge.find(f=>f.id===2).farbe='rot'")
        accept()
        expect(admin.locator('#avd-apply')).to_be_disabled()
        expect(admin.locator('#avd-status')).to_contain_text('Fahrzeugdaten inzwischen geändert')
        assert admin.evaluate('db.auftraege.length')==count
        admin.evaluate("db.fahrzeuge.find(f=>f.id===2).farbe='blau'")
        review()
        car.select_option('2')
        accept()
        expect(admin.locator('#schnelltermin-overlay')).to_be_visible()
        expect(admin.locator('#st-fz')).to_have_value('2')
        expect(admin.locator('#st-datum-btn')).to_have_value('2026-12-29')
        expect(admin.locator('#st-ankunft')).to_have_value('14:00')
        expect(admin.locator('#st-tire-balance')).to_be_checked()
        assert re.search('radwechsel', admin.locator('#st-work').input_value(), re.I)
        assert admin.locator('#st-duration').input_value() and float(admin.locator('#st-duration').input_value()) > 0
        assert admin.locator('#st-balance').inner_text().strip()
        assert admin.evaluate('db.auftraege.length') == count
        admin.evaluate('stClose()')
        results.append('Zwei blaue Golf bewusst zugeordnet, Dienstag/14 Uhr/Auswuchten im Schnelltermin, keine Sprachbuchung')

        # Die im Schnelltermin bewusst gewählte Satz-ID gehört zum selben
        # Entwurf. Eine erneute Spracheingabe darf sie nicht auf Auto zurücksetzen.
        admin.evaluate("""async()=>{
          const row={kundeId:1,fahrzeugId:2,status:'eingelagert',saison:'winter',umfang:'komplett',
            datumEin:'2026-12-01',pruefDatum:'2026-12-25',zustand:'ok',ptVL:6,ptVR:6,ptHL:6,ptHR:6};
          if(!await ahShared.put('tires',{rows:[
            {...row,id:201,einlagerungsNr:'2201',regal:'V1'},
            {...row,id:202,einlagerungsNr:'2202',regal:'V2'}
          ],max:50,next:2203}))throw Error('Lokaler Reifenbestand nicht gespeichert');
          stOpenFor(1,2,'2026-12-29');
        }""")
        admin.wait_for_function(ready)
        admin.locator('#st-work').fill('Radwechsel')
        source = admin.locator('#st-tire-source')
        assert source.locator('option[value="stock:201"]').count() == 1
        assert source.locator('option[value="stock:202"]').count() == 1
        source.select_option('stock:202')
        admin.locator('#st-tire-balance').uncheck()
        admin.locator('#st-duration').select_option('1.50')
        admin.evaluate('window.voiceStDraft=_st')
        before_voice_jobs = admin.evaluate('db.auftraege')
        before_voice_stock = admin.evaluate('loadReifenlager()')
        assert admin.evaluate('_st.durationEdited&&_st.tireChoice.setId===202')
        admin.evaluate(mock)
        open_voice()
        admin.locator('#avd-mic').click()
        admin.evaluate('text=>voiceResult(text)', appointment_text)
        review()
        admin.locator('#avd-car').select_option('2')
        expect(admin.locator('#avd-balance')).to_be_checked()
        accept()
        expect(dialog).to_be_hidden()
        expect(source).to_have_value('stock:202')
        expect(admin.locator('#st-duration')).to_have_value('1.50')
        expect(admin.locator('#st-tire-balance')).to_be_checked()
        assert admin.evaluate("""_st===voiceStDraft&&_st.durationEdited&&_st.tireChoice.source==='stock'&&
          _st.tireChoice.setId===202&&_st.tireChoice.balance===true&&_st.tirePlan.set[0]===202&&
          !_st.tirePlan.conflict&&!_st.tirePlan.review&&
          _st.tirePlan.minutes===_st.tirePlan.times.wheel+_st.tirePlan.times.stock+_st.tirePlan.times.balance""")
        breakdown = admin.locator('#st-tire-breakdown').text_content()
        assert breakdown.count('Auswuchten') == 1, (breakdown, admin.evaluate('_st.tirePlan.steps'))

        # Auch ein bewusst gesprochenes «ohne» ändert nur die passende Option;
        # die manuelle Dauer und der konkrete Satz bleiben erhalten.
        open_voice('Nächsten Dienstag um 15 Uhr Radwechsel beim blauen Golf, ohne Auswuchten.')
        review()
        admin.locator('#avd-car').select_option('2')
        expect(admin.locator('#avd-balance')).not_to_be_checked()
        accept()
        expect(source).to_have_value('stock:202')
        expect(admin.locator('#st-tire-balance')).not_to_be_checked()
        expect(admin.locator('#st-duration')).to_have_value('1.50')
        admin.locator('#st-work').fill('Radwechsel')
        admin.locator('#st-ankunft').fill('15:10')
        admin.locator('#st-ankunft').dispatch_event('change')
        expect(admin.locator('#st-work')).to_have_value('Radwechsel')
        expect(admin.locator('#st-ankunft')).to_have_value('15:10')
        assert admin.evaluate("_st===voiceStDraft&&_st.durationEdited&&_st.tireChoice.setId===202")
        assert admin.evaluate('db.auftraege') == before_voice_jobs
        assert admin.evaluate('loadReifenlager()') == before_voice_stock
        if directory := os.environ.get('TEST_ARTIFACT_DIR'):
            admin.screenshot(path=str(Path(directory) / 'voice-tire-same-draft.png'), animations='disabled')

        # Eine bewusste andere Fahrzeugwahl übernimmt niemals den alten Satz.
        open_voice(appointment_text)
        review()
        admin.locator('#avd-car').select_option('1')
        accept()
        expect(admin.locator('#st-fz')).to_have_value('1')
        assert admin.evaluate("_st.tireChoice?.setId==null&&_st.tirePlan?.set==null")
        assert source.input_value() != 'stock:202'
        assert admin.evaluate('db.auftraege') == before_voice_jobs
        assert admin.evaluate('loadReifenlager()') == before_voice_stock
        admin.evaluate('stClose()')
        results.append('Bewusster Satz aus zwei Treffern und manuelle Dauer bleiben im selben Sprach-/Tastaturentwurf; Auswuchten ändert einmal, Fahrzeugwechsel löst die Satzwahl, keine Buchung')

        # Echte Anbindung der Tagesprüfung und Kundenauswahl an die Textvorschau.
        admin.evaluate("showPage('dashboard')")
        admin.wait_for_function("ahToday.tomorrow().ready")
        expected = admin.evaluate("ahToday.tomorrow()")
        open_voice('Was fehlt uns für morgen?')
        review()
        expect(admin.locator('#avd-preview')).to_contain_text('Was fehlt')
        accept()
        expect(admin.locator('#ahd-prep > details')).to_have_js_property('open', True)
        expect(admin.locator('#ahd-prep')).to_have_attribute('data-day', expected['day'])
        open_voice('Zeig mir die Kunden, die seit einem Jahr nicht mehr hier waren.')
        review()
        expect(admin.locator('#avd-preview')).to_contain_text('Seit einem Jahr')
        accept()
        expect(admin.locator('#vs-year-label')).to_be_visible()
        expect(admin.locator('#vs-legacy [name=visit]')).to_have_value('year')
        expect(admin.locator('#vs-legacy .vs-tick input:checked')).to_have_count(0)
        assert admin.evaluate('db.auftraege') == before_voice_jobs
        results.append('Gemeinsame Morgenprüfung und Besuchsfilter ohne vorausgewählte Personen oder automatische Kontakte')
        admin.evaluate("showPage('dashboard')")

        # Navigation nutzt den vorhandenen Rechnungsfilter und benötigt Rechte.
        open_voice(invoice_text)
        review()
        accept()
        expect(admin.locator('#page-rechnungen')).to_have_class(re.compile(r'\bactive\b'))
        assert admin.evaluate('_reFilter') in ('ausstehend', 'ah-offen')
        admin.evaluate('showFahrzeugDetail(1)')
        before_jobs = admin.evaluate('db.auftraege')
        before_vehicles = admin.evaluate('db.fahrzeuge')
        before_details = admin.evaluate('ahStorage.getItem(FZ_DETAIL_STORAGE)')
        open_voice(promise_text)
        review()
        accept()
        expect(admin.locator('#avh-dialog')).to_be_visible()
        expect(admin.locator('#avh-promise-scope')).to_have_value(re.compile('service', re.I))
        assert admin.evaluate("async()=> (await ahSyncRpc('ah_vehicle_history',{p_action:'read',p_vehicle:1})).promises.length") == 0, 'Sprache öffnet nur den privaten Entwurf; kein automatisches Speichern'
        promise = admin.evaluate('ahVoiceDraft.promiseDraft(1)')
        assert promise and re.search('service', json.dumps(promise, ensure_ascii=False), re.I)
        assert admin.evaluate('db.auftraege') == before_jobs
        assert admin.evaluate('db.fahrzeuge') == before_vehicles
        assert admin.evaluate('ahStorage.getItem(FZ_DETAIL_STORAGE)') == before_details
        assert not admin.evaluate('ahVoiceDraft.promiseDraft(2)')
        admin.evaluate("db.fahrzeuge.find(f=>f.id===1).kundeId=99")
        assert not admin.evaluate('ahVoiceDraft.promiseDraft(1)')
        admin.evaluate("db.fahrzeuge.find(f=>f.id===1).kundeId=1;ahVoiceDraft.close()")
        open_voice(promise_text)
        review()
        admin.evaluate("CURRENT_PROFILE.rolle='mechaniker';ahVoiceDraft.preview()")
        expect(dialog).to_be_hidden()
        assert dialog.inner_text()==''
        assert not admin.evaluate('ahVoiceDraft.promiseDraft(1)')
        admin.evaluate("CURRENT_PROFILE.rolle='admin'")
        results.append('Offene Rechnungen über vorhandenen Filter; Gratisservice im privaten fahrzeuggebundenen, bearbeitbaren und ungespeicherten Zusageentwurf')

        mechanic = visit('pascal', 390)
        open_voice(invoice_text, page=mechanic)
        review(page=mechanic)
        expect(mechanic.locator('#page-rechnungen')).not_to_have_class(re.compile(r'\bactive\b'))
        assert not mechanic.locator('#avd-apply').is_visible() or mechanic.locator('#avd-apply').is_disabled()
        assert re.search('berechtig|admin|kundendienst|geschäftsleitung|geschaeftsleitung',
                         mechanic.locator('#avd-dialog').inner_text(), re.I)
        mechanic.evaluate('ahVoiceDraft.close()')
        open_voice(promise_text, page=mechanic)
        review(page=mechanic)
        assert not mechanic.evaluate('ahVoiceDraft.promiseDraft(1)')
        assert not mechanic.locator('#avd-apply').is_visible() or mechanic.locator('#avd-apply').is_disabled()
        assert not errors, errors
        results.append('Mechaniker erhält weder Rechnungsnavigation noch vertraulichen Gratisservice-Entwurf')
        print('OK · ' + '\n'.join(results))
        print('Nur automatisierte Erkennungssimulation; Mikrofon, Dialekt und echte Geräte noch nicht geprüft.')
        browser.close()
finally:
    server.terminate()
    try:
        server.wait(timeout=10)
    except subprocess.TimeoutExpired:
        server.kill()
        server.wait(timeout=5)
