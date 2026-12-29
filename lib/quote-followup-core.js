// Reine Fristen-, Entscheid- und Berichtslogik. Keine Übergabe an einen Nachrichtendienst.
(() => {
  'use strict';
  const zurich = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Zurich'});
  const dayMs = 86400000;
  const validDay = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
  // Nur Zeitpunkte mit Zone auswerten. Die Zeitzone des Browsers ist beliebig.
  function instant(s) {
    if (typeof s !== 'string' || !validDay(s.slice(0,10)) ||
        !/^\d{4}-\d\d-\d\d[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(s)) return NaN;
    return Date.parse(s);
  }
  function day(s) {
    if (validDay(s)) return s;
    const ms = instant(s);
    return Number.isFinite(ms) ? zurich.format(ms) : '';
  }
  const validTime = s => typeof s === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
  // Arithmetik auf bereits in Zürich bestimmten Kalendertagen, auch über die Zeitumstellung.
  const plus = (date,n) => new Date(Date.parse(date)+n*dayMs).toISOString().slice(0,10);
  function workday(date,n,closed) {
    // n = 0 verschiebt nur einen Schliess- oder Wochenendtag.
    for (let i=n===0?0:1;i<=730;i++) {
      const d = plus(date,i);
      if (![0,6].includes(new Date(d).getUTCDay()) && !closed?.(d) && --n<=0) return d;
    }
    return '';
  }
  const assigned = (item,a) => !!item && !!a && [item.job,item.customer,item.vehicle].every(id=>Number.isSafeInteger(id)&&id>0) &&
    item.job===a.id && item.customer===a.kundeId && item.vehicle===a.fahrzeugId &&
    !a.geloescht && !a.schnellinfo && a.typ!=='intern' && a.auftragstyp!=='intern' && a.status!=='storniert';
  const converted = new Set(['offen','geplant','in_arbeit','fertig','freigegeben','erledigt','fakturiert']);
  const money = n => Number.isSafeInteger(n) && n>0;
  const done = (group,reason) => ({group,reason,stage:group==='review'?'review':'done',contactable:false,due:'',time:''});
  const review = reason => done('review',reason);
  function classify(item,a,today,settings={},closed) {
    if (!a || a.geloescht || a.status==='storniert' || a.auftragstyp==='intern' || a.typ==='intern')
      return done('closed','Keine aktive Kundenofferte');
    if (!assigned(item,a)) return review('Zuordnung zu Kunde und Fahrzeug prüfen');
    const sent = day(item.sentAt), decision = item.decision || '';
    if (!validDay(today) || !sent || sent>today || !money(item.amount)) return review('Versand und Offertbetrag prüfen');
    if (item.stale || decision==='changed') return review('Offerte geändert · neue Fassung prüfen');
    if (item.approvalState && !['expired','revoked','open',decision].includes(item.approvalState) && decision!=='partial')
      return review('Digitale Freigabe prüfen');
    if (decision==='partial') return review('Teilfreigabe · gewählte Positionen und Betrag prüfen');
    if (!['','approved','declined'].includes(decision) || !['open','won','lost'].includes(item.state) ||
        (a.status!=='offerte' && !converted.has(a.status))) return review('Stand der Offerte prüfen');
    const positive = item.state==='won' || decision==='approved' || converted.has(a.status);
    const negative = item.state==='lost' || decision==='declined';
    if (positive && negative) return review('Widersprüchliche Kundenentscheide prüfen');
    if (negative) return done('lost','Abgesagt');
    if (positive) {
      const amount = item.acceptedAmount ?? item.amount;
      if (!money(amount) || amount>item.amount) return review('Freigegebenen Betrag prüfen');
      const dates = [item.state==='won'?item.closedAt:null,decision==='approved'?item.decisionAt:null]
        .filter(x=>Number.isFinite(instant(x))).sort((x,y)=>instant(x)-instant(y));
      return {...done('won',a.status==='offerte'?'Zugesagt':'In Auftrag umgewandelt'),
        acceptedAmount:amount,wonAt:dates[0]||null};
    }
    const {first=3,second=7,close=30} = settings || {};
    if (![first,second,close].every(n=>Number.isInteger(n)&&n>=1&&n<=120) || close<=first)
      return review('Fristen prüfen');
    const count=item.contacts, last=day(item.lastAt);
    if (!Number.isSafeInteger(count) || count<0 || (count>0 ? !last || last<sent || last>today ||
        instant(item.lastAt)<instant(item.sentAt) : !!item.lastAt)) return review('Kontaktverlauf prüfen');
    function schedule(due,stage,reason,time='') {
      if (!validDay(due)) return review('Kein offener Werkstatttag ermittelbar');
      const group=due<=today?'now':'later';
      return {due,time,stage,reason,group,contactable:group==='now' && stage!=='final'};
    }
    // Ein vereinbarter Rückruf geht der Standardfrist auch nach dem Abschlussdatum vor.
    if (item.time && !item.due) return review('Datum der Wiedervorlage prüfen');
    if (item.due) {
      if (!validDay(item.due) || item.due<(last||sent) || (item.time && !validTime(item.time)))
        return review('Wiedervorlage prüfen');
      return schedule(workday(item.due,0,closed),'callback',item.time?'Vereinbarter Rückruf':'Wiedervorlage',item.time||'');
    }
    const deadline=plus(sent,close),end=workday(deadline,0,closed);
    if (!end) return review('Kein offener Werkstatttag ermittelbar');
    const next=count===0?workday(sent,first,closed):count===1?workday(plus(last,second),0,closed):end;
    if (today>=deadline || next>=end) return schedule(end,'final','Abschluss oder weitere Wiedervorlage prüfen');
    return count===0?schedule(next,'first','Erste Nachfrage'):schedule(next,'second','Zweite Nachfrage');
  }

  // Versandmonat, keine Umsatzbuchung. Gezählt wird nur die aktuelle Fassung je Offerte.
  function stats(rows,month) {
    const s={count:0,volume:0,won:0,rate:0,open:0,recovered:0,lost:0,reasons:{},review:0,closed:0,excluded:0};
    const seen=new Set(),duplicates=new Set();
    for (const {item} of rows) {
      if (seen.has(item?.job)) duplicates.add(item?.job);
      seen.add(item?.job);
    }
    for (const {item,a,group,wonAt,acceptedAmount} of rows) {
      const sent=day(item?.sentAt);
      if (sent && sent.slice(0,7)!==month) continue;
      if (!sent || !money(item.amount) || duplicates.has(item.job) || !assigned(item,a) ||
          !['won','lost','review','now','later'].includes(group)) {
        if(group==='closed')s.closed++;
        s.excluded++;
        continue;
      }
      s.count++;
      s.volume+=item.amount;
      if (group==='won') {
        s.won++;
        // «Geändert am» kann auch ein späteres Detail betreffen. Nur bezeugte Zusagen zählen.
        if (item.contacts>0 && instant(item.sentAt)<instant(item.lastAt) && instant(item.lastAt)<instant(wonAt) &&
            money(acceptedAmount) && acceptedAmount<=item.amount) s.recovered+=acceptedAmount;
      } else if (group==='lost') {
        s.lost++;
        const key=['price','competitor','sold','later','silent','other'].includes(item.reason)?item.reason:'unknown';
        s.reasons[key]=(s.reasons[key]||0)+1;
      } else if (group==='review') s.review++;
      else s.open+=item.amount;
    }
    s.rate=s.count?100*s.won/s.count:0;
    return s;
  }

  const clean = v => typeof v==='string'?v.replace(/\s+/g,' ').trim():'';
  function message({customer,vehicle,job,profile,garage,slot,stage,alternative=false}) {
    // Keine freien Werkstattnotizen, internen Ansätze, Kennzeichen oder Personalangaben übernehmen.
    const first=clean(customer?.vorname), last=clean(customer?.nachname);
    const du=profile?.tone==='du' && first && !customer?.firma;
    const lang=['fr','it'].includes(profile?.messageLang)?profile.messageLang:'de';
    const title=lang==='de' && ['Herr','Frau'].includes(customer?.anrede) && last ? customer.anrede : '';
    const name=customer?.firma?'':du?first:[title||first,last].filter(Boolean).join(' ');
    const car=[clean(vehicle?.marke),clean(vehicle?.modell)].filter(Boolean).join(' ');
    const tire=!!job?.reifenOfferte;
    const second=stage==='second';
    const free=validDay(slot?.day) && validTime(slot?.start) &&
      (slot.need==null || (Number.isFinite(slot.need) && slot.need>0 && Number.isFinite(slot.minutes) && slot.minutes>=slot.need));
    const when=free?new Intl.DateTimeFormat(lang+'-CH',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(slot.day)):'';
    const time=free?slot.start.replace(':','.'):'';
    let hi,body,invite,bye;
    if (lang==='it') {
      hi=du?'Ciao':'Buongiorno';
      const subject='nostro preventivo'+(tire?' per gli pneumatici':'')+(car?' ('+car+')':'');
      body=second?(du?'Ti interessa ancora il ':'Le interessa ancora il ')+subject+'?':
        (du?'Hai':'Ha')+' ancora domande sul '+subject+'?';
      if(alternative)body=second?(du?'Vuoi':'Desidera')+' procedere con il '+subject+'?':
        (du?'Posso aiutarti':'Posso aiutarLa')+' con il '+subject+'?';
      invite='Avremmo un posto libero in officina '+when+' alle '+time+'. '+(du?'Ti':'Le')+' andrebbe bene?';
      bye='Cordiali saluti';
    } else if (lang==='fr') {
      hi=du?'Salut':'Bonjour';
      const subject='notre devis'+(tire?' pour les pneus':'')+(car?' ('+car+')':'');
      body=second?(du?'Souhaites-tu':'Souhaitez-vous')+' donner suite à '+subject+' ?':
        (du?'As-tu':'Avez-vous')+' encore des questions sur '+subject+' ?';
      if(alternative)body=second?(du?'Notre devis est-il toujours d’actualité pour toi ?':'Notre devis est-il toujours d’actualité pour vous ?'):
        (du?'Souhaites-tu':'Souhaitez-vous')+' des précisions sur '+subject+' ?';
      invite='Nous aurions une disponibilité le '+when+' à '+time.replace('.', ' h ')+'. Cela '+(du?'te':'vous')+' conviendrait-il ?';
      bye='Meilleures salutations';
    } else {
      hi=du?'Hallo':'Guten Tag';
      const subject=(tire?'Reifenofferte':'Offerte')+(car?' für '+(du?'Dein':'Ihr')+' Fahrzeug ('+car+')':'');
      body=second?'Ist unsere '+subject+' noch aktuell?':
        (du?'Hast Du':'Haben Sie')+' noch Fragen zu unserer '+subject+'?';
      if(alternative)body=second?(du?'Möchtest Du':'Möchten Sie')+' unsere '+subject+' noch besprechen?':
        'Dürfen wir '+(du?'Dir':'Ihnen')+' noch etwas zu unserer '+subject+' erklären?';
      invite='Am '+when+' hätten wir um '+time+' Uhr einen Werkstatttermin frei. Würde '+(du?'Dir':'Ihnen')+' das passen?';
      bye='Freundliche Grüsse';
    }
    const signature=clean(typeof garage==='string'?garage:garage?.name);
    return [[hi,name].filter(Boolean).join(' '),body,free?invite:'',[bye,signature].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
  }
  const api=Object.freeze({classify,stats,message,day});
  if(typeof module==='object' && module.exports) module.exports=api;
  else globalThis.ahQuoteCore=api;
})();
