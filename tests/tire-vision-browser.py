"""Lokaler Bildtest mit der echten Reifenerkennung, ohne Kamera oder externe Dienste."""
import os
import shutil
from pathlib import Path

from playwright.sync_api import sync_playwright


root = Path(__file__).resolve().parents[1]
origin = 'https://reifen.test/'

# Synthetisches 1-Bit-PNG. So hängt die Erkennung nicht von den CI-Schriften ab.
# Vorlage auf einem 768 × 288 Canvas mit 64 px Noto Sans Bold, zentriert bei
# y = 78, 166 und 254. Helligkeit auf 40 und 238 reduziert.
sidewall = (
    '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'
    'V/EeOOmRAAAAAElFTkSuQmCC'
)

assets = {
    'lib/tire-read.js': 'text/javascript',
    'lib/tire-scan.js': 'text/javascript',
    'lib/tire-worker.js': 'text/javascript',
    'lib/tyre/ort.wasm.min.js': 'text/javascript',
    'lib/tyre/ort-wasm-simd-threaded.mjs': 'text/javascript',
    'lib/tyre/ort-wasm-simd-threaded.wasm': 'application/wasm',
    'lib/tyre/en_PP-OCRv3_det_infer.onnx': 'application/octet-stream',
    'lib/tyre/en_PP-OCRv4_rec.onnx': 'application/octet-stream',
}
loaded, errors = set(), []


def local_only(route):
    url = route.request.url
    if url == origin and route.request.method == 'GET':
        return route.fulfill(content_type='text/html', body=(
            '<script src="lib/tire-read.js"></script><script src="lib/tire-scan.js"></script>'))
    path = url.removeprefix(origin)
    if not url.startswith(origin) or path not in assets or route.request.method != 'GET':
        errors.append('Unerwarteter Zugriff auf ' + url)
        return route.abort()
    loaded.add(path)
    return route.fulfill(path=str(root / path), content_type=assets[path])


def block_socket(ws):
    errors.append('Unerwarteter WebSocket')
    ws.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                 args=['--no-sandbox', '--disable-background-networking', '--disable-gpu'])
    ctx = browser.new_context(service_workers='block', locale='de-CH', timezone_id='Europe/Zurich')
    ctx.route('**/*', local_only)
    ctx.route_web_socket('**/*', block_socket)
    page = ctx.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(origin)
    result = page.evaluate("""async image => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + image;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        const lines = await ahTireVision.read(canvas, 'side');
        return {lines, ...ahTireRead.parse(lines)};
    }""", sidewall)
    browser.close()

assert not errors, errors
assert loaded == set(assets), set(assets) - loaded
assert result['brand'] == 'Michelin', result
assert result['size'] == '225/45 R18', result
assert result['index'] == '95Y XL', result
assert result['dot'] == '1824', result
assert not result['model'] and not result['conflicts'], result
print('Lokale Bilderkennung OK · Michelin 225/45 R18 95Y XL · DOT 1824')
