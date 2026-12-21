"""Firmendaten und Mahnstufen mit isolierter Testgarage und simuliertem Login."""
import json, os, shutil, subprocess, urllib.request
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


root = Path(__file__).resolve().parents[1]
shots = os.environ.get('TEST_ARTIFACT_DIR')
errors = []
legacy = dict(name='Garage Aare', rechtsform='GmbH', zusatz={'intern': 13},
              zahlungsfrist_tage=30, mahnung1_frist_tage=14, mahnung1_gebuehr=0,
              mahnung2_frist_tage=9, mahnung2_gebuehr=20, mahnung3_frist_tage=5, mahnung3_gebuehr=40)


def local_only(route):
    if route.request.url.startswith(base + '/'):
        return route.continue_()
    if route.request.url.startswith('https://cdn.jsdelivr.net/npm/@supabase/'):
        return route.fulfill(content_type='text/javascript', body=sdk)
    return route.abort()


def settings(page):
    page.wait_for_function("AH_SYNC.phase==='ready' && !!AH_SYNC.channel && ahShared.ready")
    page.evaluate("showPage('einstellungen')")
    expect(page.locator('#fd-name')).to_be_visible()
    expect(page.locator('#fd-rechtsform')).to_have_count(0)


def layout(page, width, theme):
    page.evaluate('theme=>document.documentElement.dataset.theme=theme', theme)
    issues = page.locator('#settings-firma').evaluate("""card=>{
        const issues=[], rect=e=>e.getBoundingClientRect();
        const check=(ok,what)=>{if(!ok)issues.push(what)};
        const name=card.querySelector('#fd-name');
        check(rect(name).width>=rect(card.querySelector('#fd-frist')).width-1,'Firmenname');
        const groups=card.querySelectorAll('fieldset');
        check(groups.length===3,'Anzahl Mahnstufen');
        let bottom=rect(card.querySelector('#fd-frist')).bottom;
        groups.forEach((group,i)=>{
            const level=i+1, legend=group.querySelector('legend');
            check(legend.innerText.trim()===level+'. Mahnung' && rect(legend).top>=bottom-1,'Stufe '+level);
            const boxes=[];
            for(const [key,title,unit] of [['frist','Frist','Tag'],['geb','Gebühr','CHF']]){
                const id='fd-m'+level+'-'+key;
                const field=group.querySelector('#'+id),label=group.querySelector('label[for="'+id+'"]');
                check(label.control===field && label.innerText.includes(title) && label.innerText.includes(unit),id);
                const a=rect(label), b=rect(field);
                check(a.top>=rect(legend).bottom-1 && a.bottom<=b.top+1 && a.left>=b.left-1 &&
                      a.right<=b.right+1 && b.height>=44 && b.left>=0 && b.right<=innerWidth+1,id);
                check(label.scrollWidth<=label.clientWidth+1 && field.scrollWidth<=field.clientWidth+1,id);
                for(const c of [a,b]){
                    check(!boxes.some(p=>p.right>c.left+1 && p.left<c.right-1 &&
                        p.bottom>c.top+1 && p.top<c.bottom-1),'Überlappung '+id);
                    boxes.push(c);
                }
                bottom=Math.max(bottom,b.bottom);
            }
        });
        return issues;
    }""")
    assert not issues, (width, theme, issues)
    if shots:
        path = Path(shots) / f'firma-{width}-{theme}.png'
        path.parent.mkdir(parents=True, exist_ok=True)
        page.locator('#fd-frist').evaluate("el=>el.scrollIntoView({block:'start',behavior:'instant'})")
        page.screenshot(path=str(path), animations='disabled')


def edit(page):
    inputs = {'fd-frist': 21, 'fd-m1-frist': 0, 'fd-m1-geb': 0, 'fd-m2-frist': 8,
              'fd-m2-geb': 12.35, 'fd-m3-frist': 3, 'fd-m3-geb': 39.95}
    page.locator('#fd-name').fill('Garage Fluss AG')
    for key, value in inputs.items():
        page.locator('#' + key).fill(str(value))
    page.locator('#btn-firma-save').click()
    page.wait_for_function("ahSettings.rev===1 && !ahSettings.busy")
    saved = page.evaluate("FIRMA")
    assert page.evaluate("JSON.parse(ahStorage.getItem('firma')).name") == legacy['name']
    assert saved['zusatz'] == legacy['zusatz']
    assert saved['name'] == 'Garage Fluss AG' and not saved.get('rechtsform')
    page.reload()
    settings(page)
    expect(page.locator('#fd-name')).to_have_value('Garage Fluss AG')
    for key, value in inputs.items():
        expect(page.locator('#' + key)).to_have_value(str(value))


server = subprocess.Popen(['node', 'tests/support/workshop-server.mjs'], cwd=root, stdout=subprocess.PIPE,
                          text=True, env={**os.environ, 'AH_TEST_MODES': '1'})
try:
    base = 'http://127.0.0.1:' + str(json.loads(server.stdout.readline())['port'])
    user = json.load(urllib.request.urlopen(base + '/__test/seed'))['users']['admin']
    sdk = urllib.request.urlopen(base + '/__test/sdk.js').read()
    with sync_playwright() as pw:
        webkit = os.environ.get('WEBKIT_PATH')
        browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'), args=['--no-sandbox'])
        for width, height in [(440,956),(320,568),(390,844),(768,1024),(1440,900)]:
            ctx = browser.new_context(viewport=dict(width=width,height=height), locale='de-CH',
                                      timezone_id='Europe/Zurich', is_mobile=width<1000, has_touch=width<1000,
                                      reduced_motion='reduce', service_workers='block')
            old = dict(legacy, name='Garage Aare GmbH') if width == 390 else legacy
            ctx.add_init_script("sessionStorage.setItem('test-user'," + json.dumps(user) + ");"
                                "localStorage.setItem('firma'," + json.dumps(json.dumps(old)) + ");")
            ctx.route('**/*', local_only)
            page = ctx.new_page()
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.set_default_timeout(10000)
            page.goto(base)
            settings(page)
            expect(page.locator('#fd-name')).to_have_value('Garage Aare GmbH')
            for n in range(1,4):
                for key, suffix in [('frist','frist_tage'),('geb','gebuehr')]:
                    expect(page.locator(f'#fd-m{n}-{key}')).to_have_value(str(old[f'mahnung{n}_{suffix}']))
            for theme in ('light','dark'):
                layout(page, width, theme)
            if width == 1440:
                edit(page)
            ctx.close()
            print(f'Firmendaten und Mahnstufen bei {width} × {height} geprüft.', flush=True)
        assert not errors, errors
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=8)
