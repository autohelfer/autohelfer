// Schweizer Fahrzeugausweise. Die Erkennung liefert ausschliesslich Vorschläge
// aus der sichtbaren Seite. Zuordnung und Speicherung erfolgen separat.
(function (root) {
  'use strict';
  const brands = ['Mercedes-Benz','Mercedes','Volkswagen','VW','BMW','Audi','Opel','Ford','Toyota',
    'Renault','Peugeot','Fiat','Hyundai','Kia','Volvo','Mazda','Nissan','Suzuki','Subaru','Mitsubishi',
    'Porsche','Škoda','Skoda','Seat','Mini','Jeep','Land Rover','Dacia','Cupra','Alfa Romeo','Abarth',
    'Citroën','Citroen','Honda','Smart','Jaguar','Daihatsu','Tesla','Lexus','Chevrolet','DS','MG','BYD',
    'Polestar','Iveco','Isuzu','Saab','Chrysler','Lancia','Dodge','Ducati','Yamaha','Kawasaki'];
  const brandRx = new RegExp('^(' + brands.join('|') + ')\\s+(.{1,60})$', 'iu');
  const companyRx = /\s+(?:AG|GmbH|SA|Sàrl|Sarl|Sagl|Genossenschaft|KLG|SNC|Société Anonyme)\.?$/i;
  const plateRx = /\b(AG|AI|AR|BE|BL|BS|FR|GE|GL|GR|JU|LU|NE|NW|OW|SG|SH|SO|SZ|TG|TI|UR|VD|VS|ZG|ZH)[\s·•.-]*([1-9]\d{0,2}\s\d{3}|[1-9]\d{0,5})(?![\p{L}\d.,])/u;
  const dateRx = /\b(\d{1,2})[./-](\d{1,2})[./-]((?:18|19|20)\d\d)\b/;
  const clean = text => text.trim().replace(/^[|:;.)\]-]+\s*/, '').replace(/\s*[|;]+$/, '');
  const unique = values => {
    const found = [...new Set(values.filter(Boolean))];
    return found.length === 1 ? found[0] : '';
  };
  function iso(value) {
    const m = value.match(dateRx);
    if (!m) return '';
    const date = m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    const d = new Date(date + 'T00:00:00Z');
    return Number.isFinite(+d) && d.toISOString().startsWith(date) && +d <= Date.now() ? date : '';
  }

  // Nur im Feld 09 oder am eindeutigen Label. Ein Ortsname (z.B. Zürich)
  // oder ein im übrigen Ausweis erwähnter Versicherer ist kein Nachweis.
  function insurance(lines) {
    const label = /^(?:haftpflichtversicherung|versicherung|assurance|assicurazione)\b/iu;
    const labels = /^(?:(?:haftpflichtversicherung|versicherung|assurance|assicurazione)\b[\s|/.,:-]*)+/iu;
    const legal = /^(?:[\p{L}][\p{L}’'. -]*)(?:\s(?:SA|AG|Sagl|Versicherungen|Assurances|Assicurazioni))$/iu;
    const known = /^(?:(?:die|la|le|schweizerische|schweiz\.)\s+)?(?:AXA(?:[ -]Winterthur)?|Zurich(?: Connect)?|Zürich|Helvetia|Allianz(?: Suisse)?|Mobiliar|Mobilière|Mobiliare|Basler|Generali|Vaudoise|Baloise|Bâloise|Smile(?:\.direct)?|TCS|Simpego|Elvia|Pax|CSS|Basilese|Emmental|PostFinance|Dextra|Vaudoise Direct|National Suisse|UNIQUE|Helvetia Baloise|Lloyd's|Baloise Direct)(?:\s+(?:Versicherungen|Suisse|Schweiz|AG|SA|Société|Assurances|Assicurazioni))*$/iu;
    const candidates = [];
    lines.forEach((line, i) => {
      const start = line.match(/^(?:Feld\s+)?[0O]9(?:\b|(?=Versicherung|Assurance|Assicurazione))\s*[.)|:-]?\s*/i);
      if (!start && !label.test(line)) return;
      let value = clean(start ? line.slice(start[0].length) : line.slice(line.search(label)));
      for (let j = i; j <= i + 3; j++) {
        const tagged = labels.test(value);
        value = clean(value.replace(labels, ''));
        if (value) {
          // Ein ausgeschriebenes Feld 09 darf auch wenig bekannte Anbieter nennen.
          const explicit = start && tagged && j === i && /^[\p{L}][\p{L} .'’&-]{1,59}$/u.test(value)
            && !/^(?:unbekannt|keine?|unklar|nicht lesbar|vermerke|heimatstaat|adresse|wohnort)$/i.test(value);
          if (value.length <= 60 && (known.test(value) || explicit || ((start || tagged) && legal.test(value)))) {
            candidates.push(value);
          }
          break;
        }
        value = lines[j + 1] || '';
      }
    });
    return unique(candidates);
  }

  function holder(lines, result) {
    const addressRx = /^(?:CH[- ]?)?([1-9]\d{3})\s+([\p{Lu}][\p{L}.'’()-]{1,}(?:\s+[\p{L}.'’()-]{1,}){0,4})$/u;
    const streetRx = /^(?:(?:[\p{L}’'.-]+\s+){0,3}[\p{L}’'.-]+(?:strasse|str\.|weg|gasse|platz|allee|rain|matt|ring|berg|halde)|(?:Via|Rue|Route|Chemin|Avenue|Im|Am|An der|Auf der)\s+[\p{L}’'. -]+?)\s*\d{1,4}[a-zA-Z]?(?:[-/]\d{1,4})?$/iu;
    const rows = lines.map(l => clean(l.replace(/^0[1-6](?:\s*[-–]\s*06)?\b\s*/,'')).replace(/^(?:Wohnort|Domicile|Ort|Adresse|PLZ(?: Ort)?|Strasse(?: und Hausnummer)?)\b[\s,:]*/iu, ''));
    const idx = rows.findIndex(l => addressRx.test(l) && !/\b(?:KW|KG|CCM|WEISS)\b/i.test(l));
    if (idx < 0) return;
    const address = rows[idx].match(addressRx);
    result.halter_plz = address[1];
    result.halter_ort = address[2];
    const before = rows.slice(Math.max(0, idx - 7), idx);
    const number = before.findLastIndex(l => streetRx.test(l));
    if (number < 0) return;
    result.halter_strasse = before[number];
    const names = before.slice(Math.max(0, number - 4), number).map(l => l.replace(
      /^(?:(?:Name(?:n)?|Nachname|Vorname(?:n)?|Nom|Prénoms?|Cognome|Nome|Firma|Halter)\b[\s,/:]*)+/iu, ''
    )).filter(Boolean);
    const last = names.at(-1) || '';
    if (companyRx.test(last)) {
      result.halter_firma = last;
      return;
    }
    const person = /^\p{Lu}[\p{L}.'’-]{1,}(?:\s+\p{Lu}[\p{L}.'’-]{1,}){0,3}$/u;
    const valid = l => person.test(l) && !brandRx.test(l) && !/Fahrzeug|Versicherung|Personenwagen|Wohnort|Strasse|Automobil|Kombi|Heimatstaat|Domicile|Halter|Bericht|Typengenehmigung/i.test(l);
    if (!valid(last)) return;
    const parts = last.split(' ');
    const first = names.at(-2) || '';
    if (valid(first) && /^0?2\s+(?:Vorname|Prénom|Nome)/i.test(lines[idx - before.length + number - 1] || '')) {
      result.halter_nachname = first;
      result.halter_vorname = last;
    } else if (parts.length > 1) {
      result.halter_nachname = parts.shift();
      result.halter_vorname = parts.join(' ');
    } else if (valid(first) && !companyRx.test(first)) {
      result.halter_nachname = first;
      result.halter_vorname = last;
    }
  }

  function parse(text) {
    const result = {kennzeichen:'', stammnummer:'', typengenehmigung:'', vin:'', marke:'', modell:'', typ:'',
      erstzulassung:'', leistung:'', versicherung:'', halter_vorname:'', halter_nachname:'', halter_strasse:'',
      halter_plz:'', halter_ort:'', halter_geburtsdatum:'', halter_firma:''};
    const lines = String(text || '').normalize('NFC').replace(/\u00df/g, 'ss').split(/[\n\r|]/)
      .map(line => clean(line.replace(/\s+/g,' '))).filter(Boolean);
    // Bei getrennten Formularbeschriftungen höchstens die angrenzende Zeile lesen.
    function field(rx, extract) {
      return unique(lines.map((line, i) => {
        const tag = line.match(rx);
        if (!tag) return '';
        const value = clean(line.slice(tag.index + tag[0].length));
        return extract(value || lines[i + 1] || '');
      }));
    }
    const plate = s => {
      const m = s.match(plateRx);
      return m ? m[1] + m[2].replace(/ /g,'') : '';
    };
    result.kennzeichen = field(/Kontrollschild|plaques? de contr[oô]le|targa|^15\s+/i, plate)
      || unique(lines.map((l,i) => plate(l) || (/^[A-Z]{2}$/.test(l) ? plate(l + ' ' + (lines[i+1] || '')) : '')));
    result.stammnummer = unique(lines.map(l => {
      const s = l.replace(/^18[\s.:]+(?=\d{9}$)/,'').replace(/^(?:18\s*)?(?:Stamm(?:nummer|-?(?:Nr\.?))|N° matricule|Numero di matricola)[\s:.-]*/i, '');
      const m = s.match(/\b(\d{3})[. ]\s*(\d{3})[. ]\s*(\d{3})\b/) || s.match(/^(\d{3})(\d{3})(\d{3})$/);
      return m ? m.slice(1).join('.') : '';
    }));
    result.typengenehmigung = field(/Typengenehmigung|r[ée]ception par type|approvazione del tipo|^24\b(?:\s*\(K\))?(?=\s+(?:[0-9]|IVI|X))/i,
      s => s.match(/^(?:[0-9][A-Z0-9]{3}\s?[A-Z0-9]{2,4}|IVI[XYZ]?|X)$/i)?.[0].replace(/ /g,'').toUpperCase())
      || unique(lines.map(l => l.match(/^\d[A-Z]{2}\d\s?\d{2}$/)?.[0].replace(/ /g,'')));
    // Keine Buchstaben ersetzen, keine gleitenden Fenster über Datum oder Zeilen.
    result.vin = unique(lines.map(l => {
      const id = l.replace(/^(?:23\b[\s.:]*(?:\(E\)\s*)?)?(?:Fahrgestell(?:nummer|[- ]?Nr\.?)|Chassis(?:nummer|-?Nr\.?)|VIN|FIN|N° de châssis|Numero del telaio)?[\s:.-]*/i, '').replace(/\s/g,'').toUpperCase();
      return /^[A-HJ-NPR-Z0-9]{13}\d{4}$/.test(id) && /[A-Z]/.test(id) ? id : '';
    }));
    result.erstzulassung = field(/Inverkehrsetzung|Erstzulassung|mise\s+en\s+circulation|messa in circolazione|^36\b(?:\s*\(B\))?(?=\s+\d{1,2}[./-])/i, iso);
    result.leistung = field(/Leistung(?:\s*\(?kW\)?)?|puissance|potenza|^76\s+(?=\d)/i,
      s => s.match(/^([1-9]\d{0,3})(?:[.,]0+)?(?:\s*kW)?$/i)?.[1])
      || unique(lines.map(l => l.match(/(?:^|\s)([1-9]\d{0,3})(?:[.,]0+)?\s*kW\b(?!\/)/i)?.[1]));
    const model = l => l.replace(/^(?:21\s*(?:\(D\)\s*)?)?(?:Marke und Typ|Marque et type|Marca e tipo)[\s:.-]*/i, '').replace(/^21\s+(?:\(D\)\s*)?/i, '');
    const match = unique(lines.map(l => !companyRx.test(l) && brandRx.test(model(l)) ? model(l) : '')).match(brandRx);
    if (match) {
      result.marke = brands.find(n => n.toUpperCase() === match[1].toUpperCase());
      result.modell = match[2];
    }
    result.typ = field(/^Typ\s*[:.-]\s*/i, s => s && s.length <= 40 ? s : '');
    result.versicherung = insurance(lines);
    holder(lines, result);
    if (!result.halter_firma) {
      const date = field(/Geburtsdatum|geboren am|date de naissance|data di nascita|^0?7(?=\s+\d{1,2}[./-])/i, iso);
      if (+date.slice(0,4) >= 1900 && +date.slice(0,4) <= new Date().getFullYear() - 16) result.halter_geburtsdatum = date;
    }
    return result;
  }

  // Lokale Bibliotheken erst beim ersten Foto/PDF. Nur die Seite rendern, die
  // auch in der Vorschau zu sehen ist, keine unsichtbare Textebene übernehmen.
  const base = typeof document === 'undefined' ? null :
    new URL('registration/', document.currentScript?.src || new URL('lib/registration-ocr.js', document.baseURI));
  const asset = path => new URL(path, base).href;
  const previews = new WeakMap();
  function pdfPreview(file) {
    if (!previews.has(file)) previews.set(file, renderPdf(file).catch(error => {
      previews.delete(file);
      throw error;
    }));
    return previews.get(file);
  }
  async function renderPdf(file) {
    const pdf = await import(asset('pdf.min.mjs'));
    pdf.GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.mjs');
    const loading = pdf.getDocument({data:await file.arrayBuffer(), wasmUrl:base.href,
      useWorkerFetch:false, enableXfa:false, isEvalSupported:false, disableWorkerRendering:true,
      maxImageSize:25000000, canvasMaxAreaInBytes:48000000, verbosity:0});
    const canvas = document.createElement('canvas');
    try {
      const doc = await loading.promise;
      const page = await doc.getPage(1);
      const size = page.getViewport({scale:1});
      const viewport = page.getViewport({scale:2400/Math.max(size.width,size.height)});
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({canvasContext:canvas.getContext('2d'), viewport}).promise;
      return await new Promise((ok,fail) => canvas.toBlob(blob => blob ? ok(blob) : fail(Error('PDF')), 'image/png'));
    } finally {
      canvas.width = canvas.height = 0;
      await loading.destroy();
    }
  }

  // Eine kleine Vorschau genügt. Nur Hinweise geben, niemals eine Aufnahme sperren.
  function photoHints(img) {
    const w=img.naturalWidth,h=img.naturalHeight;
    if(Math.max(w,h)<800||Math.min(w,h)<400)return ['Zu wenig Bildpunkte. Bitte näher und scharf fotografieren.'];
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,1080/Math.max(w,h));
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
    try{
      const ctx=canvas.getContext('2d');
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      return inspect(ctx.getImageData(0,0,canvas.width,canvas.height));
    }finally{canvas.width=canvas.height=0;}
  }

  function inspect({data,width:w,height:h}) {
    const gray=new Uint8Array(w*h),notes=[];
    // Mittlere Helligkeit je Kachel und Anteil ausgebrannter Bildpunkte.
    const n=16,tiles=Array.from({length:n*n},()=>({sum:0,white:0,count:0}));
    let edges=0,bright=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=y*w+x,j=i*4;
      const g=gray[i]=(data[j]+2*data[j+1]+data[j+2])>>2;
      const t=tiles[Math.floor(y*n/h)*n+Math.floor(x*n/w)];
      t.sum+=g;t.count++;
      if(g>=250)t.white++;
      if(g>110)bright++;
      // Scharfe Zeichen haben lokal steile Hell-Dunkel-Übergänge.
      if(x&&y&&(Math.abs(g-gray[i-1])>42||Math.abs(g-gray[i-w])>42))edges++;
    }
    if(bright<w*h*.12)notes.push('Bild zu dunkel. Bitte bei gleichmässigem Licht aufnehmen.');
    else if(edges<w*h*.004)notes.push('Die Schrift wirkt unscharf. Bitte ruhig halten und auf die Schrift tippen.');
    // Eine weisse Papierseite allein ist kein Hinweis auf eine Spiegelung.
    const mid=tiles.map(t=>t.sum/t.count).sort((a,b)=>a-b)[tiles.length/2];
    const hot=t=>t.white>t.count*.65;
    if(mid<229&&tiles.some((t,i)=>i%n>0&&i%n<n-2&&i>=n&&i<n*(n-2)&&
      hot(t)&&hot(tiles[i+1])&&hot(tiles[i+n])&&hot(tiles[i+n+1])))
      notes.push('Mögliche Spiegelung. Blitz ausschalten oder den Winkel ändern.');
    return notes;
  }

  // Abweichende Lesarten und unsichere Wörter pro Feld kennzeichnen.
  // Text und Wortkoordinaten bleiben ausschliesslich im lokalen OCR-Aufruf.
  const compact=v=>String(v).normalize('NFC').toLowerCase().replace(/[^\p{L}\d]/gu,'');
  function uncertainFields(values,plain,words) {
    const weak=words.filter(w=>Number.isFinite(w.confidence)&&w.confidence<70)
      .map(w=>compact(w.text)).filter(w=>w.length>=2);
    return Object.keys(values).filter(k=>{
      if(!values[k])return false;
      const v=compact(values[k]);
      if(plain[k]&&v!==compact(plain[k]))return true;
      const printed=/^\d{4}-\d\d-\d\d$/.test(values[k])?values[k].split('-').reverse().join(''):v;
      return weak.some(w=>w===printed||w.length>=3&&printed.includes(w)||w.length>=printed.length&&w.includes(printed));
    });
  }

  async function prepare(file) {
    const url = URL.createObjectURL(file);
    const image = new Image();
    try {
      image.src = url;
      await image.decode();
      const scale = Math.min(3, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      const w = canvas.width = Math.round(scale * image.naturalWidth);
      const h = canvas.height = Math.round(scale * image.naturalHeight);
      if (w < 100 || h < 100) throw Error('Bild zu klein');
      const ctx = canvas.getContext('2d', {willReadFrequently:true});
      ctx.fillStyle = '#fff';
      ctx.fillRect(0,0,w,h);
      ctx.drawImage(image,0,0,w,h);
      // Schwankende Belichtung am Empfang. Ausreisser an beiden Enden
      // begrenzen, den Kontrast des eigentlichen Formulars verbessern.
      const pixels = ctx.getImageData(0,0,w,h), p = pixels.data;
      const hist = new Uint32Array(256);
      for (let i=0; i<p.length; i+=4) {
        p[i] = .299*p[i] + .587*p[i+1] + .114*p[i+2];
        hist[p[i]]++;
      }
      let lo=0, hi=255, low=w*h*.01, high=low;
      while (lo<254 && (low-=hist[lo])>0) lo++;
      while (hi>lo && (high-=hist[hi])>0) hi--;
      const range = Math.max(24,hi-lo);
      for (let i=0; i<p.length; i+=4) p[i]=p[i+1]=p[i+2]=(p[i]-lo)*255/range;
      ctx.putImageData(pixels,0,0);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
      image.removeAttribute('src');
    }
  }

  // Getrennte Blöcke der beiden Ausweishälften wieder spaltenweise lesen.
  // So bleibt etwa der Name über der Strasse und Feld 09 neben dem Versicherer.
  function ordered(words, width) {
    const columns = [[],[]];
    const center = b => (b.y0+b.y1)/2;
    const heights = words.map(w => w.bbox.y1-w.bbox.y0).sort((a,b) => a-b);
    const tolerance = heights[Math.floor(heights.length/2)]*.58;
    for (const word of words.sort((a,b) => center(a.bbox)-center(b.bbox))) {
      const b=word.bbox, y=center(b);
      const col=columns[b.x0 < width*.5 ? 0 : 1];
      if (!col.length || y-col.at(-1).y>tolerance) col.push({y,words:[]});
      col.at(-1).words.push(word);
    }
    return columns.flat().map(row => row.words.sort((a,b) => a.bbox.x0-b.bbox.x0)
      .map(word => word.text).join(' ')).join('\n');
  }

  async function recognize(file, progress = () => {}, signal) {
    const isPdf = file.type === 'application/pdf';
    let timer, worker, canvas, stopped=false, cancel;
    const interrupt = new Promise((_,reject) => { cancel=() => reject(Error('Scan abgebrochen')); });
    const check = () => { if (stopped || signal?.aborted) throw Error('Scan abgebrochen'); };
    async function run() {
      check();
      progress(isPdf ? 'Erste PDF-Seite wird gelesen …' : 'Foto wird vorbereitet …');
      const image = isPdf ? await pdfPreview(file) : file;
      check();
      canvas = await prepare(image);
      check();
      progress('Lokale Erkennung wird geladen …');
      const {default:ocr} = await import(asset('tesseract.esm.min.js'));
      check();
      worker = await ocr.createWorker('deu', 1, {
        workerBlobURL:false, cacheMethod:'none', langPath:base.href, workerPath:asset('worker.min.js'),
        corePath:asset('tesseract-core-lstm.wasm.js'), errorHandler:cancel,
        logger:m => {
          if (!stopped && m.status==='recognizing text') progress('Ausweis lesen · '+Math.round(m.progress*100)+' %');
        }
      });
      if (stopped) { await worker.terminate(); return; }
      // Vereinzelte Felder statt eines Fliesstexts. Das Original bleibt unverändert.
      await worker.setParameters({tessedit_pageseg_mode:'11',user_defined_dpi:'300'});
      const {data} = await worker.recognize(canvas, {rotateAuto:true}, {text:true,blocks:true});
      check();
      const words = (data.blocks || []).flatMap(block => block.paragraphs.flatMap(p => p.lines.flatMap(l => l.words)));
      const positioned = parse(words.length ? ordered(words,canvas.width) : data.text), plain = parse(data.text);
      const hasHolder = positioned.halter_firma || positioned.halter_nachname;
      for (const key of Object.keys(positioned)) {
        if (hasHolder && /^halter_(?:firma|vorname|nachname|geburtsdatum)$/.test(key)) continue;
        if (!positioned[key]) positioned[key] = plain[key];
      }
      return {...positioned,uncertain:uncertainFields(positioned,plain,words)};
    }
    try {
      timer = setTimeout(cancel, 90000);
      signal?.addEventListener('abort', cancel, {once:true});
      return await Promise.race([run(),interrupt]);
    } finally {
      stopped=true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (canvas) canvas.width = canvas.height = 0;
      await worker?.terminate();
    }
  }

  const api = {parse,recognize,pdfPreview,photoHints,inspect,uncertainFields};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ahRegistrationOCR = api;
})(globalThis);
