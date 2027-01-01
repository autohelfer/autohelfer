"""Realer lokaler OCR-Worker, synthetisches Foto und gescanntes PDF, ohne externe Dienste."""
import base64
import os
import shutil
from pathlib import Path
import fitz
from playwright.sync_api import sync_playwright


root = Path(__file__).resolve().parents[1]
origin = 'https://autohelfer.invalid/crm/'
assets = {
    'lib/registration-ocr.js', 'lib/registration/tesseract.esm.min.js',
    'lib/registration/worker.min.js', 'lib/registration/tesseract-core-lstm.wasm.js',
    'lib/registration/deu.traineddata.gz', 'lib/registration/pdf.min.mjs',
    'lib/registration/pdf.worker.min.mjs'
}
extras = {'lib/registration/' + n + '.wasm' for n in ('jbig2', 'openjpeg', 'qcms_bg')}
requests, errors = set(), []


def local_only(route):
    url = route.request.url
    if url.startswith('blob:https://autohelfer.invalid/'):
        return route.continue_()
    if url == origin and route.request.method == 'GET':
        return route.fulfill(content_type='text/html; charset=utf-8', body='<script src="lib/registration-ocr.js"></script>')
    path = url.removeprefix(origin)
    if not url.startswith(origin) or path not in assets | extras or route.request.method != 'GET':
        errors.append('Unerwarteter Zugriff')
        return route.abort()
    requests.add(path)
    mime = 'text/javascript' if path.endswith(('.js', '.mjs')) else (
        'application/wasm' if path.endswith('.wasm') else 'application/octet-stream')
    return route.fulfill(path=str(root / path), content_type=mime)


with fitz.open() as source, fitz.open() as scan:
    page = source.new_page(width=880, height=540)
    page.draw_rect(page.rect, color=(.85, .9, .9), fill=(.96, .97, .98))
    for x, lines in (
        (24, ['01 Name und Vorname', 'Müller Anna', 'Musterstrasse 42', '8000 Zürich',
              '07 Geburtsdatum 21.05.1986', '08 Heimatstaat CH', '09 Versicherung Mobiliar']),
        (462, ['15 Kontrollschild BL 123456', '18 Stammnummer 123.456.789', '21 Marke und Typ VW Golf',
               '23 VIN WVWZZZ1KZBW123456', '24 Typengenehmigung 1AB234',
               '36 Inverkehrsetzung 15.04.2021', '76 Leistung 110 kW'])):
        for i, line in enumerate(lines):
            page.insert_text((x, 48+i*65), line, fontsize=21, fontname='helv')
    jpeg = page.get_pixmap(matrix=fitz.Matrix(2, 2)).tobytes('jpeg', jpg_quality=91)
    first = scan.new_page(width=880, height=540)
    first.insert_image(first.rect, stream=jpeg)
    scan.new_page().insert_text((30, 60), '09 Versicherung AXA')
    pdf = scan.tobytes()


with sync_playwright() as pw:
    browser = (pw.webkit.launch(executable_path=os.getenv('WEBKIT_PATH')) if os.getenv('REG_WEBKIT') else
               pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                  args=['--no-sandbox', '--disable-background-networking', '--disable-gpu']))
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, service_workers='block',
                              locale='de-CH', timezone_id='Europe/Zurich')
    ctx.route('**/*', local_only)
    ctx.route_web_socket('**/*', lambda ws: (errors.append('Unerwarteter WebSocket'), ws.close()))
    page = ctx.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(origin)
    assert requests == {'lib/registration-ocr.js'}, requests
    # Lokale Bildprüfung vor dem OCR-Worker, ohne Änderungen am Original.
    assert page.evaluate('''async encoded=>{const img=new Image();img.src="data:image/jpeg;base64,"+encoded;
        await img.decode();return ahRegistrationOCR.photoHints(img);}''',base64.b64encode(jpeg).decode('ascii'))==[]
    for kind, body in [('image/jpeg', jpeg), ('application/pdf', pdf)]:
        result = page.evaluate("""async ({encoded, kind}) => {
            const src = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
            const file = new Blob([src], {type:kind});
            const api = window.ahRegistrationOCR;
            if (kind === 'application/pdf') {
                const preview = await api.pdfPreview(file);
                if (preview.type !== 'image/png' || preview.size < 1000 || await api.pdfPreview(file) !== preview)
                    throw Error('PDF-Vorschau nicht vorhanden');
            }
            return await api.recognize(file);
        }""", {'encoded': base64.b64encode(body).decode('ascii'), 'kind': kind})
        assert result['versicherung'] == 'Mobiliar', result
        assert result['halter_nachname'] == 'Müller' and result['halter_vorname'] == 'Anna', result
        assert result['halter_ort'] == 'Zürich' and result['halter_plz'] == '8000', result
        assert result['kennzeichen'] == 'BL123456' and result['stammnummer'] == '123.456.789', result
        assert result['marke'] == 'VW' and result['modell'] == 'Golf', result
        assert result['erstzulassung'] == '2021-04-15' and result['halter_geburtsdatum'] == '1986-05-21', result
        assert result['vin'] == 'WVWZZZ1KZBW123456' and result['typengenehmigung'] == '1AB234', result
        assert result['leistung'] == '110' and result['halter_strasse'] == 'Musterstrasse 42', result
        assert 'treibstoff' not in result
    assert requests >= assets and not errors, (assets - requests, errors)
    browser.close()
print('OK · lokales Foto und mehrseitiges Scan-PDF, Versicherer und Umlaute')
