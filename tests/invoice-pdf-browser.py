"""Rechnungsanhang aus synthetischem Beleg, ohne CRM-Verbindung oder Versand."""
import base64
import os
import shutil
from pathlib import Path

import fitz
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
INDEX = (ROOT/'index.html').read_text(encoding='utf-8')


def section(begin, end):
    i = INDEX.index(begin)
    return INDEX[i:INDEX.index(end, i)]


# Nur die produktiven, offline nutzbaren Funktionen laden.
helpers = '\n'.join([
    section('function chf(v)', 'function val(id)'),
    section('function fmtNr(prefix', 'function validateFields('),
    section('function posZwischensumme(', 'function rSaldo('),
    section('function formatDateDE(', 'function formatDateLong('),
    section('function ahPdfPages(', 'const ahArchive='),
    section('function firmaVollname(', 'function loadFirma('),
    section('function firmaCheckIban(', 'function firmaSetMsg('),
    section('const QRBillEngine =', 'function drawQRToDataURL(')
])


def check_versions(page):
    # Jeweils das letzte Byte einer Version und das erste der folgenden
    # Version prüfen. Bei installiertem zxing-cpp auch unabhängig dekodieren.
    try:
        import zxingcpp
        from PIL import Image, ImageOps
    except ImportError:
        zxingcpp = None
    limits = [504, 560, 624, 666, 711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370]
    for version, limit in enumerate(limits, 17):
        for n in [limit, limit+1]:
            result = page.evaluate('''n => {
              try {
                const qr = QRBillEngine.encode('A'.repeat(n));
                const bits = qr.matrix.map(row => row.join('')).join('');
                return {size:qr.size, bits};
              } catch (error) {
                if (error instanceof RangeError) return null;
                throw error;
              }
            }''', n)
            if n == 1371:
                assert result is None
                continue
            size = result['size']
            assert size == 17 + 4 * (version + (n>limit))
            if zxingcpp:
                raw = bytes(0 if c=='1' else 255 for c in result['bits'])
                img = Image.frombytes('L', (size,size), raw)
                img = ImageOps.expand(img, border=4, fill=255)
                img = img.resize((img.width*5,img.height*5), Image.Resampling.NEAREST)
                qr = zxingcpp.read_barcode(img)
                assert qr and qr.bytes==b'A'*n, (version,n)
    print('QR-Grenzwerte 17-M bis 30-M geprüft' + (' und mit ZXing gelesen' if zxingcpp else ''))


