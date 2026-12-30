// Lesender Vorschlag zur gespeicherten Offerte. Keine Reservation im Kalender.
(() => {
  'use strict';
  const stop=(reason,material='Material noch ungeprüft')=>({slot:null,material,reason});
  function supply(draft,today){
    const plan=draft.materialPlan,items=plan?.items||[];
    const positions=draft.positionen||[];
    if(!Array.isArray(items)||items.some(p=>!p)||!Array.isArray(positions)||positions.some(p=>!p))
      return {text:'Positionen prüfen'};
    const rows=bmLines(draft,today,true);
    // In der Logistik ausgeblendete oder leere Zeilen sind keine Lieferbestätigung.
    const expected=bmRaw(draft,'material').length+bmRaw(draft,'mechMaterial').length+
      bmRaw(draft,'reifenplanung').length+positions.filter(p=>p.typ==='material').length;
    if(rows.length!==expected||rows.some(l=>l.quantity!=null&&!wpPositiveHours(l.quantity)))
      return {text:'Materialzuordnung prüfen'};
    const status=ahMPCore.summary(draft,today);
    if(plan?.diagnosis||plan?.mode==='diagnosis')return {text:'Material nach Diagnose klären'};
    if(!rows.length&&!items.length){
      const text=[draft.beschreibung,...positions.map(p=>p.beschreibung)].join('\n').trim();
      if(draft.reifenOfferte)return {text:'Reifenverfügbarkeit prüfen'};
      if(status.label==='Kein Bedarf')return {text:'Kein Material nötig',after:today};
      if(!plan&&positions.length&&positions.every(p=>p.typ==='arbeit'&&p.beschreibung?.trim())&&
         !ahMPEdit.suggest(text).items.length&&!tmMounting(text))return {text:'Nur Arbeit offeriert',after:today};
      return {text:'Materialbedarf prüfen'};
    }
    if(status.ready)return {text:'Material vorhanden oder reserviert',after:today};
    // Die Materialübersicht zeigt die erste Lieferung. Für die Arbeit muss auch die letzte da sein.
    if(status.tone==='sent'){
      const dates=rows.filter(l=>l.status==='bestellt').map(l=>l.eta)
        .concat(items.filter(p=>p.order).map(p=>bmDate(p.order.eta)));
      const last=dates.sort().pop();
      if(last)return {text:'Lieferung erwartet bis '+formatDateDE(last),after:last};
    }
    if(status.deadline)return {text:'Material noch nicht vollständig bestellt'};
    if(status.waiting)return {text:'Liefertermin oder Wareneingang prüfen'};
    return {text:status.label};
  }

  function firstSlot(draft,now,day,staff,plans,need){
    const jobs=calJobsAmTag(day),cap=wpCapacity(day,jobs);
    if(cap.missing||cap.free<draft.geplantH)return null;
    const key=n=>String(n||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('de-CH');
    const blocked=new Set();
    // Auch einen Aufenthalt zwischen Annahme und Abholung beachten. Nur eine vollständige
    // Aufteilung gibt freie Zeiten der zugeteilten Person wieder frei.
    for(const a of db.auftraege){
      if(!mechIstArbeitsauftrag(a)||a.abgeholtAm||!a.datum||a.datum>day||(a.abholDatum||a.datum)<day)continue;
      if(a.fahrzeugId===draft.fahrzeugId||a.internFahrzeugId===draft.fahrzeugId)return null;
      if(a.abholDatum&&a.abholDatum!==a.datum&&!wpEinsaetze(a)){
        const who=key(a.mechanikerName||a.internMech);
        if(!who||tmWindow({...draft,ankunft:'07:30'})&&tmWindow({...a,ankunft:'07:30'}))return null;
        blocked.add(who);
      }
    }
    const team=fuocoCapacity(day,draft.id,draft.geplantH);
    for(const p of team){
      const people=staff.filter(m=>maAktivAm(m,day)&&[m.vorname,m.nachname].filter(Boolean).join(' ').trim()===p.name);
      // Die kalendarische Standardkapazität allein belegt keinen persönlichen Einsatz.
      if(people.length!==1||[p.name,...(people[0].planNamen||[])].some(n=>blocked.has(key(n)))||
         !plans[p.name]?.tage||!wpPositiveHours(plans[p.name].produktivitaet)||
         /büro|verkauf|administration|buchhaltung/i.test(people[0].rolle||''))p.nonWorking=true;
    }
    const form={...draft,datum:day,abholDatum:day};
    const windows=stWindows(form,team,jobs,cap,now,draft.fahrzeugId,false);
    const index=windows.findIndex(w=>w.name&&(!form.wartekunde||w.time>='13:00'||w.end<='12:00'));
    if(index<0)return null;
    const first=windows[index],person=team.find(p=>p.name===first.name);
    // Nur nachweisbar zusammenhängende Zeit derselben Person ausweisen. Keine
    // Mittagspause mitzählen und die freie Netto-Tageskapazität nicht überschreiten.
    let minutes=need;
    for(const w of windows.slice(index+1)){
      if(w.name!==first.name||first.time<'12:00'&&w.end>'12:00')break;
      minutes=need+timeToMin(w.time)-timeToMin(first.time);
    }
    minutes=Math.min(minutes,first.budget,Math.floor(60*Math.min(person.free,cap.free)));
    return minutes>=need?{day,start:first.time,minutes,need,staff:first.name}:null;
  }

  function suggest(a){
    if(!ahSettings.manager()||!CURRENT_PROFILE.aktiv||_mechMode)return stop('Planung nicht verfügbar');
    if(AH_SYNC.error||AH_SYNC.storageError||AH_SYNC.conflict||AH_SYNC.outbox.length||navigator.onLine===false||
       !ahShared.ready||ahShared.busy||ahShared.checkLocal('capacity'))return stop('Kalender und Arbeitspläne abgleichen');
    if(!a?.id||a.status!=='offerte'||a.geloescht||a.abgeholtAm||a.schnellinfo||a.auftragstyp==='intern'||a.typ==='intern'||
       !db.auftraege.includes(a)||!stTireOwner(db.fahrzeuge,db.kunden,a.kundeId,a.fahrzeugId))
      return stop('Offerte, Kunde und Fahrzeug prüfen');
    const now=garageClock(new Date(ahSyncNow()));
    const limit=new Date(Date.parse(now.day+'T12:00:00Z')+14*86400000).toISOString().slice(0,10);
    // Bestehende Werkstattprüfungen laufen ausschliesslich auf einer Planungskopie.
    const draft={...a,status:'geplant',datum:limit,ankunft:'',abholung:'',geplantH:wpPositiveHours(a.geplantH)};
    if(a.reifenOfferte)draft.beschreibung='Reifenmontage\n'+(a.beschreibung||'');
    const {text,after}=supply(draft,now.day);
    if(!after)return stop('Material vor Terminvorschlag klären',text);
    const need=Math.ceil(draft.geplantH*60);
    if(need<15||need>510)return stop('Planzeit der Offerte prüfen',text);
    if(a.ersatzwagen||a.mfkDatum||a.reifenhotel||a.reifenPlan||a.reifenwechsel||a.abholDatum&&a.abholDatum!==a.datum||
       a.zeitPause||ahPendingQuestions(a).length)return stop('Zusatzbedarf und Termin manuell prüfen',text);
    const staff=loadMitarbeiter(),plans=loadMechKap();
    if(!staff.length||!Object.keys(plans).length)return stop('Persönliche Arbeitspläne prüfen',text);
    for(let day=rlNextWorkday(after);day&&day<=limit;day=rlNextWorkday(day)){
      const slot=firstSlot(draft,now,day,staff,plans,need);
      if(slot)return {slot,material:text,reason:''};
    }
    return stop('Keine sichere Lücke in den nächsten 14 Tagen',text);
  }
  globalThis.ahQuotePlan={suggest,supply};
})();
