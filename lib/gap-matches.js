// Vorschläge für freie Werkstattzeit. Nur lesen, ohne Kontakt, Reservation oder Preisänderung.
(() => {
  'use strict';
  const valid=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&ahQuoteCore.day(d)===d;
  const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
  const list=v=>Array.isArray(v)?v:[];
  const id=n=>Number.isSafeInteger(n)&&n>0;
  const active=x=>x&&!x.geloescht&&x.status!=='inaktiv';
  const own=x=>x&&[x.garageId,x.garage_id,typeof x.garage==='string'?x.garage:null]
    .every(g=>g==null||g===AH_SYNC.garage);
  const enabled=()=>ahSettings.manager()&&ahSales.allowed()&&CURRENT_PROFILE.aktiv===true&&!_mechMode&&
    AH_SYNC.phase==='ready'&&!AH_SYNC.error&&!AH_SYNC.conflict&&!AH_SYNC.storageError&&!AH_SYNC.outbox.length;
  const digits=n=>String(n||'').replace(/[^\d]/g,'').replace(/^00/,'').replace(/^0/,'41');
  const vin=v=>String(v?.vin||'').replace(/\s/g,'').toUpperCase();
  const plate=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
  function group(rows,field){
    const by=new Map();
    for(const row of rows){
      if(!row)continue;
      const key=Number(row[field]);
      if(!by.has(key))by.set(key,[]);
      by.get(key).push(row);
    }
    return key=>by.get(key)||[];
  }

  // Erlös und Vorkalkulation separat. Die Kalkulationsgrundlage bleibt in der geschützten Ansicht.
  function margin(a,amount){
    const preview=ahApproval.preview(a,ahVatDefault());
    if(!preview||Math.round(preview.total*100)!==amount)return null;
    const net=Math.round(preview.net*100),v=ahCost.checkInputs(a);
    if(!v||!id(net)||![v.labour,v.material,v.external].every(n=>Number.isSafeInteger(n)&&n>=0))return null;
    return Math.round(1000*(net-v.labour-v.material-v.external)/net)/10;
  }
  function hasWork(a,kind){
    const lines=[a.beschreibung,...list(a.positionen).filter(p=>p?.typ==='arbeit').map(p=>p.beschreibung)].join(' ');
    if(kind==='mfk')return !!a.mfkDatum||/\bmfk\b|motorfahrzeugkontrolle/i.test(lines);
    return a.service===true||/\b(?:service|wartung|inspektion|jahresservice|fahrzeugservice|motorölwechsel|ölwechsel|oelwechsel)\b/i.test(lines);
  }
  function tyreOk(c,profile,a=null){
    if(!c.safe||!c.documented||!c.axleReady||!c.dimensionsReady||c.uncertain||!own(c.r)||
       !id(c.r.id)||c.appointment||c.vehicleDay||c.order&&c.order!==a||!(c.stock||c.linked))return false;
    const {review,status}=rvContactState(profile,c);
    return !review&&!['declined','ordered'].includes(status?.state);
  }
  function collect(today=isoDate(0),{profiles,contacts,quotes}={}){
    if(!enabled()||!valid(today)||!profiles||typeof profiles!=='object'||Array.isArray(profiles)||
       contacts?.day!==today||!own(contacts)||quotes?.garage!==AH_SYNC.garage||!quotes.settings||
       ![contacts.proposals,contacts.dues,contacts.consents,quotes.items].every(Array.isArray))return [];
    // Die globale Sperre gilt auch für dieselbe Nummer in einem zweiten Profil.
    const stops=new Set(),blocked=new Set(),numbers=new Map();
    const pauseFrom=shift(today,-6),limit=shift(today,30);
    const recent=value=>{
      const d=ahQuoteCore.day(value);
      return !d||d>=pauseFrom;
    };
    for(const [key,record] of Object.entries(profiles)){
      const p=record?.data;
      if(!p)continue;
      if(p.wa?.state==='stop')stops.add(digits(p.wa.dest));
      if(!key.startsWith('a:'))continue;
      if(!own(p)||!own(record)||p.recallAfter&&(!valid(p.recallAfter)||p.recallAfter>today)||
         list(p.log).some(x=>recent(x?.at))||Object.values(p.tireContacts||{}).some(x=>recent(x?.at)))
        blocked.add(Number(key.slice(2)));
    }
    for(const c of contacts.consents)if(c.channel==='wa'&&c.state==='stop')stops.add(digits(c.dest));
    for(const p of contacts.proposals){
      if(p.status==='claimed'||p.status==='confirmed'&&recent(p.confirmedAt)||
         p.current!==false&&p.status==='deferred'&&(!valid(p.deferUntil)||p.deferUntil>today))blocked.add(Number(p.customer));
    }
    for(const q of quotes.items)if(q.pending||q.lastAt&&recent(q.lastAt))blocked.add(q.customer);
    const customers=new Map();
    for(const k of db.kunden.filter(active)){
      customers.set(k.id,k);
      for(const n of new Set([digits(k.mobile),digits(k.telefon)].filter(Boolean)))numbers.set(n,(numbers.get(n)||0)+1);
    }
    const localData=JSON.parse(ahStorage.getItem(FZ_DETAIL_STORAGE)||'{}');
    const details=fzServiceStand(localData&&typeof localData==='object'&&!Array.isArray(localData)?localData:{});
    const link=f=>{
      const d=details[f.id],previous=list(f.besitzHistory).some(x=>x?.bis||x?.kundeId!==f.kundeId);
      return own(d)&&(!previous||d.kundeId===f.kundeId)&&(!vin(d)||vin(d)===vin(f))&&
        (d.kundeId==null||d.kundeId===f.kundeId)&&(d.fahrzeugId==null||d.fahrzeugId===f.id)?d:{};
    };
    for(const f of db.fahrzeuge.filter(active))if(list(link(f).kontaktLog).some(l=>recent(l?.datum)))blocked.add(f.kundeId);
    const jobs=db.auftraege.filter(a=>a&&!a.geloescht&&a.status!=='storniert');
    const appointments=jobs.filter(a=>['offen','geplant','in_arbeit','fertig'].includes(a.status)&&!a.abgeholtAm);
    const booked=group(appointments.map(a=>({a,v:a.fahrzeugId||a.internFahrzeugId})),'v');
    const guests=appointments.filter(a=>!a.fahrzeugId&&!a.internFahrzeugId);
    for(const g of guests)if(g.kundeId)blocked.add(Number(g.kundeId));
    const byJob=group(jobs,'id'),byCar=group(jobs,'fahrzeugId'),proposals=group(contacts.proposals,'vehicle');
    const dues=group(contacts.dues,'vehicle'),consents=group(contacts.consents,'customer'),tracked=group(quotes.items,'vehicle');
    const tyres=group(rvCurrent().filter(c=>c.f&&c.safe).map(c=>({...c,vehicle:c.f.id})),'vehicle');
    const holidays=new Map(),closed=d=>{
      const year=Number(d.slice(0,4));
      if(!holidays.has(year))holidays.set(year,getSchweizFeiertage(year));
      return !!holidays.get(year)[d];
    };
    const found=[];
    for(const f of db.fahrzeuge){
      if(!active(f)||!own(f)||blocked.has(f.kundeId))continue;
      const related=booked(f.id),pending=related[0]?.a;
      // Eine zugesagte, noch ungebuchte Offerte darf in diesen Zeitraum eingeplant werden.
      // Jede weitere aktive Arbeit am Fahrzeug erfordert vorher eine manuelle Abstimmung.
      if(related.length>1||pending&&(pending.status!=='offen'||pending.datum||pending.eingetroffenAm||
         pending.terminBestaetigtAm||pending.kundenBuchungAm||list(pending.zeiterfassung).length))continue;
      const k=customers.get(f.kundeId),d=link(f),kid=f.kundeId;
      if(!own(k)||!id(kid)||!id(f.id))continue;
      const profile=profiles['a:'+kid]?.data||{},dest=ahSales.contact(k).wa;
      const stop=profile.wa?.state==='stop'||consents(kid).some(c=>c.channel==='wa'&&c.state==='stop');
      const number=digits(k.mobile||k.telefon);
      if(stop||dest&&stops.has(dest)||number&&stops.has(number))continue;
      const whatsapp=!!dest&&numbers.get(dest)===1;
      const phone=/^[1-9]\d{7,14}$/.test(number)&&numbers.get(number)===1;
      const records=byCar(f.id),offers=records.filter(a=>a.status==='offerte');
      const base={vehicleId:f.id,customerId:kid,profile,phone,amount:null,margin:null,estimated:true,
        accepted:false,check:true,review:false,after:today};
      let validOwner;
      function add(row){
        validOwner??=stTireOwner(db.fahrzeuge,db.kunden,kid,f.id)&&
          !guests.some(a=>plate(f.kennzeichen)&&plate(a.schnellinfo).includes(plate(f.kennzeichen)));
        if(!validOwner||!id(row.minutes)||!valid(row.after||today))return;
        found.push({...base,...row});
      }
      if(!pending)for(const kind of ['service','mfk']){
        const field=kind==='service'?'naechsterService':'naechsteMfk';
        const shared=dues(f.id).filter(p=>p.topic===kind),source=shared[0];
        if(shared.length>1||source&&(!own(source)||source.customer!==kid||source.state!=='date'))continue;
        // Eine bestätigte gemeinsame Fälligkeit geht alten lokalen Erinnerungen vor.
        const due=source?source.due:f[field]||d[field];
        if(!valid(due)||due>limit||!source&&f[field]&&d[field]&&f[field]!==d[field])continue;
        const cases=proposals(f.id).filter(p=>p.current!==false&&p.purpose==='appointment_invite'&&p.topic===kind);
        const p=cases[0];
        if(cases.length>1||p&&(!own(p)||p.customer!==kid||p.dueId!==source?.id||p.due!==due||
           !['proposal','draft','approved'].includes(p.status)))continue;
        if(records.some(a=>hasWork(a,kind)&&(a.status==='offerte'||a.datum>=due)))continue;
        const wa=whatsapp&&!!p&&p.status==='proposal'&&p.channel==='wa'&&p.destination===dest&&
          consents(kid).some(c=>c.channel==='wa'&&c.purpose==='appointment_invite'&&c.state==='ok'&&c.dest===dest);
        const days=(Date.parse(today)-Date.parse(due))/86400000;
        const reason=days>0?days+(days===1?' Tag':' Tage')+' überfällig':days===0?'Heute fällig':'Fällig am '+formatDateDE(due);
        add({kind,key:kind+':'+kid+':'+f.id+':'+due,minutes:120,due,dueId:source?.id,proposalId:p?.id,
          title:kind==='service'?'Service':'MFK-Vorbereitung',wa,material:kind==='service'?'Servicematerial prüfen':'Vorbereitung und Material prüfen',
          reason:reason+(source?'':' · Datum prüfen')});
      }
      if(!pending)for(const c of tyres(f.id)){
        if(c.k?.id!==kid||!tyreOk(c,profile)||c.offer||offers.some(a=>tmMounting(a.beschreibung||'')))continue;
        const consent=consents(kid).find(c=>c.channel==='wa'&&c.purpose==='marketing');
        const wa=whatsapp&&profile.wa?.state==='ok'&&profile.wa.dest===dest&&
          (consent?consent.state==='ok'&&consent.dest===dest:!!profile.wa.source&&valid(profile.wa.at?.slice(0,10)));
        const plan=stTireCalc({kind:'reifen',source:c.stock?'stock':'brought',mounting:true,balance:true},
          {},{row:c.stock?c.r:null},ahSettings.tireTimes());
        const axis={front:'2 vorne',rear:'2 hinten',all:'alle vier'}[c.axle];
        if(!axis)continue;
        add({kind:'tire',key:'tire:'+c.key,setId:c.r.id,axis:c.axle,minutes:plan.minutes,wa,title:'Reifen ersetzen',
          reason:'Ersatzbedarf · '+axis+' · '+formatDateDE(c.r.pruefDatum),material:'Reifen und Verfügbarkeit prüfen'});
      }
      for(const q of tracked(f.id)){
        const matches=byJob(q.job),a=matches[0];
        if(!own(q)||matches.length!==1||!own(a)||(pending?pending!==a:a.status!=='offerte')||q.customer!==kid||q.pending||a.abgeholtAm||
           q.basis&&!ahSyncEqual(q.basis,ahApproval.basis(a))||a.ersatzwagen||a.mfkDatum||a.reifenPlan||
           a.reifenhotel||a.reifenwechsel||a.abholDatum&&a.datum!==a.abholDatum||a.zeitPause||ahPendingQuestions(a).length)continue;
        const state=ahQuoteCore.classify(q,a,today,quotes.settings,closed),accepted=state.group==='won';
        if(!accepted&&(!state.contactable||state.time||state.stage==='final'))continue;
        const callback=state.stage==='callback'&&String(q.note||'').startsWith('Telefonisch nicht erreicht.');
        const minutes=Math.ceil(wpPositiveHours(a.geplantH)*60);
        if(!id(minutes)||minutes<15||minutes>510)continue;
        if(a.reifenOfferte&&tyres(f.id).filter(c=>(c.offer===a||c.order===a)&&tyreOk(c,profile,a)).length!==1)continue;
        const draft={...a,status:'geplant',datum:shift(today,14),ankunft:'',abholung:''};
        const supply=ahQuotePlan.supply(draft,today);
        if(!supply.after&&/nicht vollständig bestellt|Liefertermin|Wareneingang/.test(supply.text))continue;
        const arrival=!!supply.after&&supply.text.startsWith('Lieferung erwartet');
        if(arrival&&(!valid(supply.after)||supply.after<today))continue;
        const amount=accepted?state.acceptedAmount:q.amount;
        add({kind:'quote',key:'quote:'+q.job+':'+kid+':'+f.id,order:a,quoteRevision:q.revision,accepted,second:!!q.contacts,estimated:false,minutes,
          amount,margin:margin(a,amount),due:state.due,wa:whatsapp&&!accepted&&!callback,material:supply.text,
          after:arrival?shift(supply.after,1):supply.after||today,check:arrival,review:!supply.after,
          title:String(a.beschreibung||a.positionen?.[0]?.beschreibung||'Offerte').trim().slice(0,100),
          reason:accepted?'Offerte zugesagt':'Offerte offen · '+state.reason});
      }
    }
    return found;
  }

  function rank(candidates,slot){
    if(!enabled()||!valid(slot?.day)||!id(slot.minutes))return [];
    // Zusagen und fällige Arbeiten zuerst, dann die wirtschaftlich passende Belegung.
    const priority=c=>c.review?0:c.accepted?4:c.kind==='tire'||c.kind==='quote'||c.due<=slot.day?3:2;
    const earnings=c=>c.amount&&Number.isFinite(c.margin)?c.amount*c.margin/c.minutes:null;
    const value=c=>c.amount?c.amount/c.minutes:0;
    return candidates.filter(c=>c.minutes<=slot.minutes&&c.after<=slot.day&&
      (c.kind!=='mfk'||c.due>=slot.day)).sort((a,b)=>priority(b)-priority(a)||
      (earnings(b)??0)-(earnings(a)??0)||value(b)-value(a)||(a.due||'').localeCompare(b.due||'')||
      b.minutes-a.minutes||a.key.localeCompare(b.key));
  }
  globalThis.ahGapMatches={collect,rank};
})();
