// Reine Funktionen. Nur die vom jeweiligen Formular übergebenen Angaben verarbeiten.
(() => {
  'use strict';
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  const fold = v => clean(v).toLowerCase().replace(/ü/g,'ue').replace(/ä/g,'ae').replace(/ö/g,'oe')
    .normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\u00df/g,'ss');
  const amount = v => {
    const n = clean(v);
    return /^(?:\d+|\d{1,3}(?:[ .'’]\d{3})+)$/.test(n) ? Number(n.replace(/[ .'’]/g,'')) : NaN;
  };
  function year(date) {
    const text = clean(date);
    const match = /^(\d{4})(?:-\d\d-\d\d)?$/.exec(text) || /^\d{1,2}\.\d{1,2}\.(\d{4})$/.exec(text);
    return match ? Number(match[1]) : NaN;
  }
  const comparisons = {
    '<': ['<','vor','unter','weniger als','kleiner als','aelter als'],
    '>': ['>','nach','ueber','mehr als','groesser als','juenger als'],
    '<=': ['<=','bis','bis zu','maximal','hoechstens'],
    '>=': ['>=','ab','seit','mindestens'], '=': ['=','genau','']
  };
  function compare(op, actual, target) {
    if (!Number.isFinite(actual)) return false;
    switch (op) {
      case '>': return actual > target;
      case '<': return actual < target;
      case '>=': return actual >= target;
      case '<=': return actual <= target;
      default: return actual === target;
    }
  }
  // Unbekannte Wörter bleiben Suchbegriffe. Negationen nie still in positive Treffer verwandeln.
  function vehicleFilter(query) {
    let text = fold(query).replace(/[?,!]/g,' ')
      .replace(/\b(diesel|benzin|elektro|hybrid)(?:fahrzeuge?|autos?)\b/g,'$1')
      .replace(/\b(?:treibstoff|antrieb|getriebe|versichert bei|versicherung)\s*:?\s+/g,' ');
    const checks = [], labels = [];
    if (/\b(ohne|nicht|ausser|kein(?:e|en|er|es)?|oder|zwischen)\b/.test(text))
      return {error:'Bitte eine Auswahl eingeben, z. B. «Diesel ab 2019 unter 80’000 km».'};
    const opPattern = Object.values(comparisons).flat().filter(Boolean).sort((a,b)=>b.length-a.length).join('|');
    const number = "(\\d{1,3}(?:[ .'’]\\d{3})+|\\d+)";
    const pattern = new RegExp('(?:^|\\s)(?:(km|kilometerstand|erstzulassung|jahrgang|ez)\\s*)?('+opPattern+')?\\s*'+number+'\\s*(km|kilometer)?(?=\\s|$)','g');
    text = text.replace(pattern, (raw,field,word='',digits,unit) => {
      const km = unit || field==='km' || field==='kilometerstand';
      const value = amount(digits);
      if (!field && !word && !km || !km && (value<1886 || value>2100)) return raw;
      const op = Object.keys(comparisons).find(key=>comparisons[key].includes(word));
      labels.push((km?'Kilometerstand':'Erstzulassung')+' '+op+' '+value);
      checks.push(f=>compare(op,km?amount(f.km):year(f.erstzulassung),value));
      return ' ';
    });
    const words = text.replace(/^(?:zeig(?:e)?(?: mir)?|suche?|finde|welche)\s+/,'')
      .replace(/\b(?:alle|fahrzeuge?|autos?|personenwagen|mit|und|von|die|der|den|dem|einem|einer|bitte|haben|sind)\b/g,' ')
      .replace(/\b([a-z]{2})[ .-]+(\d{1,3})[ .-](\d{3})\b/g,'$1$2$3')
      .replace(/\b([a-z]{2})[ .-]+(?=\d{1,6}\b)/g,'$1')
      .trim().split(/\s+/).filter(Boolean);
    const rest = [];
    for (const token of words) {
      if (/^(automatik|automat|automatikgetriebe|handschalter|handschaltung|schaltgetriebe|manuell)$/.test(token)) {
        const auto = token.startsWith('auto');
        labels.push(auto?'Automat':'Handschaltung');
        checks.push(f=>(auto?/^(automatik|getriebeautomatik|automat|automatikgetriebe|auto|automatic|dsg|cvt)$/:/^(handschalter|handschaltung|schaltgetriebe|manuell|manual)$/).test(fold(f.getriebe)));
      } else if (/^(diesel|benzin|benziner|elektro|elektroauto|elektrisch|hybrid|plug-in-hybrid|gas|wasserstoff)$/.test(token)) {
        const fuel = token.replace(/^benziner$/,'benzin').replace(/^(elektrisch|elektroauto)$/,'elektro');
        checks.push(f=>fold(f.treibstoff)===fuel || fuel==='hybrid' && fold(f.treibstoff)==='plug-in-hybrid');
        labels.push(fuel);
      } else {
        rest.push(token.replace(/^(blau|gelb|weiss|rot|schwarz|grau|gruen|silbern)(?:e|en|er|es)$/,'$1').replace(/^silbern$/,'silber'));
      }
    }
    if (!checks.length && !rest.length) return {error:'Welche Fahrzeuge suchst Du? Zum Beispiel «Diesel ab 2019».'};
    return {
      label:[...labels,...rest].join(' · '),
      matches(f,k) {
        if (!checks.every(test=>test(f))) return false;
        const fields=[f.kennzeichen,clean(f.kennzeichen).replace(/[ .-]/g,''),f.vin,f.stammnummer,f.marke,f.modell,
          f.typ,f.motor,f.farbe,f.versicherung,f.getriebe,f.treibstoff,f.erstzulassung,k?.firma,k?.vorname,k?.nachname,k?.ort].map(fold);
        return rest.every(word=>fields.some(v=>v.includes(word)) || word==='vw' && fold(f.marke)==='volkswagen');
      }
    };
  }

  function greeting(customer) {
    const name = clean(customer?.firma) ? '' : [customer?.vorname,customer?.nachname].map(clean).filter(Boolean).join(' ');
    return name?'Guten Tag '+name:'Guten Tag';
  }
  const carName = car => [car?.marke, car?.modell].map(clean).filter(Boolean).join(' ');
  const descriptions = rows => (rows || []).map(row=>clean(row?.beschreibung)).filter(Boolean);
  function jobText({style, customer, vehicle, description, work, parts, garage}) {
    const tasks = descriptions(work), material = descriptions(parts);
    if (!tasks.length && clean(description)) tasks.push(clean(description));
    if (!tasks.length && !material.length) return '';
    const car = carName(vehicle);
    if (style==='whatsapp') return [greeting(customer),
      'Hier die Angaben zu Ihrem Auftrag'+(car?' ('+car+')':'')+'.',
      ...[tasks.join(', '),material.length?'Material laut Auftrag: '+material.join(', '):''].filter(Boolean),
      'Bei Fragen melden Sie sich gerne bei uns.', 'Freundliche Grüsse',clean(garage)].filter(Boolean).join('\n');
    return [car, tasks.length?'Arbeiten\n• '+tasks.join('\n• '):'', material.length?'Material\n• '+material.join('\n• '):''].filter(Boolean).join('\n\n');
  }
  function invoiceText({invoice, number, style, customer, garage}) {
    const snapshot = invoice.snapshot;
    const car = carName(snapshot?.fahrzeug);
    const subject = 'Rechnung '+number+(car?' für '+car:'');
    const rows = descriptions(invoice.positionen);
    const sign = ['Freundliche Grüsse',clean(snapshot?.garage?.name || garage)].filter(Boolean).join('\n');
    const details = rows.length ? 'Rechnungspositionen\n• '+rows.join('\n• ') : clean(invoice.auftragBeschreibung);
    const parts = {
      kurz: ['Hier erhalten Sie die '+subject+'. Vielen Dank.'],
      freundlich: ['Herzlichen Dank für Ihr Vertrauen. Anbei erhalten Sie die '+subject+'.','Bei Fragen sind wir gerne für Sie da.'],
      detailliert: ['Anbei erhalten Sie die '+subject+'.',details,'Für Rückfragen stehen wir Ihnen gerne zur Verfügung.'],
      professionell: ['Anbei erhalten Sie die '+subject+'.','Vielen Dank für Ihren Auftrag. Für Fragen zur Rechnung sind wir gerne für Sie da.']
    };
    return [greeting(snapshot?.kunde || customer),...(parts[style] || parts.professionell),sign].filter(Boolean).join('\n\n');
  }

  function checklist({vehicle,codes,symptoms}) {
    if (!clean(symptoms) && !clean(codes)) return '';
    const terms = fold([symptoms,codes].join(' '));
    const hints = [
      [/\bp030[0-9]\b|ruckel|zuendaussetz|unrund/, 'Laufruhe und Aussetzerzähler prüfen. Zündung, Einspritzung und Kompression nach Herstellervorgabe vergleichen.'],
      [/\bp04[23]0\b|katalysator|lambdasonde/, 'Abgasanlage auf Undichtigkeiten prüfen. Lambdasignale und Betriebsbedingungen vor und nach dem Katalysator vergleichen.'],
      [/\bp017[1-5]\b|gemisch|falschluft/, 'Gemischkorrektur und Ansaugsystem prüfen. Messwerte mit den Sollwerten des Herstellers vergleichen.'],
      [/batterie|startet nicht|springt nicht an|anlasser|\bp056[0-3]\b/, 'Batteriezustand, Anschlüsse, Startfreigabe und Bordspannung nach Herstellervorgabe prüfen.'],
      [/brems|\babs\b|lenkung|oeldruck|ueberhitz|rote warn/, 'Sicherheitsrelevanter Hinweis. Fahrzeug sichern und vor einer Probefahrt die Betriebssicherheit fachlich klären.'],
      [/brems|\babs\b/, 'Bremsanlage auf Lecks und Verschleiss kontrollieren. ABS-Fehlerspeicher und Raddrehzahlen prüfen.'],
      [/kuehl|ueberhitz|temperatur/, 'Kühlsystem nur im abgekühlten Zustand prüfen. Füllstand, Dichtheit und Temperaturwerte kontrollieren.']
    ].filter(([pattern])=>pattern.test(terms)).map(([,hint])=>hint);
    return ['Prüfliste · Befund offen', clean(vehicle) && 'Fahrzeug: '+clean(vehicle),
      clean(codes) && 'Fehlercodes: '+clean(codes),clean(symptoms) && 'Beobachtung: '+clean(symptoms),
      '• Beanstandung, Betriebszustand und Warnanzeigen dokumentieren.',
      '• Fehlerspeicher und Umgebungsdaten vor dem Löschen sichern.',
      ...hints.map(h=>'• '+h),
      '• Codes fahrzeugspezifisch nachschlagen und Prüfschritte des Herstellers beachten.',
      '• Messwerte und bestätigte Ursache separat festhalten.'].filter(Boolean).join('\n');
  }

  const api = Object.freeze({vehicleFilter,jobText,invoiceText,checklist});
  if (typeof module==='object' && module.exports) module.exports=api;
  else globalThis.ahLocalAssist=api;
})();
