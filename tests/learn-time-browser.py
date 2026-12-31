"""Selbstlernende Schnelltermine: lokaler SQL-Bestand, PC und iPhone-Grösse."""
import json, os, shutil, subprocess, urllib.request
from pathlib import Path
from datetime import datetime, timedelta, timezone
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
    car=data['fahrzeuge'][0]
    person=data['mitarbeiter'][0]
    name=(person['vorname']+' '+person['nachname']).strip()
    template=data['auftraege'][0]
    data['auftraege']=[]
    for i,m in enumerate([65,55,60,50,60]):
        start=datetime.now(timezone.utc).replace(hour=8,minute=0,second=0,microsecond=0)-timedelta(days=10-i)
        data['auftraege'].append(dict(template,id=i+1,kundeId=car['kundeId'],fahrzeugId=car['id'],
            datum=start.date().isoformat(),beschreibung='Zahnriemenwechsel',status='freigegeben',geplantH=.5,positionen=[],
            zeiterfassung=[dict(mechanikerId=person['id'],mechanikerName=name,start=start.isoformat(),stop=(start+timedelta(minutes=m)).isoformat())]))
    data['_c']['a']=6
    req=urllib.request.Request(base+'__test/rpc',headers={'content-type':'application/json','x-test-user':seed['users']['admin']},
        data=json.dumps(dict(name='ah_workshop_import',args=dict(p_data=data,p_request_id=str(uuid4())))).encode())
    assert not json.load(urllib.request.urlopen(req)).get('error')
    def isolate(route):
        if route.request.url.startswith(base):return route.continue_()
        if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):return route.fulfill(content_type='text/javascript',body=sdk)
        if route.request.resource_type in ('xhr','fetch','document'):external.append(route.request.url)
        route.abort()
    with sync_playwright() as pw:
        webkit=os.getenv('WEBKIT_PATH') if os.getenv('LEARN_WEBKIT') else None
        browser=pw.webkit.launch(executable_path=webkit) if os.getenv('LEARN_WEBKIT') else pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
        for width in [1440,768,390,320]:
            ctx=browser.new_context(viewport={'width':width,'height':844},locale='de-CH',timezone_id='Europe/Zurich',is_mobile=width<500,has_touch=width<500,service_workers='block')
            ctx.add_init_script('sessionStorage.setItem("test-user",'+json.dumps(seed['users']['admin'])+');')
            ctx.route('**/*',isolate)
            p=ctx.new_page()
            p.on('pageerror',lambda e:errors.append(str(e)))
            p.goto(base)
            # Erst nach dem Laden des Werkstattbestands kann der Schnelltermin das Fahrzeug finden.
            p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready && ahBills.revision>=0 && !ahBills.busy")
            p.evaluate("""ids=>stOpenFor(...ids,Array.from({length:14},(_,i)=>isoDate(i+1))
                .find(day=>wpCapacity(day).free>=1))""",[car['kundeId'],car['id']])
            learned=p.locator('#st-learn-apply')
            p.locator('#st-work').fill('Zahnriemenwechsel')
            expect(p.locator('#st-learn-time')).to_contain_text('65 Min.')
            expect(learned).to_be_hidden()
            assert abs(float(p.locator('#st-duration').input_value())*60-65)<.001
            p.locator('#st-duration').select_option(label='1:30 h') if p.locator('#st-duration option').filter(has_text='1:30 h').count() else p.locator('#st-duration').select_option(index=3)
            manual=p.locator('#st-duration').input_value()
            p.locator('#st-work').fill('Zahnriemenwechsel und Service')
            expect(p.locator('#st-learn-time')).to_be_hidden()
            expect(learned).to_be_hidden()
            assert p.locator('#st-duration').input_value()==manual
            p.locator('#st-work').fill('Zahnriemenwechsel')
            expect(p.locator('#st-learn-time')).to_contain_text('manuell')
            expect(learned).to_contain_text('65 Min.')
            learned.click()
            expect(learned).to_be_hidden()
            assert abs(float(p.locator('#st-duration').input_value())*60-65)<.001
            p.evaluate('name=>{_st.mechanikerName=name;stTireUpdate();stBalance()}',name)
            expect(p.locator('#st-learn-time')).to_contain_text('gewähltem Mechaniker')
            assert p.evaluate("ahLearnTime.answer('wie lange brauchen wir durchschnittlich fur einen zahnriemenwechsel').includes('58 Min.')")
            assert p.evaluate("ahLearnTime.answer('bei welchen arbeiten unterschatzen wir die arbeitszeit').includes('5 von 5')")
            assert p.evaluate("(()=>{AH_SYNC.conflict=true;stTireUpdate();const hidden=el('st-learn-time').hidden;AH_SYNC.conflict=false;return hidden})()")
            p.locator('#st-work').fill('Radwechsel')
            expect(p.locator('#st-learn-time')).to_be_hidden()
            # Die freie Uhrzeit übernimmt die manuelle Dauer. Nur die Reifenzeit darf sie zurücksetzen.
            duration=p.locator('#st-duration')
            reset=p.locator('#st-tire-auto')
            expect(duration).to_have_value('0.50')
            duration.select_option('1.00')
            expect(learned).to_be_hidden()
            expect(reset).to_contain_text('30 Min.')
            slot=p.locator('#st-slots .st-first')
            expect(p.locator('#st-slots .st-time-title')).to_contain_text('Freie Zeit wählen')
            expect(slot).to_contain_text('Abholung 08:40')
            slot.click()
            expect(p.locator('#st-ankunft')).to_have_value('07:30')
            expect(p.locator('#st-abholung')).to_have_value('08:40')
            expect(duration).to_have_value('1.00')
            assert p.evaluate('_st.durationEdited && _st.dauer==="1.00" && !!_st.mechanikerName')
            p.locator('#st-clear-mech').click()
            expect(duration).to_have_value('1.00')
            reset.click()
            expect(duration).to_have_value('0.50')
            expect(reset).to_be_hidden()
            expect(learned).to_be_hidden()
            assert p.locator('#st-content').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            ctx.close()
            print(f'Selbstlernender Schnelltermin {width}px geprüft',flush=True)
        ctx=browser.new_context(viewport={'width':390,'height':844},locale='de-CH',service_workers='block')
        ctx.add_init_script('sessionStorage.setItem("test-user",'+json.dumps(seed['users']['pascal'])+');')
        ctx.route('**/*',isolate)
        p=ctx.new_page();p.goto(base)
        p.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel")
        assert p.evaluate("ahLearnTime.answer('bei welchen arbeiten unterschatzen wir die arbeitszeit').includes('Geschäftsleitung')")
        assert p.evaluate("ahLearnTime.suggest({kundeId:1,fahrzeugId:1},'Zahnriemenwechsel')===null")
        ctx.close()
        browser.close()
    assert not errors,errors
    assert not external,external
finally:
    server.terminate()
    server.wait(timeout=6)
