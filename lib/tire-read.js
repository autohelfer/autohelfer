// Lokale Auswertung von OCR-Durchläufen derselben Reifenflanke.
// Nur Textvorschläge. Kein Zugriff auf Bilder, Stammdaten oder Netzwerk.
(() => {
  'use strict';
  const brands = [
    'Bridgestone', 'Continental', 'Dunlop', 'Falken', 'Firestone', 'Goodyear', 'Hankook',
    'Kumho', 'Michelin', 'Nokian', 'Pirelli', 'Semperit', 'Toyo', 'Uniroyal', 'Vredestein',
    'Yokohama', 'Apollo', 'Barum', 'BFGoodrich', 'Cooper', 'Debica', 'Fulda', 'General Tire',
    'Giti', 'GT Radial', 'Kleber', 'Laufenn', 'Linglong', 'Matador', 'Maxxis', 'Nankang',
    'Nexen', 'Sava', 'Tigar', 'Triangle', 'Tristar', 'Viking', 'Westlake'
  ];
  // Ein Modell muss selbst lesbar sein. Es ergänzt niemals automatisch die Marke.
  const models = {
    Michelin: ['Pilot Sport', 'Pilot Sport 3', 'Pilot Sport 4', 'Pilot Sport 4 S', 'Pilot Sport 4 SUV',
      'Pilot Sport 5', 'Pilot Sport S 5', 'Pilot Super Sport', 'Pilot Alpin 5', 'Pilot Alpin 5 SUV',
      'CrossClimate', 'CrossClimate 2', 'CrossClimate 2 SUV', 'CrossClimate 3', 'CrossClimate 3 Sport',
      'Alpin 5', 'Alpin 6', 'Alpin 7', 'Primacy', 'Primacy 3', 'Primacy 4', 'Primacy 5', 'Energy Saver'],
    Continental: ['ContiSportContact 5', 'ContiSportContact 5 P', 'ContiPremiumContact 5',
      'SportContact 6', 'SportContact 7', 'PremiumContact 6', 'PremiumContact 7',
      'AllSeasonContact', 'AllSeasonContact 2', 'WinterContact TS 850 P', 'WinterContact TS 860',
      'WinterContact TS 860 S', 'WinterContact TS 870', 'WinterContact TS 870 P',
      'EcoContact 6', 'EcoContact 6 Q', 'VanContact 4Season'],
    Pirelli: ['P Zero', 'P Zero PZ4', 'P Zero Winter', 'P Zero Winter 2', 'Cinturato P7',
      'Cinturato P7 C2', 'Cinturato All Season SF2', 'Cinturato All Season SF3', 'Powergy',
      'Scorpion Verde', 'Scorpion Winter', 'Scorpion Winter 2', 'Winter Sottozero 3'],
    Goodyear: ['Eagle F1 Asymmetric 5', 'Eagle F1 Asymmetric 6', 'Eagle F1 SuperSport',
      'UltraGrip 9', 'UltraGrip Performance 3', 'EfficientGrip Performance 2',
      'Vector 4Seasons Gen-3', 'Vector 4Seasons Gen-3 SUV'],
    Bridgestone: ['Turanza T005', 'Turanza 6', 'Turanza All Season 6', 'Blizzak LM005',
      'Blizzak 6', 'Potenza Sport', 'Potenza S001', 'Dueler H/P Sport'],
    Dunlop: ['Winter Sport 5', 'SP Sport Maxx', 'Sport Maxx RT', 'Sport Maxx RT 2'],
    Hankook: ['Ventus S1 evo3', 'Ventus Prime 3', 'Ventus Prime 4', 'Winter i*cept evo3',
      'Kinergy 4S 2', 'Kinergy Eco 2'],
    BFGoodrich: ['All-Terrain T/A KO2', 'All-Terrain T/A KO3'],
    Vredestein: ['Quatrac', 'Quatrac Pro', 'Wintrac', 'Wintrac Pro'],
    Uniroyal: ['RainSport 5', 'WinterExpert'],
    Falken: ['Azenis FK520', 'Eurowinter HS02', 'Ziex ZE310 Ecorun']
  };
  const key = label => label.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const makes = new Map(brands.map(label => [key(label), label]));
  const types = new Map(Object.entries(models).flatMap(([brand, labels]) =>
    labels.map(model => [key(model), {brand, model}])));
  const year = new Intl.DateTimeFormat('en', {timeZone:'Europe/Zurich', year:'numeric'});
  const validDOT = value => typeof value === 'string' &&
    /^(?:0[1-9]|[1-4]\d|5[0-3])\d\d$/.test(value) &&
    2000 + Number(value.slice(2)) <= Number(year.format(new Date()));

  function lines(input) {
    const entries = Array.isArray(input) ? input : [input];
    return entries.slice(0, 64).filter(s => typeof s === 'string').flatMap(s =>
      s.slice(0, 4096).normalize('NFKC').toUpperCase().split(/[\r\n]+/)
        .map(line => line.replace(/[⁄∕]/g, '/').replace(/\s+/g, ' ').trim()).filter(Boolean)
    ).slice(0, 160);
  }

  function dates(line, found, target) {
    // Ein einzelner Zahlenblock ist nur im gezielten DOT-Ausschnitt zulässig.
    const single = target && line.match(/^[([]? *(\d{4}) *[)\]]?$/);
    if (single && validDOT(single[1])) found.add(single[1]);
    // Zusammenhängende DOT-Prägung: nur mit gemischtem Werks-/Reifencode.
    // Ein als O gelesenes D akzeptieren wir nur im gezielten Ausschnitt.
    const compact = line.match(/^([DO][O0]T) ?([A-Z0-9]{4,9})(\d{4})$/);
    if (compact && (target || compact[1][0] === 'D') && /[A-Z]/.test(compact[2]) &&
        /\d/.test(compact[2]) && validDOT(compact[3])) found.add(compact[3]);
    for (const prefix of line.matchAll(/\bD[O0]T(?=\b|\d{4}\b)/g)) {
      const tail = line.slice(prefix.index + 3, prefix.index + 42);
      const code = tail.match(/^[ \-.:]*(?:([A-Z0-9]{2,9}(?:[ -][A-Z0-9]{1,6}){0,2})[ -]+)?[([]?(\d{4})\b/);
      if (!code || !validDOT(code[2])) continue;
      const tin = (code[1] || '').replace(/[ -]/g, '');
      if (tin.length > 9 || /\b(?:\d{4}|DOT|JAHR|YEAR|ANNO|DATE|MAX|LOAD)\b/.test(code[1] || '')) continue;
      if (/^\s+\d{4}\b/.test(tail.slice(code[0].length))) continue;
      found.add(code[2]);
    }
  }

  // Namen nur mit ganzen Wörtern abgleichen. Getrennte und zusammenhängende
  // Beschriftungen sind gleichwertig, z. B. SPORT CONTACT und SPORTCONTACT.
  function names(line, found) {
    const words = line.match(/[A-Z0-9]+/g) || [];
    for (let i = 0; i < words.length; i++) {
      let part = '', last = i, label;
      for (let j = i; j < words.length && j < i + 7; j++) {
        part += words[j];
        if (part.length > 28) break;
        const make = makes.get(part), model = types.get(part);
        if (make || model) { label = {make, model}; last = j; }
      }
      if (!label) continue;
      if (label.make) found.brand.add(label.make);
      if (label.model) found.model.add(label.model);
      i = last;
    }
  }

  // Die Dimension ist dieselbe Schreibweise wie im bestehenden Reifensatz.
  // Der Index muss direkt dahinter stehen, damit andere Zahlen der Flanke
  // (Produktionscode, Last in kg, Druck) nicht als Index verwendet werden.
  const indexPattern = /^\s*\(?\s*([1-9]\d{1,2})(?:\s*\/\s*([1-9]\d{1,2}))?\s*\(?\s*([LMNPQRSTUHVWY])\s*\)?\s*(XL|EXTRA[ -]?LOAD)?(?![A-Z0-9])/;
  const dimension = /(?:^|[^A-Z0-9])(?:LT|P)?\s*([1-4]\d{2})(?:\s*\/\s*|\s+)([1-9]\d)\s*Z?\s*R\s*([12]\d)(C?)(?![A-Z]|\d(?!\d{1,2}[LMNPQRSTUHVWY]))/g;
  function sizes(line, found) {
    for (const m of line.matchAll(dimension)) {
      const [, width, ratio, rim, van] = m;
      // Nur gängige Querschnitte vorschlagen. Überlappende Ausschnitte
      // erzeugen sonst Lesefehler wie "225/ 15R17" neben "225/45R17".
      if (Number(ratio) < 20 || Number(ratio) % 5 !== 0) continue;
      found.size.add(width + '/' + ratio + ' R' + rim + van);
      const load = line.slice(m.index + m[0].length).match(indexPattern);
      if (!load || Number(load[1]) < 50 || Number(load[1]) > 139 ||
          (load[2] && (Number(load[2]) < 50 || Number(load[2]) > Number(load[1])))) continue;
      found.index.add(load[1]+(load[2] ? '/'+load[2] : '')+load[3]+(load[4] ? ' XL' : ''));
    }
  }

  function parse(input) {
    const found = {brand:new Set(), model:new Set(), size:new Set(), index:new Set(), dot:new Set()};
    for (const line of lines(input)) {
      dates(line, found.dot, false);
      names(line, found);
      sizes(line, found);
    }
    // Derselbe Bildausschnitt kann als einzelne Wörter und als ganze Zeile
    // vorliegen. Eine gelesene Modellreihe widerspricht ihrer Variante nicht.
    for (const part of found.model) {
      for (const full of found.model) {
        if (part !== full && part.brand === full.brand &&
            (' ' + full.model + ' ').includes(' ' + part.model + ' ')) found.model.delete(part);
      }
    }
    const conflicts = [];
    const one = field => {
      if (found[field].size > 1) conflicts.push(field);
      return found[field].size === 1 ? found[field].values().next().value : '';
    };
    const brand = one('brand'), type = one('model'), size = one('size');
    let model = type.model || '', index = one('index');
    const dot = one('dot');
    if (model && (found.brand.size > 1 || (brand && brand !== type.brand))) {
      conflicts.push('model');
      model = '';
    }
    if (!size) index = '';
    return {brand, model, size, index, dot, conflicts};
  }

  function parseDOT(input) {
    const found = new Set();
    for (const line of lines(input)) dates(line, found, true);
    return found.size === 1 ? found.values().next().value : '';
  }

  const api = Object.freeze({parse, parseDOT, validDOT});
  globalThis.ahTireRead = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
