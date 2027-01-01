"""Erinnerungen mit Admin-Prüfung: lokale SQL-Daten, zwei Geräte, simulierte App-Entwürfe.

AH_TEST_REPO_ROOT erlaubt die Prüfung des Tests aus einem separaten Worktree gegen
bereits integrierte Module. Datumsbasis ist ausschliesslich ah_contact_manage.day.
Es werden keine Nachrichten versandt und keine echten Kundendaten geladen.
"""
import copy
from datetime import date, timedelta
import json
import os
from pathlib import Path
import shutil
import subprocess
import urllib.request
from urllib.parse import unquote_plus
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('AH_TEST_REPO_ROOT', str(Path(__file__).resolve().parents[1])))
artifacts = Path(os.environ.get('TEST_ARTIFACT_DIR', str(root / 'test-results/contact-review')))
artifacts.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
contexts, errors, checks = [], [], []
calendar_unavailable = {'enabled': False, 'intercepted': 0}

try:
    first = server.stdout.readline()
    if not first:
        raise RuntimeError(server.stderr.read())
    base = 'http://127.0.0.1:' + str(json.loads(first)['port'])
    fixture = json.load(urllib.request.urlopen(base + '/__test/seed'))
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()

    def raw_rpc(name, args=None, user='admin'):
        request = urllib.request.Request(base + '/__test/rpc',
            data=json.dumps({'name': name, 'args': args or {}}).encode(),
            headers={'content-type': 'application/json', 'x-test-user': fixture['users'][user]})
        return json.load(urllib.request.urlopen(request))

    def rpc(name, args=None, user='admin'):
        result = raw_rpc(name, args, user)
        assert not result.get('error'), (name, args, result)
        return result['data']

    def contact(action='read', data=None, proposal=None, user='admin', rev=None, id=None):
        args = {'p_action': action, 'p_data': data or {}}
        if proposal is not None:
            args.update(p_id=proposal['id'], p_rev=proposal['rev'])
        if id is not None:
            args['p_id'] = id
        if rev is not None:
            args['p_rev'] = rev
        if action not in ('read', 'state', 'daily'):
            args['p_request'] = str(uuid4())
        return rpc('ah_contact_manage', args, user)

    def state():
        return contact('read')

    # Eine Person besitzt vier Fahrzeuge. Die übrigen Personen trennen die
    # Kontaktfälle, damit Kontaktabstände keine anderen Prüfungen verdecken.
    seed = copy.deepcopy(fixture['data'])
    seed['kunden'] = [dict(id=n, vorname='Prüfperson', nachname=f'Muster {n:02}', firma='',
        kundenArt='privat', status='aktiv', sprache='de', mobile=f'079 000 01 {n:02}',
        telefon='', email=f'kunde{n:02}@example.test') for n in range(1, 19)]
    seed['fahrzeuge'] = [dict(id=n, kundeId=1 if n <= 4 else n-3,
        marke='Testmarke', modell=f'Prüfwagen {n:02}', kennzeichen=f'BL{880000+n}',
        status='aktiv') for n in range(1, 22)]
    seed['auftraege'] = []
    seed['_c'].update(k=18, f=21, a=0)
    rpc('ah_workshop_import', {'p_data': seed, 'p_request_id': str(uuid4())})
    initial = state()
    assert initial.get('day'), 'Erinnerungsprüfung muss den Zürcher Servertag liefern'
    day = date.fromisoformat(initial['day'])

    def at(offset):
        return (day + timedelta(days=offset)).isoformat()

    reserved = rpc('ah_workshop_reserve_ids', {'p_request_id': str(uuid4()), 'p_size': 32})
    first_job = reserved['a']['next']
    jobs = {}

    def confirmation_plan(job):
        return [job.get(key) for key in ('kundeId','fahrzeugId','beschreibung','datum','ankunft','abholung',
            'abholDatum','status','mechanikerName','geplantH','geloescht','auftragstyp','mfkDatum','ersatzwagen')]

    def planned(number, vehicle, offset, work):
        customer = next(f['kundeId'] for f in seed['fahrzeuge'] if f['id'] == vehicle)
        job = dict(id=first_job+number, kundeId=customer, fahrzeugId=vehicle,
            datum=at(offset), abholDatum=at(offset), ankunft='14:00', abholung='16:00',
            status='geplant', beschreibung=work, mechanikerName='Pascal Runser', geplantH=1,
            positionen=[], material=[], diverses=[], zeiterfassung=[], checkliste=[],
            mechNotizen='', mechFotos=[], kosten=0)
        return job

    jobs['seven'] = planned(0, 1, 7, 'Service')
    jobs['other_work'] = planned(1, 2, 7, 'Bremsen vorne ersetzen')
    jobs['far'] = planned(2, 3, 45, 'Grosser Service')
    jobs['other_topic'] = planned(3, 4, 7, 'Service')
    jobs['combined'] = planned(4, 5, 14, 'Service und MFK-Vorbereitung')
    jobs['reminder'] = planned(5, 11, 1, 'Bestätigter Werkstatttermin')
    rpc('ah_workshop_patch', {'p_request_id': str(uuid4()), 'p_operations': [
        {'kind': 'auftraege', 'id': job['id'], 'before': None, 'after': job}
        for job in jobs.values()]})
    contact('confirm_appointment', {'job': jobs['reminder']['id'],
        'plan': confirmation_plan(jobs['reminder']), 'reviewed': True})

    consents = {}
    for customer in seed['kunden']:
        dest = '41' + customer['mobile'].replace(' ', '')[1:]
        for purpose in ('appointment_invite', 'appointment_reminder'):
            response = contact('consent', dict(customer=customer['id'], purpose=purpose,
                channel='wa', state='ok', dest=dest, source='Isolierte Testbestätigung',
                attested=True), rev=0)
            consents[(customer['id'], purpose)] = response['consent']

    dues = {}
    for vehicle in seed['fahrzeuge']:
        if vehicle['id'] == 21:
            continue
        topics = ('service', 'mfk') if vehicle['id'] == 5 else (
            ('mfk',) if vehicle['id'] == 4 else ('service',))
        for topic in topics:
            response = contact('due', dict(customer=vehicle['kundeId'], vehicle=vehicle['id'],
                topic=topic, state='date', due=at(-1), source='manual', attested=True), rev=0)
            dues[(vehicle['id'], topic)] = response['due']
    wheel_set = dict(id=2101, kundeId=18, fahrzeugId=21, einlagerungsNr='TEST-2101',
        regal='TEST-A1', status='eingelagert', saison='winter', umfang='komplett',
        zustand='ok', pruefDatum=at(-1))
    rpc('ah_shared', {'p_area': 'tires', 'p_rev': 0, 'p_value': {'rows': [wheel_set]}})
    dues[(21, 'wheels')] = contact('due', dict(customer=18, vehicle=21, topic='wheels',
        setId=2101, state='date', due=at(-1), source='manual', attested=True), rev=0)['due']
    contact('daily')

    def proposals(vehicle=None, topic=None, purpose='appointment_invite', snapshot=None):
        rows = (snapshot or state())['proposals']
        return [p for p in rows if p['purpose'] == purpose
                and (vehicle is None or p['vehicle'] == vehicle)
                and (topic is None or p['topic'] == topic)]

    def one(vehicle, topic='service', purpose='appointment_invite', status=None):
        rows = proposals(vehicle, topic, purpose)
        if status is not None:
            rows = [p for p in rows if p['status'] == status]
        assert len(rows) == 1, (vehicle, topic, purpose, status, rows)
        return rows[0]

    def log_entries(proposal):
        profile = rpc('ah_sales_read').get('a:' + str(proposal['customer']), {})
        return [entry for entry in profile.get('data', {}).get('log', [])
                if str(entry.get('contactReviewId')) == str(proposal['id'])]

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
            headless=True, args=['--no-sandbox'])

        def open_page(user='admin', width=1440):
            context = browser.new_context(viewport={'width': width, 'height': 950}, locale='de-CH',
                timezone_id='Europe/Zurich', service_workers='block')
            contexts.append(context)
            context.add_init_script('sessionStorage.setItem("test-user",' + json.dumps(fixture['users'][user]) + ');')
            context.add_init_script("""(() => {
              window.testContactApps=[];
              window.testContactWrites=[];
              window.open=(url='')=>{
                testContactApps.push(String(url));
                const doc=document.implementation.createHTMLDocument('Simulierter App-Entwurf');
                doc.addEventListener('click',e=>{const a=e.target.closest('a');if(a){e.preventDefault();testContactApps.push(a.href);}});
                const location={replace(value){testContactApps.push(String(value));},assign(value){testContactApps.push(String(value));}};
                Object.defineProperty(location,'href',{set(value){testContactApps.push(String(value));}});
                return {closed:false,opener:null,document:doc,location,close(){this.closed=true;}};
              };
              document.addEventListener('click',e=>{const a=e.target.closest?.('a[href^="mailto:"],a[href^="https://wa.me/"]');
                if(a){e.preventDefault();testContactApps.push(a.href);}},true);
            })();""")

            def isolate(route):
                url = route.request.url
                if url.startswith(base + '/'):
                    if calendar_unavailable['enabled'] and url == base + '/__test/rpc':
                        payload = route.request.post_data_json or {}
                        if payload.get('name') == 'ah_contact_manage' and payload.get('args', {}).get('p_action') == 'claim':
                            calendar_unavailable['intercepted'] += 1
                            return route.fulfill(status=200, content_type='application/json', body=json.dumps({
                                'data': None, 'error': {'code': 'P0001', 'message': 'AH_CONTACT_CALENDAR_UNAVAILABLE'}}))
                    return route.continue_()
                if url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
                    return route.fulfill(status=200, content_type='text/javascript', body=sdk)
                return route.abort()

            context.route('**/*', isolate)
            page = context.new_page()
            page.set_default_timeout(8000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(base, wait_until='load')
            page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && !AH_SYNC.pump")
            page.wait_for_function("typeof ahContact!=='undefined'")
            page.evaluate("""()=>{
              const original=ahSyncRpc;
              ahSyncRpc=function(name,args){
                const pending=original(name,args);
                if(name==='ah_contact_manage'&&!['state','read','daily'].includes(args?.p_action))
                  testContactWrites.push({action:args.p_action,promise:Promise.resolve(pending).catch(()=>null)});
                return pending;
              };
            }""")
            return page

        a, b = open_page(), open_page()
        mechanic = open_page('pascal', 390)

        def open_review(page=a):
            page.evaluate('async()=>{await ahContact.sync(true);await ahContact.open();}')
            expect(page.locator('#acr-dialog')).to_be_visible()

        def row(proposal, page=a):
            return page.locator('#acr-dialog [data-acr-id="' + str(proposal['id']) + '"]')

        def wait_status(proposal, status, page=a):
            return page.wait_for_function("""async ({id,status})=>{
              const s=await ahSyncRpc('ah_contact_manage',{p_action:'read',p_data:{}});
              const p=s.proposals.find(p=>String(p.id)===String(id));return p?.status===status?p:false;
            }""", arg={'id': proposal['id'], 'status': status}, polling=100).json_value()

        def approve(proposal):
            result = contact('approve', {'reviewed': True}, proposal)
            return result.get('proposal') or next(p for p in state()['proposals'] if p['id'] == proposal['id'])

        def device_write(action, data, record=None, rev=None, page=b):
            args = {'p_action': action, 'p_data': data, 'p_request': str(uuid4())}
            if record is not None:
                args.update(p_id=record['id'], p_rev=record['rev'])
            if rev is not None:
                args['p_rev'] = rev
            return page.evaluate("args=>ahSyncRpc('ah_contact_manage',args)", args)

        def settle(page=a):
            page.evaluate("async()=>{await Promise.all(testContactWrites.map(x=>x.promise));await ahContact.sync(true);}")

        def click_write(selector, page=a):
            count = page.evaluate('testContactWrites.length')
            selector.click()
            page.wait_for_function('count=>testContactWrites.length>count', arg=count)
            settle(page)

        def discard(page=a):
            button = page.locator('#acr-discard')
            if button.is_visible():
                button.click()

        def current_record(collection, predicate):
            return next(item for item in state()[collection] if predicate(item))

        def claim(page, proposal):
            return page.evaluate("""async p=>{try{return {ticket:await ahContact.claimApproved(p)}}
              catch(error){return {ticket:null,error:String(error.message||error)}}}""", proposal)

        def blocked_claim(proposal, explanation, page=a):
            before = page.evaluate('testContactApps.length')
            result = claim(page, proposal)
            ticket = result.get('ticket')
            assert not ticket or not (ticket.get('text') or ticket.get('dest')), (explanation, result)
            assert page.evaluate('testContactApps.length') == before, explanation
            assert not log_entries(proposal), explanation

        def change_job(key, **changes):
            job_id = jobs[key]['id']
            b.evaluate("""async ({id,changes})=>{
              await ahSyncRefresh();const job=db.auftraege.find(a=>a.id===id);Object.assign(job,changes);
              if(saveDb()===false)throw Error('Teständerung nicht gespeichert');await ahSyncFlush();
              if(AH_SYNC.outbox.length||AH_SYNC.conflict||AH_SYNC.error)throw Error('Testabgleich offen');
            }""", {'id': job_id, 'changes': changes})
            jobs[key].update(changes)
            contact('daily')

        # Zweck- und Fahrzeugbezug: gleiche Person, andere Autos und andere Arbeiten.
        for vehicle, topic in ((1, 'service'), (3, 'service'), (5, 'service'), (5, 'mfk')):
            p = one(vehicle, topic)
            assert p['status'] == 'suppressed', p
            assert p.get('reason'), p
        for vehicle, topic in ((2, 'service'), (4, 'mfk')):
            assert one(vehicle, topic)['status'] != 'suppressed'
        assert not proposals(purpose='appointment_reminder'), 'Terminhinweise sind standardmässig ausgeschaltet'
        checks.append('Passender Termin in 7/45 Tagen und Kombitermin unterdrücken nur den passenden Fahrzeuganlass')

        open_review()
        dialog = a.locator('#acr-dialog')
        assert dialog.locator('input[data-acr-select]:checked').count() == 0
        expect(dialog.locator('#acr-reviewed')).not_to_be_checked()
        expect(dialog.locator('#acr-approve')).to_be_disabled()
        for vehicle in (1, 3):
            assert not row(one(vehicle)).is_visible(), 'Unterdrückte Einladungen gehören in Details'
        # Textkorrektur entwertet die Auswahl. Erst speichern, dann bewusst prüfen.
        p = one(6)
        candidate = row(p)
        candidate.locator('input[data-acr-select]').check()
        dialog.locator('#acr-reviewed').check()
        text = 'Grüezi Prüfperson, bitte melde Dich für den fälligen Service am Prüfwagen 06.'
        candidate.locator('[data-acr-text]').fill(text)
        expect(dialog.locator('#acr-reviewed')).not_to_be_checked()
        expect(dialog.locator('#acr-approve')).to_be_disabled()
        assert one(6)['status'] != 'approved'
        candidate.locator('[data-acr-action=save]').click()
        a.wait_for_function("""async ({id,text})=>{const s=await ahSyncRpc('ah_contact_manage',{p_action:'read',p_data:{}});
          return s.proposals.some(p=>p.id===id&&p.text===text&&p.status!=='approved');}""", arg={'id': p['id'], 'text': text})
        # Der Server kann den neuen Text schon liefern, während der Dialog noch die alte Revision zeigt.
        expect(dialog.locator('#acr-status')).to_have_text('Gespeichert. Aktuellen Stand geprüft.')
        expect(dialog.locator('#acr-reviewed')).not_to_be_checked()
        expect(dialog.locator('#acr-approve')).to_be_disabled()
        candidate = row(p)
        expect(candidate.locator('[data-acr-text]')).to_have_value(text)
        candidate.locator('input[data-acr-select]').check()
        dialog.locator('#acr-reviewed').check()
        expect(dialog.locator('#acr-approve')).to_be_enabled()
        dialog.locator('#acr-approve').click()
        p = wait_status(p, 'approved')
        assert {item['id'] for item in state()['proposals'] if item['status']=='approved'} == {p['id']}
        assert p['text'] == text
        candidate = row(p)
        candidate.locator('[data-acr-action=claim]').click()
        p = wait_status(p, 'claimed')
        assert not log_entries(p), 'Ein geöffneter App-Entwurf ist kein Kontakt'
        handed = a.evaluate('testContactApps')
        assert any(str(p['destination']) in url and text in unquote_plus(url) for url in handed), handed
        candidate = row(p)
        expect(candidate.locator('input[data-acr-sent]')).not_to_be_checked()
        expect(candidate.locator('[data-acr-action=confirm]')).to_be_disabled()
        candidate.locator('input[data-acr-sent]').check()
        candidate.locator('[data-acr-action=confirm]').click()
        sent = wait_status(p, 'confirmed')
        assert len(log_entries(sent)) == 1
        checks.append('Keine Vorauswahl; Textänderung verlangt Speichern und erneute Freigabe; Kontakt erst nach Versandbestätigung')

        # Zwischen Admin-Freigabe und Übergabe bucht Gerät B einen passenden Service.
        race = approve(one(7))
        before_reminders = len(proposals(7, purpose='appointment_reminder'))
        b.evaluate("""async ({vehicle,day})=>{await ahSyncRefresh();
          const id=nextId('a'),f=db.fahrzeuge.find(f=>f.id===vehicle);
          db.auftraege.push({id,kundeId:f.kundeId,fahrzeugId:f.id,datum:day,abholDatum:day,ankunft:'09:00',
            status:'geplant',beschreibung:'Service und Radwechsel',mechanikerName:'Pascal Runser',geplantH:1,
            positionen:[],material:[],diverses:[],zeiterfassung:[],checkliste:[]});
          if(saveDb()===false)throw Error('Testbuchung fehlgeschlagen');await ahSyncFlush();
        }""", {'vehicle': 7, 'day': at(7)})
        blocked_claim(race, 'Neue Buchung auf Gerät B muss den freigegebenen Entwurf sperren')
        assert len(proposals(7, purpose='appointment_reminder')) == before_reminders
        checks.append('Buchung zwischen Freigabe und Claim sperrt Übergabe; keine automatische Ersatznachricht')

        # Ein Storno macht die Einladung wieder prüfbar; ein neuer Termin sperrt sie erneut.
        change_job('seven', status='storniert')
        revived = one(1)
        assert revived['status'] not in ('suppressed', 'approved', 'claimed', 'confirmed'), revived
        change_job('seven', status='geplant', datum=at(21), abholDatum=at(21))
        assert one(1)['status'] == 'suppressed'

        # Bestehender, konkret bestätigter Termin: Verschiebung und Storno entwerten die Freigabe.
        settings = state()['settings']
        contact('settings', {'appointmentReminders': True, 'reminderLeadDays': 2}, rev=settings['rev'])
        contact('daily')
        reminders = [p for p in proposals(11, purpose='appointment_reminder') if p.get('job') == jobs['reminder']['id']]
        assert len(reminders) == 1, reminders
        reminder = approve(reminders[0])
        change_job('reminder', datum=at(2), abholDatum=at(2), ankunft='15:30')
        blocked_claim(reminder, 'Verschiebung muss alten Text und Freigabe entwerten')
        fresh = [p for p in proposals(11, purpose='appointment_reminder')
                 if p.get('current') is not False and p.get('job') == jobs['reminder']['id']
                 and p['status'] not in ('suppressed', 'rejected', 'confirmed')]
        assert len(fresh) == 1 and fresh[0]['status'] != 'approved', fresh
        # Eine manuelle Verschiebung ist noch keine bestätigte Terminvereinbarung.
        open_review()
        a.locator('#acr-more').evaluate('(details)=>details.open=true')
        a.locator('#acr-appointment').select_option(str(jobs['reminder']['id']))
        a.locator('#acr-appointment-reviewed').check()
        click_write(a.locator('#acr-appointment-save'))
        contact('daily')
        fresh = [p for p in proposals(11, purpose='appointment_reminder')
                 if p.get('current') is not False and p.get('job') == jobs['reminder']['id']]
        assert len(fresh) == 1, fresh
        reminder = approve(fresh[0])
        change_job('reminder', status='storniert')
        blocked_claim(reminder, 'Stornierter Termin darf keinen Terminhinweis übergeben')
        checks.append('Einladung und Terminhinweis bleiben getrennt; Storno und Verschiebung entwerten die Freigabe')

        # Geänderte Nummer und STOP werden auf dem Server unmittelbar vor dem Claim geprüft.
        number = approve(one(8))
        b.evaluate("""async()=>{await ahSyncRefresh();db.kunden.find(k=>k.id===5).mobile='079 000 09 99';
          if(saveDb()===false)throw Error('Testnummer nicht gespeichert');await ahSyncFlush();}""")
        blocked_claim(number, 'Neue Nummer braucht eine neue Zuordnungs- und Kontaktprüfung')
        stopped = approve(one(9))
        consent = consents[(6, 'appointment_invite')]
        contact('consent', {'customer': 6, 'purpose': 'appointment_invite', 'channel': 'wa', 'state': 'stop',
            'dest': '41790000106', 'source': 'Simulierte Abmeldung', 'attested': True}, consent)
        blocked_claim(stopped, 'Eine zwischenzeitliche Abmeldung muss die Übergabe sperren')
        unavailable = approve(one(10))
        calendar_unavailable['enabled'] = True
        try:
            blocked_claim(unavailable, 'Nicht verfügbare Kalenderprüfung darf keine externe Übergabe erlauben')
        finally:
            calendar_unavailable['enabled'] = False
        assert calendar_unavailable['intercepted'] > 0
        checks.append('Geänderte Nummer, Abmeldung und simuliert ausgefallene Kalenderprüfung bleiben ohne Übergabe')

        # Beide Tabs prüfen denselben freigegebenen Stand. Nur der erste Claim erhält Inhalt.
        simultaneous = approve(one(12))
        for page in (a, b):
            page.evaluate("""p=>{window.contactClaim=ahContact.claimApproved(p)
              .then(ticket=>({ticket})).catch(error=>({ticket:null,error:String(error.message||error)}));}""", simultaneous)
        replies = [(page, page.evaluate('contactClaim')) for page in (a, b)]
        winners = [(page, reply['ticket']) for page, reply in replies
                   if reply.get('ticket') and reply['ticket'].get('text') and reply['ticket'].get('dest')]
        assert len(winners) == 1, replies
        winner, ticket = winners[0]
        assert not log_entries(simultaneous)
        for _ in range(2):
            winner.evaluate("""async ticket=>{try{return await ahContact.confirm(ticket)}catch(error){return {error:String(error.message||error)}}}""", ticket)
        assert len(log_entries(simultaneous)) == 1, 'Doppeltipp/zweiter Tab darf keinen zweiten Kontakt erzeugen'
        checks.append('Zwei Tabs erhalten nur einen Claim-Inhalt; wiederholte Versandbestätigung protokolliert einen Kontakt')

        # Ein CAS-Konflikt darf beim zweiten Speichern nicht zur stillen
        # Übernahme der neueren Revision führen. Beide Texte bleiben prüfbar.
        open_review()
        conflict = one(15)
        own_text = 'Eigene Korrektur auf Gerät A, vor dem Konflikt erfasst.'
        other_text = 'Auf Gerät B geprüfter und gemeinsam gespeicherter Text.'
        row(conflict).locator('[data-acr-text]').fill(own_text)
        newer = device_write('draft', dict(purpose=conflict['purpose'], customer=conflict['customer'],
            vehicle=conflict['vehicle'], topic=conflict['topic'], dueId=conflict['dueId'],
            due=conflict['due'], channel=conflict['channel'], text=other_text,
            subject=conflict.get('subject', ''), language=conflict.get('language', 'de')), conflict)['proposal']
        a.evaluate('()=>ahContact.sync(true)')
        click_write(row(conflict).locator('[data-acr-action=save]'))
        expect(a.locator('#acr-status')).to_contain_text('Auf einem anderen Gerät geändert')
        expect(row(conflict).locator('[data-acr-text]')).to_have_value(own_text)
        latest = one(15)
        assert latest['rev'] == newer['rev'] and latest['text'] == other_text, latest
        second_save = row(conflict).locator('[data-acr-action=save]')
        if second_save.is_enabled():
            click_write(second_save)
        latest = one(15)
        assert latest['rev'] == newer['rev'] and latest['text'] == other_text, latest
        expect(row(conflict).locator('[data-acr-text]')).to_have_value(own_text)
        assert other_text in row(conflict).inner_text(), 'Die neuere gemeinsame Fassung muss zum Abgleich sichtbar sein'
        discard()
        expect(row(conflict).locator('[data-acr-text]')).to_have_value(other_text)
        checks.append('Zweites Speichern nach Textkonflikt überschreibt Gerät B nicht; eigene Korrektur bleibt bis zum bewussten Verwerfen erhalten')

        # Die drei gemeinsamen Editoren müssen dieselbe ursprüngliche
        # Revision behalten, auch nach dem Konflikt und erneuter Prüfung.
        open_review()
        a.locator('#acr-more').evaluate('(details)=>details.open=true')
        a.locator('#acr-vehicle').select_option('16')
        a.locator('#acr-topic').select_option('service')
        own_due, other_due = at(-2), at(10)
        a.locator('#acr-due-date').fill(own_due)
        old_due = current_record('dues', lambda item: item['vehicle'] == 16 and item['topic'] == 'service')
        newer_due = device_write('due', dict(customer=13, vehicle=16, topic='service', state='date',
            due=other_due, source='manual', attested=True), old_due)['due']
        a.evaluate('()=>ahContact.sync(true)')
        for _ in range(2):
            a.locator('#acr-due-reviewed').check()
            click_write(a.locator('#acr-due-save'))
            expect(a.locator('#acr-status')).to_contain_text('Auf einem anderen Gerät geändert')
            expect(a.locator('#acr-due-date')).to_have_value(own_due)
            latest = current_record('dues', lambda item: item['id'] == newer_due['id'])
            assert latest['rev'] == newer_due['rev'] and latest['due'] == other_due, latest
        discard()

        a.locator('#acr-consent-customer').select_option('14')
        a.locator('#acr-consent-purpose').select_option('appointment_invite')
        a.locator('#acr-consent-channel').select_option('wa')
        own_source = 'Noch nicht abgeglichener Nachweis auf Gerät A'
        other_source = 'Auf Gerät B geprüfter neuer Nachweis'
        a.locator('#acr-consent-source').fill(own_source)
        old_consent = current_record('consents', lambda item: item['customer'] == 14
            and item['purpose'] == 'appointment_invite' and item['channel'] == 'wa')
        newer_consent = device_write('consent', dict(customer=14, purpose='appointment_invite',
            channel='wa', state='ok', dest='41790000114', source=other_source,
            attested=True), old_consent)['consent']
        a.evaluate('()=>ahContact.sync(true)')
        for _ in range(2):
            a.locator('#acr-consent-reviewed').check()
            click_write(a.locator('#acr-consent-save'))
            expect(a.locator('#acr-status')).to_contain_text('Auf einem anderen Gerät geändert')
            expect(a.locator('#acr-consent-source')).to_have_value(own_source)
            latest = current_record('consents', lambda item: item['id'] == newer_consent['id'])
            assert latest['rev'] == newer_consent['rev'] and latest['source'] == other_source, latest
        discard()

        old_settings = state()['settings']
        a.locator('#acr-lead').fill('3')
        newer_settings = device_write('settings', {'appointmentReminders': True, 'reminderLeadDays': 4},
            rev=old_settings['rev'])['settings']
        a.evaluate('()=>ahContact.sync(true)')
        for _ in range(2):
            click_write(a.locator('#acr-settings-save'))
            expect(a.locator('#acr-status')).to_contain_text('Auf einem anderen Gerät geändert')
            expect(a.locator('#acr-lead')).to_have_value('3')
            latest = state()['settings']
            assert latest['rev'] == newer_settings['rev'] and latest['reminderLeadDays'] == 4, latest
        discard()
        checks.append('Fälligkeit, Kontaktberechtigung und Einstellungen behalten bei wiederholtem Speichern ihre ursprüngliche Revision')

        # Wenn der Browser kein Fenster öffnet, darf nicht einmal ein Claim
        # beansprucht werden. Die unverbrauchte Freigabe bleibt prüfbar.
        popup = approve(one(18))
        open_review()
        before_apps = a.evaluate('testContactApps.length')
        before_claims = a.evaluate("testContactWrites.filter(x=>x.action==='claim').length")
        a.evaluate('()=>{window.testOriginalOpen=window.open;window.open=()=>null;}')
        try:
            row(popup).locator('[data-acr-action=claim]').click()
            expect(a.locator('#acr-status')).to_contain_text('Pop-ups')
            settle()
        finally:
            a.evaluate('()=>{window.open=window.testOriginalOpen;delete window.testOriginalOpen;}')
        unchanged = one(18)
        assert unchanged['status'] == 'approved' and unchanged['rev'] == popup['rev'], unchanged
        assert not unchanged.get('claim') and not log_entries(unchanged)
        assert a.evaluate('testContactApps.length') == before_apps
        assert a.evaluate("testContactWrites.filter(x=>x.action==='claim').length") == before_claims
        checks.append('Ein blockiertes App-Fenster verbraucht weder Freigabe noch Claim und protokolliert keinen Kontakt')

        # Die öffentliche Übergabe benötigt den bewusst geprüften Empfänger.
        # Ein fremder, fehlender oder geänderter Wert darf keine Freigabe tragen.
        destination = one(19)
        for review in ({'reviewed': True}, {'reviewed': True, 'expectedDest': '41790009999'}):
            before_apps = a.evaluate('testContactApps.length')
            result = a.evaluate("""async ({input,review})=>{try{return {ticket:await ahContact.handoff(input,review)}}
              catch(error){return {ticket:null,error:String(error.message||error)}}}""",
                {'input': destination, 'review': review})
            assert not result.get('ticket') and result.get('error'), result
            for latest in proposals(19):
                assert latest['status'] not in ('approved', 'claimed', 'confirmed') and not latest.get('claim'), latest
                assert not log_entries(latest)
            assert a.evaluate('testContactApps.length') == before_apps
        checks.append('handoff verlangt genau den geprüften kanonischen Empfänger; fehlender oder falscher Empfänger bleibt ohne Freigabe')

        # Eine geprüfte Reifenansprache bindet den konkreten Satz vollständig.
        # Die Service-/MFK-Kurzabfrage liefert dafür keinen falschen Ersatzfall.
        wheels = one(21, 'wheels')
        a.evaluate('()=>ahContact.sync(true)')
        assert a.evaluate("()=>ahContact.recallFor('a:18',21)") is None
        for expected_set in (None, {**wheel_set, 'regal': 'TEST-ANDERER-SATZSTAND'}):
            review = {'reviewed': True, 'expectedDest': wheels['destination']}
            if expected_set is not None:
                review['expectedSet'] = expected_set
            result = a.evaluate("""async ({input,review})=>{try{return {ticket:await ahContact.handoff(input,review)}}
              catch(error){return {ticket:null,error:String(error.message||error)}}}""",
                {'input': wheels, 'review': review})
            assert not result.get('ticket') and result.get('error'), result
            for latest in proposals(21, 'wheels'):
                assert latest['status'] not in ('approved', 'claimed', 'confirmed') and not latest.get('claim'), latest
        result = a.evaluate("""async ({input,review})=>({ticket:await ahContact.handoff(input,review)})""",
            {'input': wheels, 'review': {'reviewed': True, 'expectedDest': wheels['destination'],
                'expectedSet': wheel_set}})
        ticket = result['ticket']
        assert ticket['dest'] == wheels['destination'] and ticket['text'] == wheels['text'], ticket
        claimed_wheels = next(item for item in proposals(21, 'wheels') if item['id'] == ticket['id'])
        assert claimed_wheels['status'] == 'claimed' and not log_entries(claimed_wheels)
        checks.append('Reifenübergabe verlangt den vollständig geprüften Satz; nur passende Rohdaten erhalten einmalig den kanonischen Entwurf')

        # Die Antwort kommt absichtlich erst nach einem Kontextwechsel zurück.
        # Die echte lokale RPC wird ausgeführt; nur ihre Auslieferung verzögert.
        # Kein Kontext darf den alten Entwurf nachträglich freigeben oder claimen.
        scope_changes = {
            'Rolle': "CURRENT_PROFILE.rolle='mechaniker'",
            'Garage': "AH_SYNC.garage='simulierter-garagenwechsel'",
            'Benutzer': "CURRENT_USER={...CURRENT_USER,id:'simulierter-benutzerwechsel'}",
            'Epoch': 'AH_SYNC.epoch++',
            'Betriebsart': "ahStorage.garage='live-simulierter-testwechsel'",
        }
        target = one(20)
        for label, change in scope_changes.items():
            late = open_page()
            open_review(late)
            late.evaluate("""({input,review})=>{
              const original=ahSyncRpc;
              ahSyncRpc=function(name,args){
                const response=original(name,args);
                return name==='ah_contact_manage'&&args?.p_action==='draft'
                  ?response.then(value=>new Promise(resolve=>{window.testContactDraftGate=()=>resolve(value)}))
                  :response;
              };
              window.testLateHandoff=ahContact.handoff(input,review)
                .then(ticket=>({ticket})).catch(error=>({ticket:null,error:String(error.message||error)}));
            }""", {'input': target, 'review': {'reviewed': True, 'expectedDest': target['destination']}})
            late.wait_for_function("typeof testContactDraftGate==='function'")
            late.evaluate(change)
            late.evaluate('testContactDraftGate()')
            result = late.evaluate('testLateHandoff')
            assert not result.get('ticket') and result.get('error'), (label, result)
            actions = late.evaluate('testContactWrites.map(x=>x.action)')
            assert 'draft' in actions and not {'approve', 'claim', 'confirm'}.intersection(actions), (label, actions)
            for latest in proposals(20):
                assert latest['status'] not in ('approved', 'claimed', 'confirmed') and not latest.get('claim'), (label, latest)
                assert not log_entries(latest), label
            assert late.evaluate('testContactApps.length') == 0, label
            expect(late.locator('#acr-dialog')).not_to_be_visible()
            expect(late.locator('#acr-dialog')).to_be_empty()
            late.close()
        checks.append('Verspätete Draft-Antworten nach Rollen-, Garagen-, Benutzer-, Epoch- oder Betriebsartwechsel bleiben ohne Freigabe, Übergabe und private Ansicht')

        # Zurückstellen und Verwerfen sind bewusste, getrennte Aktionen.
        open_review()
        deferred, rejected = one(13), one(14)
        row(deferred).locator('details > summary').click()
        row(deferred).locator('[data-acr-reason-input]').fill('Im isolierten Test bis morgen zurückgestellt')
        row(deferred).locator('[data-acr-until]').fill(at(1))
        row(deferred).locator('[data-acr-action=defer]').click()
        wait_status(deferred, 'deferred')
        row(rejected).locator('details > summary').click()
        row(rejected).locator('[data-acr-reason-input]').fill('Im isolierten Test bewusst verworfen')
        row(rejected).locator('[data-acr-action=reject]').click()
        wait_status(rejected, 'rejected')
        assert not log_entries(deferred) and not log_entries(rejected)

        # Mechaniker dürfen weder die private Auswahl noch Kontaktberechtigungen lesen.
        result = raw_rpc('ah_contact_manage', {'p_action': 'read', 'p_data': {}}, 'pascal')
        assert result.get('error') and not result.get('data'), result
        mechanic.evaluate('async()=>{try{await ahContact.open()}catch{}}')
        assert not mechanic.locator('#acr-dialog').is_visible()
        assert mechanic.evaluate('testContactApps.length') == 0
        checks.append('Mechaniker erhalten keine private Erinnerungs- oder Kontaktansicht')

        # Gerätesimulation; keine gemessenen Mitarbeiterzeiten und kein echter Gerätetest.
        open_review()
        for width, height in ((320, 640), (390, 844), (768, 1024), (1024, 768), (1440, 950)):
            a.set_viewport_size({'width': width, 'height': height})
            for theme in ('light', 'dark'):
                a.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
                issues = dialog.evaluate("""d=>[d,...d.querySelectorAll('[data-acr-id],header,footer')]
                  .filter(e=>e.offsetWidth&&(e.scrollWidth>e.clientWidth+1||e.getBoundingClientRect().right>innerWidth+1))
                  .map(e=>({id:e.id,row:e.dataset.acrId,width:e.clientWidth,scroll:e.scrollWidth}))""")
                assert not issues, (width, theme, issues)
                assert a.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                a.screenshot(path=str(artifacts / f'erinnerungen-{width}-{theme}.png'))
        assert dialog.locator('input[data-acr-select]:checked').count() == 0
        assert not errors, errors
        browser.close()
        print('OK · ' + '\nOK · '.join(checks))
        print('Darstellung auf fünf Breiten in hell/dunkel simuliert; Versand und Kalenderausfall simuliert; keine echten Gerätetests')
finally:
    for context in contexts:
        try:
            context.close()
        except Exception:
            pass
    server.terminate()
    server.wait(timeout=15)
