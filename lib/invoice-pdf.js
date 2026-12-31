// Rechnungsanhang aus dem bestätigten Beleg. Kein Zugriff auf aktuelle Kunden-
// oder Firmendaten, keine Ablage und kein Versand. Aufrufer prüft die Rechte
// und vor der Übergabe nochmals den unveränderten Stand im Rechnungsbuch.
window.ahInvoicePdf = (() => {
  'use strict';
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const clean = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  const join = (...parts) => parts.map(clean).filter(Boolean).join(' ');
  const positiveId = id => Number.isSafeInteger(id) && id > 0;
  function validate(r) {
    check(positiveId(r?._rev) && positiveId(r.id) && positiveId(r.kundeId) &&
      positiveId(r.auftragId) && r.auftragId === r.snapshot?.auftrag?.id &&
      r.snapshot?.kunde && r.snapshot.firma && r.snapshot.garage,
      'Für den PDF-Anhang fehlt ein bestätigter, vollständiger Rechnungsstand.');
    check(r.status === 'ausstehend' && !r.geloescht && (r.bezahlt ?? 0) === 0 &&
      !r.bezahltAm && (r.zahlungen == null || Array.isArray(r.zahlungen) && !r.zahlungen.length) &&
      !r.mahnstufe && !r.mahnung_log?.length && !r.mahnungen?.length,
      'Anhang nur bei unbezahlten Rechnungen ohne Mahnung möglich. Bitte Saldo prüfen.');
    const date = new Date(r.datum + 'T00:00:00Z');
    check(/^\d{4}-\d\d-\d\d$/.test(r.datum) && Number.isFinite(+date) &&
      date.toISOString().slice(0,10) === r.datum, 'Rechnungsdatum prüfen.');
    const {firma, garage, kunde} = r.snapshot;
    const iban = firmaCheckIban(firma.qr_iban);
    check(iban.valid && iban.isQr && r.qrr === buildQRR(rechnungNr(r).replace(/\D/g,'')),
      'QR-IBAN oder Referenz der gespeicherten Rechnung stimmt nicht.');
    check([firma.name, firma.strasse, firma.plz, firma.ort].every(clean) &&
      (clean(kunde.firma) || clean(kunde.nachname)), 'Rechnungsadressen prüfen.');
    const term = Number(firma.zahlungsfrist_tage || garage.zahlungsfrist || 30);
    check(Number.isInteger(term) && term >= 0 && term <= 365, 'Zahlungsfrist prüfen.');
    date.setUTCDate(date.getUTCDate() + term);

    check(Array.isArray(r.positionen) && r.positionen.length, 'Rechnungspositionen fehlen.');
    let cents = 0;
    for (const p of r.positionen) {
      const discount = p.rabatt ?? 0;
      check(clean(p.beschreibung) && Number.isFinite(p.menge) && p.menge > 0 &&
        Number.isFinite(p.preis) && p.preis >= 0 && Number.isFinite(discount) &&
        discount >= 0 && discount <= 100 &&
        posZwischensumme(p.menge, p.preis, discount) === p.zwischensumme,
        'Rechnungsposition oder Rabatt prüfen.');
      cents += Math.round(p.zwischensumme * 100);
    }
    // Dieselben Rappengrenzen wie ah_invoice_commit. Beträge nur prüfen,
    // im Dokument werden ausschliesslich die gespeicherten Werte verwendet.
    check(r.subtotal === cents / 100 && Number.isFinite(r.mwst) && r.mwst >= 0 && r.mwst <= 100 &&
      r.mwstBetrag === Math.round(cents * r.mwst / 500) / 20 &&
      r.total === roundRp(r.subtotal + r.mwstBetrag) && r.total > 0 && r.total < 1e9,
      'MwSt oder Rechnungsbetrag prüfen.');
    return formatDateDE(date.toISOString().slice(0,10));
  }

  // Die gemeinsamen PDF-Schriften verwenden WinAnsi. Unbekannte Zeichen
  // niemals still durch '?' ersetzen, insbesondere bei Namen und Adressen.
  const extended = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ';
  function hexText(value) {
    let run = '';
    for (const c of String(value).normalize('NFC')) {
      let code = c.codePointAt(0);
      if (code < 32 || code > 255 || (code >= 127 && code < 160)) {
        const i = extended.indexOf(c);
        check(i >= 0, 'Zeichen im PDF nicht darstellbar. Bitte die Druckansicht verwenden.');
        code = 128 + i;
      }
      run += code.toString(16).padStart(2,'0');
    }
    return run;
  }

  // Koordinaten in Punkten ab oben links. Texte ausschliesslich hexadezimal
  // schreiben, damit Sonderzeichen nie zu PDF-Steuerbefehlen werden.
  const mm = 72 / 25.4;
  const pt = n => Number(n.toFixed(3));
  function paper() {
    const pages = [];
    const ctx = document.createElement('canvas').getContext('2d');
    function width(s, size, bold) {
      ctx.font = (bold ? 'bold ' : '') + '100px Arial, sans-serif';
      return ctx.measureText(String(s)).width * size / 100;
    }
    function wrap(value, max, size, bold=false) {
      const lines = [];
      for (const paragraph of String(value ?? '').split(/\r?\n/)) {
        let line = '';
        for (const word of clean(paragraph).split(' ')) {
          const next = line ? line + ' ' + word : word;
          if (width(next, size, bold) <= max) { line = next; continue; }
          if (line) lines.push(line);
          line = '';
          for (const c of word) {
            if (width(line + c, size, bold) > max) { lines.push(line); line = ''; }
            line += c;
          }
        }
        if (line) lines.push(line);
      }
      return lines;
    }
    let stream = '';
    function text(x, y, value, size=10, bold=false, right=false, colour='0.1 0.12 0.14') {
      const left = right ? x - width(value,size,bold) : x;
      stream += 'BT /' + (bold?'B':'R') + ' ' + size + ' Tf ' + colour + ' rg ' +
        pt(left) + ' ' + pt(842-y) + ' Td <' + hexText(value) + '> Tj ET\n';
    }
    function box(x,y,w,h,colour) {
      stream += colour + ' rg ' + pt(x) + ' ' + pt(842-y-h) + ' ' + pt(w) + ' ' + pt(h) + ' re f\n';
    }
    function line(x,y,end,bottom=y,cut=false) {
      stream += 'q ' + (cut?'0 G [2 2] 0 d':'0.82 G') + ' 0.5 w ' +
        pt(x) + ' ' + pt(842-y) + ' m ' + pt(end) + ' ' + pt(842-bottom) + ' l S Q\n';
    }
    function finish() {
      pages.push(stream);
      stream = '';
      check(pages.length <= 100, 'Zu viele Seiten für den PDF-Anhang.');
    }
    return {text, box, line, width, wrap, finish, pages};
  }

  function payment(page, r, creditor, debtor) {
    const iban = r.snapshot.firma.qr_iban.replace(/\s/g,'').toUpperCase();
    const ref = qrRefFormat(r.qrr);
    const note = 'Rechnung ' + rechnungNr(r);
    const payload = buildSPCPayload({iban, betrag:chf(r.total), referenz:r.qrr, mitteilung:note,
      creditor, debtor});
    // Keine abgeschnittenen Adressen oder Zeichenersetzung im Zahlteil.
    for (const a of [creditor, debtor].filter(Boolean)) {
      check([['name',70],['strasse',70],['nr',16],['plz',16],['ort',35]].every(([key,len]) =>
        qrText(a[key],len) === a[key]), 'Adresse für die QR-Rechnung prüfen.');
    }
    // Swiss QR Code bis 25-M auf 46 mm. 1000 Datenwörter abzüglich
    // 3 Byte für Modus und Länge. Umlaute nach UTF-8-Bytes zählen.
    check(new TextEncoder().encode(payload).length <= 997,
      'QR-Daten zu lang. Bitte Rechnungsadressen prüfen.');
    const {text,box,line,wrap} = page;
    const top = 842 - 105 * mm;
    const at = (x,y,s,size,bold=false,right=false) =>
      text(x*mm, top + y*mm, s, size, bold, right, '0 0 0');
    const rect = (x,y,w,h,tone) => box(x*mm, top+y*mm, w*mm, h*mm, tone);
    const fmtIban = iban.replace(/(.{4})/g,'$1 ').trim();
    const addr = a => [a.name, join(a.strasse,a.nr), join(a.plz,a.ort)].filter(Boolean);
    line(0,top,595,top,true);
    line(62*mm,top,62*mm,842,true);
    at(205,-2,'Vor der Einzahlung abzutrennen',7,false,true);
    at(5,9,'Empfangsschein',11,true);
    at(67,9,'Zahlteil',11,true);
    function details(receipt) {
      const x = receipt ? 5 : 118;
      const max = (receipt ? 52 : 87) * mm;
      const font = receipt ? 8 : 10;
      let y = receipt ? 16 : 8;
      function group(title, items) {
        at(x,y,title,receipt?6:8,true);
        for (const value of items) {
          for (const row of wrap(value,max,font)) {
            y += receipt ? 3.3 : 4;
            at(x,y,row,font);
          }
        }
        y += receipt ? 5 : 6;
      }
      group('Konto / Zahlbar an',[fmtIban,...addr(creditor)]);
      group('Referenz',[ref]);
      if (!receipt) group('Zusätzliche Informationen',[note]);
      if (debtor) group('Zahlbar durch',addr(debtor));
      else {
        at(x,y,'Zahlbar durch (Name/Adresse)',receipt?6:8,true);
        const w=receipt?52:65, h=receipt?20:25;
        for (const x0 of [x,x+w]) for (const y0 of [y+1,y+1+h]) {
          rect(x0,y0,x0===x?3:-3,0.26,'0 0 0');
          rect(x0,y0,0.26,y0===y+1?3:-3,'0 0 0');
        }
        y += h + 2;
      }
      check(y <= (receipt ? 70 : 101), 'Adresse zu lang für den QR-Zahlteil.');
    }
    details(true);
    details(false);
    for (const x of [5,67]) {
      const size = x===5 ? 6 : 8;
      at(x,74,'Währung',size,true);
      at(x+15,74,'Betrag',size,true);
      at(x,78.5,'CHF',size+2);
      at(x+15,78.5,qrAmount(r.total),size+2);
    }
    at(57,87,'Annahmestelle',6,true,true);

    // Schwarze Module als horizontale Vektorläufe. Der Code bleibt beim
    // Drucken 46 mm breit, mit 5 mm Ruhezone und 7 mm Schweizerkreuz.
    const {matrix,size} = QRBillEngine.encode(payload);
    const step = 46 / size;
    for (let row=0; row<size; row++) {
      let start = -1;
      for (let col=0; col<=size; col++) {
        if (matrix[row][col] === 1) {
          if (start < 0) start = col;
        } else if (start >= 0) {
          rect(67+start*step,17+row*step,(col-start)*step,step+0.005,'0 0 0');
          start = -1;
        }
      }
    }
    rect(86.5,36.5,7,7,'1 1 1');
    rect(87,37,6,6,'0 0 0');
    rect(89.38,38.17,1.24,3.66,'1 1 1');
    rect(88.17,39.38,3.66,1.24,'1 1 1');
  }

  function create(r) {
    const due = validate(r);
    const {firma:f, garage:g, kunde:k, auftrag:a, fahrzeug:v} = r.snapshot;
    const creditor = {name:clean(firmaVollname(f)),strasse:clean(f.strasse),nr:clean(f.nr),
      plz:clean(f.plz),ort:clean(f.ort)};
    const customer = join(k.vorname,k.nachname);
    const debtor = clean(k.plz) && clean(k.ort) ? {name:clean(k.firma)||customer,
      strasse:clean(k.strasse),nr:'',plz:clean(k.plz),ort:clean(k.ort)} : null;
    const page = paper();
    const {text,box,line,width,wrap} = page;
    const right = (y,value,size=10,bold=false) => text(550,y,value,size,bold,true);
    const ref = rechnungNr(r);
    let y;
    function header() {
      box(45,33,28,4,'0.91 0.63 0.13');
      y=58;
      for (const row of wrap(creditor.name,330,14,true)) { text(45,y,row,14,true); y+=17; }
      right(58,ref,12,true);
      right(74,'Seite ' + (page.pages.length + 1),9);
      y=Math.max(91,y+8);
      line(45,y,550);
      y+=22;
    }
    function room(points) {
      if (y+points>788) { page.finish(); header(); return true; }
      return false;
    }
    function paragraph(value,size=10,bold=false) {
      for (const row of wrap(value,500,size,bold)) {
        room(size+4);
        text(45,y,row,size,bold);
        y+=size+4;
      }
    }
    header();
    const address = (fields,max,size) => fields.filter(Boolean).flatMap(s=>wrap(s,max,size));
    const from = address([join(f.strasse,f.nr)+', '+join(f.plz,f.ort),
      [f.telefon||g.telefon,f.email||g.email].filter(Boolean).join(' · '),
      (f.uid||g.uid) && 'MwSt-Nr. '+(f.uid||g.uid)],500,9);
    for (const row of from) { text(45,y,row,9); y+=12; }
    y+=18;
    const start = y;
    const to = address([clean(k.firma),customer,clean(k.strasse),join(k.plz,k.ort)],245,11);
    for (const row of to) { text(45,y,row,11); y+=15; }
    right(start,'Rechnung',20,true);
    right(start+20,'Datum   '+formatDateDE(r.datum));
    right(start+35,'Fällig bis   '+due,10,true);
    if (a.datum) right(start+50,'Auftrag   '+auftragNr(a));
    y=Math.max(start+81,y+18);
    check(y<650,'Adresse für den Rechnungsanhang prüfen.');
    if (v) {
      paragraph([v.kennzeichen,join(v.marke,v.modell,v.typ),v.vin,
        v.erstzulassung && 'EZ '+v.erstzulassung,
        v.km && String(v.km).replace(/\B(?=(\d{3})+(?!\d))/g,'’')+' km'].filter(Boolean).join(' · '),10,true);
      y+=4;
    }
    paragraph(r.auftragBeschreibung || a.beschreibung);
    y+=12;

    function columns() {
      box(45,y-13,505,20,'0.94 0.95 0.96');
      text(51,y,'Pos.',9,true);
      text(81,y,'Beschreibung',9,true);
      text(373,y,'Menge',9,true,true);
      text(454,y,'Preis CHF',9,true,true);
      text(544,y,'Betrag CHF',9,true,true);
      y+=23;
    }
    let first=true;
    r.positionen.forEach((p,index)=>{
      const rows=wrap(p.beschreibung + (p.rabatt?' (Rabatt '+p.rabatt+' %)':''),222,10);
      if (p.notizen) rows.push(...wrap(p.notizen,222,10));
      const next = room(24+Math.min(rows.length,8)*13+8);
      if (first || next) columns();
      first=false;
      const quantity = join(String(p.menge).replace('.',','),p.einheit);
      const price = Number(chf(p.preis)) === p.preis ? chf(p.preis) : String(p.preis);
      for (const [x,value,limit] of [[373,quantity,60],[454,price,76],[544,chf(p.zwischensumme),85]]) {
        check(width(value,9,false)<=limit,'Zahlenformat der Rechnungsposition prüfen.');
        text(x,y,value,9,false,true);
      }
      text(51,y,String(index+1),9);
      for (const row of rows) {
        if (room(14)) columns();
        text(81,y,row);
        y+=13;
      }
      y+=6;
    });
    const rounding = Math.round((r.total - r.subtotal - r.mwstBetrag) * 100);
    room(rounding ? 101 : 86);
    line(312,y-3,550);
    y+=14;
    text(317,y,'Total exkl. MwSt'); right(y,chf(r.subtotal)); y+=15;
    text(317,y,'MwSt '+r.mwst+' %'); right(y,chf(r.mwstBetrag)); y+=24;
    if (rounding) {
      y-=9;
      text(317,y,'Rundung'); right(y,chf(rounding/100)); y+=24;
    }
    text(317,y,'Gesamttotal',12,true); right(y,'CHF '+chf(r.total),13,true); y+=25;
    if (a.maengel?.length) {
      room(35);
      paragraph('Festgestellte Mängel',10,true);
      for (const m of a.maengel) paragraph('• '+clean(m.text));
      y+=8;
    }
    paragraph(g.zahlungsbedingungen,9);
    if (y>510) { page.finish(); header(); paragraph('Zahlteil zur Rechnung '+ref,13,true); }
    payment(page,r,creditor,debtor);
    page.finish();
    return new TextEncoder().encode(ahPdfPages(page.pages));
  }
  return Object.freeze({create});
})();
