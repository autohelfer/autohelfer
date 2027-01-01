// Lesende Terminsuche. Ein Zeitfenster ist eine einzelne Alternative, keine Reservation.
(() => {
  'use strict';
  const nameKey=value=>String(value||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('de-CH');
  const current=()=>garageClock(new Date(ahSyncNow()));
  const plus=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
  const local=x=>x&&!x.geloescht&&x.status!=='inaktiv'&&
    [x.garageId,x.garage_id,typeof x.garage==='string'?x.garage:null].every(g=>g==null||g===AH_SYNC.garage);
  const ready=()=>ahSettings.manager()&&CURRENT_PROFILE?.aktiv===true&&!_mechMode&&
    !AH_SYNC.error&&!AH_SYNC.storageError&&!AH_SYNC.conflict&&!AH_SYNC.outbox.length&&navigator.onLine!==false&&
    ahShared.ready&&!ahShared.busy&&!ahShared.unreviewed&&!ahShared.checkLocal('capacity');
  const names=m=>[[m.vorname,m.nachname].filter(Boolean).join(' ').trim(),...(Array.isArray(m.planNamen)?m.planNamen:[])];
  const aliases=(people,who)=>{
    const key=nameKey(who);
    return key?people.filter(m=>names(m).some(n=>nameKey(n)===key)):[];
  };
  function known(person,day,staff,plans){
    const found=aliases(staff,person.name);
    if(found.length!==1)return false;
    const m=found[0],p=plans[person.name],hours=wpPositiveHours(p?.tage?.[wpWeekday(day)]);
    if(!local(m)||!local(p)||!hours||hours>12||!wpPositiveHours(p.produktivitaet)||wpPositiveHours(p.produktivitaet)>100||
       person.shift?.blocked)return false;
    if((m.abwesenheiten||[]).some(a=>
      !local(a)||!maDatumGueltig(a.von)||!maDatumGueltig(a.bis)||a.von>a.bis))return false;
    return maAnstellungen(m).every(a=>(!a.eintritt||maDatumGueltig(a.eintritt))&&
      (!a.austritt||maDatumGueltig(a.austritt))&&(!a.austritt||a.eintritt<=a.austritt));
  }
  function scanDay(day,now){
    // Gleiche Angebotszeiten wie im Kundenlink. 14 Kalendertage einschliesslich heute.
    if(!maDatumGueltig(day)||!maDatumGueltig(now.day)||!rlArrival(now.time)||day<now.day||
        day>plus(now.day,13)||![1,2,3,4,5].includes(wpWeekday(day)))return null;
    const rows=loadMitarbeiter(),plans=loadMechKap();
    if(!Array.isArray(rows)||rows.some(m=>!m||!Array.isArray(m.abwesenheiten??[])))return null;
    const staff=rows.filter(m=>maAktivAm(m,day));
    if(!staff.length||!plans)return null;
    const jobs=calJobsAmTag(day),cap=wpCapacity(day,jobs);
    if(cap.missing||cap.free<.25)return null;
    const team=fuocoCapacity(day,null,.25),blocked=new Set(),vehicles=new Set(),equipment=[];
    let machineBlocked=false;
    for(const a of db.auftraege){
      if(!mechIstArbeitsauftrag(a)||a.abgeholtAm||!a.datum||a.datum>day||(a.abholDatum||a.datum)<day)continue;
      if(a.fahrzeugId)vehicles.add(a.fahrzeugId);
      if(a.internFahrzeugId)vehicles.add(a.internFahrzeugId);
      const work=wpArbeit(a,day);
      if(wpEinsaetze(a)&&!work)continue;
      const owner=aliases(staff,a.mechanikerName||a.internMech);
      if(owner.length!==1)return null;
      if(a.abholDatum&&a.abholDatum!==a.datum&&!work?.einsatz){
        // Die Aufteilung über mehrere Tage ist unbekannt, auch an den Zwischentagen.
        blocked.add(names(owner[0])[0]);
        if(tmWindow({...a,ankunft:'07:30'}))machineBlocked=true;
      }else if(work&&tmWindow(work))equipment.push(work);
    }
    const slots=[];
    for(const person of team){
      if(person.free<.25||person.absent||person.partial||person.nonWorking||blocked.has(person.name)||
          !known(person,day,staff,plans))continue;
      const form={datum:day,mechanikerName:person.name,status:'geplant',geplantH:.25};
      // stWindows kennt Belegung, offene Planzeiten, Personen, Absenzen und Mittag.
      // Nur direkt anschliessende Viertelstunden derselben Person bilden eine Lücke.
      const windows=stWindows(form,team,jobs,cap,now,null,false);
      const limit=15*Math.floor(Math.min(windows.find(w=>w.name)?.budget||0,cap.free*60)/15);
      let block=null,previous='';
      for(const w of windows){
        if(!w.name||limit<15){block=null;continue;}
        if(!block||previous!==w.time){
          block={day,start:w.time,end:w.end,minutes:15,staff:person.name};
          slots.push(block);
        }else if(block.minutes<limit){
          block.minutes+=15;block.end=w.end;
        }
        // Bei begrenzter Nettokapazität erst nach einer echten Unterbrechung neu beginnen.
        previous=w.end;
      }
    }
    return {slots,vehicles,equipment,machineBlocked,staff};
  }
  function list(now=current()){
    if(!ready()||!maDatumGueltig(now.day))return [];
    const all=[];
    for(let i=0;i<14;i++){
      const result=scanDay(plus(now.day,i),now);
      if(result)all.push(...result.slots);
    }
    return all.sort((a,b)=>a.day.localeCompare(b.day)||a.start.localeCompare(b.start)||
      b.minutes-a.minutes||a.staff.localeCompare(b.staff,'de-CH'));
  }
  // Für einen synchronen Suchlauf den Tagesplan einmal pro Tag berechnen.
  // Vor einer Aktion mit fits() erneut auf Basis des aktuellen Kalenders prüfen.
  function matcher(now=current()){
    if(!ready())return ()=>false;
    const {garage,actor,revision,epoch}=AH_SYNC;
    const days=new Map(),owners=new Map();
    return (slot,c)=>{
      if(garage!==AH_SYNC.garage||actor!==AH_SYNC.actor||revision!==AH_SYNC.revision||
         epoch!==AH_SYNC.epoch||!ready())return false;
      if(!slot||!c||!Number.isInteger(c.minutes)||c.minutes<1||c.minutes>slot.minutes||
         !Number.isSafeInteger(c.vehicleId)||c.vehicleId<=0||!Number.isSafeInteger(c.customerId)||c.customerId<=0)return false;
      if(!days.has(slot.day))days.set(slot.day,scanDay(slot.day,now));
      const result=days.get(slot.day);
      if(!result||result.vehicles.has(c.vehicleId)||!result.slots.some(s=>s.staff===slot.staff&&s.start===slot.start&&
         s.end===slot.end&&s.minutes===slot.minutes))return false;
      const key=c.customerId+'-'+c.vehicleId;
      if(!owners.has(key))owners.set(key,stTireOwner(db.fahrzeuge,db.kunden,c.customerId,c.vehicleId));
      if(!owners.get(key))return false;
      const a=c.order;
      if(a){
        if(!db.auftraege.includes(a)||a.kundeId!==c.customerId||a.fahrzeugId!==c.vehicleId||
           !(a.status==='offerte'||a.status==='offen'&&!a.datum)||a.geloescht||a.abgeholtAm||a.ersatzwagen||
           a.schnellinfo||a.auftragstyp==='intern'||a.typ==='intern'||a.mfkDatum||a.zeitPause||
           a.abholDatum&&a.abholDatum!==a.datum||ahPendingQuestions(a).length)return false;
        if(a.mechanikerName){
          const people=aliases(result.staff,a.mechanikerName);
          if(people.length!==1||names(people[0])[0]!==slot.staff)return false;
        }
      }
      const tire=c.kind==='tire'||a?.reifenOfferte;
      const draft={...a,datum:slot.day,status:'geplant',geplantH:c.minutes/60,ankunft:slot.start,
        beschreibung:[tire?'Reifenmontage':'',a?.beschreibung,c.title].filter(Boolean).join('\n')};
      if(draft.hebebuehne&&liftConflict(draft))return false;
      if(!tmWindow(draft))return true;
      return !result.machineBlocked&&!tmConflict(draft,result.equipment);
    };
  }
  function freed(before,slots){
    if(!before||!ready()||before.abholDatum&&before.abholDatum!==before.datum||!maDatumGueltig(before.datum))return null;
    const who=before.mechanikerName||before.internMech,start=timeToMin(rlArrival(before.ankunft));
    const minutes=Math.ceil(60*wpPositiveHours(before.geplantH));
    if(!who||start==null||!minutes)return null;
    const people=aliases(loadMitarbeiter().filter(m=>maAktivAm(m,before.datum)),who);
    if(people.length!==1)return null;
    const hits=slots.filter(s=>s.day===before.datum&&s.staff===names(people[0])[0]&&
      timeToMin(s.start)<=start&&timeToMin(s.end)>=start+minutes);
    return hits.length===1?hits[0]:null;
  }
  globalThis.ahGapSlots={list,matcher,fits:(slot,c,now)=>matcher(now)(slot,c),freed};
})();
