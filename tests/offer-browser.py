"""Öffentliche Pilotseite ohne Zugriff auf echte Konten, Postfächer oder CRM-Daten."""
from pathlib import Path
import os, shutil
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
html=(root/'pilot.html').read_text()
target='https://garage.example.test/autohelfer/pilot.html'
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),headless=True,args=['--no-sandbox'])
    for width in (1440,960,768,390,320):
        page=browser.new_page(viewport={'width':width,'height':928},locale='de-CH')
        errors=[];requests=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.on('console',lambda msg:errors.append(msg.text) if msg.type=='error' else None)
        def stub(route):
            requests.append(route.request.url)
            if route.request.url==target:return route.fulfill(content_type='text/html; charset=utf-8',body=html)
            route.abort()
        page.route('**/*',stub)
        page.goto(target)
        assert page.locator('#hours').inner_text()=='20 h'
        assert 'Preis auf Anfrage' in page.locator('.offer').inner_text()
        assert page.locator('.open').get_attribute('href')=='./?pilot=1'
        assert page.locator('.login').get_attribute('href')=='./'
        if os.getenv('CAPTURE_OFFER'):page.screenshot(path=os.environ['CAPTURE_OFFER']+'/'+str(width)+'.png',full_page=True)
        page.locator('#mins').fill('9')
        assert page.locator('#hours').inner_text()=='30 h'
        page.locator('#days').fill('32')
        assert page.locator('#hours').inner_text()=='–'
        page.locator('#days').fill('20')
        for code,price in [('fr','Prix sur demande'),('it','Prezzo su richiesta'),('de','Preis auf Anfrage')]:
            page.locator('#language').select_option(code)
            assert page.locator('html').get_attribute('lang')==code+'-CH'
            assert price in page.locator('.offer').inner_text()
            assert page.locator('.cta').get_attribute('href').startswith('mailto:info@autohelfer.ch?subject=')
            assert page.locator('#hours').inner_text()=='30 h'
            assert page.evaluate("Array.from(document.querySelectorAll('[data-key]')).every(e=>e.textContent.trim().length>0)")
            for i in [0,1,2]:
                page.locator('.tabs button').nth(i).click()
                assert page.locator('.tabs button[aria-pressed=true]').count()==1
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),(width,code)
                assert page.evaluate("Array.from(document.querySelectorAll('h1,h2,.demo,.tabs button,.cta,.hero,.calc')).every(e=>e.scrollWidth<=e.clientWidth+1)"),(width,code,page.evaluate("Array.from(document.querySelectorAll('h1,h2,.demo,.tabs button,.cta,.hero,.calc')).map(e=>[e.tagName,e.className,e.scrollWidth,e.clientWidth])"))
            assert 'CHF 216.20' in page.locator('#step').inner_text()
        assert requests==[target] and not errors,(requests,errors)
        page.close()
    browser.close()
print('Pilotseite · 5 Breiten, DE/FR/IT, Demo, Berechnung, Einladungslink, keine externen Anfragen')
