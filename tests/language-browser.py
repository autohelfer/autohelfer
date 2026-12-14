"""Kundenansicht in drei Sprachen mit isolierten Testdaten. Jeder Abruf wird abgefangen."""
from pathlib import Path
import os, shutil, json
from playwright.sync_api import sync_playwright
root = Path(__file__).resolve().parents[1]
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),headless=True,args=['--no-sandbox'])
    for booking in [True,False]:
        filename='termin.html' if booking else 'freigabe.html'
        prefix='https://crm.example.test/'+filename
        page=browser.new_page(viewport={'width':320,'height':740},locale='fr-CH',timezone_id='America/Toronto')
        page.set_default_timeout(4500)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        requests=[]
        offer={'company':'Test SA','total':216.2,'net':200,'tax':16.2,'vat':8.1,'lines':[{'label':'Service A','amount':200,'qty':2,'price':100,'discount':0}]}
        slot='2027-01-27 10:30'
        def stub(route):
            r=route.request
            if r.url.startswith(prefix):
                return route.fulfill(content_type='text/html; charset=utf-8',body=(root/filename).read_text())
            if r.url.endswith('/rpc/'+('ah_book_customer' if booking else 'ah_approval_customer')):
                payload=r.post_data_json
                selection=payload['p_at'] if booking else payload['p_choice']
                requests.append(selection)
                assert payload['p_token']=='a'*64
                data={'company':'Test SA','expires':'2027-01-01T15:00:00Z','slots':[slot],'chosen':selection} if booking else {'offer':offer,'expires':'2027-01-01T15:00:00Z','choice':None if selection=='read' else selection,'answered':'2027-01-01T16:00:00Z'}
                return route.fulfill(headers={'access-control-allow-origin':'*'},content_type='application/json',body=json.dumps(data))
            errors.append('unexpected request')
            route.abort()
        page.route('**/*',stub)
        page.goto(prefix+'#'+'a'*64)
        language=page.locator('#language')
        def change(code):
            language.focus()
            language.select_option(code)
            assert page.locator('html').get_attribute('lang')==code+'-CH'
            assert page.evaluate('document.body.scrollWidth<=innerWidth')
            assert language.evaluate('e=>document.activeElement===e')
        page.get_by_text('Choisir un rendez-vous' if booking else 'Vérifier les travaux',exact=True).wait_for()
        assert '16:00' in page.locator('#actions').inner_text()
        if not booking:
            page.get_by_text('Refuser',exact=True).click()
            change('it')
            page.get_by_text('Conferma il rifiuto').wait_for()
            page.get_by_text('Indietro').click()
        page.locator('#actions button').first.click()
        change('it')
        assert ('10:30' if booking else 'CHF') in page.locator('#actions').inner_text()
        page.get_by_text('Conferma definitivamente la prenotazione' if booking else 'Autorizza definitivamente i lavori').wait_for()
        change('de')
        change('fr')
        assert requests==([None] if booking else ['read'])
        page.locator('#actions button.positive').click()
        page.get_by_text('Rendez-vous confirmé' if booking else 'Travaux autorisés').wait_for()
        change('it')
        page.get_by_text('Appuntamento confermato' if booking else 'Lavori autorizzati').wait_for()
        assert requests==([None,slot] if booking else ['read','approved'])
        assert not page.locator('button').count()
        page.goto(prefix+'#invalid')
        page.get_by_text('Choix de rendez-vous indisponible' if booking else 'Devis indisponible').wait_for()
        change('it')
        assert len(requests)==2
        assert 'Test SA' not in page.locator('body').inner_text()
        page.goto(prefix+'?lang=it#'+'a'*64)
        page.locator('#actions button').first.wait_for()
        assert language.input_value()=='it'
        assert len(requests)==3
        page.goto(prefix+'?lang=zz#invalid')
        page.get_by_text('Choix de rendez-vous indisponible' if booking else 'Devis indisponible').wait_for()
        assert language.input_value()=='fr' and len(requests)==3
        assert not errors,errors
        page.close()
    browser.close()
print('DE/FR/IT · Schweizer Zeit, Sprachwechsel, Erhalt der Auswahl, keine doppelte Übermittlung und ungültige Links geprüft')