def verify(doc, result, full_address, long_address):
    # Die dekodierbare Matrix muss an der richtigen Stelle im echten A4 stehen.
    assert not doc.is_repaired
    assert all(p.rect.width == 595 and p.rect.height == 842 for p in doc)
    matrix = result['matrix']
    n = len(matrix)
    page = doc[-1]
    pix = page.get_pixmap(matrix=fitz.Matrix(3, 3), colorspace=fitz.csGRAY)
    mm = 72/25.4

    def dark(x, y):
        return pix.pixel(int(x*mm*3), int((842-(105-y)*mm)*3))[0] < 128

    for row in range(n):
        for col in range(n):
            x = 67+(col+0.5)*46/n
            y = 17+(row+0.5)*46/n
            if abs(x-90) < 3.8 and abs(y-40) < 3.8:
                continue
            assert dark(x, y) == bool(matrix[row][col]), (x, y)
    assert not dark(90, 40) and dark(88, 38) and not dark(90, 43.3)
    assert not dark(65, 40) and not dark(115, 40)
    # Optionale unabhängige Gegenprobe mit zxing-cpp und Pillow.
    try:
        import zxingcpp
        from PIL import Image
    except ImportError:
        return
    img = Image.frombytes('L', (pix.width, pix.height), pix.samples)
    qr = zxingcpp.read_barcode(img)
    assert qr and qr.valid
    fields = qr.bytes.decode('utf-8').split('\n')
    # Viele mehrbytige Zeichen bringen die Rechnung über die alte
    # 504-Byte-Grenze, ohne die Längen der Adressfelder zu überschreiten.
    suffix = 'ì'*35 if long_address else ''
    road = 'ì'*42 if long_address else ''
    city = 'ì'*24 if long_address else ''
    if long_address:
        assert len(qr.bytes)>504 and n>=89
    assert fields[:11] == ['SPC','0200','1','CH4431999123000889012','S','Werkstatt Muster AG'+suffix,
                           'Musterweg'+road,'1','4000','Basel'+city,'CH']
    assert fields[11:18] == [''] * 7
    assert fields[18:20] == [result['amount'],'CHF']
    if full_address:
        assert fields[20:27] == ['S','André Müller'+suffix,'Beispielweg 3'+road,'','4010','Basel'+city,'CH']
    else:
        assert fields[20:27] == [''] * 7
    assert fields[27:] == ['QRR', result['qrr'], 'Rechnung R-260012', 'EPD']
    print('QR aus PDF mit ZXing gelesen und alle 31 Felder geprüft')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),
                                 headless=True, args=['--no-sandbox'])
    page = browser.new_page(timezone_id='Europe/Zurich')
    page.route('**/*', lambda route: route.abort())
    page.add_script_tag(content=helpers)
    page.add_script_tag(path=str(ROOT/'lib/invoice-pdf.js'))
    check_versions(page)
    page.evaluate("""() => {
        const bill = {
          id:12, _rev:1, auftragId:9, kundeId:33, status:'ausstehend', datum:'2026-12-20',
          qrr:buildQRR('260012'), subtotal:100, mwst:8.1, mwstBetrag:8.10,total:108.10,
          positionen:[{typ:'arbeit', beschreibung:'Öl (Filter) <prüfen>', menge:2, preis:62.50,
                       rabatt:20, zwischensumme:100}],
          snapshot:{
            firma:{name:'Werkstatt Muster',rechtsform:'AG',qr_iban:'CH44 3199 9123 0008 8901 2',
                   strasse:'Musterweg',nr:'1',plz:'4000',ort:'Basel',zahlungsfrist_tage:30},
            garage:{zahlungsbedingungen:'Vielen Dank für Ihren Auftrag.'},
            kunde:{vorname:'André',nachname:'Müller',strasse:'Beispielweg 3',plz:'4010',ort:'Basel'},
            auftrag:{id:9,datum:'2026-12-19',beschreibung:'Service',maengel:[{text:'Glühlampe defekt'}]},
            fahrzeug:{marke:'Muster',modell:'M1',kennzeichen:'BL 000',km:81000}
          }
        };
        window.sample = bill;
        window.live = {name:'Falscher Name'};
        window.FIRMA = window.live;
        window.GARAGE = window.live;
        const encode = QRBillEngine.encode;
        QRBillEngine.encode = payload => {
          const qr = encode(payload);
          window.expected = qr.matrix;
          return qr;
        };
    }""")
    for name, script, addressed in [
        ('normal', '', True),
        ('blank', 'r.snapshot.kunde.plz=""; r.snapshot.kunde.ort="";', False),
        ('long', '''
          r.snapshot.firma.name += ' AG'+'ì'.repeat(35);
          r.snapshot.firma.rechtsform = '';
          r.snapshot.kunde.nachname += 'ì'.repeat(35);
          for (const address of [r.snapshot.firma,r.snapshot.kunde]) {
              address.strasse += 'ì'.repeat(42);
              address.ort += 'ì'.repeat(24);
          }
        ''', True),
        ('rounding', '''
          r.positionen[0].preis=63.14; r.positionen[0].zwischensumme=101.02;
          r.subtotal=101.02; r.mwstBetrag=8.20; r.total=109.20;
        ''', True),
        ('multi', """
            r.positionen=Array.from({length:91},(_,i)=>({...r.positionen[0],
              beschreibung:'Position-'+String(i+1).padStart(3,'0')+' '+'X'.repeat(i===4?5000:20)}));
            r.subtotal=9100; r.mwstBetrag=737.10; r.total=9837.10;""", True)
    ]:
        result = page.evaluate("""() => {
            const r = structuredClone(sample);
            """+script+"""
            const original = JSON.stringify(r);
            const bytes = ahInvoicePdf.create(r);
            if (!(bytes instanceof Uint8Array) || JSON.stringify(r)!==original) throw Error('Beleg verändert');
            const base64 = btoa(Array.from(bytes, c=>String.fromCharCode(c)).join(''));
            return {base64, matrix:window.expected, qrr:r.qrr, amount:chf(r.total)};
        }""")
        with fitz.open(stream=base64.b64decode(result['base64']), filetype='pdf') as doc:
            if os.environ.get('TEST_ARTIFACT_DIR'):
                out = Path(os.environ['TEST_ARTIFACT_DIR'])
                out.mkdir(parents=True, exist_ok=True)
                (out/(name + '.pdf')).write_bytes(base64.b64decode(result['base64']))
            words = '\n'.join(p.get_text() for p in doc)
            for key in ('Werkstatt Muster AG', 'André Müller', '19.01.2027', 'R-260012', 'A-260009',
                        'Glühlampe defekt', 'Empfangsschein', 'Zahlteil', 'Rabatt 20 %', 'CHF '+result['amount']):
                assert key in words, (key, words[:1200])
            assert 'Falscher Name' not in words and words.count('Empfangsschein')==1
            if name == 'rounding':
                assert 'Rundung' in words and '-0.02' in words
            if name == 'multi':
                assert len(doc)>3
                assert all(words.count(f'Position-{i:03d}')==1 for i in range(1,92))
            else:
                assert len(doc)==1 and 'Öl (Filter) <prüfen>' in words
            verify(doc, result, addressed, name=='long')
    # V25-M reicht für 997 Byte. Ein weiteres Byte muss die Rechnung
    # sperren, selbst wenn die Anzahl der sichtbaren Zeichen kleiner ist.
    result = page.evaluate('''() => {
        const original = buildSPCPayload;
        const outputs = [];
        for (const bytes of [997,998]) {
            buildSPCPayload = data => {
                const s = original(data);
                return s + 'x'.repeat(bytes - new TextEncoder().encode(s).length);
            };
            try {
                ahInvoicePdf.create(sample);
                outputs.push('ok');
            } catch (e) {
                outputs.push(e.message);
            }
        }
        buildSPCPayload = original;
        return outputs;
    }''')
    assert result[0]=='ok' and 'QR-Daten zu lang' in result[1], result
    for script in [
        "r.bezahlt=40", "r.zahlungen=[{betrag:40}]", "r.status='bezahlt'", "r.status='storniert'",
        "r.status='mahnung'", "r.geloescht=true", "r.qrr=buildQRR('260011')", "delete r.qrr",
        "r.qrr=r.qrr.substring(0,26)+(Number(r.qrr[26])+1)%10", "r.snapshot.firma.qr_iban='CH00'",
        "r.snapshot=null", "r.snapshot.auftrag.id=2", "r._rev=0", "r.total=107", "r.mwstBetrag=8",
        "r.positionen[0].preis=80", "r.snapshot.firma.name='X'.repeat(71)",
        "r.positionen[0].beschreibung='☃'", "r.datum='2026-02-30'"
    ]:
        assert page.evaluate("""() => {
            const r=structuredClone(sample);
            """+script+""";
            try { ahInvoicePdf.create(r); } catch(e) { return !!e.message; }
            return false;
        }"""), script
    browser.close()
    print('Rechnungs-PDF, Mehrseitenbeleg, Matrix, Schweizerkreuz und Sperrfälle bestanden')
