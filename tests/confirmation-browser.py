"""Nur lokaler Vorlagentest. Kein Auth-Aufruf und keine Zustellung."""
from pathlib import Path
import os, shutil
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
template = (root / 'supabase/templates/confirmation.html').read_text(encoding='utf-8')
placeholder = '{{ .ConfirmationURL }}'
assert template.count(placeholder) == 1
assert template.count('{{') == 1
link = 'https://auth.example.test/verify?type=signup&token=demo&redirect_to=https%3A%2F%2Fcrm.example.test%2F'
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),headless=True,args=['--no-sandbox'])
    requests = []
    def stub(route):
        requests.append(route.request.url)
        route.fulfill(status=200,content_type='text/html',body='<p>Lokales Linkziel</p>')
    for width in (320,390,960):
        page = browser.new_page(viewport={'width':width,'height':840},java_script_enabled=False)
        page.route('**/*',stub)
        page.set_content(template.replace(placeholder, link.replace('&','&amp;')))
        assert len(requests)==0
        assert not page.locator('img,script,form,input,iframe').count()
        assert page.locator('a').count()==1
        button=page.get_by_role('link',name='E-Mail bestätigen')
        bounds=button.bounding_box()
        assert bounds['height']>=44 and 0<=bounds['x']<width-bounds['width']+1
        assert page.locator('body').bounding_box()['width']<=width
        assert button.get_attribute('href')==link
        button.click()
        page.get_by_text('Lokales Linkziel').wait_for()
        assert requests==[link]
        requests.clear()
        page.close()
    browser.close()
print('Mailvorlage · persönlicher Testlink und Darstellung bei 320, 390 und 960 Pixeln geprüft')
