/* Lokale Vorschläge. Dieses Modul liest oder speichert keine CRM-Daten und ruft keinen Dienst auf. */
(function (root) {
  'use strict';

  const norm = value => typeof value === 'string' ? value.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/\u00df/g, 'ss').replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim() : '';
  const words = value => norm(value).replace(/[^a-z0-9]+/g, ' ').trim();
  const clean = value => norm(value).replace(/^(?:(?:hey|hallo|hoi) )?autohelfer[, :!-]*/i, '')
    .replace(/^bitte /, '').replace(/[.!?]+$/, '').trim();
  const uncertain = /\b(?:nicht|kein(?:e|en|er|es|em)?|nie|niemals|storniert|abgesagt|entfallt|statt|oder|vielleicht|eventuell|ungefahr|circa)\b/;
  const weekdays = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];
  const quantities = {ein: 1, eine: 1, einen: 1, eins: 1, zwei: 2, drei: 3, vier: 4, funf: 5,
    fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwolf: 12,
    zwoelf: 12, dreissig: 30, sechzig: 60, neunzig: 90, eineinhalb: 1.5, anderthalb: 1.5, halb: 0.5};
  const quantity = value => Object.hasOwn(quantities, value) ? quantities[value] :
    /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
  const validDay = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
  const plus = (day, count) => new Date(Date.parse(day + 'T12:00:00Z') + count * 86400000).toISOString().slice(0, 10);

  function appointment(text, query, today) {
    if (!validDay(today)) return null;
    const work = [...text.matchAll(/\b(radwechsel|rader wechseln|raeder wechseln|reifenwechsel|reifen wechseln)\b/g)];
    const times = [...text.matchAll(/\bum (\d{1,2})(?:[:.](\d{2}))?(?:\s*uhr)?(?=$|[\s,;.!?])/g)];
    if (work.length !== 1 || times.length !== 1 || !/\b(?:beim|bei dem|bei der|fur|fuer|mit dem|mit der)\b/.test(text) ||
      /\b(?:und|service|mfk|bremsen|olwechsel|oelwechsel|klima|wintercheck|sommercheck|check|kontrolle|diagnose|ersetzen|erneuern|reparieren|nachfullen|prufen)\b/.test(text)) return null;
    const time = times[0], hour = Number(time[1]), minute = Number(time[2] || 0);
    const afterTime = text.slice(time.index + time[0].length);
    if (hour > 23 || minute > 59 || /^\s+\d/.test(afterTime) || /\bum\b|\b\d{1,2}(?::\d{2}|\s*uhr)\b/.test(afterTime)) return null;
    const dates = [...text.matchAll(/\b(\d{4})-(\d\d)-(\d\d)\b|\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g)];
    const named = [...text.matchAll(/\b(?:nachsten?|kommenden?|am) (sonntag|montag|dienstag|mittwoch|donnerstag|freitag|samstag)\b/g)];
    const relative = [...text.matchAll(/\b(heute|morgen|ubermorgen|uebermorgen)\b/g)];
    if (dates.length + named.length + relative.length !== 1 ||
      (text.match(/\b(?:sonntag|montag|dienstag|mittwoch|donnerstag|freitag|samstag)\b/g) || []).length > 1) return null;
    let date;
    if (dates.length) {
      const d = dates[0];
      date = d[1] ? d[1] + '-' + d[2] + '-' + d[3] : d[6] + '-' + d[5].padStart(2, '0') + '-' + d[4].padStart(2, '0');
    } else if (named.length) {
      const weekday = new Date(today + 'T12:00:00Z').getUTCDay();
      // «Nächsten Dienstag» bedeutet am Dienstag selbst den Dienstag der Folgewoche.
      date = plus(today, (weekdays.indexOf(named[0][1]) - weekday + 7) % 7 || 7);
    } else date = plus(today, relative[0][1] === 'heute' ? 0 : relative[0][1] === 'morgen' ? 1 : 2);
    if (!validDay(date) || date < today) return null;
    const withBalance = /\bmit auswuchten\b/.test(text), withoutBalance = /\bohne auswuchten\b/.test(text);
    if (withBalance && withoutBalance || /\bmit und ohne auswuchten\b/.test(text)) return null;
    return {kind: 'appointment', date, time: String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0'),
      work: /reifen/.test(work[0][0]) ? 'Reifenwechsel' : 'Radwechsel', balance: withBalance,
      balanceSpecified: withBalance || withoutBalance, query};
  }

  function lines(text, query) {
    const clauses = text.replace(/(\d),(?=\d)/g, '$1.').split(/[,;]|\s+und\s+/).map(x => x.trim()).filter(Boolean);
    const job = /^(?:bremsen (vorne|hinten) (?:ersetzen|erneuern)|(?:ersetze|erneuere) (?:die )?bremsen (vorne|hinten))$/.exec(clauses[0] || '');
    if (!job || clauses.length < 2) return null;
    const axle = job[1] || job[2], materials = [], seen = new Set();
    let hours = null;
    for (const clause of clauses.slice(1)) {
      const duration = /^(\S+) (stunden?|h|std\.?|minuten?|min\.?)(?: (?:arbeit|arbeitszeit))?$/.exec(clause);
      const discs = /^(\S+) (?:stuck |stueck )?bremsscheiben?(?: (vorne|hinten))?$/.exec(clause);
      const pads = /^(\S+) (?:satz|satze|saetze) (?:brems)?belage(?: (vorne|hinten))?$/.exec(clause);
      if (duration) {
        const n = quantity(duration[1]), h = /^min/.test(duration[2]) ? n / 60 : n;
        if (hours !== null || !Number.isFinite(h) || h <= 0 || h > 24) return null;
        hours = h;
      } else if (discs || pads) {
        const match = discs || pads, qty = quantity(match[1]), type = discs ? 'discs' : 'pads';
        if (!Number.isSafeInteger(qty) || qty <= 0 || qty > 100 || seen.has(type) || match[2] && match[2] !== axle) return null;
        seen.add(type);
        materials.push({kind: 'material', description: (discs ? 'Bremsscheiben ' : 'Bremsbeläge ') + axle,
          qty, unit: discs ? 'Stück' : 'Satz', price: null});
      } else return null;
    }
    if (hours === null) return null;
    return {kind: 'lines', rows: [{kind: 'arbeit', description: 'Bremsen ' + axle + ' ersetzen', qty: hours, unit: 'h', price: null}, ...materials], query};
  }

  function parse(value, options = {}) {
    const query = typeof value === 'string' ? value.trim() : '', text = clean(query);
    const unknown = {kind: 'unknown', query};
    if (!text || query.length > 3500) return unknown;
    // Hier beschreibt «nicht mehr» die Zielgruppe, keine unklare Negation.
    if (/^(?:zeig|zeige|offne) (?:mir )?(?:die )?kunden,? die seit (?:einem jahr|zwolf monaten|zwoelf monaten|12 monaten) nicht mehr (?:hier|bei uns) waren$/.test(text)) {
      return {kind: 'inactive_year', query};
    }
    if (uncertain.test(text) || /\bohne\b/.test(text.replace(/\bohne auswuchten\b/g, ''))) return unknown;
    const move = /^verschiebe (?:den|die|das) (.+?) auf morgen nachmittag$/.exec(text);
    if (move && validDay(options?.today)) return {kind: 'move_job', date: plus(options.today, 1), time: null, part: 'Nachmittag', query};
    const worker = /^welche arbeiten hat ([a-z][a-z '-]{0,100}) heute noch offen$/.exec(text);
    if (worker && validDay(options?.today)) return {kind: 'worker_day', person: worker[1].trim(), day: options.today, query};
    if (/^was fehlt (?:uns )?fur morgen$/.test(text) && validDay(options?.today)) return {kind: 'tomorrow', day: plus(options.today, 1), query};
    if (/^erstelle (?:mir )?eine offerte fur (?:diesen|den aktuellen|den) reifenbefund$/.test(text)) return {kind: 'tire_offer', query};
    if (/^(?:(?:zeig|zeige|offne) (?:mir )?(?:(?:alle|die|alle die) )?)?(?:noch )?(?:offene[nr]?|unbezahlte[nr]?|ausstehende[nr]?) rechnungen?$/.test(text)) {
      return {kind: 'invoices', filter: 'open', query};
    }
    if (/^(?:fur (?:dieses|das aktuelle|das) fahrzeug ist )?(?:der )?nachste service (?:gratis|kostenlos)$/.test(text)) {
      return {kind: 'promise', text: 'Nächster Service gratis', scope: 'naechsterService', qty: 1, query};
    }
    return lines(text, query) || appointment(text, query, options?.today) || unknown;
  }

  const active = row => row && row.geloescht !== true && row.geloescht !== 'true' && row.aktiv !== false &&
    !['inaktiv', 'geloscht', 'geloescht', 'deleted'].includes(norm(row.status));
  const id = value => Number.isSafeInteger(value) && value > 0;
  const phrase = (haystack, needle) => !!needle && (' ' + haystack + ' ').includes(' ' + needle + ' ');
  const brand = value => words(value).replace(/^volkswagen$/, 'vw').replace(/^mercedes benz$/, 'mercedes');
  function color(value) {
    const match = /^(blau|weiss|schwarz|rot|silber|grau|grun|gruen|orange|gelb|braun|beige|violett|anthrazit|graphit|gold)(?:n|e|en|er|es|em|nen|ner|nes|nem)?$/.exec(value);
    return match ? match[1].replace('gruen', 'grun') : '';
  }

  function vehicles(value, cars, customers) {
    const text = clean(value), q = words(text);
    if (!text || text.length > 3500 || !Array.isArray(cars) || !Array.isArray(customers) || uncertain.test(text)) return [];
    const owners = new Map(), ids = new Map();
    for (const k of customers) if (k && id(k.id)) owners.set(k.id, [...(owners.get(k.id) || []), k]);
    for (const f of cars) if (f && id(f.id)) ids.set(f.id, (ids.get(f.id) || 0) + 1);
    const pool = cars.filter(f => {
      if (!active(f) || !id(f.id) || ids.get(f.id) !== 1 || !id(f.kundeId)) return false;
      const list = owners.get(f.kundeId), k = list?.[0];
      if (list?.length !== 1 || !active(k)) return false;
      const garage = f.garageId ?? f.garage_id, ownerGarage = k.garageId ?? k.garage_id;
      if (garage != null && ownerGarage != null && garage !== ownerGarage) return false;
      if (f.besitzHistory != null) {
        if (!Array.isArray(f.besitzHistory)) return false;
        const current = f.besitzHistory.filter(h => h && !h.bis);
        if (f.besitzHistory.length && (current.length !== 1 || current[0].kundeId !== f.kundeId)) return false;
      }
      return true;
    });
    const plates = [...text.matchAll(/\b(ag|ai|ar|be|bl|bs|fr|ge|gl|gr|ju|lu|ne|nw|ow|sg|sh|so|sz|tg|ti|ur|vd|vs|zg|zh|fl)[ .-]*(\d(?:[ .'’\-]*\d){0,5})(?![ .'’\-]*\d)/g)];
    const plateHint = /\b(?:ag|ai|ar|be|bl|bs|fr|ge|gl|gr|ju|lu|ne|nw|ow|sg|sh|so|sz|tg|ti|ur|vd|vs|zg|zh|fl)[ .-]*\d/.test(text);
    if (plates.length > 1 || plateHint && !plates.length) return [];
    const plate = plates.length ? (plates[0][1] + plates[0][2]).replace(/[^a-z0-9]/g, '') : '';
    const askedColors = [...new Set(q.split(' ').map(color).filter(Boolean))];
    if (askedColors.length > 1) return [];
    const askedColor = askedColors[0] || '';
    const brands = [...new Set([...pool.map(f => brand(f.marke)), 'vw', 'volkswagen', 'audi', 'bmw', 'mercedes', 'skoda', 'toyota', 'ford', 'opel', 'seat', 'renault', 'volvo', 'peugeot', 'hyundai', 'suzuki', 'kia', 'porsche', 'tesla', 'mini', 'dacia', 'cupra', 'honda', 'nissan', 'mazda', 'citroen', 'smart', 'mitsubishi', 'subaru'])]
      .filter(b => b && phrase(q, b)).map(brand);
    const askedBrands = [...new Set(brands)];
    if (askedBrands.length > 1) return [];
    // Der Modellname darf unvollständig sein: «Golf» muss alle Golf-Varianten zur Wahl lassen.
    const modelHeads = [...new Set(pool.map(f => words(f.modell).split(' ')[0]).filter(m => m && !/^\d+$/.test(m)))];
    const askedModels = modelHeads.filter(m => phrase(q, m));
    if (askedModels.length > 1 || !plate && !askedBrands.length && !askedModels.length) return [];
    return pool.flatMap(f => {
      if (plate && String(f.kennzeichen || '').toLowerCase().replace(/[^a-z0-9]/g, '') !== plate) return [];
      if (askedBrands.length && brand(f.marke) !== askedBrands[0]) return [];
      if (askedModels.length && words(f.modell).split(' ')[0] !== askedModels[0]) return [];
      const knownColors = words(f.farbe).split(' ').map(color).filter(Boolean), colorUnknown = !!askedColor && !knownColors.length;
      if (askedColor && !colorUnknown && !knownColors.includes(askedColor)) return [];
      return [{...f, colorUnknown}];
    });
  }

  function key(text, context = {}) {
    const scalar = value => typeof value === 'string' || typeof value === 'number' && Number.isFinite(value) ? value : null;
    const ctx = context || {};
    return JSON.stringify(['ah-voice-draft-v1', scalar(ctx.garage ?? ctx.garageId), scalar(ctx.actor ?? ctx.actorId),
      scalar(ctx.role ?? ctx.rolle), scalar(ctx.mode ?? ctx.betriebsart),
      scalar(ctx.job ?? ctx.jobId ?? ctx.auftragId), scalar(ctx.kunde ?? ctx.kundeId ?? ctx.kid),
      scalar(ctx.fz ?? ctx.fahrzeugId ?? ctx.fid), norm(text).replace(/(\d),(?=\d)/g, '$1.').replace(/[.!?]+$/, '').trim()]);
  }

  const api = Object.freeze({parse, norm, vehicles, key});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ahVoiceCore = api;
})(typeof globalThis === 'object' ? globalThis : this);
