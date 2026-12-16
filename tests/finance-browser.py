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

        assert mechanic.locator('#ah-money').is_hidden()
        admin.evaluate("ahToday.openView('cash')")
        admin.evaluate("""()=>{
          db.auftraege[0].status='freigegeben';
          db.auftraege[0].material=[{beschreibung:'Öl',preis:20,menge:2}];
          db.auftraege[0].diverses=[{beschreibung:'Entsorgung',preis:6,menge:4}];
          db.auftraege[1].status='fertig';
          db.auftraege[2].status='offerte';
          db.auftraege[3].zeitPause={grund:'Warten auf Kundenfreigabe',start:new Date().toISOString()};
          db.auftraege.push(...['intern','geloescht','fakturiert','storniert','abgerechnet'].map((s,i)=>({...db.auftraege[0],id:5+i,auftragstyp:s==='intern'?'intern':'kunde',geloescht:s==='geloescht',status:['fakturiert','storniert'].includes(s)?s:'erledigt'})));
          db.rechnungen=['ausstehend','mahnung','bezahlt','storniert'].map((status,i)=>({id:10+i,kundeId:1,auftragId:i===3?1:9+i,status,total:500,bezahlt:100,datum:isoDate(i===1?-90:0)}));
          renderDashboard();
        }""")
        money=admin.locator('#ah-money')
        def tile(key): return money.locator('[data-group="'+key+'"]')
        assert '221.50' in tile('unbilled').inner_text()
        for key in ['check','quotes','unbilled','late','waiting']:
            assert tile(key).get_attribute("data-count")=='1',key
        assert '800.00' in tile('open').inner_text()
        assert '400.00' in tile('late').inner_text()
        tile('unbilled').click()
        assert money.locator('.ahm-row').count()==1
        assert 'Meier' in money.inner_text()
        for width in [1440,390,320]:
            admin.set_viewport_size({'width':width,'height':980})
            assert money.evaluate("(e)=>e.scrollWidth<=e.clientWidth+1")
            assert money.evaluate("(e)=>e.getBoundingClientRect().right<=innerWidth+1")
            money.screenshot(path=str(artifacts/('finance-'+str(width)+'.png')))
        money.locator('button[data-action="go"]').click()
        admin.wait_for_function("el('r-auftrag').value==='1' && el('t-subtotal').textContent.includes('221.50')")
        admin.evaluate("closeModal('rechnung')")
        tile("late").click()
        assert '400.00' in money.locator('.ahm-row').inner_text()
        money.locator('button[data-toggle]').click()
        assert not money.locator('.ahm-tile').count()
        assert not errors,errors
        print("Finanzübersicht mit Status, Teilzahlungen, Abgrenzung, Rabatt und Mobilansicht bestanden")
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=6)
